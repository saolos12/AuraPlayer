use crate::config::sub_cache_dir;
use crate::models::{LyricLine, LyricWord, LyricsPayload};
use lofty::file::TaggedFileExt;
use serde_json::Value;
use sha2::{Digest, Sha256};
use std::fs;
use std::path::Path;
use std::sync::OnceLock;
use std::time::Duration;

fn cache_key(s: &str) -> String {
    let mut h = Sha256::new();
    h.update(s.as_bytes());
    hex::encode(&h.finalize()[..12])
}

fn client() -> Result<&'static reqwest::Client, String> {
    static CLIENT: OnceLock<reqwest::Client> = OnceLock::new();
    if let Some(c) = CLIENT.get() {
        return Ok(c);
    }
    let built = reqwest::Client::builder()
        .timeout(Duration::from_secs(7))
        .user_agent("AuraPlayer/0.1 (Windows; open-source player)")
        .build()
        .map_err(|e| e.to_string())?;
    let _ = CLIENT.set(built);
    CLIENT
        .get()
        .ok_or_else(|| "No se pudo inicializar cliente HTTP.".to_string())
}

fn parse_timestamp_ms(ts: &str) -> Option<u64> {
    let mut parts = ts.trim().split(':');
    let mins: u64 = parts.next()?.parse().ok()?;
    let sec_part = parts.next()?;
    let mut sp = sec_part.split('.');
    let secs: u64 = sp.next()?.parse().ok()?;
    let frac_str = sp.next().unwrap_or("0");
    let frac_ms: u64 = match frac_str.len() {
        0 => 0,
        1 => frac_str.parse::<u64>().ok()? * 100,
        2 => frac_str.parse::<u64>().ok()? * 10,
        _ => frac_str[..3].parse::<u64>().ok()?,
    };
    Some(mins * 60_000 + secs * 1000 + frac_ms)
}

fn parse_word_tags(content: &str, line_start_ms: u64) -> (String, Vec<LyricWord>) {
    let mut words: Vec<LyricWord> = Vec::new();
    let mut plain = String::new();
    let mut rest = content;
    let mut current_start = line_start_ms;
    let mut saw_tag = false;

    while let Some(open) = rest.find('<') {
        let before = &rest[..open];
        if !before.trim().is_empty() && saw_tag {
            words.push(LyricWord {
                start_ms: current_start,
                end_ms: current_start + 350,
                text: before.to_string(),
            });
            plain.push_str(before);
        } else if !before.is_empty() {
            plain.push_str(before);
        }
        let after_open = &rest[open + 1..];
        if let Some(close) = after_open.find('>') {
            let tag = &after_open[..close];
            if let Some(ms) = parse_timestamp_ms(tag) {
                saw_tag = true;
                if let Some(last) = words.last_mut() {
                    last.end_ms = ms.max(last.start_ms + 40);
                }
                current_start = ms;
                rest = &after_open[close + 1..];
                continue;
            }
        }
        plain.push('<');
        rest = after_open;
    }

    if !rest.is_empty() {
        if saw_tag && !rest.trim().is_empty() {
            words.push(LyricWord {
                start_ms: current_start,
                end_ms: current_start + 450,
                text: rest.to_string(),
            });
        }
        plain.push_str(rest);
    }

    (plain.trim().to_string(), if saw_tag { words } else { Vec::new() })
}

