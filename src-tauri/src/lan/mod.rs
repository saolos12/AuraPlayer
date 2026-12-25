use crate::models::{AppConfig, LanRemoteState, LanServerInfo};
use std::time::Duration;

pub const LAN_PORT: u16 = 47921;

pub fn check_pin(expected: &str, provided: Option<&str>) -> bool {
    let exp = expected.trim();
    if exp.is_empty() {
        return false;
    }
    matches!(provided.map(str::trim), Some(p) if p == exp)
}

#[derive(Debug, PartialEq, Eq)]
pub struct ParsedHttpRequest {
    pub method: String,
    pub path: String,
    pub query: String,
    pub pin: Option<String>,
    pub body: String,
}

pub fn parse_http_request(raw: &str) -> Option<ParsedHttpRequest> {
    let (head, body) = raw.split_once("\r\n\r\n").or_else(|| raw.split_once("\n\n"))?;
    let mut lines = head.lines();
    let req_line = lines.next()?.trim();
    let mut parts = req_line.split_whitespace();
    let method = parts.next()?.to_uppercase();
    let full_path = parts.next()?;
    let (path, query) = full_path
        .split_once('?')
        .map(|(p, q)| (p.to_string(), q.to_string()))
        .unwrap_or_else(|| (full_path.to_string(), String::new()));

    let mut pin = None;
    for line in lines {
        if let Some((k, v)) = line.split_once(':') {
            if k.trim().eq_ignore_ascii_case("x-aura-pin") {
                pin = Some(v.trim().to_string());
            }
        }
    }

    Some(ParsedHttpRequest {
        method,
        path,
        query,
        pin,
        body: body.trim_end_matches('\0').to_string(),
    })
}

pub fn extract_query_param(query: &str, key: &str) -> Option<String> {
    for pair in query.split('&') {
        if let Some((k, v)) = pair.split_once('=') {
            if k == key {
                return Some(v.to_string());
            }
        }
    }
    None
}

pub fn sanitize_youtube_id(raw: &str) -> String {
    raw.chars()
        .filter(|c| c.is_ascii_alphanumeric() || *c == '_' || *c == '-')
        .take(20)
        .collect()
}

