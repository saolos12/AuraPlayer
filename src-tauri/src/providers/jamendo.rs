use crate::models::{AudioFormatInfo, Track, TrackSource};
use serde_json::Value;
use std::time::Duration;

fn client() -> Result<reqwest::Client, String> {
    reqwest::Client::builder()
        .timeout(Duration::from_secs(6))
        .user_agent("AuraPlayer/0.1")
        .build()
        .map_err(|e| e.to_string())
}

fn map_track(v: &Value) -> Option<Track> {
    let id = v.get("id")?.as_str()?;
    let title = v.get("name")?.as_str()?.to_string();
    let artist = v
        .get("artist_name")
        .and_then(|x| x.as_str())
        .unwrap_or("Jamendo Artist")
        .to_string();
    let album = v
        .get("album_name")
        .and_then(|x| x.as_str())
        .unwrap_or("Jamendo")
        .to_string();
    let dur_ms = v.get("duration").and_then(|x| x.as_u64()).unwrap_or(0) * 1000;
    let stream_url = v.get("audio").and_then(|x| x.as_str())?.to_string();
    let artwork_url = v
        .get("album_image")
        .or_else(|| v.get("image"))
        .and_then(|x| x.as_str())
        .filter(|s| !s.is_empty())
        .map(|s| s.to_string());

    Some(Track {
        id: format!("jamendo-{id}"),
        title,
        artist,
        album,
        duration_ms: dur_ms,
        source: TrackSource::Jamendo,
        stream_url: Some(stream_url),
        local_path: None,
        artwork_url,
        animated_artwork_url: None,
        format_info: Some(AudioFormatInfo {
            codec: "MP3/FLAC".to_string(),
            sample_rate: 44_100,
            bit_depth: None,
            bitrate_kbps: Some(192),
            channels: 2,
            lossless: false,
            output_mode: "WASAPI Shared".to_string(),
            lufs_gain_db: 0.0,
            output_device: String::new(),
        }),
        is_live: false,
        provider_label: "Jamendo".to_string(),
        archive_identifier: None,
        youtube_video_id: None,
    })
}

pub async fn fetch(client_id: &str, query: Option<&str>) -> Result<Vec<Track>, String> {
    let cid = client_id.trim();
    if cid.is_empty() {
        return Err("Requiere Client ID gratuito de Jamendo en Ajustes".to_string());
    }
    let mut url = format!(
        "https://api.jamendo.com/v3.0/tracks/?client_id={}&format=json&limit=16&imagesize=600&order=popularity_total",
        urlencoding::encode(cid)
    );
    if let Some(q) = query {
        if !q.trim().is_empty() {
            url.push_str(&format!("&search={}", urlencoding::encode(q.trim())));
        }
    }
    let resp = client()?.get(&url).send().await.map_err(|e| e.to_string())?;
    if !resp.status().is_success() {
        return Err(format!("Jamendo HTTP {}", resp.status()));
    }
    let json: Value = resp.json().await.map_err(|e| e.to_string())?;
    let tracks = json
        .get("results")
        .and_then(|r| r.as_array())
        .map(|arr| arr.iter().filter_map(map_track).collect())
        .unwrap_or_default();
    Ok(tracks)
}
