// SPDX-License-Identifier: AGPL-3.0-only
//! 定长零逐根堆分配撮合核心（`CompactBroker`）。
//! 撮合语义逐行对齐 `packages/pine-wasm/upstream/src/pine/strategy/broker.rs`，
//! 同时满足阶段 P 形式化证明（P1–P4）并可直接 1-to-1 映射到阶段 B 的 CUDA 设备代码。

use crate::ir::{Bar, NO_STR};
use katana_pine_wasm::pine::strategy::broker::{
    DEFAULT_QUANTITY_STEP, EPSILON, OcaKind, OrderKind, RiskLimit,
};
use katana_pine_wasm::pine::strategy::{
    CommissionType, EquityExtremes, QuantityType, Ruin, StrategySettings, excursions,
};
use serde::{Deserialize, Serialize};

const MARGIN_CALL_MULTIPLE: f64 = 4.0;
const RUIN_SHARE: f64 = 1e-9;

pub const MAX_OPEN_TRADES: usize = 128;
pub const MAX_PENDING_ORDERS: usize = 64;
pub const MAX_BINDINGS: usize = 128;

/// 十进制跳动单位对齐（逐行复刻上游 `pine::PriceTick`，含半跳浮点误差补偿）。
#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub struct PriceTick {
    pub size: f64,
    scale: f64,
    units: f64,
}

impl PriceTick {
    pub fn new(size: f64) -> Self {
        let mut scale = 1.0_f64;
        while size > 0.0 && scale.is_finite() {
            let units = (size * scale).round();
            if units / scale == size {
                return Self { size, scale, units };
            }
            scale *= 10.0;
        }
        Self::default()
    }

    #[inline]
    pub fn snap(self, price: f64) -> f64 {
        if self.units == 0.0 {
            return price;
        }
        let quotient = price * self.scale / self.units;
        let whole = quotient.floor();
        let tolerance = 1e-6_f64.max(quotient.abs() * (4.0 * f64::EPSILON));
        let threshold = if tolerance < 0.05 {
            0.5 - tolerance
        } else {
            0.5
        };
        let ticks = if quotient - whole >= threshold {
            whole + 1.0
        } else {
            whole
        };
        ticks * self.units / self.scale
    }
}

/// 策略风控规则（对齐上游 `broker::RiskRules`）。
#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub struct CompactRiskRules {
    pub allowed_direction: Option<bool>,
    pub max_position_size: Option<f64>,
    pub max_drawdown: Option<RiskLimit>,
    pub max_intraday_loss: Option<RiskLimit>,
    pub max_intraday_filled_orders: Option<usize>,
    pub max_consecutive_loss_days: Option<usize>,
}

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
enum Halt {
    Running,
    ForTheDay,
    Forever,
}

#[derive(Clone, Copy, Debug, PartialEq)]
struct Day {
    number: i64,
    start_equity: f64,
    peak_equity: f64,
    last_equity: f64,
    fills: usize,
}

#[inline]
fn risk_limit_reached(limit: RiskLimit, loss: f64, peak: f64) -> bool {
    match limit {
        RiskLimit::Cash(amount) => loss >= amount - EPSILON,
        RiskLimit::PercentOfEquity(percent) => {
            peak > 0.0 && loss / peak * 100.0 >= percent - EPSILON
        }
    }
}

#[derive(Clone, Copy, Debug, Default, Eq, PartialEq)]
pub struct Binding {
    pub entry: u32,
    pub reduced: bool,
}

/// 零堆分配挂单结构（固定容量出场绑定表）。
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct CompactOrder {
    pub kind: OrderKind,
    pub id: u16,
    pub is_long: bool,
    pub quantity: Option<f64>,
    pub quantity_percent: Option<f64>,
    pub limit: Option<f64>,
    pub stop: Option<f64>,
    pub from_entry: u16,
    pub profit_ticks: Option<f64>,
    pub loss_ticks: Option<f64>,
    pub sequence: u32,
    pub entry_key: u32,
    pub bindings: [Binding; MAX_BINDINGS],
    pub binding_len: u16,
    pub comment: u16,
    pub comment_profit: u16,
    pub comment_loss: u16,
    pub oca_name: u16,
    pub oca_kind: Option<OcaKind>,
}

impl Default for CompactOrder {
    fn default() -> Self {
        Self {
            kind: OrderKind::Entry,
            id: NO_STR,
            is_long: true,
            quantity: None,
            quantity_percent: None,
            limit: None,
            stop: None,
            from_entry: NO_STR,
            profit_ticks: None,
            loss_ticks: None,
            sequence: 0,
            entry_key: 0,
            bindings: [Binding::default(); MAX_BINDINGS],
            binding_len: 0,
            comment: NO_STR,
            comment_profit: NO_STR,
            comment_loss: NO_STR,
            oca_name: NO_STR,
            oca_kind: None,
        }
    }
}

impl CompactOrder {
    #[inline]
    pub fn is_market(&self) -> bool {
        match self.kind {
            OrderKind::Entry | OrderKind::Order => self.limit.is_none() && self.stop.is_none(),
            OrderKind::Close | OrderKind::CloseAll => true,
            OrderKind::Exit => false,
        }
    }

    #[inline]
    fn bind(&mut self, entry: u32) -> bool {
        let len = self.binding_len as usize;
        for b in &self.bindings[..len] {
            if b.entry == entry {
                return true;
            }
        }
        if len >= MAX_BINDINGS {
            return false;
        }
        self.bindings[len] = Binding {
            entry,
            reduced: false,
        };
        self.binding_len += 1;
        true
    }

    #[inline]
    fn has_binding(&self, entry: u32) -> bool {
        self.bindings[..self.binding_len as usize]
            .iter()
            .any(|b| b.entry == entry)
    }

    #[inline]
    fn covers(&self, trade: &CompactOpenTrade) -> bool {
        self.bindings[..self.binding_len as usize]
            .iter()
            .any(|b| b.entry == trade.entry_key && !b.reduced)
    }

    #[inline]
    fn exit_quantity(&self, trade: &CompactOpenTrade) -> f64 {
        self.quantity
            .or_else(|| self.quantity_percent.map(|p| trade.quantity * p / 100.0))
            .unwrap_or(trade.quantity)
    }
}

/// 零堆分配持仓结构。
#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub struct CompactOpenTrade {
    pub entry_key: u32,
    pub entry_id: u16,
    pub entry_sequence: u32,
    pub entry_point: (u8, f64),
    pub entry_comment: u16,
    pub is_long: bool,
    pub quantity: f64,
    pub initial_quantity: f64,
    pub entry_bar: usize,
    pub entry_time: i64,
    pub entry_price: f64,
    pub entry_commission: f64,
    pub highest_price: f64,
    pub lowest_price: f64,
}

/// 出场单标识编码（零热路径字符串分配）。
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum ExitIdRef {
    Str(u16),
    CloseEntry(u16),
    MarginCall,
    Ruined,
    ClosePositionOrder,
    StopLossOverlay,
    TakeProfitOverlay,
    TrailingStopOverlay,
    TimeStopOverlay,
}

impl ExitIdRef {
    pub fn resolve(self, strings: &[String]) -> String {
        match self {
            Self::Str(id) => resolve_str(id, strings).to_owned(),
            Self::CloseEntry(id) => format!("Close entry(s) order {}", resolve_str(id, strings)),
            Self::MarginCall => "Margin call".to_owned(),
            Self::Ruined => "Ruined".to_owned(),
            Self::ClosePositionOrder => "Close position order".to_owned(),
            Self::StopLossOverlay => "Overlay SL".to_owned(),
            Self::TakeProfitOverlay => "Overlay TP".to_owned(),
            Self::TrailingStopOverlay => "Overlay TSL".to_owned(),
            Self::TimeStopOverlay => "Overlay TimeStop".to_owned(),
        }
    }
}

