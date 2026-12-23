//! Stremio Enhanced for Linux — High Refresh Rate (144/180 Hz) CEF 158 + SDL3 + libmpv shell.
#![allow(dead_code)]
mod bridge;
mod discord;
mod gpu;
mod mpris;
mod mpv;
mod policy;
mod services;

use anyhow::{Context, Result};
use bridge::{Bridge, WindowAction};
use serde_json::{json, Value};
use std::{
    cell::RefCell,
    ffi::{c_char, c_int, c_void, CStr, CString},
    path::{Path, PathBuf},
    process::Command,
    rc::Rc,
    sync::Arc,
};

const ORIGIN: &str = "http://localhost:8080/";

#[repr(C)]
struct CefHostCallbacks {
    ctx: *mut c_void,
    on_gl_init: unsafe extern "C" fn(
        *mut c_void,
        unsafe extern "C" fn(*mut c_void, *const c_char) -> *mut c_void,
        *mut c_void,
    ) -> c_int,
    on_gl_draw: unsafe extern "C" fn(*mut c_void, c_int, c_int, c_int),
    on_gl_free: unsafe extern "C" fn(*mut c_void),
    on_ipc_message: unsafe extern "C" fn(*mut c_void, *const c_char, usize),
    on_mpv_events: unsafe extern "C" fn(*mut c_void),
    on_fullscreen_changed: unsafe extern "C" fn(*mut c_void, c_int),
    on_external_url: unsafe extern "C" fn(*mut c_void, *const c_char),
    on_services_check: unsafe extern "C" fn(*mut c_void) -> c_int,
}

#[link(name = "cef_host", kind = "static")]
#[link(name = "cef")]
#[link(name = "SDL3")]
#[link(name = "GL")]
#[link(name = "EGL")]
#[link(name = "stdc++")]
unsafe extern "C" {
    fn cef_host_early_init(argc: c_int, argv: *mut *mut c_char);
    fn cef_host_init(
        argc: c_int,
        argv: *mut *mut c_char,
        cef_resources_dir: *const c_char,
        cef_locales_dir: *const c_char,
        cache_dir: *const c_char,
    ) -> c_int;
    fn cef_host_shutdown();
    fn cef_host_run(url: *const c_char, callbacks: *const CefHostCallbacks) -> c_int;
    fn cef_host_send_js(json_batch: *const c_char);
    fn cef_host_set_fullscreen(full: c_int);
    fn cef_host_set_ui_idle(idle: c_int);
    fn cef_host_gamepad_rumble(low_freq: u16, high_freq: u16, duration_ms: u32) -> c_int;
    fn cef_host_gamepad_rumble_supported() -> c_int;
    fn cef_host_quit();
    fn cef_host_wake_mpv_frame();
    fn cef_host_wake_mpv_events();
}

struct AppCtx {
    mpv: Rc<mpv::Mpv>,
    bridge: RefCell<Bridge>,
    services: RefCell<services::Services>,
}

fn send_batch(batch: Vec<Value>) {
    if batch.is_empty() {
        return;
    }
    let json_str = Value::Array(batch).to_string();
    if let Ok(cs) = CString::new(json_str) {
        unsafe { cef_host_send_js(cs.as_ptr()) };
    }
}

unsafe extern "C" fn cb_mpv_frame(_: *mut c_void) {
    cef_host_wake_mpv_frame();
}

unsafe extern "C" fn cb_mpv_events(_: *mut c_void) {
    cef_host_wake_mpv_events();
}

unsafe extern "C" fn cb_gl_init(
    ctx: *mut c_void,
    get_proc: unsafe extern "C" fn(*mut c_void, *const c_char) -> *mut c_void,
    wl_display: *mut c_void,
) -> c_int {
    let app = &*(ctx as *const AppCtx);
    match app
        .mpv
        .initialize_gl_raw(get_proc, wl_display, cb_mpv_frame, cb_mpv_events, ctx)
    {
        Ok(()) => 0,
        Err(e) => {
            eprintln!("Stremio Enhanced: {e:#}");
            1
        }
    }
}

