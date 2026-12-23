// SDL3 + CEF 158 (Windowless OSR) + OpenGL 3.2 compositor host for Stremio Enhanced.
// Runs Chromium 158 UI at the display's native refresh rate (144/180 Hz) alpha-blended
// directly over libmpv's zero-copy hardware-decoded video layer in one OpenGL window.

#include <SDL3/SDL.h>
#include <SDL3/SDL_opengl.h>
#include <EGL/egl.h>
#include <EGL/eglext.h>
#include <drm/drm_fourcc.h>
#include <linux/input-event-codes.h>

typedef void (*PFNEGLIMAGETARGETTEX2D)(GLenum, void *);

#include <algorithm>
#include <atomic>
#include <chrono>
#include <cmath>
#include <cstdint>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <string>
#include <vector>
#include <unistd.h>

#include "include/cef_api_hash.h"
#include "include/capi/cef_app_capi.h"
#include "include/capi/cef_browser_capi.h"
#include "include/capi/cef_browser_process_handler_capi.h"
#include "include/capi/cef_client_capi.h"
#include "include/capi/cef_context_menu_handler_capi.h"
#include "include/capi/cef_display_handler_capi.h"
#include "include/capi/cef_frame_capi.h"
#include "include/capi/cef_life_span_handler_capi.h"
#include "include/capi/cef_process_message_capi.h"
#include "include/capi/cef_render_handler_capi.h"
#include "include/capi/cef_render_process_handler_capi.h"
#include "include/capi/cef_request_capi.h"
#include "include/capi/cef_request_handler_capi.h"
#include "include/capi/cef_v8_capi.h"

// GL 3.2 function pointers loaded via SDL_GL_GetProcAddress
#define GL_FUNCS(X) \
    X(PFNGLCREATESHADERPROC, glCreateShader) \
    X(PFNGLSHADERSOURCEPROC, glShaderSource) \
    X(PFNGLCOMPILESHADERPROC, glCompileShader) \
    X(PFNGLCREATEPROGRAMPROC, glCreateProgram) \
    X(PFNGLATTACHSHADERPROC, glAttachShader) \
    X(PFNGLLINKPROGRAMPROC, glLinkProgram) \
    X(PFNGLDELETESHADERPROC, glDeleteShader) \
    X(PFNGLDELETEPROGRAMPROC, glDeleteProgram) \
    X(PFNGLUSEPROGRAMPROC, glUseProgram) \
    X(PFNGLGETUNIFORMLOCATIONPROC, glGetUniformLocation) \
    X(PFNGLUNIFORM1IPROC, glUniform1i) \
    X(PFNGLUNIFORM4FPROC, glUniform4f) \
    X(PFNGLGENVERTEXARRAYSPROC, glGenVertexArrays) \
    X(PFNGLDELETEVERTEXARRAYSPROC, glDeleteVertexArrays) \
    X(PFNGLBINDVERTEXARRAYPROC, glBindVertexArray) \
    X(PFNGLGENFRAMEBUFFERSPROC, glGenFramebuffers) \
    X(PFNGLDELETEFRAMEBUFFERSPROC, glDeleteFramebuffers) \
    X(PFNGLBINDFRAMEBUFFERPROC, glBindFramebuffer) \
    X(PFNGLFRAMEBUFFERTEXTURE2DPROC, glFramebufferTexture2D) \
    X(PFNGLBLITFRAMEBUFFERPROC, glBlitFramebuffer) \
    X(PFNGLACTIVETEXTUREPROC, glActiveTexture)

namespace glfn {
#define DECL(type, name) static type name = nullptr;
GL_FUNCS(DECL)
#undef DECL
static PFNEGLCREATEIMAGEKHRPROC eglCreateImageKHR = nullptr;
static PFNEGLDESTROYIMAGEKHRPROC eglDestroyImageKHR = nullptr;
static PFNEGLIMAGETARGETTEX2D glEGLImageTargetTexture2DOES = nullptr;

static bool load() {
#define LOAD(type, name) \
    name = reinterpret_cast<type>(SDL_GL_GetProcAddress(#name)); \
    if (!name) return false;
    GL_FUNCS(LOAD)
#undef LOAD
    eglCreateImageKHR = reinterpret_cast<PFNEGLCREATEIMAGEKHRPROC>(eglGetProcAddress("eglCreateImageKHR"));
    eglDestroyImageKHR = reinterpret_cast<PFNEGLDESTROYIMAGEKHRPROC>(eglGetProcAddress("eglDestroyImageKHR"));
    glEGLImageTargetTexture2DOES = reinterpret_cast<PFNEGLIMAGETARGETTEX2D>(SDL_GL_GetProcAddress("glEGLImageTargetTexture2DOES"));
    if (!glEGLImageTargetTexture2DOES) {
        glEGLImageTargetTexture2DOES = reinterpret_cast<PFNEGLIMAGETARGETTEX2D>(eglGetProcAddress("glEGLImageTargetTexture2DOES"));
    }
    return true;
}
} // namespace glfn

// C ABI callbacks provided by Rust
extern "C" {
struct CefHostCallbacks {
    void *ctx;
    int (*on_gl_init)(void *ctx, void *(*get_proc)(void *, const char *), void *wl_display);
    void (*on_gl_draw)(void *ctx, int fbo, int width, int height);
    void (*on_gl_free)(void *ctx);
    void (*on_ipc_message)(void *ctx, const char *json, size_t len);
    void (*on_mpv_events)(void *ctx);
    void (*on_fullscreen_changed)(void *ctx, int fullscreen);
    void (*on_external_url)(void *ctx, const char *url);
    int (*on_services_check)(void *ctx);
};
}

// Helpers for CEF C API strings & static ref-counted singletons
static cef_string_t to_cef_str(const char *s, size_t len) {
    cef_string_t out = {};
    if (s && len > 0) cef_string_from_utf8(s, len, &out);
    return out;
}
static cef_string_t to_cef_str(const char *s) {
    return to_cef_str(s, s ? std::strlen(s) : 0);
}
static std::string from_cef_str(const cef_string_t *s) {
    if (!s || !s->str || s->length == 0) return {};
    cef_string_utf8_t u = {};
    cef_string_to_utf8(s->str, s->length, &u);
    std::string out(u.str ? u.str : "", u.length);
    cef_string_utf8_clear(&u);
    return out;
}
static void CEF_CALLBACK noop_add_ref(cef_base_ref_counted_t *) {}
static int CEF_CALLBACK noop_release(cef_base_ref_counted_t *) { return 0; }
static int CEF_CALLBACK noop_has_one_ref(cef_base_ref_counted_t *) { return 1; }
static int CEF_CALLBACK noop_has_at_least_one_ref(cef_base_ref_counted_t *) { return 1; }

template <typename T>
static void init_static_cef(T *obj) {
    std::memset(obj, 0, sizeof(T));
    obj->base.size = sizeof(T);
    obj->base.add_ref = noop_add_ref;
    obj->base.release = noop_release;
    obj->base.has_one_ref = noop_has_one_ref;
    obj->base.has_at_least_one_ref = noop_has_at_least_one_ref;
}

// Heap-allocated ref-counted V8 handler
struct V8PostHandler {
    cef_v8_handler_t handler;
    std::atomic<int> refs{1};
};
static void CEF_CALLBACK v8_add_ref(cef_base_ref_counted_t *self) {
    reinterpret_cast<V8PostHandler *>(self)->refs.fetch_add(1, std::memory_order_relaxed);
}
static int CEF_CALLBACK v8_release(cef_base_ref_counted_t *self) {
    auto *h = reinterpret_cast<V8PostHandler *>(self);
    if (h->refs.fetch_sub(1, std::memory_order_acq_rel) == 1) {
        delete h;
        return 1;
    }
    return 0;
}
static int CEF_CALLBACK v8_has_one_ref(cef_base_ref_counted_t *self) {
    return reinterpret_cast<V8PostHandler *>(self)->refs.load(std::memory_order_acquire) == 1;
}
static int CEF_CALLBACK v8_has_at_least_one_ref(cef_base_ref_counted_t *self) {
    return reinterpret_cast<V8PostHandler *>(self)->refs.load(std::memory_order_acquire) >= 1;
}

static int CEF_CALLBACK v8_post_execute(
    cef_v8_handler_t *, const cef_string_t *, cef_v8_value_t *,
    size_t argc, cef_v8_value_t *const *argv, cef_v8_value_t **, cef_string_t *) {
    if (argc < 1 || !argv[0] || !argv[0]->is_string(argv[0])) return 1;
    cef_v8_context_t *ctx = cef_v8_context_get_current_context();
    if (!ctx) return 1;
    cef_frame_t *frame = ctx->get_frame(ctx);
    if (frame) {
        cef_string_userfree_t payload = argv[0]->get_string_value(argv[0]);
        if (payload) {
            cef_string_t name = to_cef_str("stremio-ipc");
            cef_process_message_t *msg = cef_process_message_create(&name);
            cef_string_clear(&name);
            if (msg) {
                cef_list_value_t *args = msg->get_argument_list(msg);
                if (args) {
                    args->set_string(args, 0, payload);
                    args->base.release(&args->base);
                }
                frame->send_process_message(frame, PID_BROWSER, msg);
            }
            cef_string_userfree_free(payload);
        }
        frame->base.release(&frame->base);
    }
    ctx->base.release(&ctx->base);
    return 1;
}

// Renderer process: inject window.chrome.webview + window.stremioLinux
static const char *kTransportScript = R"JS(
(() => {
    if (window.top !== window) return;
    if (window.stremioLinux) return;
    const events = new EventTarget();
    const post = data => window.__stremioCefPost(String(data));
    const webview = Object.freeze({
        addEventListener: (type, listener) => events.addEventListener(type, listener),
        removeEventListener: (type, listener) => events.removeEventListener(type, listener),
        postMessage: post,
    });
    try {
        window.chrome = window.chrome || {};
        window.chrome.webview = webview;
    } catch {
        Object.defineProperty(window, 'chrome', { value: { webview }, configurable: true });
    }
    window.stremioLinux = Object.freeze({
        receive(batch) {
            for (const item of batch) {
                events.dispatchEvent(new MessageEvent('message', { data: JSON.stringify(item) }));
            }
        },
        send(method, arg) { post(JSON.stringify({ type: 6, id: 0, args: [method, arg] })); },
    });
})();
)JS";

static void CEF_CALLBACK on_context_created(
    cef_render_process_handler_t *, cef_browser_t *, cef_frame_t *frame, cef_v8_context_t *context) {
    if (!frame || !context || !frame->is_main(frame)) return;
    cef_string_userfree_t url_s = frame->get_url(frame);
    std::string url = from_cef_str(url_s);
    if (url_s) cef_string_userfree_free(url_s);
    if (url.rfind("http://localhost:8080/", 0) != 0 && url != "http://localhost:8080") return;

    cef_v8_value_t *global = context->get_global(context);
    if (!global) return;

    auto *vh = new V8PostHandler();
    std::memset(&vh->handler, 0, sizeof(cef_v8_handler_t));
    vh->handler.base.size = sizeof(cef_v8_handler_t);
    vh->handler.base.add_ref = v8_add_ref;
    vh->handler.base.release = v8_release;
    vh->handler.base.has_one_ref = v8_has_one_ref;
    vh->handler.base.has_at_least_one_ref = v8_has_at_least_one_ref;
    vh->handler.execute = v8_post_execute;

    cef_string_t fn_name = to_cef_str("__stremioCefPost");
    // CEF C API takes ownership of 1 ref on handler and on fn passed to set_value_bykey.
    cef_v8_value_t *fn = cef_v8_value_create_function(&fn_name, &vh->handler);
    if (fn) {
        global->set_value_bykey(global, &fn_name, fn, V8_PROPERTY_ATTRIBUTE_NONE);
    }
    cef_string_clear(&fn_name);
    global->base.release(&global->base);

    cef_string_t code = to_cef_str(kTransportScript);
    cef_string_t script_url = to_cef_str("stremio://transport.js");
    cef_v8_value_t *retval = nullptr;
    cef_v8_exception_t *exc = nullptr;
    context->eval(context, &code, &script_url, 1, &retval, &exc);
    if (exc) {
        if (std::getenv("SE_WEB_DEBUG")) {
            cef_string_userfree_t msg = exc->get_message(exc);
            fprintf(stderr, "[CEF-R] transport.js eval error: %s\n", from_cef_str(msg).c_str());
            if (msg) cef_string_userfree_free(msg);
        }
        exc->base.release(&exc->base);
    }
    if (retval) retval->base.release(&retval->base);
    cef_string_clear(&code);
    cef_string_clear(&script_url);
}

// Global browser host state
struct HostState {
    CefHostCallbacks cb = {};
    SDL_Window *window = nullptr;
    SDL_GLContext gl_ctx = nullptr;
    cef_browser_t *browser = nullptr;
    int win_w = 1280;
    int win_h = 800;
    int fb_w = 1280;
    int fb_h = 800;
    float scale = 1.0f;
    int display_hz = 180;
    bool fullscreen = false;
    bool closing = false;
    bool running = true;

