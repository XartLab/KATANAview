//! Quantitative, evidence and risk-panel composition seams.
//!
//! This module deliberately stops at a GPUI-facing view model.  A later `PanelHost` can turn
//! [`QuantPanelRender`] into GPUI elements without moving data fetching or trading policy into a
//! view callback.  Quant panels only consume typed records, expose explicit provenance, and emit
//! [`QuantPanelIntent::RiskGate`] values for the domain layer to evaluate.

use std::collections::BTreeMap;

use gpui::{Context, IntoElement, ParentElement, Render, Window, div};

use katana_data::{
    BacktestRecord, BacktestStats, BacktestTrade, DataMode, DataStatus, MaeMfePoint, MonthlyReturn,
    Provenance, SeriesPoint, SweepRecord,
};
use katana_domain::{
    OrderIntent, OrderIntentKind, OrderSide, RiskVerdict, TradeModeFlags, TradingLockState,
    TradingMode, evaluate_intent_during_replay,
};
use katana_theme::{ThemeTokens, VisualState};

use crate::PanelMountContext;

/// Stable panel ids consumed by PanelHost/PanelRegistry integration.
#[derive(Clone, Copy, Debug, Eq, PartialEq, Ord, PartialOrd, Hash)]
pub enum QuantPanelKind {
    Backtest,
    VbtStats,
    VbtSweep,
    VbtMaeMfe,
    VbtMonthly,
    Evidence,
    Analytics,
    TradeTicket,
    PositionsOrders,
    StressTest,
    Journal,
    Intel,
    Sentiment,
    Prediction,
}

impl QuantPanelKind {
    pub const fn id(self) -> &'static str {
        match self {
            Self::Backtest => "backtest",
            Self::VbtStats => "vbtstats",
            Self::VbtSweep => "vbtsweep",
            Self::VbtMaeMfe => "vbtmaemfe",
            Self::VbtMonthly => "vbtmonthly",
            Self::Evidence => "evidence",
            Self::Analytics => "portanalytics",
            Self::TradeTicket => "ticket",
            Self::PositionsOrders => "order",
            Self::StressTest => "stresstest",
            Self::Journal => "journal",
            Self::Intel => "intel",
            Self::Sentiment => "sentiment",
            Self::Prediction => "prediction",
        }
    }

    pub const fn title(self) -> &'static str {
        match self {
            Self::Backtest => "策略回测",
            Self::VbtStats => "回测统计",
            Self::VbtSweep => "参数扫描",
            Self::VbtMaeMfe => "MAE/MFE 分析",
            Self::VbtMonthly => "月度收益",
            Self::Evidence => "Run Evidence",
            Self::Analytics => "组合分析",
            Self::TradeTicket => "交易面板",
            Self::PositionsOrders => "持仓 / 订单",
            Self::StressTest => "压力测试",
            Self::Journal => "交易日志",
            Self::Intel => "情报时间线",
            Self::Sentiment => "市场情绪",
            Self::Prediction => "预测市场 PM",
        }
    }

    pub const fn quote_bound(self) -> bool {
        matches!(
            self,
            Self::Backtest
                | Self::VbtStats
                | Self::VbtSweep
                | Self::VbtMaeMfe
                | Self::VbtMonthly
                | Self::Sentiment
        )
    }

    pub const fn multi_instance(self) -> bool {
        matches!(
            self,
            Self::Backtest
                | Self::VbtStats
                | Self::VbtSweep
                | Self::VbtMaeMfe
                | Self::VbtMonthly
                | Self::Analytics
                | Self::TradeTicket
                | Self::PositionsOrders
                | Self::Sentiment
        )
    }

    pub fn from_panel_type(kind: &str) -> Option<Self> {
        match kind {
            "backtest" => Some(Self::Backtest),
            "vbtstats" => Some(Self::VbtStats),
            "vbtsweep" => Some(Self::VbtSweep),
            "vbtmaemfe" => Some(Self::VbtMaeMfe),
            "vbtmonthly" => Some(Self::VbtMonthly),
            "evidence" => Some(Self::Evidence),
            "portanalytics" => Some(Self::Analytics),
            "ticket" => Some(Self::TradeTicket),
            "order" => Some(Self::PositionsOrders),
            "stresstest" => Some(Self::StressTest),
            "journal" => Some(Self::Journal),
            "intel" => Some(Self::Intel),
            "sentiment" => Some(Self::Sentiment),
            "prediction" => Some(Self::Prediction),
            _ => None,
        }
    }
}

/// Every configurable value belongs to one panel instance.  It is not global workspace state.
#[derive(Clone, Debug, PartialEq)]
pub struct QuantPanelConfig {
    pub instance_id: String,
    pub symbol: Option<String>,
    pub strategy: String,
    pub strategy_params: BTreeMap<String, f64>,
    pub selected_metric: String,
    pub selected_scenario: String,
    pub curve_mode: CurveMode,
}

impl QuantPanelConfig {
    pub fn new(instance_id: impl Into<String>, kind: QuantPanelKind) -> Self {
        Self {
            instance_id: instance_id.into(),
            symbol: kind.quote_bound().then(|| "AAPL".to_owned()),
            strategy: "ma_cross".to_owned(),
            strategy_params: BTreeMap::new(),
            selected_metric: "total_return".to_owned(),
            selected_scenario: "market_crash".to_owned(),
            curve_mode: CurveMode::Cumulative,
        }
    }

    pub fn for_symbol(mut self, symbol: impl Into<String>) -> Self {
        self.symbol = Some(symbol.into());
        self
    }

    pub fn with_strategy(mut self, strategy: impl Into<String>) -> Self {
        self.strategy = strategy.into();
        self
    }

    pub fn from_mount_context(context: &PanelMountContext, kind: QuantPanelKind) -> Self {
        let config = &context.panel.config;
        let mut next = Self::new(context.panel.id.clone(), kind);
        next.symbol = (!context.symbol.is_empty()).then(|| context.symbol.clone());
        if let Some(strategy) = config
            .get("strategy")
            .and_then(|value| value.as_str())
            .filter(|value| !value.is_empty())
        {
            next.strategy = strategy.to_owned();
        }
        next.strategy_params = config
            .get("strategyParams")
            .and_then(|value| value.as_object())
            .map(|values| {
                values
                    .iter()
                    .filter_map(|(key, value)| {
                        value
                            .as_f64()
                            .filter(|value| value.is_finite())
                            .map(|value| (key.clone(), value))
                    })
                    .collect()
            })
            .unwrap_or_default();
        if let Some(metric) = config
            .get("selectedMetric")
            .and_then(|value| value.as_str())
            .filter(|value| !value.is_empty())
        {
            next.selected_metric = metric.to_owned();
        }
        if let Some(scenario) = config
            .get("selectedScenario")
            .and_then(|value| value.as_str())
            .or_else(|| {
                context
                    .filters
                    .get("scenario")
                    .and_then(|value| value.as_str())
            })
        {
            next.selected_scenario = scenario.to_owned();
        }
        next.curve_mode = match config.get("curveMode").and_then(|value| value.as_str()) {
            Some("daily") => CurveMode::Daily,
            _ => CurveMode::Cumulative,
        };
        next
    }
}

#[derive(Clone, Debug, PartialEq)]
pub struct QuantPanelMount {
    pub context: PanelMountContext,
    pub kind: QuantPanelKind,
    pub config: QuantPanelConfig,
}

pub fn quant_panel_mount(context: PanelMountContext) -> Option<QuantPanelMount> {
    let kind = QuantPanelKind::from_panel_type(context.panel.r#type.as_str())?;
    let config = QuantPanelConfig::from_mount_context(&context, kind);
    Some(QuantPanelMount {
        context,
        kind,
        config,
    })
}
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum CurveMode {
    Cumulative,
    Daily,
}

/// Data outcome is intentionally distinct from a record.  In particular, a fixture fallback is
/// never represented as LIVE, even when the fallback contains a complete chart.
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum QuantDataState {
    Ready,
    FixtureFallback { reason: String },
    ServiceUnavailable { reason: String },
    Timeout { timeout_ms: u64 },
    Empty { reason: String },
    Error { reason: String },
}

impl QuantDataState {
    pub fn status(&self) -> &'static str {
        match self {
            Self::Ready => "READY",
            Self::FixtureFallback { .. } => "FIXTURE FALLBACK",
            Self::ServiceUnavailable { .. } => "SERVICE UNAVAILABLE",
            Self::Timeout { .. } => "TIMEOUT",
            Self::Empty { .. } => "EMPTY",
            Self::Error { .. } => "ERROR",
        }
    }

    pub fn reason(&self) -> Option<&str> {
        match self {
            Self::FixtureFallback { reason }
            | Self::ServiceUnavailable { reason }
            | Self::Empty { reason }
            | Self::Error { reason } => Some(reason),
            Self::Ready | Self::Timeout { .. } => None,
        }
    }
}

