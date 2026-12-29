use crate::config::user_data_path;
use crate::models::{PlayHistoryEntry, Track, UserLibraryData, UserPlaylist};
use std::fs;
use std::time::{SystemTime, UNIX_EPOCH};

const MAX_HISTORY_ENTRIES: usize = 250;

pub fn now_epoch_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

pub fn load_user_data() -> UserLibraryData {
    let p = user_data_path();
    if let Ok(raw) = fs::read_to_string(&p) {
        if let Ok(data) = serde_json::from_str::<UserLibraryData>(&raw) {
            return data;
        }
    }
    UserLibraryData::default()
}

pub fn save_user_data(data: &UserLibraryData) -> Result<(), String> {
    let p = user_data_path();
    let json = serde_json::to_string_pretty(data).map_err(|e| e.to_string())?;
    fs::write(p, json).map_err(|e| e.to_string())
}

pub fn record_play(data: &mut UserLibraryData, track: Track, now_ms: u64) {
    if track.id.trim().is_empty() || track.title.trim().is_empty() {
        return;
    }
    if let Some(entry) = data.history.iter_mut().find(|e| e.track.id == track.id) {
        entry.play_count = entry.play_count.saturating_add(1);
        entry.last_played_at = now_ms;
        entry.track = track;
    } else {
        data.history.push(PlayHistoryEntry {
            track,
            play_count: 1,
            last_played_at: now_ms,
        });
    }
    data.history
        .sort_by(|a, b| b.last_played_at.cmp(&a.last_played_at));
    if data.history.len() > MAX_HISTORY_ENTRIES {
        data.history.truncate(MAX_HISTORY_ENTRIES);
    }
}

pub fn toggle_favorite(data: &mut UserLibraryData, track: Track) -> bool {
    if let Some(pos) = data.favorites.iter().position(|t| t.id == track.id) {
        data.favorites.remove(pos);
        false
    } else {
        data.favorites.insert(0, track);
        true
    }
}

pub fn create_playlist(
    data: &mut UserLibraryData,
    name: &str,
    description: &str,
    now_ms: u64,
) -> Result<UserPlaylist, String> {
    let clean_name = name.trim();
    if clean_name.is_empty() {
        return Err("El nombre de la playlist no puede estar vacío.".to_string());
    }
    let id = format!("pl-{now_ms}-{:04x}", rand::random::<u16>());
    let pl = UserPlaylist {
        id,
        name: clean_name.chars().take(80).collect(),
        description: description.trim().chars().take(240).collect(),
        created_at: now_ms,
        updated_at: now_ms,
        tracks: Vec::new(),
        cover_url: None,
        source_playlist_id: None,
        source_label: None,
    };
    data.playlists.insert(0, pl.clone());
    Ok(pl)
}

pub fn rename_playlist(
    data: &mut UserLibraryData,
    playlist_id: &str,
    name: &str,
    description: &str,
    now_ms: u64,
) -> Result<(), String> {
    let clean_name = name.trim();
    if clean_name.is_empty() {
        return Err("El nombre de la playlist no puede estar vacío.".to_string());
    }
    let Some(pl) = data.playlists.iter_mut().find(|p| p.id == playlist_id) else {
        return Err("Playlist no encontrada.".to_string());
    };
    pl.name = clean_name.chars().take(80).collect();
    pl.description = description.trim().chars().take(240).collect();
    pl.updated_at = now_ms;
    Ok(())
}

pub fn delete_playlist(data: &mut UserLibraryData, playlist_id: &str) -> Result<(), String> {
    let before = data.playlists.len();
    data.playlists.retain(|p| p.id != playlist_id);
    if data.playlists.len() == before {
        return Err("Playlist no encontrada.".to_string());
    }
    Ok(())
}

