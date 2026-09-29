//! GPUI-facing orderflow panel composition.
//!
//! The panels in this module deliberately keep instance state local.  They consume the public
//! data contracts, translate them to the render contracts, and expose render-ready frames for the
//! shell.  No panel mutates a workspace, link group, or risk gate; callers can submit those
//! intents through the domain crate after handling a view event.

use gpui::{Context, IntoElement, ParentElement, Render, Styled, Window, div, px};
use gpui_component::{StyledExt as _, scroll::ScrollableElement};
use katana_data::{
    DataMode, DataStatus, FootprintBar as DataFootprintBar, FootprintLevel as DataFootprintLevel,
    OrderflowRecord, OrderflowSummary, QuoteState, TradeSide as DataTradeSide, TradeTick,
};
use katana_domain::PanelConfig;
use katana_render::{
    BigPrint, Crosshair, FootprintBar, FootprintLevel, HeatmapConfig, LiquidityColumn,
    LiquidityHeatmapInput, LiquidityLevel, MarketHeatmapCell, MarketHeatmapSnapshot, OrderBook,
    OrderflowDelta, OrderflowSnapshot, RenderConfig, RenderFrame, RenderPrimitive, RenderStatus,
    RenderStatusKind, TradeSide, Viewport, render_liquidity_heatmap, render_market_heatmap,
    render_orderflow,
};
use katana_theme::ThemeTokens;

use crate::PanelMountContext;

#[derive(Clone, Debug, PartialEq)]
pub enum OrderflowPanelConfig {
    Footprint(FootprintConfig),
    Liquidity(LiquidityHeatmapConfig),
    MarketHeatmap(MarketHeatmapConfig),
    OrderflowChart(OrderflowChartConfig),
    FlowSummary,
}

#[derive(Clone, Debug, PartialEq)]
pub struct OrderflowPanelMount {
    pub context: PanelMountContext,
    pub config: OrderflowPanelConfig,
}

pub fn orderflow_panel_mount(context: PanelMountContext) -> Option<OrderflowPanelMount> {
    let config = match context.panel.r#type.as_str() {
        "footprint" => OrderflowPanelConfig::Footprint(FootprintConfig::from_panel_config(
            &context.panel.config,
        )),
        "liquidity" => OrderflowPanelConfig::Liquidity(LiquidityHeatmapConfig::from_panel_config(
            &context.panel.config,
        )),
        "heatmap" => OrderflowPanelConfig::MarketHeatmap(MarketHeatmapConfig::from_panel_config(
            &context.panel.config,
        )),
        "orderflowchart" => OrderflowPanelConfig::OrderflowChart(
            OrderflowChartConfig::from_panel_config(&context.panel.config),
        ),
        "flowsummary" => OrderflowPanelConfig::FlowSummary,
        _ => return None,
    };
    Some(OrderflowPanelMount { context, config })
}

pub trait GpuiPanel {
    fn panel_type(&self) -> &'static str;
    fn render_frame(&self, theme: &ThemeTokens) -> RenderFrame;

    /// Project render-ready orderflow geometry into dense native cells.  This
    /// intentionally paints cells/bars instead of reducing the panel to a
    /// primitive-count diagnostic.
    fn view(&self, theme: &ThemeTokens) -> impl IntoElement {
        let frame = self.render_frame(theme);
        let status_label = frame.status.label().to_owned();
        let cells = frame
            .primitives
            .into_iter()
            .filter_map(|primitive| {
                if let RenderPrimitive::FootprintCell {
                    poc,
                    bid_volume,
                    ask_volume,
                    price,
                    ..
                } = primitive
                {
                    Some((ask_volume >= bid_volume, bid_volume, ask_volume, price, poc))
                } else {
                    None
                }
            })
            .collect::<Vec<_>>();
        let bar_count = cells.len() / 4;
        let bar_width = 58.0;
        let content_width = (bar_count as f32 * bar_width).max(bar_width);
        let mut body = div()
            .v_flex()
            .w(px(content_width))
            .h(px(220.0))
            .bg(token(theme, &theme.colors.surface));
        for level in 0..4 {
            let mut row = div()
                .flex()
                .flex_row()
                .flex_nowrap()
                .h(px(24.0))
                .w(px(content_width));
            for bar in 0..bar_count {
                let Some((is_sell, bid, ask, price, poc)) = cells.get(bar * 4 + level) else {
                    continue;
                };
                let color = if *is_sell {
                    token(theme, &theme.terminal.down)
                } else {
                    token(theme, &theme.terminal.up)
                };
                let label = if *poc {
                    format!("{:.2} P {:.0}/{:.0}", price, bid, ask)
                } else {
                    format!("{:.2} {:.0}/{:.0}", price, bid, ask)
                };
                row = row.child(
                    div()
                        .flex_shrink_0()
                        .h(px(24.0))
                        .w(px(bar_width))
                        .items_center()
                        .justify_center()
                        .bg(color)
                        .text_color(gpui::rgb(0xffffff))
                        .text_xs()
                        .child(label),
                );
            }
            body = body.child(row);
        }
        let mut delta_row = div()
            .flex()
            .flex_row()
            .flex_nowrap()
            .h(px(24.0))
            .w(px(content_width));
        for bar in 0..bar_count {
            let start = bar * 4;
            let end = (start + 4).min(cells.len());
            let delta: f64 = cells[start..end]
                .iter()
                .map(|(_, bid, ask, _, _)| ask - bid)
                .sum();
            let color = if delta >= 0.0 {
                token(theme, &theme.terminal.up)
            } else {
                token(theme, &theme.terminal.down)
            };
            delta_row = delta_row.child(
                div()
                    .flex_shrink_0()
                    .h(px(24.0))
                    .w(px(bar_width))
                    .items_center()
                    .justify_center()
                    .border_t_1()
                    .border_color(token(theme, &theme.colors.outline_variant))
                    .text_color(color)
                    .text_xs()
                    .child(format!("Δ {delta:+.0}")),
            );
        }
        body = body.child(delta_row);
        div()
            .v_flex()
            .size_full()
            .overflow_x_scrollbar()
            .child(
                div()
                    .h(px(30.0))
                    .px(px(8.0))
                    .items_center()
                    .justify_between()
                    .border_b_1()
                    .border_color(token(theme, &theme.colors.outline_variant))
                    .child(format!(
                        "{} · {}",
                        self.panel_type().to_uppercase(),
                        status_label
                    ))
                    .child(
                        div()
                            .text_color(token(theme, &theme.colors.primary))
                            .child(format!("{bar_count} BARS · POC · DELTA")),
                    ),
            )
            .child(body)
    }
}

fn token(_theme: &ThemeTokens, value: &str) -> gpui::Rgba {
    gpui::Rgba::try_from(value).unwrap_or_else(|_| gpui::rgb(0x2a2116))
}

