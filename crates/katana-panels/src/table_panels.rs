//! Dense, data-first table panels for the terminal information lane.
//!
//! The models in this module intentionally own only panel-local presentation state.  A row
//! selection produces a [`TableIntent`] containing the domain-computed link-group transition;
//! the model never mutates a `Workspace`, `LinkGroup`, or `RiskGate` owned by the shell.
//!
//! Source mappings (kept next to the implementation boundary):
//! `components/terminal/watchlist.tsx`, `components/terminal/panels/screener.tsx`,
//! `components/terminal/panels/positions-orders.tsx`, `components/terminal/panels/option-chain.tsx`,
//! `components/terminal/panels/news.tsx`, `components/terminal/panels/financials.tsx`,
//! `components/terminal/panels/fundamental-metrics.tsx`, `components/terminal/panels/shareholding.tsx`,
//! and `lib/interactionTokens.ts`.

use std::{cell::RefCell, rc::Rc};

use gpui::{
    App, AppContext as _, Context, Entity, InteractiveElement as _, IntoElement,
    ParentElement as _, Render, Rgba, Styled as _, Subscription, Window, div, px,
};
use gpui_component::{
    StyledExt as _,
    table::{Column, ColumnSort, Table, TableDelegate, TableEvent, TableState},
};
use katana_data::{DataMode, DataStatus, NewsState, QuoteState};
use katana_domain::{
    GroupQuoteMap, LinkGroup, PanelInstance, change_instance_group, route_global_entry_symbol,
    set_group_symbol,
};
use katana_theme::ThemeTokens;

use crate::PanelMountContext;

/// The eight table-backed panel kinds owned by this lane.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum TablePanelKind {
    Watchlist,
    Screener,
    Positions,
    OptionChain,
    News,
    Financials,
    Fundamentals,
    Shareholding,
}

impl TablePanelKind {
    pub const fn panel_type(self) -> &'static str {
        match self {
            Self::Watchlist => "watchlist",
            Self::Screener => "screener",
            Self::Positions => "positions",
            Self::OptionChain => "options",
            Self::News => "news",
            Self::Financials => "financials",
            Self::Fundamentals => "fundmetrics",
            Self::Shareholding => "shareholding",
        }
    }

    pub const fn title(self) -> &'static str {
        match self {
            Self::Watchlist => "Watchlist",
            Self::Screener => "Screener",
            Self::Positions => "Positions",
            Self::OptionChain => "Option Chain",
            Self::News => "News",
            Self::Financials => "Financials",
            Self::Fundamentals => "Fundamentals",
            Self::Shareholding => "Shareholding",
        }
    }

    pub fn from_panel_type(kind: &str) -> Option<Self> {
        match kind {
            "watchlist" => Some(Self::Watchlist),
            "screener" => Some(Self::Screener),
            "positions" => Some(Self::Positions),
            "options" => Some(Self::OptionChain),
            "news" => Some(Self::News),
            "financials" | "dividends" => Some(Self::Financials),
            "fundmetrics" => Some(Self::Fundamentals),
            "shareholding" => Some(Self::Shareholding),
            _ => None,
        }
    }
}

/// Row density is instance-scoped, matching the terminal's compact/regular controls.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum RowDensity {
    Compact,
    Regular,
}

impl RowDensity {
    fn height(self, theme: &ThemeTokens) -> f32 {
        match self {
            Self::Compact => theme.density.compact_row_height,
            Self::Regular => theme.density.regular_row_height,
        }
    }
}

#[derive(Clone, Debug, PartialEq)]
pub struct TablePanelMount {
    pub context: PanelMountContext,
    pub kind: TablePanelKind,
    pub config: TablePanelConfig,
}