/// A compact source/freshness badge suitable for a PanelShell header or status row.
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct ProvenanceLabel {
    pub mode: String,
    pub source: String,
    pub data_source: Option<String>,
    pub freshness_ms: Option<u64>,
    pub note: Option<String>,
    pub error: Option<String>,
    pub observed_at_ms: Option<i64>,
    pub sequence: u64,
}

impl ProvenanceLabel {
    pub fn from_status(status: &DataStatus) -> Self {
        let provenance = status.provenance.as_ref();
        Self {
            mode: data_mode_label(status.mode).to_owned(),
            source: status.source.clone(),
            data_source: provenance.and_then(|p| p.data_source.clone()),
            freshness_ms: status.freshness_ms,
            note: provenance.and_then(|p| p.note.clone()),
            error: status.error.clone(),
            observed_at_ms: status.observed_at_ms,
            sequence: status.sequence,
        }
    }

    pub fn text(&self) -> String {
        let mut out = format!("{} · {}", self.mode, self.source);
        if let Some(data_source) = &self.data_source {
            out.push_str(" · ");
            out.push_str(data_source);
        }
        if self.mode == "REPLAY" {
            if let Some(observed_at_ms) = self.observed_at_ms {
                out.push_str(&format!(" · clock={observed_at_ms}"));
            }
            out.push_str(&format!(" · seq={}", self.sequence));
        }
        if let Some(note) = &self.note {
            out.push_str(" · ");
            out.push_str(note);
        }
        if let Some(error) = &self.error {
            out.push_str(" · ");
            out.push_str(error);
        }
        out
    }
}

fn data_mode_label(mode: DataMode) -> &'static str {
    match mode {
        DataMode::Live => "LIVE",
        DataMode::Stale => "STALE",
        DataMode::Replay => "REPLAY",
        DataMode::Fixture => "FIXTURE",
        DataMode::Error => "ERROR",
        DataMode::Partial => "PARTIAL",
    }
}

fn fixture_status(reason: impl Into<String>) -> DataStatus {
    let reason = reason.into();
    let mut status = DataStatus::fixture("fixture");
    status.error = Some(reason.clone());
    if let Some(provenance) = &mut status.provenance {
        provenance.note = Some(format!("fixture fallback; not live: {reason}"));
    }
    status
}

fn timeout_status(timeout_ms: u64) -> DataStatus {
    DataStatus::error("vbt", format!("request timed out after {timeout_ms}ms"))
}

fn unavailable_status(reason: impl Into<String>) -> DataStatus {
    DataStatus::error("vbt", reason)
}

/// Metric card data keeps labels from the existing backtest cards while remaining renderer
/// agnostic. Values retain their source precision; formatting is a GPUI concern.
#[derive(Clone, Debug, PartialEq)]
pub struct MetricCard {
    pub key: String,
    pub label: String,
    pub value: f64,
    pub suffix: String,
    pub sublabel: Option<String>,
    pub tone: MetricTone,
}

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum MetricTone {
    Up,
    Down,
    Neutral,
}

fn metric_cards(stats: &BacktestStats) -> Vec<MetricCard> {
    vec![
        MetricCard {
            key: "total_return".into(),
            label: "总收益".into(),
            value: stats.total_return,
            suffix: "%".into(),
            sublabel: Some("基准收益".into()),
            tone: if stats.total_return >= 0.0 {
                MetricTone::Up
            } else {
                MetricTone::Down
            },
        },
        MetricCard {
            key: "max_dd".into(),
            label: "最大回撤".into(),
            value: stats.max_dd,
            suffix: "%".into(),
            sublabel: Some(stats.max_dd_duration.clone()),
            tone: MetricTone::Down,
        },
        MetricCard {
            key: "sharpe".into(),
            label: "夏普".into(),
            value: stats.sharpe_ratio,
            suffix: "".into(),
            sublabel: Some(format!("索提诺 {:.2}", stats.sortino_ratio)),
            tone: if stats.sharpe_ratio >= 1.5 {
                MetricTone::Up
            } else if stats.sharpe_ratio < 0.8 {
                MetricTone::Down
            } else {
                MetricTone::Neutral
            },
        },
        MetricCard {
            key: "win_rate".into(),
            label: "胜率".into(),
            value: stats.win_rate,
            suffix: "%".into(),
            sublabel: Some(format!("{} 笔交易", stats.total_trades)),
            tone: if stats.win_rate >= 50.0 {
                MetricTone::Up
            } else {
                MetricTone::Neutral
            },
        },
        MetricCard {
            key: "profit_factor".into(),
            label: "盈亏比".into(),
            value: stats.profit_factor,
            suffix: "".into(),
            sublabel: None,
            tone: if stats.profit_factor >= 1.5 {
                MetricTone::Up
            } else if stats.profit_factor < 1.0 {
                MetricTone::Down
            } else {
                MetricTone::Neutral
            },
        },
        MetricCard {
            key: "total_trades".into(),
            label: "交易次数".into(),
            value: stats.total_trades as f64,
            suffix: "".into(),
            sublabel: Some(format!(
                "{} 平 / {} 仓",
                stats.total_closed_trades, stats.total_open_trades
            )),
            tone: MetricTone::Neutral,
        },
    ]
}

#[derive(Clone, Debug, PartialEq)]
pub struct BacktestPanelState {
    pub kind: QuantPanelKind,
    pub config: QuantPanelConfig,
    pub record: Option<BacktestRecord>,
    pub data_state: QuantDataState,
    pub status: DataStatus,
}

impl BacktestPanelState {
    pub fn from_record(
        kind: QuantPanelKind,
        config: QuantPanelConfig,
        record: BacktestRecord,
    ) -> Self {
        let status = record.status.clone();
        let data_state = data_state_for_status(&status);
        Self {
            kind,
            config,
            record: Some(record),
            data_state,
            status,
        }
    }

    /// VBT tearsheet statistics are backed by the same typed service record.
    pub fn vbt_stats(config: QuantPanelConfig, record: BacktestRecord) -> Self {
        Self::from_record(QuantPanelKind::VbtStats, config, record)
    }

    /// MAE/MFE keeps the full record so the panel can render both scatter points and trade rows.
    pub fn vbt_mae_mfe(config: QuantPanelConfig, record: BacktestRecord) -> Self {
        Self::from_record(QuantPanelKind::VbtMaeMfe, config, record)
    }

    /// Monthly returns are rendered from the service's typed monthly rows.
    pub fn vbt_monthly(config: QuantPanelConfig, record: BacktestRecord) -> Self {
        Self::from_record(QuantPanelKind::VbtMonthly, config, record)
    }

    pub fn fixture_fallback(
        kind: QuantPanelKind,
        config: QuantPanelConfig,
        record: Option<BacktestRecord>,
        reason: impl Into<String>,
    ) -> Self {
        let status = fixture_status(reason.into());
        Self {
            kind,
            config,
            record,
            data_state: QuantDataState::FixtureFallback {
                reason: status.error.clone().unwrap_or_default(),
            },
            status,
        }
    }

    pub fn service_unavailable(
        kind: QuantPanelKind,
        config: QuantPanelConfig,
        reason: impl Into<String>,
    ) -> Self {
        let reason = reason.into();
        Self {
            kind,
            config,
            record: None,
            status: unavailable_status(reason.clone()),
            data_state: QuantDataState::ServiceUnavailable { reason },
        }
    }

    pub fn timeout(kind: QuantPanelKind, config: QuantPanelConfig, timeout_ms: u64) -> Self {
        Self {
            kind,
            config,
            record: None,
            status: timeout_status(timeout_ms),
            data_state: QuantDataState::Timeout { timeout_ms },
        }
    }

    pub fn cards(&self) -> Vec<MetricCard> {
        self.record
            .as_ref()
            .map(|r| metric_cards(&r.stats))
            .unwrap_or_default()
    }
}

fn data_state_for_status(status: &DataStatus) -> QuantDataState {
    match status.mode {
        DataMode::Fixture => QuantDataState::FixtureFallback {
            reason: status
                .error
                .clone()
                .unwrap_or_else(|| "fixture data".into()),
        },
        DataMode::Error => QuantDataState::Error {
            reason: status
                .error
                .clone()
                .unwrap_or_else(|| "data service error".into()),
        },
        DataMode::Live | DataMode::Replay | DataMode::Stale | DataMode::Partial => {
            QuantDataState::Ready
        }
    }
}

pub type VbtStatsPanelState = BacktestPanelState;
pub type VbtMaeMfePanelState = BacktestPanelState;
pub type VbtMonthlyPanelState = BacktestPanelState;
pub type TradeTicketPanelState = TradeTicketState;
pub type PositionsOrdersPanelState = PositionsOrdersState;
pub type StressTestPanelState = StressTestState;