pub fn parse_lrc(raw: &str, source: &str) -> LyricsPayload {
    let mut offset_ms: i64 = 0;
    let mut entries: Vec<(u64, String, Vec<LyricWord>)> = Vec::new();
    let mut any_word_sync = false;

    for line in raw.lines() {
        let trimmed = line.trim();
        if trimmed.is_empty() {
            continue;
        }
        if let Some(off) = trimmed.strip_prefix("[offset:").and_then(|s| s.strip_suffix(']')) {
            offset_ms = off.trim().parse().unwrap_or(0);
            continue;
        }
        // Skip metadata tags like [ar:...], [ti:...], [al:...]
        if trimmed.starts_with('[') && !trimmed.chars().nth(1).map(|c| c.is_ascii_digit()).unwrap_or(false) {
            continue;
        }

        let mut timestamps = Vec::new();
        let mut cursor = trimmed;
        while cursor.starts_with('[') {
            if let Some(close) = cursor.find(']') {
                let inner = &cursor[1..close];
                if let Some(ms) = parse_timestamp_ms(inner) {
                    let adj = (ms as i64 - offset_ms).max(0) as u64;
                    timestamps.push(adj);
                    cursor = &cursor[close + 1..];
                    continue;
                }
            }
            break;
        }

        if timestamps.is_empty() {
            continue;
        }

        for ts in timestamps {
            let (text, words) = parse_word_tags(cursor, ts);
            if !words.is_empty() {
                any_word_sync = true;
            }
            entries.push((ts, text, words));
        }
    }

    if entries.is_empty() {
        return LyricsPayload {
            source: source.to_string(),
            synced: false,
            word_synced: false,
            lines: Vec::new(),
            plain_text: Some(raw.to_string()),
        };
    }

    entries.sort_by_key(|e| e.0);

    // Filter consecutive empty lines and compute end_ms + interlude markers.
    let mut lines: Vec<LyricLine> = Vec::new();
    for (i, (start, text, mut words)) in entries.into_iter().enumerate() {
        let next_start = if i + 1 < 0 { 0 } else { 0 };
        let _ = next_start;
        if text.trim().is_empty() {
            continue;
        }
        if let Some(prev) = lines.last_mut() {
            prev.end_ms = start.max(prev.start_ms + 400);
            if let Some(lw) = prev.words.last_mut() {
                if lw.end_ms > prev.end_ms || lw.end_ms <= lw.start_ms {
                    lw.end_ms = prev.end_ms;
                }
            }
            // Insert visual instrumental interlude on gaps > 5.5 seconds.
            if start.saturating_sub(prev.end_ms) > 5500 {
                // Handled below via separate pass so `prev` borrow ends cleanly.
            }
        }
        if let Some(lw) = words.last_mut() {
            if lw.end_ms <= lw.start_ms {
                lw.end_ms = start + 1200;
            }
        }
        lines.push(LyricLine {
            start_ms: start,
            end_ms: start + 4200,
            text,
            words,
            translation: None,
            is_interlude: false,
        });
    }

    // Second pass: set accurate end_ms and insert instrumental interlude markers.
    let mut final_lines: Vec<LyricLine> = Vec::with_capacity(lines.len() + 4);
    if let Some(first) = lines.first() {
        if first.start_ms >= 5500 {
            final_lines.push(LyricLine {
                start_ms: 0,
                end_ms: first.start_ms,
                text: String::new(),
                words: Vec::new(),
                translation: None,
                is_interlude: true,
            });
        }
    }
    for i in 0..lines.len() {
        let mut cur = lines[i].clone();
        if i + 1 < lines.len() {
            let next_start = lines[i + 1].start_ms;
            let gap = next_start.saturating_sub(cur.start_ms);
            if gap > 7500 {
                // Cap active lyric hold around 5s then show interlude progress until next line.
                let interlude_start = cur.start_ms + 4500;
                cur.end_ms = interlude_start;
                if let Some(lw) = cur.words.last_mut() {
                    lw.end_ms = lw.end_ms.min(interlude_start);
                }
                final_lines.push(cur);
                final_lines.push(LyricLine {
                    start_ms: interlude_start,
                    end_ms: next_start,
                    text: String::new(),
                    words: Vec::new(),
                    translation: None,
                    is_interlude: true,
                });
                continue;
            } else {
                cur.end_ms = next_start.max(cur.start_ms + 400);
                if let Some(lw) = cur.words.last_mut() {
                    lw.end_ms = cur.end_ms.max(lw.start_ms + 60);
                }
            }
        }
        final_lines.push(cur);
    }

    LyricsPayload {
        source: source.to_string(),
        synced: true,
        word_synced: any_word_sync,
        lines: final_lines,
        plain_text: None,
    }
}

fn read_local_sidecar_or_embedded(local_path: &str) -> Option<LyricsPayload> {
    let p = Path::new(local_path);
    for ext in ["elrc", "lrc"] {
        let sidecar = p.with_extension(ext);
        if sidecar.is_file() {
            if let Ok(raw) = fs::read_to_string(&sidecar) {
                return Some(parse_lrc(&raw, if ext == "elrc" { "Archivo .elrc" } else { "Archivo .lrc" }));
            }
        }
    }
    if let Ok(tagged) = lofty::probe::Probe::open(p).and_then(|pr| pr.read()) {
        for tag in tagged.tags() {
            for item in tag.items() {
                if item.key() == &lofty::tag::ItemKey::Lyrics {
                    if let Some(txt) = item.value().text() {
                        if !txt.trim().is_empty() {
                            return Some(parse_lrc(txt, "Etiqueta embebida"));
                        }
                    }
                }
            }
        }
    }
    None
}

fn has_synced_lyrics(v: &Value) -> bool {
    v.get("syncedLyrics")
        .and_then(|x| x.as_str())
        .map(|s| !s.trim().is_empty())
        .unwrap_or(false)
}

