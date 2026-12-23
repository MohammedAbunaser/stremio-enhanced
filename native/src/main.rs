//! Stremio Enhanced for Linux. Keep the UI in WebKitGTK and video in an
//! independent native OpenGL layer. Both share a single GTK window and event loop.
mod bridge;
mod discord;
mod gpu;
mod mpris;
mod mpv;
mod policy;
mod profile;
mod services;

use anyhow::{ensure, Context, Result};
use gtk::{gio, prelude::*};
use javascriptcore::ValueExt;
use serde_json::json;
use std::{
    cell::RefCell,
    os::fd::{AsRawFd, FromRawFd, OwnedFd},
    path::{Path, PathBuf},
    rc::Rc,
    sync::Arc,
    time::Duration,
};
use webkit2gtk::{
    NavigationPolicyDecision, NavigationPolicyDecisionExt, PolicyDecisionExt, PolicyDecisionType,
    SettingsExt, URIRequestExt, UserContentInjectedFrames, UserContentManager,
    UserContentManagerExt, UserScript, UserScriptInjectionTime, WebContext, WebView, WebViewExt,
    WebsiteDataManager,
};

const ORIGIN: &str = "http://localhost:8080/";
fn root() -> Result<PathBuf> {
    let exe = std::env::current_exe()?;
    exe.ancestors()
        .find(|p| {
            p.join("tools/serve-build.mjs").is_file() && p.join("native/Cargo.toml").is_file()
        })
        .map(Path::to_owned)
        .context("Keep the executable inside the Stremio Enhanced directory")
}
fn config() -> PathBuf {
    glib::user_config_dir().join("Stremio Enhanced")
}
fn show_error(message: &str) {
    eprintln!("Stremio Enhanced: {message}");
    let dialog = gtk::MessageDialog::new(
        None::<&gtk::Window>,
        gtk::DialogFlags::MODAL,
        gtk::MessageType::Error,
        gtk::ButtonsType::Close,
        message,
    );
    dialog.run();
    dialog.close();
}
fn browser(manager: &UserContentManager) -> Result<WebView> {
    let data = config().join("native-webkit");
    let cache = glib::user_cache_dir().join("stremio-enhanced/webkit");
    std::fs::create_dir_all(&data)?;
    std::fs::create_dir_all(&cache)?;
    let dm = WebsiteDataManager::builder()
        .base_data_directory(data.to_string_lossy().as_ref())
        .base_cache_directory(cache.to_string_lossy().as_ref())
        .build();
    let context = WebContext::with_website_data_manager(&dm);
    let view = WebView::builder()
        .web_context(&context)
        .user_content_manager(manager)
        .build();
    let prefs = WebViewExt::settings(&view).context("WebKit settings unavailable")?;
    prefs.set_enable_write_console_messages_to_stdout(std::env::var_os("SE_WEB_DEBUG").is_some());
    prefs.set_media_playback_requires_user_gesture(false);
    prefs.set_enable_webgl(false);
    view.set_background_color(&gtk::gdk::RGBA::new(0., 0., 0., 0.));
    view.connect_decide_policy(|_, decision, kind| {
        if let Some(nav) = decision.downcast_ref::<NavigationPolicyDecision>() {
            let Some(action) = nav.navigation_action() else {
                return false;
            };
            let Some(uri) = action.request().and_then(|r| r.uri()) else {
                return false;
            };
            if kind == PolicyDecisionType::NavigationAction && uri.starts_with(ORIGIN) {
                return false;
            }
            decision.ignore();
            if action.is_user_gesture() && policy::web_url(&uri) && !uri.starts_with(ORIGIN) {
                let _ = gio::AppInfo::launch_default_for_uri(&uri, None::<&gio::AppLaunchContext>);
            }
            return true;
        }
        false
    });
    Ok(view)
}
fn start(app: &gtk::Application, gpu: gpu::GpuConfig) -> Result<()> {
    let dir = root()?;
    let cfg = config();
    let mut children = services::Services::start(&dir, &cfg)?;
    let window = gtk::ApplicationWindow::builder()
        .application(app)
        .title("Stremio Enhanced")
        .default_width(1280)
        .default_height(800)
        .build();
    window.set_size_request(640, 360);
    let _ = window.set_icon_from_file(dir.join("stremio_enhanced.png"));
    let overlay = gtk::Overlay::new();
    let area = gtk::GLArea::new();
    area.set_auto_render(false);
    area.set_required_version(3, 2);
    area.set_has_alpha(false);
    area.set_hexpand(true);
    area.set_vexpand(true);
    overlay.add(&area);
    let m = Rc::new(mpv::Mpv::new(gpu.preferred_hwdec())?);
    let bridge = Rc::new(RefCell::new(bridge::Bridge::new(m.clone(), gpu, cfg)));
    let mpris_fd = unsafe { libc::eventfd(0, libc::EFD_NONBLOCK | libc::EFD_CLOEXEC) };
    ensure!(mpris_fd >= 0, "could not create mpris event fd");
    let mpris_fd = Arc::new(unsafe { OwnedFd::from_raw_fd(mpris_fd) });
    let mpris_wake_fd = Arc::clone(&mpris_fd);
    bridge
        .borrow_mut()
        .set_mpris(mpris::MprisService::start(Arc::new(move || {
            let one: u64 = 1;
            unsafe { libc::write(mpris_wake_fd.as_raw_fd(), (&one as *const u64).cast(), 8) };
        })));
    let b_mpris = Rc::downgrade(&bridge);
    let w_mpris = window.downgrade();
    let mpris_source =
        glib::source::unix_fd_add_local(mpris_fd.as_raw_fd(), glib::IOCondition::IN, move |fd, _| {
            let _keep_alive = &mpris_fd;
            let mut n = 0u64;
            unsafe { libc::read(fd, (&mut n as *mut u64).cast(), 8) };
            if let Some(bridge) = b_mpris.upgrade() {
                let action = bridge.borrow_mut().drain_mpris();
                if matches!(action, Some(bridge::WindowAction::Quit)) {
                    if let Some(window) = w_mpris.upgrade() {
                        window.close();
                    }
                }
            }
            glib::ControlFlow::Continue
        });
    let manager = UserContentManager::new();
    let view = browser(&manager)?;
    view.set_hexpand(true);
    view.set_vexpand(true);
    overlay.add_overlay(&view);
    window.add(&overlay);
    manager.add_script(&UserScript::new(
        include_str!("transport.js"),
        UserContentInjectedFrames::TopFrame,
        UserScriptInjectionTime::Start,
        &[],
        &[],
    ));
    let v = view.downgrade();
    let w = window.downgrade();
    let transport = bridge.clone();
    manager.connect_script_message_received(Some("stremio"), move |_, result| {
        let (Some(view), Some(window), Some(value)) = (v.upgrade(), w.upgrade(), result.js_value())
        else {
            return;
        };
        if !view.uri().is_some_and(|u| u.starts_with(ORIGIN)) {
            return;
        }
        let input = value.to_str();
        if input.len() > 256 * 1024 {
            return;
        }
        if let Ok(message) = serde_json::from_str(&input) {
            let batch = transport.borrow_mut().incoming(message, &window);
            bridge::send(&view, batch)
        }
    });
    ensure!(
        manager.register_script_message_handler("stremio"),
        "Cannot connect the Linux player"
    );
    let player = m.clone();
    area.connect_render(move |a, _| {
        player.draw(a);
        glib::Propagation::Stop
    });
    let player = m.clone();
    area.connect_unrealize(move |a| player.free_gl(a));
    let status = Rc::new(RefCell::new(Ok(())));
    let init = status.clone();
    let player = m.clone();
    area.connect_realize(move |a| *init.borrow_mut() = player.initialize_gl(a));
    window.show_all();
    let init_result = status.replace(Ok(()));
    if let Err(e) = init_result {
        window.close();
        return Err(e);
    }
    let a = area.downgrade();
    let frames = m.on_frame(move || {
        if let Some(a) = a.upgrade() {
            a.queue_render()
        }
    });
    let v = view.downgrade();
    let events = m.on_events(move || {
        if let Some(view) = v.upgrade() {
            let batch = bridge.borrow_mut().events();
            bridge::send(&view, batch);
        }
    });
    let v = view.downgrade();
    window.connect_window_state_event(move |_, event| {
        let full = event
            .new_window_state()
            .contains(gtk::gdk::WindowState::FULLSCREEN);
        if let Some(view) = v.upgrade() {
            bridge::send(
                &view,
                vec![bridge::signal(
                    "win-visibility-changed",
                    json!({"isFullscreen":full,"visible":true}),
                )],
            );
        }
        glib::Propagation::Proceed
    });
    let w = window.downgrade();
    let watch = glib::timeout_add_local(Duration::from_secs(2), move || {
        if !children.running() {
            if let Some(window) = w.upgrade() {
                window.close();
            }
            show_error("A local Stremio service stopped. Reopen the app.");
        }
        glib::ControlFlow::Continue
    });
    let sources = RefCell::new(vec![frames, events, watch, mpris_source]);
    window.connect_destroy(move |_| {
        for source in sources.take() {
            source.remove()
        }
    });
    view.connect_web_process_terminated(|_, reason| eprintln!("WebKit stopped: {reason:?}"));
    view.load_uri(ORIGIN);
    view.grab_focus();
    Ok(())
}

