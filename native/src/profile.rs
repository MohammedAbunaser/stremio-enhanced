//! Offline one-time profile transfer. No app services, third-party content, URL
//! parameters, plaintext export files or credentials in diagnostics.
use crate::{browser, ORIGIN};
use anyhow::{bail, ensure, Result};
use base64::{engine::general_purpose::STANDARD, Engine};
use javascriptcore::ValueExt;
use serde_json::Value;
use std::{cell::Cell, io::Read, rc::Rc, time::Duration};
use webkit2gtk::{LoadEvent, UserContentManager, UserContentManagerExt, WebViewExt};

pub fn migrate(verify: bool) -> Result<()> {
    gtk::init()?;
    let mut input = Vec::new();
    const MAX: u64 = 128 * 1024 * 1024;
    std::io::stdin().take(MAX + 1).read_to_end(&mut input)?;
    ensure!(input.len() as u64 <= MAX, "Profile too large");
    let payload: Value =
        serde_json::from_slice(&input).map_err(|_| anyhow::anyhow!("Invalid transfer format"))?;
    ensure!(
        payload["settings"].is_object() && payload["fonts"].is_array(),
        "Invalid profile"
    );
    let manager = UserContentManager::new();
    let view = browser(&manager)?;
    let ok = Rc::new(Cell::new(false));
    let status = ok.clone();
    manager.connect_script_message_received(Some("result"),move |_,msg|{
        if let Some(js)=msg.js_value(){
            if let Ok(v)=serde_json::from_str::<Value>(&js.to_str()){
                if ["matching","written","fonts","integrations"].iter().all(|k|v[k].is_u64()){
                    println!("PROFILE {}",serde_json::json!({"matching":v["matching"],"written":v["written"],"fonts":v["fonts"],"integrations":v["integrations"]}));
                    status.set(true);
                }
            }
        }
        glib::timeout_add_local_once(Duration::from_millis(800),gtk::main_quit);
    });
    ensure!(
        manager.register_script_message_handler("result"),
        "No profile receiver"
    );
    let script = format!(
        "({})('{}',{})",
        include_str!("profile.js"),
        STANDARD.encode(&input),
        verify
    );
    view.connect_load_changed(move |v, event| {
        if event == LoadEvent::Finished && v.uri().as_deref() == Some(ORIGIN) {
            v.evaluate_javascript(&script, None, None, None::<&gtk::gio::Cancellable>, |_| {});
        }
    });
    view.load_html(
        "<!doctype html><meta charset=utf-8><title>Local transfer</title>",
        Some(ORIGIN),
    );
    glib::timeout_add_local_once(Duration::from_secs(35), gtk::main_quit);
    gtk::main();
    if !ok.get() {
        bail!("Profile migration did not complete")
    }
    Ok(())
}