fn render_status(status: &DataStatus) -> RenderStatus {
    let source = if status.source.is_empty() {
        None
    } else {
        Some(status.source.as_str())
    };
    let provenance = status.provenance.as_ref().and_then(|p| p.note.as_deref());
    let source_label = source
        .map(|value| format!("source={value}"))
        .unwrap_or_default();
    let note = provenance.unwrap_or_default();
    let message = match status.mode {
        DataMode::Live if status.is_live() => (!source_label.is_empty()).then_some(source_label),
        DataMode::Fixture => Some(if source_label.is_empty() {
            "FIXTURE · not live".to_owned()
        } else {
            format!("FIXTURE · {source_label}")
        }),
        DataMode::Replay => {
            let mut details = vec!["REPLAY".to_owned()];
            if !source_label.is_empty() {
                details.push(source_label);
            }
            if let Some(observed_at_ms) = status.observed_at_ms {
                details.push(format!("clock={observed_at_ms}"));
            }
            details.push(format!("seq={}", status.sequence));
            Some(details.join(" · "))
        }
        DataMode::Stale => Some(if source_label.is_empty() {
            "STALE".to_owned()
        } else {
            format!("STALE · {source_label}")
        }),
        DataMode::Partial => status
            .error
            .clone()
            .or_else(|| Some(format!("PARTIAL · {source_label}"))),
        DataMode::Error => status
            .error
            .clone()
            .or_else(|| Some(format!("ERROR · {source_label}"))),
        DataMode::Live => Some(if note.is_empty() {
            format!("FIXTURE · {source_label}")
        } else {
            format!("FIXTURE · {note}")
        }),
    };
    let kind = match status.mode {
        DataMode::Live if status.is_live() => RenderStatusKind::Live,
        DataMode::Stale => RenderStatusKind::Stale,
        DataMode::Replay => RenderStatusKind::Replay,
        DataMode::Partial => RenderStatusKind::Partial,
        DataMode::Error => RenderStatusKind::Error,
        DataMode::Fixture | DataMode::Live => RenderStatusKind::Fixture,
    };
    RenderStatus {
        kind,
        message,
        observed_at_ms: status.observed_at_ms,
    }
}

fn render_side(side: DataTradeSide) -> Option<TradeSide> {
    match side {
        DataTradeSide::Buy => Some(TradeSide::Buy),
        DataTradeSide::Sell => Some(TradeSide::Sell),
        DataTradeSide::Unknown => None,
    }
}

fn render_level(level: &DataFootprintLevel) -> FootprintLevel {
    FootprintLevel {
        price: level.price,
        bid_volume: level.bid_volume.max(0.0),
        ask_volume: level.ask_volume.max(0.0),
    }
}

fn render_bar(bar: &DataFootprintBar) -> FootprintBar {
    let mut result = FootprintBar {
        time: bar.time,
        open: bar.open,
        high: bar.high,
        low: bar.low,
        close: bar.close,
        levels: bar.levels.iter().map(render_level).collect(),
        total_volume: (bar.total_bid + bar.total_ask).max(0.0),
        delta: bar.delta,
        bid_volume: bar.total_bid.max(0.0),
        ask_volume: bar.total_ask.max(0.0),
        poc_price: bar.poc,
        poc_volume: (bar.total_bid + bar.total_ask).max(0.0),
    };
    // Source records may omit totals while still providing a complete ladder.  Recompute only in
    // that case so a partial record does not erase a source-provided POC.
    if result.total_volume == 0.0 && !result.levels.is_empty() {
        result.recompute_totals();
    }
    result
}

fn snapshot_from_record(
    record: &OrderflowRecord,
    timeframe: impl Into<String>,
) -> OrderflowSnapshot {
    let summary = &record.summary;
    OrderflowSnapshot {
        symbol: record.symbol.clone(),
        timeframe: timeframe.into(),
        bars: record.bars.iter().map(render_bar).collect(),
        liquidity: Vec::new(),
        order_book: OrderBook::default(),
        prints: Vec::new(),
        last_price: None,
        vwap: finite_or_none(summary.vwap),
        tick: None,
        status: render_status(&record.status),
        sequence: record.status.sequence,
    }
}

fn finite_or_none(value: f64) -> Option<f64> {
    value.is_finite().then_some(value)
}

fn data_summary_status(summary: &OrderflowSummary) -> RenderStatus {
    render_status(&summary.status)
}

fn config_f64(config: &PanelConfig, key: &str, default: f64) -> f64 {
    config
        .get(key)
        .and_then(|value| value.as_f64())
        .filter(|value| value.is_finite())
        .unwrap_or(default)
}

fn config_usize(config: &PanelConfig, key: &str, default: usize, min: usize, max: usize) -> usize {
    config
        .get(key)
        .and_then(|value| value.as_u64())
        .and_then(|value| usize::try_from(value).ok())
        .unwrap_or(default)
        .clamp(min, max)
}

fn config_bool(config: &PanelConfig, key: &str, default: bool) -> bool {
    config
        .get(key)
        .and_then(|value| value.as_bool())
        .unwrap_or(default)
}

fn config_str<'a>(config: &'a PanelConfig, key: &str) -> Option<&'a str> {
    config.get(key).and_then(|value| value.as_str())
}

/// Preserve the newest records when a panel's bounded window changes.
fn retain_latest<T>(items: &mut Vec<T>, limit: usize) {
    if items.len() > limit {
        let excess = items.len() - limit;
        items.drain(0..excess);
    }
}

/// Public adapter used by panel hosts that need to show the same source/freshness label in a
/// status bar and in a render overlay.
pub fn data_status_to_render_status(status: &DataStatus) -> RenderStatus {
    render_status(status)
}

/// Bid/ask ladder mode retained from the Web panel's three supported modes.
#[derive(Clone, Copy, Debug, Default, Eq, PartialEq)]
pub enum FootprintMode {
    #[default]
    BidAsk,
    Delta,
    Volume,
}

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub struct FootprintLegend {
    pub sell: bool,
    pub buy: bool,
    pub poc: bool,
}

impl Default for FootprintLegend {
    fn default() -> Self {
        Self {
            sell: true,
            buy: true,
            poc: true,
        }
    }
}

/// Persistent Footprint settings.  The 48-bar load is the source panel default; viewport state
#[derive(Clone, Debug, PartialEq)]
pub struct FootprintConfig {
    pub visible_bars: usize,
    pub mode: FootprintMode,
    pub show_poc: bool,
    pub draw_borders: bool,
    pub show_imbalance: bool,
    pub imbalance_ratio: f64,
    pub stacked_imbalance_min_count: usize,
    pub bubble_threshold: f64,
    pub max_bubbles_per_bar: usize,
}

impl Default for FootprintConfig {
    fn default() -> Self {
        let render = RenderConfig::default();
        Self {
            visible_bars: 48,
            mode: FootprintMode::BidAsk,
            show_poc: true,
            draw_borders: true,
            show_imbalance: true,
            imbalance_ratio: 3.0,
            stacked_imbalance_min_count: 3,
            bubble_threshold: render.bubble_threshold,
            max_bubbles_per_bar: render.max_bubbles_per_bar,
        }
    }
}

