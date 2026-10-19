//! Secret storage for the sign-in token (F16): the system Keychain on macOS and iOS.
//! The webview never persists the token itself; it asks these commands. On other platforms the
//! commands return an error and the app keeps the token in memory only.

const SERVICE: &str = "ch.wyrsch.loxonehome";

#[cfg(any(target_os = "macos", target_os = "ios"))]
mod imp {
    use super::SERVICE;
    use security_framework::passwords::{delete_generic_password, get_generic_password, set_generic_password};

    /// errSecItemNotFound
    const NOT_FOUND: i32 = -25300;

    pub fn get(key: &str) -> Result<Option<String>, String> {
        match get_generic_password(SERVICE, key) {
            Ok(b) => String::from_utf8(b).map(Some).map_err(|e| e.to_string()),
            Err(e) if e.code() == NOT_FOUND => Ok(None),
            Err(e) => Err(format!("keychain read failed ({})", e.code())),
        }
    }
    pub fn set(key: &str, value: &str) -> Result<(), String> {
        set_generic_password(SERVICE, key, value.as_bytes()).map_err(|e| format!("keychain write failed ({})", e.code()))
    }
    pub fn delete(key: &str) -> Result<(), String> {
        match delete_generic_password(SERVICE, key) {
            Ok(()) => Ok(()),
            Err(e) if e.code() == NOT_FOUND => Ok(()),
            Err(e) => Err(format!("keychain delete failed ({})", e.code())),
        }
    }
}

#[cfg(not(any(target_os = "macos", target_os = "ios")))]
mod imp {
    pub fn get(_key: &str) -> Result<Option<String>, String> { Err("secure storage is not available on this platform".into()) }
    pub fn set(_key: &str, _value: &str) -> Result<(), String> { Err("secure storage is not available on this platform".into()) }
    pub fn delete(_key: &str) -> Result<(), String> { Err("secure storage is not available on this platform".into()) }
}

fn check(key: &str) -> Result<(), String> {
    if key.is_empty() || key.len() > 200 { return Err("invalid key".into()); }
    Ok(())
}

#[tauri::command]
pub async fn secret_get(key: String) -> Result<Option<String>, String> { check(&key)?; imp::get(&key) }

#[tauri::command]
pub async fn secret_set(key: String, value: String) -> Result<(), String> { check(&key)?; imp::set(&key, &value) }

#[tauri::command]
pub async fn secret_delete(key: String) -> Result<(), String> { check(&key)?; imp::delete(&key) }

#[cfg(all(test, target_os = "macos"))]
mod tests {
    use super::imp;

    #[test]
    fn keychain_roundtrip() {
        let key = "test.roundtrip.loxone-app";
        imp::delete(key).unwrap();
        assert_eq!(imp::get(key).unwrap(), None);
        imp::set(key, "tok-1").unwrap();
        imp::set(key, "tok-2").unwrap(); // update
        assert_eq!(imp::get(key).unwrap().as_deref(), Some("tok-2"));
        imp::delete(key).unwrap();
        assert_eq!(imp::get(key).unwrap(), None);
    }
}
