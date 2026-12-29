use crate::models::{
    AudioFormatInfo, Track, TrackSource, YouTubePlaylistDetails, YouTubePlaylistSummary,
};
use serde_json::Value;
use std::collections::HashMap;
use std::time::Duration;

fn client() -> Result<reqwest::Client, String> {
    reqwest::Client::builder()
        .timeout(Duration::from_secs(7))
        .user_agent("AuraPlayer/0.1")
        .build()
        .map_err(|e| e.to_string())
}

/// Parses ISO 8601 durations returned by YouTube Data API v3 (e.g. "PT3M42S", "PT1H2M5S").
pub fn parse_iso8601_duration_ms(raw: &str) -> u64 {
    let s = raw.trim();
    let Some(rest) = s.strip_prefix("PT") else {
        return 0;
    };
    let mut hours: u64 = 0;
    let mut mins: u64 = 0;
    let mut secs: u64 = 0;
    let mut num = String::new();
    for ch in rest.chars() {
        if ch.is_ascii_digit() {
            num.push(ch);
        } else {
            let v: u64 = num.parse().unwrap_or(0);
            num.clear();
            match ch {
                'H' => hours = v,
                'M' => mins = v,
                'S' => secs = v,
                _ => {}
            }
        }
    }
    (hours * 3600 + mins * 60 + secs) * 1000
}

/// Strips noisy YouTube suffixes ("Official Music Video", "- Topic", etc.) so LRCLIB and
/// Ultra-HD artwork lookups match the underlying commercial track accurately.
pub fn clean_music_metadata(video_title: &str, channel_title: &str) -> (String, String) {
    let mut title = video_title.trim().to_string();
    let mut artist = channel_title
        .trim()
        .trim_end_matches("- Topic")
        .trim_end_matches("VEVO")
        .trim()
        .to_string();

    // Strip parenthetical / bracketed video tags iteratively.
    let noise_terms = [
        "official music video",
        "official video",
        "official audio",
        "official lyric video",
        "lyric video",
        "lyrics",
        "music video",
        "visualizer",
        "audio",
        "hd",
        "4k",
        "remastered",
        "video oficial",
        "audio oficial",
        "letra",
    ];
    for (open, close) in [('(', ')'), ('[', ']')] {
        let mut cleaned = String::new();
        let mut rest = title.as_str();
        while let Some(oi) = rest.find(open) {
            cleaned.push_str(&rest[..oi]);
            let after = &rest[oi + 1..];
            if let Some(ci) = after.find(close) {
                let inner = after[..ci].to_lowercase();
                if noise_terms.iter().any(|t| inner.contains(t)) {
                    rest = &after[ci + 1..];
                    continue;
                }
                cleaned.push(open);
                cleaned.push_str(&after[..ci + 1]);
                rest = &after[ci + 1..];
            } else {
                cleaned.push(open);
                rest = after;
            }
        }
        cleaned.push_str(rest);
        title = cleaned.trim().to_string();
    }

    // Split "Artist - Title" when present in video title.
    if let Some((left, right)) = title.split_once(" - ") {
        let l = left.trim();
        let r = right.trim();
        if !l.is_empty() && !r.is_empty() {
            artist = l.to_string();
            title = r.to_string();
        }
    }

    // Unescape common HTML entities returned by YouTube snippets.
    let unesc = |s: String| {
        s.replace("&amp;", "&")
            .replace("&quot;", "\"")
            .replace("&#39;", "'")
            .replace("&lt;", "<")
            .replace("&gt;", ">")
    };
    (unesc(artist), unesc(title))
}

fn best_thumb(snippet: &Value) -> Option<String> {
    let t = snippet.get("thumbnails")?;
    for key in ["maxres", "standard", "high", "medium", "default"] {
        if let Some(url) = t.get(key).and_then(|v| v.get("url")).and_then(|u| u.as_str()) {
            return Some(url.to_string());
        }
    }
    None
}

