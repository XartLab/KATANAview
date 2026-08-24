//! Unified KATANAview market-data contracts and transport seams.
//!
//! Wire adapters preserve the existing service semantics: quote and market envelopes use epoch
//! milliseconds, candle/footprint bars use epoch seconds, Sina timestamps remain wall-clock
//! strings, TDX quote timestamps are ISO strings derived from epoch milliseconds, and TDX trade
//! times remain strings. A record is never marked LIVE merely because it was parsed successfully.

use serde::{Deserialize, Serialize};

mod fallback;
mod market_api;
mod modes;
mod records;
mod transport;
mod vbt_api;

pub use fallback::*;
pub use katana_domain::{Container, LinkGroup, PanelInstance, PanelSpec, Workspace};
pub use market_api::*;
pub use modes::*;
pub use records::*;
pub use transport::*;
pub use vbt_api::*;

#[derive(Clone, Copy, Debug, Eq, PartialEq, Serialize, Deserialize)]
pub enum DataMode {
    #[serde(rename = "LIVE")]
    Live,
    #[serde(rename = "STALE")]
    Stale,
    #[serde(rename = "REPLAY")]
    Replay,
    #[serde(rename = "FIXTURE")]
    Fixture,
    #[serde(rename = "ERROR")]
    Error,
    #[serde(rename = "PARTIAL")]
    Partial,
}

/// Explicit provenance. `source` identifies the adapter/service; `data_source` identifies the
/// underlying market feed (notably VBT's binance/yahoo/synthetic distinction).
#[derive(Clone, Debug, Eq, PartialEq, Serialize, Deserialize)]
pub struct Provenance {
    pub source: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub data_source: Option<String>,
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        rename = "fetchedAtMs"
    )]
    pub fetched_at_ms: Option<i64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub note: Option<String>,
}
impl Provenance {
    pub fn new(source: impl Into<String>) -> Self {
        Self {
            source: source.into(),
            data_source: None,
            fetched_at_ms: None,
            note: None,
        }
    }
    pub fn fixture(source: impl Into<String>) -> Self {
        Self {
            source: source.into(),
            data_source: None,
            fetched_at_ms: None,
            note: Some("fixture; not live".into()),
        }
    }
    pub fn with_data_source(mut self, source: impl Into<String>) -> Self {
        self.data_source = Some(source.into());
        self
    }
}

/// Freshness and source metadata attached to every stream or record.
#[derive(Clone, Debug, Eq, PartialEq, Serialize, Deserialize)]
pub struct DataStatus {
    pub mode: DataMode,
    pub source: String,
    #[serde(rename = "observedAtMs", skip_serializing_if = "Option::is_none")]
    pub observed_at_ms: Option<i64>,
    #[serde(rename = "freshnessMs", skip_serializing_if = "Option::is_none")]
    pub freshness_ms: Option<u64>,
    #[serde(default)]
    pub sequence: u64,
    #[serde(default)]
    pub replay: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub provenance: Option<Provenance>,
}
impl DataStatus {
    pub fn fixture(source: impl Into<String>) -> Self {
        let source = source.into();
        Self {
            mode: DataMode::Fixture,
            provenance: Some(Provenance::fixture(source.clone())),
            source,
            observed_at_ms: None,
            freshness_ms: None,
            sequence: 0,
            replay: false,
            error: None,
        }
    }
    pub fn live(source: impl Into<String>, observed_at_ms: i64, freshness_ms: u64) -> Self {
        let source = source.into();
        Self {
            mode: DataMode::Live,
            provenance: Some(Provenance {
                source: source.clone(),
                data_source: None,
                fetched_at_ms: Some(observed_at_ms),
                note: None,
            }),
            source,
            observed_at_ms: Some(observed_at_ms),
            freshness_ms: Some(freshness_ms),
            sequence: 0,
            replay: false,
            error: None,
        }
    }
    pub fn replay(source: impl Into<String>, observed_at_ms: i64, sequence: u64) -> Self {
        let source = source.into();
        Self {
            mode: DataMode::Replay,
            provenance: Some(Provenance::new(source.clone())),
            source,
            observed_at_ms: Some(observed_at_ms),
            freshness_ms: None,
            sequence,
            replay: true,
            error: None,
        }
    }
    pub fn error(source: impl Into<String>, error: impl Into<String>) -> Self {
        let source = source.into();
        Self {
            mode: DataMode::Error,
            provenance: Some(Provenance::new(source.clone())),
            source,
            observed_at_ms: None,
            freshness_ms: None,
            sequence: 0,
            replay: false,
            error: Some(error.into()),
        }
    }
    pub fn partial(source: impl Into<String>, error: Option<String>) -> Self {
        let source = source.into();
        Self {
            mode: DataMode::Partial,
            provenance: Some(Provenance::new(source.clone())),
            source,
            observed_at_ms: None,
            freshness_ms: None,
            sequence: 0,
            replay: false,
            error,
        }
    }
    pub fn is_live(&self) -> bool {
        self.mode == DataMode::Live
            && self.source != "fixture"
            && self
                .provenance
                .as_ref()
                .map(|p| p.note.as_deref() != Some("fixture; not live"))
                .unwrap_or(false)
    }
    pub fn stale_if_expired(&mut self, now_ms: i64) {
        if self.mode != DataMode::Live {
            return;
        }
        if let (Some(observed), Some(max_age)) = (self.observed_at_ms, self.freshness_ms) {
            if now_ms.saturating_sub(observed) > max_age as i64 {
                self.mode = DataMode::Stale;
            }
        }
    }
}

