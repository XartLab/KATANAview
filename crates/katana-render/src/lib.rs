//! Pure, GPUI-consumable rendering contracts for KATANAview.
//!
//! This crate deliberately owns no window, panel registry, timer, or network state.  A panel
//! feeds a [`ChartSeries`] or [`OrderflowSnapshot`] into one of the stateful renderers and gets
//! back a deterministic [`RenderFrame`] made of render-ready geometry.  GPUI views can translate
//! the geometry into their paint primitives without carrying over Canvas2D, DOM, lightweight
//! charts, or TradingView runtime assumptions.
//!
//! Time units are intentionally explicit in the documentation and field names:
//! * candles, footprint bars, and crosshair bar times are epoch **seconds**;
//! * liquidity column timestamps are epoch **milliseconds**.

use std::{cmp::Ordering, ops::Range};

use katana_domain::PanelType;
use katana_theme::ThemeTokens;
use serde::{Deserialize, Serialize};

/// Epoch seconds used by candles, footprint bars, and chart crosshair selections.
pub type EpochSeconds = i64;
/// Epoch milliseconds used by quote observations and liquidity heatmap columns.
pub type EpochMilliseconds = i64;

/// Feed/render state shown by a primitive. Replay, fixture and live are deliberately separate
/// from partial/stale/error so a consumer cannot present recorded or fixture data as live.
#[derive(Clone, Copy, Debug, Default, Eq, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "UPPERCASE")]
pub enum RenderStatusKind {
    #[default]
    Empty,
    Partial,
    Stale,
    Fixture,
    Replay,
    Live,
    Error,
}

#[derive(Clone, Debug, Default, Eq, PartialEq, Serialize, Deserialize)]
pub struct RenderStatus {
    pub kind: RenderStatusKind,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub message: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub observed_at_ms: Option<EpochMilliseconds>,
}

impl RenderStatus {
    pub fn empty() -> Self {
        Self::default()
    }

    pub fn partial(message: impl Into<String>) -> Self {
        Self {
            kind: RenderStatusKind::Partial,
            message: Some(message.into()),
            observed_at_ms: None,
        }
    }

    pub fn stale(message: impl Into<String>) -> Self {
        Self {
            kind: RenderStatusKind::Stale,
            message: Some(message.into()),
            observed_at_ms: None,
        }
    }

    pub fn fixture() -> Self {
        Self {
            kind: RenderStatusKind::Fixture,
            ..Self::default()
        }
    }
    pub fn replay() -> Self {
        Self {
            kind: RenderStatusKind::Replay,
            ..Self::default()
        }
    }

    pub fn live() -> Self {
        Self {
            kind: RenderStatusKind::Live,
            ..Self::default()
        }
    }

    pub fn error(message: impl Into<String>) -> Self {
        Self {
            kind: RenderStatusKind::Error,
            message: Some(message.into()),
            observed_at_ms: None,
        }
    }

    pub fn is_stale(&self) -> bool {
        self.kind == RenderStatusKind::Stale
    }

    pub fn label(&self) -> &'static str {
        match self.kind {
            RenderStatusKind::Empty => "EMPTY",
            RenderStatusKind::Partial => "PARTIAL",
            RenderStatusKind::Stale => "STALE",
            RenderStatusKind::Fixture => "FIXTURE",
            RenderStatusKind::Replay => "REPLAY",
            RenderStatusKind::Live => "LIVE",
            RenderStatusKind::Error => "ERROR",
        }
    }
}

/// Compatibility aliases used by panel/data adapters that call the same state a data status.
pub type DataStatus = RenderStatus;
pub type DataStatusKind = RenderStatusKind;

/// Stateful plot viewport.  `x/y/width/height` retain the Wave 0 frame contract; bar width and
/// offset are render state, not data state, and must survive incremental updates.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Viewport {
    pub x: f32,
    pub y: f32,
    pub width: f32,
    pub height: f32,
    #[serde(default = "default_bar_width")]
    pub bar_width: f32,
    /// Number of bars hidden from the newest/right edge.  Zero means right aligned.
    #[serde(default)]
    pub offset: usize,
    #[serde(default = "default_zoom")]
    pub zoom: f32,
    /// Fractional horizontal scroll retained for a GPUI drag gesture.
    #[serde(default)]
    pub scroll: f32,
}

const fn default_bar_width() -> f32 {
    22.0
}

const fn default_zoom() -> f32 {
    1.0
}

impl Default for Viewport {
    fn default() -> Self {
        Self {
            x: 0.0,
            y: 0.0,
            width: 0.0,
            height: 0.0,
            bar_width: default_bar_width(),
            offset: 0,
            zoom: default_zoom(),
            scroll: 0.0,
        }
    }
}

impl Viewport {
    pub fn new(width: f32, height: f32) -> Self {
        Self {
            width,
            height,
            ..Self::default()
        }
    }

    pub fn plot_width(&self, axis_width: f32) -> f32 {
        (self.width - axis_width).max(0.0)
    }

    pub fn plot_height(&self, axis_height: f32) -> f32 {
        (self.height - axis_height).max(0.0)
    }

    /// Visible bar indices are returned oldest-to-newest and are always in bounds.
    pub fn visible_range(&self, total_bars: usize, axis_width: f32) -> Range<usize> {
        if total_bars == 0 {
            return 0..0;
        }
        let width = self.bar_width.max(1.0);
        let capacity = (self.plot_width(axis_width) / width).ceil() as usize;
        let end = total_bars.saturating_sub(self.offset.min(total_bars));
        let start = end.saturating_sub(capacity.max(1));
        start..end
    }

    pub fn set_dimensions(&mut self, width: f32, height: f32) {
        self.width = width.max(0.0);
        self.height = height.max(0.0);
    }

    /// Apply a wheel zoom while preserving the bar under `anchor_x` as closely as possible.
    pub fn zoom_at(
        &mut self,
        factor: f32,
        anchor_x: f32,
        total_bars: usize,
        config: &RenderConfig,
    ) {
        let old_width = self.bar_width;
        let next = (old_width * factor.max(0.01)).clamp(config.bar_width_min, config.bar_width_max);
        if (next - old_width).abs() < f32::EPSILON {
            return;
        }
        let from_right =
            ((self.plot_width(config.axis_width) - anchor_x).max(0.0) / old_width).max(0.0);
        let next_from_right = from_right * old_width / next;
        let delta = (from_right - next_from_right).round() as isize;
        self.bar_width = next;
        self.zoom = (next / config.bar_width_default).max(0.01);
        if delta.is_negative() {
            self.offset = self.offset.saturating_sub(delta.unsigned_abs());
        } else {
            self.offset = self.offset.saturating_add(delta as usize);
        }
        self.offset = self.offset.min(total_bars.saturating_sub(1));
    }

    pub fn pan_bars(&mut self, delta: isize, total_bars: usize) {
        if delta.is_negative() {
            self.offset = self.offset.saturating_sub(delta.unsigned_abs());
        } else {
            self.offset = self.offset.saturating_add(delta as usize);
        }
        self.offset = self.offset.min(total_bars.saturating_sub(1));
        self.scroll = self.offset as f32;
    }

    pub fn reset(&mut self, config: &RenderConfig) {
        self.bar_width = config.bar_width_default;
        self.offset = 0;
        self.zoom = 1.0;
        self.scroll = 0.0;
    }
}

/// Explicit crosshair state.  `time` is epoch seconds for chart/footprint bars; heatmap
/// renderers use `column_timestamp_ms` when a column is selected.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
pub struct Crosshair {
    pub visible: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub x: Option<f32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub y: Option<f32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub price: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub time: Option<EpochSeconds>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub column_timestamp_ms: Option<EpochMilliseconds>,
}

impl Crosshair {
    pub fn at(x: f32, y: f32) -> Self {
        Self {
            visible: true,
            x: Some(x),
            y: Some(y),
            ..Self::default()
        }
    }

    pub fn with_price(mut self, price: f64) -> Self {
        self.price = Some(price);
        self
    }

    pub fn with_time(mut self, time: EpochSeconds) -> Self {
        self.time = Some(time);
        self
    }

    pub fn clear(&mut self) {
        *self = Self::default();
    }
}

/// K-line visual style retained from the chart adapter contract.
#[derive(Clone, Copy, Debug, Default, Eq, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum CandleStyle {
    #[default]
    Solid,
    Hollow,
}