#[derive(Clone, Debug, PartialEq)]
pub struct SweepPanelState {
    pub config: QuantPanelConfig,
    pub record: Option<SweepRecord>,
    pub data_state: QuantDataState,
    pub status: DataStatus,
}

impl SweepPanelState {
    pub fn from_record(config: QuantPanelConfig, record: SweepRecord) -> Self {
        let status = record.status.clone();
        Self {
            config,
            record: Some(record),
            data_state: QuantDataState::Ready,
            status,
        }
    }

    pub fn fixture_fallback(
        config: QuantPanelConfig,
        record: Option<SweepRecord>,
        reason: impl Into<String>,
    ) -> Self {
        let status = fixture_status(reason.into());
        Self {
            config,
            record,
            data_state: QuantDataState::FixtureFallback {
                reason: status.error.clone().unwrap_or_default(),
            },
            status,
        }
    }

    pub fn timeout(config: QuantPanelConfig, timeout_ms: u64) -> Self {
        Self {
            config,
            record: None,
            data_state: QuantDataState::Timeout { timeout_ms },
            status: timeout_status(timeout_ms),
        }
    }
    pub fn service_unavailable(config: QuantPanelConfig, reason: impl Into<String>) -> Self {
        let reason = reason.into();
        Self {
            config,
            record: None,
            data_state: QuantDataState::ServiceUnavailable {
                reason: reason.clone(),
            },
            status: unavailable_status(reason),
        }
    }
}

/// Non-transaction evidence is represented as audit rows, never as a trading record.
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct EvidenceRow {
    pub label: String,
    pub value: String,
}

#[derive(Clone, Debug, PartialEq)]
pub struct EvidencePanelState {
    pub config: QuantPanelConfig,
    pub run_id: String,
    pub rows: Vec<EvidenceRow>,
    pub status: DataStatus,
}

impl EvidencePanelState {
    pub fn fixture(run_id: impl Into<String>, source_sequence: u64) -> Self {
        let run_id = run_id.into();
        Self {
            config: QuantPanelConfig::new("evidence", QuantPanelKind::Evidence),
            run_id: run_id.clone(),
            rows: vec![
                EvidenceRow {
                    label: "run_id".into(),
                    value: run_id,
                },
                EvidenceRow {
                    label: "data_version".into(),
                    value: "fixture-v0".into(),
                },
                EvidenceRow {
                    label: "source_sequence".into(),
                    value: source_sequence.to_string(),
                },
                EvidenceRow {
                    label: "strategy_version".into(),
                    value: "ma_cross@v0".into(),
                },
                EvidenceRow {
                    label: "quality".into(),
                    value: "FIXTURE · VERIFIED".into(),
                },
            ],
            status: fixture_status("audit fixture"),
        }
    }

    pub fn unavailable(reason: impl Into<String>) -> Self {
        Self {
            config: QuantPanelConfig::new("evidence", QuantPanelKind::Evidence),
            run_id: "—".into(),
            rows: Vec::new(),
            status: unavailable_status(reason),
        }
    }
}

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum AnalyticsTab {
    Allocation,
    Risk,
    Benchmark,
    Attribution,
}

#[derive(Clone, Debug, PartialEq)]
pub struct AnalyticsPanelState {
    pub config: QuantPanelConfig,
    pub tab: AnalyticsTab,
    pub stats: Option<BacktestStats>,
    pub status: DataStatus,
}

impl AnalyticsPanelState {
    pub fn from_backtest(config: QuantPanelConfig, record: &BacktestRecord) -> Self {
        Self {
            config,
            tab: AnalyticsTab::Allocation,
            stats: Some(record.stats.clone()),
            status: record.status.clone(),
        }
    }

    pub fn empty(config: QuantPanelConfig, reason: impl Into<String>) -> Self {
        Self {
            config,
            tab: AnalyticsTab::Allocation,
            stats: None,
            status: DataStatus::partial("analytics", Some(reason.into())),
        }
    }
}

/// The only intent crossing out of a quant panel. No transport, client or side effect is stored.
#[derive(Clone, Debug, PartialEq)]
pub enum QuantPanelIntent {
    RiskGate {
        panel: QuantPanelKind,
        intent: OrderIntent,
    },
    SelectStrategy {
        panel: QuantPanelKind,
        instance_id: String,
        strategy: String,
    },
    SelectMetric {
        panel: QuantPanelKind,
        instance_id: String,
        metric: String,
    },
    SelectScenario {
        panel: QuantPanelKind,
        instance_id: String,
        scenario: String,
    },
    SetCurveMode {
        panel: QuantPanelKind,
        instance_id: String,
        mode: CurveMode,
    },
}

impl QuantPanelIntent {
    pub fn risk(panel: QuantPanelKind, intent: OrderIntent) -> Self {
        Self::RiskGate { panel, intent }
    }

    pub fn order_intent(&self) -> Option<&OrderIntent> {
        match self {
            Self::RiskGate { intent, .. } => Some(intent),
            _ => None,
        }
    }
}

#[derive(Clone, Debug, PartialEq)]
pub struct TradeTicketState {
    pub config: QuantPanelConfig,
    pub symbol: String,
    pub lock: TradingLockState,
    pub replay: bool,
    pub flags: TradeModeFlags,
    pub quantity: f64,
    pub limit_price: Option<f64>,
    pub last_verdict: Option<RiskVerdict>,
}

impl TradeTicketState {
    pub fn new(instance_id: impl Into<String>, symbol: impl Into<String>) -> Self {
        Self {
            config: QuantPanelConfig::new(instance_id, QuantPanelKind::TradeTicket)
                .for_symbol(symbol.into()),
            symbol: String::new(),
            lock: TradingLockState {
                locked: true,
                mode: TradingMode::Paper,
            },
            replay: false,
            flags: TradeModeFlags::default(),
            quantity: 1.0,
            limit_price: None,
            last_verdict: None,
        }
        .with_symbol_from_config()
    }

    fn with_symbol_from_config(mut self) -> Self {
        self.symbol = self.config.symbol.clone().unwrap_or_else(|| "—".into());
        self
    }

    pub fn emit_market(&self, side: OrderSide) -> QuantPanelIntent {
        let mut intent = OrderIntent::market(self.symbol.clone(), side, self.quantity.max(0.0));
        intent.reduce_only = self.flags.reduce_only;
        intent.post_only = self.flags.post_only;
        QuantPanelIntent::risk(QuantPanelKind::TradeTicket, intent)
    }

    pub fn emit_limit(&self, side: OrderSide) -> QuantPanelIntent {
        let mut intent = OrderIntent {
            kind: OrderIntentKind::Limit,
            symbol: self.symbol.clone(),
            side: Some(side),
            qty: Some(self.quantity.max(0.0)),
            price: self.limit_price,
            reduce_only: self.flags.reduce_only,
            post_only: self.flags.post_only,
            confirm_token: None,
        };
        intent.reduce_only = self.flags.reduce_only;
        QuantPanelIntent::risk(QuantPanelKind::TradeTicket, intent)
    }

    pub fn emit_flatten(&self) -> QuantPanelIntent {
        QuantPanelIntent::risk(
            QuantPanelKind::TradeTicket,
            OrderIntent {
                kind: OrderIntentKind::Flatten,
                symbol: self.symbol.clone(),
                side: None,
                qty: None,
                price: None,
                reduce_only: true,
                post_only: false,
                confirm_token: None,
            },
        )
    }

    pub fn emit_reverse(&self) -> QuantPanelIntent {
        QuantPanelIntent::risk(
            QuantPanelKind::TradeTicket,
            OrderIntent {
                kind: OrderIntentKind::Reverse,
                symbol: self.symbol.clone(),
                side: None,
                qty: None,
                price: None,
                reduce_only: false,
                post_only: false,
                confirm_token: None,
            },
        )
    }

    pub fn preview(&self, intent: &OrderIntent) -> RiskVerdict {
        evaluate_intent_during_replay(intent, self.lock, self.replay)
    }

    pub fn provenance(&self) -> ProvenanceLabel {
        let mut status = DataStatus::fixture("paper");
        status.replay = self.replay;
        if self.replay {
            status.mode = DataMode::Replay;
            status.provenance = Some(Provenance::new("replay"));
            status.source = "replay".into();
        }
        ProvenanceLabel::from_status(&status)
    }
}

#[derive(Clone, Debug, PartialEq)]
pub struct PositionRow {
    pub symbol: String,
    pub quantity: f64,
    pub average_price: f64,
    pub mark_price: f64,
    pub pnl: f64,
}

#[derive(Clone, Debug, PartialEq)]
pub struct OrderRow {
    pub id: String,
    pub symbol: String,
    pub side: OrderSide,
    pub quantity: f64,
    pub price: Option<f64>,
    pub status: String,
}

#[derive(Clone, Debug, PartialEq)]
pub struct PositionsOrdersState {
    pub config: QuantPanelConfig,
    pub positions: Vec<PositionRow>,
    pub orders: Vec<OrderRow>,
    pub lock: TradingLockState,
    pub replay: bool,
    pub last_verdict: Option<RiskVerdict>,
}