fn map_item(video_id: &str, snippet: &Value, duration_ms: u64) -> Option<Track> {
    if video_id.is_empty() {
        return None;
    }
    let raw_title = snippet.get("title").and_then(|v| v.as_str())?;
    let channel = snippet
        .get("channelTitle")
        .and_then(|v| v.as_str())
        .unwrap_or("YouTube");
    let (artist, title) = clean_music_metadata(raw_title, channel);

    Some(Track {
        id: format!("yt-{video_id}"),
        title,
        artist,
        album: "YouTube".to_string(),
        duration_ms,
        source: TrackSource::YouTube,
        stream_url: None,
        local_path: None,
        artwork_url: best_thumb(snippet),
        animated_artwork_url: None,
        format_info: Some(AudioFormatInfo {
            codec: "YouTube IFrame".to_string(),
            sample_rate: 48_000,
            bit_depth: None,
            bitrate_kbps: None,
            channels: 2,
            lossless: false,
            output_mode: "Official Embed".to_string(),
            lufs_gain_db: 0.0,
            output_device: "YouTube Player".to_string(),
        }),
        is_live: false,
        provider_label: "YouTube".to_string(),
        archive_identifier: None,
        youtube_video_id: Some(video_id.to_string()),
    })
}

pub fn is_embeddable(item: &Value) -> bool {
    match item
        .get("status")
        .and_then(|s| s.get("embeddable"))
        .and_then(|b| b.as_bool())
    {
        Some(false) => false,
        _ => true,
    }
}

pub async fn personalized_featured(
    api_key: &str,
    seed_artists: &[String],
) -> Result<Vec<Track>, String> {
    let key = api_key.trim();
    if key.is_empty() {
        return Err("Requiere API Key gratuita de YouTube Data API v3 en Ajustes".to_string());
    }
    let seeds: Vec<String> = seed_artists
        .iter()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .take(2)
        .collect();
    if seeds.is_empty() {
        return featured(key).await;
    }

    let mut lists: Vec<Vec<Track>> = Vec::new();
    if seeds.len() == 2 {
        let q0 = format!("{} official audio", seeds[0]);
        let q1 = format!("{} official audio", seeds[1]);
        let (r0, r1) = tokio::join!(search(key, &q0), search(key, &q1));
        if let Ok(l) = r0 {
            if !l.is_empty() {
                lists.push(l);
            }
        }
        if let Ok(l) = r1 {
            if !l.is_empty() {
                lists.push(l);
            }
        }
    } else {
        let q0 = format!("{} official audio", seeds[0]);
        if let Ok(l) = search(key, &q0).await {
            if !l.is_empty() {
                lists.push(l);
            }
        }
    }

    if lists.is_empty() {
        return featured(key).await;
    }

    // Interleave results round-robin and deduplicate by track ID up to 16 tracks.
    let mut merged: Vec<Track> = Vec::new();
    let max_len = lists.iter().map(|l| l.len()).max().unwrap_or(0);
    for i in 0..max_len {
        for list in &lists {
            if let Some(t) = list.get(i) {
                if !merged.iter().any(|x| x.id == t.id) {
                    merged.push(t.clone());
                    if merged.len() >= 16 {
                        return Ok(merged);
                    }
                }
            }
        }
    }
    if merged.is_empty() {
        featured(key).await
    } else {
        Ok(merged)
    }
}