/// 可选附加出场与限价穿透配置（对标 VBT Pro `sl_stop`/`tp_stop`/`tsl_stop`/`tsl_th`/`td_stop` 与 TradingView `backtest_fill_limits_assumption`）。
/// 全部字段默认为 None / 0 时与上游 `pine-wasm` 撮合语义逐笔一致、零额外开销。
#[derive(Clone, Copy, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ExitOverlayConfig {
    /// 固定百分比止损（正百分数，如 2.0 表示入场价不利方向 2%）。
    #[serde(default)]
    pub sl_stop_pct: Option<f64>,
    /// 固定百分比止盈（正百分数，如 4.0 表示入场价有利方向 4%）。
    #[serde(default)]
    pub tp_stop_pct: Option<f64>,
    /// 移动止损回撤百分比（正百分数，如 1.5 表示从持仓极值回撤 1.5% 触发止损）。
    #[serde(default)]
    pub tsl_stop_pct: Option<f64>,
    /// 移动止损激活阈值（对应 VBT Pro `tsl_th`，正百分数；缺省 0 表示持仓次根即生效）。
    #[serde(default)]
    pub tsl_activation_pct: Option<f64>,
    /// 时间止损（对应 VBT Pro `td_stop`：持仓达到指定根数后在收盘按滑点强平）。
    #[serde(default)]
    pub td_stop_bars: Option<usize>,
    /// 限价单历史成交穿透跳数（对应 TradingView `backtest_fill_limits_assumption`，默认 0）。
    #[serde(default)]
    pub fill_limits_ticks: usize,
}

impl ExitOverlayConfig {
    #[inline]
    pub fn has_price_stops(&self) -> bool {
        self.sl_stop_pct.is_some_and(|v| v.is_finite() && v > 0.0)
            || self.tp_stop_pct.is_some_and(|v| v.is_finite() && v > 0.0)
            || self.tsl_stop_pct.is_some_and(|v| v.is_finite() && v > 0.0)
    }

    #[inline]
    pub fn is_active(&self) -> bool {
        self.has_price_stops()
            || self.td_stop_bars.is_some_and(|n| n > 0)
            || self.fill_limits_ticks > 0
    }
}

/// 期末未平仓记录（供前端策略报告明细与图表打点使用）。
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct OpenTradeRecord {
    pub entry_id: String,
    pub entry_comment: String,
    pub is_long: bool,
    pub quantity: f64,
    pub entry_bar: usize,
    pub entry_time: i64,
    pub entry_price: f64,
    pub entry_commission: f64,
    pub unrealized_profit: f64,
    pub max_runup: f64,
    pub max_drawdown: f64,
}

/// 保证金不足被拒单记录（对齐上游 `strategy::RejectedEntry`）。
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct RejectedEntryRecord {
    pub bar: usize,
    pub time: i64,
    pub id: String,
    pub is_long: bool,
    pub quantity: f64,
    pub price: f64,
    pub needed: f64,
    pub available: f64,
}

#[derive(Clone, Copy, Debug)]
struct CompactRejectedEntry {
    bar: usize,
    time: i64,
    id: u16,
    is_long: bool,
    quantity: f64,
    price: f64,
    needed: f64,
    available: f64,
}

impl CompactRejectedEntry {
    fn to_record(&self, strings: &[String]) -> RejectedEntryRecord {
        RejectedEntryRecord {
            bar: self.bar,
            time: self.time,
            id: resolve_str(self.id, strings).to_owned(),
            is_long: self.is_long,
            quantity: self.quantity,
            price: self.price,
            needed: self.needed,
            available: self.available,
        }
    }
}

#[inline]
pub fn resolve_str(id: u16, strings: &[String]) -> &str {
    if id == NO_STR {
        ""
    } else {
        strings.get(id as usize).map(String::as_str).unwrap_or("")
    }
}

/// 紧凑已平仓记录（热路径全 Copy，外部汇总时按需解析字符串）。
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct CompactTrade {
    pub id: usize,
    pub entry_id: u16,
    pub entry_sequence: u32,
    pub entry_point: (u8, f64),
    pub exit_point: (u8, f64),
    pub entry_comment: u16,
    pub exit_comment: u16,
    pub exit_id: ExitIdRef,
    pub is_long: bool,
    pub quantity: f64,
    pub entry_bar: usize,
    pub entry_time: i64,
    pub entry_price: f64,
    pub exit_bar: usize,
    pub exit_time: i64,
    pub exit_price: f64,
    pub commission: f64,
    pub profit: f64,
    pub max_runup: f64,
    pub max_drawdown: f64,
}

/// 供外部比对与序列化使用的完整成交记录（字段与上游 `strategy::Trade` 一一对应）。
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct TradeRecord {
    pub id: usize,
    pub entry_id: String,
    pub exit_id: String,
    pub entry_comment: String,
    pub exit_comment: String,
    pub is_long: bool,
    pub quantity: f64,
    pub entry_bar: usize,
    pub entry_time: i64,
    pub entry_price: f64,
    pub exit_bar: usize,
    pub exit_time: i64,
    pub exit_price: f64,
    pub commission: f64,
    pub profit: f64,
    pub max_runup: f64,
    pub max_drawdown: f64,
}

impl CompactTrade {
    pub fn to_record(&self, strings: &[String]) -> TradeRecord {
        TradeRecord {
            id: self.id,
            entry_id: resolve_str(self.entry_id, strings).to_owned(),
            exit_id: self.exit_id.resolve(strings),
            entry_comment: resolve_str(self.entry_comment, strings).to_owned(),
            exit_comment: resolve_str(self.exit_comment, strings).to_owned(),
            is_long: self.is_long,
            quantity: self.quantity,
            entry_bar: self.entry_bar,
            entry_time: self.entry_time,
            entry_price: self.entry_price,
            exit_bar: self.exit_bar,
            exit_time: self.exit_time,
            exit_price: self.exit_price,
            commission: self.commission,
            profit: self.profit,
            max_runup: self.max_runup,
            max_drawdown: self.max_drawdown,
        }
    }
}

#[derive(Clone, Copy, Debug)]
struct BarContext {
    bar: Bar,
    bar_index: usize,
    mintick: f64,
    point: (u8, f64),
}

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
enum OverlayExitKind {
    StopLoss,
    TakeProfit,
    TrailingStop,
}

#[derive(Clone, Copy, Debug)]
enum TriggerAction {
    FillEntry(usize, bool),
    Activate(usize),
    Exit(usize, usize, bool),
    OverlayExit(usize, OverlayExitKind),
    Ruin,
}

#[derive(Clone, Copy, Debug)]
struct Trigger {
    action: TriggerAction,
    price: f64,
    distance: f64,
    sequence: u32,
}

/// 零逐根堆分配撮合器。
#[derive(Clone, Debug)]
pub struct CompactBroker {
    pub settings: StrategySettings,
    pub open_trades: [CompactOpenTrade; MAX_OPEN_TRADES],
    pub open_len: usize,
    pub orders: [CompactOrder; MAX_PENDING_ORDERS],
    pub order_len: usize,
    pub closed_trades: Vec<CompactTrade>,
    pub equity_curve: Vec<f64>,
    pub collect_trades: bool,
    pub collect_equity: bool,
    pub net_profit: f64,
    pub closed_equity_peak: f64,
    pub closed_trade_drawdown: f64,
    pub closed_count: usize,
    pub win_count: usize,
    pub loss_count: usize,
    pub gross_profit: f64,
    pub gross_loss: f64,
    last_closed_profit: Option<f64>,
    extremes: EquityExtremes,
    last_close: Option<f64>,
    tick: PriceTick,
    next_sequence: u32,
    batch_start: u32,
    next_entry: u32,
    pub risk: CompactRiskRules,
    halt: Halt,
    day: Option<Day>,
    consecutive_loss_days: usize,
    pub zone: Option<&'static str>,
    mark: f64,
    pub ruin: Option<Ruin>,
    pub rejected_count: usize,
    rejected_entries: Vec<CompactRejectedEntry>,
    pub exit_overlay: ExitOverlayConfig,
    pub quantity_step: f64,
    /// 容量溢出标记（fail-closed：触发后外层立即回退上游 `Session`）。
    pub overflowed: bool,
}

