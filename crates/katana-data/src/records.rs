fn is_zero(value: &i64) -> bool {
    *value == 0
}

use serde::{Deserialize, Serialize};

use crate::{DataMode, DataStatus, Provenance};

#[derive(Clone, Copy, Debug, Eq, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum QuoteUniverse {
    Us,
    Hk,
    Cn,
    Crypto,
}

#[derive(Clone, Copy, Debug, Eq, PartialEq, Serialize, Deserialize)]
pub enum TradeSide {
    #[serde(rename = "buy")]
    Buy,
    #[serde(rename = "sell")]
    Sell,
    #[serde(rename = "unknown")]
    Unknown,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct QuoteState {
    pub symbol: String,
    pub name: String,
    pub market: String,
    pub price: f64,
    #[serde(rename = "prevClose")]
    pub prev_close: f64,
    pub open: f64,
    pub high: f64,
    pub low: f64,
    pub volume: f64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub universe: Option<QuoteUniverse>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub amount: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub bids: Option<Vec<OrderBookLevel>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub asks: Option<Vec<OrderBookLevel>>,
    /// TDX quotes are converted from numeric epoch milliseconds to ISO-8601 here.
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        rename = "timestampIso"
    )]
    pub timestamp_iso: Option<String>,
    /// A Sina wall-clock timestamp is retained verbatim; it is not treated as epoch time.
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        rename = "wallClockTs"
    )]
    pub wall_clock_ts: Option<String>,
    #[serde(rename = "timestampMs", skip_serializing_if = "Option::is_none")]
    pub timestamp_ms: Option<i64>,
    pub status: DataStatus,
}
pub type Quote = QuoteState;

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct IndexState {
    pub symbol: String,
    pub name: String,
    pub price: f64,
    #[serde(rename = "changePct")]
    pub change_pct: f64,
    pub status: DataStatus,
}
pub type Index = IndexState;

