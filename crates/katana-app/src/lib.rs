//! Native KATANAview shell and integration boundary.
//!
//! The shell owns GPUI lifecycle and presentation only. Workspace transitions,
//! panel metadata, command parsing, replay, and risk decisions remain in the
//! domain crate; panel lane routing remains in `katana-panels`.

use std::{
    fs::OpenOptions,
    io::{Read, Write},
    net::TcpStream,
    path::{Path, PathBuf},
    sync::{
        Arc,
        atomic::{AtomicBool, AtomicU64, Ordering},
    },
    time::Duration,
};

use gpui::{
    AnyView, App, AppContext, Context, Entity, EventEmitter, FocusHandle, Focusable,
    InteractiveElement, IntoElement, ParentElement, Render, SharedString,
    StatefulInteractiveElement, Styled, TitlebarOptions, Window, WindowOptions, div, px,
};
use gpui_component::{
    Root,
    dock::{DockArea, Panel, PanelEvent, PanelView},
};
mod workspace_dock;

use serde_json::Value;

pub use katana_data;
pub use katana_domain;
pub use katana_panels;
pub use katana_render;
pub use katana_theme;

use katana_data::{OrderBookState, QuoteEnvelope, QuoteState, TradeEnvelope};
#[cfg(test)]
use katana_data::{DataStatus, OrderBookLevel};
use katana_domain::{
    CommandIntent, OrderIntent, ReplayState, ThemeReference, TradingLockState, Workspace,
    WorkspaceCollection, default_workspace, enter_replay, evaluate_intent, exit_replay,
    initial_lock_state, instantiate_template, migrate_persisted_workspaces, parse_go_bar,
    pause_replay, relock, route_global_entry_symbol, set_active_tab, step_replay, template_catalog,
    toggle_replay_playing, unlock,
};
use katana_panels::{
    PanelMountContext, PanelSurface,
    market_panels::{
        MarketPanelConfig, OrderBookPanel, PriceChartPanel, TapePanel, market_panel_mount,
    },
    orderflow_panels::FootprintPanelView,
    registered_specs,
    table_panels::{fixture_table_view_model, table_panel_mount, table_panel_view},
};
use katana_theme::{ThemeKind, ThemeTokens};

static STARTUP_FAILED: AtomicBool = AtomicBool::new(false);
static TEMP_FILE_SEQUENCE: AtomicU64 = AtomicU64::new(0);

/// A v3-first persistence seam with an untouched v2 rollback source.
#[derive(Clone, Debug)]
pub struct WorkspaceStore {
    path: PathBuf,
    legacy_path: PathBuf,
}

impl WorkspaceStore {
    pub fn new(path: impl Into<PathBuf>) -> Self {
        let path = path.into();
        let legacy_path =
            if path.file_name().and_then(|name| name.to_str()) == Some("workspaces-v3.json") {
                path.with_file_name("workspaces-v2.json")
            } else {
                path.with_extension("v2.json")
            };
        Self { path, legacy_path }
    }

    pub fn with_legacy_path(path: impl Into<PathBuf>, legacy_path: impl Into<PathBuf>) -> Self {
        Self {
            path: path.into(),
            legacy_path: legacy_path.into(),
        }
    }

    pub fn default_path() -> PathBuf {
        std::env::var_os("KATANAVIEW_STATE_DIR")
            .map(PathBuf::from)
            .unwrap_or_else(|| PathBuf::from(".katana"))
            .join("workspaces-v3.json")
    }

    pub fn path(&self) -> &Path {
        &self.path
    }

    pub fn legacy_path(&self) -> &Path {
        &self.legacy_path
    }

    fn load_path(path: &Path) -> Option<WorkspaceCollection> {
        let payload = std::fs::read_to_string(path).ok()?;
        let value = serde_json::from_str::<Value>(&payload).ok()?;
        let migrated = migrate_persisted_workspaces(&value, "AAPL");
        if migrated.workspaces.is_empty() {
            return None;
        }
        let active_id = migrated
            .active_id
            .filter(|id| {
                migrated
                    .workspaces
                    .iter()
                    .any(|workspace| workspace.id == *id)
            })
            .unwrap_or_else(|| migrated.workspaces[0].id.clone());
        Some(WorkspaceCollection {
            workspaces: migrated.workspaces,
            active_id,
        })
    }

    pub fn load(&self) -> WorkspaceCollection {
        if let Some(collection) = Self::load_path(&self.path) {
            return collection;
        }
        if let Some(collection) = Self::load_path(&self.legacy_path) {
            if let Err(error) = self.save(&collection) {
                eprintln!(
                    "katana-app: migrated workspace save failed at {}: {error}",
                    self.path.display()
                );
            }
            return collection;
        }
        WorkspaceCollection::default()
    }

    pub fn save(&self, collection: &WorkspaceCollection) -> std::io::Result<()> {
        let payload = serde_json::to_vec_pretty(&serde_json::json!({
            "schemaVersion": 3,
            "activeId": &collection.active_id,
            "workspaces": &collection.workspaces,
        }))
        .map_err(|error| path_error(&self.path, error))?;
        write_atomically_with(&self.path, &payload, replace_file)
    }
}

impl Default for WorkspaceStore {
    fn default() -> Self {
        Self::new(Self::default_path())
    }
}

fn path_error(path: &Path, error: impl std::fmt::Display) -> std::io::Error {
    std::io::Error::other(format!("{}: {error}", path.display()))
}

fn temporary_sibling(path: &Path) -> PathBuf {
    let sequence = TEMP_FILE_SEQUENCE.fetch_add(1, Ordering::Relaxed);
    let name = path
        .file_name()
        .and_then(|name| name.to_str())
        .unwrap_or("workspaces-v3.json");
    path.with_file_name(format!(".{name}.{}.{}.tmp", std::process::id(), sequence))
}

