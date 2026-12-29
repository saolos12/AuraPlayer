use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum TrackSource {
    Local,
    Audius,
    InternetArchive,
    RadioBrowser,
    OpenSubsonic,
    Jamendo,
    #[serde(rename = "youtube")]
    YouTube,
    Companion,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AudioFormatInfo {
    pub codec: String,
    pub sample_rate: u32,
    pub bit_depth: Option<u32>,
    pub bitrate_kbps: Option<u32>,
    pub channels: u32,
    pub lossless: bool,
    pub output_mode: String,
    pub lufs_gain_db: f32,
    pub output_device: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Track {
    pub id: String,
    pub title: String,
    pub artist: String,
    pub album: String,
    pub duration_ms: u64,
    pub source: TrackSource,
    pub stream_url: Option<String>,
    pub local_path: Option<String>,
    pub artwork_url: Option<String>,
    pub animated_artwork_url: Option<String>,
    pub format_info: Option<AudioFormatInfo>,
    pub is_live: bool,
    pub provider_label: String,
    pub archive_identifier: Option<String>,
    #[serde(default)]
    pub youtube_video_id: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PaletteColors {
    pub colors: [[f32; 3]; 4],
    pub accent_hex: String,
}

impl Default for PaletteColors {
    fn default() -> Self {
        Self {
            colors: [
                [0.055, 0.055, 0.075],
                [0.145, 0.125, 0.105],
                [0.245, 0.195, 0.145],
                [0.095, 0.105, 0.135],
            ],
            accent_hex: "#d8b98a".to_string(),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ArtworkResolution {
    pub artwork_url: Option<String>,
    pub ultra_hd_url: Option<String>,
    pub animated_url: Option<String>,
    pub palette: PaletteColors,
    pub source: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PlaybackState {
    pub track: Option<Track>,
    pub is_playing: bool,
    pub position_ms: u64,
    pub duration_ms: u64,
    pub volume: f32,
    pub lufs_enabled: bool,
    pub exclusive_mode: bool,
    pub companion_mode: bool,
    pub format_info: Option<AudioFormatInfo>,
    pub buffering: bool,
    pub error: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SpectrumFrame {
    pub bands: Vec<f32>,
    pub bass: f32,
    pub mid: f32,
    pub treble: f32,
    pub energy: f32,
}

impl Default for SpectrumFrame {
    fn default() -> Self {
        Self {
            bands: vec![0.0; 48],
            bass: 0.0,
            mid: 0.0,
            treble: 0.0,
            energy: 0.0,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LyricWord {
    pub start_ms: u64,
    pub end_ms: u64,
    pub text: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LyricLine {
    pub start_ms: u64,
    pub end_ms: u64,
    pub text: String,
    pub words: Vec<LyricWord>,
    pub translation: Option<String>,
    pub is_interlude: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LyricsPayload {
    pub source: String,
    pub synced: bool,
    pub word_synced: bool,
    pub lines: Vec<LyricLine>,
    pub plain_text: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SubsonicConfig {
    pub url: String,
    pub username: String,
    pub password: String,
}

impl Default for SubsonicConfig {
    fn default() -> Self {
        Self {
            url: String::new(),
            username: String::new(),
            password: String::new(),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct AppConfig {
    pub local_folders: Vec<String>,
    pub subsonic: SubsonicConfig,
    pub jamendo_client_id: String,
    pub youtube_api_key: String,
    pub lufs_enabled: bool,
    pub exclusive_mode: bool,
    pub ultra_hd_covers: bool,
    pub animated_covers: bool,
    pub companion_auto_switch: bool,
    pub lyrics_offset_ms: i64,
    pub translation_lang: String,
    pub volume: f32,
    pub lan_remote_enabled: bool,
    pub lan_pin: String,
    pub lan_target_host: String,
    pub lan_target_pin: String,
    pub background_style: String,
    pub reactivity_level: String,
    pub enable_free_libraries: bool,
    pub close_to_tray: bool,
}

impl Default for AppConfig {
    fn default() -> Self {
        Self {
            local_folders: Vec::new(),
            subsonic: SubsonicConfig::default(),
            jamendo_client_id: String::new(),
            youtube_api_key: String::new(),
            lufs_enabled: true,
            exclusive_mode: false,
            ultra_hd_covers: true,
            animated_covers: true,
            companion_auto_switch: false,
            lyrics_offset_ms: 0,
            translation_lang: "es".to_string(),
            volume: 0.85,
            lan_remote_enabled: !cfg!(target_os = "android"),
            lan_pin: crate::config::generate_lan_pin(),
            lan_target_host: String::new(),
            lan_target_pin: String::new(),
            background_style: "silk".to_string(),
            reactivity_level: "dynamic".to_string(),
            enable_free_libraries: false,
            close_to_tray: !cfg!(target_os = "android"),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LanServerInfo {
    pub enabled: bool,
    pub local_ips: Vec<String>,
    pub port: u16,
    pub pin: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LanRemoteState {
    pub host: String,
    pub playback: PlaybackState,
    pub companion: CompanionState,
    pub companion_mode: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CompanionState {
    pub available: bool,
    pub app_id: String,
    pub title: String,
    pub artist: String,
    pub album: String,
    pub is_playing: bool,
    pub position_ms: u64,
    pub duration_ms: u64,
    pub artwork_url: Option<String>,
}

impl Default for CompanionState {
    fn default() -> Self {
        Self {
            available: false,
            app_id: String::new(),
            title: String::new(),
            artist: String::new(),
            album: String::new(),
            is_playing: false,
            position_ms: 0,
            duration_ms: 0,
            artwork_url: None,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProviderStatus {
    pub provider: String,
    pub count: usize,
    pub error: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UnifiedFeedResult {
    pub tracks: Vec<Track>,
    pub statuses: Vec<ProviderStatus>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateInfo {
    pub current_version: String,
    pub latest_version: String,
    pub update_available: bool,
    pub release_name: String,
    pub release_notes: String,
    pub release_url: String,
    pub download_url: String,
    pub published_at: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PlayHistoryEntry {
    pub track: Track,
    #[serde(default)]
    pub play_count: u32,
    #[serde(default)]
    pub last_played_at: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct UserPlaylist {
    pub id: String,
    pub name: String,
    pub description: String,
    pub created_at: u64,
    pub updated_at: u64,
    pub tracks: Vec<Track>,
    pub cover_url: Option<String>,
    pub source_playlist_id: Option<String>,
    pub source_label: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct YouTubePlaylistSummary {
    pub id: String,
    pub title: String,
    pub channel_title: String,
    pub thumbnail_url: Option<String>,
    pub item_count: u32,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct YouTubePlaylistDetails {
    pub playlist: YouTubePlaylistSummary,
    pub tracks: Vec<Track>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PlaylistImportResult {
    pub user_data: UserLibraryData,
    pub playlist_id: String,
    pub imported_count: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct UserLibraryData {
    pub playlists: Vec<UserPlaylist>,
    pub favorites: Vec<Track>,
    pub history: Vec<PlayHistoryEntry>,
}
