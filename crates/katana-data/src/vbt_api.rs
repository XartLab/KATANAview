use crate::{
    BacktestRecord, BacktestStats, BacktestTrade, DataError, DataStatus, DataTransport,
    HttpRequest, MaeMfePoint, MonthlyReturn, Provenance, SeriesPoint, SweepCell, SweepRecord,
    required, response_json,
};
use serde::{Deserialize, Serialize};
use serde_json::Value;

pub const HEALTH_TIMEOUT_MS: u64 = 4_000;
pub const BACKTEST_TIMEOUT_MS: u64 = 15_000;
pub const SWEEP_TIMEOUT_MS: u64 = 30_000;
pub const HEALTH_CACHE_MS: i64 = 30_000;

#[derive(Clone, Debug, Eq, PartialEq, Serialize, Deserialize)]
pub struct VbtHealth {
    pub status: String,
    pub engine: String,
    pub version: String,
}
#[derive(Clone, Debug, Eq, PartialEq, Serialize, Deserialize)]
pub struct VbtStrategy {
    pub id: String,
    pub name: String,
    #[serde(default)]
    pub description: Option<String>,
}
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum VbtErrorKind {
    Network,
    Timeout,
    Http,
    Parse,
}
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct VbtClientError {
    pub kind: VbtErrorKind,
    pub path: String,
    pub status: Option<u16>,
    pub message: String,
}
impl std::fmt::Display for VbtClientError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "vbt {}: {}", self.path, self.message)
    }
}
impl std::error::Error for VbtClientError {}
impl From<DataError> for VbtClientError {
    fn from(e: DataError) -> Self {
        let (kind, status) = match e {
            DataError::Timeout { .. } => (VbtErrorKind::Timeout, None),
            DataError::Http { status, .. } => (VbtErrorKind::Http, Some(status)),
            DataError::Network(_) => (VbtErrorKind::Network, None),
            _ => (VbtErrorKind::Parse, None),
        };
        Self {
            kind,
            path: String::new(),
            status,
            message: e.to_string(),
        }
    }
}

#[derive(Clone, Debug, Serialize)]
pub struct VbtBacktestRequest {
    pub symbol: String,
    pub strategy: String,
    pub params: Value,
    pub bars: u64,
    pub init_cash: f64,
}
#[derive(Clone, Debug, Serialize)]
pub struct VbtSweepRequest {
    pub symbol: String,
    pub strategy: String,
    pub x_name: String,
    pub y_name: String,
    pub x_values: Vec<f64>,
    pub y_values: Vec<f64>,
    pub bars: u64,
}
#[derive(Deserialize)]
struct BacktestWire {
    source: String,
    #[serde(default)]
    data_source: Option<String>,
    stats: BacktestStats,
    trades: Vec<BacktestTrade>,
    equity: Vec<SeriesPoint>,
    underwater: Vec<SeriesPoint>,
    monthly: Vec<MonthlyReturn>,
    #[serde(default)]
    mae_mfe: Vec<MaeMfePoint>,
}
#[derive(Deserialize)]
struct SweepWire {
    source: String,
    #[serde(default)]
    data_source: Option<String>,
    #[serde(default)]
    cells: Vec<SweepCell>,
}