fn write_atomically_with<F>(path: &Path, payload: &[u8], replace: F) -> std::io::Result<()>
where
    F: FnOnce(&Path, &Path) -> std::io::Result<()>,
{
    if let Some(parent) = path
        .parent()
        .filter(|parent| !parent.as_os_str().is_empty())
    {
        std::fs::create_dir_all(parent).map_err(|error| path_error(parent, error))?;
    }
    let temporary = temporary_sibling(path);
    let write_result = (|| {
        let mut file = OpenOptions::new()
            .create_new(true)
            .write(true)
            .open(&temporary)
            .map_err(|error| path_error(&temporary, error))?;
        file.write_all(payload)
            .and_then(|_| file.flush())
            .and_then(|_| file.sync_all())
            .map_err(|error| path_error(&temporary, error))
    })();
    if let Err(error) = write_result {
        let _ = std::fs::remove_file(&temporary);
        return Err(error);
    }
    if let Err(error) = replace(&temporary, path) {
        let _ = std::fs::remove_file(&temporary);
        return Err(path_error(path, error));
    }
    Ok(())
}

#[cfg(not(windows))]
fn replace_file(source: &Path, destination: &Path) -> std::io::Result<()> {
    std::fs::rename(source, destination)
}

#[cfg(windows)]
fn replace_file(source: &Path, destination: &Path) -> std::io::Result<()> {
    use std::os::windows::ffi::OsStrExt;

    const MOVEFILE_REPLACE_EXISTING: u32 = 0x1;
    const MOVEFILE_WRITE_THROUGH: u32 = 0x8;
    #[link(name = "kernel32")]
    unsafe extern "system" {
        fn MoveFileExW(existing: *const u16, replacement: *const u16, flags: u32) -> i32;
    }
    let source = source
        .as_os_str()
        .encode_wide()
        .chain(Some(0))
        .collect::<Vec<_>>();
    let destination = destination
        .as_os_str()
        .encode_wide()
        .chain(Some(0))
        .collect::<Vec<_>>();
    let result = unsafe {
        MoveFileExW(
            source.as_ptr(),
            destination.as_ptr(),
            MOVEFILE_REPLACE_EXISTING | MOVEFILE_WRITE_THROUGH,
        )
    };
    if result == 0 {
        Err(std::io::Error::last_os_error())
    } else {
        Ok(())
    }
}

#[cfg(test)]
fn fixture_status() -> DataStatus {
    DataStatus::fixture("native golden-slice fixture")
}
#[cfg(test)]
#[expect(
    clippy::too_many_arguments,
    reason = "The golden-slice fixture mirrors the complete quote payload."
)]
fn fixture_quote(
    symbol: &str,
    name: &str,
    price: f64,
    prev_close: f64,
    open: f64,
    high: f64,
    low: f64,
    volume: f64,
) -> QuoteState {
    QuoteState {
        symbol: symbol.to_owned(),
        name: name.to_owned(),
        market: if symbol == "JPM" { "NYSE" } else { "NASDAQ" }.to_owned(),
        price,
        prev_close,
        open,
        high,
        low,
        volume,
        universe: None,
        amount: None,
        bids: None,
        asks: None,
        timestamp_iso: None,
        wall_clock_ts: None,
        timestamp_ms: None,
        status: fixture_status(),
    }
}

fn native_api_json(path: &str) -> Result<Vec<u8>, String> {
    let base = std::env::var("KATANA_API_BASE_URL")
        .unwrap_or_else(|_| "http://127.0.0.1:3000".to_owned());
    let authority = base
        .strip_prefix("http://")
        .ok_or_else(|| "KATANA_API_BASE_URL must use http:// for native transport".to_owned())?;
    let (host, base_path) = authority.split_once('/').unwrap_or((authority, ""));
    let target = format!("/{}{}", base_path.trim_end_matches('/'), path);
    let mut stream =
        TcpStream::connect(host).map_err(|error| format!("connect {host}: {error}"))?;
    stream
        .set_read_timeout(Some(Duration::from_secs(12)))
        .map_err(|error| error.to_string())?;
    stream
        .write_all(
            format!(
                "GET {target} HTTP/1.1\r\nHost: {host}\r\nAccept: application/json\r\nConnection: close\r\n\r\n"
            )
            .as_bytes(),
        )
        .map_err(|error| error.to_string())?;
    let mut response = Vec::new();
    stream
        .read_to_end(&mut response)
        .map_err(|error| error.to_string())?;
    let separator = response
        .windows(4)
        .position(|window| window == b"\r\n\r\n")
        .ok_or_else(|| "native provider returned malformed HTTP".to_owned())?;
    let (headers, body) = response.split_at(separator);
    let status = headers
        .split(|byte| *byte == b'\n')
        .next()
        .and_then(|line| line.split(|byte| *byte == b' ').nth(1))
        .and_then(|value| std::str::from_utf8(value).ok())
        .and_then(|value| value.trim().parse::<u16>().ok())
        .ok_or_else(|| "native provider returned malformed status".to_owned())?;
    if !(200..300).contains(&status) {
        return Err(format!("native provider HTTP {status}"));
    }
    Ok(body[4..].to_vec())
}

fn live_quotes(symbols: &[String]) -> Result<Vec<QuoteState>, String> {
    if symbols.is_empty() {
        return Err("live quote request has no symbols".to_owned());
    }
    let query = symbols.join(",");
    let envelope: QuoteEnvelope =
        serde_json::from_slice(&native_api_json(&format!("/api/aquote?symbols={query}"))?)
            .map_err(|error| format!("aquote decode: {error}"))?;
    if !envelope.status.is_live() {
        return Err(format!("aquote status is {:?}", envelope.status.mode));
    }
    Ok(envelope.quotes)
}

fn live_ticks(symbol: &str) -> Result<TradeEnvelope, String> {
    let envelope: TradeEnvelope =
        serde_json::from_slice(&native_api_json(&format!("/api/atrade?symbol={symbol}"))?)
            .map_err(|error| format!("atrade decode: {error}"))?;
    if envelope.ticks.is_empty() || !envelope.status.is_live() {
        return Err(format!("atrade status is {:?}", envelope.status.mode));
    }
    Ok(envelope)
}

