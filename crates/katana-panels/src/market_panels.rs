//! Native market-panel composition for chart, DOM and tape surfaces.
//!
//! The state in this module is deliberately independent from the GPUI view tree.  Data updates
//! first pass through the panel state and render/data contracts; the [`Render`] implementations
//! only project the current snapshot into a compact GPUI element tree.  This keeps viewport,
//! crosshair, scroll and freeze state stable while a feed is publishing updates.

use gpui::{
    Context, InteractiveElement, IntoElement, ParentElement, Render, Styled, Window, div, px,
};
use gpui_component::{StyledExt as _, scroll::ScrollableElement};
use katana_data::{
    DataMode, DataStatus, OrderBook as DataOrderBook, QuoteState, TradeSide, TradeTick,
};
use katana_domain::{OrderIntent, OrderIntentKind, OrderSide, PanelConfig};
use katana_render::{
    CandleStyle, ChartCandle, ChartRenderer, ChartSeries, Crosshair, IndicatorSeries, RenderConfig,
    RenderFrame, RenderStatus, Viewport,
};
use katana_theme::ThemeTokens;
use std::cmp::Ordering;

use crate::PanelMountContext;

fn panel_color(_theme: &ThemeTokens, color: &str) -> gpui::Rgba {
    gpui::Rgba::try_from(color).unwrap_or_else(|_| gpui::rgb(0x2a2116))
}

pub const ORDER_BOOK_LEVELS: usize = 14;
pub const TAPE_DEFAULT_ROWS: usize = 44;

#[derive(Clone, Debug, PartialEq)]
pub enum MarketPanelConfig {
    Chart(PriceChartConfig),
    OrderBook(OrderBookPanelConfig),
    Tape(TapePanelConfig),
}

/// One-time, instance-local lane input retained by the native host.
#[derive(Clone, Debug, PartialEq)]
pub struct MarketPanelMount {
    pub context: PanelMountContext,
    pub config: MarketPanelConfig,
}

pub fn market_panel_mount(context: PanelMountContext) -> Option<MarketPanelMount> {
    let config = match context.panel.r#type.as_str() {
        "chart" => {
            MarketPanelConfig::Chart(PriceChartConfig::from_panel_config(&context.panel.config))
        }
        "orderbook" => MarketPanelConfig::OrderBook(OrderBookPanelConfig::from_panel_config(
            &context.panel.config,
        )),
        "tape" => MarketPanelConfig::Tape(TapePanelConfig::from_mount_context(&context)),
        _ => return None,
    };
    Some(MarketPanelMount { context, config })
}

/// A small, serializable chart configuration kept on each panel instance.
#[derive(Clone, Debug, PartialEq)]
pub struct PriceChartConfig {
    pub timeframe: String,
    pub candle_style: CandleStyle,
    pub render: RenderConfig,
}

impl Default for PriceChartConfig {
    fn default() -> Self {
        Self {
            timeframe: "1D".to_owned(),
            candle_style: CandleStyle::Solid,
            render: RenderConfig::default(),
        }
    }
}

impl PriceChartConfig {
    pub fn from_panel_config(config: &PanelConfig) -> Self {
        let mut next = Self::default();
        if let Some(timeframe) = config
            .get("timeframe")
            .and_then(|value| value.as_str())
            .filter(|value| !value.is_empty())
        {
            next.timeframe = timeframe.to_owned();
        }
        next.candle_style = match config.get("candleStyle").and_then(|value| value.as_str()) {
            Some("hollow") => CandleStyle::Hollow,
            _ => CandleStyle::Solid,
        };
        next
    }
}

/// Values displayed above a chart.  Keeping this projection in panel state makes the quote strip
/// available to both GPUI and non-window tests without requiring a second quote contract.
#[derive(Clone, Debug, PartialEq)]
pub struct QuoteStrip {
    pub symbol: String,
    pub name: String,
    pub price: f64,
    pub change: f64,
    pub change_pct: f64,
    pub open: f64,
    pub high: f64,
    pub low: f64,
    pub prev_close: f64,
    pub volume: f64,
    pub status: DataStatus,
}

impl From<&QuoteState> for QuoteStrip {
    fn from(quote: &QuoteState) -> Self {
        let change = quote.price - quote.prev_close;
        let change_pct = if quote.prev_close == 0.0 {
            0.0
        } else {
            change / quote.prev_close * 100.0
        };
        Self {
            symbol: quote.symbol.clone(),
            name: quote.name.clone(),
            price: quote.price,
            change,
            change_pct,
            open: quote.open,
            high: quote.high,
            low: quote.low,
            prev_close: quote.prev_close,
            volume: quote.volume,
            status: quote.status.clone(),
        }
    }
}

fn render_status(status: &DataStatus) -> RenderStatus {
    let mut result = match status.mode {
        DataMode::Live => RenderStatus::live(),
        DataMode::Stale => RenderStatus::stale("market data is stale"),
        DataMode::Fixture => RenderStatus::fixture(),
        DataMode::Replay => {
            let mut replay = RenderStatus::replay();
            let mut details = vec!["REPLAY".to_owned()];
            if !status.source.is_empty() {
                details.push(format!("source={}", status.source));
            }
            if let Some(observed_at_ms) = status.observed_at_ms {
                details.push(format!("clock={observed_at_ms}"));
            }
            details.push(format!("seq={}", status.sequence));
            replay.message = Some(details.join(" · "));
            replay
        }
        DataMode::Partial => RenderStatus::partial("partial market data"),
        DataMode::Error => RenderStatus::error(
            status
                .error
                .clone()
                .unwrap_or_else(|| "market data error".to_owned()),
        ),
    };
    result.observed_at_ms = status.observed_at_ms;
    result
}

fn fixture_candles(price: f64, prev_close: f64) -> Vec<ChartCandle> {
    (0..36)
        .map(|index| {
            let drift = (index as f64 - 18.0) * 0.07;
            let close = prev_close + drift + ((index % 5) as f64 - 2.0) * 0.18;
            let open = close - if index % 3 == 0 { 0.42 } else { -0.26 };
            ChartCandle {
                time: 1_724_000_000 + index * 900,
                open,
                high: open.max(close) + 0.32,
                low: open.min(close) - 0.28,
                close: if index == 35 { price } else { close },
                volume: 8_000.0 + (index * 733) as f64,
            }
        })
        .collect()
}