impl CompactBroker {
    pub fn new(settings: StrategySettings, collect_trades: bool, collect_equity: bool) -> Self {
        let extremes = EquityExtremes::starting_at(settings.initial_capital);
        Self {
            settings,
            open_trades: [CompactOpenTrade::default(); MAX_OPEN_TRADES],
            open_len: 0,
            orders: [CompactOrder::default(); MAX_PENDING_ORDERS],
            order_len: 0,
            closed_trades: Vec::new(),
            equity_curve: Vec::new(),
            collect_trades,
            collect_equity,
            net_profit: 0.0,
            closed_equity_peak: 0.0,
            closed_trade_drawdown: 0.0,
            closed_count: 0,
            win_count: 0,
            loss_count: 0,
            gross_profit: 0.0,
            gross_loss: 0.0,
            last_closed_profit: None,
            extremes,
            last_close: None,
            tick: PriceTick::default(),
            next_sequence: 0,
            batch_start: 0,
            next_entry: 0,
            risk: CompactRiskRules::default(),
            halt: Halt::Running,
            day: None,
            consecutive_loss_days: 0,
            zone: None,
            mark: 0.0,
            ruin: None,
            rejected_count: 0,
            rejected_entries: Vec::new(),
            exit_overlay: ExitOverlayConfig::default(),
            quantity_step: DEFAULT_QUANTITY_STEP,
            overflowed: false,
        }
    }

    /// 复位撮合器状态，复用已分配的 `closed_trades`/`equity_curve` 缓冲区。
    pub fn reset(
        &mut self,
        settings: StrategySettings,
        zone: Option<&'static str>,
        collect_trades: bool,
        collect_equity: bool,
    ) {
        let extremes = EquityExtremes::starting_at(settings.initial_capital);
        self.settings = settings;
        self.open_len = 0;
        self.order_len = 0;
        self.closed_trades.clear();
        self.equity_curve.clear();
        self.collect_trades = collect_trades;
        self.collect_equity = collect_equity;
        self.net_profit = 0.0;
        self.closed_equity_peak = 0.0;
        self.closed_trade_drawdown = 0.0;
        self.closed_count = 0;
        self.win_count = 0;
        self.loss_count = 0;
        self.gross_profit = 0.0;
        self.gross_loss = 0.0;
        self.last_closed_profit = None;
        self.extremes = extremes;
        self.last_close = None;
        self.tick = PriceTick::default();
        self.next_sequence = 0;
        self.batch_start = 0;
        self.next_entry = 0;
        self.risk = CompactRiskRules::default();
        self.halt = Halt::Running;
        self.day = None;
        self.consecutive_loss_days = 0;
        self.zone = zone;
        self.mark = 0.0;
        self.ruin = None;
        self.rejected_count = 0;
        self.rejected_entries.clear();
        self.exit_overlay = ExitOverlayConfig::default();
        self.quantity_step = DEFAULT_QUANTITY_STEP;
        self.overflowed = false;
    }

    /// 读取期末未平仓快照（供完整策略报告与图表明细使用）。
    pub fn snapshot_open_trades(&self, strings: &[String], mark_price: f64) -> Vec<OpenTradeRecord> {
        let mut out = Vec::with_capacity(self.open_len);
        for t in &self.open_trades[..self.open_len] {
            let dir = if t.is_long { 1.0 } else { -1.0 };
            let unrealized_profit = dir * (mark_price - t.entry_price) * t.quantity - t.entry_commission;
            let (max_runup, max_drawdown) = excursions(
                t.is_long,
                t.entry_price,
                t.quantity,
                t.highest_price,
                t.lowest_price,
            );
            out.push(OpenTradeRecord {
                entry_id: resolve_str(t.entry_id, strings).to_owned(),
                entry_comment: resolve_str(t.entry_comment, strings).to_owned(),
                is_long: t.is_long,
                quantity: t.quantity,
                entry_bar: t.entry_bar,
                entry_time: t.entry_time,
                entry_price: t.entry_price,
                entry_commission: t.entry_commission,
                unrealized_profit,
                max_runup,
                max_drawdown,
            });
        }
        out
    }

    /// 读取保证金不足导致的拒单明细（仅当 `collect_trades == true` 时记录）。
    pub fn snapshot_rejected_entries(&self, strings: &[String]) -> Vec<RejectedEntryRecord> {
        self.rejected_entries
            .iter()
            .map(|r| r.to_record(strings))
            .collect()
    }

    #[inline]
    pub fn position_size(&self) -> f64 {
        let mut sum = 0.0;
        for trade in &self.open_trades[..self.open_len] {
            sum += if trade.is_long {
                trade.quantity
            } else {
                -trade.quantity
            };
        }
        sum
    }

    #[inline]
    pub fn average_price(&self) -> f64 {
        let mut total = 0.0;
        for trade in &self.open_trades[..self.open_len] {
            total += trade.quantity;
        }
        if total <= 0.0 {
            return 0.0;
        }
        let mut weighted = 0.0;
        for trade in &self.open_trades[..self.open_len] {
            weighted += trade.entry_price * trade.quantity;
        }
        weighted / total
    }

    #[inline]
    pub fn open_entry_commission(&self) -> f64 {
        let mut sum = 0.0;
        for trade in &self.open_trades[..self.open_len] {
            sum += trade.entry_commission;
        }
        sum
    }

    #[inline]
    pub fn open_profit(&self, price: f64) -> f64 {
        let mut sum = 0.0;
        for trade in &self.open_trades[..self.open_len] {
            let dir = if trade.is_long { 1.0 } else { -1.0 };
            sum += dir * (price - trade.entry_price) * trade.quantity;
        }
        sum
    }

    #[inline]
    pub fn equity(&self, price: f64) -> f64 {
        self.settings.initial_capital + self.net_profit + self.open_profit(price)
            - self.open_entry_commission()
    }

    #[inline]
    pub fn last_open_profit_net(&self) -> f64 {
        self.open_profit(self.last_close.unwrap_or(0.0)) - self.open_entry_commission()
    }

    #[inline]
    pub fn extremes(&self) -> EquityExtremes {
        self.extremes
    }

    #[inline]
    pub fn equity_extremes(&self, price: f64) -> EquityExtremes {
        let mut e = self.extremes;
        e.include(self.equity(price));
        e
    }

    pub fn record_equity(&mut self, close: f64) {
        self.last_close = Some(close);
        let eq = self.equity(close);
        if self.collect_equity {
            self.equity_curve.push(eq);
        }
        self.extremes.include(eq);
    }

    pub fn finish_bar(&mut self, bar: &Bar, bar_index: usize, mintick: f64) {
        if let Some(max_bars) = self.exit_overlay.td_stop_bars.filter(|&n| n > 0)
            && self.ruin.is_none()
            && self.open_len > 0
        {
            if self.tick.size != mintick {
                self.tick = PriceTick::new(mintick);
            }
            let context = BarContext {
                point: (4, bar.close),
                bar: *bar,
                bar_index,
                mintick,
            };
            let mut expired_keys = [0u32; MAX_OPEN_TRADES];
            let mut expired_long = [true; MAX_OPEN_TRADES];
            let mut expired_len = 0usize;
            for t in &self.open_trades[..self.open_len] {
                if bar_index.saturating_sub(t.entry_bar) >= max_bars {
                    expired_keys[expired_len] = t.entry_key;
                    expired_long[expired_len] = t.is_long;
                    expired_len += 1;
                }
            }
            for idx in 0..expired_len {
                if self.ruin.is_some() {
                    break;
                }
                let key = expired_keys[idx];
                let fill_price = self.slipped(bar.close, !expired_long[idx], mintick);
                let closed = self.close(
                    |t| t.entry_key == key,
                    None,
                    fill_price,
                    ExitIdRef::TimeStopOverlay,
                    NO_STR,
                    &context,
                );
                if closed {
                    self.note_fill();
                }
                self.check_ruin(bar.close, &context);
            }
        }
        let before = self.extremes;
        self.record_equity(bar.close);
        let trades = self.closed_count;
        self.check_risk(bar, bar_index, mintick);
        if self.closed_count != trades {
            self.extremes = before;
            if self.collect_equity {
                self.equity_curve.pop();
            }
            self.record_equity(bar.close);
        }
    }

