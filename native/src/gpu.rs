//! Linux GPU adapter discovery, persistence, and PRIME/EGL environment setup.
use anyhow::{bail, Result};
use std::{
    fs,
    path::{Path, PathBuf},
    process::Command,
};

const PREF_FILE: &str = "video-gpu.txt";
const EGL_NVIDIA: &str = "/usr/share/glvnd/egl_vendor.d/10_nvidia.json";
const EGL_MESA: &str = "/usr/share/glvnd/egl_vendor.d/50_mesa.json";

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum GpuKind {
    Nvidia,
    Intel,
    Amd,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Adapter {
    pub name: String,
    pub kind: GpuKind,
    pub pci_slot: String,
    pub render_node: Option<String>,
}

#[derive(Debug, Clone)]
pub struct GpuConfig {
    pub adapters: Vec<Adapter>,
    pub saved: String,
    pub active: String,
    pub active_kind: Option<GpuKind>,
}

impl GpuConfig {
    pub fn load(config_dir: &Path, cli_override: Option<&str>) -> Self {
        let adapters = detect_adapters();
        let saved = read_saved(config_dir, &adapters);
        let override_val = cli_override
            .map(str::to_owned)
            .or_else(|| std::env::var("SE_GPU").ok());

        let resolved = if let Some(raw) = override_val {
            resolve_choice(&raw, &adapters)
        } else {
            resolve_choice(&saved, &adapters)
        };

        let (active, active_kind) = match resolved {
            Some(a) => (a.name.clone(), Some(a.kind)),
            None => (String::new(), None),
        };

        Self {
            adapters,
            saved,
            active,
            active_kind,
        }
    }

    /// Apply EGL/GLX PRIME offload and matching DRM render node before GTK/SDL/CEF initialize.
    pub fn apply_env(&self) {
        let active_node = self
            .adapters
            .iter()
            .find(|a| a.name == self.active)
            .and_then(|a| a.render_node.as_deref());
        match self.active_kind {
            Some(GpuKind::Nvidia) => {
                std::env::set_var("__NV_PRIME_RENDER_OFFLOAD", "1");
                std::env::set_var("__GLX_VENDOR_LIBRARY_NAME", "nvidia");
                if Path::new(EGL_NVIDIA).is_file() {
                    std::env::set_var("__EGL_VENDOR_LIBRARY_FILENAMES", EGL_NVIDIA);
                }
                if let Some(node) = active_node {
                    std::env::set_var("SE_RENDER_NODE", node);
                }
            }
            Some(GpuKind::Intel | GpuKind::Amd) => {
                std::env::remove_var("__NV_PRIME_RENDER_OFFLOAD");
                std::env::remove_var("__GLX_VENDOR_LIBRARY_NAME");
                if Path::new(EGL_MESA).is_file() {
                    std::env::set_var("__EGL_VENDOR_LIBRARY_FILENAMES", EGL_MESA);
                }
                if let Some(node) = active_node {
                    std::env::set_var("SE_RENDER_NODE", node);
                }
            }
            None => {
                if let Some(node) = self
                    .adapters
                    .iter()
                    .find(|a| matches!(a.kind, GpuKind::Intel | GpuKind::Amd))
                    .or_else(|| self.adapters.first())
                    .and_then(|a| a.render_node.as_deref())
                {
                    std::env::set_var("SE_RENDER_NODE", node);
                }
            }
        }
    }

    pub fn adapter_names(&self) -> Vec<String> {
        self.adapters.iter().map(|a| a.name.clone()).collect()
    }

    pub fn preferred_hwdec(&self) -> &'static str {
        match self.active_kind {
            Some(GpuKind::Nvidia) => "nvdec,nvdec-copy,auto",
            Some(GpuKind::Intel | GpuKind::Amd) => "vaapi,vaapi-copy,auto",
            None => "auto",
        }
    }

    pub fn save_choice(&mut self, config_dir: &Path, choice: &str) -> Result<String> {
        let trimmed = choice.trim();
        let canonical = if trimmed.is_empty() {
            String::new()
        } else if let Some(a) = self.adapters.iter().find(|a| a.name == trimmed) {
            a.name.clone()
        } else {
            bail!("Unknown GPU adapter: {trimmed}");
        };
        fs::create_dir_all(config_dir)?;
        let path = pref_path(config_dir);
        if canonical.is_empty() {
            let _ = fs::remove_file(&path);
        } else {
            fs::write(&path, format!("{canonical}\n"))?;
        }
        self.saved = canonical.clone();
        Ok(canonical)
    }
}

