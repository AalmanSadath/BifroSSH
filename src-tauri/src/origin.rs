//! The origin the app's pages load from.
//!
//! Tauri serves the frontend from its own protocol, which puts every page at
//! `tauri://localhost`, or `http://tauri.localhost` on Windows and Android.
//! That name is what password managers and the webview's own autofill file
//! credentials under, so a saved vault passphrase showed up as belonging to
//! "tauri.localhost". The same bundled assets are served here from a protocol
//! named after the app instead, which makes the origin `bifrossh://localhost`,
//! or `http://bifrossh.localhost` where wry has to route custom protocols over
//! http. Tauri counts any registered protocol as local, so IPC and the
//! capabilities see no difference.
//!
//! localStorage belongs to an origin, and moving origin would leave behind
//! what the old one held: the theme and window frame caches, and on very old
//! installs the data `migrateLegacyStorage` still moves out. So the first
//! launch on this version opens the old origin once, with `?origin-export`.
//! That page hands every entry to [`origin_export`] and is sent on to the new
//! origin, whose first act is to take them back with [`origin_import`] and
//! confirm with [`origin_moved`]. The marker that confirmation writes is what
//! stops the detour on later launches. The old origin is never cleared, so a
//! launch cut short simply repeats the move, and an older build put back in
//! place still finds its own data.

use std::borrow::Cow;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;
use std::time::Duration;

use tauri::http::{header, Request, Response, StatusCode};
use tauri::{AppHandle, Manager, Runtime, State, UriSchemeContext, Webview, WebviewUrl};

use crate::commands::CmdResult;
use crate::store;

/// The protocol, and so the name in the origin.
pub const SCHEME: &str = "bifrossh";

/// Written once the new origin has the old one's entries.
const MARKER: &str = "origin-moved";

/// How long the old origin gets to hand its entries over before the window
/// moves on without them. Reading localStorage takes milliseconds; this only
/// matters if the export page fails to run at all, which would otherwise leave
/// the window blank.
const EXPORT_TIMEOUT: Duration = Duration::from_secs(5);

/// The address of the app's start page on this origin.
fn app_url() -> tauri::Url {
    #[cfg(any(windows, target_os = "android"))]
    let url = "http://bifrossh.localhost/";
    #[cfg(not(any(windows, target_os = "android")))]
    let url = "bifrossh://localhost/";
    url.parse().expect("the app URL is a valid URL")
}

/// Where a window should load the app from.
///
/// Dev builds load from the Vite server whatever this says, so they keep
/// Tauri's own URL, which is the one that points there.
pub fn page_url() -> WebviewUrl {
    if cfg!(dev) {
        WebviewUrl::App("index.html".into())
    } else {
        WebviewUrl::CustomProtocol(app_url())
    }
}

/// Where the main window should start: the app, or on the first launch after
/// the move, the old origin's export page, which sends the window on to the
/// app once it is done.
pub fn start_url<R: Runtime>(app: &AppHandle<R>) -> WebviewUrl {
    if cfg!(dev) || moved() {
        return page_url();
    }
    let state = app.state::<OriginStash>();
    if !state.started.swap(true, Ordering::SeqCst) {
        let app = app.clone();
        tauri::async_runtime::spawn(async move {
            tokio::time::sleep(EXPORT_TIMEOUT).await;
            let state = app.state::<OriginStash>();
            if !state.navigated.swap(true, Ordering::SeqCst) {
                eprintln!("The old origin sent nothing back; opening the app without its local storage");
                if let Some(window) = app.get_webview_window("main") {
                    let _ = window.navigate(app_url());
                }
            }
        });
    }
    WebviewUrl::App("index.html?origin-export".into())
}

fn moved() -> bool {
    store::get_data_dir().map(|dir| dir.join(MARKER).exists()).unwrap_or(false)
}

/// Serves the bundled frontend, exactly as Tauri's own protocol would: the
/// asset resolver adds the same Content-Security-Policy, with the hashes and
/// nonces Tauri injects, and maps the bare origin to `index.html`.
pub fn serve<R: Runtime>(
    ctx: UriSchemeContext<'_, R>,
    request: Request<Vec<u8>>,
) -> Response<Cow<'static, [u8]>> {
    let path = asset_path(&request.uri().to_string());
    match ctx.app_handle().asset_resolver().get(path) {
        Some(asset) => {
            let mut response = Response::builder().header(header::CONTENT_TYPE, asset.mime_type);
            if let Some(csp) = asset.csp_header {
                response = response.header("Content-Security-Policy", csp);
            }
            response.body(Cow::Owned(asset.bytes)).unwrap_or_else(|_| not_found())
        }
        None => not_found(),
    }
}

fn not_found() -> Response<Cow<'static, [u8]>> {
    let mut response = Response::new(Cow::Borrowed(&b""[..]));
    *response.status_mut() = StatusCode::NOT_FOUND;
    response
}

/// The path part of a request on this protocol, which wry hands over as
/// `bifrossh://localhost/...` on every platform. The http form is accepted as
/// well in case a request ever arrives unconverted.
fn asset_path(uri: &str) -> String {
    let uri = uri.split(['?', '#']).next().unwrap_or_default();
    let path = uri
        .strip_prefix("bifrossh://localhost")
        .or_else(|| uri.strip_prefix("http://bifrossh.localhost"))
        .or_else(|| uri.strip_prefix("https://bifrossh.localhost"))
        .unwrap_or_default();
    if path.is_empty() { "/".into() } else { path.into() }
}

/// The old origin's entries, held between the two pages.
#[derive(Default)]
pub struct OriginStash {
    entries: Mutex<Option<Vec<(String, String)>>>,
    /// Whether the export detour has been set up this run.
    started: AtomicBool,
    /// Whether the main window has been sent on to the app, by the export or
    /// by the timeout, so the two never both do it.
    navigated: AtomicBool,
}

/// Takes the old origin's localStorage and sends its window on to the app.
#[tauri::command]
pub fn origin_export(
    webview: Webview,
    stash: State<'_, OriginStash>,
    entries: Vec<(String, String)>,
) -> CmdResult<()> {
    *stash.entries.lock().map_err(|e| e.to_string())? = Some(entries);
    if !stash.navigated.swap(true, Ordering::SeqCst) {
        webview.navigate(app_url()).map_err(|e| e.to_string())?;
    }
    Ok(())
}

/// What the old origin left, once. None when there was no move this run.
#[tauri::command]
pub fn origin_import(stash: State<'_, OriginStash>) -> CmdResult<Option<Vec<(String, String)>>> {
    Ok(stash.entries.lock().map_err(|e| e.to_string())?.take())
}

/// Records that the move is done, so later launches open the app directly.
#[tauri::command]
pub fn origin_moved() -> CmdResult<()> {
    let dir = store::get_data_dir().map_err(|e| format!("{e:#}"))?;
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    std::fs::write(dir.join(MARKER), b"").map_err(|e| e.to_string())?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::asset_path;

    #[test]
    fn asset_paths() {
        assert_eq!(asset_path("bifrossh://localhost"), "/");
        assert_eq!(asset_path("bifrossh://localhost/"), "/");
        assert_eq!(asset_path("bifrossh://localhost/assets/a.js?v=1#x"), "/assets/a.js");
        assert_eq!(asset_path("http://bifrossh.localhost/index.html"), "/index.html");
        assert_eq!(asset_path("https://elsewhere.example/x"), "/");
    }
}