/// Stateful price chart panel.  `set_series` is the full symbol/timeframe boundary while quote
/// updates use the incremental renderer path and therefore retain viewport and crosshair state.
pub struct PriceChartPanel {
    symbol: String,
    quote: QuoteStrip,
    theme: ThemeTokens,
    config: PriceChartConfig,
    renderer: ChartRenderer,
}

impl PriceChartPanel {
    pub fn new(quote: QuoteState, theme: ThemeTokens) -> Self {
        let symbol = quote.symbol.clone();
        let config = PriceChartConfig::default();
        let mut renderer = ChartRenderer::new("chart", config.render.clone());
        renderer.set_series(ChartSeries {
            symbol: symbol.clone(),
            timeframe: config.timeframe.clone(),
            candles: fixture_candles(quote.price, quote.prev_close),
            indicators: Vec::new(),
            candle_style: config.candle_style,
            tick_hint: Some((quote.high - quote.low).max(0.01) / 8.0),
            status: render_status(&quote.status),
            sequence: 1,
        });
        Self {
            symbol,
            quote: QuoteStrip::from(&quote),
            theme,
            renderer,
            config,
        }
    }

    pub fn with_fixture(quote: QuoteState, theme: ThemeTokens) -> Self {
        Self::new(quote, theme)
    }

    pub fn with_config(quote: QuoteState, theme: ThemeTokens, config: PriceChartConfig) -> Self {
        let symbol = quote.symbol.clone();
        let mut renderer = ChartRenderer::new("chart", config.render.clone());
        renderer.set_series(ChartSeries {
            symbol: symbol.clone(),
            timeframe: config.timeframe.clone(),
            candles: fixture_candles(quote.price, quote.prev_close),
            indicators: Vec::new(),
            candle_style: config.candle_style,
            tick_hint: None,
            status: render_status(&quote.status),
            sequence: 1,
        });
        Self {
            symbol,
            quote: QuoteStrip::from(&quote),
            theme,
            renderer,
            config,
        }
    }

    pub fn symbol(&self) -> &str {
        &self.symbol
    }

    pub fn quote_strip(&self) -> &QuoteStrip {
        &self.quote
    }

    pub fn config(&self) -> &PriceChartConfig {
        &self.config
    }

    pub fn set_theme(&mut self, theme: ThemeTokens) {
        self.theme = theme;
    }

    /// Full symbol/timeframe load.  The renderer intentionally resets the viewport and crosshair
    /// only here, matching the chart adapter's full-load semantics.
    pub fn set_series(&mut self, series: ChartSeries) {
        self.symbol = series.symbol.clone();
        self.config.timeframe = series.timeframe.clone();
        self.config.candle_style = series.candle_style;
        self.renderer.set_series(series);
    }

    /// Same identity refresh.  This updates candles/indicators but leaves view state untouched.
    pub fn update_series(&mut self, series: ChartSeries) {
        self.symbol = series.symbol.clone();
        self.config.timeframe = series.timeframe.clone();
        self.config.candle_style = series.candle_style;
        self.renderer.update_series(series);
    }

    /// A quote tick changes only the last candle and the quote strip; it never replaces the series.
    pub fn update_quote(&mut self, quote: QuoteState) {
        if quote.symbol != self.symbol {
            self.quote = QuoteStrip::from(&quote);
            return;
        }
        self.quote = QuoteStrip::from(&quote);
        self.renderer.update_quote(quote.price, Some(quote.volume));
        self.renderer.set_status(render_status(&quote.status));
    }

    pub fn apply_quote_tick(&mut self, quote: QuoteState) {
        self.update_quote(quote);
    }

    pub fn update_quote_tick(&mut self, quote: &QuoteState) {
        self.update_quote(quote.clone());
    }

    pub fn upsert_indicator(&mut self, indicator: IndicatorSeries) {
        self.renderer.upsert_indicator(indicator);
    }

    pub fn set_candle_style(&mut self, style: CandleStyle) {
        self.config.candle_style = style;
        self.renderer.set_candle_style(style);
    }

    pub fn set_viewport(&mut self, viewport: Viewport) {
        *self.renderer.viewport_mut() = viewport;
    }

    pub fn viewport(&self) -> &Viewport {
        self.renderer.viewport()
    }

    pub fn zoom_at(&mut self, factor: f32, anchor_x: f32) {
        let total = self.renderer.series().candles.len();
        self.renderer
            .viewport_mut()
            .zoom_at(factor, anchor_x, total, &self.config.render);
    }

    pub fn pan_bars(&mut self, delta: isize) {
        let total = self.renderer.series().candles.len();
        self.renderer.viewport_mut().pan_bars(delta, total);
    }

    pub fn set_crosshair(&mut self, crosshair: Crosshair) {
        self.renderer.set_crosshair(crosshair);
    }

    pub fn clear_crosshair(&mut self) {
        self.renderer.clear_crosshair();
    }

    pub fn crosshair(&self) -> &Crosshair {
        self.renderer.crosshair()
    }

    pub fn render_frame(&self) -> RenderFrame {
        self.renderer.render(&self.theme)
    }

    pub fn series(&self) -> &ChartSeries {
        self.renderer.series()
    }
}