/// Strip `--gpu=...` / `--gpu <val>` from CLI args before passing them to GTK.
pub fn extract_cli_arg(args: &[String]) -> (Option<String>, Vec<String>) {
    let mut gpu = None;
    let mut rest = Vec::with_capacity(args.len());
    let mut i = 0;
    while i < args.len() {
        if let Some(val) = args[i].strip_prefix("--gpu=") {
            gpu = Some(val.to_owned());
        } else if args[i] == "--gpu" && i + 1 < args.len() {
            i += 1;
            gpu = Some(args[i].clone());
        } else {
            rest.push(args[i].clone());
        }
        i += 1;
    }
    (gpu, rest)
}

fn pref_path(config_dir: &Path) -> PathBuf {
    config_dir.join(PREF_FILE)
}

fn read_saved(config_dir: &Path, adapters: &[Adapter]) -> String {
    let Ok(raw) = fs::read_to_string(pref_path(config_dir)) else {
        return String::new();
    };
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return String::new();
    }
    adapters
        .iter()
        .find(|a| a.name == trimmed)
        .map(|a| a.name.clone())
        .unwrap_or_default()
}

fn resolve_choice<'a>(raw: &str, adapters: &'a [Adapter]) -> Option<&'a Adapter> {
    let q = raw.trim();
    if q.is_empty() || q.eq_ignore_ascii_case("auto") || q.eq_ignore_ascii_case("automatic") {
        return None;
    }
    if let Some(exact) = adapters.iter().find(|a| a.name == q) {
        return Some(exact);
    }
    let lower = q.to_ascii_lowercase();
    if matches!(lower.as_str(), "nvidia" | "dgpu" | "nv") {
        return adapters.iter().find(|a| a.kind == GpuKind::Nvidia);
    }
    if matches!(lower.as_str(), "intel" | "igpu") {
        return adapters.iter().find(|a| a.kind == GpuKind::Intel);
    }
    if lower == "amd" {
        return adapters.iter().find(|a| a.kind == GpuKind::Amd);
    }
    adapters
        .iter()
        .find(|a| a.name.to_ascii_lowercase().contains(&lower))
}

fn detect_adapters() -> Vec<Adapter> {
    let Ok(entries) = fs::read_dir("/sys/class/drm") else {
        return vec![];
    };
    let nvidia_models = read_nvidia_models();
    let mut found = Vec::new();
    for entry in entries.flatten() {
        let fname = entry.file_name();
        let Some(name) = fname.to_str() else {
            continue;
        };
        let Some(suffix) = name.strip_prefix("card") else {
            continue;
        };
        if suffix.is_empty() || !suffix.bytes().all(|b| b.is_ascii_digit()) {
            continue;
        }
        let dev = entry.path().join("device");
        let Ok(vendor) = fs::read_to_string(dev.join("vendor")) else {
            continue;
        };
        let kind = match vendor.trim().to_ascii_lowercase().as_str() {
            "0x10de" => GpuKind::Nvidia,
            "0x8086" => GpuKind::Intel,
            "0x1002" => GpuKind::Amd,
            _ => continue,
        };
        let slot = read_pci_slot(&dev).unwrap_or_default();
        let label = match kind {
            GpuKind::Nvidia => nvidia_models
                .iter()
                .find(|(bus, _)| bus.eq_ignore_ascii_case(&slot))
                .or_else(|| nvidia_models.first())
                .map(|(_, model)| model.clone())
                .or_else(|| lspci_name(&slot, "NVIDIA"))
                .unwrap_or_else(|| "NVIDIA GPU".to_owned()),
            GpuKind::Intel => lspci_name(&slot, "Intel")
                .unwrap_or_else(|| "Intel Integrated Graphics".to_owned()),
            GpuKind::Amd => {
                lspci_name(&slot, "AMD").unwrap_or_else(|| "AMD Radeon Graphics".to_owned())
            }
        };
        if !found.iter().any(|a: &Adapter| a.name == label) {
            let render_node = resolve_render_node(&slot);
            found.push(Adapter {
                name: label,
                kind,
                pci_slot: slot,
                render_node,
            });
        }
    }
    found.sort_by_key(|a| match a.kind {
        GpuKind::Nvidia => 0u8,
        GpuKind::Amd => 1u8,
        GpuKind::Intel => 2u8,
    });
    found
}

