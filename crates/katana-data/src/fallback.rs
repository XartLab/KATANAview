use crate::{DataError, DataMode, DataStatus};

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum FallbackState {
    Primary,
    Backup,
    PreviousStale,
    Empty,
}
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub struct FreshnessPolicy {
    pub stale_after_ms: u64,
}
impl FreshnessPolicy {
    pub const QUOTE: Self = Self {
        stale_after_ms: 15_000,
    };
    pub const AMARKET: Self = Self {
        stale_after_ms: 2_000,
    };
    pub const TAPE: Self = Self {
        stale_after_ms: 15_000,
    };
}
#[derive(Clone, Debug, PartialEq)]
pub struct DataResult<T> {
    pub value: Option<T>,
    pub status: DataStatus,
    pub state: FallbackState,
}

#[derive(Clone, Debug, Default, Eq, PartialEq)]
pub struct SnapshotGate {
    last_observed_ms: Option<i64>,
}
impl SnapshotGate {
    pub fn new() -> Self {
        Self::default()
    }
    /// Reject duplicate or out-of-order upstream timestamps during source recovery.
    pub fn accept(&mut self, observed_at_ms: i64) -> bool {
        if self
            .last_observed_ms
            .is_some_and(|last| observed_at_ms <= last)
        {
            return false;
        }
        self.last_observed_ms = Some(observed_at_ms);
        true
    }
    pub fn last_observed_ms(&self) -> Option<i64> {
        self.last_observed_ms
    }
}
impl<T> DataResult<T> {
    pub fn is_empty(&self) -> bool {
        self.value.is_none()
    }
}

/// Primary is preferred. Backup remains explicitly PARTIAL/fixture/etc.; an old snapshot is
/// STALE, and no snapshot becomes ERROR. Errors are retained in the status for diagnostics.
pub fn resolve_fallback<T>(
    primary: Result<(T, DataStatus), DataError>,
    backup: Result<(T, DataStatus), DataError>,
    previous: Option<(T, DataStatus)>,
    now_ms: i64,
    policy: FreshnessPolicy,
) -> DataResult<T> {
    if let Ok((value, mut status)) = primary {
        status.stale_if_expired(now_ms);
        return DataResult {
            value: Some(value),
            status,
            state: FallbackState::Primary,
        };
    }
    if let Ok((value, mut status)) = backup {
        if status.mode == DataMode::Live {
            status.mode = DataMode::Partial;
        }
        return DataResult {
            value: Some(value),
            status,
            state: FallbackState::Backup,
        };
    }
    if let Some((value, mut status)) = previous {
        status.mode = DataMode::Stale;
        status.freshness_ms = Some(policy.stale_after_ms);
        status.error = Some("primary and backup unavailable; showing previous snapshot".into());
        return DataResult {
            value: Some(value),
            status,
            state: FallbackState::PreviousStale,
        };
    }
    DataResult {
        value: None,
        status: DataStatus::error("market-data", "primary and backup unavailable"),
        state: FallbackState::Empty,
    }
}
