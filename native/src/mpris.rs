//! MPRIS2 D-Bus service (`org.mpris.MediaPlayer2.stremio_enhanced`) for desktop and headset media controls.
use glib::{
    variant::{ObjectPath, Variant},
    VariantDict,
};
use gtk::gio::{self, prelude::*};
use std::{
    collections::VecDeque,
    sync::{mpsc, Arc, Mutex},
    thread::{self, JoinHandle},
};

const BUS_NAME: &str = "org.mpris.MediaPlayer2.stremio_enhanced";
const OBJECT_PATH: &str = "/org/mpris/MediaPlayer2";
const ROOT_IFACE: &str = "org.mpris.MediaPlayer2";
const PLAYER_IFACE: &str = "org.mpris.MediaPlayer2.Player";
const PROPERTIES_IFACE: &str = "org.freedesktop.DBus.Properties";
const TRACK_PATH: &str = "/org/stremio/Enhanced/track/1";

const MPRIS_XML: &str = r#"
<node>
  <interface name="org.mpris.MediaPlayer2">
    <method name="Raise"/>
    <method name="Quit"/>
    <property name="CanQuit" type="b" access="read"/>
    <property name="CanRaise" type="b" access="read"/>
    <property name="HasTrackList" type="b" access="read"/>
    <property name="Identity" type="s" access="read"/>
    <property name="DesktopEntry" type="s" access="read"/>
    <property name="SupportedUriSchemes" type="as" access="read"/>
    <property name="SupportedMimeTypes" type="as" access="read"/>
  </interface>
  <interface name="org.mpris.MediaPlayer2.Player">
    <method name="Next"/>
    <method name="Previous"/>
    <method name="Pause"/>
    <method name="PlayPause"/>
    <method name="Stop"/>
    <method name="Play"/>
    <method name="Seek">
      <arg direction="in" name="Offset" type="x"/>
    </method>
    <method name="SetPosition">
      <arg direction="in" name="TrackId" type="o"/>
      <arg direction="in" name="Position" type="x"/>
    </method>
    <method name="OpenUri">
      <arg direction="in" name="Uri" type="s"/>
    </method>
    <signal name="Seeked">
      <arg name="Position" type="x"/>
    </signal>
    <property name="PlaybackStatus" type="s" access="read"/>
    <property name="Rate" type="d" access="readwrite"/>
    <property name="Metadata" type="a{sv}" access="read"/>
    <property name="Volume" type="d" access="readwrite"/>
    <property name="Position" type="x" access="read"/>
    <property name="MinimumRate" type="d" access="read"/>
    <property name="MaximumRate" type="d" access="read"/>
    <property name="CanGoNext" type="b" access="read"/>
    <property name="CanGoPrevious" type="b" access="read"/>
    <property name="CanPlay" type="b" access="read"/>
    <property name="CanPause" type="b" access="read"/>
    <property name="CanSeek" type="b" access="read"/>
    <property name="CanControl" type="b" access="read"/>
  </interface>
</node>
"#;

#[derive(Debug, Clone, PartialEq)]
pub enum MprisCommand {
    Play,
    Pause,
    PlayPause,
    Stop,
    SeekOffsetUs(i64),
    SetPositionUs(i64),
    SetVolume(f64),
    SetRate(f64),
    Quit,
}

#[derive(Debug, Clone, PartialEq)]
pub struct MprisSnapshot {
    pub loaded: bool,
    pub paused: bool,
    pub title: String,
    pub duration_us: i64,
    pub volume: f64,
    pub rate: f64,
}

impl Default for MprisSnapshot {
    fn default() -> Self {
        Self {
            loaded: false,
            paused: false,
            title: String::new(),
            duration_us: 0,
            volume: 1.0,
            rate: 1.0,
        }
    }
}

#[derive(Debug, Default)]
struct MprisState {
    snapshot: MprisSnapshot,
    position_us: i64,
}

pub struct MprisService {
    state: Arc<Mutex<MprisState>>,
    queue: Arc<Mutex<VecDeque<MprisCommand>>>,
    ctx: glib::MainContext,
    main_loop: glib::MainLoop,
    conn: gio::DBusConnection,
    thread: Option<JoinHandle<()>>,
}

fn playback_status(s: &MprisSnapshot) -> &'static str {
    if !s.loaded {
        "Stopped"
    } else if s.paused {
        "Paused"
    } else {
        "Playing"
    }
}

