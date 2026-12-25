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

async fn discover_host(c: &reqwest::Client) -> String {
    if let Ok(resp) = c.get("https://api.audius.co").send().await {
        if let Ok(json) = resp.json::<Value>().await {
            if let Some(host) = json
                .get("data")
                .and_then(|d| d.as_array())
                .and_then(|arr| arr.first())
                .and_then(|v| v.as_str())
            {
                return host.trim_end_matches('/').to_string();
            }
        }
    }
    "https://discoveryprovider.audius.co".to_string()
}

fn map_track(host: &str, item: &Value) -> Option<Track> {
    let id = item.get("id")?.as_str()?;
    let title = item.get("title")?.as_str()?.to_string();
    let artist = item
        .get("user")
        .and_then(|u| u.get("name").or_else(|| u.get("handle")))
        .and_then(|v| v.as_str())
        .unwrap_or("Audius Artist")
        .to_string();
    let duration_s = item.get("duration").and_then(|d| d.as_u64()).unwrap_or(0);
    let artwork_url = item
        .get("artwork")
        .and_then(|a| a.get("1000x1000").or_else(|| a.get("480x480")).or_else(|| a.get("150x150")))
        .and_then(|v| v.as_str())
        .map(|s| s.to_string());
    let stream_url = format!("{host}/v1/tracks/{id}/stream?app_name=AuraPlayer");

    Some(Track {
        id: format!("audius-{id}"),
        title,
        artist,
        album: "Audius".to_string(),
        duration_ms: duration_s * 1000,
        source: TrackSource::Audius,
        stream_url: Some(stream_url),
        local_path: None,
        artwork_url,
        animated_artwork_url: None,
        format_info: Some(AudioFormatInfo {
            codec: "MP3".to_string(),
            sample_rate: 48_000,
            bit_depth: None,
            bitrate_kbps: Some(320),
            channels: 2,
            lossless: false,
            output_mode: "WASAPI Shared".to_string(),
            lufs_gain_db: 0.0,
            output_device: String::new(),
        }),
        is_live: false,
        provider_label: "Audius".to_string(),
        archive_identifier: None,
        youtube_video_id: None,
    })
}

pub async fn trending() -> Result<Vec<Track>, String> {
    let c = client()?;
    let host = discover_host(&c).await;
    let url = format!("{host}/v1/tracks/trending?app_name=AuraPlayer&limit=18");
    let resp = c.get(&url).send().await.map_err(|e| e.to_string())?;
    if !resp.status().is_success() {
        return Err(format!("Audius HTTP {}", resp.status()));
    }
    let json: Value = resp.json().await.map_err(|e| e.to_string())?;
    let tracks = json
        .get("data")
        .and_then(|d| d.as_array())
        .map(|arr| arr.iter().filter_map(|v| map_track(&host, v)).collect())
        .unwrap_or_default();
    Ok(tracks)
}

pub async fn search(query: &str) -> Result<Vec<Track>, String> {
    let c = client()?;
    let host = discover_host(&c).await;
    let q = urlencoding::encode(query);
    let url = format!("{host}/v1/tracks/search?query={q}&app_name=AuraPlayer&limit=18");
    let resp = c.get(&url).send().await.map_err(|e| e.to_string())?;
    if !resp.status().is_success() {
        return Err(format!("Audius HTTP {}", resp.status()));
    }
    let json: Value = resp.json().await.map_err(|e| e.to_string())?;
    let tracks = json
        .get("data")
        .and_then(|d| d.as_array())
        .map(|arr| arr.iter().filter_map(|v| map_track(&host, v)).collect())
        .unwrap_or_default();
    Ok(tracks)
}