pub fn add_track_to_playlist(
    data: &mut UserLibraryData,
    playlist_id: &str,
    track: Track,
    now_ms: u64,
) -> Result<(), String> {
    let Some(pl) = data.playlists.iter_mut().find(|p| p.id == playlist_id) else {
        return Err("Playlist no encontrada.".to_string());
    };
    if !pl.tracks.iter().any(|t| t.id == track.id) {
        pl.tracks.push(track);
        pl.updated_at = now_ms;
    }
    Ok(())
}

pub fn remove_track_from_playlist(
    data: &mut UserLibraryData,
    playlist_id: &str,
    track_id: &str,
    now_ms: u64,
) -> Result<(), String> {
    let Some(pl) = data.playlists.iter_mut().find(|p| p.id == playlist_id) else {
        return Err("Playlist no encontrada.".to_string());
    };
    pl.tracks.retain(|t| t.id != track_id);
    pl.updated_at = now_ms;
    Ok(())
}

pub fn import_external_playlist(
    data: &mut UserLibraryData,
    name: &str,
    description: &str,
    cover_url: Option<String>,
    source_playlist_id: &str,
    source_label: &str,
    tracks: Vec<Track>,
    now_ms: u64,
) -> Result<(UserPlaylist, usize), String> {
    let clean_name = name.trim();
    if clean_name.is_empty() {
        return Err("El nombre de la playlist no puede estar vacío.".to_string());
    }
    let clean_source_id = source_playlist_id.trim();
    if !clean_source_id.is_empty() {
        if let Some(existing) = data
            .playlists
            .iter_mut()
            .find(|p| p.source_playlist_id.as_deref() == Some(clean_source_id))
        {
            let mut added = 0usize;
            for t in tracks {
                if !existing.tracks.iter().any(|x| x.id == t.id) {
                    existing.tracks.push(t);
                    added += 1;
                }
            }
            if cover_url.is_some() {
                existing.cover_url = cover_url;
            }
            existing.source_label = Some(source_label.to_string());
            existing.updated_at = now_ms;
            return Ok((existing.clone(), added));
        }
    }

    let id = format!("pl-{now_ms}-{:04x}", rand::random::<u16>());
    let mut deduped: Vec<Track> = Vec::new();
    for t in tracks {
        if !deduped.iter().any(|x| x.id == t.id) {
            deduped.push(t);
        }
    }
    let added = deduped.len();
    let fallback_cover = cover_url.or_else(|| deduped.first().and_then(|t| t.artwork_url.clone()));
    let pl = UserPlaylist {
        id,
        name: clean_name.chars().take(80).collect(),
        description: description.trim().chars().take(240).collect(),
        created_at: now_ms,
        updated_at: now_ms,
        tracks: deduped,
        cover_url: fallback_cover,
        source_playlist_id: if clean_source_id.is_empty() {
            None
        } else {
            Some(clean_source_id.to_string())
        },
        source_label: Some(source_label.to_string()),
    };
    data.playlists.insert(0, pl.clone());
    Ok((pl, added))
}

pub fn refresh_external_playlist(
    data: &mut UserLibraryData,
    playlist_id: &str,
    tracks: Vec<Track>,
    cover_url: Option<String>,
    now_ms: u64,
) -> Result<usize, String> {
    let Some(pl) = data.playlists.iter_mut().find(|p| p.id == playlist_id) else {
        return Err("Playlist no encontrada.".to_string());
    };
    let mut added = 0usize;
    for t in tracks {
        if !pl.tracks.iter().any(|x| x.id == t.id) {
            pl.tracks.push(t);
            added += 1;
        }
    }
    if cover_url.is_some() {
        pl.cover_url = cover_url;
    }
    pl.updated_at = now_ms;
    Ok(added)
}

pub fn add_tracks_to_playlist(
    data: &mut UserLibraryData,
    playlist_id: &str,
    tracks: Vec<Track>,
    now_ms: u64,
) -> Result<usize, String> {
    let Some(pl) = data.playlists.iter_mut().find(|p| p.id == playlist_id) else {
        return Err("Playlist no encontrada.".to_string());
    };
    let mut added = 0usize;
    for t in tracks {
        if !pl.tracks.iter().any(|x| x.id == t.id) {
            if pl.cover_url.is_none() && t.artwork_url.is_some() {
                pl.cover_url = t.artwork_url.clone();
            }
            pl.tracks.push(t);
            added += 1;
        }
    }
    if added > 0 {
        pl.updated_at = now_ms;
    }
    Ok(added)
}