fn main() -> glib::ExitCode {
    unsafe {
        libc::umask(0o077);
    }
    if let Some(mode) = std::env::args()
        .nth(1)
        .filter(|s| matches!(s.as_str(), "--import-profile" | "--verify-profile"))
    {
        return match profile::migrate(mode == "--verify-profile") {
            Ok(()) => glib::ExitCode::SUCCESS,
            Err(e) => {
                eprintln!("{e}");
                glib::ExitCode::FAILURE
            }
        };
    }
    let raw_args: Vec<String> = std::env::args().collect();
    let (cli_gpu, gtk_args) = gpu::extract_cli_arg(&raw_args);
    let gpu = gpu::GpuConfig::load(&config(), cli_gpu.as_deref());
    gpu.apply_env();
    let app = gtk::Application::new(Some("io.stremio.Enhanced"), gio::ApplicationFlags::empty());
    app.connect_activate(move |app| {
        if let Some(window) = app.active_window() {
            window.present();
            return;
        }
        // libmpv requires a C numeric locale, even on localized desktops.
        unsafe {
            libc::setlocale(libc::LC_NUMERIC, c"C".as_ptr());
        }
        if let Err(e) = start(app, gpu.clone()) {
            show_error(&format!("{e:#}"));
            app.quit();
        }
    });
    app.run_with_args(&gtk_args)
}
