mod lox;
mod secrets;

use std::sync::atomic::{AtomicBool, Ordering};

/// Set once the native WKWebView edge-swipe-back gesture is on; the web app then skips its own fallback.
static NATIVE_SWIPE_BACK: AtomicBool = AtomicBool::new(false);

#[tauri::command]
fn native_swipe_back() -> bool {
    NATIVE_SWIPE_BACK.load(Ordering::SeqCst)
}

/// P0-6 / P0-8 / F11: WKWebView's own back/forward gesture, switched per route. In-app routes are pushState
/// history entries, so the system edge-swipe (with its interactive page animation) navigates them like a native
/// stack, but only on pushed screens (device, room, mapping, settings): the web app calls
/// `set_native_swipe_back(enabled)` on every route change, so a root tab has no back gesture (and the House stage
/// no two-finger back while orbiting). Returns whether the native gesture exists at all.
#[cfg(any(target_os = "macos", target_os = "ios"))]
fn apply_swipe_back<R: tauri::Runtime>(app: &tauri::AppHandle<R>, enabled: bool) {
    use tauri::Manager;
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.with_webview(move |webview| unsafe {
            // `inner()` is the WKWebView; a plain message send avoids binding the whole WebKit class tree
            let ptr = webview.inner() as *mut objc2::runtime::AnyObject;
            if let Some(view) = ptr.as_ref() {
                let _: () = objc2::msg_send![view, setAllowsBackForwardNavigationGestures: enabled];
                NATIVE_SWIPE_BACK.store(true, Ordering::SeqCst);
            }
        });
    }
}

#[tauri::command]
fn set_native_swipe_back(_app: tauri::AppHandle, _enabled: bool) -> bool {
    #[cfg(any(target_os = "macos", target_os = "ios"))]
    {
        apply_swipe_back(&_app, _enabled);
        // with_webview runs on the main thread asynchronously: on these platforms the gesture is available
        NATIVE_SWIPE_BACK.store(true, Ordering::SeqCst);
    }
    NATIVE_SWIPE_BACK.load(Ordering::SeqCst)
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
            // start without the back gesture: the web app enables it on pushed routes only
            #[cfg(any(target_os = "macos", target_os = "ios"))]
            apply_swipe_back(_app.handle(), false);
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
            native_swipe_back,
            set_native_swipe_back
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