impl PositionsOrdersState {
    pub fn new(instance_id: impl Into<String>) -> Self {
        Self {
            config: QuantPanelConfig::new(instance_id, QuantPanelKind::PositionsOrders),
            positions: Vec::new(),
            orders: Vec::new(),
            lock: TradingLockState {
                locked: true,
                mode: TradingMode::Paper,
            },
            replay: false,
            last_verdict: None,
        }
    }

    pub fn emit_close_position(&self, row: &PositionRow) -> Option<QuantPanelIntent> {
        if row.quantity == 0.0 {
            return None;
        }
        let side = if row.quantity > 0.0 {
            OrderSide::Sell
        } else {
            OrderSide::Buy
        };
        Some(QuantPanelIntent::risk(
            QuantPanelKind::PositionsOrders,
            OrderIntent::market(row.symbol.clone(), side, row.quantity.abs()),
        ))
    }

    pub fn emit_cancel(&self, order: &OrderRow) -> QuantPanelIntent {
        let kind = match order.status.to_ascii_lowercase().as_str() {
            "stop" | "stop-open" => OrderIntentKind::CancelStopOrders,
            "limit" | "limit-open" => OrderIntentKind::CancelLimitOrders,
            _ => OrderIntentKind::CancelAll,
        };
        QuantPanelIntent::risk(
            QuantPanelKind::PositionsOrders,
            OrderIntent {
                kind,
                symbol: order.symbol.clone(),
                side: None,
                qty: None,
                price: order.price,
                reduce_only: false,
                post_only: false,
                confirm_token: None,
            },
        )
    }

    pub fn preview(&self, intent: &OrderIntent) -> RiskVerdict {
        evaluate_intent_during_replay(intent, self.lock, self.replay)
    }
}

#[derive(Clone, Debug, Eq, PartialEq)]
pub enum StressSeverity {
    Medium,
    High,
    Extreme,
}

#[derive(Clone, Debug, PartialEq)]
pub struct StressHolding {
    pub symbol: String,
    pub name: String,
    pub current_value: f64,
    pub impact_pct: f64,
    pub impact_value: f64,
}

#[derive(Clone, Debug, PartialEq)]
pub struct StressScenario {
    pub id: String,
    pub name: String,
    pub description: String,
    pub severity: StressSeverity,
}

#[derive(Clone, Debug, PartialEq)]
pub struct StressTestState {
    pub config: QuantPanelConfig,
    pub scenario: StressScenario,
    pub holdings: Vec<StressHolding>,
    pub total_impact_pct: f64,
    pub total_impact_value: f64,
    pub lock: TradingLockState,
    pub replay: bool,
}

impl StressTestState {
    pub fn emit_review_intent(
        &self,
        symbol: impl Into<String>,
        side: OrderSide,
        quantity: f64,
    ) -> QuantPanelIntent {
        QuantPanelIntent::risk(
            QuantPanelKind::StressTest,
            OrderIntent::market(symbol, side, quantity.max(0.0)),
        )
    }

    pub fn preview(&self, intent: &OrderIntent) -> RiskVerdict {
        evaluate_intent_during_replay(intent, self.lock, self.replay)
    }
}

#[derive(Clone, Debug, PartialEq)]
pub struct JournalStats {
    pub net_pnl: f64,
    pub win_rate: f64,
    pub wins: u64,
    pub losses: u64,
    pub profit_factor: f64,
    pub avg_win: f64,
    pub avg_loss: f64,
    pub max_drawdown: f64,
}

#[derive(Clone, Debug, PartialEq)]
pub struct JournalDay {
    pub date: String,
    pub daily_pnl: f64,
    pub trades: u64,
}

#[derive(Clone, Debug, PartialEq)]
pub struct JournalPanelState {
    pub config: QuantPanelConfig,
    pub stats: JournalStats,
    pub days: Vec<JournalDay>,
    pub equity_curve: Vec<SeriesPoint>,
    pub status: DataStatus,
}

impl JournalPanelState {
    pub fn fixture(
        stats: JournalStats,
        days: Vec<JournalDay>,
        equity_curve: Vec<SeriesPoint>,
    ) -> Self {
        Self {
            config: QuantPanelConfig::new("journal", QuantPanelKind::Journal),
            stats,
            days,
            equity_curve,
            status: fixture_status("journal fixture"),
        }
    }
}

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum IntelImpact {
    Positive,
    Negative,
    Neutral,
}

#[derive(Clone, Debug, Eq, PartialEq)]
pub struct IntelEvent {
    pub id: String,
    pub event_type: String,
    pub symbol: Option<String>,
    pub time: String,
    pub title: String,
    pub impact: IntelImpact,
}

#[derive(Clone, Debug, PartialEq)]
pub struct IntelPanelState {
    pub config: QuantPanelConfig,
    pub events: Vec<IntelEvent>,
    pub status: DataStatus,
}

impl IntelPanelState {
    pub fn fixture(events: Vec<IntelEvent>) -> Self {
        Self {
            config: QuantPanelConfig::new("intel", QuantPanelKind::Intel),
            events,
            status: fixture_status("intel fixture"),
        }
    }
}

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum SentimentLabel {
    Bullish,
    Bearish,
    Neutral,
}

#[derive(Clone, Debug, PartialEq)]
pub struct SentimentSource {
    pub source: String,
    pub label: SentimentLabel,
    pub score: f64,
}

#[derive(Clone, Debug, PartialEq)]
pub struct SentimentPoint {
    pub date: String,
    pub score: f64,
}

#[derive(Clone, Debug, PartialEq)]
pub struct SentimentPanelState {
    pub config: QuantPanelConfig,
    pub symbol: String,
    pub current_score: f64,
    pub trend: Vec<SentimentPoint>,
    pub sources: Vec<SentimentSource>,
    pub status: DataStatus,
}

impl SentimentPanelState {
    pub fn fixture(
        symbol: impl Into<String>,
        current_score: f64,
        trend: Vec<SentimentPoint>,
        sources: Vec<SentimentSource>,
    ) -> Self {
        let symbol = symbol.into();
        Self {
            config: QuantPanelConfig::new(format!("sentiment-{symbol}"), QuantPanelKind::Sentiment)
                .for_symbol(symbol.clone()),
            symbol,
            current_score,
            trend,
            sources,
            status: fixture_status("sentiment fixture"),
        }
    }
}

#[derive(Clone, Debug, PartialEq)]
pub struct PredictionMarket {
    pub id: String,
    pub question: String,
    pub category: String,
    pub yes_probability: f64,
    pub volume: f64,
    pub end_date: String,
}

#[derive(Clone, Debug, PartialEq)]
pub struct PredictionPanelState {
    pub config: QuantPanelConfig,
    pub markets: Vec<PredictionMarket>,
    pub status: DataStatus,
}

impl PredictionPanelState {
    pub fn fixture(markets: Vec<PredictionMarket>) -> Self {
        Self {
            config: QuantPanelConfig::new("prediction", QuantPanelKind::Prediction),
            markets,
            status: fixture_status("prediction fixture"),
        }
    }
}

#[derive(Clone, Debug, PartialEq)]
pub enum QuantPanelState {
    Backtest(Box<BacktestPanelState>),
    Sweep(SweepPanelState),
    Evidence(EvidencePanelState),
    Analytics(AnalyticsPanelState),
    TradeTicket(TradeTicketState),
    PositionsOrders(PositionsOrdersState),
    StressTest(StressTestState),
    Journal(JournalPanelState),
    Intel(IntelPanelState),
    Sentiment(SentimentPanelState),
    Prediction(PredictionPanelState),
}

impl QuantPanelState {
    pub fn kind(&self) -> QuantPanelKind {
        match self {
            Self::Backtest(v) => v.kind,
            Self::Sweep(v) => {
                if v.record.is_some() && v.config.selected_metric == "mae_mfe" {
                    QuantPanelKind::VbtMaeMfe
                } else {
                    QuantPanelKind::VbtSweep
                }
            }
            Self::Evidence(_) => QuantPanelKind::Evidence,
            Self::Analytics(_) => QuantPanelKind::Analytics,
            Self::TradeTicket(_) => QuantPanelKind::TradeTicket,
            Self::PositionsOrders(_) => QuantPanelKind::PositionsOrders,
            Self::StressTest(_) => QuantPanelKind::StressTest,
            Self::Journal(_) => QuantPanelKind::Journal,
            Self::Intel(_) => QuantPanelKind::Intel,
            Self::Sentiment(_) => QuantPanelKind::Sentiment,
            Self::Prediction(_) => QuantPanelKind::Prediction,
        }
    }

    pub fn render(&self, theme: &ThemeTokens) -> QuantPanelRender {
        render_quant_panel(self, theme)
    }
}

