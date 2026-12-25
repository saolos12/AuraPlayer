use crate::config::sub_cache_dir;
use crate::library::local::find_animated_cover;
use crate::models::{ArtworkResolution, PaletteColors};
use image::GenericImageView;
use serde_json::Value;
use sha2::{Digest, Sha256};
use std::fs;
use std::path::Path;
use std::time::Duration;

fn cache_key(s: &str) -> String {
    let mut h = Sha256::new();
    h.update(s.as_bytes());
    hex::encode(&h.finalize()[..12])
}

fn client() -> Result<reqwest::Client, String> {
    reqwest::Client::builder()
        .timeout(Duration::from_secs(7))
        .user_agent("AuraPlayer/0.1 (contact: auraplayer@local)")
        .build()
        .map_err(|e| e.to_string())
}

fn boost_saturation(rgb: [f32; 3], factor: f32) -> [f32; 3] {
    let lum = 0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2];
    let max_c = rgb[0].max(rgb[1]).max(rgb[2]);
    let min_c = rgb[0].min(rgb[1]).min(rgb[2]);
    let sat = if max_c > 0.001 { (max_c - min_c) / max_c } else { 0.0 };
    // Only enrich colors that genuinely carry hue; leave monochrome covers refined.
    let f = if sat > 0.08 { factor } else { 1.0 };
    [
        (lum + (rgb[0] - lum) * f).clamp(0.02, 0.94),
        (lum + (rgb[1] - lum) * f).clamp(0.02, 0.94),
        (lum + (rgb[2] - lum) * f).clamp(0.02, 0.94),
    ]
}