#[cfg(test)]
fn fixture_quotes() -> Vec<QuoteState> {
    vec![
        fixture_quote(
            "AAPL",
            "苹果",
            228.44,
            226.10,
            226.80,
            229.30,
            225.90,
            48_213_000.0,
        ),
        fixture_quote(
            "NVDA",
            "英伟达",
            142.72,
            139.90,
            140.20,
            143.60,
            139.50,
            195_640_000.0,
        ),
        fixture_quote(
            "MSFT",
            "微软",
            448.13,
            450.60,
            450.10,
            451.20,
            446.70,
            17_890_000.0,
        ),
        fixture_quote(
            "TSLA",
            "特斯拉",
            262.35,
            254.70,
            255.50,
            264.80,
            253.90,
            88_450_000.0,
        ),
        fixture_quote(
            "AMZN",
            "亚马逊",
            197.61,
            199.20,
            198.90,
            199.60,
            196.80,
            31_270_000.0,
        ),
        fixture_quote(
            "META",
            "Meta 平台",
            583.40,
            577.20,
            578.00,
            585.90,
            575.60,
            12_340_000.0,
        ),
        fixture_quote(
            "GOOGL",
            "谷歌 A",
            178.92,
            180.40,
            180.10,
            180.80,
            178.20,
            21_560_000.0,
        ),
        fixture_quote(
            "JPM",
            "摩根大通",
            211.85,
            209.30,
            209.80,
            212.40,
            209.10,
            8_920_000.0,
        ),
    ]
}

#[cfg(test)]
fn fixture_order_book(symbol: &str) -> OrderBookState {
    let mid = fixture_quotes()
        .into_iter()
        .find(|quote| quote.symbol == symbol)
        .map(|quote| quote.price)
        .unwrap_or(228.44);
    let asks = (1..=14)
        .map(|level| OrderBookLevel {
            price: mid + level as f64 * 0.05,
            quantity: 120.0 + ((level * 37) % 180) as f64,
        })
        .collect();
    let bids = (1..=14)
        .map(|level| OrderBookLevel {
            price: mid - level as f64 * 0.05,
            quantity: 110.0 + ((level * 43) % 170) as f64,
        })
        .collect();
    OrderBookState {
        symbol: symbol.to_owned(),
        bids,
        asks,
        timestamp_ms: None,
        status: fixture_status(),
    }
}

#[cfg(test)]
fn fixture_ticks(symbol: &str, price: f64) -> Vec<katana_data::TradeTick> {
    (0..44)
        .map(|index| katana_data::TradeTick {
            symbol: symbol.to_owned(),
            time: format!("09:{:02}:{:02}", 30 + index / 60, index % 60),
            price: price + ((index % 9) as f64 - 4.0) * 0.03,
            quantity: 25.0 + ((index * 31) % 420) as f64,
            timestamp_ms: 1_724_000_000 + index as i64 * 1_000,
            side: if index % 3 == 0 {
                katana_data::TradeSide::Sell
            } else {
                katana_data::TradeSide::Buy
            },
            status: fixture_status(),
        })
        .collect()
}

fn native_lane_view(
    context: &PanelMountContext,
    surface: PanelSurface,
    window: &mut Window,
    app: &mut App,
) -> Option<AnyView> {
    let kind = context.panel.r#type.as_str();
    let symbol = context.symbol.as_str();
    let theme = &context.theme;
    match (surface, kind) {
        (PanelSurface::Table, _) => {
            let mount = table_panel_mount(context.clone())?;
            if !matches!(
                mount.kind,
                katana_panels::table_panels::TablePanelKind::Watchlist
                    | katana_panels::table_panels::TablePanelKind::Screener
                    | katana_panels::table_panels::TablePanelKind::Positions
                    | katana_panels::table_panels::TablePanelKind::OptionChain
            ) {
                return None;
            }
            let quotes = live_quotes(&[symbol.to_owned()]).ok()?;
            let model = fixture_table_view_model(mount.kind, mount.config, quotes);
            Some(
                app.new(|cx| table_panel_view(model, theme.clone(), window, cx))
                    .into(),
            )
        }
        (PanelSurface::Market, "chart") => {
            let MarketPanelConfig::Chart(config) = market_panel_mount(context.clone())?.config
            else {
                return None;
            };
            let quote = live_quotes(&[symbol.to_owned()]).ok()?.into_iter().next()?;
            Some(
                app.new(|_| PriceChartPanel::with_config(quote, theme.clone(), config))
                    .into(),
            )
        }
        (PanelSurface::Market, "orderbook") => {
            let MarketPanelConfig::OrderBook(config) = market_panel_mount(context.clone())?.config
            else {
                return None;
            };
            let quote = live_quotes(&[symbol.to_owned()]).ok()?.into_iter().next()?;
            let order_book = OrderBookState {
                symbol: symbol.to_owned(),
                bids: quote.bids.unwrap_or_default(),
                asks: quote.asks.unwrap_or_default(),
                timestamp_ms: quote.timestamp_ms,
                status: quote.status,
            };
            Some(
                app.new(|_| OrderBookPanel::with_config(order_book, theme.clone(), config))
                    .into(),
            )
        }
        (PanelSurface::Market, "tape") => {
            let MarketPanelConfig::Tape(config) = market_panel_mount(context.clone())?.config
            else {
                return None;
            };
            let entity = app.new(|_| TapePanel::with_config(symbol, theme.clone(), config));
            let ticks = live_ticks(symbol).ok()?.ticks;
            entity.update(app, |panel, _| panel.update_ticks(ticks));
            Some(entity.into())
        }
        (PanelSurface::Orderflow, "footprint") => {
            let ticks = live_ticks(symbol).ok()?.ticks;
            let view = FootprintPanelView::live(symbol, theme.clone(), &ticks)?;
            Some(app.new(|_| view).into())
        }
        (PanelSurface::Orderflow, _) => None,
        (PanelSurface::Quant, _) => None,
        (PanelSurface::System, _) => None,
        (PanelSurface::Market, _) => None,
    }
}