fn resolve_render_node(slot: &str) -> Option<String> {
    if slot.is_empty() {
        return None;
    }
    let link = format!("/dev/dri/by-path/pci-{slot}-render");
    fs::canonicalize(link)
        .ok()
        .map(|p| p.to_string_lossy().into_owned())
}

fn read_pci_slot(device_dir: &Path) -> Option<String> {
    let uevent = fs::read_to_string(device_dir.join("uevent")).ok()?;
    for line in uevent.lines() {
        if let Some(slot) = line.strip_prefix("PCI_SLOT_NAME=") {
            return Some(slot.trim().to_owned());
        }
    }
    None
}

fn read_nvidia_models() -> Vec<(String, String)> {
    let Ok(entries) = fs::read_dir("/proc/driver/nvidia/gpus") else {
        return vec![];
    };
    let mut out = Vec::new();
    for entry in entries.flatten() {
        let Ok(info) = fs::read_to_string(entry.path().join("information")) else {
            continue;
        };
        let mut model = None;
        let mut bus = None;
        for line in info.lines() {
            if let Some(v) = line.strip_prefix("Model:") {
                model = Some(v.trim().to_owned());
            } else if let Some(v) = line.strip_prefix("Bus Location:") {
                bus = Some(v.trim().to_owned());
            }
        }
        if let Some(m) = model {
            out.push((bus.unwrap_or_default(), m));
        }
    }
    out
}

fn lspci_name(slot: &str, prefix: &str) -> Option<String> {
    if slot.is_empty() {
        return None;
    }
    let output = Command::new("lspci").args(["-s", slot]).output().ok()?;
    if !output.status.success() {
        return None;
    }
    let line = String::from_utf8_lossy(&output.stdout);
    let after_colon = line.split_once(": ")?.1.trim();
    let cleaned = after_colon
        .split(" (rev ")
        .next()
        .unwrap_or(after_colon)
        .replace("Corporation ", "")
        .trim()
        .to_owned();
    if cleaned.is_empty() {
        None
    } else if cleaned.to_ascii_lowercase().starts_with(&prefix.to_ascii_lowercase()) {
        Some(cleaned)
    } else {
        Some(format!("{prefix} {cleaned}"))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sample_adapters() -> Vec<Adapter> {
        vec![
            Adapter {
                name: "NVIDIA GeForce RTX 3050 Ti Laptop GPU".into(),
                kind: GpuKind::Nvidia,
                pci_slot: "0000:01:00.0".into(),
                render_node: Some("/dev/dri/renderD128".into()),
            },
            Adapter {
                name: "Intel TigerLake-H GT1 [UHD Graphics]".into(),
                kind: GpuKind::Intel,
                pci_slot: "0000:00:02.0".into(),
                render_node: Some("/dev/dri/renderD129".into()),
            },
        ]
    }

    #[test]
    fn cli_arg_extraction_strips_gpu_flag() {
        let args = vec![
            "stremio-enhanced".into(),
            "--gpu=nvidia".into(),
            "--foo".into(),
        ];
        let (gpu, rest) = extract_cli_arg(&args);
        assert_eq!(gpu.as_deref(), Some("nvidia"));
        assert_eq!(rest, vec!["stremio-enhanced", "--foo"]);

        let args2 = vec!["stremio-enhanced".into(), "--gpu".into(), "intel".into()];
        let (gpu2, rest2) = extract_cli_arg(&args2);
        assert_eq!(gpu2.as_deref(), Some("intel"));
        assert_eq!(rest2, vec!["stremio-enhanced"]);
    }

    #[test]
    fn resolve_matches_aliases_and_exact_names() {
        let adapters = sample_adapters();
        assert!(resolve_choice("", &adapters).is_none());
        assert!(resolve_choice("auto", &adapters).is_none());
        assert_eq!(
            resolve_choice("nvidia", &adapters).map(|a| a.kind),
            Some(GpuKind::Nvidia)
        );
        assert_eq!(
            resolve_choice("intel", &adapters).map(|a| a.kind),
            Some(GpuKind::Intel)
        );
        assert_eq!(
            resolve_choice("NVIDIA GeForce RTX 3050 Ti Laptop GPU", &adapters).map(|a| a.kind),
            Some(GpuKind::Nvidia)
        );
    }
}