impl FootprintConfig {
    pub fn from_panel_config(config: &PanelConfig) -> Self {
        let base = Self::default();
        Self {
            visible_bars: config_usize(config, "visibleBars", base.visible_bars, 1, 10_000),
            mode: match config_str(config, "mode") {
                Some("delta") => FootprintMode::Delta,
                Some("volume") => FootprintMode::Volume,
                _ => FootprintMode::BidAsk,
            },
            show_poc: config_bool(config, "showPoc", base.show_poc),
            draw_borders: config_bool(config, "drawBorders", base.draw_borders),
            show_imbalance: config_bool(config, "showImbalance", base.show_imbalance),
            imbalance_ratio: config_f64(config, "imbalanceRatio", base.imbalance_ratio).max(1.0),
            stacked_imbalance_min_count: config_usize(
                config,
                "stackedImbalanceMinCount",
                base.stacked_imbalance_min_count,
                1,
                100,
            ),
            bubble_threshold: config_f64(config, "bubbleThreshold", base.bubble_threshold).max(0.0),
            max_bubbles_per_bar: config_usize(
                config,
                "maxBubblesPerBar",
                base.max_bubbles_per_bar,
                0,
                32,
            ),
        }
    }

    fn render_config(&self) -> RenderConfig {
        RenderConfig {
            bubble_threshold: self.bubble_threshold,
            max_bubbles_per_bar: self.max_bubbles_per_bar,
            ..RenderConfig::default()
        }
    }
}

pub struct FootprintPanel {
    pub symbol: String,
    pub config: FootprintConfig,
    pub legend: FootprintLegend,
    snapshot: OrderflowSnapshot,
    viewport: Viewport,
    crosshair: Crosshair,
}

impl FootprintPanel {
    pub fn new(symbol: impl Into<String>) -> Self {
        let symbol = symbol.into();
        Self {
            snapshot: OrderflowSnapshot::empty(symbol.clone()),
            symbol,
            config: FootprintConfig::default(),
            legend: FootprintLegend::default(),
            viewport: Viewport::default(),
            crosshair: Crosshair::default(),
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
        retain_latest(&mut snapshot.bars, self.config.visible_bars);
        self.symbol = snapshot.symbol.clone();
        self.snapshot = snapshot;
        self.viewport.offset = 0;
        self.crosshair.clear();
    }

    pub fn set_config(&mut self, config: FootprintConfig) {
        self.config = config;
        retain_latest(&mut self.snapshot.bars, self.config.visible_bars);
    }

    /// Apply a same-instance feed frame without resetting viewport, crosshair, or config.
    pub fn update_snapshot(&mut self, mut snapshot: OrderflowSnapshot) {
        retain_latest(&mut snapshot.bars, self.config.visible_bars);
        if self.snapshot.symbol != snapshot.symbol || self.snapshot.timeframe != snapshot.timeframe
        {
            self.set_snapshot(snapshot);
        } else {
            self.snapshot = snapshot;
        }
    }

    pub fn apply_delta(&mut self, delta: OrderflowDelta) {
        if let Some(bars) = delta.bars {
            self.snapshot.bars = bars;
        }
        if !delta.liquidity.is_empty() {
            self.snapshot.liquidity.extend(delta.liquidity);
        }
        if !delta.prints.is_empty() {
            self.snapshot.prints.extend(delta.prints);
        }
        if let Some(book) = delta.order_book {
            self.snapshot.order_book = book;
        }
        if let Some(value) = delta.last_price {
            self.snapshot.last_price = Some(value);
        }
        if let Some(value) = delta.vwap {
            self.snapshot.vwap = Some(value);
        }
        if let Some(value) = delta.tick {
            self.snapshot.tick = Some(value);
        }
        if let Some(status) = delta.status {
            self.snapshot.status = status;
        }
        retain_latest(&mut self.snapshot.bars, self.config.visible_bars);
    }

    pub fn update_record(
        &mut self,
        record: &OrderflowRecord,
        timeframe: impl Into<String>,
        last_price: Option<f64>,
    ) {
        let mut snapshot = snapshot_from_record(record, timeframe);
        snapshot.last_price = last_price;
        self.update_snapshot(snapshot);
    }

    pub fn render_frame(&self, theme: &ThemeTokens) -> RenderFrame {
        let mut frame = render_orderflow(
            &self.snapshot,
            &self.viewport,
            &self.crosshair,
            theme,
            &self.config.render_config(),
        );
        frame.panel_type = "footprint".into();
        if !self.config.show_poc || !self.legend.poc {
            for primitive in &mut frame.primitives {
                if let RenderPrimitive::FootprintCell { poc, .. } = primitive {
                    *poc = false;
                }
            }
        }
        frame
    }

    /// Project the same native cell grid used by the GPUI entity adapter.
    /// Keeping this as a real view prevents callers from accidentally
    /// reducing Footprint to a status-only diagnostic.
    pub fn view(&self, theme: &ThemeTokens) -> impl IntoElement {
        GpuiPanel::view(self, theme)
    }
}

impl Default for FootprintPanel {
    fn default() -> Self {
        Self::new("")
    }
}
impl GpuiPanel for FootprintPanel {
    fn panel_type(&self) -> &'static str {
        "footprint"
    }
    fn render_frame(&self, theme: &ThemeTokens) -> RenderFrame {
        FootprintPanel::render_frame(self, theme)
    }
}

/// GPUI entity adapter for the real Footprint panel.  The panel state remains
/// independent and keeps viewport/crosshair/config across incremental updates.
pub struct FootprintPanelView {
    panel: FootprintPanel,
    theme: ThemeTokens,
}

impl FootprintPanelView {
    pub fn fixture(symbol: impl Into<String>, theme: ThemeTokens) -> Self {
        let symbol = symbol.into();
        let mut panel = FootprintPanel::new(symbol.clone());
        let status = DataStatus::fixture(format!("{symbol}:footprint"));
        let bars = (0..48)
            .map(|index| {
                let base = 100.0 + index as f64 * 0.08;
                let levels = (0..4)
                    .map(|level| {
                        let bid = 80.0 + ((index + level * 3) % 9) as f64 * 12.0;
                        let ask = 70.0 + ((index * 2 + level) % 11) as f64 * 11.0;
                        DataFootprintLevel {
                            price: base + level as f64 * 0.05,
                            bid_volume: bid,
                            ask_volume: ask,
                        }
                    })
                    .collect::<Vec<_>>();
                DataFootprintBar {
                    time: 1_724_000_000 + index * 60,
                    open: base,
                    high: base + 0.22,
                    low: base - 0.16,
                    close: base + if index % 2 == 0 { 0.09 } else { -0.05 },
                    levels,
                    total_bid: 0.0,
                    total_ask: 0.0,
                    delta: (index as f64 % 7.0 - 3.0) * 22.0,
                    poc: base + 0.1,
                }
            })
            .collect::<Vec<_>>();
        let summary = OrderflowSummary {
            spread: 0.02,
            bid_imbalance_pct: 51.0,
            delta: 84.0,
            cvd: 1220.0,
            aggressor_buy_pct: 53.0,
            poc: 103.2,
            vwap: 102.8,
            status: status.clone(),
        };
        let record = OrderflowRecord {
            symbol,
            bars,
            summary,
            status,
        };
        panel.update_record(&record, "1m", Some(103.4));
        panel.viewport_mut().set_dimensions(1400.0, 220.0);
        Self { panel, theme }
    }

