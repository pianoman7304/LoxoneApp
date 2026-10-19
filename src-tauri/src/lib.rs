mod lox;
mod secrets;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .manage(lox::WsState::default())
        .invoke_handler(tauri::generate_handler![
            lox::lox_http_get,
            lox::lox_ws_connect,
            lox::lox_ws_send,
            lox::lox_ws_close,
            secrets::secret_get,
            secrets::secret_set,
            secrets::secret_delete
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