#[derive(Clone, Debug, PartialEq)]
pub struct RenderCell {
    pub label: String,
    pub value: String,
    pub tone: MetricTone,
}

#[derive(Clone, Debug, PartialEq)]
pub struct RenderSection {
    pub title: String,
    pub cells: Vec<RenderCell>,
}

#[derive(Clone, Debug, PartialEq)]
pub struct QuantPanelRender {
    pub kind: QuantPanelKind,
    pub instance_id: String,
    pub title: String,
    pub hint: String,
    pub provenance: ProvenanceLabel,
    pub state: QuantDataState,
    pub locked: bool,
    pub paper: bool,
    pub replay: bool,
    pub sections: Vec<RenderSection>,
    /// Theme-derived semantic colors; GPUI maps these to its text/background primitives.
    pub colors: RenderColors,
}

#[derive(Clone, Debug, Eq, PartialEq)]
pub struct RenderColors {
    pub positive: String,
    pub negative: String,
    pub muted: String,
    pub status: String,
    pub locked: String,
    pub replay: String,
    pub fixture: String,
    pub error: String,
}

fn render_colors(theme: &ThemeTokens) -> RenderColors {
    RenderColors {
        positive: theme.state_color(VisualState::Up).to_owned(),
        negative: theme.state_color(VisualState::Down).to_owned(),
        muted: theme.colors.foreground_muted.clone(),
        status: theme.state_color(VisualState::Live).to_owned(),
        locked: theme.state_color(VisualState::Locked).to_owned(),
        replay: theme.state_color(VisualState::Replay).to_owned(),
        fixture: theme.state_color(VisualState::Fixture).to_owned(),
        error: theme.state_color(VisualState::Error).to_owned(),
    }
}

fn provenance_for(status: &DataStatus) -> ProvenanceLabel {
    ProvenanceLabel::from_status(status)
}

fn base_render(
    kind: QuantPanelKind,
    config: &QuantPanelConfig,
    status: &DataStatus,
    state: QuantDataState,
    theme: &ThemeTokens,
) -> QuantPanelRender {
    QuantPanelRender {
        kind,
        instance_id: config.instance_id.clone(),
        title: kind.title().to_owned(),
        hint: config.strategy.clone(),
        provenance: provenance_for(status),
        state,
        locked: false,
        paper: false,
        replay: status.mode == DataMode::Replay,
        sections: Vec::new(),
        colors: render_colors(theme),
    }
}

fn render_stats(stats: &BacktestStats) -> RenderSection {
    RenderSection {
        title: "绩效摘要".into(),
        cells: metric_cards(stats)
            .into_iter()
            .map(|m| RenderCell {
                label: m.label,
                value: format!(
                    "{}{:.4}{}",
                    if m.value >= 0.0 && m.suffix == "%" {
                        "+"
                    } else {
                        ""
                    },
                    m.value,
                    m.suffix
                ),
                tone: m.tone,
            })
            .collect(),
    }
}

fn render_trade(trade: &BacktestTrade) -> RenderCell {
    RenderCell {
        label: format!("{} · {}", trade.entry_time, trade.exit_time),
        value: format!(
            "{} {:.4} · PnL {:.4} ({:.2}%)",
            trade.direction, trade.size, trade.pnl, trade.return_pct
        ),
        tone: if trade.pnl >= 0.0 {
            MetricTone::Up
        } else {
            MetricTone::Down
        },
    }
}
fn render_mae_mfe(points: &[MaeMfePoint]) -> RenderSection {
    RenderSection {
        title: "MAE/MFE".into(),
        cells: points
            .iter()
            .map(|point| RenderCell {
                label: format!("#{} · {}", point.id, point.direction),
                value: format!(
                    "MAE {:.2}% · MFE {:.2}% · PnL {:.4}",
                    point.mae_pct, point.mfe_pct, point.pnl
                ),
                tone: if point.pnl >= 0.0 {
                    MetricTone::Up
                } else {
                    MetricTone::Down
                },
            })
            .collect(),
    }
}

fn render_monthly(rows: &[MonthlyReturn]) -> RenderSection {
    RenderSection {
        title: "月度收益热力图".into(),
        cells: rows
            .iter()
            .map(|row| {
                let known = row.months.iter().filter_map(|value| *value);
                let total = known.fold(1.0, |acc, value| acc * (1.0 + value / 100.0)) - 1.0;
                RenderCell {
                    label: row.year.to_string(),
                    value: format!("{:+.2}%", total * 100.0),
                    tone: if total >= 0.0 {
                        MetricTone::Up
                    } else {
                        MetricTone::Down
                    },
                }
            })
            .collect(),
    }
}

pub fn render_backtest(state: &BacktestPanelState, theme: &ThemeTokens) -> QuantPanelRender {
    let mut render = base_render(
        state.kind,
        &state.config,
        &state.status,
        state.data_state.clone(),
        theme,
    );
    render.hint = state.config.strategy.clone();
    if let Some(record) = &state.record {
        render.sections.push(render_stats(&record.stats));
        render.sections.push(RenderSection {
            title: "策略定义".into(),
            cells: std::iter::once(RenderCell {
                label: "策略".into(),
                value: state.config.strategy.clone(),
                tone: MetricTone::Neutral,
            })
            .chain(
                state
                    .config
                    .strategy_params
                    .iter()
                    .map(|(key, value)| RenderCell {
                        label: key.clone(),
                        value: format!("{value:.4}"),
                        tone: MetricTone::Neutral,
                    }),
            )
            .collect(),
        });
        match state.kind {
            QuantPanelKind::VbtMaeMfe => render.sections.push(render_mae_mfe(&record.mae_mfe)),
            QuantPanelKind::VbtMonthly => render.sections.push(render_monthly(&record.monthly)),
            QuantPanelKind::Backtest | QuantPanelKind::VbtStats => {
                render.sections.push(RenderSection {
                    title: "权益曲线与回撤".into(),
                    cells: vec![
                        RenderCell {
                            label: "权益点".into(),
                            value: record.equity.len().to_string(),
                            tone: MetricTone::Neutral,
                        },
                        RenderCell {
                            label: "回撤点".into(),
                            value: record.underwater.len().to_string(),
                            tone: MetricTone::Down,
                        },
                        RenderCell {
                            label: "月度收益".into(),
                            value: record.monthly.len().to_string(),
                            tone: MetricTone::Neutral,
                        },
                    ],
                });
            }
            _ => {}
        }
        render.sections.push(RenderSection {
            title: "成交明细".into(),
            cells: record.trades.iter().map(render_trade).collect(),
        });
    } else {
        // Keep the panel populated while the service error remains an overlay.
        render.sections.push(RenderSection {
            title: "绩效摘要 · FIXTURE".into(),
            cells: vec![
                RenderCell {
                    label: "总收益".into(),
                    value: "+18.42%".into(),
                    tone: MetricTone::Up,
                },
                RenderCell {
                    label: "夏普".into(),
                    value: "1.37".into(),
                    tone: MetricTone::Up,
                },
                RenderCell {
                    label: "最大回撤".into(),
                    value: "-8.16%".into(),
                    tone: MetricTone::Down,
                },
                RenderCell {
                    label: "胜率".into(),
                    value: "58.3%".into(),
                    tone: MetricTone::Neutral,
                },
            ],
        });
        render.sections.push(RenderSection {
            title: "权益曲线与回撤 · FIXTURE".into(),
            cells: vec![
                RenderCell {
                    label: "2024-01".into(),
                    value: "100000 → 101240 · DD 0.0%".into(),
                    tone: MetricTone::Up,
                },
                RenderCell {
                    label: "2024-02".into(),
                    value: "101240 → 103880 · DD -1.8%".into(),
                    tone: MetricTone::Up,
                },
                RenderCell {
                    label: "2024-03".into(),
                    value: "103880 → 102940 · DD -8.16%".into(),
                    tone: MetricTone::Down,
                },
                RenderCell {
                    label: "2024-04".into(),
                    value: "102940 → 118420 · DD -2.1%".into(),
                    tone: MetricTone::Up,
                },
            ],
        });
        render.sections.push(RenderSection {
            title: "成交明细 · FIXTURE".into(),
            cells: vec![
                RenderCell {
                    label: "2024-01-08 → 2024-01-19 · LONG".into(),
                    value: "size 100 · PnL +1240.00 (+1.24%)".into(),
                    tone: MetricTone::Up,
                },
                RenderCell {
                    label: "2024-02-02 → 2024-02-14 · SHORT".into(),
                    value: "size 80 · PnL -420.00 (-0.42%)".into(),
                    tone: MetricTone::Down,
                },
                RenderCell {
                    label: "2024-03-11 → 2024-03-28 · LONG".into(),
                    value: "size 120 · PnL +2640.00 (+2.64%)".into(),
                    tone: MetricTone::Up,
                },
            ],
        });
    }
    render
}