pub fn build_yt_player_html(video_id: &str) -> String {
    let safe_id = sanitize_youtube_id(video_id);
    format!(
        r#"<!doctype html>
<html lang="es">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1" />
<meta name="referrer" content="strict-origin-when-cross-origin" />
<style>
  html,body,#player{{margin:0;padding:0;width:100%;height:100%;background:#000;overflow:hidden;}}
</style>
</head>
<body>
<div id="player"></div>
<script>
(function() {{
  var initialId = "{safe_id}";
  var player = null;
  var ready = false;
  var pendingId = initialId;
  var pendingVolume = 100;
  var wantPlay = true;
  var retryTimer = null;
  var pauseRecoverTimer = null;
  var recoverCount = 0;
  var lastDiagAt = 0;
  var timer = null;

  // Keep mobile YouTube iframe from auto-pausing when Android app enters background.
  try {{
    Object.defineProperty(document, "hidden", {{ get: function() {{ return false; }}, configurable: true }});
    Object.defineProperty(document, "webkitHidden", {{ get: function() {{ return false; }}, configurable: true }});
    Object.defineProperty(document, "visibilityState", {{ get: function() {{ return "visible"; }}, configurable: true }});
  }} catch (_) {{}}
  try {{
    var swallow = function(ev) {{ ev.stopImmediatePropagation(); }};
    document.addEventListener("visibilitychange", swallow, true);
    document.addEventListener("webkitvisibilitychange", swallow, true);
    window.addEventListener("visibilitychange", swallow, true);
    window.addEventListener("webkitvisibilitychange", swallow, true);
    window.addEventListener("pagehide", swallow, true);
    window.addEventListener("blur", swallow, true);
  }} catch (_) {{}}

  function post(msg) {{
    try {{
      msg.source = "aura-yt";
      window.parent.postMessage(msg, "*");
    }} catch (_) {{}}
  }}

  function ensureAudible() {{
    if (!player || !ready || !wantPlay) return;
    var targetVol = isFinite(pendingVolume) && pendingVolume > 0 ? pendingVolume : 100;
    try {{
      if (player.isMuted && player.isMuted()) player.unMute();
    }} catch (_) {{}}
    try {{
      if (player.getVolume && player.getVolume() < 1) {{
        player.setVolume(targetVol);
      }}
    }} catch (_) {{}}
  }}

  function postDiag(stateVal) {{
    if (!player) return;
    try {{
      var st = (typeof stateVal === "number") ? stateVal : (player.getPlayerState ? player.getPlayerState() : -99);
      var mu = player.isMuted ? player.isMuted() : "?";
      var vl = player.getVolume ? player.getVolume() : "?";
      var ct = player.getCurrentTime ? Math.round(player.getCurrentTime() * 10) / 10 : 0;
      post({{ type: "diag", state: st, muted: mu, vol: vl, t: ct }});
    }} catch (_) {{}}
  }}

  function emitProgress() {{
    if (!player || !ready) return;
    ensureAudible();
    try {{
      var cur = player.getCurrentTime ? player.getCurrentTime() : 0;
      var dur = player.getDuration ? player.getDuration() : 0;
      post({{ type: "progress", positionMs: Math.round(cur * 1000), durationMs: Math.round(dur * 1000) }});
      var now = Date.now();
      if (now - lastDiagAt >= 2000) {{
        lastDiagAt = now;
        postDiag();
      }}
    }} catch (_) {{}}
  }}

  function startProgress() {{
    if (timer) clearInterval(timer);
    timer = setInterval(emitProgress, 80);
  }}

  window.onYouTubeIframeAPIReady = function() {{
    player = new YT.Player("player", {{
      width: "100%",
      height: "100%",
      videoId: pendingId,
      host: "https://www.youtube.com",
      playerVars: {{
        autoplay: 1,
        mute: 0,
        controls: 0,
        disablekb: 1,
        fs: 0,
        iv_load_policy: 3,
        rel: 0,
        playsinline: 1,
        enablejsapi: 1,
        origin: window.location.origin
      }},
      events: {{
        onReady: function() {{
          ready = true;
          ensureAudible();
          try {{ player.setVolume(pendingVolume); }} catch (_) {{}}
          try {{ if (pendingId && wantPlay) player.playVideo(); }} catch (_) {{}}
          startProgress();
          post({{ type: "ready" }});
          emitProgress();
        }},
        onStateChange: function(e) {{
          if (e.data === 1 || e.data === 3) ensureAudible();
          postDiag(e.data);
          post({{ type: "state", state: e.data }});
          if (e.data === 1 || e.data === 2) {{
            if (retryTimer) {{ clearTimeout(retryTimer); retryTimer = null; }}
            emitProgress();
          }}
          if (e.data === 1) {{
            recoverCount = 0;
            if (pauseRecoverTimer) {{
              clearTimeout(pauseRecoverTimer);
              pauseRecoverTimer = null;
            }}
          }}
          if ((e.data === 2 || e.data === 3) && wantPlay && recoverCount < 3) {{
            if (pauseRecoverTimer) clearTimeout(pauseRecoverTimer);
            var delayMs = e.data === 2 ? 250 : 900;
            pauseRecoverTimer = setTimeout(function() {{
              pauseRecoverTimer = null;
              if (!player || !ready || !wantPlay) return;
              try {{
                var st = player.getPlayerState ? player.getPlayerState() : -99;
                if (st === 2 || st === 3) {{
                  recoverCount += 1;
                  ensureAudible();
                  player.playVideo();
                }}
              }} catch (_) {{}}
            }}, delayMs);
          }}
          if ((e.data === 5 || e.data === -1) && wantPlay) {{
            if (retryTimer) clearTimeout(retryTimer);
            retryTimer = setTimeout(function() {{
              if (!player || !ready || !wantPlay) return;
              try {{ ensureAudible(); player.playVideo(); }} catch (_) {{}}
            }}, 180);
          }}
          if (e.data === 0) post({{ type: "ended" }});
        }},
        onError: function(e) {{
          post({{ type: "error", code: e.data }});
        }}
      }}
    }});
  }};

  window.addEventListener("message", function(ev) {{
    var d = ev.data;
    if (!d || d.target !== "aura-yt") return;
    if (d.type === "load" && typeof d.videoId === "string") {{
      var clean = d.videoId.replace(/[^A-Za-z0-9_-]/g, "").slice(0, 20);
      pendingId = clean;
      wantPlay = true;
      recoverCount = 0;
      if (player && ready && clean) {{
        try {{ player.loadVideoById({{ videoId: clean, startSeconds: 0 }}); }} catch (_) {{}}
        ensureAudible();
        try {{ player.playVideo(); }} catch (_) {{}}
      }}
    }} else if (d.type === "play" && player && ready) {{
      wantPlay = true;
      recoverCount = 0;
      ensureAudible();
      try {{ player.playVideo(); }} catch (_) {{}}
    }} else if (d.type === "pause" && player && ready) {{
      wantPlay = false;
      recoverCount = 0;
      if (retryTimer) {{ clearTimeout(retryTimer); retryTimer = null; }}
      if (pauseRecoverTimer) {{ clearTimeout(pauseRecoverTimer); pauseRecoverTimer = null; }}
      try {{ player.pauseVideo(); }} catch (_) {{}}
    }} else if (d.type === "seek" && player && ready) {{
      try {{
        player.seekTo(Math.max(0, (d.value || 0) / 1000), true);
        emitProgress();
      }} catch (_) {{}}
    }} else if (d.type === "volume") {{
      var rawV = Number(d.value);
      if (isFinite(rawV)) {{
        var v = Math.round(Math.max(0, Math.min(1, rawV)) * 100);
        pendingVolume = v;
        if (player && ready) {{
          try {{
            if (v > 0 && player.isMuted && player.isMuted()) player.unMute();
            player.setVolume(v);
          }} catch (_) {{}}
        }}
      }}
    }}
  }});

  var s = document.createElement("script");
  s.src = "https://www.youtube.com/iframe_api";
  s.async = true;
  document.head.appendChild(s);
}})();
</script>
</body>
</html>"#
    )
}

