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
}