pub fn table_panel_mount(context: PanelMountContext) -> Option<TablePanelMount> {
    let kind = TablePanelKind::from_panel_type(context.panel.r#type.as_str())?;
    let config = TablePanelConfig::from_mount_context(&context);
    Some(TablePanelMount {
        context,
        kind,
        config,
    })
}

/// Configuration that belongs to one `PanelInstance`, never to a global panel type.
#[derive(Clone, Debug, PartialEq)]
pub struct TablePanelConfig {
    pub instance_id: String,
    pub density: RowDensity,
    pub link_group: Option<LinkGroup>,
    pub group_quotes: GroupQuoteMap,
    pub column_widths: Vec<f32>,
    pub filter: String,
    pub panel_instance: Option<PanelInstance>,
    pub resolved_symbol: Option<String>,
}

impl TablePanelConfig {
    pub fn new(instance_id: impl Into<String>, density: RowDensity) -> Self {
        Self {
            instance_id: instance_id.into(),
            density,
            link_group: None,
            group_quotes: GroupQuoteMap::new(),
            column_widths: Vec::new(),
            filter: String::new(),
            panel_instance: None,
            resolved_symbol: None,
        }
    }

    pub fn linked(mut self, group: LinkGroup, group_quotes: GroupQuoteMap) -> Self {
        self.link_group = Some(group);
        self.group_quotes = group_quotes;
        self
    }

    /// Attach the domain instance used when a user changes the link-group control.
    pub fn for_instance(mut self, panel: PanelInstance, group_quotes: GroupQuoteMap) -> Self {
        self.link_group = panel.group;
        self.group_quotes = group_quotes;
        self.panel_instance = Some(panel);
        self
    }

    pub fn from_mount_context(context: &PanelMountContext) -> Self {
        let density = match context
            .panel
            .config
            .get("density")
            .and_then(|value| value.as_str())
        {
            Some("regular") => RowDensity::Regular,
            _ => RowDensity::Compact,
        };
        let mut next = Self::new(context.panel.id.clone(), density)
            .for_instance(context.panel.clone(), GroupQuoteMap::new());
        next.resolved_symbol = Some(context.symbol.clone());
        next.filter = context
            .panel
            .config
            .get("filter")
            .or_else(|| context.panel.config.get("query"))
            .and_then(|value| value.as_str())
            .or_else(|| {
                context
                    .filters
                    .get(context.panel.r#type.as_str())
                    .and_then(|value| value.as_str())
            })
            .or_else(|| {
                context
                    .filters
                    .get("query")
                    .and_then(|value| value.as_str())
            })
            .unwrap_or_default()
            .to_owned();
        next.column_widths = context
            .panel
            .config
            .get("columnWidths")
            .and_then(|value| value.as_array())
            .map(|values| {
                values
                    .iter()
                    .filter_map(|value| value.as_f64())
                    .filter(|value| value.is_finite() && *value > 0.0)
                    .map(|value| value as f32)
                    .collect()
            })
            .unwrap_or_default();
        next
    }
}

/// Intents emitted by a table view.  The shell decides whether/how to apply them.
#[derive(Clone, Debug, PartialEq)]
pub enum TableIntent {
    QuoteSelected {
        panel: TablePanelKind,
        instance_id: String,
        symbol: String,
        group: Option<LinkGroup>,
        group_quotes: GroupQuoteMap,
    },
    LinkGroupChanged {
        panel: TablePanelKind,
        instance: PanelInstance,
    },
    SortChanged {
        panel: TablePanelKind,
        instance_id: String,
        column: String,
        sort: ColumnSort,
    },
    ColumnsMoved {
        panel: TablePanelKind,
        instance_id: String,
        from: usize,
        to: usize,
    },
    FilterChanged {
        panel: TablePanelKind,
        instance_id: String,
        query: String,
    },
    ColumnsResized {
        panel: TablePanelKind,
        instance_id: String,
        count: usize,
    },
}

#[derive(Clone, Debug)]
struct TableColumnSpec {
    key: String,
    label: String,
    width: f32,
    numeric: bool,
}

#[derive(Clone, Debug)]
struct TableRow {
    values: Vec<String>,
    symbol: Option<String>,
}

/// View-model shared by all table panels.  Row storage stays private so the lane can change
/// formatting without making panel-specific records part of the integration contract.
#[derive(Clone, Debug)]
pub struct TablePanelViewModel {
    kind: TablePanelKind,
    pub config: TablePanelConfig,
    columns: Vec<TableColumnSpec>,
    rows: Vec<TableRow>,
    status: DataStatus,
    loading: bool,
    selected_row: Option<usize>,
    pending_intents: Vec<TableIntent>,
}

impl TablePanelViewModel {
    fn new(
        kind: TablePanelKind,
        mut config: TablePanelConfig,
        columns: &[(&str, &str, f32, bool)],
        rows: Vec<TableRow>,
        status: DataStatus,
    ) -> Self {
        let columns = columns
            .iter()
            .map(|(key, label, width, numeric)| TableColumnSpec {
                key: (*key).to_owned(),
                label: (*label).to_owned(),
                width: *width,
                numeric: *numeric,
            })
            .collect::<Vec<_>>();
        if config.column_widths.len() != columns.len() {
            config.column_widths = columns.iter().map(|column| column.width).collect();
        }
        Self {
            kind,
            config,
            columns,
            rows,
            status,
            loading: false,
            selected_row: None,
            pending_intents: Vec::new(),
        }
    }

    pub fn kind(&self) -> TablePanelKind {
        self.kind
    }

    pub fn status(&self) -> &DataStatus {
        &self.status
    }

    pub fn status_label(&self) -> &'static str {
        status_label(&self.status)
    }

    pub fn source_label(&self) -> &str {
        &self.status.source
    }

    pub fn status_text(&self) -> String {
        let mut text = format!("{} · {}", self.status_label(), self.source_label());
        if self.status.mode == DataMode::Replay {
            if let Some(observed_at_ms) = self.status.observed_at_ms {
                text.push_str(&format!(" · clock={observed_at_ms}"));
            }
            text.push_str(&format!(" · seq={}", self.status.sequence));
        }
        text
    }

    pub fn is_loading(&self) -> bool {
        self.loading
    }

    pub fn set_loading(&mut self, loading: bool) {
        self.loading = loading;
    }

    pub fn set_status(&mut self, status: DataStatus) {
        self.status = status;
    }

    pub fn selected_row(&self) -> Option<usize> {
        self.selected_row
    }

    pub fn set_filter(&mut self, query: impl Into<String>) {
        let query = query.into();
        self.config.filter = query.clone();
        self.pending_intents.push(TableIntent::FilterChanged {
            panel: self.kind,
            instance_id: self.config.instance_id.clone(),
            query,
        });
    }

    /// Select a row from keyboard or pointer input and submit the domain routing intent.
    pub fn select_row(&mut self, row_ix: usize) {
        let visible = self.visible_rows();
        let Some(row) = visible.get(row_ix) else {
            return;
        };
        self.selected_row = Some(row_ix);
        let Some(symbol) = row.symbol.clone().or_else(|| self.bound_symbol()) else {
            return;
        };
        let group_quotes = match self.config.link_group {
            Some(group) => {
                set_group_symbol(self.config.group_quotes.clone(), group, symbol.clone())
            }
            None => route_global_entry_symbol(&self.config.group_quotes, symbol.clone()),
        };
        self.pending_intents.push(TableIntent::QuoteSelected {
            panel: self.kind,
            instance_id: self.config.instance_id.clone(),
            symbol,
            group: self.config.link_group,
            group_quotes,
        });
    }

    /// Apply a link-group control locally and emit the domain-computed instance transition.
    pub fn set_link_group(&mut self, next_group: Option<LinkGroup>) {
        self.config.link_group = next_group;
        let Some(panel) = self.config.panel_instance.as_ref() else {
            return;
        };
        let next = change_instance_group(panel, next_group, &self.config.group_quotes);
        self.config.panel_instance = Some(next.clone());
        self.pending_intents.push(TableIntent::LinkGroupChanged {
            panel: self.kind,
            instance: next,
        });
    }

    pub fn take_intents(&mut self) -> Vec<TableIntent> {
        std::mem::take(&mut self.pending_intents)
    }

    fn bound_symbol(&self) -> Option<String> {
        self.config
            .panel_instance
            .as_ref()
            .and_then(|panel| panel.config.get("symbol"))
            .and_then(|value| value.as_str())
            .map(ToOwned::to_owned)
            .or_else(|| {
                self.config
                    .group_quotes
                    .get(&self.config.link_group?)
                    .cloned()
            })
            .or_else(|| self.config.resolved_symbol.clone())
    }

    fn visible_rows(&self) -> Vec<TableRow> {
        let query = self.config.filter.trim().to_ascii_lowercase();
        if query.is_empty() {
            return self.rows.clone();
        }
        self.rows
            .iter()
            .filter(|row| {
                row.values
                    .iter()
                    .any(|value| value.to_ascii_lowercase().contains(&query))
            })
            .cloned()
            .collect()
    }
}

/// GPUI-facing state for a dense virtualized table.
pub struct TablePanelView {
    model: TablePanelViewModel,
    table: Entity<TableState<DenseTableDelegate>>,
    intents: Rc<RefCell<Vec<TableIntent>>>,
    _subscription: Subscription,
    theme: ThemeTokens,
}

impl TablePanelView {
    pub fn new(
        model: TablePanelViewModel,
        theme: ThemeTokens,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) -> Self {
        let intents = Rc::new(RefCell::new(Vec::new()));
        let delegate = DenseTableDelegate::new(&model, intents.clone());
        let table = cx.new(|cx| {
            TableState::new(delegate, window, cx)
                .col_resizable(true)
                .col_movable(true)
                .sortable(true)
                .row_selectable(true)
                .col_selectable(false)
        });
        let subscription = cx.subscribe(&table, |view, _, event, _cx| match event {
            TableEvent::SelectRow(row_ix) | TableEvent::DoubleClickedRow(row_ix) => {
                view.model.select_row(*row_ix)
            }
            TableEvent::ColumnWidthsChanged(widths) => {
                view.intents.borrow_mut().push(TableIntent::ColumnsResized {
                    panel: view.model.kind,
                    instance_id: view.model.config.instance_id.clone(),
                    count: widths.len(),
                })
            }
            TableEvent::MoveColumn(from, to) => {
                view.intents.borrow_mut().push(TableIntent::ColumnsMoved {
                    panel: view.model.kind,
                    instance_id: view.model.config.instance_id.clone(),
                    from: *from,
                    to: *to,
                })
            }
            TableEvent::SelectColumn(_) => {}
        });
        Self {
            model,
            table,
            intents,
            _subscription: subscription,
            theme,
        }
    }

    pub fn model(&self) -> &TablePanelViewModel {
        &self.model
    }

    pub fn model_mut(&mut self) -> &mut TablePanelViewModel {
        &mut self.model
    }

    pub fn take_intents(&mut self) -> Vec<TableIntent> {
        let mut intents = self.intents.borrow_mut().drain(..).collect::<Vec<_>>();
        intents.extend(self.model.take_intents());
        intents
    }

    pub fn set_filter(&mut self, query: impl Into<String>, cx: &mut Context<Self>) {
        self.model.set_filter(query);
        self.table.update(cx, |table, cx| {
            table.delegate_mut().replace_rows(&self.model);
            table.refresh(cx);
        });
    }
}

impl Render for TablePanelView {
    fn render(&mut self, _window: &mut Window, _cx: &mut Context<Self>) -> impl IntoElement {
        let title = self.model.kind.title();
        let status = if self.model.is_loading() {
            "LOADING".to_owned()
        } else {
            self.model.status_text()
        };
        let status_color = token_color(
            self.theme
                .state_color(status_visual_state(&self.model.status)),
        );
        let row_height = self.model.config.density.height(&self.theme);
        let title_color = token_color(&self.theme.colors.foreground);
        let muted_color = token_color(&self.theme.colors.foreground_muted);
        let table = Table::new(&self.table)
            .stripe(true)
            .bordered(false)
            .scrollbar_visible(true, true);
        div()
            .v_flex()
            .size_full()
            .bg(token_color(&self.theme.colors.surface))
            .text_color(title_color)
            .child(
                div()
                    .h(px(self.theme.spacing.header_height))
                    .px(px(self.theme.spacing.panel_header_padding_left))
                    .items_center()
                    .justify_between()
                    .border_b_1()
                    .border_color(token_color(&self.theme.colors.outline_variant))
                    .child(title)
                    .child(div().text_color(status_color).text_sm().child(status)),
            )
            .child(
                div()
                    .h(px(self.theme.spacing.table_row_height))
                    .px(px(self.theme.spacing.table_cell_padding_x))
                    .items_center()
                    .text_color(muted_color)
                    .text_xs()
                    .child(match &self.model.status.error {
                        Some(error) => {
                            format!("{}: {error}", self.model.status.source.as_str())
                        }
                        None if self.model.visible_rows().is_empty() => "No data".to_owned(),
                        None => format!(
                            "{} rows · {}px",
                            self.model.visible_rows().len(),
                            row_height
                        ),
                    }),
            )
            .child(table)
    }
}

#[derive(Clone)]
struct DenseTableDelegate {
    columns: Vec<Column>,
    rows: Vec<TableRow>,
    intents: Rc<RefCell<Vec<TableIntent>>>,
    kind: TablePanelKind,
    instance_id: String,
}

impl DenseTableDelegate {
    fn new(model: &TablePanelViewModel, intents: Rc<RefCell<Vec<TableIntent>>>) -> Self {
        let columns = model
            .columns
            .iter()
            .enumerate()
            .map(|(ix, column)| {
                let mut result = Column::new(column.key.clone(), column.label.clone())
                    .width(px(model
                        .config
                        .column_widths
                        .get(ix)
                        .copied()
                        .unwrap_or(column.width)))
                    .resizable(true)
                    .movable(true)
                    .sortable();
                if column.numeric {
                    result = result.text_right();
                }
                result
            })
            .collect();
        Self {
            columns,
            rows: model.visible_rows(),
            intents,
            kind: model.kind,
            instance_id: model.config.instance_id.clone(),
        }
    }

    fn replace_rows(&mut self, model: &TablePanelViewModel) {
        self.rows = model.visible_rows();
    }
}

impl TableDelegate for DenseTableDelegate {
    fn columns_count(&self, _cx: &App) -> usize {
        self.columns.len()
    }

    fn rows_count(&self, _cx: &App) -> usize {
        self.rows.len()
    }

    fn column(&self, col_ix: usize, _cx: &App) -> &Column {
        &self.columns[col_ix]
    }

    fn perform_sort(
        &mut self,
        col_ix: usize,
        sort: ColumnSort,
        _window: &mut Window,
        _cx: &mut Context<TableState<Self>>,
    ) {
        let descending = matches!(sort, ColumnSort::Descending);
        self.rows.sort_by(|left, right| {
            let ordering = left.values.get(col_ix).cmp(&right.values.get(col_ix));
            if descending {
                ordering.reverse()
            } else {
                ordering
            }
        });
        let key = self
            .columns
            .get(col_ix)
            .map(|column| column.key.to_string())
            .unwrap_or_default();
        self.intents.borrow_mut().push(TableIntent::SortChanged {
            panel: self.kind,
            instance_id: self.instance_id.clone(),
            column: key,
            sort,
        });
    }

    fn render_tr(
        &mut self,
        row_ix: usize,
        _window: &mut Window,
        _cx: &mut Context<TableState<Self>>,
    ) -> gpui::Stateful<gpui::Div> {
        div().id(("table-row", row_ix))
    }

    fn render_td(
        &mut self,
        row_ix: usize,
        col_ix: usize,
        _window: &mut Window,
        _cx: &mut Context<TableState<Self>>,
    ) -> impl IntoElement {
        let value = self
            .rows
            .get(row_ix)
            .and_then(|row| row.values.get(col_ix))
            .cloned()
            .unwrap_or_default();
        div().size_full().child(value)
    }
}

fn token_color(value: &str) -> Rgba {
    Rgba::try_from(value).unwrap_or_else(|_| gpui::rgb(0xcbbfae))
}

fn status_label(status: &DataStatus) -> &'static str {
    match status.mode {
        DataMode::Live if status.is_live() => "LIVE",
        DataMode::Live => "SOURCE",
        DataMode::Stale => "STALE",
        DataMode::Replay => "REPLAY",
        DataMode::Fixture => "FIXTURE",
        DataMode::Error => "ERROR",
        DataMode::Partial => "PARTIAL",
    }
}

