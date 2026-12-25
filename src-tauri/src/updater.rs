use crate::models::UpdateInfo;
use serde_json::Value;
use std::time::Duration;

pub const GITHUB_REPO: &str = "saolos12/AuraPlayer";
pub const CURRENT_VERSION: &str = env!("CARGO_PKG_VERSION");

const ALLOWED_DOWNLOAD_PREFIX: &str = "https://github.com/saolos12/AuraPlayer/releases/download/";
const FALLBACK_RELEASES_URL: &str = "https://github.com/saolos12/AuraPlayer/releases/latest";

fn parse_version(raw: &str) -> Option<((u64, u64, u64), Option<String>)> {
    let trimmed = raw.trim().trim_start_matches(['v', 'V']);
    let (core, pre) = match trimmed.split_once('-') {
        Some((c, p)) => (c, Some(p.trim().to_string())),
        None => (trimmed, None),
    };
    let mut parts = core.split('.');
    let major = parts.next()?.parse::<u64>().ok()?;
    let minor = parts.next().unwrap_or("0").parse::<u64>().ok()?;
    let patch = parts.next().unwrap_or("0").parse::<u64>().ok()?;
    Some(((major, minor, patch), pre.filter(|s| !s.is_empty())))
}

/// Returns true if `latest` is strictly newer than `current` (semver-aware).
/// Stable releases beat pre-releases of the same (major, minor, patch).
pub fn is_newer_version(current: &str, latest: &str) -> bool {
    let Some((cur_num, cur_pre)) = parse_version(current) else {
        return false;
    };
    let Some((lat_num, lat_pre)) = parse_version(latest) else {
        return false;
    };
    if lat_num != cur_num {
        return lat_num > cur_num;
    }
    match (cur_pre, lat_pre) {
        (Some(_), None) => true,
        (None, Some(_)) => false,
        (Some(c), Some(l)) => l > c,
        (None, None) => false,
    }
}

pub fn pick_asset_url(assets: &[Value], platform: &str, fallback: &str) -> String {
    let is_android = platform.eq_ignore_ascii_case("android");
    let matching = assets.iter().filter_map(|asset| {
        let name = asset.get("name")?.as_str()?.to_lowercase();
        let url = asset.get("browser_download_url")?.as_str()?;
        if !url.starts_with(ALLOWED_DOWNLOAD_PREFIX) {
            return None;
        }
        let matches = if is_android {
            name.ends_with(".apk")
        } else {
            name.ends_with(".exe") || name.ends_with(".msi")
        };
        if matches {
            Some(url.to_string())
        } else {
            None
        }
    });

    for url in matching {
        return url;
    }
    if fallback.starts_with("https://github.com/saolos12/AuraPlayer/releases") {
        fallback.to_string()
    } else {
        FALLBACK_RELEASES_URL.to_string()
    }
}

fn truncate_notes(raw: &str, max_chars: usize) -> String {
    let cleaned = raw.trim().replace("\r\n", "\n");
    if cleaned.chars().count() <= max_chars {
        return cleaned;
    }
    let mut s: String = cleaned.chars().take(max_chars).collect();
    if let Some(idx) = s.rfind(' ') {
        if idx > max_chars / 2 {
            s.truncate(idx);
        }
    }
    s.push('…');
    s
}