pub fn extract_palette_from_bytes(bytes: &[u8]) -> PaletteColors {
    let img = match image::load_from_memory(bytes) {
        Ok(i) => i.thumbnail(56, 56),
        Err(_) => return PaletteColors::default(),
    };

    let mut buckets: Vec<(u32, f32, f32, f32, f32)> = Vec::new();
    let mut all_r = 0.0f32;
    let mut all_g = 0.0f32;
    let mut all_b = 0.0f32;
    let mut total = 0.0f32;

    for (_, _, px) in img.pixels() {
        let [r8, g8, b8, a8] = px.0;
        if a8 < 180 {
            continue;
        }
        let r = r8 as f32 / 255.0;
        let g = g8 as f32 / 255.0;
        let b = b8 as f32 / 255.0;
        all_r += r;
        all_g += g;
        all_b += b;
        total += 1.0;

        let max_c = r.max(g).max(b);
        let min_c = r.min(g).min(b);
        let sat = if max_c > 0.001 { (max_c - min_c) / max_c } else { 0.0 };
        let lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
        // Favor true album hues and saturated midtones over pure black/white margins.
        let non_extreme = if lum < 0.06 || lum > 0.94 { 0.35 } else { 1.0 };
        let weight = (0.42 + sat * 2.8 + (1.0 - (lum - 0.46).abs() * 1.3).max(0.0) * 0.75) * non_extreme;
        let qr = (r8 / 28) as u32;
        let qg = (g8 / 28) as u32;
        let qb = (b8 / 28) as u32;
        let key = (qr << 10) | (qg << 5) | qb;

        if let Some(slot) = buckets.iter_mut().find(|bkt| bkt.0 == key) {
            slot.1 += r * weight;
            slot.2 += g * weight;
            slot.3 += b * weight;
            slot.4 += weight;
        } else {
            buckets.push((key, r * weight, g * weight, b * weight, weight));
        }
    }

    if total < 1.0 || buckets.is_empty() {
        return PaletteColors::default();
    }

    buckets.sort_by(|a, b| b.4.partial_cmp(&a.4).unwrap_or(std::cmp::Ordering::Equal));

    let mut chosen: Vec<[f32; 3]> = Vec::with_capacity(4);
    for (_, sr, sg, sb, w) in &buckets {
        let c = boost_saturation([sr / w, sg / w, sb / w], 1.24);
        let distinct = chosen.iter().all(|prev| {
            let dr = prev[0] - c[0];
            let dg = prev[1] - c[1];
            let db = prev[2] - c[2];
            (dr * dr + dg * dg + db * db).sqrt() > 0.16
        });
        if distinct {
            chosen.push(c);
            if chosen.len() == 4 {
                break;
            }
        }
    }

    // Relax distance if cover is mostly monochromatic so we still get smooth tonal gradients.
    let avg = boost_saturation([all_r / total, all_g / total, all_b / total], 1.20);
    while chosen.len() < 4 {
        let idx = chosen.len() as f32;
        let scale = 0.58 + idx * 0.22;
        chosen.push([
            (avg[0] * scale).clamp(0.04, 0.88),
            (avg[1] * scale).clamp(0.04, 0.88),
            (avg[2] * scale).clamp(0.04, 0.88),
        ]);
    }

    // Build 4 balanced atmospheric colors preserving the cover's real hues while keeping lyrics crisp.
    let mut colors = [[0.0f32; 3]; 4];
    for i in 0..4 {
        let mut c = chosen[i];
        let lum = 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
        if i == 0 {
            // Deep base anchored to the album's primary hue (0.06..0.22).
            let target = lum.clamp(0.06, 0.22);
            let scale = if lum > 0.001 { target / lum } else { 1.0 };
            c = [
                (c[0] * scale).clamp(0.02, 0.65),
                (c[1] * scale).clamp(0.02, 0.65),
                (c[2] * scale).clamp(0.02, 0.65),
            ];
        } else {
            // Vivid flowing tones (0.18..0.64) — colorful yet dark enough for white lyrics.
            let target = lum.clamp(0.18, 0.64);
            let scale = if lum > 0.001 { target / lum } else { 1.0 };
            c = [
                (c[0] * scale).clamp(0.04, 0.90),
                (c[1] * scale).clamp(0.04, 0.90),
                (c[2] * scale).clamp(0.04, 0.90),
            ];
        }
        colors[i] = c;
    }

    // Pick most saturated tone as accent and lift if needed for dark backgrounds.
    let accent_src = chosen
        .iter()
        .copied()
        .max_by(|a, b| {
            let sa = a.iter().copied().fold(0.0f32, f32::max) - a.iter().copied().fold(1.0f32, f32::min);
            let sb = b.iter().copied().fold(0.0f32, f32::max) - b.iter().copied().fold(1.0f32, f32::min);
            sa.partial_cmp(&sb).unwrap_or(std::cmp::Ordering::Equal)
        })
        .unwrap_or([0.85, 0.72, 0.54]);

    let accent_hex = ensure_readable_accent_hex(accent_src);
    PaletteColors { colors, accent_hex }
}

pub fn ensure_readable_accent_hex(rgb: [f32; 3]) -> String {
    let [mut r, mut g, mut b] = rgb;
    let lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    if lum < 0.52 {
        let lift = (0.58 - lum) * 0.92;
        r = (r + lift).clamp(0.0, 1.0);
        g = (g + lift).clamp(0.0, 1.0);
        b = (b + lift).clamp(0.0, 1.0);
    }
    format!(
        "#{:02x}{:02x}{:02x}",
        (r * 255.0).round() as u8,
        (g * 255.0).round() as u8,
        (b * 255.0).round() as u8
    )
}

fn norm_tokens(s: &str) -> Vec<String> {
    s.to_lowercase()
        .split(|c: char| !c.is_alphanumeric())
        .filter(|t| t.len() >= 2 || (t.len() == 1 && t.chars().next().is_some_and(|ch| ch.is_alphanumeric())))
        .map(|t| t.to_string())
        .collect()
}

fn norm_compact(s: &str) -> String {
    s.to_lowercase()
        .chars()
        .filter(|c| c.is_alphanumeric() || c.is_whitespace())
        .collect::<String>()
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
}

