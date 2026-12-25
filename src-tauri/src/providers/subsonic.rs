use crate::models::{AudioFormatInfo, SubsonicConfig, Track, TrackSource};
use rand::Rng;
use serde_json::Value;
use std::time::Duration;

pub fn build_auth_params(username: &str, password: &str, salt: &str) -> String {
    let token = format!("{:x}", md5::compute(format!("{password}{salt}")));
    format!(
        "u={}&t={}&s={}&v=1.16.1&c=AuraPlayer&f=json",
        urlencoding::encode(username),
        token,
        urlencoding::encode(salt)
    )
}

fn random_salt() -> String {
    let mut rng = rand::thread_rng();
    let bytes: [u8; 8] = rng.gen();
    hex::encode(bytes)
}

fn base_url(cfg: &SubsonicConfig) -> Result<String, String> {
    let u = cfg.url.trim().trim_end_matches('/');
    if u.is_empty() {
        return Err("Configura la URL de tu servidor OpenSubsonic / Navidrome.".to_string());
    }
    Ok(u.to_string())
}

fn client() -> Result<reqwest::Client, String> {
    reqwest::Client::builder()
        .timeout(Duration::from_secs(7))
        .user_agent("AuraPlayer/0.1")
        .build()
        .map_err(|e| e.to_string())
}

pub async fn ping(cfg: &SubsonicConfig) -> Result<String, String> {
    let base = base_url(cfg)?;
    let salt = random_salt();
    let auth = build_auth_params(&cfg.username, &cfg.password, &salt);
    let url = format!("{base}/rest/ping.view?{auth}");
    let resp = client()?.get(&url).send().await.map_err(|e| e.to_string())?;
    let json: Value = resp.json().await.map_err(|e| e.to_string())?;
    let sub = json.get("subsonic-response").ok_or("Respuesta inválida del servidor.")?;
    let status = sub.get("status").and_then(|v| v.as_str()).unwrap_or("failed");
    if status != "ok" {
        let msg = sub
            .get("error")
            .and_then(|e| e.get("message"))
            .and_then(|m| m.as_str())
            .unwrap_or("Credenciales inválidas");
        return Err(msg.to_string());
    }
    let ver = sub.get("serverVersion").and_then(|v| v.as_str()).unwrap_or("OpenSubsonic");
    Ok(format!("Conectado ({ver})"))
}

fn map_song(base: &str, auth: &str, v: &Value) -> Option<Track> {
    let id = v.get("id")?.as_str()?;
    let title = v.get("title")?.as_str()?.to_string();
    let artist = v.get("artist").and_then(|x| x.as_str()).unwrap_or("Artista").to_string();
    let album = v.get("album").and_then(|x| x.as_str()).unwrap_or("Álbum").to_string();
    let dur_ms = v.get("duration").and_then(|x| x.as_u64()).unwrap_or(0) * 1000;
    let suffix = v.get("suffix").and_then(|x| x.as_str()).unwrap_or("flac").to_uppercase();
    let lossless = matches!(suffix.as_str(), "FLAC" | "WAV" | "ALAC" | "AIFF");
    let sr = v.get("samplingRate").and_then(|x| x.as_u64()).map(|n| n as u32).unwrap_or(44_100);
    let bd = v.get("bitDepth").and_then(|x| x.as_u64()).map(|n| n as u32);
    let br = v.get("bitRate").and_then(|x| x.as_u64()).map(|n| n as u32);
    let cover_id = v.get("coverArt").and_then(|x| x.as_str());

    let stream_url = format!("{base}/rest/stream.view?id={}&{auth}", urlencoding::encode(id));
    let artwork_url = cover_id.map(|cid| {
        format!(
            "{base}/rest/getCoverArt.view?id={}&size=1000&{auth}",
            urlencoding::encode(cid)
        )
    });

    Some(Track {
        id: format!("subsonic-{id}"),
        title,
        artist,
        album,
        duration_ms: dur_ms,
        source: TrackSource::OpenSubsonic,
        stream_url: Some(stream_url),
        local_path: None,
        artwork_url,
        animated_artwork_url: None,
        format_info: Some(AudioFormatInfo {
            codec: suffix,
            sample_rate: sr,
            bit_depth: bd,
            bitrate_kbps: br,
            channels: 2,
            lossless,
            output_mode: "WASAPI Shared".to_string(),
            lufs_gain_db: 0.0,
            output_device: String::new(),
        }),
        is_live: false,
        provider_label: "OpenSubsonic".to_string(),
        archive_identifier: None,
        youtube_video_id: None,
    })
}

pub async fn browse_or_search(cfg: &SubsonicConfig, query: &str) -> Result<Vec<Track>, String> {
    let base = base_url(cfg)?;
    let salt = random_salt();
    let auth = build_auth_params(&cfg.username, &cfg.password, &salt);
    let c = client()?;

    if query.trim().is_empty() {
        let url = format!("{base}/rest/getRandomSongs.view?size=30&{auth}");
        let resp = c.get(&url).send().await.map_err(|e| e.to_string())?;
        let json: Value = resp.json().await.map_err(|e| e.to_string())?;
        let songs = json
            .get("subsonic-response")
            .and_then(|r| r.get("randomSongs"))
            .and_then(|s| s.get("song"))
            .and_then(|a| a.as_array())
            .map(|arr| arr.iter().filter_map(|v| map_song(&base, &auth, v)).collect())
            .unwrap_or_default();
        return Ok(songs);
    }

    let q = urlencoding::encode(query.trim());
    let url = format!("{base}/rest/search3.view?query={q}&songCount=30&{auth}");
    let resp = c.get(&url).send().await.map_err(|e| e.to_string())?;
    let json: Value = resp.json().await.map_err(|e| e.to_string())?;
    let songs = json
        .get("subsonic-response")
        .and_then(|r| r.get("searchResult3"))
        .and_then(|s| s.get("song"))
        .and_then(|a| a.as_array())
        .map(|arr| arr.iter().filter_map(|v| map_song(&base, &auth, v)).collect())
        .unwrap_or_default();
    Ok(songs)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn subsonic_auth_uses_md5_password_plus_salt() {
        let params = build_auth_params("alice", "secret", "salty123");
        let expected_token = format!("{:x}", md5::compute("secretsalty123"));
        assert!(params.contains("u=alice"));
        assert!(params.contains(&format!("t={expected_token}")));
        assert!(params.contains("s=salty123"));
        assert!(params.contains("c=AuraPlayer"));
    }
}