    // GL compositor state
    GLuint program = 0;
    GLuint comp_program = 0;
    GLuint vao = 0;
    GLint u_tex = -1;
    GLint u_rect = -1;
    GLint u_comp_video = -1;
    GLint u_comp_ui = -1;
    GLint u_comp_has_ui = -1;
    GLint u_comp_rect = -1;
    GLuint video_fbo = 0;
    GLuint video_tex = 0;
    int video_tex_w = 0;
    int video_tex_h = 0;
    GLuint view_tex = 0;
    int view_tex_w = 0;
    int view_tex_h = 0;
    GLuint popup_tex = 0;
    int popup_tex_w = 0;
    int popup_tex_h = 0;
    GLuint dmabuf_tex = 0;
    GLuint dmabuf_src_fbo = 0;
    GLuint dmabuf_dst_fbo = 0;
    bool has_dmabuf = false;
    bool popup_visible = false;
    cef_rect_t popup_rect = {};

    // Dirty / wakeup tracking
    std::atomic<bool> mpv_frame_dirty{false};
    std::atomic<bool> mpv_event_dirty{false};
    std::atomic<int64_t> next_cef_pump_ns{0};
    bool ui_dirty = false;
    bool ui_idle = false;
    bool need_redraw = true;
    Uint32 wake_event_type = 0;

    // Mouse & wheel coalescing state
    bool pending_mouse_move = false;
    int pending_mouse_x = 0;
    int pending_mouse_y = 0;
    int last_mouse_x = -99999;
    int last_mouse_y = -99999;
    uint32_t last_mouse_mods = 0xFFFFFFFFu;
    Uint64 last_mouse_sent_ns = 0;
    bool pending_wheel = false;
    float pending_wheel_dx = 0.0f;
    float pending_wheel_dy = 0.0f;
    Uint64 last_wheel_sent_ns = 0;

    // Connected SDL gamepads/joysticks for native hardware rumble
    std::vector<SDL_Gamepad *> gamepads;
    std::vector<SDL_Joystick *> joysticks;

    // Optional SE_PERF_LOG internal counters (zero overhead when perf_log == nullptr)
    FILE *perf_log = nullptr;
    uint32_t perf_swaps = 0;
    uint32_t perf_mpv_draws = 0;
    uint32_t perf_ui_paints = 0;
    uint32_t perf_mouse_raw = 0;
    uint32_t perf_mouse_sent = 0;
    uint64_t perf_render_us_sum = 0;
    uint64_t perf_render_us_max = 0;

    // Cursors
    SDL_Cursor *cur_arrow = nullptr;
    SDL_Cursor *cur_hand = nullptr;
    SDL_Cursor *cur_ibeam = nullptr;
    SDL_Cursor *cur_wait = nullptr;
    SDL_Cursor *cur_cross = nullptr;
    SDL_Cursor *cur_ns = nullptr;
    SDL_Cursor *cur_ew = nullptr;
    SDL_Cursor *cur_not_allowed = nullptr;
    SDL_Cursor *cur_move = nullptr;
};

static HostState g_host;
static cef_app_t g_app;
static cef_browser_process_handler_t g_bph;
static cef_render_process_handler_t g_rph;
static cef_client_t g_client;
static cef_render_handler_t g_render;
static cef_display_handler_t g_display;
static cef_life_span_handler_t g_lifespan;
static cef_request_handler_t g_request;
static cef_context_menu_handler_t g_ctxmenu;

static void push_wake_event() {
    if (g_host.wake_event_type != 0) {
        SDL_Event ev;
        SDL_zero(ev);
        ev.type = g_host.wake_event_type;
        SDL_PushEvent(&ev);
    }
}

static int query_window_refresh_rate(SDL_Window *win) {
    SDL_DisplayID disp = SDL_GetDisplayForWindow(win);
    if (disp != 0) {
        const SDL_DisplayMode *mode = SDL_GetCurrentDisplayMode(disp);
        if (mode && mode->refresh_rate >= 30.0f) {
            int hz = static_cast<int>(std::lround(mode->refresh_rate));
            return std::clamp(hz, 60, 240);
        }
    }
    return 180;
}

static void update_window_metrics() {
    if (!g_host.window) return;
    SDL_GetWindowSize(g_host.window, &g_host.win_w, &g_host.win_h);
    SDL_GetWindowSizeInPixels(g_host.window, &g_host.fb_w, &g_host.fb_h);
    if (g_host.win_w < 1) g_host.win_w = 1;
    if (g_host.win_h < 1) g_host.win_h = 1;
    if (g_host.fb_w < 1) g_host.fb_w = 1;
    if (g_host.fb_h < 1) g_host.fb_h = 1;
    g_host.scale = static_cast<float>(g_host.fb_w) / static_cast<float>(g_host.win_w);
    if (g_host.scale < 0.5f || g_host.scale > 4.0f) g_host.scale = 1.0f;
}

// OpenGL compositor setup
static bool init_gl_compositor() {
    if (!glfn::load()) {
        fprintf(stderr, "Stremio Enhanced: failed to load OpenGL 3.2 functions\n");
        return false;
    }
    const char *vs_src = R"GLSL(
#version 330 core
uniform vec4 u_rect; // x, y, w, h in NDC [0..1] top-left space
out vec2 v_uv;
void main() {
    vec2 corner = vec2((gl_VertexID & 1), (gl_VertexID >> 1));
    v_uv = corner;
    vec2 pos = u_rect.xy + corner * u_rect.zw;
    gl_Position = vec4(pos.x * 2.0 - 1.0, 1.0 - pos.y * 2.0, 0.0, 1.0);
}
)GLSL";
    const char *fs_src = R"GLSL(
#version 330 core
uniform sampler2D u_tex;
in vec2 v_uv;
out vec4 frag_color;
void main() {
    frag_color = texture(u_tex, v_uv);
}
)GLSL";
    const char *comp_fs_src = R"GLSL(
#version 330 core
uniform sampler2D u_video;
uniform sampler2D u_ui;
uniform int u_has_ui;
in vec2 v_uv;
out vec4 frag_color;
void main() {
    vec3 vid = texture(u_video, vec2(v_uv.x, 1.0 - v_uv.y)).rgb;
    if (u_has_ui != 0) {
        vec4 ui = texture(u_ui, v_uv);
        frag_color = vec4(ui.rgb + vid * (1.0 - ui.a), 1.0);
    } else {
        frag_color = vec4(vid, 1.0);
    }
}
)GLSL";
    GLuint vs = glfn::glCreateShader(GL_VERTEX_SHADER);
    glfn::glShaderSource(vs, 1, &vs_src, nullptr);
    glfn::glCompileShader(vs);
    GLuint fs = glfn::glCreateShader(GL_FRAGMENT_SHADER);
    glfn::glShaderSource(fs, 1, &fs_src, nullptr);
    glfn::glCompileShader(fs);
    g_host.program = glfn::glCreateProgram();
    glfn::glAttachShader(g_host.program, vs);
    glfn::glAttachShader(g_host.program, fs);
    glfn::glLinkProgram(g_host.program);

    GLuint cfs = glfn::glCreateShader(GL_FRAGMENT_SHADER);
    glfn::glShaderSource(cfs, 1, &comp_fs_src, nullptr);
    glfn::glCompileShader(cfs);
    g_host.comp_program = glfn::glCreateProgram();
    glfn::glAttachShader(g_host.comp_program, vs);
    glfn::glAttachShader(g_host.comp_program, cfs);
    glfn::glLinkProgram(g_host.comp_program);

    glfn::glDeleteShader(vs);
    glfn::glDeleteShader(fs);
    glfn::glDeleteShader(cfs);

    g_host.u_tex = glfn::glGetUniformLocation(g_host.program, "u_tex");
    g_host.u_rect = glfn::glGetUniformLocation(g_host.program, "u_rect");
    g_host.u_comp_video = glfn::glGetUniformLocation(g_host.comp_program, "u_video");
    g_host.u_comp_ui = glfn::glGetUniformLocation(g_host.comp_program, "u_ui");
    g_host.u_comp_has_ui = glfn::glGetUniformLocation(g_host.comp_program, "u_has_ui");
    g_host.u_comp_rect = glfn::glGetUniformLocation(g_host.comp_program, "u_rect");

    glfn::glGenVertexArrays(1, &g_host.vao);
    glfn::glGenFramebuffers(1, &g_host.video_fbo);
    glfn::glGenFramebuffers(1, &g_host.dmabuf_src_fbo);
    glfn::glGenFramebuffers(1, &g_host.dmabuf_dst_fbo);
    glGenTextures(1, &g_host.video_tex);
    glGenTextures(1, &g_host.view_tex);
    glGenTextures(1, &g_host.popup_tex);
    glGenTextures(1, &g_host.dmabuf_tex);
    for (GLuint t : {g_host.video_tex, g_host.view_tex, g_host.popup_tex, g_host.dmabuf_tex}) {
        glBindTexture(GL_TEXTURE_2D, t);
        glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_MIN_FILTER, GL_LINEAR);
        glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_MAG_FILTER, GL_LINEAR);
        glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_WRAP_S, GL_CLAMP_TO_EDGE);
        glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_WRAP_T, GL_CLAMP_TO_EDGE);
    }
    glBindTexture(GL_TEXTURE_2D, 0);
    g_host.has_dmabuf = (eglGetCurrentDisplay() != EGL_NO_DISPLAY) &&
        glfn::eglCreateImageKHR && glfn::eglDestroyImageKHR && glfn::glEGLImageTargetTexture2DOES;
    return true;
}

static bool ensure_video_fbo(int w, int h) {
    if (g_host.video_tex_w == w && g_host.video_tex_h == h) return false;
    glfn::glActiveTexture(GL_TEXTURE0);
    glBindTexture(GL_TEXTURE_2D, g_host.video_tex);
    glTexImage2D(GL_TEXTURE_2D, 0, GL_RGBA8, w, h, 0, GL_RGBA, GL_UNSIGNED_BYTE, nullptr);
    glBindTexture(GL_TEXTURE_2D, 0);
    glfn::glBindFramebuffer(GL_FRAMEBUFFER, g_host.video_fbo);
    glfn::glFramebufferTexture2D(GL_FRAMEBUFFER, GL_COLOR_ATTACHMENT0, GL_TEXTURE_2D, g_host.video_tex, 0);
    glDisable(GL_SCISSOR_TEST);
    glClearColor(0.0f, 0.0f, 0.0f, 1.0f);
    glClear(GL_COLOR_BUFFER_BIT);
    glfn::glBindFramebuffer(GL_FRAMEBUFFER, 0);
    g_host.video_tex_w = w;
    g_host.video_tex_h = h;
    return true;
}

static void draw_quad(GLuint tex, float x, float y, float w, float h) {
    glfn::glActiveTexture(GL_TEXTURE0);
    glBindTexture(GL_TEXTURE_2D, tex);
    glfn::glUseProgram(g_host.program);
    glfn::glUniform1i(g_host.u_tex, 0);
    glfn::glUniform4f(g_host.u_rect, x, y, w, h);
    glfn::glBindVertexArray(g_host.vao);
    glDrawArrays(GL_TRIANGLE_STRIP, 0, 4);
}