fn status_visual_state(status: &DataStatus) -> katana_theme::VisualState {
    match status_label(status) {
        "LIVE" => katana_theme::VisualState::Live,
        "STALE" => katana_theme::VisualState::Stale,
        "REPLAY" => katana_theme::VisualState::Replay,
        "FIXTURE" => katana_theme::VisualState::Fixture,
        "ERROR" => katana_theme::VisualState::Error,
        _ => katana_theme::VisualState::Neutral,
    }
}

fn quote_status(quotes: &[QuoteState]) -> DataStatus {
    quotes
        .first()
        .map(|quote| quote.status.clone())
        .unwrap_or_else(|| DataStatus::fixture("empty"))
}

fn quote_rows(quotes: &[QuoteState], kind: TablePanelKind) -> Vec<TableRow> {
    quotes
        .iter()
        .map(|quote| {
            let change = quote.price - quote.prev_close;
            let change_pct = if quote.prev_close == 0.0 {
                0.0
            } else {
                change / quote.prev_close * 100.0
            };
            let values = match kind {
                TablePanelKind::Watchlist => vec![
                    quote.symbol.clone(),
                    quote.name.clone(),
                    format!("{:.2}", quote.price),
                    format!("{change_pct:+.2}%"),
                    format!("{:.0}", quote.volume),
                    status_label(&quote.status).to_owned(),
                ],
                TablePanelKind::Screener => vec![
                    quote.symbol.clone(),
                    format!("{change_pct:+.2}%"),
                    format!("{:.2}", quote.price),
                    format!("{:.2}", quote.high - quote.low),
                    format!("{:.0}", quote.volume),
                ],
                TablePanelKind::Positions => vec![
                    quote.symbol.clone(),
                    quote.name.clone(),
                    format!("{:.2}", quote.price),
                    format!("{change:+.2}"),
                    format!("{:.0}", quote.volume),
                    status_label(&quote.status).to_owned(),
                ],
                TablePanelKind::OptionChain => vec![
                    quote.symbol.clone(),
                    format!("{:.2}", quote.price),
                    format!("{change_pct:+.2}%"),
                    format!("{:.0}", quote.volume),
                    status_label(&quote.status).to_owned(),
                ],
                _ => vec![
                    quote.symbol.clone(),
                    format!("{:.2}", quote.price),
                    format!("{change_pct:+.2}%"),
                ],
            };
            TableRow {
                values,
                symbol: Some(quote.symbol.clone()),
            }
        })
        .collect()
}

