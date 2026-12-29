pub mod archive;
pub mod audius;
pub mod jamendo;
pub mod radiobrowser;
pub mod subsonic;
pub mod youtube;

use crate::models::{AppConfig, ProviderStatus, Track, UnifiedFeedResult};

pub async fn unified_featured(cfg: &AppConfig, seed_artists: &[String]) -> UnifiedFeedResult {
    let yt_key = cfg.youtube_api_key.clone();
    let yt_fut = async {
        if yt_key.trim().is_empty() {
            Err("Configura tu API Key de YouTube para empezar".to_string())
        } else {
            youtube::personalized_featured(&yt_key, seed_artists).await
        }
    };

    if !cfg.enable_free_libraries {
        return collect_primary_only(yt_fut.await);
    }

    let jamendo_id = cfg.jamendo_client_id.clone();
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
        yt_fut
    );

    collect_results(r_yt, r_audius, r_archive, r_radio, r_jamendo)
}

pub async fn unified_search(cfg: &AppConfig, query: &str) -> UnifiedFeedResult {
    if query.trim().is_empty() {
        return unified_featured(cfg, &[]).await;
    }

    let yt_key = cfg.youtube_api_key.clone();
    let yt_fut = async {
        if yt_key.trim().is_empty() {
            Err("Configura tu API Key de YouTube para empezar".to_string())
        } else {
            youtube::search(&yt_key, query).await
        }
    };

    if !cfg.enable_free_libraries {
        return collect_primary_only(yt_fut.await);
    }

    let jamendo_id = cfg.jamendo_client_id.clone();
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
        yt_fut
    );

    collect_results(r_yt, r_audius, r_archive, r_radio, r_jamendo)
}

fn collect_primary_only(r_yt: Result<Vec<Track>, String>) -> UnifiedFeedResult {
    let mut tracks = Vec::new();
    let mut statuses = Vec::new();
    match r_yt {
        Ok(list) => {
            statuses.push(ProviderStatus {
                provider: "YouTube".to_string(),
                count: list.len(),
                error: None,
            });
            tracks.extend(list);
        }
        Err(e) => {
            statuses.push(ProviderStatus {
                provider: "YouTube".to_string(),
                count: 0,
                error: Some(e),
            });
        }
    }
    UnifiedFeedResult { tracks, statuses }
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

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn queries_only_youtube_when_free_libraries_disabled() {
        let mut cfg = AppConfig::default();
        cfg.youtube_api_key = String::new();
        cfg.enable_free_libraries = false;
        let res = unified_featured(&cfg, &[]).await;
        assert_eq!(res.statuses.len(), 1);
        assert_eq!(res.statuses[0].provider, "YouTube");
        assert!(res.statuses[0].error.is_some());
        assert!(res.tracks.is_empty());
    }
}
