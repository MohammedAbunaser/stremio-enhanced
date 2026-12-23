//! Lightweight Linux Discord Rich Presence over the local discord-ipc Unix socket.
//! Uses only std + serde_json with short timeouts so playback never blocks if Discord is closed.
use serde_json::{json, Value};
use std::{
    env,
    io::{Read, Write},
    os::unix::net::UnixStream,
    path::PathBuf,
    time::{Duration, SystemTime, UNIX_EPOCH},
};

const DEFAULT_CLIENT_ID: &str = "1366756015357333575";
const IO_TIMEOUT: Duration = Duration::from_millis(250);
const OP_HANDSHAKE: u32 = 0;
const OP_FRAME: u32 = 1;

fn candidate_socket_paths() -> Vec<PathBuf> {
    let mut dirs = Vec::new();
    if let Some(runtime) = env::var_os("XDG_RUNTIME_DIR") {
        let base = PathBuf::from(runtime);
        dirs.push(base.clone());
        dirs.push(base.join("app/com.discordapp.Discord"));
        dirs.push(base.join("snap.discord"));
    }
    if let Some(tmp) = env::var_os("TMPDIR") {
        dirs.push(PathBuf::from(tmp));
    }
    dirs.push(PathBuf::from("/tmp"));

    let mut paths = Vec::with_capacity(dirs.len() * 10);
    for dir in dirs {
        for i in 0..10 {
            paths.push(dir.join(format!("discord-ipc-{i}")));
        }
    }
    paths
}

fn encode_frame(opcode: u32, payload: &Value) -> Vec<u8> {
    let body = payload.to_string();
    let bytes = body.as_bytes();
    let mut frame = Vec::with_capacity(8 + bytes.len());
    frame.extend_from_slice(&opcode.to_le_bytes());
    frame.extend_from_slice(&(bytes.len() as u32).to_le_bytes());
    frame.extend_from_slice(bytes);
    frame
}

fn build_activity_payload(data: &Value) -> Value {
    let state = data.get("state").and_then(Value::as_str).unwrap_or("Watching");
    let details = data.get("details").and_then(Value::as_str).unwrap_or("");
    let start_ts = data.get("startTimestamp").and_then(Value::as_i64);
    let end_ts = data.get("endTimestamp").and_then(Value::as_i64);
    let image = data
        .get("image")
        .and_then(Value::as_str)
        .filter(|s| !s.is_empty());

    let mut activity = json!({
        "type": 3, // Watching
        "state": state,
        "assets": {
            "large_text": "Stremio Enhanced"
        }
    });
    if !details.is_empty() {
        activity["details"] = json!(details);
    }
    if let Some(img) = image {
        activity["assets"]["large_image"] = json!(img);
    }
    if start_ts.is_some() || end_ts.is_some() {
        let mut ts = serde_json::Map::new();
        if let Some(s) = start_ts {
            ts.insert("start".into(), json!(s));
        }
        if let Some(e) = end_ts {
            ts.insert("end".into(), json!(e));
        }
        activity["timestamps"] = Value::Object(ts);
    }
    activity
}

fn next_nonce() -> String {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_nanos().to_string())
        .unwrap_or_else(|_| "0".into())
}

pub struct DiscordRpc {
    stream: Option<UnixStream>,
    client_id: String,
}

impl Default for DiscordRpc {
    fn default() -> Self {
        let client_id = env::var("STREMIO_DISCORD_CLIENT_ID")
            .ok()
            .filter(|s| !s.trim().is_empty())
            .unwrap_or_else(|| DEFAULT_CLIENT_ID.to_owned());
        Self {
            stream: None,
            client_id,
        }
    }
}