pub async fn check_for_update(platform: &str) -> Result<UpdateInfo, String> {
    let url = format!("https://api.github.com/repos/{GITHUB_REPO}/releases/latest");
    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(6))
        .user_agent(format!("AuraPlayer/{CURRENT_VERSION}"))
        .build()
        .map_err(|_| "No se pudo inicializar el comprobador de actualizaciones.".to_string())?;

    let resp = client
        .get(&url)
        .header("Accept", "application/vnd.github+json")
        .send()
        .await
        .map_err(|_| "Sin conexión para buscar actualizaciones.".to_string())?;

    if resp.status().as_u16() == 404 {
        return Ok(UpdateInfo {
            current_version: CURRENT_VERSION.to_string(),
            latest_version: CURRENT_VERSION.to_string(),
            update_available: false,
            release_name: format!("AuraPlayer v{CURRENT_VERSION}"),
            release_notes: String::new(),
            release_url: FALLBACK_RELEASES_URL.to_string(),
            download_url: FALLBACK_RELEASES_URL.to_string(),
            published_at: None,
        });
    }

    if !resp.status().is_success() {
        return Err(format!("GitHub respondió HTTP {}", resp.status().as_u16()));
    }

    let json: Value = resp
        .json()
        .await
        .map_err(|_| "Respuesta inválida al consultar actualizaciones.".to_string())?;

    let tag = json
        .get("tag_name")
        .and_then(|v| v.as_str())
        .unwrap_or(CURRENT_VERSION);
    let latest_version = tag.trim().trim_start_matches(['v', 'V']).to_string();
    let update_available = is_newer_version(CURRENT_VERSION, &latest_version);

    let release_name = json
        .get("name")
        .and_then(|v| v.as_str())
        .filter(|s| !s.trim().is_empty())
        .map(|s| s.to_string())
        .unwrap_or_else(|| format!("AuraPlayer v{latest_version}"));

    let release_notes = json
        .get("body")
        .and_then(|v| v.as_str())
        .map(|s| truncate_notes(s, 420))
        .unwrap_or_default();

    let raw_html_url = json
        .get("html_url")
        .and_then(|v| v.as_str())
        .unwrap_or(FALLBACK_RELEASES_URL);
    let release_url = if raw_html_url.starts_with("https://github.com/saolos12/AuraPlayer/releases") {
        raw_html_url.to_string()
    } else {
        FALLBACK_RELEASES_URL.to_string()
    };

    let assets = json
        .get("assets")
        .and_then(|v| v.as_array())
        .map(|a| a.as_slice())
        .unwrap_or(&[]);
    let download_url = pick_asset_url(assets, platform, &release_url);

    let published_at = json
        .get("published_at")
        .and_then(|v| v.as_str())
        .map(|s| s.to_string());

    Ok(UpdateInfo {
        current_version: CURRENT_VERSION.to_string(),
        latest_version,
        update_available,
        release_name,
        release_notes,
        release_url,
        download_url,
        published_at,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn compares_semver_versions_accurately() {
        assert!(is_newer_version("0.1.0", "0.1.1"));
        assert!(is_newer_version("0.1.0", "v0.2.0"));
        assert!(is_newer_version("0.9.9", "1.0.0"));
        assert!(is_newer_version("0.2.0-beta.1", "0.2.0"));
        assert!(!is_newer_version("0.2.0", "0.2.0-beta.1"));
        assert!(!is_newer_version("0.1.0", "0.1.0"));
        assert!(!is_newer_version("0.2.0", "0.1.9"));
        assert!(!is_newer_version("0.1.0", "invalid"));
    }

    #[test]
    fn picks_platform_release_asset_safely() {
        let assets = vec![
            serde_json::json!({
                "name": "AuraPlayer-0.2.0-arm64.apk",
                "browser_download_url": "https://github.com/saolos12/AuraPlayer/releases/download/v0.2.0/AuraPlayer-0.2.0-arm64.apk"
            }),
            serde_json::json!({
                "name": "AuraPlayer-0.2.0-windows-x64.exe",
                "browser_download_url": "https://github.com/saolos12/AuraPlayer/releases/download/v0.2.0/AuraPlayer-0.2.0-windows-x64.exe"
            }),
            serde_json::json!({
                "name": "evil.exe",
                "browser_download_url": "https://evil.example.com/evil.exe"
            }),
        ];
        let fallback = "https://github.com/saolos12/AuraPlayer/releases/tag/v0.2.0";
        assert!(pick_asset_url(&assets, "android", fallback).ends_with(".apk"));
        assert!(pick_asset_url(&assets, "windows", fallback).ends_with(".exe"));

        let untrusted = vec![serde_json::json!({
            "name": "bad.exe",
            "browser_download_url": "https://evil.example.com/bad.exe"
        })];
        assert_eq!(pick_asset_url(&untrusted, "windows", fallback), fallback);
    }
}