pub fn matches_itunes_track(query_title: &str, query_artist: &str, result_track: &str, result_artist: &str) -> bool {
    let qt = norm_compact(query_title);
    let rt = norm_compact(result_track);
    if qt.is_empty() || rt.is_empty() {
        return false;
    }
    let qa = norm_compact(query_artist);
    let ra = norm_compact(result_artist);
    let artist_ok = qa.is_empty()
        || ra.is_empty()
        || ra.contains(&qa)
        || qa.contains(&ra)
        || {
            let qa_toks = norm_tokens(query_artist);
            let ra_toks = norm_tokens(result_artist);
            !qa_toks.is_empty() && qa_toks.iter().any(|t| t.len() >= 3 && ra_toks.contains(t))
        };

    if rt == qt || rt.contains(&qt) || qt.contains(&rt) {
        return artist_ok;
    }

    let qt_toks = norm_tokens(query_title);
    let rt_toks = norm_tokens(result_track);
    if qt_toks.is_empty() || rt_toks.is_empty() {
        return false;
    }
    let overlap = qt_toks.iter().filter(|t| rt_toks.contains(t)).count();
    artist_ok && overlap * 2 >= qt_toks.len()
}

async fn lookup_itunes_uhd(title: &str, artist: &str) -> Option<String> {
    let term = format!("{artist} {title}");
    if term.trim().is_empty() {
        return None;
    }
    let url = format!(
        "https://itunes.apple.com/search?media=music&entity=song&limit=6&term={}",
        urlencoding::encode(term.trim())
    );
    let resp = client().ok()?.get(&url).send().await.ok()?;
    let json: Value = resp.json().await.ok()?;
    let arr = json.get("results")?.as_array()?;
    let matched = arr.iter().find(|item| {
        let rt = item.get("trackName").and_then(|v| v.as_str()).unwrap_or("");
        let ra = item.get("artistName").and_then(|v| v.as_str()).unwrap_or("");
        matches_itunes_track(title, artist, rt, ra)
    })?;
    let art100 = matched.get("artworkUrl100")?.as_str()?;
    Some(art100.replace("100x100bb", "3000x3000bb"))
}

async fn lookup_cover_art_archive(title: &str, artist: &str) -> Option<String> {
    if title.trim().is_empty() || artist.trim().is_empty() {
        return None;
    }
    let query = format!("recording:\"{title}\" AND artist:\"{artist}\"");
    let url = format!(
        "https://musicbrainz.org/ws/2/recording?query={}&limit=2&fmt=json",
        urlencoding::encode(&query)
    );
    let resp = client().ok()?.get(&url).send().await.ok()?;
    let json: Value = resp.json().await.ok()?;
    let mbid = json
        .get("recordings")?
        .as_array()?
        .first()?
        .get("releases")?
        .as_array()?
        .first()?
        .get("id")?
        .as_str()?;
    let caa_url = format!("https://coverartarchive.org/release/{mbid}/front-1200");
    let head = client().ok()?.head(&caa_url).send().await.ok()?;
    if head.status().is_success() {
        Some(caa_url)
    } else {
        None
    }
}

async fn download_art_bytes(url: &str) -> Option<Vec<u8>> {
    // Use 600x600 iTunes variant for fast palette download while UI still renders 3000x3000.
    let fast_url = url.replace("3000x3000bb", "600x600bb");
    let c = client().ok()?;
    let resp = c.get(&fast_url).send().await.ok()?;
    if !resp.status().is_success() {
        return None;
    }
    resp.bytes().await.ok().map(|b| b.to_vec())
}