impl Render for PriceChartPanel {
    fn render(&mut self, _window: &mut Window, _cx: &mut Context<Self>) -> impl IntoElement {
        let up = self.quote.change >= 0.0;
        let accent = if up {
            panel_color(&self.theme, &self.theme.colors.primary)
        } else {
            panel_color(&self.theme, &self.theme.colors.error)
        };
        let muted = panel_color(&self.theme, &self.theme.colors.foreground_muted);
        let surface = panel_color(&self.theme, &self.theme.colors.surface_container_low);
        let grid_color = panel_color(&self.theme, &self.theme.colors.outline_variant);
        let mut grid = div().v_flex().h(px(98.0)).justify_between().px(px(8.0));
        for label in ["229.50", "229.00", "228.50", "228.00", "227.50"] {
            grid = grid.child(
                div()
                    .h(px(1.0))
                    .w_full()
                    .bg(grid_color)
                    .child(div().text_xs().text_color(muted).child(label)),
            );
        }
        let mut candles = div()
            .flex()
            .h(px(108.0))
            .w_full()
            .items_end()
            .justify_between()
            .gap(px(2.0))
            .px(px(8.0))
            .bg(surface);
        let mut volumes = div()
            .flex()
            .h(px(30.0))
            .w_full()
            .items_end()
            .justify_between()
            .gap(px(2.0))
            .px(px(8.0))
            .border_t_1()
            .border_color(grid_color);
        for (index, candle) in self.series().candles.iter().enumerate() {
            let rising = candle.close >= candle.open;
            let color = if rising {
                panel_color(&self.theme, &self.theme.terminal.up)
            } else {
                panel_color(&self.theme, &self.theme.terminal.down)
            };
            let y_offset = ((230.0 - candle.close) * 15.0).clamp(2.0, 74.0) as f32;
            let body = ((candle.close - candle.open).abs() * 110.0).clamp(4.0, 46.0) as f32;
            let wick = ((candle.high - candle.low) * 28.0).clamp(16.0, 100.0) as f32;
            candles = candles.child(
                div()
                    .id(("candle", index))
                    .flex()
                    .flex_col()
                    .items_center()
                    .justify_start()
                    .pt(px(y_offset))
                    .h(px(104.0))
                    .w(px(8.0))
                    .child(div().w(px(1.0)).h(px(wick)).bg(color))
                    .child(
                        div()
                            .w(px(7.0))
                            .h(px(body))
                            .bg(color)
                            .border_1()
                            .border_color(color),
                    ),
            );
            let volume_height = (candle.volume / 1_000.0).sqrt().clamp(4.0, 26.0) as f32;
            volumes = volumes.child(
                div()
                    .w(px(7.0))
                    .h(px(volume_height))
                    .bg(color)
                    .opacity(0.55),
            );
        }
        let chart_plot = div()
            .v_flex()
            .h(px(238.0))
            .child(grid)
            .child(candles)
            .child(volumes);
        div()
            .v_flex()
            .size_full()
            .bg(surface)
            .text_color(panel_color(&self.theme, &self.theme.colors.foreground))
            .child(
                div()
                    .h(px(28.0))
                    .px(px(8.0))
                    .items_center()
                    .justify_between()
                    .border_b_1()
                    .border_color(panel_color(&self.theme, &self.theme.colors.outline_variant))
                    .child(format!("{} · {}", self.quote.symbol, self.config.timeframe))
                    .child(div().text_color(muted).child("NASDAQ · K线")),
            )
            .child(
                div()
                    .h(px(42.0))
                    .px(px(8.0))
                    .items_center()
                    .gap(px(12.0))
                    .child(
                        div()
                            .text_xl()
                            .text_color(accent)
                            .child(format!("{:.2}", self.quote.price)),
                    )
                    .child(
                        div()
                            .text_color(accent)
                            .child(format!("{:+.2}%", self.quote.change_pct)),
                    )
                    .child(div().text_xs().text_color(muted).child(format!(
                        "{} · {} · K线",
                        self.quote.symbol, self.config.timeframe
                    ))),
            )
            .child(
                div()
                    .h(px(24.0))
                    .px(px(8.0))
                    .items_center()
                    .justify_between()
                    .text_xs()
                    .text_color(muted)
                    .child(format!(
                        "开盘 {:.2}  最高 {:.2}  最低 {:.2}  昨收 {:.2}",
                        self.quote.open, self.quote.high, self.quote.low, self.quote.prev_close
                    ))
                    .child(format!(
                        "成交量 {:.1}M · {}",
                        self.quote.volume / 1_000_000.0,
                        self.quote.status.source
                    )),
            )
            .child(chart_plot)
            .child(
                div()
                    .h(px(22.0))
                    .px(px(8.0))
                    .items_center()
                    .gap(px(14.0))
                    .text_xs()
                    .text_color(muted)
                    .child("1m")
                    .child("5m")
                    .child("15m")
                    .child(div().text_color(accent).child("1D"))
                    .child("1W"),
            )
    }
}

/// A DOM side in display order.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum BookSide {
    Ask,
    Bid,
}

#[derive(Clone, Debug, PartialEq)]
pub struct OrderBookRow {
    pub side: BookSide,
    pub level: usize,
    pub price: f64,
    pub quantity: f64,
    pub depth_ratio: f64,
    pub is_best: bool,
}

#[derive(Clone, Debug, PartialEq)]
pub struct OrderBookSummary {
    pub best_bid: Option<f64>,
    pub best_ask: Option<f64>,
    pub spread: Option<f64>,
    pub current_trade: Option<f64>,
    pub imbalance: f64,
}

#[derive(Clone, Debug, PartialEq)]
pub enum MarketPanelIntent {
    SelectSymbol { symbol: String },
    RequestOrder { intent: OrderIntent },
    RequestCancel { intent: OrderIntent },
}

#[derive(Clone, Debug, PartialEq)]
pub struct OrderBookPanelConfig {
    pub levels: usize,
    pub auto_center: bool,
}

impl Default for OrderBookPanelConfig {
    fn default() -> Self {
        Self {
            levels: ORDER_BOOK_LEVELS,
            auto_center: true,
        }
    }
}

impl OrderBookPanelConfig {
    pub fn from_panel_config(config: &PanelConfig) -> Self {
        let base = Self::default();
        Self {
            levels: config
                .get("levels")
                .and_then(|value| value.as_u64())
                .and_then(|value| usize::try_from(value).ok())
                .unwrap_or(base.levels)
                .clamp(1, 100),
            auto_center: config
                .get("autoCenter")
                .and_then(|value| value.as_bool())
                .unwrap_or(base.auto_center),
        }
    }
}

/// Dense 14-level DOM panel.  It stores only market snapshots and emits order requests; it never
/// evaluates RiskGate or performs an order side effect itself.
pub struct OrderBookPanel {
    symbol: String,
    book: DataOrderBook,
    quote: Option<QuoteStrip>,
    theme: ThemeTokens,
    config: OrderBookPanelConfig,
    selected_price: Option<f64>,
    center_price: Option<f64>,
    sequence: u64,
}