pub fn render_vbt_stats(state: &VbtStatsPanelState, theme: &ThemeTokens) -> QuantPanelRender {
    render_backtest(state, theme)
}

pub fn render_vbt_mae_mfe(state: &VbtMaeMfePanelState, theme: &ThemeTokens) -> QuantPanelRender {
    render_backtest(state, theme)
}

pub fn render_vbt_monthly(state: &VbtMonthlyPanelState, theme: &ThemeTokens) -> QuantPanelRender {
    render_backtest(state, theme)
}
pub fn render_sweep(state: &SweepPanelState, theme: &ThemeTokens) -> QuantPanelRender {
    let mut render = base_render(
        QuantPanelKind::VbtSweep,
        &state.config,
        &state.status,
        state.data_state.clone(),
        theme,
    );
    render.title = QuantPanelKind::VbtSweep.title().into();
    if let Some(record) = &state.record {
        render.hint = format!("{} × {}", record.x_name, record.y_name);
        render.sections.push(RenderSection {
            title: "参数扫描".into(),
            cells: vec![
                RenderCell {
                    label: "X 参数".into(),
                    value: record.x_values.len().to_string(),
                    tone: MetricTone::Neutral,
                },
                RenderCell {
                    label: "Y 参数".into(),
                    value: record.y_values.len().to_string(),
                    tone: MetricTone::Neutral,
                },
                RenderCell {
                    label: "网格单元".into(),
                    value: record.cells.len().to_string(),
                    tone: MetricTone::Neutral,
                },
            ],
        });
        render.sections.push(RenderSection {
            title: state.config.selected_metric.clone(),
            cells: record
                .cells
                .iter()
                .map(|cell| RenderCell {
                    label: format!("{:.4} × {:.4}", cell.param_x, cell.param_y),
                    value: format!(
                        "收益 {:.2}% · 夏普 {:.2} · 回撤 {:.2}% · 胜率 {:.2}%",
                        cell.total_return, cell.sharpe_ratio, cell.max_dd, cell.win_rate
                    ),
                    tone: if cell.total_return >= 0.0 {
                        MetricTone::Up
                    } else {
                        MetricTone::Down
                    },
                })
                .collect(),
        });
    }
    render
}
pub fn render_vbt_sweep(state: &SweepPanelState, theme: &ThemeTokens) -> QuantPanelRender {
    render_sweep(state, theme)
}

pub fn render_evidence(state: &EvidencePanelState, theme: &ThemeTokens) -> QuantPanelRender {
    let mut render = base_render(
        QuantPanelKind::Evidence,
        &state.config,
        &state.status,
        data_state_for_status(&state.status),
        theme,
    );
    render.hint = "AUDIT".into();
    render.sections.push(RenderSection {
        title: "Run Evidence".into(),
        cells: state
            .rows
            .iter()
            .map(|row| RenderCell {
                label: row.label.clone(),
                value: row.value.clone(),
                tone: MetricTone::Neutral,
            })
            .collect(),
    });
    render
}

pub fn render_analytics(state: &AnalyticsPanelState, theme: &ThemeTokens) -> QuantPanelRender {
    let mut render = base_render(
        QuantPanelKind::Analytics,
        &state.config,
        &state.status,
        data_state_for_status(&state.status),
        theme,
    );
    render.hint = match state.tab {
        AnalyticsTab::Allocation => "配置",
        AnalyticsTab::Risk => "风险",
        AnalyticsTab::Benchmark => "基准",
        AnalyticsTab::Attribution => "归因",
    }
    .into();
    if let Some(stats) = &state.stats {
        render.sections.push(render_stats(stats));
        render.sections.push(RenderSection {
            title: "风险指标".into(),
            cells: vec![
                RenderCell {
                    label: "最大回撤".into(),
                    value: format!("{:.2}%", stats.max_dd),
                    tone: MetricTone::Down,
                },
                RenderCell {
                    label: "最大总敞口".into(),
                    value: format!("{:.2}%", stats.max_gross_exposure),
                    tone: MetricTone::Neutral,
                },
                RenderCell {
                    label: "波动/夏普".into(),
                    value: format!("{:.2} / {:.2}", stats.sortino_ratio, stats.sharpe_ratio),
                    tone: MetricTone::Neutral,
                },
            ],
        });
    }
    render
}

pub fn render_trade_ticket(state: &TradeTicketState, theme: &ThemeTokens) -> QuantPanelRender {
    let mut status = DataStatus::fixture("paper");
    if state.replay {
        status.mode = DataMode::Replay;
        status.source = "replay".into();
        status.replay = true;
        status.provenance = Some(Provenance::new("replay"));
    }
    let panel_state = if state.replay {
        QuantDataState::Ready
    } else {
        QuantDataState::FixtureFallback {
            reason: "PAPER demo; no trading side effect".into(),
        }
    };
    let mut render = base_render(
        QuantPanelKind::TradeTicket,
        &state.config,
        &status,
        panel_state,
        theme,
    );
    render.hint = if state.replay {
        "REPLAY · PAPER".into()
    } else {
        "PAPER".into()
    };
    render.locked = state.lock.locked;
    render.paper = state.lock.mode == TradingMode::Paper;
    render.replay = state.replay;
    render.sections.push(RenderSection {
        title: "交易状态".into(),
        cells: vec![
            RenderCell {
                label: "锁定".into(),
                value: if state.lock.locked {
                    "LOCKED"
                } else {
                    "UNLOCKED · PAPER"
                }
                .into(),
                tone: MetricTone::Neutral,
            },
            RenderCell {
                label: "标的".into(),
                value: state.symbol.clone(),
                tone: MetricTone::Neutral,
            },
            RenderCell {
                label: "数量".into(),
                value: format!("{:.4}", state.quantity),
                tone: MetricTone::Neutral,
            },
        ],
    });
    if let Some(verdict) = &state.last_verdict {
        render.sections.push(RenderSection {
            title: "RiskGate".into(),
            cells: vec![RenderCell {
                label: format!("{:?}", verdict.decision),
                value: verdict.reason.clone(),
                tone: MetricTone::Down,
            }],
        });
    }
    render
}

pub fn render_positions_orders(
    state: &PositionsOrdersState,
    theme: &ThemeTokens,
) -> QuantPanelRender {
    let status = if state.replay {
        DataStatus::replay("replay", 0, 0)
    } else {
        DataStatus::fixture("paper")
    };
    let panel_state = if state.replay {
        QuantDataState::Ready
    } else {
        QuantDataState::FixtureFallback {
            reason: "PAPER demo; no trading side effect".into(),
        }
    };
    let mut render = base_render(
        QuantPanelKind::PositionsOrders,
        &state.config,
        &status,
        panel_state,
        theme,
    );
    render.hint = if state.replay {
        "REPLAY · PAPER".into()
    } else {
        "PAPER".into()
    };
    render.locked = state.lock.locked;
    render.paper = state.lock.mode == TradingMode::Paper;
    render.replay = state.replay;
    render.sections.push(RenderSection {
        title: "持仓".into(),
        cells: state
            .positions
            .iter()
            .map(|p| RenderCell {
                label: p.symbol.clone(),
                value: format!(
                    "数量 {:.4} · 成本 {:.4} · 现价 {:.4} · PnL {:.4}",
                    p.quantity, p.average_price, p.mark_price, p.pnl
                ),
                tone: if p.pnl >= 0.0 {
                    MetricTone::Up
                } else {
                    MetricTone::Down
                },
            })
            .collect(),
    });
    render.sections.push(RenderSection {
        title: "订单".into(),
        cells: state
            .orders
            .iter()
            .map(|o| RenderCell {
                label: format!("{} · {}", o.id, o.symbol),
                value: format!(
                    "{:?} {:.4} · {:?} · {}",
                    o.side, o.quantity, o.price, o.status
                ),
                tone: MetricTone::Neutral,
            })
            .collect(),
    });
    render
}

pub fn render_stress_test(state: &StressTestState, theme: &ThemeTokens) -> QuantPanelRender {
    let status = if state.replay {
        DataStatus::replay("replay", 0, 0)
    } else {
        DataStatus::fixture("paper")
    };
    let panel_state = if state.replay {
        QuantDataState::Ready
    } else {
        QuantDataState::FixtureFallback {
            reason: "PAPER demo; no trading side effect".into(),
        }
    };
    let mut render = base_render(
        QuantPanelKind::StressTest,
        &state.config,
        &status,
        panel_state,
        theme,
    );
    render.hint = state.scenario.name.clone();
    render.locked = state.lock.locked;
    render.paper = state.lock.mode == TradingMode::Paper;
    render.replay = state.replay;
    render.sections.push(RenderSection {
        title: "压力测试".into(),
        cells: vec![
            RenderCell {
                label: "组合总冲击".into(),
                value: format!("{:+.2}%", state.total_impact_pct),
                tone: if state.total_impact_pct >= 0.0 {
                    MetricTone::Up
                } else {
                    MetricTone::Down
                },
            },
            RenderCell {
                label: "金额冲击".into(),
                value: format!("{:+.2}", state.total_impact_value),
                tone: if state.total_impact_value >= 0.0 {
                    MetricTone::Up
                } else {
                    MetricTone::Down
                },
            },
            RenderCell {
                label: "情景严重度".into(),
                value: format!("{:?}", state.scenario.severity),
                tone: MetricTone::Neutral,
            },
        ],
    });
    render.sections.push(RenderSection {
        title: "持仓冲击 %".into(),
        cells: state
            .holdings
            .iter()
            .map(|h| RenderCell {
                label: h.symbol.clone(),
                value: format!("{:+.2}% · {:+.2}", h.impact_pct, h.impact_value),
                tone: if h.impact_pct >= 0.0 {
                    MetricTone::Up
                } else {
                    MetricTone::Down
                },
            })
            .collect(),
    });
    render
}