pub async fn resolve_artwork_and_palette(
    title: &str,
    artist: &str,
    current_artwork: Option<&str>,
    local_path: Option<&str>,
    ultra_hd_enabled: bool,
    animated_enabled: bool,
) -> ArtworkResolution {
    let mut source = "native".to_string();

    // 1. Resolve Ultra-HD album cover first so palette matches the ACTUAL displayed cover art.
    let mut ultra_hd_url: Option<String> = None;
    if ultra_hd_enabled && !title.trim().is_empty() {
        let dir = sub_cache_dir("art-meta-v2");
        let meta_file = dir.join(format!("{}.txt", cache_key(&format!("{artist}||{title}"))));
        if let Ok(cached) = fs::read_to_string(&meta_file) {
            let trimmed = cached.trim();
            if !trimmed.is_empty() {
                ultra_hd_url = Some(trimmed.to_string());
                source = "uhd-cache".to_string();
            }
        } else if let Some(itunes) = lookup_itunes_uhd(title, artist).await {
            let _ = fs::write(&meta_file, &itunes);
            ultra_hd_url = Some(itunes);
            source = "itunes-uhd".to_string();
        } else if let Some(caa) = lookup_cover_art_archive(title, artist).await {
            let _ = fs::write(&meta_file, &caa);
            ultra_hd_url = Some(caa);
            source = "cover-art-archive".to_string();
        }
    }

    // 2. Download palette bytes from Ultra-HD cover first; fall back to native/video artwork.
    let mut palette_bytes: Option<Vec<u8>> = None;
    if let Some(ref uhd) = ultra_hd_url {
        palette_bytes = download_art_bytes(uhd).await;
    }

    if palette_bytes.is_none() {
        if let Some(art) = current_artwork {
            if art.starts_with("http://") || art.starts_with("https://") {
                palette_bytes = download_art_bytes(art).await;
            } else if Path::new(art).is_file() {
                palette_bytes = fs::read(art).ok();
            }
        }
    }

    let palette = palette_bytes
        .as_deref()
        .map(extract_palette_from_bytes)
        .unwrap_or_default();

    let animated_url = if animated_enabled {
        local_path.and_then(|p| find_animated_cover(Path::new(p)))
    } else {
        None
    };

    ArtworkResolution {
        artwork_url: current_artwork.map(|s| s.to_string()),
        ultra_hd_url,
        animated_url,
        palette,
        source,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn palette_extraction_returns_four_clamped_colors_and_readable_accent() {
        let mut img = image::RgbaImage::new(16, 16);
        for (x, y, px) in img.enumerate_pixels_mut() {
            if x < 8 {
                *px = image::Rgba([210, 48, 36, 255]);
            } else if y < 8 {
                *px = image::Rgba([235, 168, 42, 255]);
            } else {
                *px = image::Rgba([24, 34, 62, 255]);
            }
        }
        let mut bytes = Vec::new();
        img.write_to(&mut std::io::Cursor::new(&mut bytes), image::ImageFormat::Png)
            .unwrap();

        let pal = extract_palette_from_bytes(&bytes);
        assert_eq!(pal.colors.len(), 4);
        assert!(pal.accent_hex.starts_with('#') && pal.accent_hex.len() == 7);
        for c in pal.colors {
            let lum = 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
            assert!(lum <= 0.68, "atmosphere color too bright: {lum}");
        }
    }

    #[test]
    fn dark_accent_is_lifted_for_readability() {
        let hex = ensure_readable_accent_hex([0.05, 0.06, 0.08]);
        let r = u8::from_str_radix(&hex[1..3], 16).unwrap() as f32 / 255.0;
        let g = u8::from_str_radix(&hex[3..5], 16).unwrap() as f32 / 255.0;
        let b = u8::from_str_radix(&hex[5..7], 16).unwrap() as f32 / 255.0;
        let lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
        assert!(lum >= 0.45, "accent luminance too dark: {lum}");
    }

    #[test]
    fn rejects_unrelated_itunes_cover_matches() {
        assert!(!matches_itunes_track(
            "Exit",
            "YoungBoy Never Broke Again",
            "150 Bands",
            "HUGEL, YoungBoy Never Broke Again & Arya XO"
        ));
        assert!(matches_itunes_track(
            "Exit",
            "YoungBoy Never Broke Again",
            "Exit",
            "YoungBoy Never Broke Again"
        ));
        assert!(matches_itunes_track(
            "Instant Crush",
            "Daft Punk",
            "Instant Crush (feat. Julian Casablancas)",
            "Daft Punk"
        ));
    }
}