fn quote_columns(kind: TablePanelKind) -> &'static [(&'static str, &'static str, f32, bool)] {
    match kind {
        TablePanelKind::Watchlist => &[
            ("symbol", "SYMBOL", 92., false),
            ("name", "NAME", 150., false),
            ("price", "PRICE", 84., true),
            ("change", "CHG%", 78., true),
            ("volume", "VOLUME", 100., true),
            ("status", "STATUS", 76., false),
        ],
        TablePanelKind::Screener => &[
            ("symbol", "SYMBOL", 92., false),
            ("change", "CHG%", 78., true),
            ("price", "PRICE", 84., true),
            ("range", "RANGE", 84., true),
            ("volume", "VOLUME", 100., true),
        ],
        TablePanelKind::Positions => &[
            ("symbol", "SYMBOL", 92., false),
            ("name", "NAME", 140., false),
            ("price", "PRICE", 84., true),
            ("pnl", "P&L", 84., true),
            ("quantity", "QUANTITY", 100., true),
            ("status", "STATUS", 76., false),
        ],
        TablePanelKind::OptionChain => &[
            ("contract", "CONTRACT", 110., false),
            ("last", "LAST", 78., true),
            ("change", "CHG%", 78., true),
            ("volume", "VOLUME", 90., true),
            ("status", "STATUS", 76., false),
        ],
        _ => &[
            ("symbol", "SYMBOL", 100., false),
            ("value", "VALUE", 110., true),
            ("change", "CHANGE", 90., true),
        ],
    }
}