fn build_metadata(s: &MprisSnapshot) -> Variant {
    let dict = VariantDict::new(None);
    if !s.loaded {
        return dict.end();
    }
    if let Ok(path) = ObjectPath::try_from(TRACK_PATH) {
        dict.insert("mpris:trackid", path);
    }
    let title = if s.title.trim().is_empty() {
        "Stremio Enhanced"
    } else {
        s.title.as_str()
    };
    dict.insert("xesam:title", title);
    if s.duration_us > 0 {
        dict.insert("mpris:length", s.duration_us);
    }
    dict.end()
}

fn root_property(name: &str) -> Variant {
    match name {
        "CanQuit" => true.to_variant(),
        "CanRaise" | "HasTrackList" => false.to_variant(),
        "Identity" => "Stremio Enhanced".to_variant(),
        "DesktopEntry" => "stremio-enhanced".to_variant(),
        "SupportedUriSchemes" | "SupportedMimeTypes" => Vec::<String>::new().to_variant(),
        _ => "".to_variant(),
    }
}

fn player_property(state: &MprisState, name: &str) -> Variant {
    let s = &state.snapshot;
    match name {
        "PlaybackStatus" => playback_status(s).to_variant(),
        "Rate" => s.rate.to_variant(),
        "Metadata" => build_metadata(s),
        "Volume" => s.volume.to_variant(),
        "Position" => state.position_us.to_variant(),
        "MinimumRate" => 0.25f64.to_variant(),
        "MaximumRate" => 4.0f64.to_variant(),
        "CanGoNext" | "CanGoPrevious" => false.to_variant(),
        "CanPlay" | "CanPause" | "CanSeek" => s.loaded.to_variant(),
        "CanControl" => true.to_variant(),
        _ => "".to_variant(),
    }
}

fn push_cmd(
    queue: &Arc<Mutex<VecDeque<MprisCommand>>>,
    wake: &Arc<dyn Fn() + Send + Sync>,
    cmd: MprisCommand,
) {
    if let Ok(mut q) = queue.lock() {
        q.push_back(cmd);
    }
    wake();
}