/// Computes up to `limit` top seed artists weighted by play counts, recency, and favorites.
pub fn top_seed_artists(data: &UserLibraryData, limit: usize) -> Vec<String> {
    use std::collections::HashMap;
    if limit == 0 {
        return Vec::new();
    }
    let mut scores: HashMap<String, (String, u32)> = HashMap::new();
    let add_score = |scores: &mut HashMap<String, (String, u32)>, raw: &str, pts: u32| {
        let name = raw.trim();
        let lower = name.to_lowercase();
        if name.is_empty()
            || matches!(
                lower.as_str(),
                "youtube" | "youtube music" | "desconocido" | "unknown" | "varios artistas"
            )
        {
            return;
        }
        let entry = scores
            .entry(lower)
            .or_insert_with(|| (name.to_string(), 0));
        entry.1 = entry.1.saturating_add(pts);
    };

    for (idx, entry) in data.history.iter().enumerate() {
        let recency_bonus = if idx < 10 { 2 } else { 0 };
        let pts = entry.play_count.saturating_mul(3).saturating_add(recency_bonus);
        add_score(&mut scores, &entry.track.artist, pts);
    }
    for fav in &data.favorites {
        add_score(&mut scores, &fav.artist, 4);
    }

    let mut ranked: Vec<(String, u32)> = scores.into_values().collect();
    ranked.sort_by(|a, b| b.1.cmp(&a.1).then_with(|| a.0.cmp(&b.0)));
    ranked.into_iter().take(limit).map(|(n, _)| n).collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::models::TrackSource;

    fn sample_track(id: &str, title: &str) -> Track {
        Track {
            id: id.to_string(),
            title: title.to_string(),
            artist: "Artist".to_string(),
            album: "YouTube".to_string(),
            duration_ms: 180_000,
            source: TrackSource::YouTube,
            stream_url: None,
            local_path: None,
            artwork_url: None,
            animated_artwork_url: None,
            format_info: None,
            is_live: false,
            provider_label: "YouTube".to_string(),
            archive_identifier: None,
            youtube_video_id: Some(id.to_string()),
        }
    }

    #[test]
    fn tracks_play_counts_and_recency() {
        let mut data = UserLibraryData::default();
        record_play(&mut data, sample_track("a", "Alpha"), 1000);
        record_play(&mut data, sample_track("b", "Beta"), 2000);
        record_play(&mut data, sample_track("a", "Alpha"), 3000);
        assert_eq!(data.history.len(), 2);
        assert_eq!(data.history[0].track.id, "a");
        assert_eq!(data.history[0].play_count, 2);
        assert_eq!(data.history[1].track.id, "b");
        assert_eq!(data.history[1].play_count, 1);
    }

    #[test]
    fn toggles_favorites_cleanly() {
        let mut data = UserLibraryData::default();
        assert!(toggle_favorite(&mut data, sample_track("a", "Alpha")));
        assert_eq!(data.favorites.len(), 1);
        assert!(!toggle_favorite(&mut data, sample_track("a", "Alpha")));
        assert!(data.favorites.is_empty());
    }

    #[test]
    fn manages_playlists_and_deduplicates_tracks() {
        let mut data = UserLibraryData::default();
        let pl = create_playlist(&mut data, "Noche", "Chill vibes", 100).unwrap();
        add_track_to_playlist(&mut data, &pl.id, sample_track("a", "Alpha"), 110).unwrap();
        add_track_to_playlist(&mut data, &pl.id, sample_track("a", "Alpha"), 120).unwrap();
        assert_eq!(data.playlists[0].tracks.len(), 1);

        rename_playlist(&mut data, &pl.id, "Noche v2", "Updated", 130).unwrap();
        assert_eq!(data.playlists[0].name, "Noche v2");

        remove_track_from_playlist(&mut data, &pl.id, "a", 140).unwrap();
        assert!(data.playlists[0].tracks.is_empty());

        delete_playlist(&mut data, &pl.id).unwrap();
        assert!(data.playlists.is_empty());
    }

    #[test]
    fn imports_and_refreshes_external_playlists_without_duplicates() {
        let mut data = UserLibraryData::default();
        let (pl, added) = import_external_playlist(
            &mut data,
            "Nectar",
            "Joji",
            Some("https://img/cover.jpg".to_string()),
            "OLAK5uy_test123",
            "YouTube Music",
            vec![sample_track("a", "Ew"), sample_track("b", "MODUS"), sample_track("a", "Ew")],
            1000,
        )
        .unwrap();
        assert_eq!(added, 2);
        assert_eq!(data.playlists.len(), 1);
        assert_eq!(pl.source_playlist_id.as_deref(), Some("OLAK5uy_test123"));
        assert_eq!(pl.cover_url.as_deref(), Some("https://img/cover.jpg"));

        // Re-importing same source playlist appends only new tracks.
        let (_, added2) = import_external_playlist(
            &mut data,
            "Nectar",
            "Joji",
            Some("https://img/cover2.jpg".to_string()),
            "OLAK5uy_test123",
            "YouTube Music",
            vec![sample_track("b", "MODUS"), sample_track("c", "Tick Tock")],
            2000,
        )
        .unwrap();
        assert_eq!(added2, 1);
        assert_eq!(data.playlists.len(), 1);
        assert_eq!(data.playlists[0].tracks.len(), 3);
        assert_eq!(data.playlists[0].updated_at, 2000);

        // Refresh appends newly discovered tracks.
        let added3 = refresh_external_playlist(
            &mut data,
            &pl.id,
            vec![sample_track("c", "Tick Tock"), sample_track("d", "Daylight")],
            None,
            3000,
        )
        .unwrap();
        assert_eq!(added3, 1);
        assert_eq!(data.playlists[0].tracks.len(), 4);
        assert_eq!(data.playlists[0].cover_url.as_deref(), Some("https://img/cover2.jpg"));
    }

    #[test]
    fn computes_top_seed_artists_and_bulk_adds_tracks() {
        let mut data = UserLibraryData::default();
        let mut t1 = sample_track("1", "Slow Dancing");
        t1.artist = "Joji".to_string();
        t1.artwork_url = Some("https://img/joji.jpg".to_string());
        let mut t2 = sample_track("2", "Nights");
        t2.artist = "Frank Ocean".to_string();
        let mut t3 = sample_track("3", "Glimpse of Us");
        t3.artist = "Joji".to_string();
        let mut t_noise = sample_track("4", "Noise");
        t_noise.artist = "YouTube".to_string();

        record_play(&mut data, t1.clone(), 3000);
        record_play(&mut data, t1.clone(), 3100);
        record_play(&mut data, t2.clone(), 2000);
        record_play(&mut data, t_noise, 1000);
        toggle_favorite(&mut data, t3.clone());

        let seeds = top_seed_artists(&data, 2);
        assert_eq!(seeds, vec!["Joji".to_string(), "Frank Ocean".to_string()]);

        let pl = create_playlist(&mut data, "Mix Álbumes", "", 4000).unwrap();
        let added = add_tracks_to_playlist(&mut data, &pl.id, vec![t1, t2, t3.clone()], 4100).unwrap();
        assert_eq!(added, 3);
        assert_eq!(data.playlists[0].cover_url.as_deref(), Some("https://img/joji.jpg"));
        let added_again = add_tracks_to_playlist(&mut data, &pl.id, vec![t3], 4200).unwrap();
        assert_eq!(added_again, 0);
        assert_eq!(data.playlists[0].tracks.len(), 3);
    }
}