#[derive(Clone, Debug, Eq, PartialEq)]
pub enum DataError {
    InvalidRequest(String),
    Http { status: u16, message: String },
    Timeout { path: String, timeout_ms: u64 },
    Network(String),
    Parse(String),
    Empty(String),
    InvalidRecord(String),
}
impl std::fmt::Display for DataError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "{self:?}")
    }
}
impl std::error::Error for DataError {}

pub(crate) fn finite(value: f64, field: &str) -> Result<f64, DataError> {
    if value.is_finite() {
        Ok(value)
    } else {
        Err(DataError::InvalidRecord(format!("{field} is not finite")))
    }
}
pub(crate) fn required(value: &str, field: &str) -> Result<(), DataError> {
    if value.trim().is_empty() {
        Err(DataError::InvalidRecord(format!("missing {field}")))
    } else {
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn quote_fixture_preserves_sina_wall_clock_and_epoch_fetch_time() {
        let value: serde_json::Value =
            serde_json::from_str(include_str!("../fixtures/aquote.json")).unwrap();
        let envelope = parse_aquote_json(&value).unwrap();
        assert_eq!(envelope.fetched_at_ms, 1_787_477_700_000);
        assert_eq!(
            envelope.quotes[0].wall_clock_ts.as_deref(),
            Some("2026-08-23 09:35:00")
        );
        assert_eq!(envelope.quotes[0].timestamp_ms, None);
        assert!(envelope.status.is_live());
    }

    #[test]
    fn malformed_records_are_dropped_without_live_claim() {
        let value = json!({"quotes":[{"symbol":"A","price":0,"prevClose":0}], "marketOpen":true, "fetchedAt":10, "source":"tdx"});
        let envelope = parse_aquote_json(&value).unwrap();
        assert!(envelope.quotes.is_empty());
        assert!(!envelope.status.is_live());
    }

    #[test]
    fn replay_clock_is_fixed_and_status_is_not_live() {
        let mut feed = DataFeed::fixture(vec![vec![1_u8], vec![2_u8]], 1000, "fixture.test");
        feed.enter_replay();
        let first = feed.replay_step().unwrap();
        assert_eq!(first.clock_ms, 1500);
        assert_eq!(first.status.mode, DataMode::Replay);
        assert!(!first.status.is_live());
        feed.pause();
        assert!(feed.replay_step().is_some());
    }
}