pub fn detect_local_ipv4s() -> Vec<String> {
    let mut ips = Vec::new();
    if let Ok(sock) = std::net::UdpSocket::bind("0.0.0.0:0") {
        if sock.connect("8.8.8.8:80").is_ok() {
            if let Ok(addr) = sock.local_addr() {
                let ip = addr.ip().to_string();
                if ip != "0.0.0.0" && !ips.contains(&ip) {
                    ips.push(ip);
                }
            }
        }
    }
    if let Ok(sock) = std::net::UdpSocket::bind("0.0.0.0:0") {
        if sock.connect("192.168.1.1:80").is_ok() {
            if let Ok(addr) = sock.local_addr() {
                let ip = addr.ip().to_string();
                if ip != "0.0.0.0" && !ips.contains(&ip) {
                    ips.push(ip);
                }
            }
        }
    }
    ips
}

pub fn build_server_info(cfg: &AppConfig) -> LanServerInfo {
    LanServerInfo {
        enabled: cfg.lan_remote_enabled && !cfg!(target_os = "android"),
        local_ips: if cfg!(target_os = "android") {
            Vec::new()
        } else {
            detect_local_ipv4s()
        },
        port: LAN_PORT,
        pin: cfg.lan_pin.clone(),
    }
}

async fn send_response(
    stream: &mut tokio::net::TcpStream,
    status: u16,
    content_type: &str,
    body: &str,
) -> std::io::Result<()> {
    use tokio::io::AsyncWriteExt;
    let reason = match status {
        200 => "OK",
        400 => "Bad Request",
        401 => "Unauthorized",
        403 => "Forbidden",
        404 => "Not Found",
        _ => "Error",
    };
    let header = format!(
        "HTTP/1.1 {status} {reason}\r\nContent-Type: {content_type}\r\nContent-Length: {}\r\nAccess-Control-Allow-Origin: *\r\nAccess-Control-Allow-Headers: Content-Type, X-Aura-Pin\r\nReferrer-Policy: strict-origin-when-cross-origin\r\nConnection: close\r\n\r\n",
        body.len()
    );
    stream.write_all(header.as_bytes()).await?;
    stream.write_all(body.as_bytes()).await?;
    Ok(())
}