impl DiscordRpc {
    pub fn connect(&mut self) -> bool {
        if self.stream.is_some() {
            return true;
        }
        for path in candidate_socket_paths() {
            if !path.exists() {
                continue;
            }
            let Ok(mut stream) = UnixStream::connect(&path) else {
                continue;
            };
            let _ = stream.set_read_timeout(Some(IO_TIMEOUT));
            let _ = stream.set_write_timeout(Some(IO_TIMEOUT));
            let handshake = json!({
                "v": 1,
                "client_id": self.client_id,
            });
            if stream.write_all(&encode_frame(OP_HANDSHAKE, &handshake)).is_err() {
                continue;
            }
            let mut header = [0u8; 8];
            if stream.read_exact(&mut header).is_err() {
                continue;
            }
            let len = u32::from_le_bytes([header[4], header[5], header[6], header[7]]) as usize;
            if len > 64 * 1024 {
                continue;
            }
            let mut buf = vec![0u8; len];
            if len > 0 && stream.read_exact(&mut buf).is_err() {
                continue;
            }
            self.stream = Some(stream);
            return true;
        }
        false
    }

    pub fn disconnect(&mut self) {
        self.stream = None;
    }

    fn send_set_activity(&mut self, activity: Value) -> bool {
        let Some(ref mut stream) = self.stream else {
            return false;
        };
        let payload = json!({
            "cmd": "SET_ACTIVITY",
            "args": {
                "pid": std::process::id(),
                "activity": activity,
            },
            "nonce": next_nonce(),
        });
        let frame = encode_frame(OP_FRAME, &payload);
        if stream.write_all(&frame).is_err() {
            self.stream = None;
            return false;
        }
        // Best-effort drain of reply header/body so the socket buffer doesn't fill up.
        let mut header = [0u8; 8];
        if stream.read_exact(&mut header).is_ok() {
            let len = u32::from_le_bytes([header[4], header[5], header[6], header[7]]) as usize;
            if len > 0 && len <= 64 * 1024 {
                let mut discard = vec![0u8; len];
                let _ = stream.read_exact(&mut discard);
            }
        }
        true
    }

    pub fn set_activity(&mut self, data: &Value) -> bool {
        self.send_set_activity(build_activity_payload(data))
    }

    pub fn clear_activity(&mut self) -> bool {
        self.send_set_activity(Value::Null)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn encodes_discord_ipc_frame_with_little_endian_header() {
        let payload = json!({"v": 1, "client_id": "abc"});
        let frame = encode_frame(OP_HANDSHAKE, &payload);
        assert_eq!(u32::from_le_bytes([frame[0], frame[1], frame[2], frame[3]]), OP_HANDSHAKE);
        let len = u32::from_le_bytes([frame[4], frame[5], frame[6], frame[7]]) as usize;
        assert_eq!(len, frame.len() - 8);
        let decoded: Value = serde_json::from_slice(&frame[8..]).unwrap();
        assert_eq!(decoded, payload);
    }

    #[test]
    fn builds_watching_activity_for_playing_and_paused_states() {
        let playing = build_activity_payload(&json!({
            "state": "Watching",
            "details": "Detective Conan S14E27",
            "image": "https://example.test/poster.jpg",
            "startTimestamp": 1000,
            "endTimestamp": 2452,
        }));
        assert_eq!(playing["type"], 3);
        assert_eq!(playing["state"], "Watching");
        assert_eq!(playing["details"], "Detective Conan S14E27");
        assert_eq!(playing["timestamps"]["start"], 1000);
        assert_eq!(playing["timestamps"]["end"], 2452);
        assert_eq!(playing["assets"]["large_image"], "https://example.test/poster.jpg");
        assert_eq!(playing["assets"]["large_text"], "Stremio Enhanced");

        let paused = build_activity_payload(&json!({
            "state": "Paused at 05:00 / 24:12",
            "details": "Detective Conan S14E27",
        }));
        assert_eq!(paused["type"], 3);
        assert_eq!(paused["state"], "Paused at 05:00 / 24:12");
        assert!(paused.get("timestamps").is_none());
        assert!(paused["assets"].get("large_image").is_none());
    }
}