    pub fn live(symbol: impl Into<String>, theme: ThemeTokens, ticks: &[TradeTick]) -> Option<Self> {
        let symbol = symbol.into();
        let status = ticks.first()?.status.clone();
        let bars = ticks
            .iter()
            .map(|tick| {
                let volume = tick.quantity.max(0.0);
                let (bid_volume, ask_volume) = match tick.side {
                    DataTradeSide::Sell => (volume, 0.0),
                    DataTradeSide::Buy => (0.0, volume),
                    DataTradeSide::Unknown => (volume * 0.5, volume * 0.5),
                };
                DataFootprintBar {
                    time: tick.timestamp_ms / 1_000,
                    open: tick.price,
                    high: tick.price,
                    low: tick.price,
                    close: tick.price,
                    levels: vec![DataFootprintLevel {
                        price: tick.price,
                        bid_volume,
                        ask_volume,
                    }],
                    total_bid: bid_volume,
                    total_ask: ask_volume,
                    delta: ask_volume - bid_volume,
                    poc: tick.price,
                }
            })
            .collect::<Vec<_>>();
        let total_bid: f64 = bars.iter().map(|bar| bar.total_bid).sum();
        let total_ask: f64 = bars.iter().map(|bar| bar.total_ask).sum();
        let last_price = bars.last()?.close;
        let record = OrderflowRecord {
            symbol,
            bars,
            summary: OrderflowSummary {
                spread: 0.0,
                bid_imbalance_pct: if total_bid + total_ask > 0.0 {
                    total_bid / (total_bid + total_ask) * 100.0
                } else {
                    50.0
                },
                delta: total_ask - total_bid,
                cvd: total_ask - total_bid,
                aggressor_buy_pct: if total_bid + total_ask > 0.0 {
                    total_ask / (total_bid + total_ask) * 100.0
                } else {
                    50.0
                },
                poc: last_price,
                vwap: last_price,
                status: status.clone(),
            },
            status,
        };
        let mut panel = FootprintPanel::new(record.symbol.clone());
        panel.update_record(&record, "tick", Some(last_price));
        panel.viewport_mut().set_dimensions(1400.0, 220.0);
        Some(Self { panel, theme })
    }

}

impl Render for FootprintPanelView {
    fn render(&mut self, _window: &mut Window, _cx: &mut Context<Self>) -> impl IntoElement {
        GpuiPanel::view(&self.panel, &self.theme)
    }
}

#[derive(Clone, Copy, Debug, Default, Eq, PartialEq)]
pub enum HeatmapIntensityMode {
    #[default]
    Adaptive,
    Max,
}

#[derive(Clone, Copy, Debug, Default, Eq, PartialEq)]
pub enum HeatmapPalette {
    #[default]
    Classic,
    Mono,
    Contrast,
}

#[derive(Clone, Debug, PartialEq)]
pub struct LiquidityHeatmapConfig {
    pub capacity: usize,
    pub intensity_mode: HeatmapIntensityMode,
    /// Alpha percentage, matching the settings drawer's 0..100 value.
    pub intensity: f32,
    pub column_decay: f32,
    pub col_width: f32,
    pub palette: HeatmapPalette,
    pub centered_ticks: usize,
}

impl Default for LiquidityHeatmapConfig {
    fn default() -> Self {
        let base = HeatmapConfig::default();
        Self {
            capacity: base.capacity,
            intensity_mode: HeatmapIntensityMode::Adaptive,
            intensity: base.alpha_max * 100.0,
            column_decay: base.column_decay,
            col_width: base.column_width,
            palette: HeatmapPalette::Classic,
            centered_ticks: base.centered_ticks,
        }
    }
}

impl LiquidityHeatmapConfig {
    pub fn from_panel_config(config: &PanelConfig) -> Self {
        let base = Self::default();
        Self {
            capacity: config_usize(config, "capacity", base.capacity, 60, 4_000),
            intensity_mode: if config_str(config, "intensityMode") == Some("max") {
                HeatmapIntensityMode::Max
            } else {
                HeatmapIntensityMode::Adaptive
            },
            intensity: config_f64(config, "intensity", base.intensity as f64).clamp(0.1, 100.0)
                as f32,
            column_decay: config_f64(config, "columnDecay", base.column_decay as f64)
                .clamp(0.9, 1.0) as f32,
            col_width: config_f64(config, "colWidth", base.col_width as f64).clamp(1.0, 12.0)
                as f32,
            palette: match config_str(config, "palette") {
                Some("mono") => HeatmapPalette::Mono,
                Some("contrast") => HeatmapPalette::Contrast,
                _ => HeatmapPalette::Classic,
            },
            centered_ticks: config_usize(config, "centeredTicks", base.centered_ticks, 1, 500),
        }
    }

    fn render_config(&self) -> HeatmapConfig {
        let mut config = HeatmapConfig::default();
        config.capacity = self.capacity;
        config.column_decay = self.column_decay;
        config.column_width = self.col_width;
        config.centered_ticks = self.centered_ticks;
        config.alpha_max = (self.intensity / 100.0).clamp(config.alpha_min, 1.0);
        if self.intensity_mode == HeatmapIntensityMode::Max {
            config.intensity_percentile = 1.0;
        }
        config
    }
}

pub struct LiquidityHeatmapPanel {
    pub symbol: String,
    pub config: LiquidityHeatmapConfig,
    columns: Vec<LiquidityColumn>,
    last_price: f64,
    tick: f64,
    status: RenderStatus,
    sequence: u64,
    viewport: Viewport,
    crosshair: Crosshair,
}

