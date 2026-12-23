//! Own only our children. Do not attach the account-bearing WebView to a
//! pre-existing service that happens to be listening on the same port.
use anyhow::{bail, ensure, Context, Result};
use std::{
    io::{BufRead, BufReader},
    os::unix::process::CommandExt,
    path::Path,
    process::{Child, Command, Stdio},
    sync::mpsc,
    thread,
    time::{Duration, Instant},
};

pub struct Services {
    children: Vec<Child>,
    ui_ready_rx: Option<mpsc::Receiver<bool>>,
}
impl Drop for Services {
    fn drop(&mut self) {
        for p in &mut self.children {
            // The converter and probe processes are in the same private group.
            unsafe {
                libc::kill(-(p.id() as i32), libc::SIGTERM);
            }
        }
        for p in &mut self.children {
            for _ in 0..20 {
                if p.try_wait().ok().flatten().is_some() {
                    break;
                }
                thread::sleep(Duration::from_millis(15));
            }
            if p.try_wait().ok().flatten().is_none() {
                let _ = p.kill();
            }
            let _ = p.wait();
        }
    }
}
impl Services {
    pub fn start(root: &Path, config: &Path) -> Result<Self> {
        let mut svc = Self::spawn(root, config)?;
        svc.wait_ui_ready()?;
        Ok(svc)
    }
    pub fn spawn(root: &Path, config: &Path) -> Result<Self> {
        let data = config.join("server");
        std::fs::create_dir_all(&data)?;
        let compile_cache = config.join("node-compile-cache");
        let _ = std::fs::create_dir_all(&compile_cache);
        let ui = std::env::var_os("SE_BUILD_DIR")
            .map(std::path::PathBuf::from)
            .unwrap_or_else(|| root.join("build-native"));
        ensure!(
            ui.join("index.html").is_file(),
            "The native frontend has not been built"
        );
        let mut children = vec![];
        let (tx, rx) = mpsc::channel();
        let parent = std::process::id() as i32;
        for (file, max_old_space, markers) in [
            (
                "serve-build.mjs",
                "--max-old-space-size=192",
                Some(vec![
                    "UI serving at http://localhost:8080/",
                    "CORS proxy listening at http://127.0.0.1:11471/",
                ]),
            ),
            (
                "stremio-enhanced-server.cjs",
                "--max-old-space-size=256",
                None,
            ),
        ] {
            let mut cmd = Command::new("node");
            cmd.current_dir(root)
                .arg(max_old_space)
                .arg(root.join("tools").join(file))
                .env("NO_HTTPS_SERVER", "1")
                .env("APP_PATH", &data)
                .env("PORT", "8080")
                .env("PROXY_PORT", "11471")
                .env("STREMIO_ENHANCED_STREAMING_PORT", "11470")
                .env("SE_BUILD_DIR", &ui)
                .env("SE_NATIVE_MPV", "1")
                .env("NODE_COMPILE_CACHE", &compile_cache)
                .stdin(Stdio::null())
                .stdout(Stdio::piped())
                .stderr(Stdio::null())
                .process_group(0);
            // Only async-signal-safe operations between fork and exec.
            unsafe {
                cmd.pre_exec(move || {
                    if libc::prctl(libc::PR_SET_PDEATHSIG, libc::SIGTERM) != 0
                        || libc::getppid() != parent
                    {
                        return Err(std::io::Error::from_raw_os_error(libc::ESRCH));
                    }
                    Ok(())
                });
            }
            let mut child = cmd
                .spawn()
                .context("Could not run the bundled services with Node.js")?;
            let output = child.stdout.take().unwrap();
            children.push(child);
            if let Some(markers) = markers {
                let tx = tx.clone();
                thread::spawn(move || {
                    let mut needed = markers;
                    let mut input = BufReader::new(output);
                    let mut line = Vec::new();
                    while input.read_until(b'\n', &mut line).is_ok_and(|n| n > 0) {
                        if !needed.is_empty() {
                            let s = String::from_utf8_lossy(&line);
                            needed.retain(|m| !s.contains(m));
                            if needed.is_empty() {
                                let _ = tx.send(true);
                            }
                        }
                        line.clear();
                    }
                    let _ = tx.send(false);
                });
            } else {
                // Drain enginefs stdout asynchronously without blocking UI startup.
                thread::spawn(move || {
                    let mut input = BufReader::new(output);
                    let mut line = Vec::new();
                    while input.read_until(b'\n', &mut line).is_ok_and(|n| n > 0) {
                        line.clear();
                    }
                });
            }
        }
        drop(tx);
        Ok(Self {
            children,
            ui_ready_rx: Some(rx),
        })
    }
    pub fn wait_ui_ready(&mut self) -> Result<()> {
        let Some(rx) = self.ui_ready_rx.take() else {
            return Ok(());
        };
        let until = Instant::now() + Duration::from_secs(15);
        if !matches!(
            rx.recv_timeout(until.saturating_duration_since(Instant::now())),
            Ok(true)
        ) {
            bail!("Could not start the local services. Close any other Stremio window using ports 8080, 11470 or 11471.")
        }
        Ok(())
    }
    pub fn running(&mut self) -> bool {
        self.children
            .iter_mut()
            .all(|p| matches!(p.try_wait(), Ok(None)))
    }
}