unsafe extern "C" fn cb_gl_draw(ctx: *mut c_void, fbo: c_int, width: c_int, height: c_int) {
    let app = &*(ctx as *const AppCtx);
    app.mpv.draw_raw(fbo, width, height);
}

unsafe extern "C" fn cb_gl_free(ctx: *mut c_void) {
    let app = &*(ctx as *const AppCtx);
    app.mpv.free_gl_raw();
}

unsafe extern "C" fn cb_ipc_message(ctx: *mut c_void, json_ptr: *const c_char, len: usize) {
    if json_ptr.is_null() || len == 0 {
        return;
    }
    let slice = std::slice::from_raw_parts(json_ptr as *const u8, len);
    let Ok(text) = std::str::from_utf8(slice) else {
        return;
    };
    let Ok(message) = serde_json::from_str::<Value>(text) else {
        return;
    };
    let app = &*(ctx as *const AppCtx);
    let (batch, action) = app.bridge.borrow_mut().incoming_action(message);
    send_batch(batch);
    if let Some(action) = action {
        match action {
            WindowAction::Fullscreen(full) => cef_host_set_fullscreen(i32::from(full)),
            WindowAction::OverlayIdle(idle) => cef_host_set_ui_idle(i32::from(idle)),
            WindowAction::GamepadRumble { low, high, duration_ms } => {
                cef_host_gamepad_rumble(low, high, duration_ms);
            }
            WindowAction::GamepadRumbleProbe => {
                let state = match cef_host_gamepad_rumble_supported() {
                    2 => "supported",
                    1 => "no-rumble",
                    _ => "none",
                };
                send_batch(vec![bridge::signal("gamepad-rumble-status", json!({"state": state}))]);
            }
            WindowAction::Quit => cef_host_quit(),
        }
    }
}

unsafe extern "C" fn cb_drain_mpv_events(ctx: *mut c_void) {
    let app = &*(ctx as *const AppCtx);
    let (batch, action) = {
        let mut bridge = app.bridge.borrow_mut();
        let batch = bridge.events();
        let action = bridge.drain_mpris();
        (batch, action)
    };
    send_batch(batch);
    if matches!(action, Some(WindowAction::Quit)) {
        cef_host_quit();
    }
}

unsafe extern "C" fn cb_fullscreen_changed(_: *mut c_void, full: c_int) {
    send_batch(vec![bridge::signal(
        "win-visibility-changed",
        json!({"isFullscreen": full != 0, "visible": true}),
    )]);
}

unsafe extern "C" fn cb_external_url(_: *mut c_void, url_ptr: *const c_char) {
    if url_ptr.is_null() {
        return;
    }
    let url = CStr::from_ptr(url_ptr).to_string_lossy();
    if policy::web_url(&url) && !url.starts_with(ORIGIN) {
        let _ = Command::new("xdg-open").arg(url.as_ref()).spawn();
    }
}

unsafe extern "C" fn cb_services_check(ctx: *mut c_void) -> c_int {
    let app = &*(ctx as *const AppCtx);
    i32::from(app.services.borrow_mut().running())
}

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

fn build_c_argv(args: &[String]) -> (Vec<CString>, Vec<*mut c_char>) {
    let cstrings: Vec<CString> = args
        .iter()
        .map(|s| CString::new(s.as_str()).unwrap_or_else(|_| CString::new("").unwrap()))
        .collect();
    let mut ptrs: Vec<*mut c_char> = cstrings.iter().map(|s| s.as_ptr() as *mut c_char).collect();
    ptrs.push(std::ptr::null_mut());
    (cstrings, ptrs)
}