pub async fn featured(api_key: &str) -> Result<Vec<Track>, String> {
    let key = api_key.trim();
    if key.is_empty() {
        return Err("Requiere API Key gratuita de YouTube Data API v3 en Ajustes".to_string());
    }
    let url = format!(
        "https://www.googleapis.com/youtube/v3/videos?part=snippet,contentDetails,status&chart=mostPopular&videoCategoryId=10&maxResults=24&key={}",
        urlencoding::encode(key)
    );
    let resp = client()?
        .get(&url)
        .send()
        .await
        .map_err(|_| "Error de red al consultar YouTube API".to_string())?;
    if !resp.status().is_success() {
        return Err(format!("YouTube API HTTP {}", resp.status()));
    }
    let json: Value = resp
        .json()
        .await
        .map_err(|_| "Respuesta inválida de YouTube API".to_string())?;
    let tracks = json
        .get("items")
        .and_then(|v| v.as_array())
        .map(|arr| {
            arr.iter()
                .filter(|item| is_embeddable(item))
                .filter_map(|item| {
                    let id = item.get("id")?.as_str()?;
                    let snippet = item.get("snippet")?;
                    let dur = item
                        .get("contentDetails")
                        .and_then(|c| c.get("duration"))
                        .and_then(|d| d.as_str())
                        .map(parse_iso8601_duration_ms)
                        .unwrap_or(0);
                    map_item(id, snippet, dur)
                })
                .take(16)
                .collect()
        })
        .unwrap_or_default();
    Ok(tracks)
}

pub async fn search(api_key: &str, query: &str) -> Result<Vec<Track>, String> {
    let key = api_key.trim();
    if key.is_empty() {
        return Err("Requiere API Key gratuita de YouTube Data API v3 en Ajustes".to_string());
    }
    let q = query.trim();
    if q.is_empty() {
        return featured(key).await;
    }
    let c = client()?;
    let search_url = format!(
        "https://www.googleapis.com/youtube/v3/search?part=snippet&type=video&videoCategoryId=10&videoEmbeddable=true&maxResults=20&q={}&key={}",
        urlencoding::encode(q),
        urlencoding::encode(key)
    );
    let resp = c
        .get(&search_url)
        .send()
        .await
        .map_err(|_| "Error de red al consultar YouTube API".to_string())?;
    if !resp.status().is_success() {
        return Err(format!("YouTube API HTTP {}", resp.status()));
    }
    let json: Value = resp
        .json()
        .await
        .map_err(|_| "Respuesta inválida de YouTube API".to_string())?;
    let items = json
        .get("items")
        .and_then(|v| v.as_array())
        .cloned()
        .unwrap_or_default();

    let ids: Vec<String> = items
        .iter()
        .filter_map(|i| i.get("id").and_then(|x| x.get("videoId")).and_then(|s| s.as_str()).map(|s| s.to_string()))
        .collect();

    let mut durations: HashMap<String, u64> = HashMap::new();
    let mut embeddable_map: HashMap<String, bool> = HashMap::new();
    if !ids.is_empty() {
        let dur_url = format!(
            "https://www.googleapis.com/youtube/v3/videos?part=contentDetails,status&id={}&key={}",
            urlencoding::encode(&ids.join(",")),
            urlencoding::encode(key)
        );
        if let Ok(dr) = c.get(&dur_url).send().await {
            if let Ok(dj) = dr.json::<Value>().await {
                if let Some(darr) = dj.get("items").and_then(|v| v.as_array()) {
                    for d in darr {
                        if let Some(id) = d.get("id").and_then(|x| x.as_str()) {
                            embeddable_map.insert(id.to_string(), is_embeddable(d));
                            if let Some(raw) = d
                                .get("contentDetails")
                                .and_then(|cd| cd.get("duration"))
                                .and_then(|s| s.as_str())
                            {
                                durations.insert(id.to_string(), parse_iso8601_duration_ms(raw));
                            }
                        }
                    }
                }
            }
        }
    }

    let tracks = items
        .iter()
        .filter_map(|item| {
            let id = item.get("id")?.get("videoId")?.as_str()?;
            if embeddable_map.get(id) == Some(&false) {
                return None;
            }
            let snippet = item.get("snippet")?;
            let dur = durations.get(id).copied().unwrap_or(0);
            map_item(id, snippet, dur)
        })
        .take(16)
        .collect();
    Ok(tracks)
}