    #[inline]
    fn margin_ratio(&self, is_long: bool) -> f64 {
        let percent = if is_long {
            self.settings.margin_long
        } else {
            self.settings.margin_short
        };
        percent / 100.0
    }

    #[inline]
    fn margin_equity(&self, price: f64) -> f64 {
        self.settings.initial_capital + self.net_profit + self.open_profit(price)
    }

    fn can_afford(
        &mut self,
        order: &CompactOrder,
        added: f64,
        price: f64,
        context: &BarContext,
    ) -> bool {
        let ratio = self.margin_ratio(order.is_long);
        if ratio <= 0.0 || added <= EPSILON {
            return true;
        }
        let mut held = 0.0;
        for trade in &self.open_trades[..self.open_len] {
            if trade.is_long == order.is_long {
                held += trade.quantity;
            }
        }
        let needed = (held + added) * price * ratio;
        let available = self.margin_equity(price);
        if needed <= available + 1e-9 * needed.max(1.0) {
            return true;
        }
        self.rejected_count += 1;
        if self.collect_trades {
            self.rejected_entries.push(CompactRejectedEntry {
                bar: context.bar_index,
                time: context.bar.open_time,
                id: order.id,
                is_long: order.is_long,
                quantity: added,
                price,
                needed,
                available,
            });
        }
        false
    }

    fn margin_call(&mut self, price: f64, context: &BarContext) {
        for _ in 0..16 {
            let position = self.position_size();
            if self.ruin.is_some() || position.abs() <= EPSILON || price <= 0.0 {
                return;
            }
            let is_long = position > 0.0;
            let ratio = self.margin_ratio(is_long);
            if ratio <= 0.0 {
                return;
            }
            let value = position.abs() * price;
            let available = self.margin_equity(price) - value * ratio;
            if available >= -1e-9 * value.max(1.0) {
                return;
            }
            let loss = available / ratio;
            let step = self.quantity_step.max(EPSILON);
            let cover = ((loss.abs() / price) / step).floor() * step;
            let size = (cover * MARGIN_CALL_MULTIPLE).min(position.abs());
            if size < step {
                return;
            }
            if self.close(
                |t| t.is_long == is_long,
                Some(size),
                price,
                ExitIdRef::MarginCall,
                NO_STR,
                context,
            ) {
                self.note_fill();
            }
        }
    }

    fn ruin_price(&self) -> Option<f64> {
        let size = self.position_size();
        if size.abs() <= EPSILON {
            return None;
        }
        let mut spent = 0.0;
        for trade in &self.open_trades[..self.open_len] {
            let dir = if trade.is_long { 1.0 } else { -1.0 };
            spent += dir * trade.entry_price * trade.quantity;
        }
        let base =
            self.settings.initial_capital + self.net_profit - spent - self.open_entry_commission();
        Some(-base / size)
    }

    fn check_ruin(&mut self, price: f64, context: &BarContext) -> bool {
        self.mark = price;
        if self.ruin.is_some() {
            return true;
        }
        if self.equity(price) <= RUIN_SHARE * self.settings.initial_capital {
            self.go_broke(price, context);
            return true;
        }
        false
    }

    fn go_broke(&mut self, price: f64, context: &BarContext) {
        self.order_len = 0;
        let _ = self.settle(|_| true, None, price, ExitIdRef::Ruined, NO_STR, context);
        let left = self.settings.initial_capital + self.net_profit;
        let mut short = 0.0;
        if left < 0.0 {
            short = -left;
        }
        if let Some(prev_profit) = self.last_closed_profit {
            let new_profit = prev_profit - left;
            self.adjust_last_trade_stats(prev_profit, new_profit);
            self.last_closed_profit = Some(new_profit);
            if let Some(last) = self.closed_trades.last_mut() {
                last.profit = new_profit;
            }
            self.net_profit -= left;
        }
        if short <= RUIN_SHARE * self.settings.initial_capital {
            short = 0.0;
        }
        self.ruin = Some(Ruin {
            bar: context.bar_index,
            time: context.bar.open_time,
            short,
        });
    }

    fn adjust_last_trade_stats(&mut self, old_p: f64, new_p: f64) {
        if old_p > 0.0 {
            self.win_count = self.win_count.saturating_sub(1);
            self.gross_profit -= old_p;
        } else if old_p < 0.0 {
            self.loss_count = self.loss_count.saturating_sub(1);
            self.gross_loss += old_p;
        }
        if new_p > 0.0 {
            self.win_count += 1;
            self.gross_profit += new_p;
        } else if new_p < 0.0 {
            self.loss_count += 1;
            self.gross_loss -= new_p;
        }
    }

    fn at_vertex(&mut self, price: f64, context: &BarContext) -> bool {
        self.mark = price;
        if self.check_ruin(price, context) {
            return true;
        }
        self.margin_call(price, context);
        self.ruin.is_some()
    }

    fn local_day(&self, millis: i64) -> i64 {
        let offset = katana_pine_wasm::pine::time::zone_offset_secs(self.zone, millis);
        (millis + offset * 1_000).div_euclid(86_400_000)
    }

    fn roll_day(&mut self, open_time: i64) {
        let number = self.local_day(open_time);
        if self.day.is_some_and(|d| d.number == number) {
            return;
        }
        let start_equity = match self.day {
            Some(previous) => {
                if previous.last_equity < previous.start_equity - EPSILON {
                    self.consecutive_loss_days += 1;
                } else {
                    self.consecutive_loss_days = 0;
                }
                previous.last_equity
            }
            None => self.settings.initial_capital,
        };
        self.day = Some(Day {
            number,
            start_equity,
            peak_equity: start_equity,
            last_equity: start_equity,
            fills: 0,
        });
        if self.halt == Halt::ForTheDay {
            self.halt = Halt::Running;
        }
    }

    #[inline]
    fn note_fill(&mut self) {
        if let Some(day) = self.day.as_mut() {
            day.fills += 1;
        }
    }

    pub fn check_risk(&mut self, bar: &Bar, bar_index: usize, mintick: f64) {
        if self.ruin.is_some() {
            return;
        }
        self.mark = bar.close;
        let equity = self.equity(bar.close);
        let Some(day) = self.day.as_mut() else {
            return;
        };
        day.peak_equity = day.peak_equity.max(equity);
        day.last_equity = equity;
        let day = *day;
        if self.halt == Halt::Forever {
            return;
        }
        let drawdown = self.extremes.peak() - equity;
        let forever = self
            .risk
            .max_drawdown
            .is_some_and(|limit| risk_limit_reached(limit, drawdown, self.extremes.peak()))
            || self.risk.max_consecutive_loss_days.is_some_and(|days| {
                let today = usize::from(equity < day.start_equity - EPSILON);
                days > 0 && self.consecutive_loss_days + today >= days
            });
        let for_the_day = self.halt == Halt::Running
            && (self.risk.max_intraday_loss.is_some_and(|limit| {
                risk_limit_reached(limit, day.peak_equity - equity, day.peak_equity)
            }) || self
                .risk
                .max_intraday_filled_orders
                .is_some_and(|count| day.fills >= count));
        let halt = if forever {
            Halt::Forever
        } else if for_the_day {
            Halt::ForTheDay
        } else {
            return;
        };
        self.order_len = 0;
        let context = BarContext {
            point: (4, bar.close),
            bar: *bar,
            bar_index,
            mintick,
        };
        let _ = self.close(
            |_| true,
            None,
            bar.close,
            ExitIdRef::ClosePositionOrder,
            NO_STR,
            &context,
        );
        self.halt = halt;
    }

    fn remove_order(&mut self, index: usize) -> CompactOrder {
        let removed = self.orders[index];
        for i in index..self.order_len - 1 {
            self.orders[i] = self.orders[i + 1];
        }
        self.order_len -= 1;
        removed
    }

