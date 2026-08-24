use crate::DataError;

#[derive(Clone, Debug, Eq, PartialEq)]
pub struct HttpRequest {
    pub method: String,
    pub path: String,
    pub query: Vec<(String, String)>,
    pub headers: Vec<(String, String)>,
    pub body: Option<Vec<u8>>,
    pub timeout_ms: u64,
}
impl HttpRequest {
    pub fn get(path: impl Into<String>, timeout_ms: u64) -> Self {
        Self {
            method: "GET".into(),
            path: path.into(),
            query: Vec::new(),
            headers: Vec::new(),
            body: None,
            timeout_ms,
        }
    }
    pub fn post_json(path: impl Into<String>, body: Vec<u8>, timeout_ms: u64) -> Self {
        Self {
            method: "POST".into(),
            path: path.into(),
            query: Vec::new(),
            headers: vec![("Content-Type".into(), "application/json".into())],
            body: Some(body),
            timeout_ms,
        }
    }
}

#[derive(Clone, Debug, Eq, PartialEq)]
pub struct HttpResponse {
    pub status: u16,
    pub body: Vec<u8>,
    pub headers: Vec<(String, String)>,
}

/// Implemented by the host application. Keeping I/O behind this trait makes parsing, timeout
/// intent, and fallback behavior deterministic without coupling this crate to a runtime.
pub trait DataTransport {
    fn send(&self, request: &HttpRequest) -> Result<HttpResponse, DataError>;
}

pub struct FnTransport<F>(pub F);
impl<F> DataTransport for FnTransport<F>
where
    F: Fn(&HttpRequest) -> Result<HttpResponse, DataError>,
{
    fn send(&self, request: &HttpRequest) -> Result<HttpResponse, DataError> {
        (self.0)(request)
    }
}

pub(crate) fn response_json(
    response: HttpResponse,
    path: &str,
) -> Result<serde_json::Value, DataError> {
    if response.status < 200 || response.status >= 300 {
        let message = String::from_utf8_lossy(&response.body).to_string();
        return Err(DataError::Http {
            status: response.status,
            message,
        });
    }
    serde_json::from_slice(&response.body).map_err(|e| DataError::Parse(format!("{path}: {e}")))
}
