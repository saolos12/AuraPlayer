use crate::models::{AudioFormatInfo, Track, TrackSource};
use serde_json::Value;
use std::time::Duration;

const HOSTS: &[&str] = &[
    "https://de1.api.radio-browser.info",
    "https://at1.api.radio-browser.info",
    "https://nl1.api.radio-browser.info",
];

fn client() -> Result<reqwest::Client, String> {
    reqwest::Client::builder()
        .timeout(Duration::from_secs(6))
        .user_agent("AuraPlayer/0.1")
        .build()
        .map_err(|e| e.to_string())
}

fn map_station(v: &Value) -> Option<Track> {
    let uuid = v.get("stationuuid")?.as_str()?;
    let name = v.get("name")?.as_str()?.trim().to_string();
    let stream_url = v
        .get("url_resolved")
        .or_else(|| v.get("url"))
        .and_then(|x| x.as_str())?
        .to_string();
    if !stream_url.starts_with("http") {
        return None;
    }
    let codec = v
        .get("codec")
        .and_then(|x| x.as_str())
        .filter(|s| !s.is_empty())
        .unwrap_or("MP3")
        .to_uppercase();
    let bitrate = v.get("bitrate").and_then(|x| x.as_u64()).map(|b| b as u32).filter(|&b| b > 0);
    let country = v
        .get("country")
        .and_then(|x| x.as_str())
        .unwrap_or("Radio en vivo")
        .to_string();
    let tags = v
        .get("tags")
        .and_then(|x| x.as_str())
        .unwrap_or("")
        .split(',')
        .take(2)
        .filter(|s| !s.trim().is_empty())
        .collect::<Vec<_>>()
        .join(" · ");
    let favicon = v
        .get("favicon")
        .and_then(|x| x.as_str())
        .filter(|s| s.starts_with("http"))
        .map(|s| s.to_string());

    Some(Track {
        id: format!("radio-{uuid}"),
        title: name,
        artist: if country.is_empty() { "Radio Live".to_string() } else { country },
        album: if tags.is_empty() { "Emisora en vivo".to_string() } else { tags },
        duration_ms: 0,
        source: TrackSource::RadioBrowser,
        stream_url: Some(stream_url),
        local_path: None,
        artwork_url: favicon,
        animated_artwork_url: None,
        format_info: Some(AudioFormatInfo {
            codec: codec.clone(),
            sample_rate: 44_100,
            bit_depth: None,
            bitrate_kbps: bitrate,
            channels: 2,
            lossless: codec == "FLAC",
            output_mode: "WASAPI Shared".to_string(),
            lufs_gain_db: 0.0,
            output_device: String::new(),
        }),
        is_live: true,
        provider_label: "Radio Live".to_string(),
        archive_identifier: None,
        youtube_video_id: None,
    })
}

async fn fetch_from_hosts(path: &str) -> Result<Vec<Track>, String> {
    let c = client()?;
    let mut last_err = String::new();
    for host in HOSTS {
        let url = format!("{host}{path}");
        match c.get(&url).send().await {
            Ok(resp) if resp.status().is_success() => {
                if let Ok(json) = resp.json::<Value>().await {
                    let tracks = json
                        .as_array()
                        .map(|arr| arr.iter().filter_map(map_station).collect())
                        .unwrap_or_default();
                    return Ok(tracks);
                }
            }
            Ok(resp) => last_err = format!("Radio Browser HTTP {}", resp.status()),
            Err(e) => last_err = e.to_string(),
        }
    }
    Err(if last_err.is_empty() {
        "No se pudo conectar con Radio Browser.".to_string()
    } else {
        last_err
    })
}

pub async fn top() -> Result<Vec<Track>, String> {
    fetch_from_hosts("/json/stations/topvote/18?hidebroken=true").await
}

pub async fn search(query: &str) -> Result<Vec<Track>, String> {
    let q = urlencoding::encode(query.trim());
    fetch_from_hosts(&format!("/json/stations/byname/{q}?limit=18&hidebroken=true&order=votes&reverse=true")).await
}
