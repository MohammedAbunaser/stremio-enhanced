//! Thin GTK main-thread binding to the system libmpv. The only functions called by
//! mpv's threads write to eventfds; they never touch GTK, WebKit or Rust state.
use anyhow::{ensure, Result};
use glib::{ControlFlow, IOCondition, SourceId};
use gtk::prelude::*;
use libmpv2_sys::*;
use serde_json::{json, Value};
use std::{
    cell::Cell,
    ffi::{c_char, c_int, c_void, CStr, CString},
    os::fd::{AsRawFd, FromRawFd, OwnedFd},
    ptr,
};

#[link(name = "EGL")]
unsafe extern "C" {
    fn eglGetProcAddress(name: *const c_char) -> *mut c_void;
}
#[link(name = "GL")]
unsafe extern "C" {
    fn glGetIntegerv(name: u32, result: *mut i32);
    fn glGetString(name: u32) -> *const c_char;
}
#[link(name = "gdk-3")]
unsafe extern "C" {
    fn gdk_wayland_display_get_wl_display(display: *mut c_void) -> *mut c_void;
}

unsafe extern "C" fn resolve(_: *mut c_void, name: *const c_char) -> *mut c_void {
    eglGetProcAddress(name)
}

unsafe extern "C" fn wake(fd: *mut c_void) {
    let one: u64 = 1;
    libc::write(fd as c_int, (&one as *const u64).cast(), 8);
}
struct Signal(OwnedFd);
impl Signal {
    fn new() -> Result<Self> {
        let fd = unsafe { libc::eventfd(0, libc::EFD_NONBLOCK | libc::EFD_CLOEXEC) };
        ensure!(fd >= 0, "could not create mpv event fd");
        Ok(Self(unsafe { OwnedFd::from_raw_fd(fd) }))
    }
    fn token(&self) -> *mut c_void {
        self.0.as_raw_fd() as *mut c_void
    }
    fn listen(&self, mut f: impl FnMut() + 'static) -> SourceId {
        glib::source::unix_fd_add_local(self.0.as_raw_fd(), IOCondition::IN, move |fd, _| {
            let mut n = 0u64;
            unsafe { libc::read(fd, (&mut n as *mut u64).cast(), 8) };
            f();
            ControlFlow::Continue
        })
    }
}

pub enum Event {
    Property(String, Value),
    Start,
    Loaded,
    Restart,
    End(String),
    Failed,
}
// Only used on values borrowed from the current mpv event. Copy every string and
// node before the following call to mpv_wait_event invalidates its storage.
unsafe fn text(s: *const c_char) -> String {
    if s.is_null() {
        String::new()
    } else {
        CStr::from_ptr(s).to_string_lossy().into_owned()
    }
}
#[allow(non_upper_case_globals)]
unsafe fn decode(n: &mpv_node, depth: usize) -> Value {
    if depth > 12 {
        return Value::Null;
    }
    match n.format {
        mpv_format_MPV_FORMAT_STRING => Value::String(text(n.u.string)),
        mpv_format_MPV_FORMAT_INT64 => json!(n.u.int64),
        mpv_format_MPV_FORMAT_FLAG => json!(n.u.flag != 0),
        mpv_format_MPV_FORMAT_DOUBLE => json!(n.u.double_),
        mpv_format_MPV_FORMAT_NODE_ARRAY | mpv_format_MPV_FORMAT_NODE_MAP => {
            if n.u.list.is_null() {
                return Value::Null;
            }
            let l = &*n.u.list;
            let count = l.num.clamp(0, 4096) as usize;
            if n.format == mpv_format_MPV_FORMAT_NODE_ARRAY {
                Value::Array(
                    (0..count)
                        .map(|i| decode(&*l.values.add(i), depth + 1))
                        .collect(),
                )
            } else {
                Value::Object(
                    (0..count)
                        .map(|i| (text(*l.keys.add(i)), decode(&*l.values.add(i), depth + 1)))
                        .collect(),
                )
            }
        }
        _ => Value::Null,
    }
}