pub async fn find_fallback_video_ids(
    api_key: &str,
    artist: &str,
    title: &str,
    exclude_id: &str,
) -> Result<Vec<String>, String> {
    let key = api_key.trim();
    if key.is_empty() {
        return Ok(Vec::new());
    }
    let query = format!("{artist} {title} lyrics audio").trim().to_string();
    let c = client()?;
    let search_url = format!(
        "https://www.googleapis.com/youtube/v3/search?part=id&type=video&videoEmbeddable=true&maxResults=6&q={}&key={}",
        urlencoding::encode(&query),
        urlencoding::encode(key)
    );
    let resp = c
        .get(&search_url)
        .send()
        .await
        .map_err(|_| "Error de red al consultar YouTube API".to_string())?;
    if !resp.status().is_success() {
        return Err(format!("YouTube API HTTP {}", resp.status()));
    }
    let json: Value = resp
        .json()
        .await
        .map_err(|_| "Respuesta inválida de YouTube API".to_string())?;
    let candidates: Vec<String> = json
        .get("items")
        .and_then(|v| v.as_array())
        .map(|arr| {
            arr.iter()
                .filter_map(|i| i.get("id").and_then(|x| x.get("videoId")).and_then(|s| s.as_str()))
                .filter(|id| *id != exclude_id)
                .map(|s| s.to_string())
                .collect()
        })
        .unwrap_or_default();

    if candidates.is_empty() {
        return Ok(Vec::new());
    }

    let status_url = format!(
        "https://www.googleapis.com/youtube/v3/videos?part=status&id={}&key={}",
        urlencoding::encode(&candidates.join(",")),
        urlencoding::encode(key)
    );
    let mut allowed: Vec<String> = Vec::new();
    if let Ok(sr) = c.get(&status_url).send().await {
        if let Ok(sj) = sr.json::<Value>().await {
            if let Some(arr) = sj.get("items").and_then(|v| v.as_array()) {
                for item in arr {
                    if is_embeddable(item) {
                        if let Some(id) = item.get("id").and_then(|x| x.as_str()) {
                            allowed.push(id.to_string());
                        }
                    }
                }
            }
        }
    }
    allowed.truncate(3);
    Ok(allowed)
}

/// Extracts a YouTube / YouTube Music playlist ID from a full URL or raw ID.
pub fn extract_playlist_id(input: &str) -> Option<String> {
    let s = input.trim();
    if s.is_empty() || s.chars().any(|c| c.is_control() || c.is_whitespace()) {
        return None;
    }

    let is_valid_id = |id: &str| -> bool {
        id.len() >= 10
            && id.len() <= 128
            && id
                .chars()
                .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
    };

    if let Some(idx) = s.find("list=") {
        let rest = &s[idx + 5..];
        let id: String = rest
            .chars()
            .take_while(|c| *c != '&' && *c != '#' && *c != '/')
            .collect();
        return is_valid_id(&id).then_some(id);
    }

    // Reject arbitrary URLs without a `list=` query param.
    if s.contains("://") || s.contains('/') || s.contains('?') {
        return None;
    }

    let prefixes = ["PL", "OLAK5uy_", "RDCLAK", "UU", "LL", "FL", "WL", "RD"];
    if prefixes.iter().any(|p| s.starts_with(p)) && is_valid_id(s) {
        return Some(s.to_string());
    }
    None
}