fn run() -> Result<i32> {
    unsafe {
        libc::umask(0o077);
    }

    let raw_args: Vec<String> = std::env::args().collect();
    let is_cef_child = raw_args.iter().any(|a| a.starts_with("--type="));

    if is_cef_child {
        let (_cs, mut ptrs) = build_c_argv(&raw_args);
        unsafe {
            cef_host_early_init(raw_args.len() as c_int, ptrs.as_mut_ptr());
        }
        return Ok(0);
    }

    let cfg = config();
    let (cli_gpu, clean_args) = gpu::extract_cli_arg(&raw_args);
    let gpu_cfg = gpu::GpuConfig::load(&cfg, cli_gpu.as_deref());
    gpu_cfg.apply_env();

    let (_cs, mut ptrs) = build_c_argv(&clean_args);
    unsafe {
        cef_host_early_init(clean_args.len() as c_int, ptrs.as_mut_ptr());
        libc::setlocale(libc::LC_NUMERIC, c"C".as_ptr());
    }

    let dir = root()?;
    let cef_res = dir.join("native/.dev/cef-sysroot/usr/lib/cef");
    let cef_loc = cef_res.join("locales");
    let cache_dir = cfg.join("native-cef");
    std::fs::create_dir_all(&cache_dir)?;

    let c_res = CString::new(cef_res.to_string_lossy().as_ref())?;
    let c_loc = CString::new(cef_loc.to_string_lossy().as_ref())?;
    let c_cache = CString::new(cache_dir.to_string_lossy().as_ref())?;
    let c_url = CString::new(ORIGIN)?;

    // Initialize CEF FIRST while the process is still single-threaded (required by Chromium Zygote).
    let init_rc = unsafe {
        cef_host_init(
            clean_args.len() as c_int,
            ptrs.as_mut_ptr(),
            c_res.as_ptr(),
            c_loc.as_ptr(),
            c_cache.as_ptr(),
        )
    };
    if init_rc != 0 {
        anyhow::bail!("CEF initialization failed ({init_rc})");
    }

    let mut children = match services::Services::spawn(&dir, &cfg) {
        Ok(c) => c,
        Err(e) => {
            unsafe { cef_host_shutdown() };
            return Err(e);
        }
    };
    let mpv = match mpv::Mpv::new(gpu_cfg.preferred_hwdec()) {
        Ok(m) => Rc::new(m),
        Err(e) => {
            drop(children);
            unsafe { cef_host_shutdown() };
            return Err(e);
        }
    };
    let mut bridge = Bridge::new(mpv.clone(), gpu_cfg, cfg);
    bridge.set_mpris(mpris::MprisService::start(Arc::new(|| unsafe {
        cef_host_wake_mpv_events();
    })));
    if let Err(e) = children.wait_ui_ready() {
        drop(bridge);
        drop(mpv);
        drop(children);
        unsafe { cef_host_shutdown() };
        return Err(e);
    }

    let app_ctx = Box::new(AppCtx {
        mpv,
        bridge: RefCell::new(bridge),
        services: RefCell::new(children),
    });

    let callbacks = CefHostCallbacks {
        ctx: (&*app_ctx as *const AppCtx) as *mut c_void,
        on_gl_init: cb_gl_init,
        on_gl_draw: cb_gl_draw,
        on_gl_free: cb_gl_free,
        on_ipc_message: cb_ipc_message,
        on_mpv_events: cb_drain_mpv_events,
        on_fullscreen_changed: cb_fullscreen_changed,
        on_external_url: cb_external_url,
        on_services_check: cb_services_check,
    };

    let rc = unsafe { cef_host_run(c_url.as_ptr(), &callbacks) };
    // Release the player and our local servers before shutting down CEF.
    drop(app_ctx);
    unsafe { cef_host_shutdown() };
    Ok(rc)
}

fn main() -> std::process::ExitCode {
    match run() {
        Ok(0) => std::process::ExitCode::SUCCESS,
        Ok(code) => std::process::ExitCode::from(code as u8),
        Err(e) => {
            eprintln!("Stremio Enhanced: {e:#}");
            std::process::ExitCode::FAILURE
        }
    }
}