impl LiquidityHeatmapPanel {
    pub fn new(symbol: impl Into<String>) -> Self {
        Self {
            symbol: symbol.into(),
            config: LiquidityHeatmapConfig::default(),
            columns: Vec::new(),
            last_price: 0.0,
            tick: 0.005,
            status: RenderStatus::empty(),
            sequence: 0,
            viewport: Viewport::default(),
            crosshair: Crosshair::default(),
        }
    }
    pub fn set_config(&mut self, config: LiquidityHeatmapConfig) {
        self.config = config;
        retain_latest(&mut self.columns, self.config.capacity);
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
            let start = columns.len() - self.config.capacity;
            columns.drain(0..start);
        }
        self.columns = columns;
        self.last_price = last_price;
        self.tick = tick;
        self.status = status;
        self.sequence = self.sequence.saturating_add(1);
        self.crosshair.clear();
    }
    pub fn push_column(
        &mut self,
        column: LiquidityColumn,
        last_price: f64,
        tick: f64,
        status: RenderStatus,
    ) {
        self.columns.push(column);
        if self.columns.len() > self.config.capacity {
            self.columns.remove(0);
        }
        self.last_price = last_price;
        self.tick = tick;
        self.status = status;
        self.sequence = self.sequence.saturating_add(1);
    }
    pub fn update_snapshot(&mut self, snapshot: &OrderflowSnapshot) {
        let identity_changed = self.symbol != snapshot.symbol;
        self.symbol = snapshot.symbol.clone();
        retain_latest(&mut self.columns, self.config.capacity);
        self.columns = snapshot.liquidity.clone();
        retain_latest(&mut self.columns, self.config.capacity);
        self.last_price = snapshot.last_price.unwrap_or(0.0);
        self.tick = snapshot.tick.unwrap_or(0.005);
        self.status = snapshot.status.clone();
        self.sequence = snapshot.sequence;
        if identity_changed {
            self.viewport.offset = 0;
            self.crosshair.clear();
        }
    }
    pub fn update_data_columns(
        &mut self,
        columns: impl IntoIterator<Item = LiquidityColumn>,
        last_price: f64,
        tick: f64,
        status: &DataStatus,
    ) {
        for column in columns {
            self.push_column(column, last_price, tick, render_status(status));
        }
    }
    fn themed(&self, theme: &ThemeTokens) -> ThemeTokens {
        let mut themed = theme.clone();
        match self.config.palette {
            HeatmapPalette::Classic => {}
            HeatmapPalette::Mono => {
                themed.chart.volume_up = themed.heatmap.mono.clone();
                themed.chart.volume_down = themed.heatmap.mono.clone();
            }
            HeatmapPalette::Contrast => {
                themed.chart.volume_up = themed.heatmap.contrast_bid.clone();
                themed.chart.volume_down = themed.heatmap.contrast_ask.clone();
            }
        }
        themed
    }
    pub fn render_frame(&self, theme: &ThemeTokens) -> RenderFrame {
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
            &self.themed(theme),
            &self.config.render_config(),
        )
    }
    pub fn view(&self, theme: &ThemeTokens) -> impl IntoElement {
        let frame = self.render_frame(theme);
        div().child(format!(
            "LIQUIDITY HEATMAP · {} · {}",
            self.symbol,
            frame.status.label()
        ))
    }
}
impl Default for LiquidityHeatmapPanel {
    fn default() -> Self {
        Self::new("")
    }
}
impl GpuiPanel for LiquidityHeatmapPanel {
    fn panel_type(&self) -> &'static str {
        "liquidity"
    }
    fn render_frame(&self, theme: &ThemeTokens) -> RenderFrame {
        LiquidityHeatmapPanel::render_frame(self, theme)
    }
}

#[derive(Clone, Debug, PartialEq)]
pub struct OrderflowChartConfig {
    pub large_trade_min_notional: f64,
    pub max_bubbles_per_bar: usize,
    pub show_vwap: bool,
    pub show_last_price: bool,
    pub show_crosshair: bool,
    pub show_legend: bool,
    pub show_walls: bool,
}
impl Default for OrderflowChartConfig {
    fn default() -> Self {
        let base = RenderConfig::default();
        Self {
            large_trade_min_notional: base.bubble_threshold,
            max_bubbles_per_bar: base.max_bubbles_per_bar,
            show_vwap: true,
            show_last_price: true,
            show_crosshair: true,
            show_legend: true,
            show_walls: true,
        }
    }
}
impl OrderflowChartConfig {
    fn render_config(&self) -> RenderConfig {
        RenderConfig {
            bubble_threshold: self.large_trade_min_notional.max(0.0),
            max_bubbles_per_bar: self.max_bubbles_per_bar.min(32),
            ..RenderConfig::default()
        }
    }
    pub fn from_panel_config(config: &PanelConfig) -> Self {
        let base = Self::default();
        Self {
            large_trade_min_notional: config_f64(
                config,
                "largeTradeMinNotional",
                base.large_trade_min_notional,
            )
            .max(0.0),
            max_bubbles_per_bar: config_usize(
                config,
                "maxBubblesPerBar",
                base.max_bubbles_per_bar,
                0,
                32,
            ),
            ..base
        }
    }
}

pub struct OrderflowChartPanel {
    pub symbol: String,
    pub config: OrderflowChartConfig,
    snapshot: OrderflowSnapshot,
    viewport: Viewport,
    crosshair: Crosshair,
    pub footprint_sequence: u64,
    pub liquidity_sequence: u64,
    pub quote_sequence: u64,
}
impl OrderflowChartPanel {
    pub fn set_config(&mut self, config: OrderflowChartConfig) {
        self.config = config;
        if !self.config.show_crosshair {
            self.crosshair.clear();
        }
        self.snapshot
            .retain_prints(self.config.render_config().max_retained_bubbles);
    }