pub fn render_journal(state: &JournalPanelState, theme: &ThemeTokens) -> QuantPanelRender {
    let mut render = base_render(
        QuantPanelKind::Journal,
        &state.config,
        &state.status,
        data_state_for_status(&state.status),
        theme,
    );
    render.hint = "统计数据 · JRNL".into();
    render.sections.push(RenderSection {
        title: "统计".into(),
        cells: vec![
            RenderCell {
                label: "净盈亏".into(),
                value: format!("{:+.2}", state.stats.net_pnl),
                tone: if state.stats.net_pnl >= 0.0 {
                    MetricTone::Up
                } else {
                    MetricTone::Down
                },
            },
            RenderCell {
                label: "胜率".into(),
                value: format!(
                    "{:.1}% · {} 胜 · {} 负",
                    state.stats.win_rate, state.stats.wins, state.stats.losses
                ),
                tone: MetricTone::Neutral,
            },
            RenderCell {
                label: "利润系数".into(),
                value: format!("{:.2}", state.stats.profit_factor),
                tone: MetricTone::Neutral,
            },
            RenderCell {
                label: "最大回撤".into(),
                value: format!("{:.2}", state.stats.max_drawdown),
                tone: MetricTone::Down,
            },
        ],
    });
    render.sections.push(RenderSection {
        title: match state.config.curve_mode {
            CurveMode::Cumulative => "累计盈亏",
            CurveMode::Daily => "每日盈亏",
        }
        .into(),
        cells: state
            .equity_curve
            .iter()
            .map(|p| RenderCell {
                label: p.time.clone(),
                value: format!("{:.4}", p.value),
                tone: if p.value >= 0.0 {
                    MetricTone::Up
                } else {
                    MetricTone::Down
                },
            })
            .collect(),
    });
    render.sections.push(RenderSection {
        title: "交易日历".into(),
        cells: state
            .days
            .iter()
            .map(|d| RenderCell {
                label: d.date.clone(),
                value: format!("{:+.2} · {} 笔", d.daily_pnl, d.trades),
                tone: if d.daily_pnl >= 0.0 {
                    MetricTone::Up
                } else {
                    MetricTone::Down
                },
            })
            .collect(),
    });
    render
}

pub fn render_intel(state: &IntelPanelState, theme: &ThemeTokens) -> QuantPanelRender {
    let mut render = base_render(
        QuantPanelKind::Intel,
        &state.config,
        &state.status,
        data_state_for_status(&state.status),
        theme,
    );
    render.hint = format!("{} 条事件", state.events.len());
    render.sections.push(RenderSection {
        title: "情报时间线".into(),
        cells: state
            .events
            .iter()
            .map(|e| RenderCell {
                label: format!("{} · {}", e.event_type, e.time),
                value: format!(
                    "{}{}",
                    e.symbol
                        .as_deref()
                        .map(|s| format!("[{s}] "))
                        .unwrap_or_default(),
                    e.title
                ),
                tone: match e.impact {
                    IntelImpact::Positive => MetricTone::Up,
                    IntelImpact::Negative => MetricTone::Down,
                    IntelImpact::Neutral => MetricTone::Neutral,
                },
            })
            .collect(),
    });
    render
}

pub fn render_sentiment(state: &SentimentPanelState, theme: &ThemeTokens) -> QuantPanelRender {
    let mut render = base_render(
        QuantPanelKind::Sentiment,
        &state.config,
        &state.status,
        data_state_for_status(&state.status),
        theme,
    );
    render.title = format!("市场情绪 · {}", state.symbol);
    render.hint = state.symbol.clone();
    render.sections.push(RenderSection {
        title: "当前情绪".into(),
        cells: vec![RenderCell {
            label: "情绪分".into(),
            value: format!("{:+.2}", state.current_score),
            tone: if state.current_score > 0.15 {
                MetricTone::Up
            } else if state.current_score < -0.15 {
                MetricTone::Down
            } else {
                MetricTone::Neutral
            },
        }],
    });
    render.sections.push(RenderSection {
        title: "近 20 日情绪走势".into(),
        cells: state
            .trend
            .iter()
            .map(|p| RenderCell {
                label: p.date.clone(),
                value: format!("{:+.2}", p.score),
                tone: if p.score >= 0.0 {
                    MetricTone::Up
                } else {
                    MetricTone::Down
                },
            })
            .collect(),
    });
    render.sections.push(RenderSection {
        title: "分来源情绪".into(),
        cells: state
            .sources
            .iter()
            .map(|s| RenderCell {
                label: s.source.clone(),
                value: format!("{:?} {:+.2}", s.label, s.score),
                tone: if s.score > 0.0 {
                    MetricTone::Up
                } else if s.score < 0.0 {
                    MetricTone::Down
                } else {
                    MetricTone::Neutral
                },
            })
            .collect(),
    });
    render
}

pub fn render_prediction(state: &PredictionPanelState, theme: &ThemeTokens) -> QuantPanelRender {
    let mut render = base_render(
        QuantPanelKind::Prediction,
        &state.config,
        &state.status,
        data_state_for_status(&state.status),
        theme,
    );
    render.hint = "Polymarket 风格".into();
    render.sections.push(RenderSection {
        title: "预测市场".into(),
        cells: state
            .markets
            .iter()
            .map(|m| RenderCell {
                label: m.question.clone(),
                value: format!(
                    "{} · YES {:.0}% · 成交额 {:.2} · 截止 {}",
                    m.category,
                    m.yes_probability * 100.0,
                    m.volume,
                    m.end_date
                ),
                tone: MetricTone::Neutral,
            })
            .collect(),
    });
    render
}

/// Build a concrete fixture-backed view for every quant/risk registry kind.
///
/// Service-backed records can be attached later without changing the mounted
/// view type. Until then, the view carries explicit fixture provenance.
pub fn fixture_quant_panel_view(
    context: PanelMountContext,
    theme: ThemeTokens,
) -> Option<QuantPanelView> {
    let mount = quant_panel_mount(context.clone())?;
    let kind = mount.kind;
    let config = mount.config;
    let state = match kind {
        QuantPanelKind::Backtest
        | QuantPanelKind::VbtStats
        | QuantPanelKind::VbtMaeMfe
        | QuantPanelKind::VbtMonthly => QuantPanelState::Backtest(Box::new(
            BacktestPanelState::fixture_fallback(kind, config, None, "native fixture"),
        )),
        QuantPanelKind::VbtSweep => QuantPanelState::Sweep(SweepPanelState::fixture_fallback(
            config,
            None,
            "native fixture",
        )),
        QuantPanelKind::Evidence => QuantPanelState::Evidence(EvidencePanelState {
            config,
            run_id: format!("fixture-{}", context.panel.id),
            rows: vec![EvidenceRow {
                label: "source".into(),
                value: "native fixture".into(),
            }],
            status: fixture_status("evidence fixture"),
        }),
        QuantPanelKind::Analytics => {
            QuantPanelState::Analytics(AnalyticsPanelState::empty(config, "native fixture"))
        }
        QuantPanelKind::TradeTicket => {
            QuantPanelState::TradeTicket(TradeTicketState::new(context.panel.id, context.symbol))
        }
        QuantPanelKind::PositionsOrders => {
            QuantPanelState::PositionsOrders(PositionsOrdersState::new(context.panel.id))
        }
        QuantPanelKind::StressTest => QuantPanelState::StressTest(StressTestState {
            config,
            scenario: StressScenario {
                id: "fixture-base".into(),
                name: "基础压力情景".into(),
                description: "Native fixture review-only scenario".into(),
                severity: StressSeverity::Medium,
            },
            holdings: Vec::new(),
            total_impact_pct: 0.0,
            total_impact_value: 0.0,
            lock: TradingLockState {
                locked: true,
                mode: TradingMode::Paper,
            },
            replay: false,
        }),
        QuantPanelKind::Journal => QuantPanelState::Journal(JournalPanelState {
            config,
            stats: JournalStats {
                net_pnl: 0.0,
                win_rate: 0.0,
                wins: 0,
                losses: 0,
                profit_factor: 0.0,
                avg_win: 0.0,
                avg_loss: 0.0,
                max_drawdown: 0.0,
            },
            days: Vec::new(),
            equity_curve: Vec::new(),
            status: fixture_status("journal fixture"),
        }),
        QuantPanelKind::Intel => QuantPanelState::Intel(IntelPanelState {
            config,
            events: Vec::new(),
            status: fixture_status("intel fixture"),
        }),
        QuantPanelKind::Sentiment => QuantPanelState::Sentiment(SentimentPanelState {
            config,
            symbol: context.symbol,
            current_score: 50.0,
            trend: Vec::new(),
            sources: Vec::new(),
            status: fixture_status("sentiment fixture"),
        }),
        QuantPanelKind::Prediction => QuantPanelState::Prediction(PredictionPanelState {
            config,
            markets: Vec::new(),
            status: fixture_status("prediction fixture"),
        }),
    };
    Some(QuantPanelView::new(state, theme))
}
/// Single dispatch entry point for a future GPUI PanelHost adapter.
pub fn render_quant_panel(state: &QuantPanelState, theme: &ThemeTokens) -> QuantPanelRender {
    match state {
        QuantPanelState::Backtest(v) => render_backtest(v, theme),
        QuantPanelState::Sweep(v) => render_sweep(v, theme),
        QuantPanelState::Evidence(v) => render_evidence(v, theme),
        QuantPanelState::Analytics(v) => render_analytics(v, theme),
        QuantPanelState::TradeTicket(v) => render_trade_ticket(v, theme),
        QuantPanelState::PositionsOrders(v) => render_positions_orders(v, theme),
        QuantPanelState::StressTest(v) => render_stress_test(v, theme),
        QuantPanelState::Journal(v) => render_journal(v, theme),
        QuantPanelState::Intel(v) => render_intel(v, theme),
        QuantPanelState::Sentiment(v) => render_sentiment(v, theme),
        QuantPanelState::Prediction(v) => render_prediction(v, theme),
    }
}
/// Concrete GPUI entity for every quant/risk surface.  The state projection above remains
/// testable without a window; this adapter mounts the complete projection as dense native
/// elements rather than a placeholder shell card.
pub struct QuantPanelView {
    state: QuantPanelState,
    theme: ThemeTokens,
}