static void render_frame(bool redraw_video) {
    if (!g_host.window || !g_host.gl_ctx) return;
    SDL_GL_MakeCurrent(g_host.window, g_host.gl_ctx);

    bool fbo_resized = ensure_video_fbo(g_host.fb_w, g_host.fb_h);

    // Layer 1: ONLY invoke libmpv's video/subtitle shaders when a new video frame arrived
    // (e.g. 24 Hz for movies, 0 Hz when paused), never on 180 Hz UI-only hover/scrub frames.
    if ((redraw_video || fbo_resized) && g_host.cb.on_gl_draw) {
        glfn::glBindFramebuffer(GL_FRAMEBUFFER, g_host.video_fbo);
        glViewport(0, 0, g_host.fb_w, g_host.fb_h);
        glDisable(GL_SCISSOR_TEST);
        glDisable(GL_DEPTH_TEST);
        glDisable(GL_CULL_FACE);
        glDisable(GL_BLEND);
        g_host.cb.on_gl_draw(g_host.cb.ctx, static_cast<int>(g_host.video_fbo), g_host.fb_w, g_host.fb_h);
    }

    // Single-pass composite: blends cached video FBO + CEF UI in 1 draw call (no glClear, no blend RMW)
    glfn::glBindFramebuffer(GL_FRAMEBUFFER, 0);
    glViewport(0, 0, g_host.fb_w, g_host.fb_h);
    glDisable(GL_SCISSOR_TEST);
    glDisable(GL_DEPTH_TEST);
    glDisable(GL_CULL_FACE);
    glDisable(GL_BLEND);

    glfn::glUseProgram(g_host.comp_program);
    glfn::glActiveTexture(GL_TEXTURE0);
    glBindTexture(GL_TEXTURE_2D, g_host.video_tex);
    glfn::glUniform1i(g_host.u_comp_video, 0);
    bool has_ui = (g_host.view_tex_w > 0 && g_host.view_tex_h > 0);
    if (has_ui) {
        glfn::glActiveTexture(GL_TEXTURE1);
        glBindTexture(GL_TEXTURE_2D, g_host.view_tex);
        glfn::glUniform1i(g_host.u_comp_ui, 1);
    }
    glfn::glUniform1i(g_host.u_comp_has_ui, has_ui ? 1 : 0);
    glfn::glUniform4f(g_host.u_comp_rect, 0.0f, 0.0f, 1.0f, 1.0f);
    glfn::glBindVertexArray(g_host.vao);
    glDrawArrays(GL_TRIANGLE_STRIP, 0, 4);

    if (g_host.popup_visible && g_host.popup_tex_w > 0 && g_host.popup_tex_h > 0) {
        glEnable(GL_BLEND);
        glBlendFunc(GL_ONE, GL_ONE_MINUS_SRC_ALPHA);
        float px = static_cast<float>(g_host.popup_rect.x) / static_cast<float>(g_host.win_w);
        float py = static_cast<float>(g_host.popup_rect.y) / static_cast<float>(g_host.win_h);
        float pw = static_cast<float>(g_host.popup_rect.width) / static_cast<float>(g_host.win_w);
        float ph = static_cast<float>(g_host.popup_rect.height) / static_cast<float>(g_host.win_h);
        draw_quad(g_host.popup_tex, px, py, pw, ph);
        glDisable(GL_BLEND);
    }

    glfn::glBindVertexArray(0);
    glfn::glUseProgram(0);
    glfn::glActiveTexture(GL_TEXTURE1);
    glBindTexture(GL_TEXTURE_2D, 0);
    glfn::glActiveTexture(GL_TEXTURE0);
    glBindTexture(GL_TEXTURE_2D, 0);

    SDL_GL_SwapWindow(g_host.window);
}

// CEF RenderHandler callbacks
static void CEF_CALLBACK rh_get_view_rect(cef_render_handler_t *, cef_browser_t *, cef_rect_t *rect) {
    rect->x = 0;
    rect->y = 0;
    rect->width = g_host.win_w;
    rect->height = g_host.win_h;
}

static int CEF_CALLBACK rh_get_screen_info(cef_render_handler_t *, cef_browser_t *, cef_screen_info_t *info) {
    info->device_scale_factor = g_host.scale;
    info->depth = 24;
    info->depth_per_component = 8;
    info->is_monochrome = 0;
    info->rect = {0, 0, g_host.win_w, g_host.win_h};
    info->available_rect = {0, 0, g_host.win_w, g_host.win_h};
    return 1;
}

static void CEF_CALLBACK rh_on_popup_show(cef_render_handler_t *, cef_browser_t *, int show) {
    g_host.popup_visible = (show != 0);
    g_host.ui_dirty = true;
}

static void CEF_CALLBACK rh_on_popup_size(cef_render_handler_t *, cef_browser_t *, const cef_rect_t *rect) {
    if (rect) {
        g_host.popup_rect = *rect;
        g_host.ui_dirty = true;
    }
}

static void CEF_CALLBACK rh_on_paint(
    cef_render_handler_t *, cef_browser_t *, cef_paint_element_type_t type,
    size_t dirty_count, const cef_rect_t *dirty_rects, const void *buffer, int width, int height) {
    if (!buffer || width <= 0 || height <= 0 || !g_host.gl_ctx) return;
    SDL_GL_MakeCurrent(g_host.window, g_host.gl_ctx);

    GLuint tex = (type == PET_POPUP) ? g_host.popup_tex : g_host.view_tex;
    int &tex_w = (type == PET_POPUP) ? g_host.popup_tex_w : g_host.view_tex_w;
    int &tex_h = (type == PET_POPUP) ? g_host.popup_tex_h : g_host.view_tex_h;

    glfn::glActiveTexture(GL_TEXTURE0);
    glBindTexture(GL_TEXTURE_2D, tex);
    glPixelStorei(GL_UNPACK_ALIGNMENT, 4);

    if (tex_w != width || tex_h != height || dirty_count == 0) {
        glPixelStorei(GL_UNPACK_ROW_LENGTH, 0);
        glPixelStorei(GL_UNPACK_SKIP_PIXELS, 0);
        glPixelStorei(GL_UNPACK_SKIP_ROWS, 0);
        glTexImage2D(GL_TEXTURE_2D, 0, GL_RGBA8, width, height, 0, GL_BGRA, GL_UNSIGNED_BYTE, buffer);
        tex_w = width;
        tex_h = height;
    } else {
        glPixelStorei(GL_UNPACK_ROW_LENGTH, width);
        for (size_t i = 0; i < dirty_count; ++i) {
            const auto &r = dirty_rects[i];
            int rx = std::clamp(r.x, 0, width);
            int ry = std::clamp(r.y, 0, height);
            int rw = std::clamp(r.width, 0, width - rx);
            int rh = std::clamp(r.height, 0, height - ry);
            if (rw <= 0 || rh <= 0) continue;
            glPixelStorei(GL_UNPACK_SKIP_PIXELS, rx);
            glPixelStorei(GL_UNPACK_SKIP_ROWS, ry);
            glTexSubImage2D(GL_TEXTURE_2D, 0, rx, ry, rw, rh, GL_BGRA, GL_UNSIGNED_BYTE, buffer);
        }
        glPixelStorei(GL_UNPACK_ROW_LENGTH, 0);
        glPixelStorei(GL_UNPACK_SKIP_PIXELS, 0);
        glPixelStorei(GL_UNPACK_SKIP_ROWS, 0);
    }
    glBindTexture(GL_TEXTURE_2D, 0);
    g_host.ui_dirty = true;
    if (g_host.perf_log) g_host.perf_ui_paints++;
}

static void CEF_CALLBACK rh_on_accelerated_paint(
    cef_render_handler_t *, cef_browser_t *, cef_paint_element_type_t type,
    size_t, const cef_rect_t *, const cef_accelerated_paint_info_t *info) {
    if (!info || info->plane_count <= 0 || !g_host.gl_ctx || !g_host.has_dmabuf) return;
    int w = info->extra.coded_size.width;
    int h = info->extra.coded_size.height;
    if (w <= 0 || h <= 0) return;

    SDL_GL_MakeCurrent(g_host.window, g_host.gl_ctx);
    EGLDisplay dpy = eglGetCurrentDisplay();
    if (dpy == EGL_NO_DISPLAY) return;

    uint32_t fourcc = (info->format == CEF_COLOR_TYPE_RGBA_8888)
        ? DRM_FORMAT_ABGR8888
        : DRM_FORMAT_ARGB8888;
    EGLint attrs[48];
    int ai = 0;
    auto push = [&](EGLint k, EGLint v) { attrs[ai++] = k; attrs[ai++] = v; };
    push(EGL_WIDTH, w);
    push(EGL_HEIGHT, h);
    push(EGL_LINUX_DRM_FOURCC_EXT, static_cast<EGLint>(fourcc));

    static constexpr EGLint kFd[4] = {
        EGL_DMA_BUF_PLANE0_FD_EXT, EGL_DMA_BUF_PLANE1_FD_EXT,
        EGL_DMA_BUF_PLANE2_FD_EXT, EGL_DMA_BUF_PLANE3_FD_EXT
    };
    static constexpr EGLint kOff[4] = {
        EGL_DMA_BUF_PLANE0_OFFSET_EXT, EGL_DMA_BUF_PLANE1_OFFSET_EXT,
        EGL_DMA_BUF_PLANE2_OFFSET_EXT, EGL_DMA_BUF_PLANE3_OFFSET_EXT
    };
    static constexpr EGLint kPitch[4] = {
        EGL_DMA_BUF_PLANE0_PITCH_EXT, EGL_DMA_BUF_PLANE1_PITCH_EXT,
        EGL_DMA_BUF_PLANE2_PITCH_EXT, EGL_DMA_BUF_PLANE3_PITCH_EXT
    };
    static constexpr EGLint kModLo[4] = {
        EGL_DMA_BUF_PLANE0_MODIFIER_LO_EXT, EGL_DMA_BUF_PLANE1_MODIFIER_LO_EXT,
        EGL_DMA_BUF_PLANE2_MODIFIER_LO_EXT, EGL_DMA_BUF_PLANE3_MODIFIER_LO_EXT
    };
    static constexpr EGLint kModHi[4] = {
        EGL_DMA_BUF_PLANE0_MODIFIER_HI_EXT, EGL_DMA_BUF_PLANE1_MODIFIER_HI_EXT,
        EGL_DMA_BUF_PLANE2_MODIFIER_HI_EXT, EGL_DMA_BUF_PLANE3_MODIFIER_HI_EXT
    };

    int n = std::min(info->plane_count, 4);
    for (int i = 0; i < n; ++i) {
        push(kFd[i], info->planes[i].fd);
        push(kOff[i], static_cast<EGLint>(info->planes[i].offset));
        push(kPitch[i], static_cast<EGLint>(info->planes[i].stride));
        if (info->modifier != DRM_FORMAT_MOD_INVALID) {
            push(kModLo[i], static_cast<EGLint>(info->modifier & 0xFFFFFFFFULL));
            push(kModHi[i], static_cast<EGLint>(info->modifier >> 32));
        }
    }
    attrs[ai++] = EGL_NONE;

    EGLImageKHR img = glfn::eglCreateImageKHR(
        dpy, EGL_NO_CONTEXT, EGL_LINUX_DMA_BUF_EXT, nullptr, attrs);
    if (img == EGL_NO_IMAGE_KHR) return;

    GLuint dst_tex = (type == PET_POPUP) ? g_host.popup_tex : g_host.view_tex;
    int &dst_w = (type == PET_POPUP) ? g_host.popup_tex_w : g_host.view_tex_w;
    int &dst_h = (type == PET_POPUP) ? g_host.popup_tex_h : g_host.view_tex_h;

    glfn::glActiveTexture(GL_TEXTURE0);
    glBindTexture(GL_TEXTURE_2D, g_host.dmabuf_tex);
    glfn::glEGLImageTargetTexture2DOES(GL_TEXTURE_2D, img);

    if (dst_w != w || dst_h != h) {
        glBindTexture(GL_TEXTURE_2D, dst_tex);
        glTexImage2D(GL_TEXTURE_2D, 0, GL_RGBA8, w, h, 0, GL_RGBA, GL_UNSIGNED_BYTE, nullptr);
        dst_w = w;
        dst_h = h;
    }

    // Pure VRAM-to-VRAM blit (~0.03ms) so we can release the DMA-BUF EGLImage immediately
    // before Chromium reuses its swapchain buffer — zero CPU copies, zero PCIe readback.
    glDisable(GL_SCISSOR_TEST);
    glfn::glBindFramebuffer(GL_READ_FRAMEBUFFER, g_host.dmabuf_src_fbo);
    glfn::glFramebufferTexture2D(GL_READ_FRAMEBUFFER, GL_COLOR_ATTACHMENT0, GL_TEXTURE_2D, g_host.dmabuf_tex, 0);
    glfn::glBindFramebuffer(GL_DRAW_FRAMEBUFFER, g_host.dmabuf_dst_fbo);
    glfn::glFramebufferTexture2D(GL_DRAW_FRAMEBUFFER, GL_COLOR_ATTACHMENT0, GL_TEXTURE_2D, dst_tex, 0);
    glfn::glBlitFramebuffer(0, 0, w, h, 0, 0, w, h, GL_COLOR_BUFFER_BIT, GL_NEAREST);
    glfn::glBindFramebuffer(GL_FRAMEBUFFER, 0);
    glBindTexture(GL_TEXTURE_2D, 0);
    glfn::eglDestroyImageKHR(dpy, img);

    g_host.ui_dirty = true;
    if (g_host.perf_log) g_host.perf_ui_paints++;
}