pub async fn search_playlists(
    api_key: &str,
    query: &str,
) -> Result<Vec<YouTubePlaylistSummary>, String> {
    let key = api_key.trim();
    if key.is_empty() {
        return Err("Requiere API Key gratuita de YouTube Data API v3 en Ajustes".to_string());
    }
    let q = query.trim();
    if q.is_empty() {
        return Ok(Vec::new());
    }
    let c = client()?;
    let search_url = format!(
        "https://www.googleapis.com/youtube/v3/search?part=snippet&type=playlist&maxResults=12&q={}&key={}",
        urlencoding::encode(q),
        urlencoding::encode(key)
    );
    let resp = c
        .get(&search_url)
        .send()
        .await
        .map_err(|_| "Error de red al buscar playlists en YouTube API".to_string())?;
    if !resp.status().is_success() {
        return Err(format!("YouTube API HTTP {}", resp.status()));
    }
    let json: Value = resp
        .json()
        .await
        .map_err(|_| "Respuesta inválida de YouTube API".to_string())?;
    let items = json
        .get("items")
        .and_then(|v| v.as_array())
        .cloned()
        .unwrap_or_default();

    let ids: Vec<String> = items
        .iter()
        .filter_map(|i| {
            i.get("id")
                .and_then(|x| x.get("playlistId"))
                .and_then(|s| s.as_str())
                .map(|s| s.to_string())
        })
        .collect();
    if ids.is_empty() {
        return Ok(Vec::new());
    }

    let detail_url = format!(
        "https://www.googleapis.com/youtube/v3/playlists?part=snippet,contentDetails&id={}&key={}",
        urlencoding::encode(&ids.join(",")),
        urlencoding::encode(key)
    );
    let dr = c
        .get(&detail_url)
        .send()
        .await
        .map_err(|_| "Error de red al leer detalles de playlists".to_string())?;
    if !dr.status().is_success() {
        return Err(format!("YouTube API HTTP {}", dr.status()));
    }
    let dj: Value = dr
        .json()
        .await
        .map_err(|_| "Respuesta inválida de YouTube API".to_string())?;

    let unesc = |s: &str| {
        s.replace("&amp;", "&")
            .replace("&quot;", "\"")
            .replace("&#39;", "'")
            .replace("&lt;", "<")
            .replace("&gt;", ">")
    };

    let summaries = dj
        .get("items")
        .and_then(|v| v.as_array())
        .map(|arr| {
            arr.iter()
                .filter_map(|item| {
                    let id = item.get("id")?.as_str()?.to_string();
                    let snippet = item.get("snippet")?;
                    let title = unesc(snippet.get("title")?.as_str()?);
                    let channel_title = unesc(
                        snippet
                            .get("channelTitle")
                            .and_then(|v| v.as_str())
                            .unwrap_or("YouTube"),
                    );
                    let item_count = item
                        .get("contentDetails")
                        .and_then(|cd| cd.get("itemCount"))
                        .and_then(|v| v.as_u64())
                        .unwrap_or(0) as u32;
                    Some(YouTubePlaylistSummary {
                        id,
                        title,
                        channel_title,
                        thumbnail_url: best_thumb(snippet),
                        item_count,
                    })
                })
                .collect()
        })
        .unwrap_or_default();

    Ok(summaries)
}