    fn push_order(&mut self, order: CompactOrder) {
        if self.order_len >= MAX_PENDING_ORDERS {
            self.overflowed = true;
            return;
        }
        self.orders[self.order_len] = order;
        self.order_len += 1;
    }

    fn remove_open_trade(&mut self, index: usize) {
        for i in index..self.open_len - 1 {
            self.open_trades[i] = self.open_trades[i + 1];
        }
        self.open_len -= 1;
    }

    pub fn place(&mut self, mut order: CompactOrder) {
        if self.halt != Halt::Running || self.ruin.is_some() {
            return;
        }
        order.sequence = self.next_sequence;
        self.next_sequence += 1;

        let mut prev_idx = None;
        for i in 0..self.order_len {
            let other = &self.orders[i];
            let matches = match order.kind {
                OrderKind::Entry | OrderKind::Order => {
                    other.kind.is_entry_like() && other.id == order.id
                }
                OrderKind::Exit => {
                    other.kind == OrderKind::Exit
                        && other.id == order.id
                        && other.from_entry == order.from_entry
                }
                OrderKind::Close => other.kind == OrderKind::Close && other.id == order.id,
                OrderKind::CloseAll => other.kind == OrderKind::CloseAll,
            };
            if matches {
                prev_idx = Some(i);
                break;
            }
        }
        let previous = prev_idx.map(|i| self.remove_order(i));

        if order.kind.is_entry_like() {
            order.entry_key = previous.map_or_else(
                || {
                    let key = self.next_entry;
                    self.next_entry += 1;
                    key
                },
                |old| old.entry_key,
            );
        } else if order.kind == OrderKind::Exit {
            if let Some(old) = previous {
                order.bindings = old.bindings;
                order.binding_len = old.binding_len;
            }
            for i in 0..self.open_len {
                let trade = &self.open_trades[i];
                if order.from_entry == NO_STR || order.from_entry == trade.entry_id {
                    if !order.bind(trade.entry_key) {
                        self.overflowed = true;
                    }
                }
            }
            for i in 0..self.order_len {
                let pending = &self.orders[i];
                if pending.kind.is_entry_like()
                    && (order.from_entry == NO_STR || order.from_entry == pending.id)
                {
                    if !order.bind(pending.entry_key) {
                        self.overflowed = true;
                    }
                }
            }
        }

        if order.kind == OrderKind::Exit
            && order.stop.is_none()
            && order.limit.is_none()
            && order.profit_ticks.is_none()
            && order.loss_ticks.is_none()
        {
            return;
        }
        self.push_order(order);
    }

    pub fn cancel(&mut self, id: u16) {
        let mut w = 0;
        for r in 0..self.order_len {
            if self.orders[r].id != id {
                if w != r {
                    self.orders[w] = self.orders[r];
                }
                w += 1;
            }
        }
        self.order_len = w;
    }

    pub fn cancel_all(&mut self) {
        self.order_len = 0;
    }

    #[inline]
    fn touch(&mut self, price: f64) {
        for trade in &mut self.open_trades[..self.open_len] {
            trade.highest_price = trade.highest_price.max(price);
            trade.lowest_price = trade.lowest_price.min(price);
        }
    }

    pub fn process(&mut self, bar: Bar, bar_index: usize, mintick: f64) {
        let close = bar.close;
        self.roll_day(bar.open_time);
        if self.tick.size != mintick {
            self.tick = PriceTick::new(mintick);
        }
        if self.ruin.is_some() {
            self.last_close = Some(close);
            return;
        }
        if self.order_len == 0 && self.open_len == 0 {
            self.last_close = Some(close);
            return;
        }
        let open = bar.open;
        let mut context = BarContext {
            point: (0, open),
            bar,
            bar_index,
            mintick,
        };
        if self.check_ruin(open, &context) {
            self.last_close = Some(close);
            return;
        }
        self.touch(open);
        self.fill_market_orders(open, &context);
        if self.at_vertex(open, &context) {
            self.last_close = Some(close);
            return;
        }
        let path = Self::price_path(&context.bar);
        for index in 0..3 {
            let end = path[index + 1];
            if self.fill_segment(path[index], end, index as u8 + 1, &mut context) {
                self.last_close = Some(close);
                return;
            }
            context.point = (index as u8 + 1, end);
            self.touch(end);
            if self.at_vertex(end, &context) {
                self.last_close = Some(close);
                return;
            }
        }
        self.finish_batch();
        self.last_close = Some(close);
    }

    #[inline]
    pub fn price_path(bar: &Bar) -> [f64; 4] {
        let toward_high_first = (bar.open - bar.high).abs() < (bar.open - bar.low).abs();
        if toward_high_first {
            [bar.open, bar.high, bar.low, bar.close]
        } else {
            [bar.open, bar.low, bar.high, bar.close]
        }
    }

    fn fill_segment(
        &mut self,
        mut start: f64,
        end: f64,
        segment: u8,
        context: &mut BarContext,
    ) -> bool {
        loop {
            let opening = (segment == 1 && start == context.bar.open).then_some(context.bar_index);
            let Some(trigger) = self.next_trigger(start, end, opening, context.bar_index) else {
                return false;
            };
            start = trigger.price;
            context.point = if segment == 1 && start == context.bar.open {
                (0, start)
            } else {
                (segment, start)
            };
            self.touch(start);
            self.apply(trigger, context);
            if self.check_ruin(start, context) {
                return true;
            }
        }
    }

    pub fn fill_orders_at_close(&mut self, bar: Bar, bar_index: usize, mintick: f64) {
        let close = bar.close;
        let mut context = BarContext {
            point: (4, close),
            bar,
            bar_index,
            mintick,
        };
        self.fill_market_orders(close, &context);
        if self.ruin.is_none() && !self.fill_segment(close, close, 4, &mut context) {
            self.at_vertex(close, &context);
            self.finish_batch();
        }
    }

    fn fill_market_orders(&mut self, price: f64, context: &BarContext) {
        self.mark = price;
        let mut market = [CompactOrder::default(); MAX_PENDING_ORDERS];
        let mut market_len = 0;
        let mut w = 0;
        for r in 0..self.order_len {
            if self.orders[r].is_market() {
                market[market_len] = self.orders[r];
                market_len += 1;
            } else {
                if w != r {
                    self.orders[w] = self.orders[r];
                }
                w += 1;
            }
        }
        if market_len == 0 {
            return;
        }
        self.order_len = w;
        market[..market_len].sort_unstable_by_key(|o| o.sequence);
        for order in &market[..market_len] {
            if self.ruin.is_some() {
                break;
            }
            match order.kind {
                OrderKind::Entry | OrderKind::Order => {
                    self.execute_entry(*order, price, true, context);
                }
                OrderKind::Close => self.execute_close(*order, price, context),
                OrderKind::CloseAll => self.execute_close_all(*order, price, context),
                OrderKind::Exit => {}
            }
            self.check_ruin(price, context);
        }
    }

    fn finish_batch(&mut self) {
        self.batch_start = self.next_sequence;
        let mut i = self.order_len;
        while i > 0 {
            i -= 1;
            if self.orders[i].kind != OrderKind::Exit {
                continue;
            }
            let blen = self.orders[i].binding_len as usize;
            let mut bw = 0;
            for br in 0..blen {
                let entry_key = self.orders[i].bindings[br].entry;
                let alive_open = self.open_trades[..self.open_len]
                    .iter()
                    .any(|t| t.entry_key == entry_key);
                let alive_pending = !alive_open
                    && (0..self.order_len).any(|j| {
                        j != i
                            && self.orders[j].kind.is_entry_like()
                            && self.orders[j].entry_key == entry_key
                    });
                if alive_open || alive_pending {
                    if bw != br {
                        self.orders[i].bindings[bw] = self.orders[i].bindings[br];
                    }
                    bw += 1;
                }
            }
            self.orders[i].binding_len = bw as u16;
            if bw == 0 {
                self.remove_order(i);
            }
        }
    }

    #[inline]
    fn slipped(&self, price: f64, buying: bool, mintick: f64) -> f64 {
        let amount = self.settings.slippage as f64 * mintick;
        if buying {
            price + amount
        } else {
            price - amount
        }
    }