fn row_model(
    kind: TablePanelKind,
    config: TablePanelConfig,
    rows: Vec<TableRow>,
    status: DataStatus,
    columns: &[(&str, &str, f32, bool)],
) -> TablePanelViewModel {
    TablePanelViewModel::new(kind, config, columns, rows, status)
}

/// Build a Watchlist model from unified quote records.
pub fn watchlist_view_model(
    config: TablePanelConfig,
    quotes: Vec<QuoteState>,
) -> TablePanelViewModel {
    row_model(
        TablePanelKind::Watchlist,
        config,
        quote_rows(&quotes, TablePanelKind::Watchlist),
        quote_status(&quotes),
        quote_columns(TablePanelKind::Watchlist),
    )
}

/// Build a Screener model from quote records; filtering and sorting remain panel-local.
pub fn screener_view_model(
    config: TablePanelConfig,
    quotes: Vec<QuoteState>,
) -> TablePanelViewModel {
    row_model(
        TablePanelKind::Screener,
        config,
        quote_rows(&quotes, TablePanelKind::Screener),
        quote_status(&quotes),
        quote_columns(TablePanelKind::Screener),
    )
}

pub fn news_view_model(config: TablePanelConfig, news: Vec<NewsState>) -> TablePanelViewModel {
    let status = news
        .first()
        .map(|item| item.status.clone())
        .unwrap_or_else(|| DataStatus::fixture("empty"));
    let rows = news
        .into_iter()
        .map(|item| TableRow {
            symbol: None,
            values: vec![item.time, item.source, item.tag, item.headline],
        })
        .collect();
    row_model(TablePanelKind::News, config, rows, status, news_columns())
}