pub fn pick_best_lrclib_match<'a>(arr: &'a [Value], duration_ms: u64) -> Option<&'a Value> {
    if arr.is_empty() {
        return None;
    }
    if duration_ms > 0 {
        let target_s = duration_ms as f64 / 1000.0;
        let closest_synced = arr
            .iter()
            .filter(|v| has_synced_lyrics(v))
            .filter_map(|v| {
                let d = v.get("duration").and_then(|x| x.as_f64())?;
                Some((v, (d - target_s).abs()))
            })
            .min_by(|a, b| a.1.partial_cmp(&b.1).unwrap_or(std::cmp::Ordering::Equal));
        if let Some((best, diff_s)) = closest_synced {
            if diff_s <= 12.0 {
                return Some(best);
            }
        }
    }
    arr.iter()
        .find(|v| has_synced_lyrics(v))
        .or_else(|| arr.first())
}

async fn query_lrclib(title: &str, artist: &str, album: &str, duration_ms: u64) -> Option<LyricsPayload> {
    let c = client().ok()?;
    let dur_s = duration_ms / 1000;
    let get_url = format!(
        "https://lrclib.net/api/get?track_name={}&artist_name={}&album_name={}{}",
        urlencoding::encode(title),
        urlencoding::encode(artist),
        urlencoding::encode(album),
        if dur_s > 0 { format!("&duration={dur_s}") } else { String::new() }
    );
    let search_url = format!(
        "https://lrclib.net/api/search?q={}",
        urlencoding::encode(format!("{artist} {title}").trim())
    );

    let parse_json = |v: &Value| -> Option<LyricsPayload> {
        if let Some(synced) = v.get("syncedLyrics").and_then(|x| x.as_str()).filter(|s| !s.trim().is_empty()) {
            return Some(parse_lrc(synced, "LRCLIB"));
        }
        if let Some(plain) = v.get("plainLyrics").and_then(|x| x.as_str()).filter(|s| !s.trim().is_empty()) {
            return Some(LyricsPayload {
                source: "LRCLIB (Texto)".to_string(),
                synced: false,
                word_synced: false,
                lines: Vec::new(),
                plain_text: Some(plain.to_string()),
            });
        }
        None
    };

    let skip_get = album.trim().is_empty() || album.trim().eq_ignore_ascii_case("YouTube");
    if skip_get {
        if let Ok(resp) = c.get(&search_url).send().await {
            if resp.status().is_success() {
                if let Ok(arr) = resp.json::<Vec<Value>>().await {
                    if let Some(best) = pick_best_lrclib_match(&arr, duration_ms) {
                        return parse_json(best);
                    }
                }
            }
        }
        return None;
    }

    let (get_res, search_res) = tokio::join!(c.get(&get_url).send(), c.get(&search_url).send());

    let mut plain_fallback: Option<LyricsPayload> = None;
    if let Ok(resp) = get_res {
        if resp.status().is_success() {
            if let Ok(v) = resp.json::<Value>().await {
                if let Some(payload) = parse_json(&v) {
                    if payload.synced {
                        return Some(payload);
                    }
                    plain_fallback = Some(payload);
                }
            }
        }
    }

    if let Ok(resp) = search_res {
        if resp.status().is_success() {
            if let Ok(arr) = resp.json::<Vec<Value>>().await {
                if let Some(best) = pick_best_lrclib_match(&arr, duration_ms) {
                    if let Some(payload) = parse_json(best) {
                        if payload.synced || plain_fallback.is_none() {
                            return Some(payload);
                        }
                    }
                }
            }
        }
    }
    plain_fallback
}

pub async fn fetch_lyrics(
    title: &str,
    artist: &str,
    album: &str,
    duration_ms: u64,
    local_path: Option<&str>,
) -> Option<LyricsPayload> {
    if let Some(lp) = local_path {
        if let Some(local) = read_local_sidecar_or_embedded(lp) {
            return Some(local);
        }
    }
    if title.trim().is_empty() {
        return None;
    }

    let dir = sub_cache_dir("lyrics-cache");
    let key = cache_key(&format!("{artist}||{title}||{album}"));
    let cache_file = dir.join(format!("{key}.json"));
    if let Ok(raw) = fs::read_to_string(&cache_file) {
        if let Ok(payload) = serde_json::from_str::<LyricsPayload>(&raw) {
            return Some(payload);
        }
    }

    let res = query_lrclib(title, artist, album, duration_ms).await?;
    if let Ok(json) = serde_json::to_string(&res) {
        let _ = fs::write(&cache_file, json);
    }
    Some(res)
}

