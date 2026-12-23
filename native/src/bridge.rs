//! Windows-shell compatible IPC over WebKitGTK's page-local message handler.
use crate::{
    gpu::GpuConfig,
    mpris::{MprisCommand, MprisService, MprisSnapshot},
    mpv::{Event, Mpv},
    policy,
};
use gtk::prelude::*;
use serde_json::{json, Value};
use std::{
    collections::{HashMap, HashSet, VecDeque},
    path::PathBuf,
    rc::Rc,
    time::{Duration, Instant},
};
use webkit2gtk::{WebView, WebViewExt};

// Transition tracking from the user's stremio-shell-ng player.rs.
#[derive(Debug, Default)]
struct VideoReadyState {
    next_load_id: u64,
    current_load_id: Option<u64>,
    pending_load_ids: VecDeque<u64>,
    active_load_id: Option<u64>,
    file_loaded_id: Option<u64>,
    ready_sent_id: Option<u64>,
}

impl VideoReadyState {
    fn begin_transition(&mut self, loads_file: bool) -> u64 {
        self.next_load_id += 1;
        self.current_load_id = Some(self.next_load_id);
        self.file_loaded_id = None;
        self.ready_sent_id = None;
        if loads_file {
            self.pending_load_ids.push_back(self.next_load_id);
        }
        self.next_load_id
    }

    fn start_file(&mut self) {
        self.active_load_id = self.pending_load_ids.pop_front();
        self.file_loaded_id = None;
    }

    fn file_loaded(&mut self) {
        if self.active_load_id == self.current_load_id {
            self.file_loaded_id = self.active_load_id;
        }
    }

    fn playback_restarted(&mut self) -> Option<u64> {
        let load_id = self.current_load_id?;
        if self.file_loaded_id != Some(load_id) || self.ready_sent_id == Some(load_id) {
            return None;
        }
        self.ready_sent_id = Some(load_id);
        Some(load_id)
    }
}

pub fn send(view: &WebView, batch: Vec<Value>) {
    if batch.is_empty() {
        return;
    }
    if !view
        .uri()
        .is_some_and(|u| u.starts_with("http://localhost:8080/"))
    {
        return;
    }
    let script = format!("window.stremioLinux?.receive({})", Value::Array(batch));
    view.evaluate_javascript(&script, None, None, None::<&gtk::gio::Cancellable>, |_| {});
}
pub fn signal(kind: &str, arg: Value) -> Value {
    json!({"id":0,"type":1,"args":[kind,arg]})
}
fn ready(load: u64, state: bool) -> Value {
    signal(
        "mpv-event-video-ready",
        json!({"loadId":load,"ready":state}),
    )
}
fn error() -> Value {
    signal(
        "mpv-event-ended",
        json!({"reason":"error","error":{"critical":true,"message":"The source could not be opened by mpv."}}),
    )
}
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum WindowAction {
    Fullscreen(bool),
    OverlayIdle(bool),
    GamepadRumble { low: u16, high: u16, duration_ms: u32 },
    GamepadRumbleProbe,
    Quit,
}