pub struct Mpv {
    handle: *mut mpv_handle,
    context: Cell<*mut mpv_render_context>,
    events: Signal,
    frames: Signal,
}
impl Mpv {
    pub fn new(hwdec: &str) -> Result<Self> {
        let events = Signal::new()?;
        let frames = Signal::new()?;
        let handle = unsafe { mpv_create() };
        ensure!(!handle.is_null(), "cannot create the native video player");
        let m = Self {
            handle,
            context: Cell::new(ptr::null_mut()),
            events,
            frames,
        };
        if std::env::var_os("SE_SILENT").is_some() {
            unsafe {
                mpv_set_option_string(handle, c"ao".as_ptr(), c"null".as_ptr());
            }
        }
        if hwdec.starts_with("vaapi") {
            if let Ok(render_node) = std::env::var("SE_RENDER_NODE") {
                if !render_node.is_empty() {
                    if let Ok(val) = CString::new(render_node) {
                        unsafe {
                            mpv_set_option_string(handle, c"vaapi-device".as_ptr(), val.as_ptr());
                            mpv_set_option_string(handle, c"drm-device".as_ptr(), val.as_ptr());
                            mpv_set_option_string(handle, c"gpu-hwdec-interop".as_ptr(), c"vaapi".as_ptr());
                        }
                    }
                }
            }
        }
        for (name, value) in [
            ("config", "no"),
            ("load-scripts", "no"),
            ("ytdl", "no"),
            ("autoload-files", "no"),
            ("idle", "yes"),
            ("terminal", "no"),
            ("input-default-bindings", "no"),
            ("input-vo-keyboard", "no"),
            ("osc", "no"),
            ("vo", "libmpv"),
            ("hwdec", hwdec),
            ("gpu-shader-cache", "yes"),
            ("volume-max", "200"),
            ("volume", "100"),
            ("audio-channels", "auto-safe"),
            ("keep-open", "no"),
            ("cache", "yes"),
            ("cache-on-disk", "no"),
            ("demuxer-seekable-cache", "yes"),
            ("cache-secs", "90"),
            ("demuxer-max-bytes", "150MiB"),
            ("demuxer-max-back-bytes", "64MiB"),
            ("cache-pause-initial", "no"),
            ("cache-pause-wait", "0.25"),
            ("hr-seek", "absolute"),
            ("hr-seek-framedrop", "yes"),
            ("network-timeout", "15"),
            ("sub-auto", "no"),
            ("audio-file-auto", "no"),
            ("audio-client-name", "Stremio Enhanced"),
            ("osd-level", "0"),
        ] {
            let code = unsafe {
                mpv_set_option_string(
                    handle,
                    CString::new(name)?.as_ptr(),
                    CString::new(value)?.as_ptr(),
                )
            };
            ensure!(code >= 0, "libmpv initialization failed at {name} ({code})");
        }
        if std::env::var_os("SE_RAW_AUDIO").is_none() {
            let code = unsafe {
                mpv_set_option_string(
                    handle,
                    c"af".as_ptr(),
                    c"lavfi=[dynaudnorm=f=150:g=15:p=0.90:m=5:c=1]".as_ptr(),
                )
            };
            ensure!(code >= 0, "libmpv initialization failed at af ({code})");
        }
        unsafe {
            ensure!(mpv_initialize(handle) >= 0, "could not initialize libmpv");
            mpv_set_wakeup_callback(handle, Some(wake), m.events.token());
        }
        Ok(m)
    }
    pub fn on_events(&self, cb: impl FnMut() + 'static) -> SourceId {
        self.events.listen(cb)
    }
    pub fn on_frame(&self, cb: impl FnMut() + 'static) -> SourceId {
        self.frames.listen(cb)
    }
    pub fn observe(&self, name: &str, first: bool) {
        let Ok(s) = CString::new(name) else { return };
        unsafe {
            if first {
                mpv_observe_property(self.handle, 0, s.as_ptr(), mpv_format_MPV_FORMAT_NODE);
            } else {
                mpv_get_property_async(self.handle, 0, s.as_ptr(), mpv_format_MPV_FORMAT_NODE);
            }
        }
    }
    pub fn set(&self, k: &str, v: &str) {
        let (Ok(key), Ok(val)) = (CString::new(k), CString::new(v)) else {
            return;
        };
        let mut data = val.as_ptr();
        // The async API copies its input before it returns.
        unsafe {
            mpv_set_property_async(
                self.handle,
                0,
                key.as_ptr(),
                mpv_format_MPV_FORMAT_STRING,
                (&mut data as *mut *const c_char).cast(),
            );
        }
    }
    pub fn command(&self, args: &[String]) -> bool {
        let Ok(c) = args
            .iter()
            .map(|s| CString::new(s.as_str()))
            .collect::<std::result::Result<Vec<_>, _>>()
        else {
            return false;
        };
        let mut p: Vec<_> = c.iter().map(|v| v.as_ptr()).collect();
        p.push(ptr::null());
        let tag = u64::from(args[0] == "loadfile");
        unsafe { mpv_command_async(self.handle, tag, p.as_mut_ptr()) >= 0 }
    }
    #[allow(non_upper_case_globals)]
    pub fn next(&self) -> Option<Event> {
        loop {
            unsafe {
                let ev = &*mpv_wait_event(self.handle, 0.);
                match ev.event_id {
                    mpv_event_id_MPV_EVENT_NONE => return None,
                    mpv_event_id_MPV_EVENT_START_FILE => return Some(Event::Start),
                    mpv_event_id_MPV_EVENT_FILE_LOADED => return Some(Event::Loaded),
                    mpv_event_id_MPV_EVENT_PLAYBACK_RESTART => return Some(Event::Restart),
                    mpv_event_id_MPV_EVENT_END_FILE => {
                        let e = &*ev.data.cast::<mpv_event_end_file>();
                        let reason = match e.reason {
                            mpv_end_file_reason_MPV_END_FILE_REASON_EOF => "eof",
                            mpv_end_file_reason_MPV_END_FILE_REASON_ERROR => "error",
                            mpv_end_file_reason_MPV_END_FILE_REASON_REDIRECT => "redirect",
                            _ => "stop",
                        };
                        return Some(Event::End(reason.into()));
                    }
                    mpv_event_id_MPV_EVENT_COMMAND_REPLY
                        if ev.error < 0 && ev.reply_userdata == 1 =>
                    {
                        return Some(Event::Failed)
                    }
                    mpv_event_id_MPV_EVENT_PROPERTY_CHANGE
                    | mpv_event_id_MPV_EVENT_GET_PROPERTY_REPLY => {
                        if ev.data.is_null() {
                            continue;
                        }
                        let p = &*ev.data.cast::<mpv_event_property>();
                        if p.format != mpv_format_MPV_FORMAT_NODE || p.data.is_null() {
                            continue;
                        }
                        let name = text(p.name);
                        let data = decode(&*p.data.cast::<mpv_node>(), 0);
                        if !data.is_null() {
                            return Some(Event::Property(name, data));
                        }
                    }
                    _ => (),
                }
            }
        }
    }
    pub fn initialize_gl(&self, area: &gtk::GLArea) -> Result<()> {
        area.make_current();
        if let Some(err) = area.error() {
            anyhow::bail!("OpenGL unavailable: {err}")
        }
        if std::env::var_os("SE_GPU_DEBUG").is_some() || std::env::var_os("SE_WEB_DEBUG").is_some() {
            unsafe {
                let vendor = text(glGetString(0x1F00));
                let renderer = text(glGetString(0x1F01));
                eprintln!("Stremio Enhanced GL: {vendor} | {renderer}");
            }
        }
        let mut ctx = ptr::null_mut();
        let mut init = mpv_opengl_init_params {
            get_proc_address: Some(resolve),
            get_proc_address_ctx: ptr::null_mut(),
        };
        let mut params = vec![
            mpv_render_param {
                type_: mpv_render_param_type_MPV_RENDER_PARAM_API_TYPE,
                data: c"opengl".as_ptr().cast_mut().cast(),
            },
            param(
                mpv_render_param_type_MPV_RENDER_PARAM_OPENGL_INIT_PARAMS,
                &mut init,
            ),
        ];
        let display = area.display();
        if display.type_().name() == "GdkWaylandDisplay" {
            let wl = unsafe { gdk_wayland_display_get_wl_display(display.as_ptr().cast()) };
            params.push(mpv_render_param {
                type_: mpv_render_param_type_MPV_RENDER_PARAM_WL_DISPLAY,
                data: wl,
            });
        }
        params.push(end());
        unsafe {
            let rc = mpv_render_context_create(&mut ctx, self.handle, params.as_mut_ptr());
            ensure!(rc >= 0, "libmpv OpenGL context creation failed ({rc})");
            self.context.set(ctx);
            mpv_render_context_set_update_callback(ctx, Some(wake), self.frames.token());
        }
        Ok(())
    }
    pub fn draw(&self, area: &gtk::GLArea) {
        let ctx = self.context.get();
        if ctx.is_null() {
            return;
        }
        let scale = area.scale_factor();
        let mut fbo = mpv_opengl_fbo {
            fbo: 0,
            w: area.allocated_width() * scale,
            h: area.allocated_height() * scale,
            internal_format: 0,
        };
        let mut flip = 1i32;
        let mut block = 0i32;
        // GTK binds its own framebuffer on each draw, including HiDPI resizes.
        unsafe {
            glGetIntegerv(0x8ca6, &mut fbo.fbo);
            let mut params = [
                param(mpv_render_param_type_MPV_RENDER_PARAM_OPENGL_FBO, &mut fbo),
                param(mpv_render_param_type_MPV_RENDER_PARAM_FLIP_Y, &mut flip),
                param(
                    mpv_render_param_type_MPV_RENDER_PARAM_BLOCK_FOR_TARGET_TIME,
                    &mut block,
                ),
                end(),
            ];
            mpv_render_context_update(ctx);
            mpv_render_context_render(ctx, params.as_mut_ptr());
        }
    }
    #[allow(dead_code)]
    pub fn initialize_gl_raw(
        &self,
        get_proc: unsafe extern "C" fn(*mut c_void, *const c_char) -> *mut c_void,
        wl_display: *mut c_void,
        on_frame: unsafe extern "C" fn(*mut c_void),
        on_event: unsafe extern "C" fn(*mut c_void),
        ctx: *mut c_void,
    ) -> Result<()> {
        let mut ctx_gl = ptr::null_mut();
        let mut init = mpv_opengl_init_params {
            get_proc_address: Some(get_proc),
            get_proc_address_ctx: ptr::null_mut(),
        };
        let mut params = vec![
            mpv_render_param {
                type_: mpv_render_param_type_MPV_RENDER_PARAM_API_TYPE,
                data: c"opengl".as_ptr().cast_mut().cast(),
            },
            param(
                mpv_render_param_type_MPV_RENDER_PARAM_OPENGL_INIT_PARAMS,
                &mut init,
            ),
        ];
        if !wl_display.is_null() {
            params.push(mpv_render_param {
                type_: mpv_render_param_type_MPV_RENDER_PARAM_WL_DISPLAY,
                data: wl_display,
            });
        }
        params.push(end());
        unsafe {
            let rc = mpv_render_context_create(&mut ctx_gl, self.handle, params.as_mut_ptr());
            ensure!(rc >= 0, "libmpv OpenGL context creation failed ({rc})");
            self.context.set(ctx_gl);
            mpv_render_context_set_update_callback(ctx_gl, Some(on_frame), ctx);
            mpv_set_wakeup_callback(self.handle, Some(on_event), ctx);
            // Drain any property-observation events queued before GL initialization.
            on_event(ctx);
        }
        Ok(())
    }
    #[allow(dead_code)]
    pub fn draw_raw(&self, fbo_id: i32, w: i32, h: i32) {
        let ctx = self.context.get();
        if ctx.is_null() {
            return;
        }
        let mut fbo = mpv_opengl_fbo {
            fbo: fbo_id,
            w,
            h,
            internal_format: 0,
        };
        let mut flip = 1i32;
        let mut block = 0i32;
        unsafe {
            let mut params = [
                param(mpv_render_param_type_MPV_RENDER_PARAM_OPENGL_FBO, &mut fbo),
                param(mpv_render_param_type_MPV_RENDER_PARAM_FLIP_Y, &mut flip),
                param(
                    mpv_render_param_type_MPV_RENDER_PARAM_BLOCK_FOR_TARGET_TIME,
                    &mut block,
                ),
                end(),
            ];
            mpv_render_context_update(ctx);
            mpv_render_context_render(ctx, params.as_mut_ptr());
        }
    }
    #[allow(dead_code)]
    pub fn free_gl_raw(&self) {
        let ctx = self.context.replace(ptr::null_mut());
        if !ctx.is_null() {
            unsafe {
                mpv_render_context_set_update_callback(ctx, None, ptr::null_mut());
                mpv_render_context_free(ctx);
            }
        }
    }
    pub fn free_gl(&self, area: &gtk::GLArea) {
        let ctx = self.context.replace(ptr::null_mut());
        if !ctx.is_null() {
            area.make_current();
            unsafe {
                mpv_render_context_set_update_callback(ctx, None, ptr::null_mut());
                mpv_render_context_free(ctx);
            }
        }
    }
}
fn param<T>(kind: u32, p: &mut T) -> mpv_render_param {
    mpv_render_param {
        type_: kind,
        data: (p as *mut T).cast(),
    }
}
fn end() -> mpv_render_param {
    mpv_render_param {
        type_: 0,
        data: ptr::null_mut(),
    }
}
impl Drop for Mpv {
    fn drop(&mut self) {
        unsafe {
            mpv_set_wakeup_callback(self.handle, None, ptr::null_mut());
            mpv_terminate_destroy(self.handle);
        }
    }
}