#[derive(Clone, Debug, Eq, PartialEq, Serialize, Deserialize)]
pub struct NewsState {
    pub id: String,
    pub headline: String,
    pub source: String,
    pub time: String,
    pub tag: String,
    pub status: DataStatus,
}
pub type News = NewsState;

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct TradeTick {
    pub symbol: String,
    /// TDX wire time, usually HH:MM:SS; deliberately remains a string.
    pub time: String,
    pub price: f64,
    pub quantity: f64,
    /// Legacy field retained for Wave 0 compatibility; TDX time is authoritative and string-valued.
    #[serde(default, skip_serializing_if = "is_zero", rename = "timestampMs")]
    pub timestamp_ms: i64,
    pub side: TradeSide,
    pub status: DataStatus,
}
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct OrderBookLevel {
    pub price: f64,
    pub quantity: f64,
}
impl OrderBookLevel {
    pub fn qty(&self) -> f64 {
        self.quantity
    }
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct OrderBookState {
    pub symbol: String,
    pub bids: Vec<OrderBookLevel>,
    pub asks: Vec<OrderBookLevel>,
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        rename = "timestampMs"
    )]
    pub timestamp_ms: Option<i64>,
    pub status: DataStatus,
}
pub type OrderBook = OrderBookState;

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct OrderflowSummary {
    pub spread: f64,
    #[serde(rename = "bidImbalancePct")]
    pub bid_imbalance_pct: f64,
    pub delta: f64,
    pub cvd: f64,
    #[serde(rename = "aggressorBuyPct")]
    pub aggressor_buy_pct: f64,
    pub poc: f64,
    pub vwap: f64,
    pub status: DataStatus,
}
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct OrderflowRecord {
    pub symbol: String,
    #[serde(default)]
    pub bars: Vec<FootprintBar>,
    pub summary: OrderflowSummary,
    pub status: DataStatus,
}
pub type Orderflow = OrderflowRecord;

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Candle {
    pub time: i64,
    pub open: f64,
    pub high: f64,
    pub low: f64,
    pub close: f64,
    pub volume: f64,
}
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct FootprintLevel {
    pub price: f64,
    #[serde(rename = "bidVolume")]
    pub bid_volume: f64,
    #[serde(rename = "askVolume")]
    pub ask_volume: f64,
}
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct FootprintBar {
    /// Epoch seconds (never milliseconds).
    pub time: i64,
    pub open: f64,
    pub high: f64,
    pub low: f64,
    pub close: f64,
    pub levels: Vec<FootprintLevel>,
    #[serde(rename = "totalBid")]
    pub total_bid: f64,
    #[serde(rename = "totalAsk")]
    pub total_ask: f64,
    pub delta: f64,
    pub poc: f64,
}
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct SeriesPoint {
    pub time: String,
    pub value: f64,
}
pub type BacktestSeriesPoint = SeriesPoint;

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct BacktestStats {
    pub start: String,
    pub end: String,
    pub period: String,
    pub start_value: f64,
    pub end_value: f64,
    pub total_return: f64,
    pub benchmark_return: f64,
    pub max_gross_exposure: f64,
    pub total_fees_paid: f64,
    pub max_dd: f64,
    pub max_dd_duration: String,
    pub total_trades: u64,
    pub total_closed_trades: u64,
    pub total_open_trades: u64,
    pub open_trade_pnl: f64,
    pub win_rate: f64,
    pub best_trade: f64,
    pub worst_trade: f64,
    pub avg_winning_trade: f64,
    pub avg_losing_trade: f64,
    pub avg_winning_trade_duration: String,
    pub avg_losing_trade_duration: String,
    pub profit_factor: f64,
    pub expectancy: f64,
    pub sharpe_ratio: f64,
    pub calmar_ratio: f64,
    pub omega_ratio: f64,
    pub sortino_ratio: f64,
}
pub type VbtStats = BacktestStats;

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct BacktestTrade {
    pub id: u64,
    pub col: u64,
    pub size: f64,
    pub entry_idx: u64,
    pub entry_price: f64,
    pub entry_fees: f64,
    pub exit_idx: u64,
    pub exit_price: f64,
    pub exit_fees: f64,
    pub pnl: f64,
    #[serde(rename = "return")]
    pub return_pct: f64,
    pub direction: String,
    pub status: String,
    pub entry_time: String,
    pub exit_time: String,
}
pub type VbtTradeRecord = BacktestTrade;

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct MonthlyReturn {
    pub year: i32,
    pub months: Vec<Option<f64>>,
}
pub type VbtMonthlyRow = MonthlyReturn;
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct MaeMfePoint {
    pub id: u64,
    pub direction: String,
    pub mfe_pct: f64,
    pub mae_pct: f64,
    pub pnl: f64,
    pub return_pct: f64,
}
pub type VbtMaeMfePoint = MaeMfePoint;
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct SweepCell {
    pub param_x: f64,
    pub param_y: f64,
    pub total_return: f64,
    pub sharpe_ratio: f64,
    pub max_dd: f64,
    pub win_rate: f64,
    pub total_trades: u64,
}
pub type VbtSweepCell = SweepCell;

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct BacktestRecord {
    pub symbol: String,
    pub stats: BacktestStats,
    pub trades: Vec<BacktestTrade>,
    pub equity: Vec<SeriesPoint>,
    pub underwater: Vec<SeriesPoint>,
    pub monthly: Vec<MonthlyReturn>,
    pub mae_mfe: Vec<MaeMfePoint>,
    pub provenance: Provenance,
    pub status: DataStatus,
}
pub type Backtest = BacktestRecord;

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct SweepRecord {
    pub symbol: String,
    pub x_name: String,
    pub y_name: String,
    pub x_values: Vec<f64>,
    pub y_values: Vec<f64>,
    pub cells: Vec<SweepCell>,
    pub provenance: Provenance,
    pub status: DataStatus,
}
pub type BacktestSweep = SweepRecord;

impl DataStatus {
    pub fn for_record(&self) -> DataMode {
        self.mode
    }
}
