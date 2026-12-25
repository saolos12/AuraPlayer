use crate::config::{library_path, sub_cache_dir};
use crate::models::{AudioFormatInfo, Track, TrackSource};
use lofty::file::{AudioFile, TaggedFileExt};
use lofty::prelude::Accessor;
use sha2::{Digest, Sha256};
use std::fs;
use std::path::{Path, PathBuf};
use walkdir::WalkDir;

const AUDIO_EXTS: &[&str] = &["flac", "wav", "alac", "m4a", "mp3", "ogg", "opus", "aiff"];

pub fn load_library() -> Vec<Track> {
    let p = library_path();
    if let Ok(raw) = fs::read_to_string(&p) {
        if let Ok(tracks) = serde_json::from_str::<Vec<Track>>(&raw) {
            return tracks;
        }
    }
    Vec::new()
}

pub fn save_library(tracks: &[Track]) -> Result<(), String> {
    let p = library_path();
    let json = serde_json::to_string_pretty(tracks).map_err(|e| e.to_string())?;
    fs::write(p, json).map_err(|e| e.to_string())
}

fn hash_path(p: &str) -> String {
    let mut h = Sha256::new();
    h.update(p.as_bytes());
    hex::encode(&h.finalize()[..12])
}

fn find_folder_cover(dir: &Path) -> Option<String> {
    for name in [
        "cover.jpg",
        "cover.png",
        "cover.webp",
        "folder.jpg",
        "folder.png",
        "front.jpg",
        "front.png",
    ] {
        let p = dir.join(name);
        if p.is_file() {
            return Some(p.to_string_lossy().to_string());
        }
    }
    None
}

pub fn find_animated_cover(path: &Path) -> Option<String> {
    let dir = path.parent()?;
    for name in ["canvas.mp4", "cover.mp4", "animated.mp4", "cover.webm"] {
        let p = dir.join(name);
        if p.is_file() {
            return Some(p.to_string_lossy().to_string());
        }
    }
    None
}

pub fn scan_folder(folder: &str) -> Result<Vec<Track>, String> {
    let root = PathBuf::from(folder);
    if !root.exists() || !root.is_dir() {
        return Err("La carpeta seleccionada no existe o no es accesible.".to_string());
    }

    let art_dir = sub_cache_dir("art-cache");
    let mut found: Vec<Track> = Vec::new();

    for entry in WalkDir::new(&root)
        .follow_links(false)
        .into_iter()
        .filter_map(|e| e.ok())
    {
        if !entry.file_type().is_file() {
            continue;
        }
        let path = entry.path();
        let ext = path
            .extension()
            .and_then(|s| s.to_str())
            .unwrap_or("")
            .to_lowercase();
        if !AUDIO_EXTS.contains(&ext.as_str()) {
            continue;
        }

        let path_str = path.to_string_lossy().to_string();
        let id = format!("local-{}", hash_path(&path_str));
        let fallback_title = path
            .file_stem()
            .and_then(|s| s.to_str())
            .unwrap_or("Sin título")
            .to_string();

        let mut title = fallback_title;
        let mut artist = "Artista desconocido".to_string();
        let mut album = path
            .parent()
            .and_then(|p| p.file_name())
            .and_then(|s| s.to_str())
            .unwrap_or("Biblioteca Local")
            .to_string();
        let mut duration_ms = 0u64;
        let mut artwork_path: Option<String> = None;

        let lossless = matches!(ext.as_str(), "flac" | "wav" | "alac" | "aiff");
        let mut sample_rate = 44_100u32;
        let mut bit_depth: Option<u32> = None;
        let mut bitrate_kbps: Option<u32> = None;
        let mut channels = 2u32;

        if let Ok(tagged) = lofty::probe::Probe::open(path).and_then(|p| p.read()) {
            let props = tagged.properties();
            duration_ms = props.duration().as_millis() as u64;
            sample_rate = props.sample_rate().unwrap_or(44_100);
            bit_depth = props.bit_depth().map(|b| b as u32);
            bitrate_kbps = props.audio_bitrate();
            channels = props.channels().map(|c| c as u32).unwrap_or(2);

            if let Some(tag) = tagged.primary_tag().or_else(|| tagged.first_tag()) {
                if let Some(t) = tag.title() {
                    if !t.trim().is_empty() {
                        title = t.to_string();
                    }
                }
                if let Some(a) = tag.artist() {
                    if !a.trim().is_empty() {
                        artist = a.to_string();
                    }
                }
                if let Some(al) = tag.album() {
                    if !al.trim().is_empty() {
                        album = al.to_string();
                    }
                }
                if let Some(pic) = tag.pictures().first() {
                    let pic_ext = match pic.mime_type() {
                        Some(lofty::picture::MimeType::Png) => "png",
                        Some(lofty::picture::MimeType::Unknown(ref m)) if m.contains("webp") => "webp",
                        _ => "jpg",
                    };
                    let art_file = art_dir.join(format!("{}.{}", hash_path(&path_str), pic_ext));
                    if !art_file.exists() {
                        let _ = fs::write(&art_file, pic.data());
                    }
                    if art_file.exists() {
                        artwork_path = Some(art_file.to_string_lossy().to_string());
                    }
                }
            }
        }

        if artwork_path.is_none() {
            if let Some(dir) = path.parent() {
                artwork_path = find_folder_cover(dir);
            }
        }

        let animated_artwork_url = find_animated_cover(path);

        found.push(Track {
            id,
            title,
            artist,
            album,
            duration_ms,
            source: TrackSource::Local,
            stream_url: None,
            local_path: Some(path_str),
            artwork_url: artwork_path,
            animated_artwork_url,
            format_info: Some(AudioFormatInfo {
                codec: ext.to_uppercase(),
                sample_rate,
                bit_depth,
                bitrate_kbps,
                channels,
                lossless,
                output_mode: "WASAPI Shared".to_string(),
                lufs_gain_db: 0.0,
                output_device: String::new(),
            }),
            is_live: false,
            provider_label: if lossless {
                "Local Hi-Res".to_string()
            } else {
                "Local".to_string()
            },
            archive_identifier: None,
            youtube_video_id: None,
        });
    }

    found.sort_by(|a, b| a.artist.to_lowercase().cmp(&b.artist.to_lowercase()).then(a.title.to_lowercase().cmp(&b.title.to_lowercase())));
    Ok(found)
}