impl OrderBookPanel {
    pub fn new(book: DataOrderBook, theme: ThemeTokens) -> Self {
        let symbol = book.symbol.clone();
        Self {
            symbol,
            book,
            quote: None,
            theme,
            config: OrderBookPanelConfig::default(),
            selected_price: None,
            center_price: None,
            sequence: 0,
        }
    }

    pub fn with_config(
        book: DataOrderBook,
        theme: ThemeTokens,
        config: OrderBookPanelConfig,
    ) -> Self {
        let mut panel = Self::new(book, theme);
        panel.config = config;
        panel
    }

    pub fn symbol(&self) -> &str {
        &self.symbol
    }

    pub fn status(&self) -> &DataStatus {
        &self.book.status
    }

    pub fn refresh_status(&mut self, now_ms: i64) {
        self.book.status.stale_if_expired(now_ms);
    }

    pub fn config(&self) -> &OrderBookPanelConfig {
        &self.config
    }

    pub fn set_theme(&mut self, theme: ThemeTokens) {
        self.theme = theme;
    }

    /// Replace a DOM snapshot without resetting selected row or center anchor.
    pub fn update_order_book(&mut self, book: DataOrderBook) {
        if book.symbol != self.symbol {
            self.selected_price = None;
            self.center_price = None;
            self.symbol = book.symbol.clone();
        }
        self.book = book;
        self.sequence = self.sequence.saturating_add(1);
    }

    pub fn update(&mut self, book: DataOrderBook) {
        self.update_order_book(book);
    }

    pub fn update_quote(&mut self, quote: QuoteState) {
        if quote.symbol == self.symbol {
            self.quote = Some(QuoteStrip::from(&quote));
            if self.config.auto_center && self.center_price.is_none() {
                self.center_price = Some(quote.price);
            }
        }
    }

    pub fn select_price(&mut self, price: Option<f64>) {
        self.selected_price = price;
    }

    pub fn selected_price(&self) -> Option<f64> {
        self.selected_price
    }

    pub fn set_center_price(&mut self, price: Option<f64>) {
        self.center_price = price;
    }

    pub fn center_price(&self) -> Option<f64> {
        self.center_price
    }

    pub fn rows(&self) -> Vec<OrderBookRow> {
        let levels = self.config.levels.min(ORDER_BOOK_LEVELS);
        let mut asks = self.book.asks.clone();
        let mut bids = self.book.bids.clone();
        asks.sort_by(|a, b| a.price.partial_cmp(&b.price).unwrap_or(Ordering::Equal));
        bids.sort_by(|a, b| b.price.partial_cmp(&a.price).unwrap_or(Ordering::Equal));
        asks.truncate(levels);
        bids.truncate(levels);
        if levels > 0 {
            let ask_anchor = asks.last().map(|level| level.price).unwrap_or(0.0);
            while asks.len() < levels {
                let price = asks
                    .last()
                    .map(|level| level.price + 1.0)
                    .unwrap_or(ask_anchor);
                asks.push(katana_data::OrderBookLevel {
                    price,
                    quantity: 0.0,
                });
            }
            let bid_anchor = bids.last().map(|level| level.price).unwrap_or(0.0);
            while bids.len() < levels {
                let price = bids
                    .last()
                    .map(|level| level.price - 1.0)
                    .unwrap_or(bid_anchor);
                bids.push(katana_data::OrderBookLevel {
                    price,
                    quantity: 0.0,
                });
            }
        }
        let max_ask = asks
            .iter()
            .map(|level| level.quantity)
            .fold(0.0_f64, f64::max)
            .max(1.0);
        let max_bid = bids
            .iter()
            .map(|level| level.quantity)
            .fold(0.0_f64, f64::max)
            .max(1.0);
        let mut rows = asks
            .into_iter()
            .rev()
            .enumerate()
            .map(|(level, row)| OrderBookRow {
                side: BookSide::Ask,
                level,
                price: row.price,
                quantity: row.quantity,
                depth_ratio: row.quantity / max_ask,
                is_best: level + 1 == levels,
            })
            .collect::<Vec<_>>();
        rows.extend(
            bids.into_iter()
                .enumerate()
                .map(|(level, row)| OrderBookRow {
                    side: BookSide::Bid,
                    level,
                    price: row.price,
                    quantity: row.quantity,
                    depth_ratio: row.quantity / max_bid,
                    is_best: level == 0,
                }),
        );
        rows
    }

    pub fn summary(&self) -> OrderBookSummary {
        let best_bid = self
            .book
            .bids
            .iter()
            .map(|level| level.price)
            .filter(|price| price.is_finite())
            .max_by(|a, b| a.partial_cmp(b).unwrap_or(Ordering::Equal));
        let best_ask = self
            .book
            .asks
            .iter()
            .map(|level| level.price)
            .filter(|price| price.is_finite())
            .min_by(|a, b| a.partial_cmp(b).unwrap_or(Ordering::Equal));
        let bid_qty: f64 = self
            .book
            .bids
            .iter()
            .map(|level| level.quantity.max(0.0))
            .sum();
        let ask_qty: f64 = self
            .book
            .asks
            .iter()
            .map(|level| level.quantity.max(0.0))
            .sum();
        let total = bid_qty + ask_qty;
        OrderBookSummary {
            best_bid,
            best_ask,
            spread: best_bid.zip(best_ask).map(|(bid, ask)| ask - bid),
            current_trade: self.quote.as_ref().map(|quote| quote.price),
            imbalance: if total > 0.0 { bid_qty / total } else { 0.5 },
        }
    }

    /// Returns a request only.  RiskGate and the transport boundary remain above this module.
    pub fn request_limit_order(
        &self,
        side: OrderSide,
        price: f64,
        quantity: f64,
    ) -> MarketPanelIntent {
        MarketPanelIntent::RequestOrder {
            intent: OrderIntent {
                kind: OrderIntentKind::Limit,
                symbol: self.symbol.clone(),
                side: Some(side),
                qty: Some(quantity),
                price: Some(price),
                reduce_only: false,
                post_only: false,
                confirm_token: None,
            },
        }
    }