pub async fn translate_lines(lines: &[String], target_lang: &str) -> Result<Vec<String>, String> {
    let lang = if target_lang.trim().is_empty() { "es" } else { target_lang.trim() };
    let key_input = format!("{lang}||{}", lines.join("\n"));
    let cache_file = sub_cache_dir("lyrics-cache").join(format!("tr-{}.json", cache_key(&key_input)));
    if let Ok(raw) = fs::read_to_string(&cache_file) {
        if let Ok(cached) = serde_json::from_str::<Vec<String>>(&raw) {
            if cached.len() == lines.len() {
                return Ok(cached);
            }
        }
    }

    let c = client()?;
    let mut out = vec![String::new(); lines.len()];
    // Chunk into batches <= 380 chars to respect MyMemory free API query limits.
    let mut i = 0;
    while i < lines.len() {
        let mut batch: Vec<(usize, String)> = Vec::new();
        let mut len = 0usize;
        while i < lines.len() {
            let l = lines[i].trim().to_string();
            if l.is_empty() {
                i += 1;
                continue;
            }
            if !batch.is_empty() && len + l.len() + 3 > 380 {
                break;
            }
            len += l.len() + 3;
            batch.push((i, l));
            i += 1;
        }
        if batch.is_empty() {
            continue;
        }
        let joined = batch
            .iter()
            .map(|(_, s)| s.as_str())
            .collect::<Vec<_>>()
            .join("\n");
        let url = format!(
            "https://api.mymemory.translated.net/get?q={}&langpair=autodetect|{}",
            urlencoding::encode(&joined),
            urlencoding::encode(lang)
        );
        if let Ok(resp) = c.get(&url).send().await {
            if let Ok(json) = resp.json::<Value>().await {
                if let Some(tr_text) = json
                    .get("responseData")
                    .and_then(|d| d.get("translatedText"))
                    .and_then(|t| t.as_str())
                {
                    let parts: Vec<&str> = tr_text.split('\n').collect();
                    for (bi, (orig_idx, _)) in batch.iter().enumerate() {
                        if let Some(p) = parts.get(bi) {
                            out[*orig_idx] = p.trim().to_string();
                        }
                    }
                }
            }
        }
    }

    if let Ok(json) = serde_json::to_string(&out) {
        let _ = fs::write(&cache_file, json);
    }
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_standard_lrc_and_detects_interludes() {
        let raw = "[ti:Test]\n[00:10.00]First line\n[00:13.50]Second line\n[00:25.00]After solo\n";
        let payload = parse_lrc(raw, "Test");
        assert!(payload.synced);
        assert!(!payload.word_synced);
        assert!(payload.lines.iter().any(|l| l.is_interlude), "should detect intro and mid-song interlude");
        let lyric_texts: Vec<&str> = payload
            .lines
            .iter()
            .filter(|l| !l.is_interlude)
            .map(|l| l.text.as_str())
            .collect();
        assert_eq!(lyric_texts, vec!["First line", "Second line", "After solo"]);
    }

    #[test]
    fn parses_word_by_word_elrc() {
        let raw = "[00:01.00]<00:01.00>Hello <00:01.40>world <00:01.90>tonight\n[00:03.20]<00:03.20>Keep <00:03.70>glowing\n";
        let payload = parse_lrc(raw, "ELRC");
        assert!(payload.synced);
        assert!(payload.word_synced);
        assert_eq!(payload.lines[0].text, "Hello world tonight");
        assert_eq!(payload.lines[0].words.len(), 3);
        assert_eq!(payload.lines[0].words[0].start_ms, 1000);
        assert_eq!(payload.lines[0].words[1].start_ms, 1400);
    }

    #[test]
    fn falls_back_to_plain_text_when_unsynced() {
        let raw = "Just plain poetry\nWithout timestamps";
        let payload = parse_lrc(raw, "Plain");
        assert!(!payload.synced);
        assert!(payload.plain_text.is_some());
    }

    #[test]
    fn picks_duration_closest_synced_lrclib_candidate() {
        let arr = vec![
            serde_json::json!({
                "id": 1,
                "duration": 295.0,
                "syncedLyrics": "[00:01.00]Extended remix"
            }),
            serde_json::json!({
                "id": 2,
                "duration": 212.0,
                "syncedLyrics": "[00:01.00]Exact track"
            }),
            serde_json::json!({
                "id": 3,
                "duration": 210.0,
                "plainLyrics": "Unsynced closest"
            }),
        ];
        let best = pick_best_lrclib_match(&arr, 210_000).expect("should match");
        assert_eq!(best.get("id").and_then(|x| x.as_i64()), Some(2));
    }
}