    pub fn new(symbol: impl Into<String>) -> Self {
        let symbol = symbol.into();
        Self {
            snapshot: OrderflowSnapshot::empty(symbol.clone()),
            symbol,
            config: OrderflowChartConfig::default(),
            viewport: Viewport::default(),
            crosshair: Crosshair::default(),
            footprint_sequence: 0,
            liquidity_sequence: 0,
            quote_sequence: 0,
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
    pub fn set_crosshair(&mut self, mut crosshair: Crosshair) {
        if !self.config.show_crosshair {
            crosshair.clear();
        }
        self.crosshair = crosshair;
    }
    pub fn set_snapshot(&mut self, snapshot: OrderflowSnapshot) {
        if self.snapshot.symbol != snapshot.symbol || self.snapshot.timeframe != snapshot.timeframe
        {
            self.viewport.offset = 0;
            self.crosshair.clear();
        }
        self.symbol = snapshot.symbol.clone();
        self.snapshot = snapshot;
    }
    pub fn update_footprint(
        &mut self,
        bars: Vec<FootprintBar>,
        status: RenderStatus,
        sequence: u64,
    ) {
        self.snapshot.bars = bars;
        self.snapshot.status = status;
        self.footprint_sequence = sequence;
        self.snapshot.sequence = self.snapshot.sequence.max(sequence);
    }
    pub fn update_liquidity(&mut self, columns: Vec<LiquidityColumn>, sequence: u64) {
        self.snapshot.liquidity = columns;
        self.liquidity_sequence = sequence;
        self.snapshot.sequence = self.snapshot.sequence.max(sequence);
    }
    pub fn update_order_book(&mut self, order_book: OrderBook) {
        self.snapshot.order_book = order_book;
        self.snapshot.sequence = self.snapshot.sequence.saturating_add(1);
    }
    pub fn append_prints(&mut self, prints: impl IntoIterator<Item = BigPrint>) {
        self.snapshot.prints.extend(prints);
        self.snapshot
            .retain_prints(self.config.render_config().max_retained_bubbles);
        self.snapshot.sequence = self.snapshot.sequence.saturating_add(1);
    }
    pub fn update_quote(
        &mut self,
        last_price: f64,
        tick: Option<f64>,
        status: RenderStatus,
        sequence: u64,
    ) {
        self.snapshot.last_price = finite_or_none(last_price);
        if tick.is_some() {
            self.snapshot.tick = tick;
        }
        self.snapshot.status = status;
        self.quote_sequence = sequence;
        self.snapshot.sequence = self.snapshot.sequence.max(sequence);
    }
    pub fn update_summary(&mut self, summary: &OrderflowSummary) {
        self.snapshot.vwap = finite_or_none(summary.vwap);
        self.snapshot.status = data_summary_status(summary);
        self.snapshot.sequence = self.snapshot.sequence.saturating_add(1);
    }
    pub fn update_record(
        &mut self,
        record: &OrderflowRecord,
        timeframe: impl Into<String>,
        last_price: Option<f64>,
    ) {
        let mut snapshot = snapshot_from_record(record, timeframe);
        snapshot.last_price = last_price;
        self.set_snapshot(snapshot);
    }
    pub fn apply_delta(&mut self, delta: OrderflowDelta) {
        if let Some(bars) = delta.bars {
            self.snapshot.bars = bars;
        }
        self.snapshot.liquidity.extend(delta.liquidity);
        self.snapshot.prints.extend(delta.prints);
        if let Some(book) = delta.order_book {
            self.snapshot.order_book = book;
        }
        if let Some(value) = delta.last_price {
            self.snapshot.last_price = Some(value);
        }
        if let Some(value) = delta.vwap {
            self.snapshot.vwap = Some(value);
        }
        if let Some(value) = delta.tick {
            self.snapshot.tick = Some(value);
        }
        if let Some(status) = delta.status {
            self.snapshot.status = status;
        }
        self.snapshot.sequence = self.snapshot.sequence.saturating_add(1);
    }
    pub fn render_frame(&self, theme: &ThemeTokens) -> RenderFrame {
        let mut frame = render_orderflow(
            &self.snapshot,
            &self.viewport,
            &self.crosshair,
            theme,
            &self.config.render_config(),
        );
        frame.panel_type = "orderflowchart".into();
        if !self.config.show_vwap {
            frame.primitives.retain(|primitive| {
                !matches!(primitive, RenderPrimitive::Line { color, dashed: true, .. } if color == &theme.chart.text)
            });
        }
        if !self.config.show_last_price {
            frame.primitives.retain(|primitive| {
                !matches!(primitive, RenderPrimitive::Line { color, dashed: true, .. } if color == &theme.chart.crosshair)
            });
        }
        if !self.config.show_crosshair {
            frame
                .primitives
                .retain(|p| !matches!(p, RenderPrimitive::Crosshair { .. }));
        }
        if !self.config.show_legend {
            frame
                .primitives
                .retain(|p| !matches!(p, RenderPrimitive::Legend { .. }));
        }
        if !self.config.show_walls {
            frame
                .primitives
                .retain(|p| !matches!(p, RenderPrimitive::WallMarker { .. }));
        }
        frame
    }
    pub fn view(&self, theme: &ThemeTokens) -> impl IntoElement {
        let frame = self.render_frame(theme);
        div().child(format!(
            "ORDERFLOW CHART · {} · {}",
            self.symbol,
            frame.status.label()
        ))
    }
}
impl Default for OrderflowChartPanel {
    fn default() -> Self {
        Self::new("")
    }
}
impl GpuiPanel for OrderflowChartPanel {
    fn panel_type(&self) -> &'static str {
        "orderflowchart"
    }
    fn render_frame(&self, theme: &ThemeTokens) -> RenderFrame {
        OrderflowChartPanel::render_frame(self, theme)
    }
}
pub type FootprintPanelState = FootprintPanel;
pub type LiquidityHeatmapPanelState = LiquidityHeatmapPanel;
pub type OrderflowChartPanelState = OrderflowChartPanel;
pub type MarketHeatmapPanelState = MarketHeatmapPanel;
pub type FlowSummaryPanelState = FlowSummaryPanel;

#[derive(Clone, Copy, Debug, Default, Eq, PartialEq)]
pub enum MarketHeatmapFilter {
    #[default]
    All,
    Gainers,
    Losers,
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct MarketHeatmapConfig {
    pub filter: MarketHeatmapFilter,
    pub query: String,
}

impl MarketHeatmapConfig {
    pub fn set_filter(&mut self, filter: MarketHeatmapFilter) {
        self.filter = filter;
    }

    pub fn set_query(&mut self, query: impl Into<String>) {
        self.query = query.into();
    }