pub async fn fetch_playlist_details(
    api_key: &str,
    id_or_url: &str,
    max_tracks: usize,
) -> Result<YouTubePlaylistDetails, String> {
    let key = api_key.trim();
    if key.is_empty() {
        return Err("Requiere API Key gratuita de YouTube Data API v3 en Ajustes".to_string());
    }
    let playlist_id = extract_playlist_id(id_or_url)
        .ok_or_else(|| "Enlace o ID de playlist inválido. Pega una URL con ?list=... de YouTube o YouTube Music.".to_string())?;
    let c = client()?;

    let meta_url = format!(
        "https://www.googleapis.com/youtube/v3/playlists?part=snippet,contentDetails&id={}&key={}",
        urlencoding::encode(&playlist_id),
        urlencoding::encode(key)
    );
    let mr = c
        .get(&meta_url)
        .send()
        .await
        .map_err(|_| "Error de red al consultar la playlist en YouTube API".to_string())?;
    if !mr.status().is_success() {
        return Err(format!("YouTube API HTTP {}", mr.status()));
    }
    let mj: Value = mr
        .json()
        .await
        .map_err(|_| "Respuesta inválida de YouTube API".to_string())?;
    let meta_item = mj
        .get("items")
        .and_then(|v| v.as_array())
        .and_then(|a| a.first())
        .ok_or_else(|| "Playlist no encontrada o es privada.".to_string())?;
    let meta_snippet = meta_item
        .get("snippet")
        .ok_or_else(|| "Metadata de playlist incompleta.".to_string())?;

    let unesc = |s: &str| {
        s.replace("&amp;", "&")
            .replace("&quot;", "\"")
            .replace("&#39;", "'")
            .replace("&lt;", "<")
            .replace("&gt;", ">")
    };
    let playlist_title = unesc(
        meta_snippet
            .get("title")
            .and_then(|v| v.as_str())
            .unwrap_or("Playlist de YouTube"),
    );
    let playlist_channel = unesc(
        meta_snippet
            .get("channelTitle")
            .and_then(|v| v.as_str())
            .unwrap_or("YouTube"),
    );
    let playlist_thumb = best_thumb(meta_snippet);
    let total_count = meta_item
        .get("contentDetails")
        .and_then(|cd| cd.get("itemCount"))
        .and_then(|v| v.as_u64())
        .unwrap_or(0) as u32;

    let cap = max_tracks.clamp(1, 150);
    let mut raw_items: Vec<(String, Value)> = Vec::new();
    let mut page_token: Option<String> = None;

    for _ in 0..3 {
        if raw_items.len() >= cap {
            break;
        }
        let mut items_url = format!(
            "https://www.googleapis.com/youtube/v3/playlistItems?part=snippet,contentDetails,status&maxResults=50&playlistId={}&key={}",
            urlencoding::encode(&playlist_id),
            urlencoding::encode(key)
        );
        if let Some(ref tok) = page_token {
            items_url.push_str(&format!("&pageToken={}", urlencoding::encode(tok)));
        }
        let ir = c
            .get(&items_url)
            .send()
            .await
            .map_err(|_| "Error de red al leer las canciones de la playlist".to_string())?;
        if !ir.status().is_success() {
            return Err(format!("YouTube API HTTP {}", ir.status()));
        }
        let ij: Value = ir
            .json()
            .await
            .map_err(|_| "Respuesta inválida al leer canciones".to_string())?;

        if let Some(arr) = ij.get("items").and_then(|v| v.as_array()) {
            for item in arr {
                if raw_items.len() >= cap {
                    break;
                }
                let Some(snippet) = item.get("snippet") else {
                    continue;
                };
                let title = snippet.get("title").and_then(|v| v.as_str()).unwrap_or("");
                if title.is_empty() || title == "Private video" || title == "Deleted video" {
                    continue;
                }
                let privacy = item
                    .get("status")
                    .and_then(|s| s.get("privacyStatus"))
                    .and_then(|v| v.as_str())
                    .unwrap_or("public");
                if privacy == "private" {
                    continue;
                }
                let video_id = item
                    .get("contentDetails")
                    .and_then(|cd| cd.get("videoId"))
                    .and_then(|v| v.as_str())
                    .or_else(|| {
                        snippet
                            .get("resourceId")
                            .and_then(|r| r.get("videoId"))
                            .and_then(|v| v.as_str())
                    })
                    .unwrap_or("")
                    .trim();
                if video_id.is_empty() {
                    continue;
                }
                raw_items.push((video_id.to_string(), snippet.clone()));
            }
        }

        page_token = ij
            .get("nextPageToken")
            .and_then(|v| v.as_str())
            .map(|s| s.to_string());
        if page_token.is_none() {
            break;
        }
    }

    // Batch-fetch durations & embeddability in chunks of 50.
    let mut durations: HashMap<String, u64> = HashMap::new();
    let mut embeddable_map: HashMap<String, bool> = HashMap::new();
    let all_ids: Vec<String> = raw_items.iter().map(|(id, _)| id.clone()).collect();
    for chunk in all_ids.chunks(50) {
        let v_url = format!(
            "https://www.googleapis.com/youtube/v3/videos?part=contentDetails,status&id={}&key={}",
            urlencoding::encode(&chunk.join(",")),
            urlencoding::encode(key)
        );
        if let Ok(vr) = c.get(&v_url).send().await {
            if let Ok(vj) = vr.json::<Value>().await {
                if let Some(arr) = vj.get("items").and_then(|v| v.as_array()) {
                    for d in arr {
                        if let Some(id) = d.get("id").and_then(|x| x.as_str()) {
                            embeddable_map.insert(id.to_string(), is_embeddable(d));
                            if let Some(raw) = d
                                .get("contentDetails")
                                .and_then(|cd| cd.get("duration"))
                                .and_then(|s| s.as_str())
                            {
                                durations.insert(id.to_string(), parse_iso8601_duration_ms(raw));
                            }
                        }
                    }
                }
            }
        }
    }

    let mut tracks: Vec<Track> = Vec::new();
    for (vid, snippet) in raw_items {
        if embeddable_map.get(&vid) == Some(&false) {
            continue;
        }
        let dur = durations.get(&vid).copied().unwrap_or(0);
        if let Some(mut tr) = map_item(&vid, &snippet, dur) {
            tr.album = playlist_title.clone();
            if tr.artwork_url.is_none() {
                tr.artwork_url = playlist_thumb.clone();
            }
            tracks.push(tr);
        }
    }

    let summary = YouTubePlaylistSummary {
        id: playlist_id,
        title: playlist_title,
        channel_title: playlist_channel,
        thumbnail_url: playlist_thumb,
        item_count: if total_count > 0 {
            total_count
        } else {
            tracks.len() as u32
        },
    };
    Ok(YouTubePlaylistDetails {
        playlist: summary,
        tracks,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_iso8601_youtube_durations() {
        assert_eq!(parse_iso8601_duration_ms("PT3M42S"), 222_000);
        assert_eq!(parse_iso8601_duration_ms("PT1H2M5S"), 3_725_000);
        assert_eq!(parse_iso8601_duration_ms("PT45S"), 45_000);
        assert_eq!(parse_iso8601_duration_ms(""), 0);
    }

    #[test]
    fn cleans_youtube_music_title_and_artist() {
        let (a, t) = clean_music_metadata(
            "Daft Punk - Instant Crush (Official Video) [HD]",
            "DaftPunkVEVO",
        );
        assert_eq!(a, "Daft Punk");
        assert_eq!(t, "Instant Crush");

        let (a2, t2) = clean_music_metadata("Nights (Official Audio)", "Frank Ocean - Topic");
        assert_eq!(a2, "Frank Ocean");
        assert_eq!(t2, "Nights");
    }

    #[test]
    fn filters_non_embeddable_youtube_videos() {
        let blocked = serde_json::json!({ "status": { "embeddable": false } });
        let allowed = serde_json::json!({ "status": { "embeddable": true } });
        let missing = serde_json::json!({});
        assert!(!is_embeddable(&blocked));
        assert!(is_embeddable(&allowed));
        assert!(is_embeddable(&missing));
    }

    #[test]
    fn extracts_youtube_and_yt_music_playlist_ids() {
        assert_eq!(
            extract_playlist_id("https://music.youtube.com/playlist?list=OLAK5uy_k7abc12345_xyz&si=99"),
            Some("OLAK5uy_k7abc12345_xyz".to_string())
        );
        assert_eq!(
            extract_playlist_id("https://www.youtube.com/watch?v=dQw4w9WgXcQ&list=PL1234567890abcdef"),
            Some("PL1234567890abcdef".to_string())
        );
        assert_eq!(
            extract_playlist_id("OLAK5uy_directAlbumId99"),
            Some("OLAK5uy_directAlbumId99".to_string())
        );
        assert_eq!(extract_playlist_id("https://www.youtube.com/watch?v=abc"), None);
        assert_eq!(extract_playlist_id("not a playlist"), None);
    }
}
