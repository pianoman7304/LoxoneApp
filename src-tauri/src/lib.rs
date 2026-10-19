mod lox;
mod secrets;

use std::sync::atomic::{AtomicBool, Ordering};

/// Set once the native WKWebView edge-swipe-back gesture is on; the web app then skips its own fallback.
static NATIVE_SWIPE_BACK: AtomicBool = AtomicBool::new(false);

#[tauri::command]
fn native_swipe_back() -> bool {
    NATIVE_SWIPE_BACK.load(Ordering::SeqCst)
}

/// P0-6 / F11: WKWebView's own back/forward gesture. In-app routes are pushState history entries, so the
/// system edge-swipe (with its interactive page animation) navigates them like a native stack.
#[cfg(any(target_os = "macos", target_os = "ios"))]
fn enable_swipe_back(app: &tauri::App) {
    use tauri::Manager;
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.with_webview(|webview| unsafe {
            // `inner()` is the WKWebView; a plain message send avoids binding the whole WebKit class tree
            let ptr = webview.inner() as *mut objc2::runtime::AnyObject;
            if let Some(view) = ptr.as_ref() {
                let _: () = objc2::msg_send![view, setAllowsBackForwardNavigationGestures: true];
                NATIVE_SWIPE_BACK.store(true, Ordering::SeqCst);
            }
        });
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let builder = tauri::Builder::default();
    // haptic feedback for command acknowledgements (iOS/Android only)
    #[cfg(mobile)]
    let builder = builder.plugin(tauri_plugin_haptics::init());
    builder
        .manage(lox::WsState::default())
        .setup(|_app| {
            #[cfg(any(target_os = "macos", target_os = "ios"))]
            enable_swipe_back(_app);
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            lox::lox_http_get,
            lox::lox_ws_connect,
            lox::lox_ws_send,
            lox::lox_ws_close,
            secrets::secret_get,
            secrets::secret_set,
            secrets::secret_delete,
            native_swipe_back
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