struct UnavailableView {
    panel_type: String,
    theme: ThemeTokens,
}

impl Render for UnavailableView {
    fn render(&mut self, _window: &mut Window, _cx: &mut Context<Self>) -> impl IntoElement {
        div()
            .size_full()
            .flex()
            .flex_col()
            .items_center()
            .justify_center()
            .gap(px(8.0))
            .bg(shell_color(&self.theme.colors.surface))
            .text_color(shell_color(&self.theme.colors.foreground_muted))
            .child(format!("{} · LIVE PROVIDER UNAVAILABLE", self.panel_type))
            .child("No fixture fallback is permitted")
    }
}

fn mount_native_tab(
    tab: &workspace_dock::DockTabPlan,
    window: &mut Window,
    app: &mut App,
) -> Arc<dyn PanelView> {
    let view = native_lane_view(&tab.mount, tab.surface, window, app)
        .unwrap_or_else(|| {
            app.new(|_| UnavailableView {
                panel_type: tab.mount.panel.r#type.to_string(),
                theme: tab.mount.theme.clone(),
            })
            .into()
        });
    let panel = app.new(|cx| NativePanel::new(tab.title.clone(), view, cx.focus_handle()));
    Arc::new(panel)
}

/// Dock adapter for a concrete native panel view. Every persisted tab owns a
/// GPUI entity and every registered type is mounted before reaching this edge.
struct NativePanel {
    title: SharedString,
    view: AnyView,
    focus_handle: FocusHandle,
}

impl NativePanel {
    fn new(title: impl Into<SharedString>, view: AnyView, focus_handle: FocusHandle) -> Self {
        Self {
            title: title.into(),
            view,
            focus_handle,
        }
    }
}

impl EventEmitter<PanelEvent> for NativePanel {}

impl Focusable for NativePanel {
    fn focus_handle(&self, _: &App) -> FocusHandle {
        self.focus_handle.clone()
    }
}

impl Render for NativePanel {
    fn render(&mut self, _window: &mut Window, _cx: &mut Context<Self>) -> impl IntoElement {
        div().size_full().child(self.view.clone())
    }
}

impl Panel for NativePanel {
    fn panel_name(&self) -> &'static str {
        "katana-native-panel"
    }

    fn tab_name(&self, _: &App) -> Option<SharedString> {
        Some(self.title.clone())
    }

    fn title(&mut self, _window: &mut Window, _cx: &mut Context<Self>) -> impl IntoElement {
        div().text_sm().child(self.title.clone())
    }
}

/// The KATANAview terminal shell. Theme and Dock state are projections of the
/// active Workspace snapshot, never independent authorities.
pub struct Shell {
    theme_kind: ThemeKind,
    theme: ThemeTokens,
    workspaces: WorkspaceCollection,
    store: WorkspaceStore,
    replay: ReplayState,
    risk_lock: TradingLockState,
    command_feedback: String,
    dock: Entity<DockArea>,
    dock_generation: Arc<AtomicU64>,
    selected_preset: usize,
}

fn workspace_theme(workspace: &Workspace) -> (ThemeKind, ThemeTokens) {
    let kind = ThemeKind::from_id(workspace.theme.id()).unwrap_or(ThemeKind::Dark);
    (kind, kind.tokens())
}

fn cycle_active_workspace_theme_state(
    collection: &WorkspaceCollection,
) -> Option<(WorkspaceCollection, ThemeReference)> {
    let mut workspace = collection.active()?.clone();
    workspace.theme = workspace.theme.cycle();
    let theme = workspace.theme;
    Some((collection.update_active(workspace), theme))
}

fn generation_is_current(generation: &AtomicU64, callback_generation: u64) -> bool {
    generation.load(Ordering::Acquire) == callback_generation
}

fn next_workspace_id(collection: &WorkspaceCollection) -> String {
    let mut sequence = collection.workspaces.len() + 1;
    loop {
        let candidate = format!("ws-{sequence}");
        if collection
            .workspaces
            .iter()
            .all(|workspace| workspace.id != candidate)
        {
            return candidate;
        }
        sequence += 1;
    }
}

impl Shell {
    pub fn new(
        workspaces: WorkspaceCollection,
        store: WorkspaceStore,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) -> Self {
        let dock = cx.new(|cx| DockArea::new("katana-workspace", Some(1), window, cx));
        let mut shell = Self {
            theme_kind: ThemeKind::Dark,
            theme: ThemeKind::Dark.tokens(),
            workspaces,
            store,
            replay: ReplayState::default(),
            risk_lock: initial_lock_state(),
            command_feedback: "READY · enter a GO command".to_owned(),
            dock,
            dock_generation: Arc::new(AtomicU64::new(0)),
            selected_preset: 0,
        };
        shell.sync_active_workspace(window, cx);
        shell
    }

    /// The only active Workspace → Shell/theme/Dock synchronization boundary.
    /// Deferred callbacks are tagged before any GPUI entities are constructed.
    pub fn sync_active_workspace(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        let workspace = self
            .workspaces
            .active()
            .cloned()
            .unwrap_or_else(|| default_workspace("AAPL"));
        let (theme_kind, theme) = workspace_theme(&workspace);
        self.theme_kind = theme_kind;
        self.theme = theme.clone();
        let generation = self.dock_generation.fetch_add(1, Ordering::AcqRel) + 1;
        let plan = match workspace_dock::build_dock_plan(&workspace, &theme, "AAPL") {
            Ok(plan) => plan,
            Err(issues) => {
                self.command_feedback = format!(
                    "WORKSPACE {} · DOCK UNAVAILABLE · {}",
                    workspace.id,
                    issues
                        .iter()
                        .map(|issue| format!("{}: {}", issue.location, issue.message))
                        .collect::<Vec<_>>()
                        .join("; ")
                );
                return;
            }
        };

        let generation_gate = self.dock_generation.clone();
        let dock = self.dock.clone();
        window.defer(cx, move |window, app| {
            if !generation_is_current(&generation_gate, generation) {
                return;
            }
            let Some(item) =
                workspace_dock::build_dock_item(&plan, &dock, window, app, mount_native_tab)
            else {
                return;
            };
            if !generation_is_current(&generation_gate, generation) {
                return;
            }
            dock.update(app, |dock, cx| {
                if generation_is_current(&generation_gate, generation) {
                    dock.set_center(item, window, cx);
                }
            });
        });
    }