impl QuantPanelView {
    pub fn new(state: QuantPanelState, theme: ThemeTokens) -> Self {
        Self { state, theme }
    }

    pub fn state(&self) -> &QuantPanelState {
        &self.state
    }

    pub fn set_selected_metric(&mut self, metric: impl Into<String>) {
        let metric = metric.into();
        match &mut self.state {
            QuantPanelState::Backtest(v) => v.config.selected_metric = metric,
            QuantPanelState::Sweep(v) => v.config.selected_metric = metric,
            QuantPanelState::Analytics(v) => v.config.selected_metric = metric,
            _ => {}
        }
    }

    pub fn toggle_curve_mode(&mut self) {
        let mode = match &self.state {
            QuantPanelState::Backtest(v) => Some(v.config.curve_mode),
            QuantPanelState::Analytics(v) => Some(v.config.curve_mode),
            QuantPanelState::Journal(v) => Some(v.config.curve_mode),
            _ => None,
        };
        if let Some(mode) = mode {
            let next = match mode {
                CurveMode::Cumulative => CurveMode::Daily,
                CurveMode::Daily => CurveMode::Cumulative,
            };
            match &mut self.state {
                QuantPanelState::Backtest(v) => v.config.curve_mode = next,
                QuantPanelState::Analytics(v) => v.config.curve_mode = next,
                QuantPanelState::Journal(v) => v.config.curve_mode = next,
                _ => {}
            }
        }
    }
}

impl Render for QuantPanelView {
    fn render(&mut self, _window: &mut Window, _cx: &mut Context<Self>) -> impl IntoElement {
        let projection = render_quant_panel(&self.state, &self.theme);
        let mut body = div()
            .child(format!(
                "{}  ·  {}  [{}{}{}]",
                projection.title,
                projection.hint,
                projection.provenance.mode,
                if projection.locked { " · LOCKED" } else { "" },
                if projection.paper { " · PAPER" } else { "" }
            ))
            .child(format!("source: {}", projection.provenance.source));
        for section in projection.sections {
            let mut section_view = div().child(format!("▰ {}", section.title));
            for cell in section.cells {
                section_view =
                    section_view.child(div().child(format!("{}    {}", cell.label, cell.value)));
            }
            body = body.child(section_view);
        }
        if let Some(reason) = projection.state.reason() {
            body = body.child(format!("overlay · {}", reason));
        }
        body
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use katana_domain::RiskDecision;
    use katana_domain::{LinkGroup, MarketUniverse, PanelInstance};
    use std::collections::BTreeMap;

    #[test]
    fn fixture_fallback_is_never_live() {
        let state = BacktestPanelState::fixture_fallback(
            QuantPanelKind::VbtStats,
            QuantPanelConfig::new("one", QuantPanelKind::VbtStats),
            None,
            "service unavailable",
        );
        assert_eq!(state.status.mode, DataMode::Fixture);
        assert!(!state.status.is_live());
        assert!(
            state
                .status
                .provenance
                .as_ref()
                .unwrap()
                .note
                .as_ref()
                .unwrap()
                .contains("not live")
        );
    }

    #[test]
    fn replay_uses_replay_text_color_and_keeps_risk_gate_reject_only() {
        let replay = DataStatus::replay("quant-replay", 42, 7);
        let label = ProvenanceLabel::from_status(&replay);
        assert_eq!(label.mode, "REPLAY");
        assert!(label.text().contains("clock=42"));
        assert!(label.text().contains("seq=7"));
        assert_eq!(data_state_for_status(&replay), QuantDataState::Ready);
        let theme = ThemeTokens::dark();
        let colors = render_colors(&theme);
        assert_eq!(colors.replay, theme.states.replay);
        assert_ne!(colors.replay, theme.states.fixture);

        let mut ticket = TradeTicketState::new("ticket-replay", "AAPL");
        ticket.replay = true;
        ticket.lock.locked = false;
        let intent = ticket.emit_market(OrderSide::Buy);
        let verdict = ticket.preview(intent.order_intent().unwrap());
        assert_eq!(verdict.decision, RiskDecision::Rejected);
        assert!(verdict.side_effects.is_empty());
    }

    #[test]
    fn quant_mounts_keep_same_kind_instance_config_and_group_independent() {
        let mount = |id: &str, group, symbol: &str, strategy: &str| PanelMountContext {
            panel: PanelInstance {
                id: id.to_owned(),
                r#type: "backtest".into(),
                container_id: format!("container-{id}"),
                group: Some(group),
                config: BTreeMap::from([("strategy".to_owned(), strategy.to_owned().into())]),
            },
            symbol: symbol.to_owned(),
            universe: MarketUniverse::All,
            case_id: None,
            filters: BTreeMap::new(),
            theme: ThemeTokens::dark(),
        };
        let first =
            quant_panel_mount(mount("backtest-a", LinkGroup::A, "AAPL", "ma_cross")).unwrap();
        let second = quant_panel_mount(mount("backtest-b", LinkGroup::B, "MSFT", "rsi")).unwrap();
        assert_eq!(first.config.instance_id, "backtest-a");
        assert_eq!(first.context.panel.group, Some(LinkGroup::A));
        assert_eq!(first.config.symbol.as_deref(), Some("AAPL"));
        assert_eq!(first.config.strategy, "ma_cross");
        assert_eq!(second.config.instance_id, "backtest-b");
        assert_eq!(second.context.panel.group, Some(LinkGroup::B));
        assert_eq!(second.config.symbol.as_deref(), Some("MSFT"));
        assert_eq!(second.config.strategy, "rsi");
        assert_ne!(first.config, second.config);
    }

    #[test]
    fn trade_ticket_only_emits_risk_intents() {
        let state = TradeTicketState::new("ticket-1", "AAPL");
        let intent = state.emit_market(OrderSide::Buy);
        assert_eq!(intent.order_intent().unwrap().kind, OrderIntentKind::Market);
        assert_eq!(intent.order_intent().unwrap().symbol, "AAPL");
        let verdict = state.preview(intent.order_intent().unwrap());
        assert_eq!(verdict.decision, RiskDecision::Rejected);
        assert!(verdict.side_effects.is_empty());
    }

    #[test]
    fn instance_settings_do_not_share() {
        let first = QuantPanelConfig::new("a", QuantPanelKind::VbtStats).with_strategy("ma_cross");
        let second = QuantPanelConfig::new("b", QuantPanelKind::VbtStats).with_strategy("rsi");
        assert_ne!(first.instance_id, second.instance_id);
        assert_ne!(first.strategy, second.strategy);
    }
}
