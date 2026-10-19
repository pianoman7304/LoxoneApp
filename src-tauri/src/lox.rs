//! Rust-side transport for the Loxone protocol: HTTP GET and a WebSocket bridge to the webview.
//! Doing this in Rust avoids CORS / mixed-content rules and lets us accept the self-signed
//! certificates of LAN Miniservers. Frames are forwarded 1:1 (text as text, binary as base64).

use std::{collections::HashMap, sync::{atomic::{AtomicU32, Ordering}, Arc}, time::Duration};

use base64::Engine;
use futures_util::{SinkExt, StreamExt};
use serde::Serialize;
use tauri::{ipc::Channel, State};
use tokio::sync::{mpsc, Mutex};
use tokio_tungstenite::{
    connect_async_tls_with_config,
    tungstenite::{client::IntoClientRequest, http::HeaderValue, protocol::{frame::coding::CloseCode, CloseFrame}, Message},
    Connector,
};

/// Socket-open timeout. Without it a wrong IP waits for the OS TCP timeout (~75 s).
const CONNECT_TIMEOUT_SECS: u64 = 8;

#[derive(Default)]
pub struct WsState {
    next: AtomicU32,
    conns: Arc<Mutex<HashMap<u32, mpsc::UnboundedSender<Out>>>>,
}

enum Out {
    Text(String),
    Close(u16, String),
}

#[derive(Clone, Serialize)]
#[serde(tag = "type", rename_all = "camelCase")]
pub enum WsEvent {
    Open,
    Text { data: String },
    Binary { data: String },
    Close { code: u16, reason: String },
    Error { message: String },
}

#[derive(Serialize)]
pub struct HttpResult {
    status: u16,
    body: String,
}

#[tauri::command]
pub async fn lox_http_get(url: String, timeout_ms: u64, accept_invalid_certs: bool) -> Result<HttpResult, String> {
    let client = reqwest::Client::builder()
        .danger_accept_invalid_certs(accept_invalid_certs)
        .connect_timeout(Duration::from_secs(CONNECT_TIMEOUT_SECS))
        .timeout(Duration::from_millis(timeout_ms))
        .build()
        .map_err(|e| e.to_string())?;
    let res = client.get(&url).send().await.map_err(|e| e.to_string())?;
    let status = res.status().as_u16();
    let body = res.text().await.map_err(|e| e.to_string())?;
    Ok(HttpResult { status, body })
}

#[tauri::command]
pub async fn lox_ws_connect(
    url: String,
    protocol: String,
    accept_invalid_certs: bool,
    on_event: Channel<WsEvent>,
    state: State<'_, WsState>,
) -> Result<u32, String> {
    let mut req = url.as_str().into_client_request().map_err(|e| e.to_string())?;
    req.headers_mut().insert(
        "Sec-WebSocket-Protocol",
        HeaderValue::from_str(&protocol).map_err(|e| e.to_string())?,
    );
    let connector = if url.starts_with("wss://") {
        let tls = native_tls::TlsConnector::builder()
            .danger_accept_invalid_certs(accept_invalid_certs)
            .danger_accept_invalid_hostnames(accept_invalid_certs)
            .build()
            .map_err(|e| e.to_string())?;
        Some(Connector::NativeTls(tls))
    } else {
        None
    };
    let (stream, _) = tokio::time::timeout(
        Duration::from_secs(CONNECT_TIMEOUT_SECS),
        connect_async_tls_with_config(req, None, false, connector),
    )
    .await
    .map_err(|_| format!("Could not reach the Miniserver (no answer within {CONNECT_TIMEOUT_SECS} s)"))?
    .map_err(|e| e.to_string())?;
    let id = state.next.fetch_add(1, Ordering::SeqCst) + 1;
    let (tx, rx) = mpsc::unbounded_channel::<Out>();
    let conns = state.conns.clone();
    conns.lock().await.insert(id, tx);
    let (write, read) = stream.split();
    let _ = on_event.send(WsEvent::Open);

    tauri::async_runtime::spawn(async move {
        // dead-connection cleanup: whichever way the loop ends, the entry is removed so that
        // lox_ws_send to a closed socket fails ("no such connection") instead of "succeeding"
        let cleanup = conns.clone();
        run_connection(on_event, write, read, rx).await;
        cleanup.lock().await.remove(&id);
    });
    Ok(id)
}

type Stream = tokio_tungstenite::WebSocketStream<tokio_tungstenite::MaybeTlsStream<tokio::net::TcpStream>>;

async fn run_connection(
    on_event: Channel<WsEvent>,
    mut write: futures_util::stream::SplitSink<Stream, Message>,
    mut read: futures_util::stream::SplitStream<Stream>,
    mut rx: mpsc::UnboundedReceiver<Out>,
) {
        loop {
            tokio::select! {
                msg = read.next() => match msg {
                    Some(Ok(Message::Text(t))) => { let _ = on_event.send(WsEvent::Text { data: t.to_string() }); }
                    Some(Ok(Message::Binary(b))) => {
                        let data = base64::engine::general_purpose::STANDARD.encode(&b);
                        let _ = on_event.send(WsEvent::Binary { data });
                    }
                    Some(Ok(Message::Close(c))) => {
                        let (code, reason) = c.map(|f| (u16::from(f.code), f.reason.to_string())).unwrap_or((1005, String::new()));
                        let _ = on_event.send(WsEvent::Close { code, reason });
                        break;
                    }
                    Some(Ok(_)) => {}
                    Some(Err(e)) => {
                        let _ = on_event.send(WsEvent::Error { message: e.to_string() });
                        let _ = on_event.send(WsEvent::Close { code: 1006, reason: e.to_string() });
                        break;
                    }
                    None => { let _ = on_event.send(WsEvent::Close { code: 1006, reason: "connection lost".into() }); break; }
                },
                out = rx.recv() => match out {
                    Some(Out::Text(t)) => {
                        if write.send(Message::text(t)).await.is_err() {
                            let _ = on_event.send(WsEvent::Close { code: 1006, reason: "send failed".into() });
                            break;
                        }
                    }
                    Some(Out::Close(code, reason)) => {
                        let _ = write.send(Message::Close(Some(CloseFrame { code: CloseCode::from(code), reason: reason.into() }))).await;
                        let _ = on_event.send(WsEvent::Close { code, reason: String::new() });
                        break;
                    }
                    None => break,
                }
            }
        }
}

#[tauri::command]
pub async fn lox_ws_send(id: u32, text: String, state: State<'_, WsState>) -> Result<(), String> {
    let conns = state.conns.lock().await;
    conns.get(&id).ok_or("no such connection")?.send(Out::Text(text)).map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn lox_ws_close(id: u32, code: u16, reason: String, state: State<'_, WsState>) -> Result<(), String> {
    let mut conns = state.conns.lock().await;
    if let Some(tx) = conns.remove(&id) {
        let _ = tx.send(Out::Close(code, reason));
    }
    Ok(())
}