    #[inline]
    pub fn default_quantity(&self, price: f64) -> f64 {
        if price <= 0.0 {
            return 0.0;
        }
        match self.settings.quantity_type {
            QuantityType::Fixed => self.settings.quantity_value,
            QuantityType::Cash => self.settings.quantity_value / price,
            QuantityType::PercentOfEquity => {
                self.equity(price).max(0.0) * self.settings.quantity_value / 100.0 / price
            }
        }
    }

    #[inline]
    fn commission(&self, quantity: f64, price: f64, charges_order: bool) -> f64 {
        match self.settings.commission_type {
            CommissionType::Percent => quantity * price * self.settings.commission_value / 100.0,
            CommissionType::CashPerContract => quantity * self.settings.commission_value,
            CommissionType::CashPerOrder => {
                if charges_order {
                    self.settings.commission_value
                } else {
                    0.0
                }
            }
        }
    }

    fn execute_entry(
        &mut self,
        order: CompactOrder,
        raw_price: f64,
        use_slippage: bool,
        context: &BarContext,
    ) {
        if self.ruin.is_some() {
            return;
        }
        let price = if use_slippage {
            self.slipped(raw_price, order.is_long, context.mintick)
        } else {
            raw_price
        };
        let position = self.position_size();
        let opposes_position = if order.is_long {
            position < -EPSILON
        } else {
            position > EPSILON
        };

        match order.kind {
            OrderKind::Entry => {
                let mut filled = false;
                let forbidden = self
                    .risk
                    .allowed_direction
                    .is_some_and(|long| long != order.is_long);
                if opposes_position {
                    filled |= self.close(
                        |t| t.is_long != order.is_long,
                        None,
                        price,
                        ExitIdRef::Str(order.id),
                        order.comment,
                        context,
                    );
                    if self.ruin.is_some() {
                        return;
                    }
                } else if !forbidden {
                    let same_side = self.open_trades[..self.open_len]
                        .iter()
                        .filter(|t| t.is_long == order.is_long)
                        .count();
                    if same_side >= self.settings.pyramiding.max(1) {
                        return;
                    }
                }
                let mut quantity = 0.0;
                if !forbidden {
                    quantity = order
                        .quantity
                        .unwrap_or_else(|| self.default_quantity(price));
                    if let Some(most) = self.risk.max_position_size {
                        let held: f64 = self.open_trades[..self.open_len]
                            .iter()
                            .filter(|t| t.is_long == order.is_long)
                            .map(|t| t.quantity)
                            .sum();
                        quantity = quantity.min((most - held).max(0.0));
                    }
                    if self.can_afford(&order, quantity, price, context) {
                        filled |= self.open(&order, quantity, price, context, !filled);
                    }
                }
                if filled {
                    self.note_fill();
                    self.apply_oca(&order, quantity, price);
                }
            }
            OrderKind::Order => {
                let mut remaining = order
                    .quantity
                    .unwrap_or_else(|| self.default_quantity(price));
                let total = remaining;
                let mut filled = false;
                if opposes_position {
                    let reduce = remaining.min(position.abs());
                    filled |= self.close(
                        |t| t.is_long != order.is_long,
                        Some(reduce),
                        price,
                        ExitIdRef::Str(order.id),
                        order.comment,
                        context,
                    );
                    remaining -= reduce;
                    if self.ruin.is_some() {
                        return;
                    }
                }
                if self.can_afford(&order, remaining, price, context) {
                    filled |= self.open(&order, remaining, price, context, !filled);
                }
                if filled {
                    self.note_fill();
                    self.apply_oca(&order, total, price);
                }
            }
            OrderKind::Exit | OrderKind::Close | OrderKind::CloseAll => {}
        }
    }

    fn open(
        &mut self,
        order: &CompactOrder,
        quantity: f64,
        price: f64,
        context: &BarContext,
        charges_order: bool,
    ) -> bool {
        if self.ruin.is_some() || !quantity.is_finite() || quantity <= EPSILON {
            return false;
        }
        for i in 0..self.order_len {
            if self.orders[i].kind != OrderKind::Exit || self.orders[i].from_entry != NO_STR {
                continue;
            }
            let covered = self.orders[i].sequence >= self.batch_start
                || self.open_trades[..self.open_len]
                    .iter()
                    .any(|t| self.orders[i].has_binding(t.entry_key));
            if covered && !self.orders[i].bind(order.entry_key) {
                self.overflowed = true;
            }
        }
        if self.open_len >= MAX_OPEN_TRADES {
            self.overflowed = true;
            return false;
        }
        self.open_trades[self.open_len] = CompactOpenTrade {
            entry_key: order.entry_key,
            entry_id: order.id,
            entry_sequence: order.sequence,
            entry_point: context.point,
            entry_comment: order.comment,
            highest_price: price,
            lowest_price: price,
            is_long: order.is_long,
            quantity,
            initial_quantity: quantity,
            entry_bar: context.bar_index,
            entry_time: context.bar.open_time,
            entry_price: price,
            entry_commission: self.commission(quantity, price, charges_order),
        };
        self.open_len += 1;
        true
    }

    fn apply_oca(&mut self, order: &CompactOrder, filled: f64, price: f64) {
        let Some(kind) = order.oca_kind else {
            return;
        };
        if order.oca_name == NO_STR {
            return;
        }
        let name = order.oca_name;
        match kind {
            OcaKind::Cancel => {
                let mut w = 0;
                for r in 0..self.order_len {
                    let in_group = self.orders[r].kind.is_entry_like()
                        && self.orders[r].oca_kind.is_some()
                        && self.orders[r].oca_name == name;
                    if !in_group {
                        if w != r {
                            self.orders[w] = self.orders[r];
                        }
                        w += 1;
                    }
                }
                self.order_len = w;
            }
            OcaKind::Reduce => {
                let mut defaults = [(0u32, 0.0f64); MAX_PENDING_ORDERS];
                let mut dlen = 0;
                for i in 0..self.order_len {
                    let other = &self.orders[i];
                    if other.kind.is_entry_like()
                        && other.oca_kind.is_some()
                        && other.oca_name == name
                    {
                        let qty = other
                            .quantity
                            .unwrap_or_else(|| self.default_quantity(price));
                        defaults[dlen] = (other.sequence, qty);
                        dlen += 1;
                    }
                }
                for &(seq, qty) in &defaults[..dlen] {
                    let left = qty - filled;
                    if left <= EPSILON {
                        let mut w = 0;
                        for r in 0..self.order_len {
                            if self.orders[r].sequence != seq {
                                if w != r {
                                    self.orders[w] = self.orders[r];
                                }
                                w += 1;
                            }
                        }
                        self.order_len = w;
                    } else {
                        for i in 0..self.order_len {
                            if self.orders[i].sequence == seq {
                                self.orders[i].quantity = Some(left);
                                break;
                            }
                        }
                    }
                }
            }
        }
    }

    fn execute_close(&mut self, order: CompactOrder, price: f64, context: &BarContext) {
        let mut total = 0.0;
        let mut first_is_long = None;
        for trade in &self.open_trades[..self.open_len] {
            if trade.entry_id == order.id {
                total += trade.quantity;
                if first_is_long.is_none() {
                    first_is_long = Some(trade.is_long);
                }
            }
        }
        let quantity = order
            .quantity
            .or_else(|| order.quantity_percent.map(|p| total * p / 100.0));
        let is_long = first_is_long.unwrap_or(true);
        let closed = self.close(
            |t| t.entry_id == order.id,
            quantity,
            self.slipped(price, !is_long, context.mintick),
            ExitIdRef::CloseEntry(order.id),
            order.comment,
            context,
        );
        if closed {
            self.note_fill();
        }
    }

    fn execute_close_all(&mut self, order: CompactOrder, price: f64, context: &BarContext) {
        let is_long = self.position_size() > 0.0;
        let closed = self.close(
            |_| true,
            None,
            self.slipped(price, !is_long, context.mintick),
            ExitIdRef::ClosePositionOrder,
            order.comment,
            context,
        );
        if closed {
            self.note_fill();
        }
    }

