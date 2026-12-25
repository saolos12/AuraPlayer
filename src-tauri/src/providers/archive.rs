use crate::models::{AudioFormatInfo, Track, TrackSource};
use serde_json::Value;
use std::time::Duration;

fn client() -> Result<reqwest::Client, String> {
    reqwest::Client::builder()
        .timeout(Duration::from_secs(7))
        .user_agent("AuraPlayer/0.1")
        .build()
        .map_err(|e| e.to_string())
}

fn map_doc(doc: &Value) -> Option<Track> {
    let identifier = doc.get("identifier")?.as_str()?;
    let title = doc
        .get("title")
        .and_then(|v| v.as_str())
        .unwrap_or(identifier)
        .to_string();
    let artist = doc
        .get("creator")
        .and_then(|v| {
            if let Some(s) = v.as_str() {
                Some(s.to_string())
            } else {
                v.as_array()
                    .and_then(|a| a.first())
                    .and_then(|x| x.as_str())
                    .map(|s| s.to_string())
            }
        })
        .unwrap_or_else(|| "Internet Archive".to_string());

    Some(Track {
        id: format!("archive-{identifier}"),
        title,
        artist,
        album: "Internet Archive".to_string(),
        duration_ms: 0,
        source: TrackSource::InternetArchive,
        stream_url: None, // Resolved on demand to pick lossless FLAC first.
        local_path: None,
        artwork_url: Some(format!("https://archive.org/services/img/{identifier}")),
        animated_artwork_url: None,
        format_info: Some(AudioFormatInfo {
            codec: "FLAC/MP3".to_string(),
            sample_rate: 44_100,
            bit_depth: None,
            bitrate_kbps: None,
            channels: 2,
            lossless: true,
            output_mode: "WASAPI Shared".to_string(),
            lufs_gain_db: 0.0,
            output_device: String::new(),
        }),
        is_live: false,
        provider_label: "Archive FLAC".to_string(),
        archive_identifier: Some(identifier.to_string()),
        youtube_video_id: None,
    })
}

pub async fn featured() -> Result<Vec<Track>, String> {
    search_internal("(mediatype:audio) AND (format:Flac) AND (collection:etree OR collection:audio_music)").await
}

pub async fn search(query: &str) -> Result<Vec<Track>, String> {
    let clean = query.replace('"', "").trim().to_string();
    if clean.is_empty() {
        return featured().await;
    }
    let expr = format!("(mediatype:audio) AND ({clean})");
    search_internal(&expr).await
}

async fn search_internal(expr: &str) -> Result<Vec<Track>, String> {
    let c = client()?;
    let q = urlencoding::encode(expr);
    let url = format!(
        "https://archive.org/advancedsearch.php?q={q}&fl[]=identifier&fl[]=title&fl[]=creator&sort[]=downloads+desc&rows=14&page=1&output=json"
    );
    let resp = c.get(&url).send().await.map_err(|e| e.to_string())?;
    if !resp.status().is_success() {
        return Err(format!("Internet Archive HTTP {}", resp.status()));
    }
    let json: Value = resp.json().await.map_err(|e| e.to_string())?;
    let tracks = json
        .get("response")
        .and_then(|r| r.get("docs"))
        .and_then(|d| d.as_array())
        .map(|arr| arr.iter().filter_map(map_doc).collect())
        .unwrap_or_default();
    Ok(tracks)
}

pub async fn resolve_item_tracks(identifier: &str) -> Result<Vec<Track>, String> {
    let c = client()?;
    let url = format!("https://archive.org/metadata/{}", urlencoding::encode(identifier));
    let resp = c.get(&url).send().await.map_err(|e| e.to_string())?;
    if !resp.status().is_success() {
        return Err(format!("Archive metadata HTTP {}", resp.status()));
    }
    let json: Value = resp.json().await.map_err(|e| e.to_string())?;
    let meta = json.get("metadata");
    let album = meta
        .and_then(|m| m.get("title"))
        .and_then(|v| v.as_str())
        .unwrap_or(identifier)
        .to_string();
    let artist = meta
        .and_then(|m| m.get("creator"))
        .and_then(|v| {
            v.as_str()
                .map(|s| s.to_string())
                .or_else(|| v.as_array().and_then(|a| a.first()).and_then(|x| x.as_str()).map(|s| s.to_string()))
        })
        .unwrap_or_else(|| "Internet Archive".to_string());

    let files = json
        .get("files")
        .and_then(|f| f.as_array())
        .cloned()
        .unwrap_or_default();

    let mut flacs: Vec<Value> = Vec::new();
    let mut mp3s: Vec<Value> = Vec::new();
    for f in files {
        let name = f.get("name").and_then(|v| v.as_str()).unwrap_or("").to_lowercase();
        if name.ends_with(".flac") {
            flacs.push(f);
        } else if name.ends_with(".mp3") || name.ends_with(".ogg") {
            mp3s.push(f);
        }
    }

    let chosen = if !flacs.is_empty() { flacs } else { mp3s };
    let mut tracks = Vec::new();
    for f in chosen.into_iter().take(25) {
        let name = match f.get("name").and_then(|v| v.as_str()) {
            Some(n) => n,
            None => continue,
        };
        let is_flac = name.to_lowercase().ends_with(".flac");
        let title = f
            .get("title")
            .and_then(|v| v.as_str())
            .filter(|s| !s.trim().is_empty())
            .map(|s| s.to_string())
            .unwrap_or_else(|| {
                name.trim_end_matches(".flac")
                    .trim_end_matches(".mp3")
                    .trim_end_matches(".ogg")
                    .to_string()
            });
        let dur_ms = f
            .get("length")
            .and_then(|v| {
                v.as_str()
                    .and_then(|s| s.parse::<f64>().ok())
                    .or_else(|| v.as_f64())
            })
            .map(|secs| (secs * 1000.0) as u64)
            .unwrap_or(0);
        let stream_url = format!(
            "https://archive.org/download/{}/{}",
            urlencoding::encode(identifier),
            name.split('/').map(urlencoding::encode).collect::<Vec<_>>().join("/")
        );
        tracks.push(Track {
            id: format!("archive-{identifier}-{name}"),
            title,
            artist: artist.clone(),
            album: album.clone(),
            duration_ms: dur_ms,
            source: TrackSource::InternetArchive,
            stream_url: Some(stream_url),
            local_path: None,
            artwork_url: Some(format!("https://archive.org/services/img/{identifier}")),
            animated_artwork_url: None,
            format_info: Some(AudioFormatInfo {
                codec: if is_flac { "FLAC".to_string() } else { "MP3".to_string() },
                sample_rate: 44_100,
                bit_depth: if is_flac { Some(16) } else { None },
                bitrate_kbps: None,
                channels: 2,
                lossless: is_flac,
                output_mode: "WASAPI Shared".to_string(),
                lufs_gain_db: 0.0,
                output_device: String::new(),
            }),
            is_live: false,
            provider_label: if is_flac {
                "Archive FLAC".to_string()
            } else {
                "Archive Audio".to_string()
            },
            archive_identifier: Some(identifier.to_string()),
            youtube_video_id: None,
        });
    }

    if tracks.is_empty() {
        return Err("Este elemento de Internet Archive no contiene archivos FLAC/MP3/OGG reproducibles.".to_string());
    }
    Ok(tracks)
}