    pub fn request_cancel_all(&self) -> MarketPanelIntent {
        MarketPanelIntent::RequestCancel {
            intent: OrderIntent {
                kind: OrderIntentKind::CancelAll,
                symbol: self.symbol.clone(),
                side: None,
                qty: None,
                price: None,
                reduce_only: false,
                post_only: false,
                confirm_token: None,
            },
        }
    }

    pub fn select_symbol_intent(&self, symbol: impl Into<String>) -> MarketPanelIntent {
        MarketPanelIntent::SelectSymbol {
            symbol: symbol.into(),
        }
    }

    pub fn render_frame(&self) -> RenderFrame {
        let status = render_status(&self.book.status);
        let viewport = Viewport::new(0.0, 0.0);
        RenderFrame::new("orderbook", viewport, self.sequence, status)
    }
}

impl Render for OrderBookPanel {
    fn render(&mut self, _window: &mut Window, _cx: &mut Context<Self>) -> impl IntoElement {
        let summary = self.summary();
        let ask = panel_color(&self.theme, &self.theme.terminal.down);
        let bid = panel_color(&self.theme, &self.theme.terminal.up);
        let muted = panel_color(&self.theme, &self.theme.colors.foreground_muted);
        let mut ladder = div().v_flex().flex_grow().overflow_y_scrollbar();
        for row in self.rows() {
            let color = if row.side == BookSide::Ask { ask } else { bid };
            let side = if row.side == BookSide::Ask { "A" } else { "B" };
            ladder = ladder.child(
                div()
                    .h(px(20.0))
                    .flex_shrink_0()
                    .w_full()
                    .px(px(6.0))
                    .items_center()
                    .gap(px(4.0))
                    .text_xs()
                    .whitespace_nowrap()
                    .child(
                        div()
                            .w(px(12.0))
                            .flex_shrink_0()
                            .text_color(color)
                            .child(side),
                    )
                    .child(
                        div()
                            .w(px(62.0))
                            .flex_shrink_0()
                            .text_color(if row.is_best { color } else { muted })
                            .child(format!("{:.2}", row.price)),
                    )
                    .child(
                        div()
                            .w(px(44.0))
                            .flex_shrink_0()
                            .text_color(color)
                            .child(format!("{:.0}", row.quantity)),
                    )
                    .child(
                        div()
                            .flex_grow()
                            .h(px(9.0))
                            .bg(color)
                            .opacity(row.depth_ratio as f32 * 0.55 + 0.08),
                    ),
            );
        }
        div()
            .v_flex()
            .size_full()
            .overflow_hidden()
            .bg(panel_color(&self.theme, &self.theme.colors.surface))
            .text_color(panel_color(&self.theme, &self.theme.colors.foreground))
            .child(
                div()
                    .h(px(28.0))
                    .flex_shrink_0()
                    .w_full()
                    .px(px(8.0))
                    .items_center()
                    .justify_between()
                    .border_b_1()
                    .border_color(panel_color(&self.theme, &self.theme.colors.outline_variant))
                    .child(format!("DOM · {} · 14×2", self.symbol))
                    .child(div().text_color(bid).child("PAPER / FIXTURE")),
            )
            .child(
                div()
                    .h(px(26.0))
                    .flex_shrink_0()
                    .w_full()
                    .px(px(8.0))
                    .items_center()
                    .text_xs()
                    .whitespace_nowrap()
                    .text_color(muted)
                    .child(format!(
                        "BID {:.2}  ASK {:.2}  SPREAD {:.2}  IMB {:.0}%",
                        summary.best_bid.unwrap_or_default(),
                        summary.best_ask.unwrap_or_default(),
                        summary.spread.unwrap_or_default(),
                        summary.imbalance * 100.0
                    )),
            )
            .child(ladder)
            .child(
                div()
                    .h(px(28.0))
                    .flex_shrink_0()
                    .w_full()
                    .px(px(6.0))
                    .items_center()
                    .gap(px(6.0))
                    .child(div().flex_grow().bg(bid).child("BUY"))
                    .child(div().flex_grow().bg(ask).child("SELL")),
            )
    }
}

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum TapeDirection {
    Buy,
    Sell,
    Neutral,
}
#[derive(Clone, Debug, PartialEq)]
pub struct TapeRow {
    pub tick: TradeTick,
    pub direction: TapeDirection,
    /// 0 = ordinary, 1..3 = progressively larger size tiers.
    pub size_tier: u8,
    pub tick_direction: i8,
}

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum TapeSpeedLevel {
    Calm,
    Active,
    Fast,
    Burst,
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct TapeSpeedSummary {
    pub per_second: f64,
    pub level: TapeSpeedLevel,
}

#[derive(Clone, Debug, PartialEq)]
pub struct TapePanelConfig {
    pub max_rows: usize,
    pub row_height_px: f32,
    pub aggregate: bool,
    pub large_trade_threshold: f64,
    pub speed_window_ms: u64,
    pub speed_level_thresholds: [f64; 3],
}

impl Default for TapePanelConfig {
    fn default() -> Self {
        Self {
            max_rows: TAPE_DEFAULT_ROWS,
            row_height_px: 22.0,
            aggregate: false,
            large_trade_threshold: 100.0,
            speed_window_ms: 2_000,
            speed_level_thresholds: [1.0, 5.0, 12.0],
        }
    }
}

impl TapePanelConfig {
    pub fn from_theme(theme: &ThemeTokens) -> Self {
        Self {
            max_rows: theme.interaction.visibility.max_tape_rows as usize,
            row_height_px: theme.interaction.tape.row_height_px,
            aggregate: theme.interaction.tape.aggregation_enabled,
            large_trade_threshold: theme.interaction.tape.large_trade_threshold as f64,
            speed_window_ms: theme.interaction.tape.speed_window_ms as u64,
            speed_level_thresholds: theme
                .interaction
                .tape
                .speed_level_thresholds
                .map(|value| value as f64),
        }
    }

    pub fn from_mount_context(context: &PanelMountContext) -> Self {
        let mut config = Self::from_theme(&context.theme);
        if let Some(max_rows) = context
            .panel
            .config
            .get("maxRows")
            .and_then(|value| value.as_u64())
            .and_then(|value| usize::try_from(value).ok())
        {
            config.max_rows = max_rows.clamp(1, 10_000);
        }
        if let Some(aggregate) = context
            .panel
            .config
            .get("aggregate")
            .and_then(|value| value.as_bool())
        {
            config.aggregate = aggregate;
        }
        if let Some(threshold) = context
            .panel
            .config
            .get("largeTradeThreshold")
            .and_then(|value| value.as_f64())
            .filter(|value| value.is_finite())
        {
            config.large_trade_threshold = threshold.max(0.0);
        }
        config
    }
}

/// Virtualized tape state.  The backing deque is capped, and updates never mutate the scroll
/// anchor.  Freeze intentionally counts pending ticks and drops the backlog on unfreeze.
pub struct TapePanel {
    symbol: String,
    ticks: Vec<TradeTick>,
    status: DataStatus,
    theme: ThemeTokens,
    config: TapePanelConfig,
    frozen: bool,
    pending_count: usize,
    scroll_offset: usize,
    sequence: u64,
    speed_samples: Vec<(i64, usize)>,
}
impl TapePanel {
    pub fn new(symbol: impl Into<String>, theme: ThemeTokens) -> Self {
        let symbol = symbol.into();
        let config = TapePanelConfig::from_theme(&theme);
        Self {
            symbol: symbol.clone(),
            ticks: Vec::new(),
            status: DataStatus::fixture(format!("{symbol}:tape")),
            theme,
            config,
            frozen: false,
            pending_count: 0,
            scroll_offset: 0,
            sequence: 0,
            speed_samples: Vec::new(),
        }
    }

    pub fn with_config(
        symbol: impl Into<String>,
        theme: ThemeTokens,
        config: TapePanelConfig,
    ) -> Self {
        let mut panel = Self::new(symbol, theme);
        panel.config = config;
        panel
    }

    pub fn symbol(&self) -> &str {
        &self.symbol
    }

    pub fn status(&self) -> &DataStatus {
        &self.status
    }

    pub fn refresh_status(&mut self, now_ms: i64) {
        self.status.stale_if_expired(now_ms);
    }

    pub fn config(&self) -> &TapePanelConfig {
        &self.config
    }

    pub fn set_theme(&mut self, theme: ThemeTokens) {
        self.theme = theme;
    }

    pub fn set_symbol(&mut self, symbol: impl Into<String>) {
        self.symbol = symbol.into();
        self.ticks.clear();
        self.status = DataStatus::fixture(format!("{}:tape", self.symbol));
        self.pending_count = 0;
        self.scroll_offset = 0;
        self.speed_samples.clear();
    }

    pub fn is_frozen(&self) -> bool {
        self.frozen
    }

    pub fn pending_count(&self) -> usize {
        self.pending_count
    }

    pub fn set_frozen(&mut self, frozen: bool) {
        if self.frozen && !frozen {
            self.pending_count = 0;
        }
        self.frozen = frozen;
    }

    pub fn toggle_freeze(&mut self) {
        self.set_frozen(!self.frozen);
    }

    pub fn set_scroll_offset(&mut self, offset: usize) {
        self.scroll_offset = offset;
    }

    pub fn scroll_offset(&self) -> usize {
        self.scroll_offset
    }

    pub fn update_tick(&mut self, tick: TradeTick) {
        let now = if tick.timestamp_ms > 0 {
            tick.timestamp_ms
        } else {
            self.speed_samples
                .last()
                .map(|sample| sample.0 + 1)
                .unwrap_or(0)
        };
        self.update_ticks_at(now, std::slice::from_ref(&tick));
    }

    pub fn update_ticks(&mut self, ticks: impl IntoIterator<Item = TradeTick>) {
        let ticks = ticks.into_iter().collect::<Vec<_>>();
        let now = ticks
            .iter()
            .map(|tick| tick.timestamp_ms)
            .filter(|time| *time > 0)
            .max()
            .unwrap_or_else(|| {
                self.speed_samples
                    .last()
                    .map(|sample| sample.0 + 1)
                    .unwrap_or(0)
            });
        self.update_ticks_at(now, &ticks);
    }

    pub fn update_ticks_at(&mut self, now_ms: i64, ticks: &[TradeTick]) {
        let accepted = ticks
            .iter()
            .filter(|tick| tick.symbol == self.symbol)
            .cloned()
            .collect::<Vec<_>>();
        if accepted.is_empty() {
            return;
        }
        self.status = accepted
            .last()
            .map(|tick| tick.status.clone())
            .unwrap_or_else(|| self.status.clone());
        self.sequence = self.sequence.saturating_add(accepted.len() as u64);
        self.speed_samples.push((now_ms, accepted.len()));
        let cutoff = now_ms.saturating_sub(self.config.speed_window_ms as i64);
        self.speed_samples.retain(|(time, _)| *time >= cutoff);
        if self.frozen {
            self.pending_count = self.pending_count.saturating_add(accepted.len());
            return;
        }
        self.ticks.extend(accepted);
        self.ticks
            .sort_by(|a, b| tick_sort_key(b).cmp(&tick_sort_key(a)));
        self.ticks.truncate(self.config.max_rows.max(1));
    }

    pub fn rows(&self) -> Vec<TapeRow> {
        let mut previous_price = None;
        self.ticks
            .iter()
            .map(|tick| {
                let direction = match tick.side {
                    TradeSide::Buy => TapeDirection::Buy,
                    TradeSide::Sell => TapeDirection::Sell,
                    TradeSide::Unknown => TapeDirection::Neutral,
                };
                let tick_direction = previous_price.map_or(0, |previous: f64| {
                    if tick.price > previous {
                        1
                    } else if tick.price < previous {
                        -1
                    } else {
                        0
                    }
                });
                previous_price = Some(tick.price);
                TapeRow {
                    tick: tick.clone(),
                    direction,
                    size_tier: self.size_tier(tick.quantity),
                    tick_direction,
                }
            })
            .collect()
    }

    /// Returns only the visible slice and never changes the scroll anchor.
    pub fn visible_rows(&self, capacity: usize) -> Vec<TapeRow> {
        self.rows()
            .into_iter()
            .skip(self.scroll_offset)
            .take(capacity)
            .collect()
    }

    pub fn speed_summary(&self, now_ms: i64) -> TapeSpeedSummary {
        let cutoff = now_ms.saturating_sub(self.config.speed_window_ms as i64);
        let count: usize = self
            .speed_samples
            .iter()
            .filter(|(time, _)| *time >= cutoff)
            .map(|(_, count)| *count)
            .sum();
        let seconds = (self.config.speed_window_ms as f64 / 1_000.0).max(0.001);
        let per_second = count as f64 / seconds;
        let level = if per_second >= self.config.speed_level_thresholds[2] {
            TapeSpeedLevel::Burst
        } else if per_second >= self.config.speed_level_thresholds[1] {
            TapeSpeedLevel::Fast
        } else if per_second >= self.config.speed_level_thresholds[0] {
            TapeSpeedLevel::Active
        } else {
            TapeSpeedLevel::Calm
        };
        TapeSpeedSummary { per_second, level }
    }

    pub fn size_tier(&self, quantity: f64) -> u8 {
        let base = self.config.large_trade_threshold;
        if base <= 0.0 || quantity < base {
            0
        } else if quantity < base * 2.0 {
            1
        } else if quantity < base * 4.0 {
            2
        } else {
            3
        }
    }

    pub fn render_frame(&self) -> RenderFrame {
        RenderFrame::new(
            "tape",
            Viewport::new(0.0, self.config.row_height_px * self.config.max_rows as f32),
            self.sequence,
            render_status(&self.status),
        )
    }
}

fn tick_sort_key(tick: &TradeTick) -> (i64, &str) {
    if tick.timestamp_ms > 0 {
        (tick.timestamp_ms, "")
    } else {
        let mut parts = tick.time.split(':');
        let h = parts
            .next()
            .and_then(|value| value.parse::<i64>().ok())
            .unwrap_or(0);
        let m = parts
            .next()
            .and_then(|value| value.parse::<i64>().ok())
            .unwrap_or(0);
        let s = parts
            .next()
            .and_then(|value| value.parse::<i64>().ok())
            .unwrap_or(0);
        (h * 3_600_000 + m * 60_000 + s * 1_000, tick.time.as_str())
    }
}

impl Render for TapePanel {
    fn render(&mut self, _window: &mut Window, _cx: &mut Context<Self>) -> impl IntoElement {
        let now = self
            .speed_samples
            .last()
            .map(|sample| sample.0)
            .unwrap_or(0);
        let speed = self.speed_summary(now);
        let buy = panel_color(&self.theme, &self.theme.terminal.up);
        let sell = panel_color(&self.theme, &self.theme.terminal.down);
        let muted = panel_color(&self.theme, &self.theme.colors.foreground_muted);
        let mut rows = div().v_flex().flex_grow().overflow_y_scrollbar();
        for row in self.visible_rows(44) {
            let color = match row.direction {
                TapeDirection::Buy => buy,
                TapeDirection::Sell => sell,
                TapeDirection::Neutral => muted,
            };
            rows = rows.child(
                div()
                    .h(px(self.config.row_height_px.max(20.0)))
                    .flex_shrink_0()
                    .w_full()
                    .px(px(5.0))
                    .items_center()
                    .gap(px(4.0))
                    .text_xs()
                    .whitespace_nowrap()
                    .child(
                        div()
                            .w(px(45.0))
                            .flex_shrink_0()
                            .text_color(muted)
                            .child(row.tick.time),
                    )
                    .child(div().w(px(12.0)).flex_shrink_0().text_color(color).child(
                        if row.tick_direction > 0 {
                            "↑"
                        } else if row.tick_direction < 0 {
                            "↓"
                        } else {
                            "·"
                        },
                    ))
                    .child(
                        div()
                            .w(px(58.0))
                            .flex_shrink_0()
                            .text_color(color)
                            .child(format!("{:.2}", row.tick.price)),
                    )
                    .child(
                        div()
                            .w(px(45.0))
                            .flex_shrink_0()
                            .text_color(color)
                            .child(format!("{:.0}", row.tick.quantity)),
                    )
                    .child(
                        div()
                            .flex_grow()
                            .whitespace_nowrap()
                            .text_color(color)
                            .child(if row.size_tier >= 2 { "● LARGE" } else { "" }),
                    ),
            );
        }
        let freeze_label = if self.frozen { "UNFREEZE" } else { "FREEZE" };
        div()
            .v_flex()
            .size_full()
            .overflow_hidden()
            .text_color(panel_color(&self.theme, &self.theme.colors.foreground))
            .child(
                div()
                    .h(px(28.0))
                    .flex_shrink_0()
                    .w_full()
                    .px(px(7.0))
                    .items_center()
                    .justify_between()
                    .border_b_1()
                    .border_color(panel_color(&self.theme, &self.theme.colors.outline_variant))
                    .child(format!("TAPE · {}", self.symbol))
                    .child(div().text_color(buy).child(if self.frozen {
                        "FROZEN"
                    } else {
                        "LIVE FIXTURE"
                    })),
            )
            .child(
                div()
                    .h(px(26.0))
                    .flex_shrink_0()
                    .w_full()
                    .px(px(7.0))
                    .items_center()
                    .justify_between()
                    .text_xs()
                    .text_color(muted)
                    .child(format!(
                        "TIME      Δ      PRICE       SIZE  {}",
                        freeze_label
                    ))
                    .child(format!(
                        "{:.1}/s · {} pending",
                        speed.per_second, self.pending_count
                    )),
            )
            .child(rows)
    }
}

// These renderer mutators are intentionally tiny adapter methods.  They keep chart-panel setup
// independent of renderer internals while preserving the renderer's existing public contracts.
trait ChartRendererPanelExt {
    fn set_status(&mut self, status: RenderStatus);
    fn set_candle_style(&mut self, style: CandleStyle);
}

impl ChartRendererPanelExt for ChartRenderer {
    fn set_status(&mut self, status: RenderStatus) {
        let mut series = self.series().clone();
        series.status = status;
        self.update_series(series);
    }

    fn set_candle_style(&mut self, style: CandleStyle) {
        let mut series = self.series().clone();
        series.candle_style = style;
        self.update_series(series);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn status() -> DataStatus {
        DataStatus::fixture("fixture")
    }

    fn quote(symbol: &str, price: f64) -> QuoteState {
        QuoteState {
            symbol: symbol.to_owned(),
            name: symbol.to_owned(),
            market: "TEST".to_owned(),
            price,
            prev_close: 99.0,
            open: 99.0,
            high: price,
            low: 99.0,
            volume: 10.0,
            universe: None,
            amount: None,
            bids: None,
            asks: None,
            timestamp_iso: None,
            wall_clock_ts: None,
            timestamp_ms: None,
            status: status(),
        }
    }

    fn replay_status() -> DataStatus {
        DataStatus::replay("recorded-feed", 1_724_000_000, 17)
    }

    fn book() -> DataOrderBook {
        DataOrderBook {
            symbol: "TEST".to_owned(),
            bids: (0..20)
                .map(|i| katana_data::OrderBookLevel {
                    price: 99.0 - i as f64,
                    quantity: (i + 1) as f64,
                })
                .collect(),
            asks: (0..20)
                .map(|i| katana_data::OrderBookLevel {
                    price: 101.0 + i as f64,
                    quantity: (i + 1) as f64,
                })
                .collect(),
            timestamp_ms: None,
            status: status(),
        }
    }

    #[test]
    fn replay_remains_replay_with_clock_sequence_source_and_color() {
        let status = replay_status();
        let replay = render_status(&status);
        assert_eq!(replay.kind, katana_render::RenderStatusKind::Replay);
        let message = replay.message.as_deref().unwrap();
        assert!(message.starts_with("REPLAY"));
        assert!(message.contains("source=recorded-feed"));
        assert!(message.contains("clock=1724000000"));
        assert!(message.contains("seq=17"));

        let theme = ThemeTokens::dark();
        let mut replay_quote = quote("TEST", 100.0);
        replay_quote.status = status;
        let frame = PriceChartPanel::new(replay_quote, theme.clone()).render_frame();
        assert_eq!(frame.status.kind, katana_render::RenderStatusKind::Replay);
        assert_eq!(frame.overlays[0].color, theme.states.replay);
        assert_ne!(frame.overlays[0].color, theme.states.fixture);
    }

    #[test]
    fn market_mounts_keep_same_kind_instance_config_and_group_independent() {
        use katana_domain::{LinkGroup, MarketUniverse, PanelInstance};
        use std::collections::BTreeMap;

        let mount = |id: &str, group, symbol: &str, timeframe: &str| PanelMountContext {
            panel: PanelInstance {
                id: id.to_owned(),
                r#type: "chart".into(),
                container_id: format!("container-{id}"),
                group: Some(group),
                config: BTreeMap::from([("timeframe".to_owned(), timeframe.to_owned().into())]),
            },
            symbol: symbol.to_owned(),
            universe: MarketUniverse::All,
            case_id: None,
            filters: BTreeMap::new(),
            theme: ThemeTokens::dark(),
        };
        let first = market_panel_mount(mount("chart-a", LinkGroup::A, "AAPL", "1m")).unwrap();
        let second = market_panel_mount(mount("chart-b", LinkGroup::B, "MSFT", "1D")).unwrap();

        assert_eq!(first.context.panel.id, "chart-a");
        assert_eq!(first.context.panel.group, Some(LinkGroup::A));
        assert_eq!(first.context.symbol, "AAPL");
        assert!(matches!(
            first.config,
            MarketPanelConfig::Chart(PriceChartConfig { ref timeframe, .. }) if timeframe == "1m"
        ));
        assert_eq!(second.context.panel.id, "chart-b");
        assert_eq!(second.context.panel.group, Some(LinkGroup::B));
        assert_eq!(second.context.symbol, "MSFT");
        assert!(matches!(
            second.config,
            MarketPanelConfig::Chart(PriceChartConfig { ref timeframe, .. }) if timeframe == "1D"
        ));
    }

    #[test]
    fn chart_quote_tick_retains_view_and_crosshair() {
        let mut panel = PriceChartPanel::new(quote("TEST", 100.0), ThemeTokens::terminal());
        let mut series = ChartSeries::new(
            "TEST",
            "1D",
            vec![katana_render::ChartCandle {
                time: 1,
                open: 99.0,
                high: 101.0,
                low: 98.0,
                close: 100.0,
                volume: 1.0,
            }],
        );
        series.status = RenderStatus::fixture();
        panel.set_series(series);
        panel.set_viewport(Viewport {
            offset: 2,
            ..Viewport::new(800.0, 400.0)
        });
        panel.set_crosshair(Crosshair::at(20.0, 30.0));
        panel.update_quote_tick(&quote("TEST", 100.5));
        assert_eq!(panel.viewport().offset, 2);
        assert!(panel.crosshair().visible);
        assert_eq!(panel.series().last_candle().unwrap().close, 100.5);
    }

    #[test]
    fn order_book_has_dense_ladder_and_emits_only_intents() {
        let panel = OrderBookPanel::new(book(), ThemeTokens::terminal());
        assert_eq!(panel.rows().len(), ORDER_BOOK_LEVELS * 2);
        let intent = panel.request_limit_order(OrderSide::Buy, 99.0, 2.0);
        assert!(matches!(intent, MarketPanelIntent::RequestOrder { .. }));
    }

    #[test]
    fn tape_caps_rows_and_drops_frozen_backlog_on_unfreeze() {
        let mut panel = TapePanel::with_config(
            "TEST",
            ThemeTokens::terminal(),
            TapePanelConfig {
                max_rows: 2,
                ..TapePanelConfig::default()
            },
        );
        let tick = |time: &str, price: f64| TradeTick {
            symbol: "TEST".to_owned(),
            time: time.to_owned(),
            price,
            quantity: 10.0,
            timestamp_ms: 0,
            side: TradeSide::Buy,
            status: status(),
        };
        panel.update_ticks([
            tick("09:30:01", 100.0),
            tick("09:30:02", 101.0),
            tick("09:30:03", 102.0),
        ]);
        assert_eq!(panel.rows().len(), 2);
        panel.set_frozen(true);
        panel.update_tick(tick("09:30:04", 103.0));
        assert_eq!(panel.pending_count(), 1);
        panel.set_frozen(false);
        assert_eq!(panel.pending_count(), 0);
    }
}
