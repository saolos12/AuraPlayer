pub mod archive;
pub mod audius;
pub mod jamendo;
pub mod radiobrowser;
pub mod subsonic;
pub mod youtube;

use crate::models::{AppConfig, ProviderStatus, Track, UnifiedFeedResult};

pub async fn unified_featured(cfg: &AppConfig) -> UnifiedFeedResult {
    let jamendo_id = cfg.jamendo_client_id.clone();
    let yt_key = cfg.youtube_api_key.clone();
    let (r_audius, r_archive, r_radio, r_jamendo, r_yt) = tokio::join!(
        audius::trending(),
        archive::featured(),
        radiobrowser::top(),
        async {
            if jamendo_id.trim().is_empty() {
                Err("Sin Client ID (opcional en Ajustes)".to_string())
            } else {
                jamendo::fetch(&jamendo_id, None).await
            }
        },
        async {
            if yt_key.trim().is_empty() {
                Err("Sin API Key (opcional en Ajustes)".to_string())
            } else {
                youtube::featured(&yt_key).await
            }
        }
    );

    collect_results(r_yt, r_audius, r_archive, r_radio, r_jamendo)
}

pub async fn unified_search(cfg: &AppConfig, query: &str) -> UnifiedFeedResult {
    if query.trim().is_empty() {
        return unified_featured(cfg).await;
    }
    let jamendo_id = cfg.jamendo_client_id.clone();
    let yt_key = cfg.youtube_api_key.clone();
    let (r_audius, r_archive, r_radio, r_jamendo, r_yt) = tokio::join!(
        audius::search(query),
        archive::search(query),
        radiobrowser::search(query),
        async {
            if jamendo_id.trim().is_empty() {
                Err("Sin Client ID (opcional en Ajustes)".to_string())
            } else {
                jamendo::fetch(&jamendo_id, Some(query)).await
            }
        },
        async {
            if yt_key.trim().is_empty() {
                Err("Sin API Key (opcional en Ajustes)".to_string())
            } else {
                youtube::search(&yt_key, query).await
            }
        }
    );

    collect_results(r_yt, r_audius, r_archive, r_radio, r_jamendo)
}

fn collect_results(
    r_yt: Result<Vec<Track>, String>,
    r_audius: Result<Vec<Track>, String>,
    r_archive: Result<Vec<Track>, String>,
    r_radio: Result<Vec<Track>, String>,
    r_jamendo: Result<Vec<Track>, String>,
) -> UnifiedFeedResult {
    let mut tracks = Vec::new();
    let mut statuses = Vec::new();

    for (name, res) in [
        ("YouTube", r_yt),
        ("Audius", r_audius),
        ("Internet Archive", r_archive),
        ("Radio Browser", r_radio),
        ("Jamendo", r_jamendo),
    ] {
        match res {
            Ok(list) => {
                statuses.push(ProviderStatus {
                    provider: name.to_string(),
                    count: list.len(),
                    error: None,
                });
                tracks.extend(list);
            }
            Err(e) => {
                statuses.push(ProviderStatus {
                    provider: name.to_string(),
                    count: 0,
                    error: Some(e),
                });
            }
        }
    }

    UnifiedFeedResult { tracks, statuses }
}