impl MprisService {
    /// Starts the MPRIS2 D-Bus service on a dedicated background GLib loop.
    /// Returns `None` if the session D-Bus is unavailable.
    pub fn start(wake: Arc<dyn Fn() + Send + Sync>) -> Option<Self> {
        let state = Arc::new(Mutex::new(MprisState::default()));
        let queue = Arc::new(Mutex::new(VecDeque::new()));
        let (tx, rx) = mpsc::sync_channel(1);

        let st = Arc::clone(&state);
        let q = Arc::clone(&queue);
        let handle = thread::Builder::new()
            .name("stremio-mpris".into())
            .spawn(move || {
                let ctx = glib::MainContext::new();
                let main_loop = glib::MainLoop::new(Some(&ctx), false);
                let init = ctx.with_thread_default(|| {
                    let conn = gio::bus_get_sync(gio::BusType::Session, gio::Cancellable::NONE).ok()?;
                    let node = gio::DBusNodeInfo::for_xml(MPRIS_XML).ok()?;
                    let root_info = node.lookup_interface(ROOT_IFACE)?;
                    let player_info = node.lookup_interface(PLAYER_IFACE)?;

                    let q_root = Arc::clone(&q);
                    let w_root = Arc::clone(&wake);
                    let root_reg = conn
                        .register_object(
                            OBJECT_PATH,
                            &root_info,
                            move |_conn, _sender, _path, _iface, method, _params, inv| {
                                if method == "Quit" {
                                    push_cmd(&q_root, &w_root, MprisCommand::Quit);
                                }
                                inv.return_value(None);
                            },
                            |_conn, _sender, _path, _iface, prop| root_property(prop),
                            |_conn, _sender, _path, _iface, _prop, _val| false,
                        )
                        .ok()?;

                    let q_method = Arc::clone(&q);
                    let w_method = Arc::clone(&wake);
                    let st_get = Arc::clone(&st);
                    let q_set = Arc::clone(&q);
                    let w_set = Arc::clone(&wake);
                    let player_reg = conn
                        .register_object(
                            OBJECT_PATH,
                            &player_info,
                            move |_conn, _sender, _path, _iface, method, params, inv| {
                                match method {
                                    "Play" => push_cmd(&q_method, &w_method, MprisCommand::Play),
                                    "Pause" => push_cmd(&q_method, &w_method, MprisCommand::Pause),
                                    "PlayPause" => {
                                        push_cmd(&q_method, &w_method, MprisCommand::PlayPause)
                                    }
                                    "Stop" => push_cmd(&q_method, &w_method, MprisCommand::Stop),
                                    "Seek" => {
                                        if let Some(offset) = params.child_value(0).get::<i64>() {
                                            push_cmd(
                                                &q_method,
                                                &w_method,
                                                MprisCommand::SeekOffsetUs(offset),
                                            );
                                        }
                                    }
                                    "SetPosition" => {
                                        if let Some(pos) = params.child_value(1).get::<i64>() {
                                            push_cmd(
                                                &q_method,
                                                &w_method,
                                                MprisCommand::SetPositionUs(pos),
                                            );
                                        }
                                    }
                                    _ => {}
                                }
                                inv.return_value(None);
                            },
                            move |_conn, _sender, _path, _iface, prop| {
                                let guard = st_get.lock().unwrap_or_else(|e| e.into_inner());
                                player_property(&guard, prop)
                            },
                            move |_conn, _sender, _path, _iface, prop, val| match prop {
                                "Volume" => {
                                    if let Some(v) = val.get::<f64>() {
                                        push_cmd(
                                            &q_set,
                                            &w_set,
                                            MprisCommand::SetVolume(v.clamp(0.0, 2.0)),
                                        );
                                        true
                                    } else {
                                        false
                                    }
                                }
                                "Rate" => {
                                    if let Some(r) = val.get::<f64>() {
                                        push_cmd(
                                            &q_set,
                                            &w_set,
                                            MprisCommand::SetRate(r.clamp(0.25, 4.0)),
                                        );
                                        true
                                    } else {
                                        false
                                    }
                                }
                                _ => false,
                            },
                        )
                        .ok();

                    let Some(player_reg) = player_reg else {
                        let _ = conn.unregister_object(root_reg);
                        return None;
                    };

                    let owner_id = gio::bus_own_name_on_connection(
                        &conn,
                        BUS_NAME,
                        gio::BusNameOwnerFlags::NONE,
                        |_, _| {},
                        |_, _| {},
                    );

                    Some((conn, root_reg, player_reg, owner_id))
                });

                let Ok(Some((conn, root_reg, player_reg, owner_id))) = init else {
                    let _ = tx.send(None);
                    return;
                };

                let _ = tx.send(Some((ctx.clone(), main_loop.clone(), conn.clone())));
                let _ = ctx.with_thread_default(|| {
                    main_loop.run();
                });

                gio::bus_unown_name(owner_id);
                let _ = conn.unregister_object(player_reg);
                let _ = conn.unregister_object(root_reg);
            })
            .ok()?;

        match rx.recv().ok().flatten() {
            Some((ctx, main_loop, conn)) => Some(Self {
                state,
                queue,
                ctx,
                main_loop,
                conn,
                thread: Some(handle),
            }),
            None => {
                let _ = handle.join();
                None
            }
        }
    }

    pub fn update(&self, next: MprisSnapshot) {
        let changed = {
            let mut guard = self.state.lock().unwrap_or_else(|e| e.into_inner());
            let prev = &guard.snapshot;
            if *prev == next {
                return;
            }
            let dict = VariantDict::new(None);
            let mut any = false;
            if prev.loaded != next.loaded || prev.paused != next.paused {
                dict.insert("PlaybackStatus", playback_status(&next));
                any = true;
            }
            if prev.loaded != next.loaded {
                dict.insert("CanPlay", next.loaded);
                dict.insert("CanPause", next.loaded);
                dict.insert("CanSeek", next.loaded);
                any = true;
            }
            if prev.loaded != next.loaded
                || prev.title != next.title
                || prev.duration_us != next.duration_us
            {
                dict.insert("Metadata", build_metadata(&next));
                any = true;
            }
            if (prev.volume - next.volume).abs() > f64::EPSILON {
                dict.insert("Volume", next.volume);
                any = true;
            }
            if (prev.rate - next.rate).abs() > f64::EPSILON {
                dict.insert("Rate", next.rate);
                any = true;
            }
            if !next.loaded {
                guard.position_us = 0;
            }
            guard.snapshot = next;
            if !any {
                return;
            }
            dict.end()
        };

        let conn = self.conn.clone();
        self.ctx.invoke(move || {
            let args = Variant::tuple_from_iter([
                PLAYER_IFACE.to_variant(),
                changed,
                Vec::<String>::new().to_variant(),
            ]);
            let _ = conn.emit_signal(
                None,
                OBJECT_PATH,
                PROPERTIES_IFACE,
                "PropertiesChanged",
                Some(&args),
            );
        });
    }