// CEF DisplayHandler callbacks
static int CEF_CALLBACK dh_on_cursor_change(
    cef_display_handler_t *, cef_browser_t *, cef_cursor_handle_t,
    cef_cursor_type_t type, const cef_cursor_info_t *) {
    if (type == CT_NONE) {
        SDL_HideCursor();
        return 1;
    }
    SDL_ShowCursor();
    SDL_Cursor *c = g_host.cur_arrow;
    switch (type) {
        case CT_HAND: c = g_host.cur_hand; break;
        case CT_IBEAM:
        case CT_VERTICALTEXT: c = g_host.cur_ibeam; break;
        case CT_WAIT:
        case CT_PROGRESS: c = g_host.cur_wait; break;
        case CT_CROSS: c = g_host.cur_cross; break;
        case CT_NORTHSOUTHRESIZE:
        case CT_ROWRESIZE: c = g_host.cur_ns; break;
        case CT_EASTWESTRESIZE:
        case CT_COLUMNRESIZE: c = g_host.cur_ew; break;
        case CT_NOTALLOWED:
        case CT_NODROP: c = g_host.cur_not_allowed; break;
        case CT_MOVE:
        case CT_GRAB:
        case CT_GRABBING: c = g_host.cur_move; break;
        default: break;
    }
    if (c) SDL_SetCursor(c);
    return 1;
}

static int CEF_CALLBACK dh_on_console_message(
    cef_display_handler_t *, cef_browser_t *, cef_log_severity_t,
    const cef_string_t *message, const cef_string_t *, int) {
    if (std::getenv("SE_WEB_DEBUG")) {
        std::string msg = from_cef_str(message);
        fprintf(stderr, "[Web] %s\n", msg.c_str());
    }
    return 1;
}

// CEF LifeSpanHandler callbacks
static void close_browser() {
    // Creation is asynchronous. If close came first, on_after_created
    // will finish the request as soon as the browser becomes available.
    if (!g_host.browser) return;
    cef_browser_host_t *host = g_host.browser->get_host(g_host.browser);
    if (host) {
        host->close_browser(host, 1);
        host->base.release(&host->base);
    }
}

static void CEF_CALLBACK ls_on_after_created(cef_life_span_handler_t *, cef_browser_t *browser) {
    if (!g_host.browser && browser) {
        browser->base.add_ref(&browser->base);
        g_host.browser = browser;
        if (g_host.closing) close_browser();
    }
}

static int CEF_CALLBACK ls_on_before_popup(
    cef_life_span_handler_t *, cef_browser_t *, cef_frame_t *, int,
    const cef_string_t *target_url, const cef_string_t *, cef_window_open_disposition_t,
    int user_gesture, const cef_popup_features_t *, cef_window_info_t *,
    cef_client_t **, cef_browser_settings_t *, cef_dictionary_value_t **, int *) {
    if (user_gesture && target_url && g_host.cb.on_external_url) {
        std::string url = from_cef_str(target_url);
        if (url.rfind("http://localhost:8080/", 0) != 0) {
            g_host.cb.on_external_url(g_host.cb.ctx, url.c_str());
        }
    }
    return 1; // cancel popup inside CEF
}

static void CEF_CALLBACK ls_on_before_close(cef_life_span_handler_t *, cef_browser_t *browser) {
    if (g_host.browser && browser &&
        g_host.browser->get_identifier(g_host.browser) == browser->get_identifier(browser)) {
        g_host.browser->base.release(&g_host.browser->base);
        g_host.browser = nullptr;
    }
    g_host.running = false;
    push_wake_event();
}

// CEF RequestHandler callbacks
static int CEF_CALLBACK req_on_before_browse(
    cef_request_handler_t *, cef_browser_t *, cef_frame_t *frame,
    cef_request_t *request, int user_gesture, int) {
    if (!frame || !request || !frame->is_main(frame)) return 0;
    cef_string_userfree_t url_s = request->get_url(request);
    std::string url = from_cef_str(url_s);
    if (url_s) cef_string_userfree_free(url_s);
    if (url.rfind("http://localhost:8080/", 0) == 0 || url == "http://localhost:8080") {
        return 0;
    }
    if (user_gesture && g_host.cb.on_external_url) {
        g_host.cb.on_external_url(g_host.cb.ctx, url.c_str());
    }
    return 1; // block top-level navigation away from localhost:8080
}

// Suppress default Chromium context menu (except editable fields keep standard feel if needed)
static void CEF_CALLBACK cm_on_before_context_menu(
    cef_context_menu_handler_t *, cef_browser_t *, cef_frame_t *,
    cef_context_menu_params_t *, cef_menu_model_t *model) {
    if (model) model->clear(model);
}

// Client IPC receiver (from renderer V8 __stremioCefPost)
static int CEF_CALLBACK client_on_process_message(
    cef_client_t *, cef_browser_t *, cef_frame_t *frame,
    cef_process_id_t, cef_process_message_t *message) {
    if (!message || !frame || !frame->is_main(frame)) return 0;
    cef_string_userfree_t name_s = message->get_name(message);
    std::string name = from_cef_str(name_s);
    if (name_s) cef_string_userfree_free(name_s);
    if (name != "stremio-ipc") return 0;

    cef_string_userfree_t url_s = frame->get_url(frame);
    std::string url = from_cef_str(url_s);
    if (url_s) cef_string_userfree_free(url_s);
    if (url.rfind("http://localhost:8080/", 0) != 0 && url != "http://localhost:8080") return 1;

    if (g_host.cb.on_ipc_message) {
        static bool logged_ipc = false;
        if (!logged_ipc && (std::getenv("SE_GPU_DEBUG") || std::getenv("SE_WEB_DEBUG"))) {
            logged_ipc = true;
            fprintf(stderr, "Stremio Enhanced CEF IPC: connected\n");
        }
    }
    cef_list_value_t *args = message->get_argument_list(message);
    if (args) {
        cef_string_userfree_t payload_s = args->get_string(args, 0);
        std::string payload = from_cef_str(payload_s);
        if (payload_s) cef_string_userfree_free(payload_s);
        args->base.release(&args->base);
        if (payload.size() <= 256 * 1024 && g_host.cb.on_ipc_message) {
            g_host.cb.on_ipc_message(g_host.cb.ctx, payload.data(), payload.size());
        }
    }
    return 1;
}

static cef_render_handler_t* CEF_CALLBACK client_get_render(cef_client_t *) { return &g_render; }
static cef_display_handler_t* CEF_CALLBACK client_get_display(cef_client_t *) { return &g_display; }
static cef_life_span_handler_t* CEF_CALLBACK client_get_lifespan(cef_client_t *) { return &g_lifespan; }
static cef_request_handler_t* CEF_CALLBACK client_get_request(cef_client_t *) { return &g_request; }
static cef_context_menu_handler_t* CEF_CALLBACK client_get_ctxmenu(cef_client_t *) { return &g_ctxmenu; }

// BrowserProcessHandler: wake SDL loop when CEF schedules work
static void CEF_CALLBACK bph_on_schedule_pump_work(cef_browser_process_handler_t *, int64_t delay_ms) {
    int64_t now = SDL_GetTicksNS();
    int64_t target = now + std::max<int64_t>(0, delay_ms) * 1000000LL;
    int64_t prev = g_host.next_cef_pump_ns.load(std::memory_order_acquire);
    while (prev == 0 || target < prev) {
        if (g_host.next_cef_pump_ns.compare_exchange_weak(
                prev, target, std::memory_order_acq_rel, std::memory_order_acquire)) {
            push_wake_event();
            break;
        }
    }
}

static void CEF_CALLBACK app_on_before_cmd(cef_app_t *, const cef_string_t *, cef_command_line_t *cmd) {
    auto add_sw = [&](const char *s) {
        cef_string_t cs = to_cef_str(s);
        cmd->append_switch(cmd, &cs);
        cef_string_clear(&cs);
    };
    auto add_kv = [&](const char *k, const char *v) {
        cef_string_t ck = to_cef_str(k);
        cef_string_t cv = to_cef_str(v);
        cmd->append_switch_with_value(cmd, &ck, &cv);
        cef_string_clear(&ck);
        cef_string_clear(&cv);
    };
    add_sw("disable-gpu-vsync");
    add_sw("enable-smooth-scrolling");
    add_sw("disable-background-networking");
    add_sw("disable-component-update");
    add_sw("disable-default-apps");
    add_sw("disable-sync");
    add_sw("disable-translate");
    add_sw("disable-extensions");
    add_sw("disable-spell-checking");
    add_sw("disable-domain-reliability");
    add_sw("disable-breakpad");
    add_sw("no-first-run");
    add_sw("metrics-recording-only");
    add_kv("disk-cache-size", "67108864");
    add_kv("renderer-process-limit", "2");
    add_kv("disable-features", "MediaRouter,Translate,OptimizationHints,AutofillServerCommunication,CertificateTransparencyComponentUpdater,InterestFeedContentSuggestions");
    add_kv("autoplay-policy", "no-user-gesture-required");
    if (std::getenv("SE_CEF_SW")) {
        add_sw("disable-gpu-compositing");
    } else {
        // Match Chromium's GBM DMA-BUF allocator to the exact active GPU render node
        // so zero-copy on_accelerated_paint works on hybrid NVIDIA + Intel systems.
        add_kv("use-gl", "angle");
        add_kv("use-angle", "gl");
        if (const char *rn = std::getenv("SE_RENDER_NODE")) {
            if (rn[0] != '\0') add_kv("render-node-override", rn);
        }
    }
}

static cef_browser_process_handler_t* CEF_CALLBACK app_get_bph(cef_app_t *) { return &g_bph; }
static cef_render_process_handler_t* CEF_CALLBACK app_get_rph(cef_app_t *) { return &g_rph; }

static void init_cef_app_handlers() {
    init_static_cef(&g_rph);
    g_rph.on_context_created = on_context_created;

    init_static_cef(&g_bph);
    g_bph.on_schedule_message_pump_work = bph_on_schedule_pump_work;

    init_static_cef(&g_app);
    g_app.on_before_command_line_processing = app_on_before_cmd;
    g_app.get_browser_process_handler = app_get_bph;
    g_app.get_render_process_handler = app_get_rph;
}

// Input translation: SDL3 -> CEF
static uint32_t current_cef_modifiers() {
    uint32_t mods = EVENTFLAG_NONE;
    SDL_Keymod km = SDL_GetModState();
    if (km & SDL_KMOD_SHIFT) mods |= EVENTFLAG_SHIFT_DOWN;
    if (km & SDL_KMOD_CTRL) mods |= EVENTFLAG_CONTROL_DOWN;
    if (km & SDL_KMOD_ALT) mods |= EVENTFLAG_ALT_DOWN;
    if (km & SDL_KMOD_GUI) mods |= EVENTFLAG_COMMAND_DOWN;
    if (km & SDL_KMOD_CAPS) mods |= EVENTFLAG_CAPS_LOCK_ON;
    if (km & SDL_KMOD_NUM) mods |= EVENTFLAG_NUM_LOCK_ON;
    SDL_MouseButtonFlags mb = SDL_GetMouseState(nullptr, nullptr);
    if (mb & SDL_BUTTON_LMASK) mods |= EVENTFLAG_LEFT_MOUSE_BUTTON;
    if (mb & SDL_BUTTON_MMASK) mods |= EVENTFLAG_MIDDLE_MOUSE_BUTTON;
    if (mb & SDL_BUTTON_RMASK) mods |= EVENTFLAG_RIGHT_MOUSE_BUTTON;
    return mods;
}