    fn close(
        &mut self,
        selects: impl Fn(&CompactOpenTrade) -> bool,
        quantity: Option<f64>,
        price: f64,
        exit_id: ExitIdRef,
        exit_comment: u16,
        context: &BarContext,
    ) -> bool {
        let closed = self.settle(selects, quantity, price, exit_id, exit_comment, context);
        let mark = if self.mark > 0.0 { self.mark } else { price };
        self.check_ruin(mark, context);
        closed
    }

    fn settle(
        &mut self,
        selects: impl Fn(&CompactOpenTrade) -> bool,
        quantity: Option<f64>,
        price: f64,
        exit_id: ExitIdRef,
        exit_comment: u16,
        context: &BarContext,
    ) -> bool {
        let mut remaining = quantity.unwrap_or(f64::INFINITY);
        let mut charged_order = false;
        let mut index = 0;
        while index < self.open_len && remaining > EPSILON {
            let mut trade = self.open_trades[index];
            if !selects(&trade) {
                index += 1;
                continue;
            }
            trade.highest_price = trade.highest_price.max(price);
            trade.lowest_price = trade.lowest_price.min(price);
            let closing = trade.quantity.min(remaining);
            let entry_share = trade.entry_commission * (closing / trade.quantity);
            let exit_commission = self.commission(closing, price, !charged_order);
            charged_order = true;
            let direction = if trade.is_long { 1.0 } else { -1.0 };
            let profit =
                (price - trade.entry_price) * direction * closing - entry_share - exit_commission;
            let (max_runup, max_drawdown) = excursions(
                trade.is_long,
                trade.entry_price,
                closing,
                trade.highest_price,
                trade.lowest_price,
            );
            self.closed_count += 1;
            self.net_profit += profit;
            if self.net_profit > self.closed_equity_peak {
                self.closed_equity_peak = self.net_profit;
            }
            let closed_dd = self.net_profit - self.closed_equity_peak;
            if closed_dd < self.closed_trade_drawdown {
                self.closed_trade_drawdown = closed_dd;
            }
            self.last_closed_profit = Some(profit);
            if profit > 0.0 {
                self.win_count += 1;
                self.gross_profit += profit;
            } else if profit < 0.0 {
                self.loss_count += 1;
                self.gross_loss -= profit;
            }
            if self.collect_trades {
                self.closed_trades.push(CompactTrade {
                    id: self.closed_count,
                    entry_id: trade.entry_id,
                    entry_sequence: trade.entry_sequence,
                    entry_point: trade.entry_point,
                    exit_point: context.point,
                    entry_comment: trade.entry_comment,
                    exit_comment,
                    exit_id,
                    is_long: trade.is_long,
                    quantity: closing,
                    entry_bar: trade.entry_bar,
                    entry_time: trade.entry_time,
                    entry_price: trade.entry_price,
                    exit_bar: context.bar_index,
                    exit_time: context.bar.open_time,
                    exit_price: price,
                    commission: entry_share + exit_commission,
                    profit,
                    max_runup,
                    max_drawdown,
                });
            }
            remaining -= closing;
            if closing >= trade.quantity - EPSILON {
                self.remove_open_trade(index);
            } else {
                self.open_trades[index].quantity -= closing;
                self.open_trades[index].entry_commission -= entry_share;
                index += 1;
            }
        }
        charged_order
    }

    fn next_trigger(
        &self,
        from: f64,
        to: f64,
        opening: Option<usize>,
        bar_index: usize,
    ) -> Option<Trigger> {
        let prior = opening.filter(|&bar| bar > 0).and_then(|_| self.last_close);
        let fill_ticks = self.exit_overlay.fill_limits_ticks;
        let mut best: Option<Trigger> = None;
        for order_index in 0..self.order_len {
            let order = &self.orders[order_index];
            match order.kind {
                OrderKind::Entry | OrderKind::Order => {
                    if let Some(candidate) =
                        entry_trigger(order_index, order, from, to, prior, self.tick, fill_ticks)
                    {
                        consider(&mut best, candidate);
                    }
                }
                OrderKind::Exit => {
                    for trade_index in 0..self.open_len {
                        let trade = &self.open_trades[trade_index];
                        if !order.covers(trade) {
                            continue;
                        }
                        let (stop, limit) = exit_levels(order, trade, self.tick);
                        if let Some(stop) = stop
                            && let Some(hit) = stop_hit(
                                stop,
                                !trade.is_long,
                                from,
                                to,
                                opening
                                    .filter(|&bar| trade.entry_bar < bar)
                                    .and_then(|_| self.last_close),
                            )
                        {
                            consider(
                                &mut best,
                                Trigger {
                                    action: TriggerAction::Exit(order_index, trade_index, true),
                                    price: hit.0,
                                    distance: hit.1,
                                    sequence: order.sequence,
                                },
                            );
                        }
                        if let Some(limit) = limit
                            && let Some(hit) =
                                limit_reach(limit, trade.is_long, from, to, fill_ticks, self.tick.size)
                        {
                            consider(
                                &mut best,
                                Trigger {
                                    action: TriggerAction::Exit(order_index, trade_index, false),
                                    price: hit.0,
                                    distance: hit.1,
                                    sequence: order.sequence,
                                },
                            );
                        }
                    }
                }
                OrderKind::Close | OrderKind::CloseAll => {}
            }
        }
        if self.exit_overlay.has_price_stops() {
            let sl_pct = self.exit_overlay.sl_stop_pct.filter(|v| v.is_finite() && *v > 0.0);
            let tp_pct = self.exit_overlay.tp_stop_pct.filter(|v| v.is_finite() && *v > 0.0);
            let tsl_pct = self.exit_overlay.tsl_stop_pct.filter(|v| v.is_finite() && *v > 0.0);
            let tsl_th = self
                .exit_overlay
                .tsl_activation_pct
                .filter(|v| v.is_finite() && *v > 0.0)
                .unwrap_or(0.0);
            for trade_index in 0..self.open_len {
                let trade = &self.open_trades[trade_index];
                // 严格防前视：与 VBT Pro 一致，附加止损/止盈自入场次根起生效。
                if trade.entry_bar >= bar_index {
                    continue;
                }
                let seq = u32::MAX - 3 + (trade_index as u32).min(2);
                if let Some(sl) = sl_pct {
                    let raw = if trade.is_long {
                        trade.entry_price * (1.0 - sl / 100.0)
                    } else {
                        trade.entry_price * (1.0 + sl / 100.0)
                    };
                    let level = self.tick.snap(raw);
                    if let Some(hit) = reach(level, !trade.is_long, from, to) {
                        consider(
                            &mut best,
                            Trigger {
                                action: TriggerAction::OverlayExit(
                                    trade_index,
                                    OverlayExitKind::StopLoss,
                                ),
                                price: hit.0,
                                distance: hit.1,
                                sequence: seq,
                            },
                        );
                    }
                }
                if let Some(tp) = tp_pct {
                    let raw = if trade.is_long {
                        trade.entry_price * (1.0 + tp / 100.0)
                    } else {
                        trade.entry_price * (1.0 - tp / 100.0)
                    };
                    let level = self.tick.snap(raw);
                    if let Some(hit) =
                        limit_reach(level, trade.is_long, from, to, fill_ticks, self.tick.size)
                    {
                        consider(
                            &mut best,
                            Trigger {
                                action: TriggerAction::OverlayExit(
                                    trade_index,
                                    OverlayExitKind::TakeProfit,
                                ),
                                price: hit.0,
                                distance: hit.1,
                                sequence: seq,
                            },
                        );
                    }
                }
                if let Some(tsl) = tsl_pct {
                    let (fav, gain_pct, raw_level) = if trade.is_long {
                        let fav = trade.highest_price.max(from);
                        let gain = if trade.entry_price > 0.0 {
                            (fav - trade.entry_price) / trade.entry_price * 100.0
                        } else {
                            0.0
                        };
                        (fav, gain, fav * (1.0 - tsl / 100.0))
                    } else {
                        let fav = trade.lowest_price.min(from);
                        let gain = if trade.entry_price > 0.0 {
                            (trade.entry_price - fav) / trade.entry_price * 100.0
                        } else {
                            0.0
                        };
                        (fav, gain, fav * (1.0 + tsl / 100.0))
                    };
                    let _ = fav;
                    if gain_pct >= tsl_th - 1e-12 {
                        let level = self.tick.snap(raw_level);
                        if let Some(hit) = reach(level, !trade.is_long, from, to) {
                            consider(
                                &mut best,
                                Trigger {
                                    action: TriggerAction::OverlayExit(
                                        trade_index,
                                        OverlayExitKind::TrailingStop,
                                    ),
                                    price: hit.0,
                                    distance: hit.1,
                                    sequence: seq,
                                },
                            );
                        }
                    }
                }
            }
        }
        if self.ruin.is_none()
            && let Some(level) = self.ruin_price()
            && let Some(hit) = reach(level, self.position_size() < 0.0, from, to)
        {
            consider(
                &mut best,
                Trigger {
                    action: TriggerAction::Ruin,
                    price: hit.0,
                    distance: hit.1,
                    sequence: u32::MAX,
                },
            );
        }
        best
    }

