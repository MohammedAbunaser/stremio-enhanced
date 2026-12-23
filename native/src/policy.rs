// Accept only the messages used by Stremio's ShellVideo and its subtitle controls.
// URLs stay separate from command options, including on resume.
use serde_json::Value;
use url::Url;

pub fn web_url(s: &str) -> bool {
    !s.contains(['\r', '\n', '\0'])
        && (s.starts_with("http://") || s.starts_with("https://"))
        && Url::parse(s)
            .is_ok_and(|u| u.has_host() && u.username().is_empty() && u.password().is_none())
}

pub fn command(args: &Value) -> Option<Vec<String>> {
    let v = args
        .as_array()?
        .iter()
        .map(Value::as_str)
        .collect::<Option<Vec<_>>>()?;
    if v.iter().any(|s| s.contains('\0')) {
        return None;
    }
    let safe = match v.as_slice() {
        ["stop"] => v,
        ["loadfile", url] if web_url(url) => v,
        ["loadfile", url, "replace", start] | ["loadfile", url, "replace", "-1", start]
            if web_url(url) =>
        {
            let t = start.strip_prefix("start=+")?.parse::<f64>().ok()?;
            if !t.is_finite() || t < 0.0 {
                return None;
            }
            vec!["loadfile", url, "replace", "-1", start]
        }
        ["sub-add", url, "auto", _, _] if web_url(url) => v,
        ["sub-remove", id] if id.parse::<u32>().is_ok_and(|n| n > 0) => v,
        _ => return None,
    };
    Some(safe.into_iter().map(str::to_owned).collect())
}

pub fn observed(k: &str) -> bool {
    matches!(
        k,
        "time-pos"
            | "volume"
            | "pause"
            | "mute"
            | "seeking"
            | "eof-reached"
            | "duration"
            | "video-params"
            | "video-params/w"
            | "video-params/h"
            | "estimated-vf-fps"
            | "decoder-frame-drop-count"
            | "track-list"
            | "chapter-list"
            | "paused-for-cache"
            | "cache-buffering-state"
            | "demuxer-cache-time"
            | "aid"
            | "vid"
            | "sid"
            | "sub-scale"
            | "sub-pos"
            | "sub-delay"
            | "sub-bold"
            | "speed"
            | "mpv-version"
            | "ffmpeg-version"
            | "demuxer-cache-duration"
            | "hwdec-current"
            | "video-codec"
            | "audio-codec-name"
            | "frame-drop-count"
            | "container-fps"
            | "cache-speed"
            | "media-title"
    )
}

pub fn property(k: &str, v: &Value) -> Option<String> {
    let raw = match v {
        Value::Bool(b) => if *b { "yes" } else { "no" }.to_owned(),
        Value::Number(n) => n.to_string(),
        Value::String(s) if s.len() <= 1024 && !s.contains('\0') => s.clone(),
        _ => return None,
    };
    match k {
        "time-pos" if v.as_f64()? >= 0.0 => Some(raw),
        "volume" => Some(v.as_f64()?.clamp(0., 200.).to_string()),
        "pause"
        | "mute"
        | "keepaspect"
        | "sub-ass-force-margins"
        | "sub-bold"
        | "demuxer-donate-buffer"
            if matches!(raw.as_str(), "yes" | "no") =>
        {
            Some(raw)
        }
        "sid" | "aid" | "vid" if raw == "no" || raw == "auto" || raw.parse::<u32>().is_ok() => {
            Some(raw)
        }
        "audio-delay" if v.is_number() => Some(format!("{:.3}", v.as_f64()?.clamp(-5.0, 5.0))),
        "speed" | "panscan" | "sub-scale" | "sub-pos" | "sub-delay" | "sub-shadow-offset"
        | "sub-border-size"
            if v.is_number() =>
        {
            Some(raw)
        }
        "sub-ass-override" | "sub-color" | "sub-back-color" | "sub-border-color"
        | "sub-border-style" | "sub-shadow-color" | "sub-font" | "force-media-title" => Some(raw),
        "hwdec" if matches!(raw.as_str(), "no" | "auto" | "auto-copy") => {
            Some(if raw == "no" { raw } else { "auto".into() })
        }
        "cache" if matches!(raw.as_str(), "auto" | "yes" | "no") => Some(raw),
        "cache-secs" | "demuxer-readahead-secs" => Some(v.as_u64()?.min(900).to_string()),
        "demuxer-max-bytes" | "demuxer-max-back-bytes" => {
            let n = raw.strip_suffix("MiB")?.parse::<u32>().ok()?.min(8192);
            Some(format!("{n}MiB"))
        }
        "cache-pause-initial" | "cache-on-disk" => Some("no".into()),
        "cache-pause-wait" => Some(v.as_f64()?.clamp(0.1, 3.).to_string()),
        _ => None,
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    #[test]
    fn windows_resume_and_subtitle_commands() {
        let u = "https://example.test/v?a=1&b=2";
        let expected = vec!["loadfile", u, "replace", "-1", "start=+25.8"];
        assert_eq!(
            command(&json!(["loadfile", u, "replace", "start=+25.8"])).unwrap_or_default(),
            expected
        );
        assert_eq!(command(&json!(expected)).unwrap_or_default(), expected);
        assert!(command(&json!(["sub-add", u, "auto", "Arabic", "ar"])).is_some());
        assert!(command(&json!(["sub-remove", "3"])).is_some());
        assert!(command(&json!(["stop"])).is_some());
    }
    #[test]
    fn unsafe_commands_do_not_pass_to_mpv() {
        for args in [
            json!(["run", "echo"]),
            json!(["loadfile", "file:///tmp/a"]),
            json!([
                "loadfile",
                "https://x.y/",
                "replace",
                "-1",
                "start=+10,script=xyz"
            ]),
            json!(["loadfile", "https://x.y/", "replace", "start=+NaN"]),
            json!(["sub-add", "/tmp/a", "auto", "A", "en"]),
            json!(["sub-remove", "-1"]),
        ] {
            assert!(command(&args).is_none());
        }
        assert!(property("script", &json!("foo")).is_none());
    }
    #[test]
    fn bridge_preserves_gain_and_keeps_seek_times_in_seconds() {
        assert_eq!(property("time-pos", &json!(3.75)).as_deref(), Some("3.75"));
        assert_eq!(property("volume", &json!(200)).as_deref(), Some("200"));
        assert_eq!(property("volume", &json!(300)).as_deref(), Some("200"));
        assert_eq!(property("pause", &json!(true)).as_deref(), Some("yes"));
        assert_eq!(property("sub-delay", &json!(-0.3)).as_deref(), Some("-0.3"));
        assert_eq!(property("audio-delay", &json!(-0.15)).as_deref(), Some("-0.150"));
        assert_eq!(property("audio-delay", &json!(99.0)).as_deref(), Some("5.000"));
        assert!(property("time-pos", &json!(-1)).is_none());
    }
}