// Chromium on Linux computes KeyboardEvent.code from X11 keycode (= Linux evdev keycode + 8),
// NOT from SDL3 USB HID scancodes.
static int sdl_scancode_to_x11_keycode(SDL_Scancode sc) {
    int evdev = 0;
    switch (sc) {
        case SDL_SCANCODE_ESCAPE: evdev = KEY_ESC; break;
        case SDL_SCANCODE_1: evdev = KEY_1; break;
        case SDL_SCANCODE_2: evdev = KEY_2; break;
        case SDL_SCANCODE_3: evdev = KEY_3; break;
        case SDL_SCANCODE_4: evdev = KEY_4; break;
        case SDL_SCANCODE_5: evdev = KEY_5; break;
        case SDL_SCANCODE_6: evdev = KEY_6; break;
        case SDL_SCANCODE_7: evdev = KEY_7; break;
        case SDL_SCANCODE_8: evdev = KEY_8; break;
        case SDL_SCANCODE_9: evdev = KEY_9; break;
        case SDL_SCANCODE_0: evdev = KEY_0; break;
        case SDL_SCANCODE_MINUS: evdev = KEY_MINUS; break;
        case SDL_SCANCODE_EQUALS: evdev = KEY_EQUAL; break;
        case SDL_SCANCODE_BACKSPACE: evdev = KEY_BACKSPACE; break;
        case SDL_SCANCODE_TAB: evdev = KEY_TAB; break;
        case SDL_SCANCODE_Q: evdev = KEY_Q; break;
        case SDL_SCANCODE_W: evdev = KEY_W; break;
        case SDL_SCANCODE_E: evdev = KEY_E; break;
        case SDL_SCANCODE_R: evdev = KEY_R; break;
        case SDL_SCANCODE_T: evdev = KEY_T; break;
        case SDL_SCANCODE_Y: evdev = KEY_Y; break;
        case SDL_SCANCODE_U: evdev = KEY_U; break;
        case SDL_SCANCODE_I: evdev = KEY_I; break;
        case SDL_SCANCODE_O: evdev = KEY_O; break;
        case SDL_SCANCODE_P: evdev = KEY_P; break;
        case SDL_SCANCODE_LEFTBRACKET: evdev = KEY_LEFTBRACE; break;
        case SDL_SCANCODE_RIGHTBRACKET: evdev = KEY_RIGHTBRACE; break;
        case SDL_SCANCODE_RETURN: evdev = KEY_ENTER; break;
        case SDL_SCANCODE_LCTRL: evdev = KEY_LEFTCTRL; break;
        case SDL_SCANCODE_A: evdev = KEY_A; break;
        case SDL_SCANCODE_S: evdev = KEY_S; break;
        case SDL_SCANCODE_D: evdev = KEY_D; break;
        case SDL_SCANCODE_F: evdev = KEY_F; break;
        case SDL_SCANCODE_G: evdev = KEY_G; break;
        case SDL_SCANCODE_H: evdev = KEY_H; break;
        case SDL_SCANCODE_J: evdev = KEY_J; break;
        case SDL_SCANCODE_K: evdev = KEY_K; break;
        case SDL_SCANCODE_L: evdev = KEY_L; break;
        case SDL_SCANCODE_SEMICOLON: evdev = KEY_SEMICOLON; break;
        case SDL_SCANCODE_APOSTROPHE: evdev = KEY_APOSTROPHE; break;
        case SDL_SCANCODE_GRAVE: evdev = KEY_GRAVE; break;
        case SDL_SCANCODE_LSHIFT: evdev = KEY_LEFTSHIFT; break;
        case SDL_SCANCODE_BACKSLASH: evdev = KEY_BACKSLASH; break;
        case SDL_SCANCODE_Z: evdev = KEY_Z; break;
        case SDL_SCANCODE_X: evdev = KEY_X; break;
        case SDL_SCANCODE_C: evdev = KEY_C; break;
        case SDL_SCANCODE_V: evdev = KEY_V; break;
        case SDL_SCANCODE_B: evdev = KEY_B; break;
        case SDL_SCANCODE_N: evdev = KEY_N; break;
        case SDL_SCANCODE_M: evdev = KEY_M; break;
        case SDL_SCANCODE_COMMA: evdev = KEY_COMMA; break;
        case SDL_SCANCODE_PERIOD: evdev = KEY_DOT; break;
        case SDL_SCANCODE_SLASH: evdev = KEY_SLASH; break;
        case SDL_SCANCODE_RSHIFT: evdev = KEY_RIGHTSHIFT; break;
        case SDL_SCANCODE_KP_MULTIPLY: evdev = KEY_KPASTERISK; break;
        case SDL_SCANCODE_LALT: evdev = KEY_LEFTALT; break;
        case SDL_SCANCODE_SPACE: evdev = KEY_SPACE; break;
        case SDL_SCANCODE_CAPSLOCK: evdev = KEY_CAPSLOCK; break;
        case SDL_SCANCODE_F1: evdev = KEY_F1; break;
        case SDL_SCANCODE_F2: evdev = KEY_F2; break;
        case SDL_SCANCODE_F3: evdev = KEY_F3; break;
        case SDL_SCANCODE_F4: evdev = KEY_F4; break;
        case SDL_SCANCODE_F5: evdev = KEY_F5; break;
        case SDL_SCANCODE_F6: evdev = KEY_F6; break;
        case SDL_SCANCODE_F7: evdev = KEY_F7; break;
        case SDL_SCANCODE_F8: evdev = KEY_F8; break;
        case SDL_SCANCODE_F9: evdev = KEY_F9; break;
        case SDL_SCANCODE_F10: evdev = KEY_F10; break;
        case SDL_SCANCODE_F11: evdev = KEY_F11; break;
        case SDL_SCANCODE_F12: evdev = KEY_F12; break;
        case SDL_SCANCODE_NUMLOCKCLEAR: evdev = KEY_NUMLOCK; break;
        case SDL_SCANCODE_SCROLLLOCK: evdev = KEY_SCROLLLOCK; break;
        case SDL_SCANCODE_KP_7: evdev = KEY_KP7; break;
        case SDL_SCANCODE_KP_8: evdev = KEY_KP8; break;
        case SDL_SCANCODE_KP_9: evdev = KEY_KP9; break;
        case SDL_SCANCODE_KP_MINUS: evdev = KEY_KPMINUS; break;
        case SDL_SCANCODE_KP_4: evdev = KEY_KP4; break;
        case SDL_SCANCODE_KP_5: evdev = KEY_KP5; break;
        case SDL_SCANCODE_KP_6: evdev = KEY_KP6; break;
        case SDL_SCANCODE_KP_PLUS: evdev = KEY_KPPLUS; break;
        case SDL_SCANCODE_KP_1: evdev = KEY_KP1; break;
        case SDL_SCANCODE_KP_2: evdev = KEY_KP2; break;
        case SDL_SCANCODE_KP_3: evdev = KEY_KP3; break;
        case SDL_SCANCODE_KP_0: evdev = KEY_KP0; break;
        case SDL_SCANCODE_KP_PERIOD: evdev = KEY_KPDOT; break;
        case SDL_SCANCODE_KP_ENTER: evdev = KEY_KPENTER; break;
        case SDL_SCANCODE_RCTRL: evdev = KEY_RIGHTCTRL; break;
        case SDL_SCANCODE_KP_DIVIDE: evdev = KEY_KPSLASH; break;
        case SDL_SCANCODE_PRINTSCREEN: evdev = KEY_SYSRQ; break;
        case SDL_SCANCODE_RALT: evdev = KEY_RIGHTALT; break;
        case SDL_SCANCODE_HOME: evdev = KEY_HOME; break;
        case SDL_SCANCODE_UP: evdev = KEY_UP; break;
        case SDL_SCANCODE_PAGEUP: evdev = KEY_PAGEUP; break;
        case SDL_SCANCODE_LEFT: evdev = KEY_LEFT; break;
        case SDL_SCANCODE_RIGHT: evdev = KEY_RIGHT; break;
        case SDL_SCANCODE_END: evdev = KEY_END; break;
        case SDL_SCANCODE_DOWN: evdev = KEY_DOWN; break;
        case SDL_SCANCODE_PAGEDOWN: evdev = KEY_PAGEDOWN; break;
        case SDL_SCANCODE_INSERT: evdev = KEY_INSERT; break;
        case SDL_SCANCODE_DELETE: evdev = KEY_DELETE; break;
        case SDL_SCANCODE_PAUSE: evdev = KEY_PAUSE; break;
        case SDL_SCANCODE_LGUI: evdev = KEY_LEFTMETA; break;
        case SDL_SCANCODE_RGUI: evdev = KEY_RIGHTMETA; break;
        case SDL_SCANCODE_NONUSBACKSLASH: evdev = KEY_102ND; break;
        default: return 0;
    }
    return evdev + 8;
}

static char16_t sdl_key_to_char(SDL_Keycode key, uint32_t mods) {
    bool shift = (mods & EVENTFLAG_SHIFT_DOWN) != 0;
    bool caps = (mods & EVENTFLAG_CAPS_LOCK_ON) != 0;
    if (key >= SDLK_A && key <= SDLK_Z) {
        return static_cast<char16_t>(((shift ^ caps) ? 'A' : 'a') + (key - SDLK_A));
    }
    if (key >= 0x20 && key <= 0x7E) {
        if (!shift) return static_cast<char16_t>(key);
        switch (key) {
            case '1': return '!'; case '2': return '@'; case '3': return '#';
            case '4': return '$'; case '5': return '%'; case '6': return '^';
            case '7': return '&'; case '8': return '*'; case '9': return '(';
            case '0': return ')'; case '-': return '_'; case '=': return '+';
            case '[': return '{'; case ']': return '}'; case '\\': return '|';
            case ';': return ':'; case '\'': return '"'; case ',': return '<';
            case '.': return '>'; case '/': return '?'; case '`': return '~';
            default: return static_cast<char16_t>(key);
        }
    }
    if (key == SDLK_RETURN || key == SDLK_KP_ENTER) return '\r';
    if (key == SDLK_TAB) return '\t';
    if (key == SDLK_BACKSPACE) return '\b';
    return 0;
}

static int sdl_key_to_vk(SDL_Keycode key) {
    if (key >= SDLK_A && key <= SDLK_Z) return 'A' + (key - SDLK_A);
    if (key >= SDLK_0 && key <= SDLK_9) return '0' + (key - SDLK_0);
    if (key >= SDLK_F1 && key <= SDLK_F12) return 0x70 + (key - SDLK_F1);
    switch (key) {
        case SDLK_BACKSPACE: return 0x08;
        case SDLK_TAB: return 0x09;
        case SDLK_RETURN:
        case SDLK_KP_ENTER: return 0x0D;
        case SDLK_LSHIFT:
        case SDLK_RSHIFT: return 0x10;
        case SDLK_LCTRL:
        case SDLK_RCTRL: return 0x11;
        case SDLK_LALT:
        case SDLK_RALT: return 0x12;
        case SDLK_PAUSE: return 0x13;
        case SDLK_CAPSLOCK: return 0x14;
        case SDLK_ESCAPE: return 0x1B;
        case SDLK_SPACE: return 0x20;
        case SDLK_PAGEUP: return 0x21;
        case SDLK_PAGEDOWN: return 0x22;
        case SDLK_END: return 0x23;
        case SDLK_HOME: return 0x24;
        case SDLK_LEFT: return 0x25;
        case SDLK_UP: return 0x26;
        case SDLK_RIGHT: return 0x27;
        case SDLK_DOWN: return 0x28;
        case SDLK_INSERT: return 0x2D;
        case SDLK_DELETE: return 0x2E;
        case SDLK_SEMICOLON: return 0xBA;
        case SDLK_EQUALS: return 0xBB;
        case SDLK_COMMA: return 0xBC;
        case SDLK_MINUS: return 0xBD;
        case SDLK_PERIOD: return 0xBE;
        case SDLK_SLASH: return 0xBF;
        case SDLK_GRAVE: return 0xC0;
        case SDLK_LEFTBRACKET: return 0xDB;
        case SDLK_BACKSLASH: return 0xDC;
        case SDLK_RIGHTBRACKET: return 0xDD;
        case SDLK_APOSTROPHE: return 0xDE;
        case SDLK_KP_0: return 0x60;
        case SDLK_KP_1: return 0x61;
        case SDLK_KP_2: return 0x62;
        case SDLK_KP_3: return 0x63;
        case SDLK_KP_4: return 0x64;
        case SDLK_KP_5: return 0x65;
        case SDLK_KP_6: return 0x66;
        case SDLK_KP_7: return 0x67;
        case SDLK_KP_8: return 0x68;
        case SDLK_KP_9: return 0x69;
        case SDLK_KP_MULTIPLY: return 0x6A;
        case SDLK_KP_PLUS: return 0x6B;
        case SDLK_KP_MINUS: return 0x6D;
        case SDLK_KP_PERIOD: return 0x6E;
        case SDLK_KP_DIVIDE: return 0x6F;
        default: return 0;
    }
}