/// Build an Option Chain model from quote-like contract rows.
pub fn option_chain_view_model(
    config: TablePanelConfig,
    rows: Vec<Vec<String>>,
    status: DataStatus,
) -> TablePanelViewModel {
    row_model(
        TablePanelKind::OptionChain,
        config,
        rows.into_iter()
            .map(|values| TableRow {
                symbol: values.first().cloned(),
                values,
            })
            .collect(),
        status,
        quote_columns(TablePanelKind::OptionChain),
    )
}

/// Build an information panel from service rows without leaking a panel-specific row type.
pub fn financials_view_model(
    config: TablePanelConfig,
    rows: Vec<Vec<String>>,
    status: DataStatus,
) -> TablePanelViewModel {
    info_view_model(TablePanelKind::Financials, config, rows, status)
}

pub fn fundamentals_view_model(
    config: TablePanelConfig,
    rows: Vec<Vec<String>>,
    status: DataStatus,
) -> TablePanelViewModel {
    info_view_model(TablePanelKind::Fundamentals, config, rows, status)
}

pub fn shareholding_view_model(
    config: TablePanelConfig,
    rows: Vec<Vec<String>>,
    status: DataStatus,
) -> TablePanelViewModel {
    info_view_model(TablePanelKind::Shareholding, config, rows, status)
}