pub struct VbtClient<T> {
    pub transport: T,
    pub base_path: String,
    pub health_cached: Option<(bool, i64)>,
}
impl<T: DataTransport> VbtClient<T> {
    pub fn new(transport: T) -> Self {
        Self {
            transport,
            base_path: "".into(),
            health_cached: None,
        }
    }
    pub fn with_base_path(mut self, base_path: impl Into<String>) -> Self {
        self.base_path = base_path.into();
        self
    }
    fn path(&self, path: &str) -> String {
        format!("{}{}", self.base_path.trim_end_matches('/'), path)
    }
    pub fn health(&mut self, now_ms: i64) -> Result<bool, VbtClientError> {
        if let Some((value, at)) = self.health_cached {
            if now_ms.saturating_sub(at) < HEALTH_CACHE_MS {
                return Ok(value);
            }
        }
        let path = self.path("/health");
        let req = HttpRequest::get(path.clone(), HEALTH_TIMEOUT_MS);
        let response = self.transport.send(&req).map_err(|e| {
            let mut out = VbtClientError::from(e);
            out.path = path.clone();
            out
        })?;
        let body = response_json(response, &path).map_err(|e| VbtClientError {
            path: path.clone(),
            ..VbtClientError::from(e)
        })?;
        let result: VbtHealth = serde_json::from_value(body).map_err(|e| VbtClientError {
            kind: VbtErrorKind::Parse,
            path: path.clone(),
            status: None,
            message: e.to_string(),
        })?;
        let ok = result.status == "ok";
        self.health_cached = Some((ok, now_ms));
        Ok(ok)
    }
    pub fn invalidate_health(&mut self) {
        self.health_cached = None;
    }
    pub fn strategies(&self) -> Result<Vec<VbtStrategy>, VbtClientError> {
        let path = self.path("/strategies");
        let body = response_json(
            self.transport
                .send(&HttpRequest::get(path.clone(), HEALTH_TIMEOUT_MS))
                .map_err(|e| {
                    let mut out = VbtClientError::from(e);
                    out.path = path.clone();
                    out
                })?,
            &path,
        )
        .map_err(|e| VbtClientError {
            path: path.clone(),
            ..VbtClientError::from(e)
        })?;
        let value = body.get("strategies").cloned().unwrap_or(body);
        serde_json::from_value(value).map_err(|e| VbtClientError {
            kind: VbtErrorKind::Parse,
            path,
            status: None,
            message: e.to_string(),
        })
    }
    pub fn backtest(
        &self,
        symbol: &str,
        strategy: Option<&str>,
        params: Option<Value>,
        bars: Option<u64>,
        init_cash: Option<f64>,
    ) -> Result<BacktestRecord, VbtClientError> {
        required(symbol, "symbol").map_err(VbtClientError::from)?;
        let path = self.path("/backtest");
        let request = VbtBacktestRequest {
            symbol: symbol.into(),
            strategy: strategy.unwrap_or("ma_cross").into(),
            params: params.unwrap_or_else(|| serde_json::json!({})),
            bars: bars.unwrap_or(365),
            init_cash: init_cash.unwrap_or(100_000.0),
        };
        self.backtest_request(path, request)
    }
    fn backtest_request(
        &self,
        path: String,
        request: VbtBacktestRequest,
    ) -> Result<BacktestRecord, VbtClientError> {
        let body = serde_json::to_vec(&request).map_err(|e| VbtClientError {
            kind: VbtErrorKind::Parse,
            path: path.clone(),
            status: None,
            message: e.to_string(),
        })?;
        let response = self
            .transport
            .send(&HttpRequest::post_json(
                path.clone(),
                body,
                BACKTEST_TIMEOUT_MS,
            ))
            .map_err(|e| VbtClientError {
                kind: VbtErrorKind::Network,
                path: path.clone(),
                status: None,
                message: e.to_string(),
            })?;
        let value = response_json(response, &path).map_err(|e| VbtClientError {
            path: path.clone(),
            ..VbtClientError::from(e)
        })?;
        let wire: BacktestWire = serde_json::from_value(value).map_err(|e| VbtClientError {
            kind: VbtErrorKind::Parse,
            path: path.clone(),
            status: None,
            message: e.to_string(),
        })?;
        if wire.source != "vbt" {
            return Err(VbtClientError {
                kind: VbtErrorKind::Parse,
                path,
                status: None,
                message: "response source must be vbt".into(),
            });
        }
        let provenance = Provenance::new("vbt").with_data_source(
            wire.data_source
                .clone()
                .unwrap_or_else(|| "synthetic".into()),
        );
        let status = DataStatus {
            mode: crate::DataMode::Live,
            source: "vbt".into(),
            observed_at_ms: None,
            freshness_ms: None,
            sequence: 0,
            replay: false,
            error: None,
            provenance: Some(provenance.clone()),
        };
        Ok(BacktestRecord {
            symbol: request.symbol,
            stats: wire.stats,
            trades: wire.trades,
            equity: wire.equity,
            underwater: wire.underwater,
            monthly: wire.monthly,
            mae_mfe: wire.mae_mfe,
            provenance,
            status,
        })
    }
    pub fn sweep(&self, req: VbtSweepRequest) -> Result<SweepRecord, VbtClientError> {
        let path = self.path("/sweep");
        let body = serde_json::to_vec(&req).map_err(|e| VbtClientError {
            kind: VbtErrorKind::Parse,
            path: path.clone(),
            status: None,
            message: e.to_string(),
        })?;
        let response = self
            .transport
            .send(&HttpRequest::post_json(
                path.clone(),
                body,
                SWEEP_TIMEOUT_MS,
            ))
            .map_err(|e| VbtClientError {
                kind: VbtErrorKind::Network,
                path: path.clone(),
                status: None,
                message: e.to_string(),
            })?;
        let value = response_json(response, &path).map_err(|e| VbtClientError {
            path: path.clone(),
            ..VbtClientError::from(e)
        })?;
        let wire: SweepWire = serde_json::from_value(value).map_err(|e| VbtClientError {
            kind: VbtErrorKind::Parse,
            path: path.clone(),
            status: None,
            message: e.to_string(),
        })?;
        if wire.source != "vbt" {
            return Err(VbtClientError {
                kind: VbtErrorKind::Parse,
                path,
                status: None,
                message: "response source must be vbt".into(),
            });
        }
        let provenance = Provenance::new("vbt")
            .with_data_source(wire.data_source.unwrap_or_else(|| "synthetic".into()));
        let status = DataStatus {
            mode: crate::DataMode::Live,
            source: "vbt".into(),
            observed_at_ms: None,
            freshness_ms: None,
            sequence: 0,
            replay: false,
            error: None,
            provenance: Some(provenance.clone()),
        };
        Ok(SweepRecord {
            symbol: req.symbol,
            x_name: req.x_name,
            y_name: req.y_name,
            x_values: req.x_values,
            y_values: req.y_values,
            cells: wire.cells,
            provenance,
            status,
        })
    }
}