static void send_utf8_text_input(cef_browser_host_t *host, const char *utf8) {
    if (!host || !utf8) return;
    uint32_t mods = current_cef_modifiers();
    const unsigned char *p = reinterpret_cast<const unsigned char *>(utf8);
    while (*p) {
        uint32_t cp = 0;
        if (*p < 0x80) {
            cp = *p++;
        } else if ((*p & 0xE0) == 0xC0 && p[1]) {
            cp = ((*p & 0x1F) << 6) | (p[1] & 0x3F);
            p += 2;
        } else if ((*p & 0xF0) == 0xE0 && p[1] && p[2]) {
            cp = ((*p & 0x0F) << 12) | ((p[1] & 0x3F) << 6) | (p[2] & 0x3F);
            p += 3;
        } else if ((*p & 0xF8) == 0xF0 && p[1] && p[2] && p[3]) {
            cp = ((*p & 0x07) << 18) | ((p[1] & 0x3F) << 12) | ((p[2] & 0x3F) << 6) | (p[3] & 0x3F);
            p += 4;
        } else {
            ++p;
            continue;
        }
        auto emit = [&](char16_t ch) {
            cef_key_event_t ev = {};
            ev.size = sizeof(ev);
            ev.type = KEYEVENT_CHAR;
            ev.modifiers = mods;
            ev.windows_key_code = static_cast<int>(ch);
            ev.character = ch;
            ev.unmodified_character = ch;
            host->send_key_event(host, &ev);
        };
        if (cp <= 0xFFFF) {
            emit(static_cast<char16_t>(cp));
        } else {
            cp -= 0x10000;
            emit(static_cast<char16_t>(0xD800 + (cp >> 10)));
            emit(static_cast<char16_t>(0xDC00 + (cp & 0x3FF)));
        }
    }
}

static void flush_pending_mouse_move(bool force) {
    if (!g_host.pending_mouse_move) return;
    Uint64 now = SDL_GetTicksNS();
    Uint64 min_interval = 1000000000ULL / static_cast<Uint64>(std::max(60, g_host.display_hz));
    if (!force && (now - g_host.last_mouse_sent_ns) < min_interval) {
        return;
    }
    g_host.pending_mouse_move = false;
    if (!g_host.browser) return;
    uint32_t mods = current_cef_modifiers();
    if (g_host.pending_mouse_x == g_host.last_mouse_x &&
        g_host.pending_mouse_y == g_host.last_mouse_y &&
        mods == g_host.last_mouse_mods) {
        return;
    }
    g_host.last_mouse_x = g_host.pending_mouse_x;
    g_host.last_mouse_y = g_host.pending_mouse_y;
    g_host.last_mouse_mods = mods;
    g_host.last_mouse_sent_ns = now;
    cef_browser_host_t *host = g_host.browser->get_host(g_host.browser);
    if (host) {
        cef_mouse_event_t me = {};
        me.x = g_host.pending_mouse_x;
        me.y = g_host.pending_mouse_y;
        me.modifiers = mods;
        host->send_mouse_move_event(host, &me, 0);
        if (g_host.perf_log) g_host.perf_mouse_sent++;
        host->base.release(&host->base);
    }
}

static void flush_pending_wheel(bool force) {
    if (!g_host.pending_wheel) return;
    Uint64 now = SDL_GetTicksNS();
    Uint64 min_interval = 1000000000ULL / static_cast<Uint64>(std::max(60, g_host.display_hz));
    if (!force && (now - g_host.last_wheel_sent_ns) < min_interval) {
        return;
    }
    int dx = static_cast<int>(std::lround(g_host.pending_wheel_dx));
    int dy = static_cast<int>(std::lround(g_host.pending_wheel_dy));
    g_host.pending_wheel = false;
    g_host.pending_wheel_dx = 0.0f;
    g_host.pending_wheel_dy = 0.0f;
    if ((dx == 0 && dy == 0) || !g_host.browser) return;
    g_host.last_wheel_sent_ns = now;
    cef_browser_host_t *host = g_host.browser->get_host(g_host.browser);
    if (host) {
        float mx = 0, my = 0;
        SDL_GetMouseState(&mx, &my);
        cef_mouse_event_t me = {};
        me.x = static_cast<int>(std::lround(mx));
        me.y = static_cast<int>(std::lround(my));
        me.modifiers = current_cef_modifiers();
        host->send_mouse_wheel_event(host, &me, dx, dy);
        host->base.release(&host->base);
    }
}

extern "C" void cef_host_quit(void);
extern "C" void cef_host_set_ui_idle(int idle);

static void open_sdl_gamepad(SDL_JoystickID id) {
    if (SDL_IsGamepad(id)) {
        for (SDL_Gamepad *gp : g_host.gamepads) {
            if (SDL_GetGamepadID(gp) == id) return;
        }
        if (SDL_Gamepad *gp = SDL_OpenGamepad(id)) {
            g_host.gamepads.push_back(gp);
        }
        return;
    }
    for (SDL_Joystick *js : g_host.joysticks) {
        if (SDL_GetJoystickID(js) == id) return;
    }
    if (SDL_Joystick *js = SDL_OpenJoystick(id)) {
        g_host.joysticks.push_back(js);
    }
}

static void close_sdl_gamepad(SDL_JoystickID id) {
    for (auto it = g_host.gamepads.begin(); it != g_host.gamepads.end(); ) {
        if (SDL_GetGamepadID(*it) == id) {
            SDL_CloseGamepad(*it);
            it = g_host.gamepads.erase(it);
        } else {
            ++it;
        }
    }
    for (auto it = g_host.joysticks.begin(); it != g_host.joysticks.end(); ) {
        if (SDL_GetJoystickID(*it) == id) {
            SDL_CloseJoystick(*it);
            it = g_host.joysticks.erase(it);
        } else {
            ++it;
        }
    }
}

static void scan_sdl_gamepads() {
    int count = 0;
    if (SDL_JoystickID *ids = SDL_GetJoysticks(&count)) {
        for (int i = 0; i < count; ++i) open_sdl_gamepad(ids[i]);
        SDL_free(ids);
    }
}

static void close_all_sdl_gamepads() {
    for (SDL_Gamepad *gp : g_host.gamepads) SDL_CloseGamepad(gp);
    g_host.gamepads.clear();
    for (SDL_Joystick *js : g_host.joysticks) SDL_CloseJoystick(js);
    g_host.joysticks.clear();
}

static void handle_sdl_event(const SDL_Event &ev) {
    if (ev.type == SDL_EVENT_GAMEPAD_ADDED) {
        open_sdl_gamepad(ev.gdevice.which);
        return;
    }
    if (ev.type == SDL_EVENT_GAMEPAD_REMOVED) {
        close_sdl_gamepad(ev.gdevice.which);
        return;
    }
    if (ev.type == SDL_EVENT_JOYSTICK_ADDED) {
        open_sdl_gamepad(ev.jdevice.which);
        return;
    }
    if (ev.type == SDL_EVENT_JOYSTICK_REMOVED) {
        close_sdl_gamepad(ev.jdevice.which);
        return;
    }
    if (ev.type == SDL_EVENT_QUIT || ev.type == SDL_EVENT_WINDOW_CLOSE_REQUESTED) {
        cef_host_quit();
        return;
    }
    if (g_host.closing) return;
    if (g_host.ui_idle && (ev.type == SDL_EVENT_MOUSE_MOTION || ev.type == SDL_EVENT_MOUSE_BUTTON_DOWN ||
        ev.type == SDL_EVENT_MOUSE_WHEEL || ev.type == SDL_EVENT_KEY_DOWN)) {
        cef_host_set_ui_idle(0);
    }
    if (ev.type == SDL_EVENT_MOUSE_MOTION) {
        if (g_host.perf_log) g_host.perf_mouse_raw++;
        g_host.pending_mouse_x = static_cast<int>(std::lround(ev.motion.x));
        g_host.pending_mouse_y = static_cast<int>(std::lround(ev.motion.y));
        g_host.pending_mouse_move = true;
        return;
    }
    if (ev.type == SDL_EVENT_MOUSE_BUTTON_DOWN || ev.type == SDL_EVENT_MOUSE_BUTTON_UP ||
        ev.type == SDL_EVENT_MOUSE_WHEEL || ev.type == SDL_EVENT_WINDOW_MOUSE_LEAVE) {
        flush_pending_mouse_move(true);
    }
    cef_browser_host_t *host = g_host.browser ? g_host.browser->get_host(g_host.browser) : nullptr;
    auto release_host = [&]() { if (host) host->base.release(&host->base); };

    switch (ev.type) {
        case SDL_EVENT_WINDOW_RESIZED:
        case SDL_EVENT_WINDOW_PIXEL_SIZE_CHANGED:
        case SDL_EVENT_WINDOW_DISPLAY_SCALE_CHANGED:
            update_window_metrics();
            if (host) {
                host->notify_screen_info_changed(host);
                host->was_resized(host);
            }
            g_host.need_redraw = true;
            break;

        case SDL_EVENT_WINDOW_DISPLAY_CHANGED: {
            int hz = query_window_refresh_rate(g_host.window);
            if (hz != g_host.display_hz) {
                g_host.display_hz = hz;
                if (host && !g_host.ui_idle) host->set_windowless_frame_rate(host, hz);
            }
            break;
        }

        case SDL_EVENT_WINDOW_ENTER_FULLSCREEN:
        case SDL_EVENT_WINDOW_LEAVE_FULLSCREEN:
            g_host.fullscreen = (ev.type == SDL_EVENT_WINDOW_ENTER_FULLSCREEN);
            update_window_metrics();
            if (host) host->was_resized(host);
            if (g_host.cb.on_fullscreen_changed) {
                g_host.cb.on_fullscreen_changed(g_host.cb.ctx, g_host.fullscreen ? 1 : 0);
            }
            g_host.need_redraw = true;
            break;

        case SDL_EVENT_WINDOW_FOCUS_GAINED:
        case SDL_EVENT_WINDOW_FOCUS_LOST:
            if (ev.type == SDL_EVENT_WINDOW_FOCUS_LOST) {
                SDL_CaptureMouse(false);
            }
            if (host) host->set_focus(host, ev.type == SDL_EVENT_WINDOW_FOCUS_GAINED ? 1 : 0);
            break;

        case SDL_EVENT_WINDOW_EXPOSED:
            g_host.need_redraw = true;
            break;

        case SDL_EVENT_WINDOW_MOUSE_LEAVE:
            g_host.last_mouse_x = -99999;
            g_host.last_mouse_y = -99999;
            if (host) {
                cef_mouse_event_t me = {};
                me.x = -1;
                me.y = -1;
                me.modifiers = current_cef_modifiers();
                host->send_mouse_move_event(host, &me, 1);
            }
            break;

        case SDL_EVENT_MOUSE_MOTION:
            break;

        case SDL_EVENT_MOUSE_BUTTON_DOWN:
        case SDL_EVENT_MOUSE_BUTTON_UP:
            if (host) {
                cef_mouse_button_type_t btn = MBT_LEFT;
                if (ev.button.button == SDL_BUTTON_MIDDLE) btn = MBT_MIDDLE;
                else if (ev.button.button == SDL_BUTTON_RIGHT) btn = MBT_RIGHT;
                else if (ev.button.button != SDL_BUTTON_LEFT) break;

                cef_mouse_event_t me = {};
                me.x = static_cast<int>(std::lround(ev.button.x));
                me.y = static_cast<int>(std::lround(ev.button.y));
                me.modifiers = current_cef_modifiers();
                int up = (ev.type == SDL_EVENT_MOUSE_BUTTON_UP) ? 1 : 0;
                int clicks = std::max(1, static_cast<int>(ev.button.clicks));
                if (!up) {
                    host->set_focus(host, 1);
                    SDL_CaptureMouse(true);
                } else if (SDL_GetMouseState(nullptr, nullptr) == 0) {
                    SDL_CaptureMouse(false);
                }
                host->send_mouse_click_event(host, &me, btn, up, clicks);
            }
            break;

        case SDL_EVENT_MOUSE_WHEEL:
            g_host.pending_wheel_dx += ev.wheel.x * -120.0f;
            g_host.pending_wheel_dy += ev.wheel.y * 120.0f;
            g_host.pending_wheel = true;
            break;

        case SDL_EVENT_KEY_DOWN:
        case SDL_EVENT_KEY_UP:
            if (host) {
                bool down = (ev.type == SDL_EVENT_KEY_DOWN);
                int vk = sdl_key_to_vk(ev.key.key);
                uint32_t mods = current_cef_modifiers();
                if (ev.key.repeat) mods |= EVENTFLAG_IS_REPEAT;

                // Handle Ctrl+C / Ctrl+V / Ctrl+X / Ctrl+A directly via CEF frame for rock-solid Wayland clipboard
                if (down && (mods & EVENTFLAG_CONTROL_DOWN) && !(mods & EVENTFLAG_ALT_DOWN)) {
                    cef_frame_t *frame = g_host.browser->get_focused_frame(g_host.browser);
                    if (frame) {
                        bool handled = false;
                        if (ev.key.key == SDLK_C) { frame->copy(frame); handled = true; }
                        else if (ev.key.key == SDLK_V) { frame->paste(frame); handled = true; }
                        else if (ev.key.key == SDLK_X) { frame->cut(frame); handled = true; }
                        else if (ev.key.key == SDLK_A) { frame->select_all(frame); handled = true; }
                        frame->base.release(&frame->base);
                        if (handled) break;
                    }
                }

                cef_key_event_t ke = {};
                ke.size = sizeof(ke);
                ke.type = down ? KEYEVENT_RAWKEYDOWN : KEYEVENT_KEYUP;
                ke.modifiers = mods;
                ke.windows_key_code = vk;
                ke.native_key_code = sdl_scancode_to_x11_keycode(ev.key.scancode);
                ke.unmodified_character = (ev.key.key >= 0x20 && ev.key.key <= 0x7E)
                    ? static_cast<char16_t>(ev.key.key) : 0;
                ke.character = sdl_key_to_char(ev.key.key, mods);
                host->send_key_event(host, &ke);

                // Enter needs an explicit CHAR event for form submission
                if (down && (ev.key.key == SDLK_RETURN || ev.key.key == SDLK_KP_ENTER)) {
                    ke.type = KEYEVENT_CHAR;
                    ke.character = '\r';
                    ke.unmodified_character = '\r';
                    host->send_key_event(host, &ke);
                }
            }
            break;

        case SDL_EVENT_TEXT_INPUT:
            if (host && ev.text.text) {
                send_utf8_text_input(host, ev.text.text);
            }
            break;

        default:
            break;
    }
    release_host();
}