    fn save_feedback(&mut self, success: String) {
        self.command_feedback = match self.store.save(&self.workspaces) {
            Ok(()) => success,
            Err(error) => format!(
                "{success} · SAVE ERROR {} · {error}",
                self.store.path().display()
            ),
        };
    }

    pub fn theme_kind(&self) -> ThemeKind {
        self.theme_kind
    }

    pub fn cycle_active_workspace_theme(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        let Some((workspaces, theme)) = cycle_active_workspace_theme_state(&self.workspaces) else {
            self.command_feedback = "THEME ERROR · no active Workspace".to_owned();
            return;
        };
        self.workspaces = workspaces;
        self.sync_active_workspace(window, cx);
        self.save_feedback(format!("THEME {}", theme.id()));
    }

    pub fn replay_state(&self) -> &ReplayState {
        &self.replay
    }

    pub fn toggle_replay(&mut self) {
        self.replay = if !self.replay.replay {
            enter_replay(&self.replay)
        } else {
            toggle_replay_playing(&self.replay)
        };
    }

    pub fn replay_enter(&mut self) {
        self.replay = enter_replay(&self.replay);
    }

    pub fn replay_pause(&mut self) {
        self.replay = pause_replay(&self.replay);
    }

    pub fn replay_step(&mut self, steps: i64) {
        self.replay = step_replay(&self.replay, steps);
    }

    pub fn replay_exit(&mut self) {
        self.replay = exit_replay(&self.replay);
    }

    /// The DOM submits an intent to the single RiskGate boundary. The shell
    /// records rejection without mutating trading state or transport.
    pub fn submit_dom_order(&mut self, intent: &OrderIntent) {
        let verdict = evaluate_intent(intent, self.risk_lock);
        self.command_feedback = format!("DOM ORDER · REJECTED · {}", verdict.reason);
    }

    pub fn risk_lock(&self) -> TradingLockState {
        self.risk_lock
    }

    pub fn toggle_risk_lock(&mut self) {
        self.risk_lock = if self.risk_lock.locked {
            unlock(self.risk_lock)
        } else {
            relock(self.risk_lock)
        };
    }

    pub fn command_feedback(&self) -> &str {
        &self.command_feedback
    }

    /// Parse and execute domain-approved commands. Workspace-affecting intents
    /// always pass through the same generation-gated sync path.
    pub fn submit_command(&mut self, raw: &str, window: &mut Window, cx: &mut Context<Self>) {
        let plan = parse_go_bar(raw);
        if let Some(error) = plan.error {
            self.command_feedback = format!("ERROR {} · {}", error.code, error.message);
            return;
        }
        match plan.intent.as_ref() {
            Some(CommandIntent::Theme) => {
                self.cycle_active_workspace_theme(window, cx);
                return;
            }
            Some(CommandIntent::BareSymbol { symbol }) => {
                if let Some(mut workspace) = self.workspaces.active().cloned() {
                    workspace.group_quotes =
                        route_global_entry_symbol(&workspace.group_quotes, symbol.clone());
                    self.workspaces = self.workspaces.update_active(workspace);
                    self.sync_active_workspace(window, cx);
                    self.save_feedback(plan.summary.unwrap_or_else(|| format!("SYMBOL {symbol}")));
                    return;
                }
            }
            _ => {}
        }
        self.command_feedback = plan
            .summary
            .or_else(|| plan.steps.last().cloned())
            .unwrap_or_else(|| "COMMAND ACCEPTED".to_owned());
    }

    pub fn workspace_collection(&self) -> &WorkspaceCollection {
        &self.workspaces
    }

    pub fn active_workspace(&self) -> Option<&Workspace> {
        self.workspaces.active()
    }

    pub fn switch_workspace(
        &mut self,
        id: &str,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) -> bool {
        if self
            .workspaces
            .workspaces
            .iter()
            .all(|workspace| workspace.id != id)
        {
            return false;
        }
        self.workspaces = self.workspaces.switch(id);
        self.sync_active_workspace(window, cx);
        self.save_feedback(format!("WORKSPACE {id}"));
        true
    }

    pub fn cycle_workspace(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        if self.workspaces.workspaces.len() < 2 {
            return;
        }
        let active_index = self
            .workspaces
            .workspaces
            .iter()
            .position(|workspace| workspace.id == self.workspaces.active_id)
            .unwrap_or(0);
        let next = (active_index + 1) % self.workspaces.workspaces.len();
        let id = self.workspaces.workspaces[next].id.clone();
        self.switch_workspace(&id, window, cx);
    }

    pub fn set_active_workspace_tab(
        &mut self,
        container_id: &str,
        instance_id: &str,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) {
        let Some(workspace) = self.workspaces.active() else {
            return;
        };
        let updated = set_active_tab(workspace, container_id, instance_id);
        if updated == *workspace {
            return;
        }
        self.workspaces = self.workspaces.update_active(updated);
        self.sync_active_workspace(window, cx);
        self.save_feedback(format!("TAB {instance_id}"));
    }

    /// Layout/config editors commit their complete active Workspace through
    /// this same boundary; stale generation callbacks cannot publish it later.
    pub fn replace_active_workspace(
        &mut self,
        workspace: Workspace,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) -> bool {
        if workspace.id != self.workspaces.active_id {
            return false;
        }
        self.workspaces = self.workspaces.update_active(workspace);
        self.sync_active_workspace(window, cx);
        self.save_feedback("WORKSPACE UPDATED".to_owned());
        true
    }

    pub fn selected_template(&self) -> Option<&katana_domain::WorkspacePreset> {
        let presets = template_catalog().presets();
        (!presets.is_empty()).then(|| &presets[self.selected_preset % presets.len()])
    }