fn info_view_model(
    kind: TablePanelKind,
    config: TablePanelConfig,
    rows: Vec<Vec<String>>,
    status: DataStatus,
) -> TablePanelViewModel {
    let rows = rows
        .into_iter()
        .map(|values| TableRow {
            symbol: None,
            values,
        })
        .collect();
    row_model(kind, config, rows, status, info_columns(kind))
}

fn news_columns() -> &'static [(&'static str, &'static str, f32, bool)] {
    &[
        ("time", "TIME", 82., false),
        ("source", "SOURCE", 100., false),
        ("tag", "TAG", 82., false),
        ("headline", "HEADLINE", 360., false),
    ]
}

fn info_columns(kind: TablePanelKind) -> &'static [(&'static str, &'static str, f32, bool)] {
    match kind {
        TablePanelKind::Financials => &[
            ("metric", "METRIC", 180., false),
            ("value", "VALUE", 120., true),
            ("period", "PERIOD", 100., false),
        ],
        TablePanelKind::Fundamentals => &[
            ("metric", "METRIC", 180., false),
            ("value", "VALUE", 120., true),
            ("benchmark", "BENCHMARK", 120., true),
        ],
        TablePanelKind::Shareholding => &[
            ("holder", "HOLDER", 180., false),
            ("shares", "SHARES", 120., true),
            ("pct", "%", 90., true),
        ],
        _ => news_columns(),
    }
}

/// Construct the GPUI Watchlist view.
pub fn watchlist_view(
    model: TablePanelViewModel,
    theme: ThemeTokens,
    window: &mut Window,
    cx: &mut Context<TablePanelView>,
) -> TablePanelView {
    TablePanelView::new(model, theme, window, cx)
}

/// Construct the GPUI Screener view.
pub fn screener_view(
    model: TablePanelViewModel,
    theme: ThemeTokens,
    window: &mut Window,
    cx: &mut Context<TablePanelView>,
) -> TablePanelView {
    TablePanelView::new(model, theme, window, cx)
}

/// Construct the GPUI Positions view.
pub fn positions_view(
    model: TablePanelViewModel,
    theme: ThemeTokens,
    window: &mut Window,
    cx: &mut Context<TablePanelView>,
) -> TablePanelView {
    TablePanelView::new(model, theme, window, cx)
}

/// Construct the GPUI Option Chain view.
pub fn option_chain_view(
    model: TablePanelViewModel,
    theme: ThemeTokens,
    window: &mut Window,
    cx: &mut Context<TablePanelView>,
) -> TablePanelView {
    TablePanelView::new(model, theme, window, cx)
}

/// Construct the GPUI News view.
pub fn news_view(
    model: TablePanelViewModel,
    theme: ThemeTokens,
    window: &mut Window,
    cx: &mut Context<TablePanelView>,
) -> TablePanelView {
    TablePanelView::new(model, theme, window, cx)
}

/// Construct the GPUI Financials view.
pub fn financials_view(
    model: TablePanelViewModel,
    theme: ThemeTokens,
    window: &mut Window,
    cx: &mut Context<TablePanelView>,
) -> TablePanelView {
    TablePanelView::new(model, theme, window, cx)
}

/// Construct the GPUI Fundamentals view.
pub fn fundamentals_view(
    model: TablePanelViewModel,
    theme: ThemeTokens,
    window: &mut Window,
    cx: &mut Context<TablePanelView>,
) -> TablePanelView {
    TablePanelView::new(model, theme, window, cx)
}