pub struct Bridge {
    mpv: Rc<Mpv>,
    gpu: GpuConfig,
    config_dir: PathBuf,
    observed: HashSet<String>,
    last_emit: HashMap<String, Instant>,
    overlay_idle: bool,
    insights_open: bool,
    state: VideoReadyState,
    load: Option<Instant>,
    seek: Option<Instant>,
    mpris: Option<MprisService>,
    mpris_state: MprisSnapshot,
    discord: crate::discord::DiscordRpc,
    shaders_dir: PathBuf,
}
impl Bridge {
    pub fn new(mpv: Rc<Mpv>, gpu: GpuConfig, config_dir: PathBuf) -> Self {
        let shaders_dir = std::env::current_exe()
            .ok()
            .and_then(|exe| {
                exe.ancestors()
                    .find(|p| p.join("native/shaders").is_dir())
                    .map(|p| p.join("native/shaders"))
            })
            .unwrap_or_default();
        let mut b = Self {
            mpv,
            gpu,
            config_dir,
            observed: HashSet::new(),
            last_emit: HashMap::new(),
            overlay_idle: false,
            insights_open: false,
            state: VideoReadyState::default(),
            load: None,
            seek: None,
            mpris: None,
            mpris_state: MprisSnapshot::default(),
            discord: crate::discord::DiscordRpc::default(),
            shaders_dir,
        };
        for k in [
            "hwdec-current",
            "video-codec",
            "audio-codec-name",
            "demuxer-cache-duration",
            "frame-drop-count",
            "decoder-frame-drop-count",
            "video-params/w",
            "video-params/h",
            "estimated-vf-fps",
            "cache-speed",
            "container-fps",
            "media-title",
            "pause",
        ] {
            b.observe(k);
        }
        b
    }
    pub fn set_mpris(&mut self, mpris: Option<MprisService>) {
        if let Some(ref m) = mpris {
            m.update(self.mpris_state.clone());
        }
        self.mpris = mpris;
    }
    fn sync_mpris(&self) {
        if let Some(ref m) = self.mpris {
            m.update(self.mpris_state.clone());
        }
    }
    fn reset_mpris_playback(&mut self) {
        self.mpris_state.loaded = false;
        self.mpris_state.paused = false;
        self.mpris_state.title.clear();
        self.mpris_state.duration_us = 0;
        if let Some(ref m) = self.mpris {
            m.set_position_us(0);
        }
        self.sync_mpris();
    }
    pub fn drain_mpris(&mut self) -> Option<WindowAction> {
        let cmds = self
            .mpris
            .as_ref()
            .map(|m| m.drain_commands())
            .unwrap_or_default();
        for cmd in cmds {
            match cmd {
                MprisCommand::Play => {
                    if self.mpris_state.loaded {
                        self.mpv.set("pause", "no");
                    }
                }
                MprisCommand::Pause => {
                    if self.mpris_state.loaded {
                        self.mpv.set("pause", "yes");
                    }
                }
                MprisCommand::PlayPause => {
                    if self.mpris_state.loaded {
                        self.mpv.command(&["cycle".into(), "pause".into()]);
                    }
                }
                MprisCommand::Stop => {
                    self.mpv.command(&["stop".into()]);
                }
                MprisCommand::SeekOffsetUs(us) => {
                    if self.mpris_state.loaded {
                        self.mpv.command(&[
                            "seek".into(),
                            format!("{:.3}", us as f64 / 1_000_000.0),
                            "relative".into(),
                        ]);
                    }
                }
                MprisCommand::SetPositionUs(us) => {
                    if self.mpris_state.loaded && us >= 0 {
                        self.mpv.command(&[
                            "seek".into(),
                            format!("{:.3}", us as f64 / 1_000_000.0),
                            "absolute+exact".into(),
                        ]);
                    }
                }
                MprisCommand::SetVolume(v) => {
                    self.mpv
                        .set("volume", &format!("{:.1}", (v * 100.0).clamp(0.0, 200.0)));
                }
                MprisCommand::SetRate(r) => {
                    self.mpv
                        .set("speed", &format!("{:.2}", r.clamp(0.25, 4.0)));
                }
                MprisCommand::Quit => return Some(WindowAction::Quit),
            }
        }
        None
    }
    fn observe(&mut self, name: &str) {
        if policy::observed(name) {
            self.mpv
                .observe(name, self.observed.insert(name.to_owned()));
        }
    }
    pub fn incoming(&mut self, request: Value, window: &gtk::ApplicationWindow) -> Vec<Value> {
        let (out, action) = self.incoming_action(request);
        if let Some(action) = action {
            match action {
                WindowAction::Fullscreen(true) => window.fullscreen(),
                WindowAction::Fullscreen(false) => window.unfullscreen(),
                WindowAction::OverlayIdle(_)
                | WindowAction::GamepadRumble { .. }
                | WindowAction::GamepadRumbleProbe => {}
                WindowAction::Quit => window.close(),
            }
        }
        out
    }
    pub fn incoming_action(&mut self, request: Value) -> (Vec<Value>, Option<WindowAction>) {
        let mut out = vec![];
        let mut action = None;
        if request["type"] == 3 {
            let adapters = serde_json::to_string(&self.gpu.adapter_names())
                .unwrap_or_else(|_| "[]".to_owned());
            let props = json!([
                [0, "shellVersion", 0, "5.0.28"],
                [1, "streamingServerUrl", 0, "http://127.0.0.1:11470/"],
                [2, "nativeAssSubtitles", 0, "true"],
                [3, "videoAdapters", 0, adapters],
                [4, "videoAdapter", 0, self.gpu.saved],
                [5, "activeVideoAdapter", 0, self.gpu.active],
                [6, "idlePlaybackThrottle", 0, "true"]
            ]);
            out.push(json!({"type":3,"id":0,"data":{"transport":{"properties":props}}}));
            return (out, action);
        }
        if request["type"] != 6 {
            return (out, action);
        }
        let args = &request["args"];
        let v = &args[1];
        match args[0].as_str().unwrap_or("") {
            "mpv-observe-prop" => {
                if let Some(k) = v.as_str() {
                    self.observe(k)
                }
            }
            "linux-timeline-seek" => {
                if let Some(seconds) = policy::property("time-pos", v) {
                    self.seek = Some(Instant::now());
                    self.mpv
                        .command(&["seek".into(), seconds, "absolute+keyframes".into()]);
                }
            }
            "mpv-set-prop" => {
                let k = v[0].as_str().unwrap_or("");
                if let Some(val) = policy::property(k, &v[1]) {
                    if k == "time-pos" {
                        self.seek = Some(Instant::now());
                        self.mpv
                            .command(&["seek".into(), val, "absolute+exact".into()]);
                    } else if k == "hwdec" && val != "no" {
                        self.mpv.set(k, self.gpu.preferred_hwdec());
                    } else {
                        if k == "force-media-title" {
                            self.mpris_state.title = val.clone();
                            self.sync_mpris();
                        }
                        self.mpv.set(k, &val);
                    }
                }
            }
            "mpv-command" => {
                if let Some(cmd) = policy::command(v) {
                    let load = cmd[0] == "loadfile";
                    if load || cmd[0] == "stop" {
                        self.seek = None;
                        self.load = load.then(Instant::now);
                        let id = self.state.begin_transition(load);
                        out.push(ready(id, false));
                        if cmd[0] == "stop" {
                            self.reset_mpris_playback();
                        }
                    }
                    if !self.mpv.command(&cmd) && load {
                        out.push(error());
                    }
                } else if v[0] == "loadfile" {
                    out.push(error());
                }
            }
            "win-set-visibility" => {
                action = Some(WindowAction::Fullscreen(v["fullscreen"] == true));
            }
            "select-video-adapter" => {
                let choice = v.as_str().unwrap_or("");
                match self.gpu.save_choice(&self.config_dir, choice) {
                    Ok(adapter) => out.push(signal(
                        "video-adapter-selected",
                        json!({"adapter": adapter, "error": false}),
                    )),
                    Err(_) => out.push(signal(
                        "video-adapter-selected",
                        json!({"adapter": self.gpu.saved, "error": true}),
                    )),
                }
            }
            "playback-overlay-idle" => {
                let next_idle = v.as_bool().unwrap_or(false);
                if self.overlay_idle != next_idle {
                    self.overlay_idle = next_idle;
                    action = Some(WindowAction::OverlayIdle(next_idle));
                    if !next_idle {
                        // HUD just became visible: flush latest position & buffer immediately.
                        self.last_emit.remove("time-pos");
                        self.last_emit.remove("demuxer-cache-duration");
                        self.last_emit.remove("demuxer-cache-time");
                        for k in ["time-pos", "demuxer-cache-duration", "demuxer-cache-time"] {
                            if self.observed.contains(k) {
                                self.mpv.observe(k, false);
                            }
                        }
                    }
                }
            }
            "mpv-set-shader-preset" => {
                let files: &[&str] = match v.as_str().unwrap_or("off") {
                    "anime4k-fast" => &[
                        "Anime4K_Clamp_Highlights.glsl",
                        "Anime4K_Upscale_CNN_x2_S.glsl",
                    ],
                    "anime4k-hq" => &[
                        "Anime4K_Clamp_Highlights.glsl",
                        "Anime4K_Restore_CNN_M.glsl",
                        "Anime4K_Upscale_CNN_x2_S.glsl",
                    ],
                    _ => &[],
                };
                if files.is_empty() || self.shaders_dir.as_os_str().is_empty() {
                    self.mpv.set("glsl-shaders", "");
                } else {
                    let paths: Vec<String> = files
                        .iter()
                        .map(|f| self.shaders_dir.join(f))
                        .filter(|p| p.is_file())
                        .map(|p| p.to_string_lossy().into_owned())
                        .collect();
                    self.mpv.set("glsl-shaders", &paths.join(":"));
                }
            }
            "linux-audio-preset" => {
                let af = match v.as_str().unwrap_or("Normal") {
                    "Dialogue" => "lavfi=[highpass=f=100,equalizer=f=2500:t=q:w=1.2:g=5,acompressor=threshold=-20dB:ratio=3:attack=10:release=150:makeup=2]",
                    "Night" => "lavfi=[dynaudnorm=f=150:g=15:p=0.7:m=10:s=12]",
                    _ => "",
                };
                self.mpv.set("af", af);
            }
            "linux-insights-open" => {
                self.insights_open = v.as_bool().unwrap_or(false);
                if self.insights_open {
                    for k in [
                        "video-params/w",
                        "video-params/h",
                        "frame-drop-count",
                        "decoder-frame-drop-count",
                        "hwdec-current",
                        "video-codec",
                        "audio-codec-name",
                        "estimated-vf-fps",
                        "container-fps",
                        "demuxer-cache-duration",
                        "cache-speed",
                    ] {
                        self.last_emit.remove(k);
                        self.observe(k);
                        self.mpv.observe(k, false);
                    }
                }
            }
            "discord-connect" => {
                let ok = self.discord.connect();
                out.push(signal("discord-status", json!({"connected": ok})));
            }
            "discord-disconnect" => {
                self.discord.disconnect();
                out.push(signal("discord-status", json!({"connected": false})));
            }
            "discord-set-activity" => {
                if !self.discord.set_activity(v) {
                    out.push(signal("discord-status", json!({"connected": false})));
                }
            }
            "discord-clear-activity" => {
                if !self.discord.clear_activity() {
                    out.push(signal("discord-status", json!({"connected": false})));
                }
            }
            "gamepad-rumble" => {
                if let Some(arr) = v.as_array() {
                    let low_f = arr.first().and_then(Value::as_f64).unwrap_or(0.0).clamp(0.0, 1.0);
                    let high_f = arr.get(1).and_then(Value::as_f64).unwrap_or(0.0).clamp(0.0, 1.0);
                    let dur = arr.get(2).and_then(Value::as_u64).unwrap_or(20).clamp(1, 1000) as u32;
                    let low = (low_f * 65535.0).round() as u16;
                    let high = (high_f * 65535.0).round() as u16;
                    action = Some(WindowAction::GamepadRumble {
                        low,
                        high,
                        duration_ms: dur,
                    });
                }
            }
            "gamepad-rumble-probe" => {
                action = Some(WindowAction::GamepadRumbleProbe);
            }
            "quit" => {
                action = Some(WindowAction::Quit);
            }
            _ => {}
        }
        (out, action)
    }
    fn throttle_interval(&self, name: &str) -> Option<Duration> {
        if self.overlay_idle && !self.insights_open {
            return match name {
                "time-pos" => Some(Duration::from_millis(1000)),
                "demuxer-cache-duration"
                | "demuxer-cache-time"
                | "cache-speed"
                | "frame-drop-count"
                | "decoder-frame-drop-count"
                | "estimated-vf-fps" => Some(Duration::from_secs(3600)),
                _ => None,
            };
        }
        match name {
            "time-pos" => Some(Duration::from_millis(100)),
            "demuxer-cache-duration"
            | "demuxer-cache-time"
            | "cache-speed"
            | "frame-drop-count"
            | "decoder-frame-drop-count" => Some(Duration::from_millis(250)),
            "estimated-vf-fps" => Some(Duration::from_millis(500)),
            _ => None,
        }
    }
    pub fn events(&mut self) -> Vec<Value> {
        let mut out = vec![];
        let now = Instant::now();
        let mut coalesced: HashMap<String, Value> = HashMap::new();
        while let Some(e) = self.mpv.next() {
            match e {
                Event::Property(name, mut data) => {
                    if name == "mpv-version" {
                        data = json!(data
                            .as_str()
                            .unwrap_or("")
                            .trim_start_matches("mpv ")
                            .trim_start_matches('v'));
                    }
                    if matches!(name.as_str(), "sid" | "aid" | "vid") && data == false {
                        data = json!("no");
                    }
                    match name.as_str() {
                        "time-pos" => {
                            if let Some(t) = data.as_f64() {
                                if let Some(ref m) = self.mpris {
                                    m.set_position_us((t * 1_000_000.0).max(0.0) as i64);
                                }
                            }
                        }
                        "pause" => {
                            if let Some(p) = data.as_bool() {
                                self.mpris_state.paused = p;
                                self.sync_mpris();
                            }
                        }
                        "media-title" => {
                            if let Some(s) = data.as_str() {
                                self.mpris_state.title = s.to_owned();
                                self.sync_mpris();
                            }
                        }
                        "duration" => {
                            if let Some(d) = data.as_f64() {
                                self.mpris_state.duration_us =
                                    (d * 1_000_000.0).max(0.0) as i64;
                                self.sync_mpris();
                            }
                        }
                        "volume" => {
                            if let Some(v) = data.as_f64() {
                                self.mpris_state.volume = (v / 100.0).clamp(0.0, 2.0);
                                self.sync_mpris();
                            }
                        }
                        "speed" => {
                            if let Some(r) = data.as_f64() {
                                self.mpris_state.rate = r.clamp(0.25, 4.0);
                                self.sync_mpris();
                            }
                        }
                        _ => {}
                    }
                    if self.throttle_interval(&name).is_some() {
                        coalesced.insert(name, data);
                    } else {
                        out.push(signal("mpv-prop-change", json!({"name":name,"data":data})));
                    }
                }
                Event::Start => {
                    self.last_emit.clear();
                    self.state.start_file();
                }
                Event::Loaded => {
                    self.last_emit.clear();
                    self.state.file_loaded();
                    self.mpris_state.loaded = true;
                    self.sync_mpris();
                    for k in [
                        "volume",
                        "mute",
                        "speed",
                        "hwdec-current",
                        "pause",
                        "duration",
                        "track-list",
                        "media-title",
                    ] {
                        self.observe(k);
                    }
                }
                Event::Restart => {
                    self.last_emit.remove("time-pos");
                    if let Some(load) = self.state.playback_restarted() {
                        out.push(ready(load, true));
                        if let Some(t) = self.load.take() {
                            out.push(signal(
                                "linux-timing",
                                json!({"loadMs":t.elapsed().as_millis()}),
                            ));
                        }
                    }
                    if let Some(t) = self.seek.take() {
                        out.push(signal(
                            "linux-timing",
                            json!({"seekMs":t.elapsed().as_millis()}),
                        ));
                    }
                }
                Event::End(reason) if self.state.active_load_id == self.state.current_load_id => {
                    self.reset_mpris_playback();
                    if reason == "error" {
                        out.push(error())
                    }
                    if reason == "eof" {
                        out.push(signal("mpv-event-ended", json!({"reason":reason})))
                    }
                }
                Event::Failed => out.push(error()),
                _ => {}
            }
        }
        for (name, data) in coalesced {
            let interval = self.throttle_interval(&name).unwrap_or(Duration::ZERO);
            let due = self
                .last_emit
                .get(&name)
                .is_none_or(|prev| now.duration_since(*prev) >= interval);
            if due {
                self.last_emit.insert(name.clone(), now);
                out.push(signal("mpv-prop-change", json!({"name":name,"data":data})));
            }
        }
        out
    }
}