    pub fn cycle_template_picker(&mut self) {
        let count = template_catalog().presets().len();
        if count != 0 {
            self.selected_preset = (self.selected_preset + 1) % count;
        }
    }

    pub fn instantiate_selected_template(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        let Some(preset) = self.selected_template().cloned() else {
            self.command_feedback = "TEMPLATE ERROR · catalog is empty".to_owned();
            return;
        };
        let workspace_id = next_workspace_id(&self.workspaces);
        let name = preset.title.clone();
        let symbol = self
            .workspaces
            .active()
            .and_then(|workspace| workspace.group_quotes.get(&katana_domain::LinkGroup::A))
            .cloned()
            .unwrap_or_else(|| "AAPL".to_owned());
        match instantiate_template(&preset, &workspace_id, &name, &symbol) {
            Ok(workspace) => {
                self.workspaces.workspaces.push(workspace);
                self.workspaces.active_id = workspace_id.clone();
                self.sync_active_workspace(window, cx);
                self.save_feedback(format!("TEMPLATE {} · WORKSPACE {workspace_id}", preset.id));
            }
            Err(issues) => {
                self.command_feedback = format!("TEMPLATE {} · INVALID · {issues:?}", preset.id);
            }
        }
    }

    pub fn persistence_path(&self) -> &Path {
        self.store.path()
    }

    pub fn registered_panel_count(&self) -> usize {
        registered_specs().len()
    }
}

fn shell_color(hex: &str) -> gpui::Rgba {
    let value = hex.trim_start_matches('#');
    let parsed = u32::from_str_radix(value, 16).unwrap_or(0x101419);
    gpui::rgb(if value.len() == 6 { parsed } else { 0x101419 })
}
impl Drop for Shell {
    fn drop(&mut self) {
        if let Err(error) = self.store.save(&self.workspaces) {
            eprintln!(
                "katana-app: workspace persistence failed at {}: {error}",
                self.store.path().display()
            );
        }
    }
}

impl Render for Shell {
    fn render(&mut self, _window: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let active = self.active_workspace();
        let workspace_name = active
            .map(|workspace| workspace.name.clone())
            .unwrap_or_else(|| "Default Workspace".to_owned());
        let symbol = active
            .and_then(|workspace| workspace.group_quotes.get(&katana_domain::LinkGroup::A))
            .cloned()
            .unwrap_or_else(|| "AAPL".to_owned());
        let template_label = self
            .selected_template()
            .map(|preset| format!("{:?} · {} · {}", preset.family, preset.id, preset.title))
            .unwrap_or_else(|| "catalog unavailable".to_owned());
        let catalog_family_count = template_catalog().families().len();
        let catalog_preset_count = template_catalog().presets().len();
        let colors = &self.theme.colors;
        let replay_label = if self.replay.playing {
            "REPLAY  PLAYING"
        } else {
            "REPLAY  PAUSED"
        };
        let risk_label = if self.risk_lock.locked {
            "PAPER  LOCKED · 演示模式：交易已锁定"
        } else {
            "PAPER  ARMED · PAPER 仍禁止真实副作用"
        };
        let theme_control = div()
            .id("shell-theme")
            .child(format!("THEME  {}", self.theme_kind.id()))
            .on_click(cx.listener(|this, _, window, cx| {
                this.cycle_active_workspace_theme(window, cx);
                cx.notify();
            }));
        let replay_control = div()
            .id("shell-replay")
            .child(replay_label)
            .on_click(cx.listener(|this, _, _, cx| {
                this.toggle_replay();
                cx.notify();
            }));
        let risk_control = div()
            .id("shell-risk")
            .child(risk_label)
            .on_click(cx.listener(|this, _, _, cx| {
                this.toggle_risk_lock();
                cx.notify();
            }));
        let workspace_control = div()
            .id("shell-workspace")
            .child(format!("▣  {workspace_name}"))
            .on_click(cx.listener(|this, _, window, cx| {
                this.cycle_workspace(window, cx);
                cx.notify();
            }));
        let template_picker = div()
            .id("shell-template-picker")
            .child(format!(
                "TEMPLATE  {template_label}  [{catalog_family_count} families / {catalog_preset_count} presets]"
            ))
            .on_click(cx.listener(|this, _, _, cx| {
                this.cycle_template_picker();
                cx.notify();
            }));
        let template_create = div()
            .id("shell-template-create")
            .child("＋  CREATE WORKSPACE")
            .on_click(cx.listener(|this, _, window, cx| {
                this.instantiate_selected_template(window, cx);
                cx.notify();
            }));
        let ticker = "日经225 38,168.80 ▼ -0.47%    富时100 8287.55 ▲ +0.07%    德国DAX 19,608.68 ▲ +0.94%    美元指数 105.80 ▼ -0.01%    WTI原油 68.63 ▼"
            .to_owned();
        let shell_surface = shell_color(&colors.surface);
        let shell_variant = shell_color(&colors.surface_variant);
        let outline = shell_color(&colors.outline_variant);
        div()
            .flex()
            .flex_col()
            .size_full()
            .bg(shell_color(&colors.background))
            .text_color(shell_color(&colors.foreground))
            .child(
                div()
                    .flex()
                    .items_center()
                    .h(px(40.0))
                    .px(px(10.0))
                    .gap(px(14.0))
                    .bg(shell_variant)
                    .border_b_1()
                    .border_color(outline)
                    .child(div().text_color(shell_color(&colors.primary)).child("MKT"))
                    .child("终端  PRO")
                    .child(
                        div()
                            .text_color(shell_color(&colors.primary))
                            .child("DESK · Live Market"),
                    )
                    .child("LAB")
                    .child(
                        div()
                            .id("shell-go")
                            .h(px(24.0))
                            .w(px(180.0))
                            .px(px(8.0))
                            .items_center()
                            .bg(shell_surface)
                            .border_1()
                            .border_color(shell_color(&colors.primary))
                            .child(format!("GO  {} / BTC", symbol))
                            .on_click(cx.listener(|this, _, window, cx| {
                                this.submit_command("AAPL", window, cx);
                                cx.notify();
                            })),
                    )
                    .child("↩")
                    .child("▦  面板")
                    .child("⌛  回测实验室")
                    .child(theme_control),
            )
            .child(
                div()
                    .h(px(32.0))
                    .px(px(10.0))
                    .items_center()
                    .bg(shell_surface)
                    .text_color(shell_color(&colors.foreground_muted))
                    .text_xs()
                    .child(ticker),
            )
            .child(
                div()
                    .h(px(30.0))
                    .px(px(10.0))
                    .items_center()
                    .gap(px(14.0))
                    .bg(shell_variant)
                    .border_b_1()
                    .border_color(outline)
                    .text_xs()
                    .child(replay_control)
                    .child("CASE  DEFAULT")
                    .child("SOURCE  FIXTURE")
                    .child("EVIDENCE  READY"),
            )
            .child(
                div()
                    .flex()
                    .h(px(34.0))
                    .px(px(10.0))
                    .items_center()
                    .gap(px(14.0))
                    .bg(shell_surface)
                    .border_b_1()
                    .border_color(outline)
                    .child(workspace_control)
                    .child(template_picker)
                    .child(template_create),
            )
            .child(div().flex_grow().child(self.dock.clone()))
            .child(
                div()
                    .flex()
                    .items_center()
                    .h(px(22.0))
                    .px(px(10.0))
                    .gap(px(12.0))
                    .bg(shell_variant)
                    .border_t_1()
                    .border_color(outline)
                    .child("FIXTURE · native baseline")
                    .child(risk_control)
                    .child(format!("GO STATUS · {}", self.command_feedback)),
            )
    }
}