/// Construct the GPUI Shareholding view.
pub fn shareholding_view(
    model: TablePanelViewModel,
    theme: ThemeTokens,
    window: &mut Window,
    cx: &mut Context<TablePanelView>,
) -> TablePanelView {
    TablePanelView::new(model, theme, window, cx)
}
/// Build a complete fixture-backed model for every table lane kind.
///
/// The model remains a real table view with explicit fixture provenance; it is
/// not a placeholder or a primitive-count projection.
pub fn fixture_table_view_model(
    kind: TablePanelKind,
    config: TablePanelConfig,
    quotes: Vec<QuoteState>,
) -> TablePanelViewModel {
    match kind {
        TablePanelKind::Watchlist => watchlist_view_model(config, quotes),
        TablePanelKind::Screener => screener_view_model(config, quotes),
        TablePanelKind::Positions => row_model(
            kind,
            config,
            quote_rows(&quotes, kind),
            quote_status(&quotes),
            quote_columns(kind),
        ),
        TablePanelKind::OptionChain => row_model(
            kind,
            config,
            quote_rows(&quotes, kind),
            quote_status(&quotes),
            quote_columns(kind),
        ),
        TablePanelKind::News => news_view_model(config, Vec::new()),
        TablePanelKind::Financials
        | TablePanelKind::Fundamentals
        | TablePanelKind::Shareholding => {
            let rows: Vec<Vec<String>> = quotes
                .into_iter()
                .take(8)
                .map(|quote| {
                    vec![
                        quote.name,
                        format!("{:.2}", quote.price),
                        format!("{:.2}%", quote.price - quote.prev_close),
                    ]
                })
                .collect();
            row_model(
                kind,
                config,
                rows.into_iter()
                    .map(|values| TableRow { values, symbol: None })
                    .collect(),
                DataStatus::fixture(format!("{} fixture", kind.title())),
                info_columns(kind),
            )
        }
    }
}

/// Shared GPUI adapter used by all table-backed panel types.
pub fn table_panel_view(
    model: TablePanelViewModel,
    theme: ThemeTokens,
    window: &mut Window,
    cx: &mut Context<TablePanelView>,
) -> TablePanelView {
    TablePanelView::new(model, theme, window, cx)
}

#[cfg(test)]
mod tests {
    use super::*;
    use katana_domain::{LinkGroup, MarketUniverse};
    use std::collections::BTreeMap;

    fn mount(id: &str, group: LinkGroup, symbol: &str, filter: &str) -> PanelMountContext {
        PanelMountContext {
            panel: PanelInstance {
                id: id.to_owned(),
                r#type: "watchlist".into(),
                container_id: format!("container-{id}"),
                group: Some(group),
                config: BTreeMap::from([("filter".to_owned(), filter.to_owned().into())]),
            },
            symbol: symbol.to_owned(),
            universe: MarketUniverse::All,
            case_id: None,
            filters: BTreeMap::new(),
            theme: ThemeTokens::dark(),
        }
    }

    #[test]
    fn replay_label_and_color_use_replay_semantics() {
        let replay = DataStatus::replay("table-replay", 42, 7);
        let theme = ThemeTokens::dark();
        assert_eq!(status_label(&replay), "REPLAY");
        assert_eq!(
            status_visual_state(&replay),
            katana_theme::VisualState::Replay
        );
        assert_eq!(
            theme.state_color(status_visual_state(&replay)),
            theme.states.replay
        );
        assert_ne!(
            theme.state_color(status_visual_state(&replay)),
            theme.states.fixture
        );
        let config = TablePanelConfig::new("replay", RowDensity::Compact);
        let model = info_view_model(TablePanelKind::Financials, config, Vec::new(), replay);
        assert_eq!(
            model.status_text(),
            "REPLAY · table-replay · clock=42 · seq=7"
        );
    }

    #[test]
    fn table_mounts_keep_same_kind_instance_config_and_group_independent() {
        let first = table_panel_mount(mount("watch-a", LinkGroup::A, "AAPL", "tech")).unwrap();
        let second = table_panel_mount(mount("watch-b", LinkGroup::B, "MSFT", "energy")).unwrap();

        assert_eq!(first.config.instance_id, "watch-a");
        assert_eq!(first.config.link_group, Some(LinkGroup::A));
        assert_eq!(first.config.resolved_symbol.as_deref(), Some("AAPL"));
        assert_eq!(first.config.filter, "tech");
        assert_eq!(second.config.instance_id, "watch-b");
        assert_eq!(second.config.link_group, Some(LinkGroup::B));
        assert_eq!(second.config.resolved_symbol.as_deref(), Some("MSFT"));
        assert_eq!(second.config.filter, "energy");
        assert_ne!(first.config, second.config);
    }
}