static void *mpv_get_proc_address(void *, const char *name) {
    void *p = reinterpret_cast<void *>(SDL_GL_GetProcAddress(name));
    if (!p) p = reinterpret_cast<void *>(eglGetProcAddress(name));
    return p;
}

extern "C" {

__attribute__((no_stack_protector))
void cef_host_early_init(int argc, char **argv) {
    cef_api_hash(CEF_API_VERSION_LAST, 0);
    init_cef_app_handlers();
    cef_main_args_t args = {argc, argv};
    int exit_code = cef_execute_process(&args, &g_app, nullptr);
    if (exit_code >= 0) {
        // Use _exit to avoid GCC stack-protector false trip after Chromium's --change-stack-guard-on-fork
        _exit(exit_code);
    }
}

void cef_host_wake_mpv_frame(void) {
    g_host.mpv_frame_dirty.store(true, std::memory_order_release);
    push_wake_event();
}

void cef_host_wake_mpv_events(void) {
    g_host.mpv_event_dirty.store(true, std::memory_order_release);
    push_wake_event();
}

void cef_host_send_js(const char *json_batch) {
    if (!g_host.browser || !json_batch) return;
    cef_frame_t *frame = g_host.browser->get_main_frame(g_host.browser);
    if (!frame) return;
    cef_string_userfree_t url_s = frame->get_url(frame);
    std::string url = from_cef_str(url_s);
    if (url_s) cef_string_userfree_free(url_s);
    if (url.rfind("http://localhost:8080/", 0) == 0 || url == "http://localhost:8080") {
        std::string script = "window.stremioLinux?.receive(";
        script += json_batch;
        script += ")";
        cef_string_t code = to_cef_str(script.data(), script.size());
        cef_string_t surl = to_cef_str("");
        frame->execute_java_script(frame, &code, &surl, 0);
        cef_string_clear(&code);
        cef_string_clear(&surl);
    }
    frame->base.release(&frame->base);
}

void cef_host_set_fullscreen(int full) {
    if (g_host.window) {
        SDL_SetWindowFullscreen(g_host.window, full != 0);
    }
}

void cef_host_set_ui_idle(int idle) {
    bool next = (idle != 0);
    if (g_host.ui_idle == next) return;
    g_host.ui_idle = next;
    if (g_host.browser) {
        cef_browser_host_t *host = g_host.browser->get_host(g_host.browser);
        if (host) {
            host->set_windowless_frame_rate(host, next ? 15 : g_host.display_hz);
            host->base.release(&host->base);
        }
    }
}

void cef_host_quit(void) {
    if (g_host.closing) return;
    g_host.closing = true;
    if (g_host.window) SDL_HideWindow(g_host.window);
    close_browser();
    push_wake_event();
}

int cef_host_gamepad_rumble(uint16_t low_freq, uint16_t high_freq, uint32_t duration_ms) {
    int ok = 0;
    for (SDL_Gamepad *gp : g_host.gamepads) {
        if (SDL_RumbleGamepad(gp, low_freq, high_freq, duration_ms)) ok = 1;
    }
    for (SDL_Joystick *js : g_host.joysticks) {
        if (SDL_RumbleJoystick(js, low_freq, high_freq, duration_ms)) ok = 1;
    }
    return ok;
}

int cef_host_gamepad_rumble_supported(void) {
    if (g_host.gamepads.empty() && g_host.joysticks.empty()) return 0;
    for (SDL_Gamepad *gp : g_host.gamepads) {
        SDL_PropertiesID props = SDL_GetGamepadProperties(gp);
        if (props && SDL_GetBooleanProperty(props, SDL_PROP_GAMEPAD_CAP_RUMBLE_BOOLEAN, false)) {
            return 2;
        }
    }
    for (SDL_Joystick *js : g_host.joysticks) {
        SDL_PropertiesID props = SDL_GetJoystickProperties(js);
        if (props && SDL_GetBooleanProperty(props, SDL_PROP_JOYSTICK_CAP_RUMBLE_BOOLEAN, false)) {
            return 2;
        }
    }
    return 1;
}

int cef_host_init(
    int argc, char **argv,
    const char *cef_resources_dir,
    const char *cef_locales_dir,
    const char *cache_dir) {
    cef_main_args_t args = {argc, argv};
    cef_settings_t settings = {};
    settings.size = sizeof(settings);
    settings.no_sandbox = 1;
    settings.windowless_rendering_enabled = 1;
    settings.external_message_pump = 1;
    settings.log_severity = std::getenv("SE_WEB_DEBUG") ? LOGSEVERITY_WARNING : LOGSEVERITY_ERROR;
    settings.resources_dir_path = to_cef_str(cef_resources_dir);
    settings.locales_dir_path = to_cef_str(cef_locales_dir);
    settings.root_cache_path = to_cef_str(cache_dir);
    settings.cache_path = to_cef_str(cache_dir);
    settings.persist_session_cookies = 1;
    settings.background_color = 0x00000000;

    if (!cef_initialize(&args, &settings, &g_app, nullptr)) {
        fprintf(stderr, "Stremio Enhanced: cef_initialize failed (%d)\n", cef_get_exit_code());
        return 1;
    }
    return 0;
}

void cef_host_shutdown(void) {
    // Rust has dropped the player and reaped both services by this point.
    // Keep SDL available for wakeups until CEF's own workers have stopped.
    g_host.cb = {};
    cef_shutdown();
    SDL_Quit();
}

int cef_host_run(
    const char *url,
    const CefHostCallbacks *callbacks) {

    g_host.cb = *callbacks;

    if (!SDL_Init(SDL_INIT_VIDEO)) {
        fprintf(stderr, "Stremio Enhanced: SDL_Init failed: %s\n", SDL_GetError());
        return 1;
    }
    if (SDL_InitSubSystem(SDL_INIT_GAMEPAD)) {
        scan_sdl_gamepads();
    }

    g_host.wake_event_type = SDL_RegisterEvents(1);

    SDL_GL_SetAttribute(SDL_GL_CONTEXT_MAJOR_VERSION, 3);
    SDL_GL_SetAttribute(SDL_GL_CONTEXT_MINOR_VERSION, 2);
    SDL_GL_SetAttribute(SDL_GL_CONTEXT_PROFILE_MASK, SDL_GL_CONTEXT_PROFILE_CORE);
    SDL_GL_SetAttribute(SDL_GL_DOUBLEBUFFER, 1);
    SDL_GL_SetAttribute(SDL_GL_ALPHA_SIZE, 0);

    g_host.window = SDL_CreateWindow(
        "Stremio Enhanced", 1280, 800,
        SDL_WINDOW_OPENGL | SDL_WINDOW_RESIZABLE | SDL_WINDOW_HIGH_PIXEL_DENSITY);
    if (!g_host.window) {
        fprintf(stderr, "Stremio Enhanced: SDL_CreateWindow failed: %s\n", SDL_GetError());
        return 1;
    }
    SDL_SetWindowMinimumSize(g_host.window, 640, 360);
    SDL_StartTextInput(g_host.window);

    g_host.gl_ctx = SDL_GL_CreateContext(g_host.window);
    if (!g_host.gl_ctx) {
        fprintf(stderr, "Stremio Enhanced: SDL_GL_CreateContext failed: %s\n", SDL_GetError());
        SDL_DestroyWindow(g_host.window);
        return 1;
    }
    SDL_GL_MakeCurrent(g_host.window, g_host.gl_ctx);
    // Wayland compositor is inherently tear-free; pacing comes from CEF's exact display-Hz
    // frame rate and libmpv's frame wakeup, giving locked 180 Hz without SwapInterval stalls.
    SDL_GL_SetSwapInterval(0);

    if (std::getenv("SE_GPU_DEBUG") || std::getenv("SE_WEB_DEBUG")) {
        fprintf(stderr, "Stremio Enhanced CEF GL: %s | %s\n",
                reinterpret_cast<const char *>(glGetString(GL_VENDOR)),
                reinterpret_cast<const char *>(glGetString(GL_RENDERER)));
    }

    update_window_metrics();
    g_host.display_hz = query_window_refresh_rate(g_host.window);
    if (std::getenv("SE_GPU_DEBUG") || std::getenv("SE_WEB_DEBUG")) {
        fprintf(stderr, "Stremio Enhanced Display: %dx%d (fb %dx%d, scale %.2f) @ %d Hz\n",
                g_host.win_w, g_host.win_h, g_host.fb_w, g_host.fb_h, g_host.scale, g_host.display_hz);
    }

    if (!init_gl_compositor()) {
        SDL_GL_DestroyContext(g_host.gl_ctx);
        SDL_DestroyWindow(g_host.window);
        return 1;
    }

    // Create system cursors
    g_host.cur_arrow = SDL_CreateSystemCursor(SDL_SYSTEM_CURSOR_DEFAULT);
    g_host.cur_hand = SDL_CreateSystemCursor(SDL_SYSTEM_CURSOR_POINTER);
    g_host.cur_ibeam = SDL_CreateSystemCursor(SDL_SYSTEM_CURSOR_TEXT);
    g_host.cur_wait = SDL_CreateSystemCursor(SDL_SYSTEM_CURSOR_WAIT);
    g_host.cur_cross = SDL_CreateSystemCursor(SDL_SYSTEM_CURSOR_CROSSHAIR);
    g_host.cur_ns = SDL_CreateSystemCursor(SDL_SYSTEM_CURSOR_NS_RESIZE);
    g_host.cur_ew = SDL_CreateSystemCursor(SDL_SYSTEM_CURSOR_EW_RESIZE);
    g_host.cur_not_allowed = SDL_CreateSystemCursor(SDL_SYSTEM_CURSOR_NOT_ALLOWED);
    g_host.cur_move = SDL_CreateSystemCursor(SDL_SYSTEM_CURSOR_MOVE);

    // Initialize libmpv GL render context with Wayland display for zero-copy hwdec
    SDL_PropertiesID props = SDL_GetWindowProperties(g_host.window);
    void *wl_display = SDL_GetPointerProperty(props, SDL_PROP_WINDOW_WAYLAND_DISPLAY_POINTER, nullptr);
    if (g_host.cb.on_gl_init && g_host.cb.on_gl_init(g_host.cb.ctx, mpv_get_proc_address, wl_display) != 0) {
        fprintf(stderr, "Stremio Enhanced: libmpv GL initialization failed\n");
        SDL_GL_DestroyContext(g_host.gl_ctx);
        SDL_DestroyWindow(g_host.window);
        return 1;
    }

    init_static_cef(&g_render);
    g_render.get_view_rect = rh_get_view_rect;
    g_render.get_screen_info = rh_get_screen_info;
    g_render.on_popup_show = rh_on_popup_show;
    g_render.on_popup_size = rh_on_popup_size;
    g_render.on_paint = rh_on_paint;
    g_render.on_accelerated_paint = rh_on_accelerated_paint;

    init_static_cef(&g_display);
    g_display.on_cursor_change = dh_on_cursor_change;
    g_display.on_console_message = dh_on_console_message;

    init_static_cef(&g_lifespan);
    g_lifespan.on_after_created = ls_on_after_created;
    g_lifespan.on_before_popup = ls_on_before_popup;
    g_lifespan.on_before_close = ls_on_before_close;

    init_static_cef(&g_request);
    g_request.on_before_browse = req_on_before_browse;

    init_static_cef(&g_ctxmenu);
    g_ctxmenu.on_before_context_menu = cm_on_before_context_menu;

    init_static_cef(&g_client);
    g_client.get_render_handler = client_get_render;
    g_client.get_display_handler = client_get_display;
    g_client.get_life_span_handler = client_get_lifespan;
    g_client.get_request_handler = client_get_request;
    g_client.get_context_menu_handler = client_get_ctxmenu;
    g_client.on_process_message_received = client_on_process_message;

    cef_window_info_t wi = {};
    wi.size = sizeof(wi);
    wi.windowless_rendering_enabled = 1;
    wi.shared_texture_enabled = (g_host.has_dmabuf && !std::getenv("SE_CEF_SW")) ? 1 : 0;
    wi.runtime_style = CEF_RUNTIME_STYLE_ALLOY;
    if (std::getenv("SE_GPU_DEBUG") || std::getenv("SE_WEB_DEBUG")) {
        fprintf(stderr, "Stremio Enhanced CEF OSR: %s (render_node=%s)\n",
                wi.shared_texture_enabled ? "zero-copy DMA-BUF" : "CPU on_paint",
                std::getenv("SE_RENDER_NODE") ? std::getenv("SE_RENDER_NODE") : "auto");
    }

    cef_browser_settings_t bs = {};
    bs.size = sizeof(bs);
    bs.windowless_frame_rate = g_host.display_hz;
    bs.background_color = 0x00000000;

    cef_string_t cef_url = to_cef_str(url);
    const bool created = cef_browser_host_create_browser(&wi, &g_client, &cef_url, &bs, nullptr, nullptr);
    cef_string_clear(&cef_url);
    if (!created) {
        fprintf(stderr, "Stremio Enhanced: CEF browser creation failed.\n");
        g_host.running = false;
    }

    if (const char *pl = std::getenv("SE_PERF_LOG")) {
        const char *path = (std::strcmp(pl, "1") == 0 || pl[0] == '\0') ? "/tmp/stremio-perf.log" : pl;
        g_host.perf_log = std::fopen(path, "w");
        if (g_host.perf_log) {
            fprintf(g_host.perf_log, "ts_epoch,swaps,mpv_draws,ui_paints,mouse_raw,mouse_sent,avg_render_ms,max_render_ms\n");
            fflush(g_host.perf_log);
        }
    }

    // Main loop: CEF external_message_pump wakes SDL instantly on IPC (0ms latency -> true 180 Hz,
    // 100ms low-wakeup sleep when genuinely idle).
    Uint64 last_service_check = SDL_GetTicksNS();
    Uint64 last_perf_flush = last_service_check;
    Uint64 last_present_ns = 0;
    bool pending_video_redraw = false;
    while (g_host.running) {
        if (g_host.closing) {
            // Only pump browser close callbacks. Don't try to swap a
            // Wayland surface that the compositor has already unmapped.
            cef_do_message_loop_work();
            if (g_host.running) SDL_Delay(1);
            continue;
        }
        Uint64 now = SDL_GetTicksNS();
        Uint64 min_present_ns = 1000000000ULL / static_cast<Uint64>(std::max(60, g_host.display_hz));
        // Allow 15% jitter margin so CEF frames arriving 0.1-0.8ms early at 180 Hz
        // present immediately instead of sleeping an extra 1ms in SDL_WaitEventTimeout.
        Uint64 present_floor_ns = (min_present_ns * 85ULL) / 100ULL;
        bool have_dirty = g_host.ui_dirty || g_host.need_redraw || pending_video_redraw ||
            g_host.mpv_frame_dirty.load(std::memory_order_relaxed);
        int64_t next_pump = g_host.next_cef_pump_ns.load(std::memory_order_acquire);
        int timeout_ms = 100;
        if (g_host.mpv_event_dirty.load(std::memory_order_relaxed)) {
            timeout_ms = 0;
        } else if (have_dirty) {
            if (now - last_present_ns >= present_floor_ns) {
                timeout_ms = 0;
            } else {
                Uint64 rem_ns = present_floor_ns - (now - last_present_ns);
                timeout_ms = static_cast<int>(std::clamp<Uint64>(rem_ns / 1000000ULL, 1, 16));
            }
        } else if (g_host.pending_mouse_move || g_host.pending_wheel) {
            Uint64 last_input = g_host.pending_wheel ? g_host.last_wheel_sent_ns : g_host.last_mouse_sent_ns;
            if (now - last_input >= min_present_ns) {
                timeout_ms = 0;
            } else {
                Uint64 rem_ns = min_present_ns - (now - last_input);
                timeout_ms = static_cast<int>(std::clamp<Uint64>(rem_ns / 1000000ULL, 1, 16));
            }
        } else if (next_pump > 0) {
            int64_t rem_ns = next_pump - static_cast<int64_t>(now);
            if (rem_ns <= 500000LL) {
                timeout_ms = 0;
            } else {
                timeout_ms = static_cast<int>(std::clamp<int64_t>(rem_ns / 1000000LL, 1, 100));
            }
        }

        SDL_Event ev;
        if (timeout_ms == 0) {
            while (SDL_PollEvent(&ev)) handle_sdl_event(ev);
        } else {
            if (SDL_WaitEventTimeout(&ev, timeout_ms)) {
                handle_sdl_event(ev);
                while (SDL_PollEvent(&ev)) handle_sdl_event(ev);
            }
        }
        if (g_host.closing) continue;
        flush_pending_mouse_move(false);
        flush_pending_wheel(true);

        // Pump CEF message loop. Only clear next_cef_pump_ns if its scheduled deadline
        // has actually arrived; wiping a future deadline when woken early by an SDL event
        // causes SDL_WaitEventTimeout to fall back to sleeping 100ms instead of waking for
        // Chromium's next BeginFrame timer.
        int64_t pump_now = static_cast<int64_t>(SDL_GetTicksNS());
        int64_t scheduled = g_host.next_cef_pump_ns.load(std::memory_order_acquire);
        if (scheduled > 0 && pump_now >= scheduled) {
            g_host.next_cef_pump_ns.compare_exchange_strong(
                scheduled, 0, std::memory_order_acq_rel, std::memory_order_acquire);
        }
        cef_do_message_loop_work();

        if (!g_host.running || g_host.closing) continue;

        // Drain libmpv property/state events
        if (g_host.mpv_event_dirty.exchange(false, std::memory_order_acq_rel)) {
            if (g_host.cb.on_mpv_events) {
                g_host.cb.on_mpv_events(g_host.cb.ctx);
            }
        }

        // Periodic service health check (every 2s)
        now = SDL_GetTicksNS();
        if (now - last_service_check >= 2000000000ULL) {
            last_service_check = now;
            if (g_host.cb.on_services_check && !g_host.cb.on_services_check(g_host.cb.ctx)) {
                fprintf(stderr, "Stremio Enhanced: a local service stopped.\n");
                cef_host_quit();
            }
        }

        // Coalesce video & UI updates to never exceed physical display refresh rate
        if (g_host.mpv_frame_dirty.exchange(false, std::memory_order_acq_rel)) {
            pending_video_redraw = true;
        }
        if ((pending_video_redraw || g_host.ui_dirty || g_host.need_redraw) &&
            (now - last_present_ns >= present_floor_ns)) {
            bool redraw_vid = pending_video_redraw;
            pending_video_redraw = false;
            g_host.ui_dirty = false;
            g_host.need_redraw = false;
            last_present_ns = now;
            if (g_host.perf_log) {
                Uint64 t0 = SDL_GetTicksNS();
                render_frame(redraw_vid);
                Uint64 us = (SDL_GetTicksNS() - t0) / 1000ULL;
                g_host.perf_swaps++;
                if (redraw_vid) g_host.perf_mpv_draws++;
                g_host.perf_render_us_sum += us;
                if (us > g_host.perf_render_us_max) g_host.perf_render_us_max = us;
            } else {
                render_frame(redraw_vid);
            }
        }

        if (g_host.perf_log && (now - last_perf_flush >= 1000000000ULL)) {
            last_perf_flush = now;
            double avg_ms = g_host.perf_swaps
                ? (static_cast<double>(g_host.perf_render_us_sum) / g_host.perf_swaps / 1000.0)
                : 0.0;
            double max_ms = static_cast<double>(g_host.perf_render_us_max) / 1000.0;
            auto epoch = std::chrono::duration<double>(
                std::chrono::system_clock::now().time_since_epoch()).count();
            fprintf(g_host.perf_log, "%.3f,%u,%u,%u,%u,%u,%.2f,%.2f\n",
                    epoch, g_host.perf_swaps, g_host.perf_mpv_draws, g_host.perf_ui_paints,
                    g_host.perf_mouse_raw, g_host.perf_mouse_sent, avg_ms, max_ms);
            fflush(g_host.perf_log);
            g_host.perf_swaps = 0;
            g_host.perf_mpv_draws = 0;
            g_host.perf_ui_paints = 0;
            g_host.perf_mouse_raw = 0;
            g_host.perf_mouse_sent = 0;
            g_host.perf_render_us_sum = 0;
            g_host.perf_render_us_max = 0;
        }
    }

    if (g_host.perf_log) {
        std::fclose(g_host.perf_log);
        g_host.perf_log = nullptr;
    }

    if (g_host.cb.on_gl_free) {
        SDL_GL_MakeCurrent(g_host.window, g_host.gl_ctx);
        g_host.cb.on_gl_free(g_host.cb.ctx);
    }
    g_host.cb = {};
    glDeleteTextures(1, &g_host.video_tex);
    glDeleteTextures(1, &g_host.view_tex);
    glDeleteTextures(1, &g_host.popup_tex);
    glDeleteTextures(1, &g_host.dmabuf_tex);
    glfn::glDeleteFramebuffers(1, &g_host.video_fbo);
    glfn::glDeleteFramebuffers(1, &g_host.dmabuf_src_fbo);
    glfn::glDeleteFramebuffers(1, &g_host.dmabuf_dst_fbo);
    glfn::glDeleteVertexArrays(1, &g_host.vao);
    glfn::glDeleteProgram(g_host.comp_program);
    glfn::glDeleteProgram(g_host.program);

    for (SDL_Cursor *c : {g_host.cur_arrow, g_host.cur_hand, g_host.cur_ibeam, g_host.cur_wait,
                          g_host.cur_cross, g_host.cur_ns, g_host.cur_ew, g_host.cur_not_allowed,
                          g_host.cur_move}) {
        if (c) SDL_DestroyCursor(c);
    }
    close_all_sdl_gamepads();
    SDL_StopTextInput(g_host.window);
    SDL_GL_DestroyContext(g_host.gl_ctx);
    SDL_DestroyWindow(g_host.window);
    g_host.window = nullptr;
    g_host.gl_ctx = nullptr;
    return created ? 0 : 1;
}

} // extern "C"