    fn apply(&mut self, trigger: Trigger, context: &BarContext) {
        self.mark = trigger.price;
        match trigger.action {
            TriggerAction::Activate(order_index) => {
                self.orders[order_index].stop = None;
            }
            TriggerAction::FillEntry(order_index, via_stop) => {
                let order = self.remove_order(order_index);
                self.execute_entry(order, trigger.price, via_stop, context);
            }
            TriggerAction::Exit(order_index, trade_index, via_stop) => {
                self.apply_exit(order_index, trade_index, via_stop, trigger.price, context);
            }
            TriggerAction::OverlayExit(trade_index, kind) => {
                if trade_index < self.open_len {
                    let trade = self.open_trades[trade_index];
                    let entry = trade.entry_key;
                    let (via_stop, exit_id) = match kind {
                        OverlayExitKind::StopLoss => (true, ExitIdRef::StopLossOverlay),
                        OverlayExitKind::TakeProfit => (false, ExitIdRef::TakeProfitOverlay),
                        OverlayExitKind::TrailingStop => (true, ExitIdRef::TrailingStopOverlay),
                    };
                    let price = if via_stop {
                        self.slipped(trigger.price, !trade.is_long, context.mintick)
                    } else {
                        trigger.price
                    };
                    let closed = self.close(
                        |t| t.entry_key == entry,
                        None,
                        price,
                        exit_id,
                        NO_STR,
                        context,
                    );
                    if closed {
                        self.note_fill();
                    }
                }
            }
            TriggerAction::Ruin => self.go_broke(trigger.price, context),
        }
    }

    fn apply_exit(
        &mut self,
        order_index: usize,
        trade_index: usize,
        via_stop: bool,
        trigger_price: f64,
        context: &BarContext,
    ) {
        let mut order = self.remove_order(order_index);
        let trade = self.open_trades[trade_index];
        let entry = trade.entry_key;
        let requested = order.exit_quantity(&trade);
        let price = if via_stop {
            self.slipped(trigger_price, !trade.is_long, context.mintick)
        } else {
            trigger_price
        };
        let specific = if via_stop {
            order.comment_loss
        } else {
            order.comment_profit
        };
        let comment = if specific != NO_STR {
            specific
        } else {
            order.comment
        };
        let partial = requested < trade.quantity;
        let closed = self.close(
            |t| t.entry_key == entry,
            Some(requested.min(trade.quantity)),
            price,
            ExitIdRef::Str(order.id),
            comment,
            context,
        );
        if closed {
            self.note_fill();
        }
        if self.ruin.is_none() {
            if partial {
                for b in &mut order.bindings[..order.binding_len as usize] {
                    if b.entry == entry {
                        b.reduced = true;
                        break;
                    }
                }
            }
            self.push_order(order);
        }
    }
}

#[inline]
fn consider(best: &mut Option<Trigger>, candidate: Trigger) {
    if best.as_ref().is_some_and(|current| {
        (current.distance, current.sequence) <= (candidate.distance, candidate.sequence)
    }) {
        return;
    }
    *best = Some(candidate);
}

#[inline]
fn reach(level: f64, at_or_above: bool, p0: f64, p1: f64) -> Option<(f64, f64)> {
    if at_or_above {
        if p0 >= level {
            return Some((p0, 0.0));
        }
        if p1 >= level {
            return Some((level, level - p0));
        }
    } else {
        if p0 <= level {
            return Some((p0, 0.0));
        }
        if p1 <= level {
            return Some((level, p0 - level));
        }
    }
    None
}

#[inline]
fn stop_hit(level: f64, buy: bool, from: f64, to: f64, prior: Option<f64>) -> Option<(f64, f64)> {
    if prior.is_some_and(|close| reach(level, buy, close, close).is_some()) {
        return Some((from, 0.0));
    }
    reach(level, buy, from, to)
}

/// 限价单穿透判定：当 `fill_ticks == 0` 时与 `reach` 逐比特一致；
/// 当 `fill_ticks > 0` 时，价格需穿透限价至少 `fill_ticks * tick_size` 才触发，成交价仍取限价（或开盘跳空价）。
#[inline]
fn limit_reach(
    limit: f64,
    at_or_above: bool,
    p0: f64,
    p1: f64,
    fill_ticks: usize,
    tick_size: f64,
) -> Option<(f64, f64)> {
    if fill_ticks == 0 || tick_size <= 0.0 {
        return reach(limit, at_or_above, p0, p1);
    }
    let delta = fill_ticks as f64 * tick_size;
    if at_or_above {
        let threshold = limit + delta;
        if p0 >= threshold {
            return Some((p0, 0.0));
        }
        if p1 >= threshold {
            let fill = if p0 >= limit { p0 } else { limit };
            return Some((fill, threshold - p0));
        }
    } else {
        let threshold = limit - delta;
        if p0 <= threshold {
            return Some((p0, 0.0));
        }
        if p1 <= threshold {
            let fill = if p0 <= limit { p0 } else { limit };
            return Some((fill, p0 - threshold));
        }
    }
    None
}

#[inline]
fn entry_trigger(
    order_index: usize,
    order: &CompactOrder,
    from: f64,
    to: f64,
    prior: Option<f64>,
    tick: PriceTick,
    fill_ticks: usize,
) -> Option<Trigger> {
    if let Some(stop) = order.stop.map(|p| tick.snap(p))
        && let Some(hit) = stop_hit(stop, order.is_long, from, to, prior)
    {
        let action = if order.limit.is_none() {
            TriggerAction::FillEntry(order_index, true)
        } else {
            TriggerAction::Activate(order_index)
        };
        return Some(Trigger {
            action,
            price: hit.0,
            distance: hit.1,
            sequence: order.sequence,
        });
    }
    if order.stop.is_none()
        && let Some(limit) = order.limit.map(|p| tick.snap(p))
        && let Some(hit) = limit_reach(limit, !order.is_long, from, to, fill_ticks, tick.size)
    {
        return Some(Trigger {
            action: TriggerAction::FillEntry(order_index, false),
            price: hit.0,
            distance: hit.1,
            sequence: order.sequence,
        });
    }
    None
}

#[inline]
fn exit_levels(
    order: &CompactOrder,
    trade: &CompactOpenTrade,
    tick: PriceTick,
) -> (Option<f64>, Option<f64>) {
    let dir = if trade.is_long { 1.0 } else { -1.0 };
    let limit = order.limit.or_else(|| {
        order
            .profit_ticks
            .map(|ticks| trade.entry_price + dir * ticks * tick.size)
    });
    let stop = order.stop.or_else(|| {
        order
            .loss_ticks
            .map(|ticks| trade.entry_price - dir * ticks * tick.size)
    });
    (stop.map(|p| tick.snap(p)), limit.map(|p| tick.snap(p)))
}