    pub fn from_panel_config(config: &PanelConfig) -> Self {
        let mut next = Self { filter: MarketHeatmapFilter::All, query: String::new() };
        next.filter = match config_str(config, "filter") {
            Some("gainers") => MarketHeatmapFilter::Gainers,
            Some("losers") => MarketHeatmapFilter::Losers,
            _ => MarketHeatmapFilter::All,
        };
        next.query = config_str(config, "query").unwrap_or_default().to_owned();
        next
    }
}

pub struct MarketHeatmapPanel {
    pub config: MarketHeatmapConfig,
    snapshot: MarketHeatmapSnapshot,
    viewport: Viewport,
}
impl MarketHeatmapPanel {
    pub fn new() -> Self {
        Self {
            config: MarketHeatmapConfig::default(),
            snapshot: MarketHeatmapSnapshot::default(),
            viewport: Viewport::default(),
        }
    }
    pub fn snapshot(&self) -> &MarketHeatmapSnapshot {
        &self.snapshot
    }
    pub fn viewport(&self) -> &Viewport {
        &self.viewport
    }
    pub fn viewport_mut(&mut self) -> &mut Viewport {
        &mut self.viewport
    }
    pub fn set_snapshot(&mut self, snapshot: MarketHeatmapSnapshot) {
        self.snapshot = snapshot;
    }
    pub fn update_cells(
        &mut self,
        cells: Vec<MarketHeatmapCell>,
        status: RenderStatus,
        sequence: u64,
    ) {
        self.snapshot.cells = cells;
        self.snapshot.status = status;
        self.snapshot.sequence = sequence;
    }
    pub fn set_quotes(&mut self, quotes: &[QuoteState], status: &DataStatus) {
        self.snapshot.cells = quotes
            .iter()
            .map(|quote| {
                let change = quote.price - quote.prev_close;
                MarketHeatmapCell {
                    symbol: quote.symbol.clone(),
                    value: change,
                    change,
                    intensity: None,
                }
            })
            .collect();
        self.snapshot.status = render_status(status);
        self.snapshot.sequence = status.sequence;
    }
    fn filtered_snapshot(&self) -> MarketHeatmapSnapshot {
        let query = self.config.query.trim().to_ascii_lowercase();
        let cells = self
            .snapshot
            .cells
            .iter()
            .filter(|cell| {
                let query_match =
                    query.is_empty() || cell.symbol.to_ascii_lowercase().contains(&query);
                let direction_match = match self.config.filter {
                    MarketHeatmapFilter::All => true,
                    MarketHeatmapFilter::Gainers => cell.change > 0.0,
                    MarketHeatmapFilter::Losers => cell.change < 0.0,
                };
                query_match && direction_match
            })
            .cloned()
            .collect();
        MarketHeatmapSnapshot {
            cells,
            status: self.snapshot.status.clone(),
            sequence: self.snapshot.sequence,
        }
    }
    pub fn render_frame(&self, theme: &ThemeTokens) -> RenderFrame {
        let mut frame = render_market_heatmap(&self.filtered_snapshot(), &self.viewport, theme);
        frame.panel_type = "heatmap".into();
        frame
    }
    pub fn view(&self, theme: &ThemeTokens) -> impl IntoElement {
        let frame = self.render_frame(theme);
        div().child(format!("MARKET HEATMAP · {}", frame.status.label()))
    }
}
impl Default for MarketHeatmapPanel {
    fn default() -> Self {
        Self::new()
    }
}
impl GpuiPanel for MarketHeatmapPanel {
    fn panel_type(&self) -> &'static str {
        "heatmap"
    }
    fn render_frame(&self, theme: &ThemeTokens) -> RenderFrame {
        MarketHeatmapPanel::render_frame(self, theme)
    }
}

#[derive(Clone, Debug, PartialEq)]
pub struct FlowSummaryPanel {
    pub symbol: String,
    pub summary: Option<OrderflowSummary>,
    pub status: RenderStatus,
    pub sequence: u64,
    pub viewport: Viewport,
}
impl FlowSummaryPanel {
    pub fn new(symbol: impl Into<String>) -> Self {
        Self {
            symbol: symbol.into(),
            summary: None,
            status: RenderStatus::empty(),
            sequence: 0,
            viewport: Viewport::default(),
        }
    }
    pub fn update(&mut self, summary: OrderflowSummary) {
        self.status = data_summary_status(&summary);
        self.sequence = summary.status.sequence;
        self.summary = Some(summary);
    }
    pub fn clear(&mut self, status: RenderStatus) {
        self.summary = None;
        self.status = status;
        self.sequence = self.sequence.saturating_add(1);
    }
    pub fn render_frame(&self, theme: &ThemeTokens) -> RenderFrame {
        let mut frame = RenderFrame::new(
            "flowsummary",
            self.viewport.clone(),
            self.sequence,
            self.status.clone(),
        );
        frame.primitives.push(RenderPrimitive::Background {
            x: self.viewport.x,
            y: self.viewport.y,
            width: self.viewport.width,
            height: self.viewport.height,
            color: theme.chart.background.clone(),
        });
        if let Some(summary) = &self.summary {
            let values = [
                ("SPREAD", format_number(summary.spread)),
                (
                    "IMBALANCE",
                    format!(
                        "BID {:.0}% / ASK {:.0}%",
                        summary.bid_imbalance_pct.clamp(0.0, 100.0),
                        (100.0 - summary.bid_imbalance_pct).clamp(0.0, 100.0)
                    ),
                ),
                ("DELTA", signed_number(summary.delta)),
                ("CVD", signed_number(summary.cvd)),
                ("AGGRESSOR", format!("{:.0}%", summary.aggressor_buy_pct)),
                ("POC", format_number(summary.poc)),
                ("VWAP", format_number(summary.vwap)),
            ];
            let slot = (self.viewport.width / values.len() as f32).max(1.0);
            for (index, (label, value)) in values.into_iter().enumerate() {
                let x = self.viewport.x + index as f32 * slot + 4.0;
                frame.primitives.push(RenderPrimitive::Text {
                    x,
                    y: self.viewport.y + 5.0,
                    text: label.to_owned(),
                    color: theme.chart.text.clone(),
                    size: theme.typography.label_size,
                    alpha: 0.85,
                });
                frame.primitives.push(RenderPrimitive::Text {
                    x,
                    y: self.viewport.y + 19.0,
                    text: value,
                    color: if (label == "DELTA" && summary.delta >= 0.0)
                        || (label == "CVD" && summary.cvd >= 0.0)
                    {
                        theme.chart.volume_up.clone()
                    } else if label == "DELTA" || label == "CVD" {
                        theme.chart.volume_down.clone()
                    } else {
                        theme.chart.text.clone()
                    },
                    size: theme.typography.numeric_size,
                    alpha: 1.0,
                });
            }
        }
        frame.overlays.push(katana_render::RenderOverlay {
            status: self.status.kind,
            text: self
                .status
                .message
                .clone()
                .unwrap_or_else(|| self.status.label().to_owned()),
            color: match self.status.kind {
                RenderStatusKind::Replay => theme
                    .state_color(katana_theme::VisualState::Replay)
                    .to_owned(),
                RenderStatusKind::Error => theme.states.error.clone(),
                RenderStatusKind::Stale => theme.states.stale.clone(),
                RenderStatusKind::Fixture => theme.states.fixture.clone(),
                _ => theme.states.status.clone(),
            },
        });
        frame.debug_stats.object_count = frame.primitives.len();
        frame
    }
    pub fn view(&self, theme: &ThemeTokens) -> impl IntoElement {
        let frame = self.render_frame(theme);
        div().child(format!(
            "FLOW SUMMARY · {} · {}",
            self.symbol,
            frame.status.label()
        ))
    }
}
impl Default for FlowSummaryPanel {
    fn default() -> Self {
        Self::new("")
    }
}
impl GpuiPanel for FlowSummaryPanel {
    fn panel_type(&self) -> &'static str {
        "flowsummary"
    }
    fn render_frame(&self, theme: &ThemeTokens) -> RenderFrame {
        FlowSummaryPanel::render_frame(self, theme)
    }
}
/// GPUI adapter covering every orderflow lane registered by the domain.
pub enum OrderflowPanelView {
    Footprint {
        panel: Box<FootprintPanelView>,
        theme: ThemeTokens,
    },
    Liquidity {
        panel: LiquidityHeatmapPanel,
        theme: ThemeTokens,
    },
    Chart {
        panel: OrderflowChartPanel,
        theme: ThemeTokens,
    },
    Heatmap {
        panel: MarketHeatmapPanel,
        theme: ThemeTokens,
    },
    Summary {
        panel: FlowSummaryPanel,
        theme: ThemeTokens,
    },
}

impl OrderflowPanelView {
    pub fn fixture(
        context: PanelMountContext,
        theme: ThemeTokens,
        quotes: &[QuoteState],
    ) -> Option<Self> {
        let kind = context.panel.r#type.as_str();
        match orderflow_panel_mount(context.clone())?.config {
            OrderflowPanelConfig::Footprint(_) => Some(Self::Footprint {
                panel: Box::new(FootprintPanelView::fixture(context.symbol, theme.clone())),
                theme,
            }),
            OrderflowPanelConfig::Liquidity(config) => {
                let mut panel = LiquidityHeatmapPanel::new(context.symbol);
                panel.set_config(config);
                Some(Self::Liquidity { panel, theme })
            }
            OrderflowPanelConfig::MarketHeatmap(config) => {
                let mut panel = MarketHeatmapPanel::new();
                panel.config = config;
                panel.set_quotes(quotes, &DataStatus::fixture(format!("{kind} fixture")));
                Some(Self::Heatmap { panel, theme })
            }
            OrderflowPanelConfig::OrderflowChart(config) => {
                let mut panel = OrderflowChartPanel::new(context.symbol);
                panel.set_config(config);
                Some(Self::Chart { panel, theme })
            }
            OrderflowPanelConfig::FlowSummary => Some(Self::Summary {
                panel: FlowSummaryPanel::new(context.symbol),
                theme,
            }),
        }
    }
}