/// Start the native GPUI application. Window initialization failures are
/// emitted as actionable diagnostics and terminate with a non-zero status.
pub fn run_native() {
    STARTUP_FAILED.store(false, Ordering::Relaxed);
    let application = gpui::Application::new();
    application.run(|cx| {
        gpui_component::init(cx);
        let store = WorkspaceStore::default();
        let workspaces = store.load();
        let result = cx.open_window(
            WindowOptions {
                titlebar: Some(TitlebarOptions {
                    title: Some("KATANAview".into()),
                    ..Default::default()
                }),
                ..Default::default()
            },
            |window, cx| {
                let shell = cx.new(|cx| Shell::new(workspaces.clone(), store.clone(), window, cx));
                cx.new(|cx| Root::new(shell, window, cx))
            },
        );
        if let Err(error) = result {
            STARTUP_FAILED.store(true, Ordering::Relaxed);
            eprintln!("katana-app: failed to initialize native KATANAview window: {error:#}");
            cx.quit();
        }
    });
    if STARTUP_FAILED.load(Ordering::Relaxed) {
        std::process::exit(1);
    }
}

/// Kept as a small machine-readable integration contract for diagnostics.
pub fn startup_contract() -> &'static str {
    "katana-app -> GPUI Root/Shell -> gpui-component DockArea -> katana-panels domain registry"
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn store_recovers_invalid_payload_with_default_workspace() {
        let path = std::env::temp_dir().join("katana-invalid-workspace.json");
        std::fs::write(&path, "not-json").unwrap();
        let collection = WorkspaceStore::new(&path).load();
        assert_eq!(collection.active_id, "ws-1");
        assert!(collection.active().is_some());
        let _ = std::fs::remove_file(path);
    }

    #[test]
    fn store_round_trips_workspace_collection() {
        let path = std::env::temp_dir().join("katana-workspace-roundtrip.json");
        let store = WorkspaceStore::new(&path);
        let expected = WorkspaceCollection::default();
        store.save(&expected).unwrap();
        let restored = store.load();
        assert_eq!(restored.active_id, expected.active_id);
        assert_eq!(restored.workspaces.len(), expected.workspaces.len());
        let _ = std::fs::remove_file(path);
    }

    #[test]
    fn store_prefers_v3_and_migrates_v2_fallback_without_deleting_it() {
        let root = std::env::temp_dir().join(format!(
            "katana-store-fallback-{}-{}",
            std::process::id(),
            TEMP_FILE_SEQUENCE.fetch_add(1, Ordering::Relaxed)
        ));
        let v3 = root.join("workspaces-v3.json");
        let v2 = root.join("workspaces-v2.json");
        std::fs::create_dir_all(&root).unwrap();
        let mut legacy = WorkspaceCollection::default();
        legacy.workspaces[0].name = "Legacy retained".into();
        std::fs::write(&v2, serde_json::to_vec_pretty(&legacy).unwrap()).unwrap();

        let store = WorkspaceStore::with_legacy_path(&v3, &v2);
        let migrated = store.load();
        assert_eq!(migrated.active().unwrap().name, "Legacy retained");
        assert!(v2.exists());
        let envelope: Value = serde_json::from_slice(&std::fs::read(&v3).unwrap()).unwrap();
        assert_eq!(envelope["schemaVersion"], 3);

        let mut preferred = migrated;
        preferred.workspaces[0].name = "V3 preferred".into();
        store.save(&preferred).unwrap();
        assert_eq!(store.load().active().unwrap().name, "V3 preferred");
        let _ = std::fs::remove_dir_all(root);
    }

    #[test]
    fn failed_replace_never_truncates_published_workspace_json() {
        let path = std::env::temp_dir().join(format!(
            "katana-atomic-failure-{}-{}.json",
            std::process::id(),
            TEMP_FILE_SEQUENCE.fetch_add(1, Ordering::Relaxed)
        ));
        let original = br#"{"schemaVersion":3,"activeId":"old","workspaces":[]}"#;
        std::fs::write(&path, original).unwrap();
        let error = write_atomically_with(&path, b"{partial", |_, _| {
            Err(std::io::Error::new(
                std::io::ErrorKind::PermissionDenied,
                "injected replace failure",
            ))
        })
        .unwrap_err();
        assert!(error.to_string().contains(path.to_string_lossy().as_ref()));
        assert_eq!(std::fs::read(&path).unwrap(), original);
        let _ = std::fs::remove_file(path);
    }

    #[test]
    fn workspace_theme_cycle_is_shared_and_workspace_scoped() {
        let mut first = default_workspace("AAPL");
        first.theme = ThemeReference::Light;
        let mut second = default_workspace("MSFT");
        second.id = "ws-2".into();
        second.name = "Second".into();
        second.theme = ThemeReference::Terminal;
        let mut collection = WorkspaceCollection {
            active_id: first.id.clone(),
            workspaces: vec![first, second],
        };

        for expected in [
            ThemeReference::Dark,
            ThemeReference::Terminal,
            ThemeReference::Light,
        ] {
            let (next, actual) = cycle_active_workspace_theme_state(&collection).unwrap();
            assert_eq!(actual, expected);
            collection = next;
        }
        assert_eq!(collection.workspaces[0].theme, ThemeReference::Light);
        assert_eq!(collection.workspaces[1].theme, ThemeReference::Terminal);
    }

    #[test]
    fn v3_restart_restores_theme_filters_tabs_layout_and_active_workspace() {
        let path = std::env::temp_dir().join(format!(
            "katana-v3-restart-{}-{}.json",
            std::process::id(),
            TEMP_FILE_SEQUENCE.fetch_add(1, Ordering::Relaxed)
        ));
        let store = WorkspaceStore::new(&path);
        let mut first = default_workspace("AAPL");
        first.theme = ThemeReference::Light;
        first
            .filters
            .insert("market".into(), serde_json::json!("leaders"));
        let container_id = first.containers[0].id.clone();
        let active_id = first.containers[0].active_id.clone();
        let retained_layout = first.layout.clone();
        let mut second = default_workspace("MSFT");
        second.id = "ws-2".into();
        second.name = "Independent".into();
        second.theme = ThemeReference::Terminal;
        let expected = WorkspaceCollection {
            active_id: second.id.clone(),
            workspaces: vec![first, second],
        };
        store.save(&expected).unwrap();

        let restored = store.load();
        assert_eq!(restored.active_id, "ws-2");
        assert_eq!(restored.workspaces[0].theme, ThemeReference::Light);
        assert_eq!(
            restored.workspaces[0].filters["market"],
            serde_json::json!("leaders")
        );
        assert_eq!(restored.workspaces[0].layout, retained_layout);
        assert_eq!(restored.workspaces[0].containers[0].id, container_id);
        assert_eq!(restored.workspaces[0].containers[0].active_id, active_id);
        let _ = std::fs::remove_file(path);
    }

    #[test]
    fn dock_generation_rejects_stale_callbacks() {
        let generation = AtomicU64::new(7);
        assert!(!generation_is_current(&generation, 6));
        assert!(generation_is_current(&generation, 7));
        generation.store(8, Ordering::Release);
        assert!(!generation_is_current(&generation, 7));
    }

    #[test]
    fn workspace_theme_and_every_mount_context_share_complete_tokens() {
        let mut workspace = default_workspace("AAPL");
        workspace.theme = ThemeReference::Terminal;
        let (kind, tokens) = workspace_theme(&workspace);
        let plan = workspace_dock::build_dock_plan(&workspace, &tokens, "AAPL").unwrap();
        assert_eq!(kind, ThemeKind::Terminal);
        assert!(
            plan.rows
                .iter()
                .flat_map(|row| &row.containers)
                .flat_map(|container| &container.tabs)
                .all(|tab| tab.mount.theme == tokens)
        );
    }

    #[test]
    fn native_catalog_control_enumerates_the_complete_catalog() {
        assert_eq!(template_catalog().families().len(), 8);
        assert_eq!(template_catalog().presets().len(), 31);
    }

    #[test]
    fn shell_registry_uses_domain_count() {
        assert_eq!(registered_specs().len(), 42);
        assert!(startup_contract().contains("DockArea"));
    }

    #[test]
    fn golden_slice_fixture_counts_and_symbols_are_real() {
        let quotes = fixture_quotes();
        assert_eq!(quotes.len(), 8);
        assert_eq!(
            quotes
                .iter()
                .map(|quote| quote.symbol.as_str())
                .collect::<Vec<_>>(),
            [
                "AAPL", "NVDA", "MSFT", "TSLA", "AMZN", "META", "GOOGL", "JPM"
            ]
        );
        assert_eq!(quotes[0].price, 228.44);
        let book = fixture_order_book("AAPL");
        assert_eq!(book.asks.len(), 14);
        assert_eq!(book.bids.len(), 14);
        assert!(book.asks.iter().all(|level| level.quantity > 0.0));
        assert!(book.bids.iter().all(|level| level.quantity > 0.0));
        assert_eq!(fixture_ticks("AAPL", 228.44).len(), 44);
    }

    #[test]
    fn golden_slice_risk_gate_rejects_dom_order_without_side_effect() {
        let intent = katana_domain::OrderIntent {
            kind: katana_domain::OrderIntentKind::Limit,
            symbol: "AAPL".to_owned(),
            side: Some(katana_domain::OrderSide::Buy),
            qty: Some(10.0),
            price: Some(228.40),
            reduce_only: false,
            post_only: false,
            confirm_token: None,
        };
        let verdict = evaluate_intent(&intent, initial_lock_state());
        assert_eq!(verdict.decision, katana_domain::RiskDecision::Rejected);
        assert!(verdict.reason.contains("RiskGate") || verdict.reason.contains("锁定"));
    }
    #[test]
    fn coverage_report_rejects_placeholder_surface_mappings() {
        let report: serde_json::Value =
            serde_json::from_str(include_str!("../fixtures/golden-slice-coverage.json")).unwrap();
        let surfaces = report["surfaces"].as_object().unwrap();
        assert_eq!(surfaces.len(), 5);
        for value in surfaces.values() {
            let text = value.as_str().unwrap().to_ascii_lowercase();
            assert!(!text.contains("pending"));
            assert!(!text.contains("primitive"));
            assert!(!text.contains("empty"));
            assert!(!text.contains("lane ready"));
        }
    }
}
