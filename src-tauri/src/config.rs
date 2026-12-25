use crate::models::AppConfig;
use directories::ProjectDirs;
use std::fs;
use std::path::PathBuf;
use std::sync::OnceLock;

static CONFIG_DIR: OnceLock<PathBuf> = OnceLock::new();
static CACHE_DIR: OnceLock<PathBuf> = OnceLock::new();

pub fn init_dirs(config_dir: PathBuf, cache_dir: PathBuf) {
    let _ = fs::create_dir_all(&config_dir);
    let _ = fs::create_dir_all(&cache_dir);
    let _ = CONFIG_DIR.set(config_dir);
    let _ = CACHE_DIR.set(cache_dir);
}

pub fn app_config_dir() -> PathBuf {
    if let Some(p) = CONFIG_DIR.get() {
        let _ = fs::create_dir_all(p);
        return p.clone();
    }
    if let Some(dirs) = ProjectDirs::from("com", "AuraPlayer", "AuraPlayer") {
        let p = dirs.config_dir().to_path_buf();
        let _ = fs::create_dir_all(&p);
        return p;
    }
    PathBuf::from(".")
}

pub fn app_cache_dir() -> PathBuf {
    if let Some(p) = CACHE_DIR.get() {
        let _ = fs::create_dir_all(p);
        return p.clone();
    }
    if let Some(dirs) = ProjectDirs::from("com", "AuraPlayer", "AuraPlayer") {
        let p = dirs.cache_dir().to_path_buf();
        let _ = fs::create_dir_all(&p);
        return p;
    }
    PathBuf::from("./cache")
}

pub fn sub_cache_dir(name: &str) -> PathBuf {
    let p = app_cache_dir().join(name);
    let _ = fs::create_dir_all(&p);
    p
}

pub fn config_path() -> PathBuf {
    app_config_dir().join("config.json")
}

pub fn library_path() -> PathBuf {
    app_config_dir().join("library.json")
}

pub fn user_data_path() -> PathBuf {
    app_config_dir().join("user_data.json")
}

pub fn generate_lan_pin() -> String {
    use rand::Rng;
    let mut rng = rand::thread_rng();
    format!("{:04}", rng.gen_range(0..10_000u32))
}

pub fn load_config() -> AppConfig {
    let p = config_path();
    if let Ok(raw) = fs::read_to_string(&p) {
        if let Ok(mut cfg) = serde_json::from_str::<AppConfig>(&raw) {
            if cfg.lan_pin.trim().is_empty() {
                cfg.lan_pin = generate_lan_pin();
                let _ = save_config(&cfg);
            }
            return cfg;
        }
    }
    let cfg = AppConfig::default();
    let _ = save_config(&cfg);
    cfg
}

pub fn save_config(cfg: &AppConfig) -> Result<(), String> {
    let p = config_path();
    let json = serde_json::to_string_pretty(cfg).map_err(|e| e.to_string())?;
    fs::write(p, json).map_err(|e| e.to_string())
}
