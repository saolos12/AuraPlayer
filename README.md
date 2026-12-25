# AuraPlayer

Reproductor de música de alta fidelidad de código abierto para **Windows** y **Android (`arm64-v8a`)**, construido con **Tauri v2 (Rust + React/TypeScript + WebGL2 + Media3 ExoPlayer)**.

## Descargas
Obtén siempre la última versión compilada (`.exe` para Windows y `.apk` firmada para Android) en la sección de [Releases](https://github.com/saolos12/AuraPlayer/releases/latest).

### Aviso automático de actualizaciones
Tanto en **Windows** como en **Android**, AuraPlayer consulta automáticamente los releases oficiales en GitHub (`releases/latest`) al iniciar y cada 6 horas. Cuando se publica una versión nueva aparece un aviso con enlace directo de descarga y notas del release. También puedes comprobar manualmente desde **Biblioteca → Ajustes → Actualizaciones → Buscar actualizaciones**.

## Características principales
- **8 fondos WebGL2 reactivos a la portada:** `Seda`, `Magma`, `Cristal`, `Aurora`, `Nebulosa`, `Océano`, `Eclipse` y `Terciopelo`, con extracción real de 4 colores, fase monotónica sin saltos y transición suave (`~0.65 s`).
- **Letras sincronizadas a 60 fps:** soporte `LRC`/`ELRC` (palabra por palabra), traducción bajo demanda, ajuste fino `±0.1 s`, relojes rápidos (`50 ms` PC, `60 ms` Android, `80 ms` YouTube), búsqueda paralela en `LRCLIB` por duración y precarga de la siguiente pista.
- **YouTube como catálogo principal (asistente interactivo al iniciar):** si aún no configuraste tu API Key gratuita de **YouTube Data API v3**, AuraPlayer abre un asistente paso a paso con enlace directo a Google Cloud y campo enfocado al volver. Reproduce con el `IFrame` oficial y toggle interno **`[ Portada | Video ]`**.
- **Bibliotecas abiertas gratuitas (opcionales):** desactivadas por defecto para mantener el foco en YouTube; puedes activarlas en **Biblioteca → Ajustes → Bibliotecas abiertas gratuitas** (`Audius`, `Internet Archive` FLAC, `Radio Browser` y `Jamendo` opcional). También incluye biblioteca local Hi-Res (`FLAC`, `WAV`, `ALAC`, `MP3`, `AAC`, `OGG`) y `OpenSubsonic` (`Navidrome` / `Jellyfin`).
- **Modo Acompañante & Control Remoto LAN:** detección de reproducción externa (`SMTC` + `WASAPI Loopback FFT` en PC; `NotificationListenerService` + `AudioEffect` compatible con DSP externos en Android) y control por Wi-Fi con PIN de 4 dígitos.

## Configurar YouTube (tutorial paso a paso)
Cada usuario usa su propia clave gratuita de Google Cloud (sin tarjeta y guardada solo en su dispositivo). Sigue la guía completa:
- [Cómo crear tu API Key gratuita de YouTube Data API v3](docs/YOUTUBE_API_KEY_TUTORIAL.md)

## Seguridad y privacidad
- **Claves solo locales:** `config.json` y `library.json` se almacenan únicamente en el equipo del usuario y nunca se suben al repositorio.
- **Sin `RECORD_AUDIO` en Android:** la visualización FFT en ExoPlayer procesa audio interno (`FftAudioProcessor`) sin solicitar permiso de micrófono.
- **Sin scrapers ni adblockers:** solo APIs públicas documentadas y reproductor oficial embebido de YouTube.
- **Lista blanca de enlaces externos:** la apertura de URLs externas está restringida a dominios HTTPS explícitos (`youtube.com`, `music.youtube.com`, `console.cloud.google.com` y este repositorio en `github.com`).
- **Actualizador verificado:** las descargas sugeridas por el comprobador solo aceptan URLs bajo `https://github.com/saolos12/AuraPlayer/releases/download/`.

## Compilar desde código fuente
Requisitos: Node.js, `pnpm`, Rust (`stable`) y (para Android) JDK 17, Android SDK/NDK (`compileSdk = 36`, `targetSdk = 35`, `minSdk = 28`) y tu propio `keystore/keystore.properties` local.

```bash
pnpm install
pnpm typecheck
pnpm build
cargo test --manifest-path src-tauri/Cargo.toml

# Windows release EXE
pnpm tauri build --no-bundle

# Android release APK (arm64-v8a)
pnpm tauri android build --apk --target aarch64
```

> Nunca subas tu carpeta `keystore/`, archivos `.jks`, `keystore.properties` ni `config.json`. Todos están ignorados en `.gitignore`.