    pub fn set_position_us(&self, position_us: i64) {
        if let Ok(mut guard) = self.state.lock() {
            guard.position_us = position_us.max(0);
        }
    }

    pub fn drain_commands(&self) -> Vec<MprisCommand> {
        let mut out = Vec::new();
        if let Ok(mut q) = self.queue.lock() {
            out.extend(q.drain(..));
        }
        out
    }
}

impl Drop for MprisService {
    fn drop(&mut self) {
        self.main_loop.quit();
        let ml = self.main_loop.clone();
        self.ctx.invoke(move || ml.quit());
        if let Some(handle) = self.thread.take() {
            let _ = handle.join();
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use glib::{prelude::ToVariant, FromVariant};

    #[test]
    fn introspection_xml_parses_both_mpris_interfaces() {
        let node = gio::DBusNodeInfo::for_xml(MPRIS_XML).expect("MPRIS XML should parse");
        assert!(node.lookup_interface(ROOT_IFACE).is_some());
        assert!(node.lookup_interface(PLAYER_IFACE).is_some());
    }

    #[test]
    fn metadata_and_property_signatures_match_mpris2() {
        let idle = MprisState::default();
        assert_eq!(player_property(&idle, "PlaybackStatus").type_().as_str(), "s");
        assert_eq!(
            player_property(&idle, "PlaybackStatus").get::<String>().as_deref(),
            Some("Stopped")
        );
        assert_eq!(player_property(&idle, "CanPlay").type_().as_str(), "b");
        assert_eq!(player_property(&idle, "CanPlay").get::<bool>(), Some(false));
        assert_eq!(player_property(&idle, "CanControl").get::<bool>(), Some(true));
        assert_eq!(player_property(&idle, "Metadata").type_().as_str(), "a{sv}");
        assert_eq!(player_property(&idle, "Metadata").n_children(), 0);
        assert_eq!(player_property(&idle, "Position").type_().as_str(), "x");
        assert_eq!(player_property(&idle, "Rate").type_().as_str(), "d");
        assert_eq!(player_property(&idle, "Volume").type_().as_str(), "d");

        assert_eq!(root_property("Identity").type_().as_str(), "s");
        assert_eq!(
            root_property("DesktopEntry").get::<String>().as_deref(),
            Some("stremio-enhanced")
        );
        assert_eq!(
            root_property("SupportedUriSchemes").type_().as_str(),
            "as"
        );

        let playing = MprisState {
            snapshot: MprisSnapshot {
                loaded: true,
                paused: false,
                title: "Test Movie".into(),
                duration_us: 120_000_000,
                volume: 0.85,
                rate: 1.0,
            },
            position_us: 5_000_000,
        };
        assert_eq!(
            player_property(&playing, "PlaybackStatus")
                .get::<String>()
                .as_deref(),
            Some("Playing")
        );
        assert_eq!(player_property(&playing, "CanPause").get::<bool>(), Some(true));
        let meta = player_property(&playing, "Metadata");
        assert_eq!(meta.type_().as_str(), "a{sv}");
        let dict = VariantDict::from_variant(&meta).expect("metadata dict");
        assert_eq!(
            dict.lookup::<String>("xesam:title").ok().flatten().as_deref(),
            Some("Test Movie")
        );
        assert_eq!(
            dict.lookup::<i64>("mpris:length").ok().flatten(),
            Some(120_000_000)
        );
        assert_eq!(
            dict.lookup::<ObjectPath>("mpris:trackid")
                .ok()
                .flatten()
                .map(|p| p.as_str().to_owned())
                .as_deref(),
            Some(TRACK_PATH)
        );

        let args = Variant::tuple_from_iter([
            PLAYER_IFACE.to_variant(),
            meta,
            Vec::<String>::new().to_variant(),
        ]);
        assert_eq!(args.type_().as_str(), "(sa{sv}as)");
    }
}