#[derive(Clone, Copy, Debug, Default, Eq, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum IndicatorPane {
    #[default]
    Price,
    Separate,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct ChartCandle {
    /// Epoch seconds (not milliseconds).
    pub time: EpochSeconds,
    pub open: f64,
    pub high: f64,
    pub low: f64,
    pub close: f64,
    #[serde(default)]
    pub volume: f64,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct IndicatorPoint {
    /// Epoch seconds aligned with the corresponding candle.
    pub time: EpochSeconds,
    pub value: f64,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct IndicatorSeries {
    pub id: String,
    #[serde(default)]
    pub label: String,
    pub points: Vec<IndicatorPoint>,
    pub color: String,
    #[serde(default = "default_line_width")]
    pub line_width: f32,
    #[serde(default)]
    pub pane: IndicatorPane,
}

const fn default_line_width() -> f32 {
    1.0
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct ChartSeries {
    pub symbol: String,
    pub timeframe: String,
    pub candles: Vec<ChartCandle>,
    #[serde(default)]
    pub indicators: Vec<IndicatorSeries>,
    #[serde(default)]
    pub candle_style: CandleStyle,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub tick_hint: Option<f64>,
    #[serde(default)]
    pub status: RenderStatus,
    #[serde(default)]
    pub sequence: u64,
}

impl ChartSeries {
    pub fn new(
        symbol: impl Into<String>,
        timeframe: impl Into<String>,
        candles: Vec<ChartCandle>,
    ) -> Self {
        let status = if candles.is_empty() {
            RenderStatus::empty()
        } else {
            RenderStatus::partial("series loaded")
        };
        Self {
            symbol: symbol.into(),
            timeframe: timeframe.into(),
            candles,
            indicators: Vec::new(),
            candle_style: CandleStyle::Solid,
            tick_hint: None,
            status,
            sequence: 0,
        }
    }

    pub fn last_candle(&self) -> Option<&ChartCandle> {
        self.candles.last()
    }

    pub fn upsert_indicator(&mut self, series: IndicatorSeries) {
        if let Some(existing) = self
            .indicators
            .iter_mut()
            .find(|entry| entry.id == series.id)
        {
            *existing = series;
        } else {
            self.indicators.push(series);
        }
    }
}

impl Default for ChartSeries {
    fn default() -> Self {
        Self::new("", "", Vec::new())
    }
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
    /// Epoch seconds (the legacy OFC contract uses UTCTimestamp seconds).
    pub time: EpochSeconds,
    pub open: f64,
    pub high: f64,
    pub low: f64,
    pub close: f64,
    pub levels: Vec<FootprintLevel>,
    #[serde(rename = "totalVolume")]
    pub total_volume: f64,
    pub delta: f64,
    #[serde(rename = "bidVolume")]
    pub bid_volume: f64,
    #[serde(rename = "askVolume")]
    pub ask_volume: f64,
    #[serde(rename = "pocPrice")]
    pub poc_price: f64,
    #[serde(rename = "pocVolume")]
    pub poc_volume: f64,
}

impl FootprintBar {
    pub fn recompute_totals(&mut self) {
        let mut bid = 0.0;
        let mut ask = 0.0;
        let mut poc_price = self.close;
        let mut poc_volume = 0.0;
        for level in &self.levels {
            bid += level.bid_volume;
            ask += level.ask_volume;
            let total = level.bid_volume + level.ask_volume;
            if total > poc_volume {
                poc_volume = total;
                poc_price = level.price;
            }
        }
        self.bid_volume = bid;
        self.ask_volume = ask;
        self.total_volume = bid + ask;
        self.delta = ask - bid;
        self.poc_price = poc_price;
        self.poc_volume = poc_volume;
    }
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[derive(Default)]
pub struct OrderBook {
    /// `(price, quantity)`, best level first on each side.
    #[serde(default)]
    pub bids: Vec<(f64, f64)>,
    #[serde(default)]
    pub asks: Vec<(f64, f64)>,
}


#[derive(Clone, Copy, Debug, Eq, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum TradeSide {
    Buy,
    Sell,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct BigPrint {
    #[serde(rename = "barTime")]
    pub bar_time: EpochSeconds,
    pub price: f64,
    pub size: f64,
    pub side: TradeSide,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct LiquidityLevel {
    pub price: f64,
    #[serde(default)]
    pub bid: f64,
    #[serde(default)]
    pub ask: f64,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct LiquidityColumn {
    /// Epoch milliseconds (unlike footprint/bar timestamps).
    pub timestamp_ms: EpochMilliseconds,
    pub last_price: f64,
    pub levels: Vec<LiquidityLevel>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct OrderflowSnapshot {
    pub symbol: String,
    #[serde(default)]
    pub timeframe: String,
    #[serde(default)]
    pub bars: Vec<FootprintBar>,
    #[serde(default)]
    pub liquidity: Vec<LiquidityColumn>,
    #[serde(default)]
    pub order_book: OrderBook,
    #[serde(default)]
    pub prints: Vec<BigPrint>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub last_price: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub vwap: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub tick: Option<f64>,
    #[serde(default)]
    pub status: RenderStatus,
    #[serde(default)]
    pub sequence: u64,
}

impl OrderflowSnapshot {
    pub fn empty(symbol: impl Into<String>) -> Self {
        Self {
            symbol: symbol.into(),
            timeframe: String::new(),
            bars: Vec::new(),
            liquidity: Vec::new(),
            order_book: OrderBook::default(),
            prints: Vec::new(),
            last_price: None,
            vwap: None,
            tick: None,
            status: RenderStatus::empty(),
            sequence: 0,
        }
    }

    pub fn retain_prints(&mut self, max: usize) {
        if self.prints.len() > max {
            let drop_count = self.prints.len() - max;
            self.prints.drain(0..drop_count);
        }
    }

    pub fn retain_liquidity(&mut self, max: usize) {
        if self.liquidity.len() > max {
            let drop_count = self.liquidity.len() - max;
            self.liquidity.drain(0..drop_count);
        }
    }
}

impl Default for OrderflowSnapshot {
    fn default() -> Self {
        Self::empty("")
    }
}

/// Incremental orderflow update.  Omitted fields are left untouched, making the update safe for
/// lanes that only publish quote, tape, or liquidity changes.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
pub struct OrderflowDelta {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub bars: Option<Vec<FootprintBar>>,
    #[serde(default)]
    pub liquidity: Vec<LiquidityColumn>,
    #[serde(default)]
    pub prints: Vec<BigPrint>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub order_book: Option<OrderBook>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub last_price: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub vwap: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub tick: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub status: Option<RenderStatus>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct MarketHeatmapCell {
    pub symbol: String,
    pub value: f64,
    #[serde(default)]
    pub change: f64,
    /// Optional pre-normalized [0, 1] intensity.  If absent, renderer uses `value`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub intensity: Option<f32>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct MarketHeatmapSnapshot {
    pub cells: Vec<MarketHeatmapCell>,
    #[serde(default)]
    pub status: RenderStatus,
    #[serde(default)]
    pub sequence: u64,
}

impl Default for MarketHeatmapSnapshot {
    fn default() -> Self {
        Self {
            cells: Vec::new(),
            status: RenderStatus::empty(),
            sequence: 0,
        }
    }
}

/// Concrete defaults extracted from the OFC and liquidity heatmap baselines.  Keep settings in
/// this value so panels can persist/override configuration instead of scattering constants.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct HeatmapConfig {
    pub capacity: usize,
    pub column_width: f32,
    pub alpha_min: f32,
    pub alpha_max: f32,
    pub column_decay: f32,
    pub intensity_percentile: f32,
    pub centered_ticks: usize,
    pub bubble_ratio: f32,
    pub axis_width: f32,
}

impl Default for HeatmapConfig {
    fn default() -> Self {
        Self {
            capacity: 600,
            column_width: 3.0,
            alpha_min: 0.08,
            alpha_max: 0.78,
            column_decay: 0.998,
            intensity_percentile: 0.99,
            centered_ticks: 60,
            bubble_ratio: 0.65,
            axis_width: 52.0,
        }
    }
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct RenderConfig {
    pub bar_width_min: f32,
    pub bar_width_max: f32,
    pub bar_width_default: f32,
    pub axis_width: f32,
    pub axis_height: f32,
    pub footprint_text_min_bar_width: f32,
    pub max_bubbles_per_bar: usize,
    pub max_retained_bubbles: usize,
    pub bubble_threshold: f64,
    pub heatmap: HeatmapConfig,
}

impl Default for RenderConfig {
    fn default() -> Self {
        Self {
            bar_width_min: 6.0,
            bar_width_max: 48.0,
            bar_width_default: 22.0,
            axis_width: 64.0,
            axis_height: 20.0,
            footprint_text_min_bar_width: 26.0,
            max_bubbles_per_bar: 3,
            max_retained_bubbles: 120,
            bubble_threshold: 300.0,
            heatmap: HeatmapConfig::default(),
        }
    }
}

/// A GPUI-independent render-ready primitive.  Colors are theme-resolved strings so a GPUI
/// adapter can map them to its own color representation without knowing KATANAview state.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub enum RenderPrimitive {
    Background {
        x: f32,
        y: f32,
        width: f32,
        height: f32,
        color: String,
    },
    Rect {
        x: f32,
        y: f32,
        width: f32,
        height: f32,
        color: String,
        alpha: f32,
    },
    Line {
        x1: f32,
        y1: f32,
        x2: f32,
        y2: f32,
        color: String,
        alpha: f32,
        dashed: bool,
    },
    Text {
        x: f32,
        y: f32,
        text: String,
        color: String,
        size: f32,
        alpha: f32,
    },
    Candle {
        x: f32,
        center_y: f32,
        width: f32,
        high_y: f32,
        low_y: f32,
        open_y: f32,
        close_y: f32,
        color: String,
        hollow: bool,
    },
    FootprintCell {
        x: f32,
        y: f32,
        width: f32,
        height: f32,
        price: f64,
        bid_volume: f64,
        ask_volume: f64,
        color: String,
        alpha: f32,
        poc: bool,
    },
    Bubble {
        x: f32,
        y: f32,
        radius: f32,
        side: TradeSide,
        color: String,
        alpha: f32,
    },
    HeatCell {
        x: f32,
        y: f32,
        width: f32,
        height: f32,
        price: f64,
        column_timestamp_ms: EpochMilliseconds,
        side: TradeSide,
        intensity: f32,
        alpha: f32,
        color: String,
    },
    WallMarker {
        x: f32,
        y: f32,
        price: f64,
        quantity: f64,
        side: TradeSide,
        color: String,
    },
    Legend {
        x: f32,
        y: f32,
        width: f32,
        height: f32,
        low_color: String,
        high_color: String,
    },
    MarketHeatmapCell {
        x: f32,
        y: f32,
        width: f32,
        height: f32,
        symbol: String,
        value: f64,
        color: String,
        alpha: f32,
    },
    Crosshair {
        x: f32,
        y: f32,
        width: f32,
        height: f32,
        color: String,
        alpha: f32,
    },
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct RenderOverlay {
    pub status: RenderStatusKind,
    pub text: String,
    pub color: String,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
pub struct RenderDebugStats {
    pub object_count: usize,
    pub last_draw_ms: f32,
    pub dropped_frames: u64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub memory_hint: Option<usize>,
}

/// Output contract preserved from Wave 0 and extended with deterministic geometry/status.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct RenderFrame {
    pub panel_type: PanelType,
    pub viewport: Viewport,
    pub sequence: u64,
    pub stale: bool,
    #[serde(default)]
    pub status: RenderStatus,
    #[serde(default)]
    pub crosshair: Crosshair,
    #[serde(default)]
    pub primitives: Vec<RenderPrimitive>,
    #[serde(default)]
    pub overlays: Vec<RenderOverlay>,
    #[serde(default)]
    pub debug_stats: RenderDebugStats,
}

impl RenderFrame {
    pub fn new(
        panel_type: impl Into<PanelType>,
        viewport: Viewport,
        sequence: u64,
        status: RenderStatus,
    ) -> Self {
        Self {
            panel_type: panel_type.into(),
            viewport,
            sequence,
            stale: status.is_stale(),
            status,
            crosshair: Crosshair::default(),
            primitives: Vec::new(),
            overlays: Vec::new(),
            debug_stats: RenderDebugStats::default(),
        }
    }

    fn finish(mut self, crosshair: &Crosshair) -> Self {
        self.crosshair = crosshair.clone();
        self.debug_stats.object_count = self.primitives.len();
        self
    }
}

/// Marker used by later render primitives to make theme ownership explicit.  It stays tiny so
/// callers can borrow the shared theme while constructing one frame.
pub struct RenderContext<'a> {
    pub theme: &'a ThemeTokens,
}

/// Infer the minimum price tick using the source orderflow behavior.
pub fn infer_tick(price: f64) -> f64 {
    let p = price.abs();
    if !p.is_finite() || p <= 0.0 {
        return 0.005;
    }
    if p >= 10_000.0 {
        1.0
    } else if p >= 1_000.0 {
        0.1
    } else if p >= 100.0 {
        0.02
    } else if p >= 10.0 {
        0.01
    } else {
        0.005
    }
}

pub fn align_to_tick(price: f64, tick: f64) -> f64 {
    if !price.is_finite() || !tick.is_finite() || tick <= 0.0 {
        return price;
    }
    (price / tick).round() * tick
}

fn color_for_status(theme: &ThemeTokens, status: RenderStatusKind) -> String {
    match status {
        RenderStatusKind::Live => theme.states.live.clone(),
        RenderStatusKind::Replay => theme
            .state_color(katana_theme::VisualState::Replay)
            .to_owned(),
        RenderStatusKind::Fixture => theme.states.fixture.clone(),
        RenderStatusKind::Stale => theme.states.stale.clone(),
        RenderStatusKind::Error => theme.states.error.clone(),
        RenderStatusKind::Partial => theme.states.disabled.clone(),
        RenderStatusKind::Empty => theme.chart.text.clone(),
    }
}

fn add_status_overlay(frame: &mut RenderFrame, theme: &ThemeTokens) {
    let status = frame.status.kind;
    let text = frame
        .status
        .message
        .clone()
        .unwrap_or_else(|| frame.status.label().to_owned());
    frame.overlays.push(RenderOverlay {
        status,
        text,
        color: color_for_status(theme, status),
    });
}

fn fmt_price(price: f64, tick: f64) -> String {
    let decimals = if tick >= 1.0 {
        0
    } else if tick >= 0.1 {
        1
    } else if tick >= 0.01 {
        2
    } else {
        3
    };
    format!("{price:.decimals$}")
}

fn fmt_time(seconds: EpochSeconds) -> String {
    let day_seconds = seconds.rem_euclid(86_400);
    format!(
        "{:02}:{:02}",
        day_seconds / 3_600,
        (day_seconds % 3_600) / 60
    )
}

fn color_up(theme: &ThemeTokens) -> String {
    theme.chart.volume_up.clone()
}

fn color_down(theme: &ThemeTokens) -> String {
    theme.chart.volume_down.clone()
}

fn chart_bounds(candles: &[ChartCandle], last: Option<f64>, tick: f64) -> Option<(f64, f64)> {
    let mut lo = f64::INFINITY;
    let mut hi = f64::NEG_INFINITY;
    for candle in candles {
        if candle.low.is_finite() {
            lo = lo.min(candle.low);
        }
        if candle.high.is_finite() {
            hi = hi.max(candle.high);
        }
    }
    if let Some(price) = last.filter(|price| price.is_finite()) {
        lo = lo.min(price);
        hi = hi.max(price);
    }
    if !lo.is_finite() || !hi.is_finite() {
        return None;
    }
    let padding = ((hi - lo) * 0.04).max(tick * 4.0);
    Some((lo - padding, hi + padding))
}

fn add_axes(
    frame: &mut RenderFrame,
    viewport: &Viewport,
    config: &RenderConfig,
    theme: &ThemeTokens,
    bounds: (f64, f64),
    tick: f64,
    times: &[EpochSeconds],
) {
    let (lo, hi) = bounds;
    let plot_w = viewport.plot_width(config.axis_width);
    let plot_h = viewport.plot_height(config.axis_height);
    let y0 = viewport.y;
    let x0 = viewport.x;
    frame.primitives.push(RenderPrimitive::Line {
        x1: x0 + plot_w,
        y1: y0,
        x2: x0 + plot_w,
        y2: y0 + plot_h,
        color: theme.chart.grid.clone(),
        alpha: 1.0,
        dashed: false,
    });
    frame.primitives.push(RenderPrimitive::Line {
        x1: x0,
        y1: y0 + plot_h,
        x2: x0 + viewport.width,
        y2: y0 + plot_h,
        color: theme.chart.grid.clone(),
        alpha: 1.0,
        dashed: false,
    });
    let rows = (plot_h / 46.0).floor().max(3.0) as usize;
    for row in 0..=rows {
        let ratio = row as f64 / rows as f64;
        let price = hi - (hi - lo) * ratio;
        let y = y0 + plot_h * ratio as f32;
        frame.primitives.push(RenderPrimitive::Line {
            x1: x0,
            y1: y,
            x2: x0 + plot_w,
            y2: y,
            color: theme.chart.grid.clone(),
            alpha: 0.35,
            dashed: false,
        });
        frame.primitives.push(RenderPrimitive::Text {
            x: x0 + plot_w + 6.0,
            y,
            text: fmt_price(price, tick),
            color: theme.chart.text.clone(),
            size: 10.0,
            alpha: 1.0,
        });
    }
    let every = (64.0 / viewport.bar_width.max(1.0)).ceil() as usize;
    for (index, time) in times.iter().enumerate().step_by(every.max(1)) {
        let x = x0 + plot_w - (times.len().saturating_sub(index) as f32 * viewport.bar_width)
            + viewport.bar_width / 2.0;
        frame.primitives.push(RenderPrimitive::Text {
            x,
            y: y0 + plot_h + 5.0,
            text: fmt_time(*time),
            color: theme.chart.text.clone(),
            size: 10.0,
            alpha: 1.0,
        });
    }
}

fn add_crosshair(
    frame: &mut RenderFrame,
    crosshair: &Crosshair,
    viewport: &Viewport,
    config: &RenderConfig,
    theme: &ThemeTokens,
) {
    if !crosshair.visible {
        return;
    }
    let Some(x) = crosshair.x else { return };
    let Some(y) = crosshair.y else { return };
    let plot_w = viewport.plot_width(config.axis_width);
    let plot_h = viewport.plot_height(config.axis_height);
    if x < viewport.x || x > viewport.x + plot_w || y < viewport.y || y > viewport.y + plot_h {
        return;
    }
    frame.primitives.push(RenderPrimitive::Crosshair {
        x,
        y,
        width: plot_w,
        height: plot_h,
        color: theme.chart.crosshair.clone(),
        alpha: 0.55,
    });
}

/// Stateless chart primitive.  Full series loads may reset the caller's viewport in
/// [`ChartRenderer::set_series`]; this function itself never mutates state.
pub fn render_chart(
    series: &ChartSeries,
    viewport: &Viewport,
    crosshair: &Crosshair,
    theme: &ThemeTokens,
    config: &RenderConfig,
) -> RenderFrame {
    let mut frame = RenderFrame::new(
        "chart",
        viewport.clone(),
        series.sequence,
        series.status.clone(),
    );
    frame.primitives.push(RenderPrimitive::Background {
        x: viewport.x,
        y: viewport.y,
        width: viewport.width,
        height: viewport.height,
        color: theme.chart.background.clone(),
    });
    let range = viewport.visible_range(series.candles.len(), config.axis_width);
    let visible = &series.candles[range.clone()];
    let tick = series
        .tick_hint
        .filter(|value| value.is_finite() && *value > 0.0)
        .unwrap_or_else(|| infer_tick(visible.last().map(|c| c.close).unwrap_or(1.0)));
    if visible.is_empty() {
        add_status_overlay(&mut frame, theme);
        return frame.finish(crosshair);
    }
    let Some((lo, hi)) = chart_bounds(visible, visible.last().map(|c| c.close), tick) else {
        add_status_overlay(&mut frame, theme);
        return frame.finish(crosshair);
    };
    let plot_w = viewport.plot_width(config.axis_width);
    let plot_h = viewport.plot_height(config.axis_height);
    let y_at = |price: f64| viewport.y + plot_h - (((price - lo) / (hi - lo)) as f32 * plot_h);
    let x_at =
        |index: usize| viewport.x + plot_w - ((visible.len() - index) as f32 * viewport.bar_width);
    for (index, candle) in visible.iter().enumerate() {
        let x = x_at(index);
        let up = candle.close >= candle.open;
        frame.primitives.push(RenderPrimitive::Candle {
            x,
            center_y: (y_at(candle.open) + y_at(candle.close)) / 2.0,
            width: viewport.bar_width,
            high_y: y_at(candle.high),
            low_y: y_at(candle.low),
            open_y: y_at(candle.open),
            close_y: y_at(candle.close),
            color: if up {
                color_up(theme)
            } else {
                color_down(theme)
            },
            hollow: series.candle_style == CandleStyle::Hollow,
        });
    }
    for indicator in &series.indicators {
        for pair in indicator.points.windows(2) {
            if !pair[0].value.is_finite() || !pair[1].value.is_finite() {
                continue;
            }
            let Some(i0) = visible.iter().position(|c| c.time == pair[0].time) else {
                continue;
            };
            let Some(i1) = visible.iter().position(|c| c.time == pair[1].time) else {
                continue;
            };
            let y0 = if indicator.pane == IndicatorPane::Price {
                y_at(pair[0].value)
            } else {
                viewport.y + plot_h * 0.9
            };
            let y1 = if indicator.pane == IndicatorPane::Price {
                y_at(pair[1].value)
            } else {
                viewport.y + plot_h * 0.9
            };
            frame.primitives.push(RenderPrimitive::Line {
                x1: x_at(i0) + viewport.bar_width / 2.0,
                y1: y0,
                x2: x_at(i1) + viewport.bar_width / 2.0,
                y2: y1,
                color: indicator.color.clone(),
                alpha: 1.0,
                dashed: false,
            });
        }
    }
    add_axes(
        &mut frame,
        viewport,
        config,
        theme,
        (lo, hi),
        tick,
        visible
            .iter()
            .map(|c| c.time)
            .collect::<Vec<_>>()
            .as_slice(),
    );
    add_crosshair(&mut frame, crosshair, viewport, config, theme);
    add_status_overlay(&mut frame, theme);
    frame.finish(crosshair)
}

/// Stateful chart renderer.  `set_series` is the intentional full-load boundary; quote and
/// indicator updates retain bar width, scroll offset, and crosshair.
pub struct ChartRenderer {
    panel_type: PanelType,
    series: ChartSeries,
    viewport: Viewport,
    crosshair: Crosshair,
    config: RenderConfig,
}

impl ChartRenderer {
    pub fn new(panel_type: impl Into<PanelType>, config: RenderConfig) -> Self {
        Self {
            panel_type: panel_type.into(),
            series: ChartSeries::new("", "", Vec::new()),
            viewport: Viewport::default(),
            crosshair: Crosshair::default(),
            config,
        }
    }

    pub fn series(&self) -> &ChartSeries {
        &self.series
    }
    pub fn viewport(&self) -> &Viewport {
        &self.viewport
    }
    pub fn viewport_mut(&mut self) -> &mut Viewport {
        &mut self.viewport
    }
    pub fn crosshair(&self) -> &Crosshair {
        &self.crosshair
    }
    pub fn set_crosshair(&mut self, crosshair: Crosshair) {
        self.crosshair = crosshair;
    }
    pub fn clear_crosshair(&mut self) {
        self.crosshair.clear();
    }

    /// Full symbol/timeframe load.  Resetting view state here is deliberate and documented.
    pub fn set_series(&mut self, series: ChartSeries) {
        self.series = series;
        self.viewport.reset(&self.config);
        self.crosshair.clear();
    }

    pub fn replace_series(&mut self, series: ChartSeries) {
        self.set_series(series);
    }

    /// Same-symbol/timeframe refresh that retains view state.  A changed identity is treated as
    /// a full load and delegates to `set_series`.
    pub fn update_series(&mut self, series: ChartSeries) {
        if self.series.symbol != series.symbol || self.series.timeframe != series.timeframe {
            self.set_series(series);
        } else {
            self.series = series;
        }
    }

    pub fn apply_incremental(&mut self, series: ChartSeries) {
        self.update_series(series);
    }

    pub fn update_last_candle(&mut self, candle: ChartCandle) {
        if let Some(last) = self.series.candles.last_mut() {
            if last.time == candle.time {
                *last = candle;
            } else {
                self.series.candles.push(candle);
            }
        } else {
            self.series.candles.push(candle);
        }
        self.series.sequence = self.series.sequence.saturating_add(1);
        if self.series.status.kind == RenderStatusKind::Empty {
            self.series.status = RenderStatus::partial("quote update");
        }
    }

    pub fn append_candle(&mut self, candle: ChartCandle) {
        self.series.candles.push(candle);
        self.series.sequence = self.series.sequence.saturating_add(1);
    }

    pub fn update_quote(&mut self, price: f64, volume: Option<f64>) {
        let Some(last) = self.series.candles.last_mut() else {
            return;
        };
        last.close = price;
        last.high = last.high.max(price);
        last.low = last.low.min(price);
        if let Some(volume) = volume {
            last.volume = volume;
        }
        self.series.sequence = self.series.sequence.saturating_add(1);
    }

    pub fn upsert_indicator(&mut self, indicator: IndicatorSeries) {
        self.series.upsert_indicator(indicator);
        self.series.sequence = self.series.sequence.saturating_add(1);
    }

    pub fn render(&self, theme: &ThemeTokens) -> RenderFrame {
        let mut frame = render_chart(
            &self.series,
            &self.viewport,
            &self.crosshair,
            theme,
            &self.config,
        );
        frame.panel_type = self.panel_type.clone();
        frame
    }
}

impl Default for ChartRenderer {
    fn default() -> Self {
        Self::new("chart", RenderConfig::default())
    }
}

fn visible_bar_coordinates(
    bars: &[FootprintBar],
    viewport: &Viewport,
    config: &RenderConfig,
) -> Option<(Range<usize>, f64, f64, f64)> {
    let range = viewport.visible_range(bars.len(), config.axis_width);
    let visible = &bars[range.clone()];
    if visible.is_empty() {
        return None;
    }
    let tick = infer_tick(visible.last().map(|bar| bar.close).unwrap_or(1.0));
    let candles: Vec<ChartCandle> = visible
        .iter()
        .map(|bar| ChartCandle {
            time: bar.time,
            open: bar.open,
            high: bar.high,
            low: bar.low,

            close: bar.close,
            volume: bar.total_volume,
        })
        .collect();
    let (lo, hi) = chart_bounds(&candles, None, tick)?;
    Some((range, lo, hi, tick))
}

/// Stateless Footprint/POC/VWAP/OFC primitive.
pub fn render_orderflow(
    snapshot: &OrderflowSnapshot,
    viewport: &Viewport,
    crosshair: &Crosshair,
    theme: &ThemeTokens,
    config: &RenderConfig,
) -> RenderFrame {
    let mut frame = RenderFrame::new(
        "orderflowchart",
        viewport.clone(),
        snapshot.sequence,
        snapshot.status.clone(),
    );
    frame.primitives.push(RenderPrimitive::Background {
        x: viewport.x,
        y: viewport.y,
        width: viewport.width,
        height: viewport.height,
        color: theme.chart.background.clone(),
    });
    let Some((range, lo, hi, inferred_tick)) =
        visible_bar_coordinates(&snapshot.bars, viewport, config)
    else {
        add_status_overlay(&mut frame, theme);
        return frame.finish(crosshair);
    };
    let tick = snapshot
        .tick
        .filter(|v| v.is_finite() && *v > 0.0)
        .unwrap_or(inferred_tick);
    let visible = &snapshot.bars[range];
    let plot_w = viewport.plot_width(config.axis_width);
    let plot_h = viewport.plot_height(config.axis_height);
    let y_at = |price: f64| viewport.y + plot_h - (((price - lo) / (hi - lo)) as f32 * plot_h);
    let x_at =
        |index: usize| viewport.x + plot_w - ((visible.len() - index) as f32 * viewport.bar_width);
    let cell_h = ((tick / (hi - lo)) as f32 * plot_h).abs().max(1.0);
    let show_text = viewport.bar_width >= config.footprint_text_min_bar_width && cell_h >= 9.0;
    // Orderbook samples form the translucent heat background behind footprint cells.  Liquidity
    // timestamps stay in milliseconds and are never coerced into bar seconds.
    if !snapshot.liquidity.is_empty() {
        let max_liquidity = snapshot
            .liquidity
            .iter()
            .flat_map(|column| column.levels.iter())
            .map(|level| level.bid.max(level.ask))
            .fold(0.0_f64, f64::max)
            .max(1.0);
        let visible_columns = snapshot
            .liquidity
            .len()
            .min((plot_w / config.heatmap.column_width.max(1.0)).floor() as usize);
        let start_column = snapshot.liquidity.len().saturating_sub(visible_columns);
        for (column_index, column) in snapshot.liquidity[start_column..].iter().enumerate() {
            let logical_index = start_column + column_index;
            let x = viewport.x + plot_w
                - ((snapshot.liquidity.len() - logical_index) as f32 * config.heatmap.column_width);
            let decay = config
                .heatmap
                .column_decay
                .powi((snapshot.liquidity.len() - 1 - logical_index) as i32);
            for level in &column.levels {
                if level.price < lo || level.price > hi {
                    continue;
                }
                let y = y_at(level.price) - cell_h / 2.0;
                for (side, value, color) in [
                    (TradeSide::Buy, level.bid, color_up(theme)),
                    (TradeSide::Sell, level.ask, color_down(theme)),
                ] {
                    if value <= 0.0 {
                        continue;
                    }
                    let intensity = (value / max_liquidity).sqrt().min(1.0) as f32;
                    let alpha = (config.heatmap.alpha_min
                        + intensity * (config.heatmap.alpha_max - config.heatmap.alpha_min))
                        * decay;
                    if alpha > 0.004 {
                        frame.primitives.push(RenderPrimitive::HeatCell {
                            x,
                            y,
                            width: config.heatmap.column_width,
                            height: cell_h.max(1.0),
                            price: level.price,
                            column_timestamp_ms: column.timestamp_ms,
                            side,
                            intensity,
                            alpha,
                            color,
                        });
                    }
                }
            }
        }
    }
    for (index, bar) in visible.iter().enumerate() {
        let x = x_at(index);
        let candle_color = if bar.close >= bar.open {
            color_up(theme)
        } else {
            color_down(theme)
        };
        frame.primitives.push(RenderPrimitive::Candle {
            x,
            center_y: (y_at(bar.open) + y_at(bar.close)) / 2.0,
            width: viewport.bar_width,
            high_y: y_at(bar.high),
            low_y: y_at(bar.low),
            open_y: y_at(bar.open),
            close_y: y_at(bar.close),
            color: candle_color,
            hollow: true,
        });
        for level in &bar.levels {
            let total = level.bid_volume + level.ask_volume;
            if total <= 0.0 {
                continue;
            }
            let delta = level.ask_volume - level.bid_volume;
            frame.primitives.push(RenderPrimitive::FootprintCell {
                x: x + 1.0,
                y: y_at(level.price) - cell_h / 2.0,
                width: (viewport.bar_width - 2.0).max(1.0),
                height: (cell_h - 1.0).max(1.0),
                price: level.price,
                bid_volume: level.bid_volume,
                ask_volume: level.ask_volume,
                color: if delta >= 0.0 {
                    color_up(theme)
                } else {
                    color_down(theme)
                },
                alpha: ((0.12 + total / bar.poc_volume.max(1.0) * 0.45).min(0.55)) as f32,
                poc: (level.price - bar.poc_price).abs() <= tick / 2.0,
            });
            if show_text {
                frame.primitives.push(RenderPrimitive::Text {
                    x: x + viewport.bar_width / 2.0,
                    y: y_at(level.price),
                    text: format!("{}|{}", level.bid_volume.round(), level.ask_volume.round()),
                    color: theme.chart.text.clone(),
                    size: (cell_h - 1.0).min(10.0),
                    alpha: 0.95,
                });
            }
        }
        let mut bubbles: Vec<&BigPrint> = snapshot
            .prints
            .iter()
            .filter(|print| print.bar_time == bar.time && print.size >= config.bubble_threshold)
            .collect();
        bubbles.sort_by(|a, b| b.size.partial_cmp(&a.size).unwrap_or(Ordering::Equal));
        for print in bubbles.into_iter().take(config.max_bubbles_per_bar) {
            let size =
                (3.0 + (print.size - config.bubble_threshold).max(0.0).sqrt() * 0.5).min(16.0);
            frame.primitives.push(RenderPrimitive::Bubble {
                x: x + viewport.bar_width / 2.0,
                y: y_at(print.price),
                radius: size as f32,
                side: print.side,
                color: if print.side == TradeSide::Buy {
                    color_up(theme)
                } else {
                    color_down(theme)
                },
                alpha: 0.8,
            });
        }
    }
    if let Some(vwap) = snapshot.vwap.filter(|v| *v > lo && *v < hi) {
        frame.primitives.push(RenderPrimitive::Line {
            x1: viewport.x,
            y1: y_at(vwap),
            x2: viewport.x + plot_w,
            y2: y_at(vwap),
            color: theme.chart.text.clone(),
            alpha: 0.7,
            dashed: true,
        });
    }
    if let Some(last) = snapshot.last_price.filter(|v| *v > lo && *v < hi) {
        frame.primitives.push(RenderPrimitive::Line {
            x1: viewport.x,
            y1: y_at(last),
            x2: viewport.x + plot_w,
            y2: y_at(last),
            color: theme.chart.crosshair.clone(),
            alpha: 0.85,
            dashed: true,
        });
    }
    add_axes(
        &mut frame,
        viewport,
        config,
        theme,
        (lo, hi),
        tick,
        &visible.iter().map(|bar| bar.time).collect::<Vec<_>>(),
    );
    add_crosshair(&mut frame, crosshair, viewport, config, theme);
    add_status_overlay(&mut frame, theme);
    frame.finish(crosshair)
}

pub struct OrderflowRenderer {
    panel_type: PanelType,
    snapshot: OrderflowSnapshot,
    viewport: Viewport,
    crosshair: Crosshair,
    config: RenderConfig,
}

impl OrderflowRenderer {
    pub fn new(panel_type: impl Into<PanelType>, config: RenderConfig) -> Self {
        Self {
            panel_type: panel_type.into(),
            snapshot: OrderflowSnapshot::empty(""),
            viewport: Viewport::default(),
            crosshair: Crosshair::default(),
            config,
        }
    }

    pub fn snapshot(&self) -> &OrderflowSnapshot {
        &self.snapshot
    }
    pub fn viewport(&self) -> &Viewport {
        &self.viewport
    }
    pub fn viewport_mut(&mut self) -> &mut Viewport {
        &mut self.viewport
    }
    pub fn crosshair(&self) -> &Crosshair {
        &self.crosshair
    }
    pub fn set_crosshair(&mut self, crosshair: Crosshair) {
        self.crosshair = crosshair;
    }

    pub fn set_snapshot(&mut self, mut snapshot: OrderflowSnapshot) {
        snapshot.retain_liquidity(self.config.heatmap.capacity);
        snapshot.retain_prints(self.config.max_retained_bubbles);
        self.snapshot = snapshot;
        self.viewport.reset(&self.config);
        self.crosshair.clear();
    }

    pub fn replace_snapshot(&mut self, snapshot: OrderflowSnapshot) {
        self.set_snapshot(snapshot);
    }

    /// A feed snapshot is usually an incremental refresh of the same symbol/timeframe.  It does
    /// not reset viewport/crosshair; changing identity is the only implicit full-load boundary.
    pub fn update_snapshot(&mut self, mut snapshot: OrderflowSnapshot) {
        snapshot.retain_liquidity(self.config.heatmap.capacity);
        snapshot.retain_prints(self.config.max_retained_bubbles);
        if self.snapshot.symbol != snapshot.symbol || self.snapshot.timeframe != snapshot.timeframe
        {
            self.set_snapshot(snapshot);
        } else {
            self.snapshot = snapshot;
        }
    }

    pub fn apply_incremental(&mut self, snapshot: OrderflowSnapshot) {
        self.update_snapshot(snapshot);
    }

    pub fn apply_delta(&mut self, delta: OrderflowDelta) {
        if let Some(bars) = delta.bars {
            self.snapshot.bars = bars;
        }
        if !delta.liquidity.is_empty() {
            self.snapshot.liquidity.extend(delta.liquidity);
            if self.snapshot.liquidity.len() > self.config.heatmap.capacity {
                let excess = self.snapshot.liquidity.len() - self.config.heatmap.capacity;
                self.snapshot.liquidity.drain(0..excess);
            }
        }
        if !delta.prints.is_empty() {
            self.snapshot.prints.extend(delta.prints);
            self.snapshot
                .retain_prints(self.config.max_retained_bubbles);
        }
        if let Some(order_book) = delta.order_book {
            self.snapshot.order_book = order_book;
        }
        if let Some(last_price) = delta.last_price {
            self.snapshot.last_price = Some(last_price);
        }
        if let Some(vwap) = delta.vwap {
            self.snapshot.vwap = Some(vwap);
        }
        if let Some(tick) = delta.tick {
            self.snapshot.tick = Some(tick);
        }
        if let Some(status) = delta.status {
            self.snapshot.status = status;
        }
        self.snapshot.sequence = self.snapshot.sequence.saturating_add(1);
    }

    pub fn push_liquidity_column(&mut self, column: LiquidityColumn) {
        self.snapshot.liquidity.push(column);
        let cap = self.config.heatmap.capacity;
        if self.snapshot.liquidity.len() > cap {
            let excess = self.snapshot.liquidity.len() - cap;
            self.snapshot.liquidity.drain(0..excess);
        }
        self.snapshot.sequence = self.snapshot.sequence.saturating_add(1);
    }

    pub fn append_prints(&mut self, prints: impl IntoIterator<Item = BigPrint>) {
        self.snapshot.prints.extend(prints);
        self.snapshot
            .retain_prints(self.config.max_retained_bubbles);
        self.snapshot.sequence = self.snapshot.sequence.saturating_add(1);
    }

    pub fn update_last_price(&mut self, price: f64) {
        self.snapshot.last_price = Some(price);
        self.snapshot.sequence = self.snapshot.sequence.saturating_add(1);
    }

    pub fn render(&self, theme: &ThemeTokens) -> RenderFrame {
        let mut frame = render_orderflow(
            &self.snapshot,
            &self.viewport,
            &self.crosshair,
            theme,
            &self.config,
        );
        frame.panel_type = self.panel_type.clone();
        frame
    }
}

impl Default for OrderflowRenderer {
    fn default() -> Self {
        Self::new("orderflowchart", RenderConfig::default())
    }
}

/// Inputs shared by the stateless liquidity heatmap renderer.
pub struct LiquidityHeatmapInput<'a> {
    pub columns: &'a [LiquidityColumn],
    pub last_price: f64,
    pub tick: f64,
    pub status: &'a RenderStatus,
    pub sequence: u64,
}

/// Stateless liquidity heatmap primitive.  Newest columns are rightmost, and the price axis is
/// centered on the latest price across exactly `centered_ticks` rows.
#[expect(
    clippy::too_many_arguments,
    reason = "This public primitive keeps the renderer's stateless inputs explicit."
)]
pub fn render_liquidity_heatmap(
    input: &LiquidityHeatmapInput<'_>,
    viewport: &Viewport,
    crosshair: &Crosshair,
    theme: &ThemeTokens,
    config: &HeatmapConfig,
) -> RenderFrame {
    let columns = input.columns;
    let last_price = input.last_price;
    let tick = input.tick;
    let status = input.status;
    let sequence = input.sequence;
    let mut frame = RenderFrame::new("liquidity", viewport.clone(), sequence, status.clone());
    frame.primitives.push(RenderPrimitive::Background {
        x: viewport.x,
        y: viewport.y,
        width: viewport.width,
        height: viewport.height,
        color: theme.chart.background.clone(),
    });
    if columns.is_empty() || !last_price.is_finite() || !tick.is_finite() || tick <= 0.0 {
        add_status_overlay(&mut frame, theme);
        return frame.finish(crosshair);
    }
    let rows = config.centered_ticks.max(1);
    let price_hi = align_to_tick(last_price + (rows as f64 / 2.0) * tick, tick);
    let price_lo = price_hi - rows as f64 * tick;
    let chart_w = (viewport.width - config.axis_width).max(0.0);
    let row_h = viewport.height / rows as f32;
    let start = columns
        .len()
        .saturating_sub((chart_w / config.column_width.max(1.0)).floor() as usize);
    let visible = &columns[start..];
    let mut maxima: Vec<f64> = columns
        .iter()
        .map(|column| {
            column
                .levels
                .iter()
                .map(|level| level.bid.max(level.ask))
                .fold(0.0, f64::max)
        })
        .collect();
    maxima.sort_by(|a, b| a.partial_cmp(b).unwrap_or(Ordering::Equal));
    let scale = if maxima.is_empty() {
        0.0
    } else {
        let index = ((maxima.len() as f32 * config.intensity_percentile.clamp(0.0, 1.0)).ceil()
            as usize)
            .saturating_sub(1)
            .min(maxima.len() - 1);
        let percentile = maxima[index];
        if percentile > 0.0 {
            percentile
        } else {
            *maxima.last().unwrap_or(&0.0)
        }
    };
    for (visible_index, column) in visible.iter().enumerate() {
        let logical_index = start + visible_index;
        let x =
            viewport.x + chart_w - ((visible.len() - visible_index) as f32 * config.column_width);
        let decay = config
            .column_decay
            .powi((columns.len() - 1 - logical_index) as i32);
        for level in &column.levels {
            if level.price < price_lo || level.price > price_hi {
                continue;
            }
            let row = ((price_hi - level.price) / tick).floor().max(0.0) as usize;
            if row >= rows {
                continue;
            }
            for (side, value, color) in [
                (TradeSide::Buy, level.bid, color_up(theme)),
                (TradeSide::Sell, level.ask, color_down(theme)),
            ] {
                if value <= 0.0 || scale <= 0.0 {
                    continue;
                }
                let intensity = (value / scale).min(1.0).sqrt() as f32;
                let alpha =
                    (config.alpha_min + intensity * (config.alpha_max - config.alpha_min)) * decay;
                if alpha <= 0.004 {
                    continue;
                }
                frame.primitives.push(RenderPrimitive::HeatCell {
                    x,
                    y: viewport.y + row as f32 * row_h,
                    width: config.column_width,
                    height: (row_h - 0.5).max(1.0),
                    price: level.price,
                    column_timestamp_ms: column.timestamp_ms,
                    side,
                    intensity,
                    alpha,
                    color: color.clone(),
                });
                if intensity >= config.bubble_ratio {
                    frame.primitives.push(RenderPrimitive::Bubble {
                        x: x + config.column_width / 2.0,
                        y: viewport.y + row as f32 * row_h + row_h / 2.0,
                        radius: (row_h * 0.45).min(config.column_width * 0.9),
                        side,
                        color,
                        alpha: 0.8 * decay,
                    });
                }
            }
        }
    }
    let last_row = ((price_hi - last_price) / tick).floor().max(0.0) as f32;
    frame.primitives.push(RenderPrimitive::Line {
        x1: viewport.x,
        y1: viewport.y + last_row * row_h + row_h / 2.0,
        x2: viewport.x + chart_w,
        y2: viewport.y + last_row * row_h + row_h / 2.0,
        color: theme.chart.crosshair.clone(),
        alpha: 0.85,
        dashed: true,
    });
    frame.primitives.push(RenderPrimitive::Line {
        x1: viewport.x + chart_w,
        y1: viewport.y,
        x2: viewport.x + chart_w,
        y2: viewport.y + viewport.height,
        color: theme.chart.grid.clone(),
        alpha: 1.0,
        dashed: false,
    });
    for row in (0..=rows).step_by((rows / 8).max(1)) {
        let price = price_hi - row as f64 * tick;
        frame.primitives.push(RenderPrimitive::Text {
            x: viewport.x + chart_w + 6.0,
            y: viewport.y + row as f32 * row_h,
            text: fmt_price(price, tick),
            color: theme.chart.text.clone(),
            size: 10.0,
            alpha: 1.0,
        });
    }
    let x_every = (visible.len() / 4).max(1);
    for (index, column) in visible.iter().enumerate().step_by(x_every) {
        let x = viewport.x + chart_w - ((visible.len() - index) as f32 * config.column_width);
        frame.primitives.push(RenderPrimitive::Text {
            x,
            y: viewport.y + viewport.height - 2.0,
            text: fmt_time(column.timestamp_ms.div_euclid(1_000)),
            color: theme.chart.text.clone(),
            size: 9.0,
            alpha: 1.0,
        });
    }
    if let Some(newest) = columns.last() {
        let wall_x = viewport.x + (chart_w - config.column_width * 2.0).max(0.0);
        for (side, color) in [
            (TradeSide::Buy, color_up(theme)),
            (TradeSide::Sell, color_down(theme)),
        ] {
            let wall = newest
                .levels
                .iter()
                .filter_map(|level| {
                    let quantity = if side == TradeSide::Buy {
                        level.bid
                    } else {
                        level.ask
                    };
                    (quantity > 0.0 && level.price >= price_lo && level.price <= price_hi)
                        .then_some((level.price, quantity))
                })
                .max_by(|left, right| left.1.partial_cmp(&right.1).unwrap_or(Ordering::Equal));
            if let Some((price, quantity)) = wall {
                frame.primitives.push(RenderPrimitive::WallMarker {
                    x: wall_x,
                    y: viewport.y + ((price_hi - price) / tick) as f32 * row_h + row_h / 2.0,
                    price,
                    quantity,
                    side,
                    color,
                });
            }
        }
    }
    frame.primitives.push(RenderPrimitive::Legend {
        x: viewport.x + 6.0,
        y: viewport.y + (viewport.height - 20.0).max(0.0),
        width: 90.0,
        height: 8.0,
        low_color: theme.chart.background.clone(),
        high_color: color_up(theme),
    });
    if crosshair.visible
        && let (Some(x), Some(y)) = (crosshair.x, crosshair.y)
            && x >= viewport.x
                && x <= viewport.x + chart_w
                && y >= viewport.y
                && y <= viewport.y + viewport.height
            {
                frame.primitives.push(RenderPrimitive::Crosshair {
                    x,
                    y,
                    width: chart_w,
                    height: viewport.height,
                    color: theme.chart.crosshair.clone(),
                    alpha: 0.5,
                });
            }
    add_status_overlay(&mut frame, theme);
    frame.finish(crosshair)
}

pub struct LiquidityHeatmapRenderer {
    columns: Vec<LiquidityColumn>,
    last_price: f64,
    tick: f64,
    status: RenderStatus,
    sequence: u64,
    viewport: Viewport,
    crosshair: Crosshair,
    config: HeatmapConfig,
}

impl LiquidityHeatmapRenderer {
    pub fn new(config: HeatmapConfig) -> Self {
        Self {
            columns: Vec::with_capacity(config.capacity),
            last_price: 0.0,
            tick: 0.005,
            status: RenderStatus::empty(),
            sequence: 0,
            viewport: Viewport::default(),
            crosshair: Crosshair::default(),
            config,
        }
    }

    pub fn columns(&self) -> &[LiquidityColumn] {
        &self.columns
    }
    pub fn viewport(&self) -> &Viewport {
        &self.viewport
    }
    pub fn viewport_mut(&mut self) -> &mut Viewport {
        &mut self.viewport
    }
    pub fn crosshair(&self) -> &Crosshair {
        &self.crosshair
    }
    pub fn set_crosshair(&mut self, crosshair: Crosshair) {
        self.crosshair = crosshair;
    }

    pub fn set_columns(
        &mut self,
        mut columns: Vec<LiquidityColumn>,
        last_price: f64,
        tick: f64,
        status: RenderStatus,
    ) {
        if columns.len() > self.config.capacity {
            let excess = columns.len() - self.config.capacity;
            columns.drain(0..excess);
        }
        self.columns = columns;
        self.last_price = last_price;
        self.tick = tick;
        self.status = status;
        self.sequence = self.sequence.saturating_add(1);
        self.crosshair.clear();
    }

    /// Incremental heatmap update.  It never resets viewport, crosshair, or config.
    pub fn push_column(
        &mut self,
        column: LiquidityColumn,
        last_price: f64,
        tick: f64,
        status: RenderStatus,
    ) {
        self.columns.push(column);
        if self.columns.len() > self.config.capacity {
            let excess = self.columns.len() - self.config.capacity;
            self.columns.drain(0..excess);
        }
        self.last_price = last_price;
        self.tick = tick;
        self.status = status;
        self.sequence = self.sequence.saturating_add(1);
    }
    pub fn render(&self, theme: &ThemeTokens) -> RenderFrame {
        render_liquidity_heatmap(
            &LiquidityHeatmapInput {
                columns: &self.columns,
                last_price: self.last_price,
                tick: self.tick,
                status: &self.status,
                sequence: self.sequence,
            },
            &self.viewport,
            &self.crosshair,
            theme,
            &self.config,
        )
    }
}

impl Default for LiquidityHeatmapRenderer {
    fn default() -> Self {
        Self::new(HeatmapConfig::default())
    }
}

/// Stateless market heatmap primitive used by aggregate symbol maps.  Direction is represented
/// by the change sign; intensity remains a separate alpha channel.
pub fn render_market_heatmap(
    snapshot: &MarketHeatmapSnapshot,
    viewport: &Viewport,
    theme: &ThemeTokens,
) -> RenderFrame {
    let mut frame = RenderFrame::new(
        "heatmap",
        viewport.clone(),
        snapshot.sequence,
        snapshot.status.clone(),
    );
    frame.primitives.push(RenderPrimitive::Background {
        x: viewport.x,
        y: viewport.y,
        width: viewport.width,
        height: viewport.height,
        color: theme.chart.background.clone(),
    });
    if snapshot.cells.is_empty() {
        add_status_overlay(&mut frame, theme);
        return frame.finish(&Crosshair::default());
    }
    let columns = (snapshot.cells.len() as f32).sqrt().ceil().max(1.0) as usize;
    let rows = snapshot.cells.len().div_ceil(columns);
    let cell_w = viewport.width / columns as f32;
    let cell_h = viewport.height / rows as f32;
    let max_abs = snapshot
        .cells
        .iter()
        .map(|cell| cell.value.abs())
        .fold(0.0, f64::max)
        .max(1.0);
    for (index, cell) in snapshot.cells.iter().enumerate() {
        let col = index % columns;
        let row = index / columns;
        let intensity = cell
            .intensity
            .unwrap_or((cell.value.abs() / max_abs) as f32)
            .clamp(0.0, 1.0);
        frame.primitives.push(RenderPrimitive::MarketHeatmapCell {
            x: viewport.x + col as f32 * cell_w,
            y: viewport.y + row as f32 * cell_h,
            width: cell_w,
            height: cell_h,
            symbol: cell.symbol.clone(),
            value: cell.value,
            color: if cell.change >= 0.0 {
                color_up(theme)
            } else {
                color_down(theme)
            },
            alpha: 0.12 + intensity * 0.66,
        });
    }
    add_status_overlay(&mut frame, theme);
    frame.finish(&Crosshair::default())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn candle(time: EpochSeconds, close: f64) -> ChartCandle {
        ChartCandle {
            time,
            open: close - 1.0,
            high: close + 1.0,
            low: close - 2.0,
            close,
            volume: 10.0,
        }
    }

    fn footprint(time: EpochSeconds) -> FootprintBar {
        let mut bar = FootprintBar {
            time,
            open: 100.0,
            high: 102.0,
            low: 99.0,
            close: 101.0,
            levels: vec![
                FootprintLevel {
                    price: 100.0,
                    bid_volume: 100.0,
                    ask_volume: 200.0,
                },
                FootprintLevel {
                    price: 101.0,
                    bid_volume: 150.0,
                    ask_volume: 100.0,
                },
            ],
            total_volume: 0.0,
            delta: 0.0,
            bid_volume: 0.0,
            ask_volume: 0.0,
            poc_price: 0.0,
            poc_volume: 0.0,
        };
        bar.recompute_totals();
        bar
    }

    #[test]
    fn tick_inference_and_alignment_preserve_source_semantics() {
        assert_eq!(infer_tick(10_000.0), 1.0);
        assert_eq!(infer_tick(1_000.0), 0.1);
        assert_eq!(infer_tick(100.0), 0.02);
        assert_eq!(align_to_tick(10.017, 0.01), 10.02);
    }

    #[test]
    fn incremental_chart_update_retains_view_state_but_full_load_resets() {
        let mut renderer = ChartRenderer::new("chart", RenderConfig::default());
        renderer.set_series(ChartSeries::new(
            "AAPL",
            "1m",
            vec![candle(1, 100.0), candle(2, 101.0)],
        ));
        renderer.viewport_mut().bar_width = 42.0;
        renderer.viewport_mut().offset = 1;
        renderer.set_crosshair(Crosshair::at(20.0, 30.0));
        renderer.update_last_candle(candle(2, 102.0));
        assert_eq!(renderer.viewport().bar_width, 42.0);
        assert_eq!(renderer.viewport().offset, 1);
        assert!(renderer.crosshair().visible);
        renderer.set_series(ChartSeries::new("MSFT", "1m", vec![candle(1, 200.0)]));
        assert_eq!(renderer.viewport().bar_width, 22.0);
        assert_eq!(renderer.viewport().offset, 0);
        assert!(!renderer.crosshair().visible);
    }

    #[test]
    fn heatmap_capacity_and_incremental_view_state_are_bounded() {
        let config = HeatmapConfig {
            capacity: 2,
            ..HeatmapConfig::default()
        };
        let mut renderer = LiquidityHeatmapRenderer::new(config);
        renderer.viewport_mut().bar_width = 41.0;
        renderer.set_crosshair(Crosshair::at(4.0, 5.0));
        for timestamp_ms in 0..4 {
            renderer.push_column(
                LiquidityColumn {
                    timestamp_ms,
                    last_price: 100.0,
                    levels: vec![LiquidityLevel {
                        price: 100.0,
                        bid: 500.0,
                        ask: 100.0,
                    }],
                },
                100.0,
                0.01,
                RenderStatus::fixture(),
            );
        }
        assert_eq!(renderer.columns().len(), 2);
        assert_eq!(renderer.viewport().bar_width, 41.0);
        assert!(renderer.crosshair().visible);
        let theme = katana_theme::ThemeKind::Dark.tokens();
        let frame = renderer.render(&theme);
        assert!(
            frame
                .primitives
                .iter()
                .any(|primitive| matches!(primitive, RenderPrimitive::Legend { .. }))
        );
        assert!(
            frame
                .primitives
                .iter()
                .any(|primitive| matches!(primitive, RenderPrimitive::WallMarker { .. }))
        );
    }

    #[test]
    fn orderflow_frame_contains_footprint_poc_vwap_bubble_and_liquidity_layers() {
        let mut snapshot = OrderflowSnapshot::empty("AAPL");
        snapshot.timeframe = "1m".to_owned();
        snapshot.bars = vec![footprint(1)];
        snapshot.liquidity = vec![LiquidityColumn {
            timestamp_ms: 1_000,
            last_price: 101.0,
            levels: vec![LiquidityLevel {
                price: 100.0,
                bid: 500.0,
                ask: 0.0,
            }],
        }];
        snapshot.prints = vec![BigPrint {
            bar_time: 1,
            price: 100.0,
            size: 500.0,
            side: TradeSide::Buy,
        }];
        snapshot.last_price = Some(101.0);
        snapshot.vwap = Some(100.5);
        snapshot.tick = Some(0.01);
        snapshot.status = RenderStatus::fixture();
        let theme = katana_theme::ThemeKind::Dark.tokens();
        let frame = render_orderflow(
            &snapshot,
            &Viewport::new(640.0, 360.0),
            &Crosshair::default(),
            &theme,
            &RenderConfig::default(),
        );
        assert!(frame.primitives.iter().any(|primitive| matches!(
            primitive,
            RenderPrimitive::FootprintCell { poc: true, .. }
        )));
        assert!(
            frame
                .primitives
                .iter()
                .any(|primitive| matches!(primitive, RenderPrimitive::Bubble { .. }))
        );
        assert!(frame.primitives.iter().any(|primitive| matches!(
            primitive,
            RenderPrimitive::HeatCell {
                column_timestamp_ms: 1_000,
                ..
            }
        )));
        assert!(
            frame
                .primitives
                .iter()
                .any(|primitive| matches!(primitive, RenderPrimitive::Line { dashed: true, .. }))
        );
    }

    #[test]
    fn replay_status_has_distinct_constructor_and_label() {
        let theme = katana_theme::ThemeKind::Dark.tokens();
        let replay = RenderStatus::replay();
        assert_eq!(replay.label(), "REPLAY");
        assert_ne!(RenderStatusKind::Replay, RenderStatusKind::Fixture);
        assert_ne!(RenderStatusKind::Replay, RenderStatusKind::Partial);
        assert_ne!(RenderStatusKind::Replay, RenderStatusKind::Live);

        let mut series = ChartSeries::new("AAPL", "1m", vec![candle(1, 100.0)]);
        series.status = replay;
        let frame = render_chart(
            &series,
            &Viewport::new(640.0, 360.0),
            &Crosshair::default(),
            &theme,
            &RenderConfig::default(),
        );
        assert_eq!(frame.status.kind, RenderStatusKind::Replay);
        assert_eq!(frame.overlays[0].status, RenderStatusKind::Replay);
        assert_eq!(frame.overlays[0].text, "REPLAY");
        assert_eq!(
            frame.overlays[0].color,
            theme.state_color(katana_theme::VisualState::Replay)
        );
        assert_eq!(frame.overlays[0].color, theme.states.replay);
        assert_ne!(frame.overlays[0].color, theme.states.fixture);
    }

    #[test]
    fn status_overlay_distinguishes_empty_and_stale() {
        let theme = katana_theme::ThemeKind::Dark.tokens();
        let empty = render_chart(
            &ChartSeries::new("AAPL", "1m", Vec::new()),
            &Viewport::new(640.0, 360.0),
            &Crosshair::default(),
            &theme,
            &RenderConfig::default(),
        );
        assert_eq!(empty.status.kind, RenderStatusKind::Empty);
        assert_eq!(empty.overlays[0].status, RenderStatusKind::Empty);
        let mut series = ChartSeries::new("AAPL", "1m", vec![candle(1, 100.0)]);
        series.status = RenderStatus::stale("feed timeout");
        let stale = render_chart(
            &series,
            &Viewport::new(640.0, 360.0),
            &Crosshair::default(),
            &theme,
            &RenderConfig::default(),
        );
        assert!(stale.stale);
        assert_eq!(stale.overlays[0].status, RenderStatusKind::Stale);
    }
}