impl Render for OrderflowPanelView {
    fn render(&mut self, _window: &mut Window, _cx: &mut Context<Self>) -> impl IntoElement {
        match self {
            Self::Footprint { panel, .. } => {
                GpuiPanel::view(&panel.panel, &panel.theme).into_any_element()
            }
            Self::Liquidity { panel, theme } => panel.view(theme).into_any_element(),
            Self::Chart { panel, theme } => panel.view(theme).into_any_element(),
            Self::Heatmap { panel, theme } => panel.view(theme).into_any_element(),
            Self::Summary { panel, theme } => panel.view(theme).into_any_element(),
        }
    }
}

fn format_number(value: f64) -> String {
    if value.is_finite() {
        format!("{value:.4}")
    } else {
        "--".to_owned()
    }
}
fn signed_number(value: f64) -> String {
    if value.is_finite() {
        format!("{value:+.2}")
    } else {
        "--".to_owned()
    }
}

/// Small conversion helper for consumers receiving an already-normalized liquidity frame.
pub fn liquidity_column(
    timestamp_ms: i64,
    last_price: f64,
    levels: impl IntoIterator<Item = (f64, f64, f64)>,
) -> LiquidityColumn {
    LiquidityColumn {
        timestamp_ms,
        last_price,
        levels: levels
            .into_iter()
            .map(|(price, bid, ask)| LiquidityLevel { price, bid, ask })
            .collect(),
    }
}
/// Short aliases matching the legacy registry vocabulary.
pub type LiquidityPanel = LiquidityHeatmapPanel;
pub type OrderflowPanel = OrderflowChartPanel;
pub type HeatmapPanel = MarketHeatmapPanel;

/// Convert a data-side print while retaining the explicit unknown-side boundary.
pub fn big_print(bar_time: i64, price: f64, size: f64, side: DataTradeSide) -> Option<BigPrint> {
    Some(BigPrint {
        bar_time,
        price,
        size,
        side: render_side(side)?,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn defaults_preserve_wave_one_orderflow_tokens() {
        assert_eq!(FootprintConfig::default().visible_bars, 48);
        assert_eq!(LiquidityHeatmapConfig::default().capacity, 600);
        assert_eq!(LiquidityHeatmapConfig::default().centered_ticks, 60);
        assert_eq!(OrderflowChartConfig::default().max_bubbles_per_bar, 3);
    }

    #[test]
    fn golden_fixture_contains_48_bars_and_footprint_cells() {
        let view = FootprintPanelView::fixture("AAPL", ThemeTokens::dark());
        assert_eq!(view.panel.snapshot().bars.len(), 48);
        let frame = view.panel.render_frame(&ThemeTokens::dark());
        let cells = frame
            .primitives
            .iter()
            .filter(|primitive| matches!(primitive, RenderPrimitive::FootprintCell { .. }))
            .count();
        assert!(cells > 4, "fixture must expose more than one footprint bar");
        assert!(
            cells > 100,
            "fixture should render the full visible footprint grid"
        );
        assert!(frame.primitives.iter().any(|primitive| {
            matches!(primitive, RenderPrimitive::FootprintCell { poc: true, .. })
        }));
    }

    #[test]
    fn incremental_footprint_updates_retain_view_state() {
        let mut panel = FootprintPanel::new("AAPL");
        panel.viewport_mut().offset = 7;
        panel.set_crosshair(Crosshair {
            visible: true,
            x: Some(12.0),
            y: Some(20.0),
            time: Some(1),
            price: Some(2.0),
            column_timestamp_ms: None,
        });
        let mut next = OrderflowSnapshot::empty("AAPL");
        next.sequence = 2;
        panel.update_snapshot(next);
        assert_eq!(panel.viewport().offset, 7);
        assert!(panel.crosshair().visible);
    }

    #[test]
    fn replay_stays_replay_and_uses_replay_color() {
        let fixture = DataStatus::fixture("fixture");
        assert_eq!(render_status(&fixture).kind, RenderStatusKind::Fixture);
        let replay = DataStatus::replay("kd-feed", 10, 4);
        let status = render_status(&replay);
        assert_eq!(status.kind, RenderStatusKind::Replay);
        let message = status.message.as_deref().unwrap();
        assert!(message.starts_with("REPLAY"));
        assert!(message.contains("source=kd-feed"));
        assert!(message.contains("clock=10"));
        assert!(message.contains("seq=4"));

        let theme = ThemeTokens::dark();
        let frame = render_liquidity_heatmap(
            &LiquidityHeatmapInput {
                columns: &[],
                last_price: 0.0,
                tick: 0.01,
                status: &status,
                sequence: replay.sequence,
            },
            &Viewport::new(320.0, 180.0),
            &Crosshair::default(),
            &theme,
            &HeatmapConfig::default(),
        );
        assert_eq!(frame.overlays[0].color, theme.states.replay);
        assert_ne!(frame.overlays[0].color, theme.states.fixture);
    }

    #[test]
    fn orderflow_mounts_keep_same_kind_instance_config_and_group_independent() {
        use katana_domain::{LinkGroup, MarketUniverse, PanelInstance};
        use std::collections::BTreeMap;

        let mount = |id: &str, group, symbol: &str, visible_bars: u64| PanelMountContext {
            panel: PanelInstance {
                id: id.to_owned(),
                r#type: "footprint".into(),
                container_id: format!("container-{id}"),
                group: Some(group),
                config: BTreeMap::from([("visibleBars".to_owned(), visible_bars.into())]),
            },
            symbol: symbol.to_owned(),
            universe: MarketUniverse::All,
            case_id: None,
            filters: BTreeMap::new(),
            theme: ThemeTokens::terminal(),
        };
        let first = orderflow_panel_mount(mount("footprint-a", LinkGroup::A, "AAPL", 24)).unwrap();
        let second = orderflow_panel_mount(mount("footprint-b", LinkGroup::B, "MSFT", 96)).unwrap();
        assert_eq!(first.context.panel.id, "footprint-a");
        assert_eq!(first.context.panel.group, Some(LinkGroup::A));
        assert_eq!(first.context.symbol, "AAPL");
        assert!(matches!(
            first.config,
            OrderflowPanelConfig::Footprint(FootprintConfig {
                visible_bars: 24,
                ..
            })
        ));
        assert_eq!(second.context.panel.id, "footprint-b");
        assert_eq!(second.context.panel.group, Some(LinkGroup::B));
        assert_eq!(second.context.symbol, "MSFT");
        assert!(matches!(
            second.config,
            OrderflowPanelConfig::Footprint(FootprintConfig {
                visible_bars: 96,
                ..
            })
        ));
    }
}