async fn send_json(stream: &mut tokio::net::TcpStream, status: u16, body: &str) -> std::io::Result<()> {
    send_response(stream, status, "application/json; charset=utf-8", body).await
}

#[cfg(not(target_os = "android"))]
pub fn spawn_lan_server(app: tauri::AppHandle) {
    use crate::commands::AppState;
    use serde::Deserialize;
    use tauri::{Emitter, Manager};
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    use tokio::net::TcpListener;

    #[derive(Deserialize)]
    struct ControlBody {
        action: String,
        value: Option<f64>,
    }

    tauri::async_runtime::spawn(async move {
        let addr = format!("0.0.0.0:{LAN_PORT}");
        let listener = match TcpListener::bind(&addr).await {
            Ok(l) => l,
            Err(e) => {
                eprintln!("AuraPlayer LAN server failed to bind {addr}: {e}");
                return;
            }
        };

        loop {
            let (mut stream, peer_addr) = match listener.accept().await {
                Ok(pair) => pair,
                Err(_) => continue,
            };

            let app_clone = app.clone();
            tokio::spawn(async move {
                let mut buf = vec![0u8; 8192];
                let n = match tokio::time::timeout(Duration::from_secs(3), stream.read(&mut buf)).await {
                    Ok(Ok(n)) if n > 0 => n,
                    _ => return,
                };
                let raw = String::from_utf8_lossy(&buf[..n]).to_string();
                let Some(req) = parse_http_request(&raw) else {
                    let _ = send_json(&mut stream, 400, r#"{"error":"bad request"}"#).await;
                    return;
                };

                // Local-only YouTube IFrame proxy (real HTTP Referer for Tauri v2 release builds).
                if req.method == "GET" && req.path == "/yt-player" {
                    if !peer_addr.ip().is_loopback() {
                        let _ = send_json(&mut stream, 403, r#"{"error":"loopback only"}"#).await;
                        return;
                    }
                    let vid = extract_query_param(&req.query, "v").unwrap_or_default();
                    let html = build_yt_player_html(&vid);
                    let _ = send_response(&mut stream, 200, "text/html; charset=utf-8", &html).await;
                    return;
                }

                if req.method == "OPTIONS" {
                    let resp = "HTTP/1.1 204 No Content\r\nAccess-Control-Allow-Origin: *\r\nAccess-Control-Allow-Headers: Content-Type, X-Aura-Pin\r\nAccess-Control-Allow-Methods: GET, POST, OPTIONS\r\nConnection: close\r\n\r\n";
                    let _ = stream.write_all(resp.as_bytes()).await;
                    return;
                }

                let Some(state) = app_clone.try_state::<AppState>() else {
                    let _ = send_json(&mut stream, 503, r#"{"error":"not ready"}"#).await;
                    return;
                };

                let (enabled, pin) = state
                    .config
                    .lock()
                    .map(|c| (c.lan_remote_enabled, c.lan_pin.clone()))
                    .unwrap_or((false, String::new()));

                if !enabled {
                    let _ = send_json(&mut stream, 403, r#"{"error":"lan disabled"}"#).await;
                    return;
                }

                if req.method == "GET" && req.path == "/api/ping" {
                    let _ = send_json(&mut stream, 200, r#"{"app":"AuraPlayer","version":"0.1.0"}"#).await;
                    return;
                }

                if !check_pin(&pin, req.pin.as_deref()) {
                    let _ = send_json(&mut stream, 401, r#"{"error":"invalid pin"}"#).await;
                    return;
                }

                if req.method == "GET" && req.path == "/api/state" {
                    let playback = state.audio.state_snapshot();
                    let companion = state.companion.snapshot();
                    let companion_mode = playback.companion_mode;
                    let host = detect_local_ipv4s().into_iter().next().unwrap_or_default();
                    let payload = LanRemoteState {
                        host,
                        playback,
                        companion,
                        companion_mode,
                    };
                    if let Ok(json) = serde_json::to_string(&payload) {
                        let _ = send_json(&mut stream, 200, &json).await;
                    }
                    return;
                }

                if req.method == "POST" && req.path == "/api/control" {
                    let Ok(body) = serde_json::from_str::<ControlBody>(&req.body) else {
                        let _ = send_json(&mut stream, 400, r#"{"error":"invalid json"}"#).await;
                        return;
                    };
                    let pb = state.audio.state_snapshot();
                    let is_comp = pb.companion_mode;
                    match body.action.as_str() {
                        "toggle" => {
                            if is_comp {
                                state.companion.control("toggle", None);
                            } else if pb.is_playing {
                                state.audio.pause();
                            } else {
                                state.audio.resume();
                            }
                        }
                        "next" => {
                            if is_comp {
                                state.companion.control("next", None);
                            } else {
                                let _ = app_clone.emit("lan:queue-nav", "next");
                            }
                        }
                        "prev" => {
                            if is_comp {
                                state.companion.control("prev", None);
                            } else {
                                let _ = app_clone.emit("lan:queue-nav", "prev");
                            }
                        }
                        "seek" => {
                            let ms = body.value.unwrap_or(0.0).max(0.0) as u64;
                            if is_comp {
                                state.companion.control("seek", Some(ms));
                            } else {
                                state.audio.seek(ms);
                            }
                        }
                        "volume" => {
                            let v = body.value.unwrap_or(0.8).clamp(0.0, 1.0) as f32;
                            state.audio.set_volume(v);
                        }
                        _ => {
                            let _ = send_json(&mut stream, 400, r#"{"error":"unknown action"}"#).await;
                            return;
                        }
                    }
                    let _ = send_json(&mut stream, 200, r#"{"ok":true}"#).await;
                    return;
                }

                let _ = send_json(&mut stream, 404, r#"{"error":"not found"}"#).await;
            });
        }
    });
}

#[cfg(target_os = "android")]
pub fn spawn_lan_server(_app: tauri::AppHandle) {
    use tokio::io::AsyncReadExt;
    use tokio::net::TcpListener;

    // Loopback-only server on Android exclusively for the official YouTube IFrame proxy.
    tauri::async_runtime::spawn(async move {
        let addr = format!("127.0.0.1:{LAN_PORT}");
        let Ok(listener) = TcpListener::bind(&addr).await else {
            return;
        };
        loop {
            let Ok((mut stream, _)) = listener.accept().await else {
                continue;
            };
            tokio::spawn(async move {
                let mut buf = vec![0u8; 4096];
                let Ok(Ok(n)) = tokio::time::timeout(Duration::from_secs(3), stream.read(&mut buf)).await else {
                    return;
                };
                if n == 0 {
                    return;
                }
                let raw = String::from_utf8_lossy(&buf[..n]).to_string();
                let Some(req) = parse_http_request(&raw) else {
                    return;
                };
                if req.method == "GET" && req.path == "/yt-player" {
                    let vid = extract_query_param(&req.query, "v").unwrap_or_default();
                    let html = build_yt_player_html(&vid);
                    let _ = send_response(&mut stream, 200, "text/html; charset=utf-8", &html).await;
                } else {
                    let _ = send_json(&mut stream, 404, r#"{"error":"not found"}"#).await;
                }
            });
        }
    });
}

fn normalize_base(host: &str) -> Result<String, String> {
    let trimmed = host.trim().trim_end_matches('/');
    if trimmed.is_empty() {
        return Err("Ingresa la IP de tu PC.".to_string());
    }
    if trimmed.starts_with("http://") || trimmed.starts_with("https://") {
        Ok(trimmed.to_string())
    } else if trimmed.contains(':') {
        Ok(format!("http://{trimmed}"))
    } else {
        Ok(format!("http://{trimmed}:{LAN_PORT}"))
    }
}

fn lan_client() -> Result<reqwest::Client, String> {
    reqwest::Client::builder()
        .timeout(Duration::from_secs(4))
        .user_agent("AuraPlayer-LAN/0.1")
        .build()
        .map_err(|e| e.to_string())
}

pub async fn fetch_remote_state(host: &str, pin: &str) -> Result<LanRemoteState, String> {
    let base = normalize_base(host)?;
    let url = format!("{base}/api/state");
    let resp = lan_client()?
        .get(&url)
        .header("X-Aura-Pin", pin.trim())
        .send()
        .await
        .map_err(|e| format!("No se pudo conectar con {base}: {e}"))?;
    if resp.status().as_u16() == 401 {
        return Err("PIN incorrecto.".to_string());
    }
    if !resp.status().is_success() {
        return Err(format!("El PC respondió HTTP {}", resp.status()));
    }
    resp.json::<LanRemoteState>()
        .await
        .map_err(|e| format!("Respuesta LAN inválida: {e}"))
}

pub async fn send_remote_control(
    host: &str,
    pin: &str,
    action: &str,
    value: Option<f64>,
) -> Result<(), String> {
    let base = normalize_base(host)?;
    let url = format!("{base}/api/control");
    let body = serde_json::json!({
        "action": action,
        "value": value,
    });
    let resp = lan_client()?
        .post(&url)
        .header("X-Aura-Pin", pin.trim())
        .json(&body)
        .send()
        .await
        .map_err(|e| format!("Error enviando control LAN: {e}"))?;
    if resp.status().as_u16() == 401 {
        return Err("PIN incorrecto.".to_string());
    }
    if !resp.status().is_success() {
        return Err(format!("Control LAN HTTP {}", resp.status()));
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn validates_pin_strictly() {
        assert!(check_pin("4821", Some("4821")));
        assert!(check_pin("4821", Some(" 4821 ")));
        assert!(!check_pin("4821", Some("0000")));
        assert!(!check_pin("4821", None));
        assert!(!check_pin("", Some("")));
    }

    #[test]
    fn parses_http_control_request_with_pin() {
        let raw = "POST /api/control?foo=1 HTTP/1.1\r\nHost: 192.168.1.5:47921\r\nX-Aura-Pin: 7742\r\nContent-Type: application/json\r\n\r\n{\"action\":\"toggle\"}";
        let req = parse_http_request(raw).expect("should parse");
        assert_eq!(req.method, "POST");
        assert_eq!(req.path, "/api/control");
        assert_eq!(req.query, "foo=1");
        assert_eq!(req.pin.as_deref(), Some("7742"));
        assert_eq!(req.body, "{\"action\":\"toggle\"}");
    }

    #[test]
    fn builds_sanitized_yt_player_html() {
        let html = build_yt_player_html("dQw4w9WgXcQ\"><script>alert(1)</script>");
        assert!(html.contains("var initialId = \"dQw4w9WgXcQscriptale\";"));
        assert!(html.contains("https://www.youtube.com/iframe_api"));
        assert!(!html.contains("<script>alert(1)</script>"));
        assert!(html.contains("strict-origin-when-cross-origin"));
        assert!(html.contains("controls: 0"));
        assert!(html.contains("disablekb: 1"));
    }

    #[test]
    fn old_config_json_deserializes_with_lan_defaults() {
        let legacy = r#"{
            "localFolders": [],
            "subsonic": { "url": "", "username": "", "password": "" },
            "jamendoClientId": "",
            "lufsEnabled": true,
            "exclusiveMode": false,
            "ultraHdCovers": true,
            "animatedCovers": true,
            "companionAutoSwitch": false,
            "lyricsOffsetMs": 0,
            "translationLang": "es",
            "volume": 0.9
        }"#;
        let cfg: AppConfig = serde_json::from_str(legacy).expect("legacy config must deserialize");
        assert!((cfg.volume - 0.9).abs() < 0.001);
        assert_eq!(cfg.lan_pin.len(), 4);
    }
}
