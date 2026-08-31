//! KATANAview-owned visual tokens and baseline metadata.
//!
//! The values in this crate are the product visual source of truth.  GPUI and
//! gpui-component may provide behavior and layout primitives, but they must not
//! replace these values with their default theme.  This crate intentionally has
//! no GPUI dependency so that render and shell code can consume the same,
//! serializable contract.
//!
//! Source mapping: `app/globals.css` supplies the Material/light/dark/TV color
//! roles, `app/terminal.css` supplies shell/panel/DOM/Tape dimensions, and
//! `lib/interactionTokens.ts` supplies high-frequency rendering defaults.
//! `app/layout.tsx` supplies font/icon resource metadata.  The source mapping
//! table is exposed by [`source_mappings`].
//!
//! The fields added beyond the Wave 0 contract are grouped by source family:
//! terminal aliases, link/heatmap hues, orderflow limits, interaction safety
//! defaults, and resource/baseline metadata.  They prevent each render lane
//! from recreating semantic constants while leaving the original field names
//! and serialized roles intact.

use serde::{Deserialize, Serialize};

#[derive(Clone, Copy, Debug, Eq, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
#[derive(Default)]
pub enum ThemeKind {
    Light,
    #[default]
    Dark,
    Terminal,
}


impl ThemeKind {
    /// Construct the complete KATANAview token set for this theme.
    pub fn tokens(self) -> ThemeTokens {
        ThemeTokens::for_kind(self)
    }

    pub fn id(self) -> &'static str {
        match self {
            Self::Light => "light",
            Self::Dark => "dark",
            Self::Terminal => "terminal",
        }
    }

    pub fn from_id(id: &str) -> Option<Self> {
        match id {
            "light" => Some(Self::Light),
            "dark" => Some(Self::Dark),
            "terminal" => Some(Self::Terminal),
            _ => None,
        }
    }
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct ThemeTokens {
    pub kind: ThemeKind,
    pub colors: ColorTokens,
    pub typography: TypographyTokens,
    pub spacing: SpacingTokens,
    pub density: DensityTokens,
    pub borders: BorderTokens,
    pub states: StateTokens,
    pub chart: ChartTokens,
    /// Explicit aliases for terminal price/chart CSS variables.
    pub terminal: TerminalColorTokens,
    pub links: LinkGroupTokens,
    pub heatmap: HeatmapTokens,
    pub orderflow: OrderflowTokens,
    pub interaction: InteractionTokens,
    pub resources: ResourceTokens,
}

impl ThemeTokens {
    pub fn for_kind(kind: ThemeKind) -> Self {
        match kind {
            ThemeKind::Light => light_tokens(),
            ThemeKind::Dark => dark_tokens(),
            ThemeKind::Terminal => terminal_tokens(),
        }
    }

    pub fn light() -> Self {
        Self::for_kind(ThemeKind::Light)
    }

    pub fn dark() -> Self {
        Self::for_kind(ThemeKind::Dark)
    }

    pub fn terminal() -> Self {
        Self::for_kind(ThemeKind::Terminal)
    }

    /// Read a semantic visual state without making consumers know token layout.
    pub fn state_color(&self, state: VisualState) -> &str {
        match state {
            VisualState::Up => &self.states.up,
            VisualState::Down => &self.states.down,
            VisualState::Live => &self.states.live,
            VisualState::Stale => &self.states.stale,
            VisualState::Replay => &self.states.replay,
            VisualState::Fixture => &self.states.fixture,
            VisualState::Locked => &self.states.locked,
            VisualState::Disabled => &self.states.disabled,
            VisualState::Error => &self.states.error,
            VisualState::Warning => &self.states.warning,
            VisualState::Hover => &self.states.hover,
            VisualState::Active => &self.states.active,
            VisualState::Focused => &self.states.focused,
            VisualState::Selected => &self.states.selected,
            VisualState::Neutral => &self.states.neutral,
        }
    }

    pub fn link_group_color(&self, group: LinkGroup) -> &str {
        match group {
            LinkGroup::A => &self.links.a,
            LinkGroup::B => &self.links.b,
            LinkGroup::C => &self.links.c,
            LinkGroup::D => &self.links.d,
        }
    }
}
/// Stable free-function reader for integrations that do not retain a `ThemeKind`.
pub fn theme_tokens(kind: ThemeKind) -> ThemeTokens {
    ThemeTokens::for_kind(kind)
}

/// Alias used by startup/configuration code when restoring a persisted theme id.
pub fn read_theme_tokens(kind: ThemeKind) -> ThemeTokens {
    ThemeTokens::for_kind(kind)
}

#[derive(Clone, Copy, Debug, Eq, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum VisualState {
    Up,
    Down,
    Live,
    Stale,
    Replay,
    Fixture,
    Locked,
    Disabled,
    Error,
    Warning,
    Hover,
    Active,
    Focused,
    Selected,
    Neutral,
}

#[derive(Clone, Copy, Debug, Eq, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "UPPERCASE")]
pub enum LinkGroup {
    A,
    B,
    C,
    D,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct ColorTokens {
    // Wave 0 fields are retained verbatim.
    pub background: String,
    pub surface: String,
    pub surface_variant: String,
    pub surface_container_low: String,
    pub surface_container: String,
    pub surface_container_high: String,
    pub surface_container_highest: String,
    pub foreground: String,
    pub foreground_muted: String,
    pub primary: String,
    pub primary_container: String,
    pub secondary: String,
    pub tertiary: String,
    pub error: String,
    pub outline: String,
    pub outline_variant: String,
    // Complete Material system roles from app/globals.css.
    pub on_primary: String,
    pub on_primary_container: String,
    pub secondary_container: String,
    pub on_secondary: String,
    pub on_secondary_container: String,
    pub tertiary_container: String,
    pub on_tertiary: String,
    pub on_tertiary_container: String,
    pub on_error: String,
    pub error_container: String,
    pub on_error_container: String,
    pub on_background: String,
    pub on_surface: String,
    pub on_surface_variant: String,
    pub shadow: String,
    pub scrim: String,
    pub inverse_surface: String,
    pub inverse_on_surface: String,
    pub inverse_primary: String,
    pub surface_dim: String,
    pub surface_bright: String,
    pub surface_container_lowest: String,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct TerminalColorTokens {
    pub up: String,
    pub down: String,
    pub up_container: String,
    pub on_up_container: String,
    pub down_container: String,
    pub on_down_container: String,
    pub live: String,
    pub chart_grid: String,
    pub chart_background: String,
    pub chart_text: String,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct LinkGroupTokens {
    pub a: String,
    pub b: String,
    pub c: String,
    pub d: String,
    pub independent: String,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct TypographyTokens {
    pub brand_family: String,
    pub plain_family: String,
    pub cjk_fallback_family: String,
    pub title_size: f32,
    pub body_size: f32,
    pub label_size: f32,
    pub numeric_size: f32,
    pub title_weight: u16,
    pub body_weight: u16,
    pub regular_weight: u16,
    pub medium_weight: u16,
    pub strong_weight: u16,
    pub numeric_tabular: bool,
    pub panel_title_tracking_em: f32,
    pub label_tracking_em: f32,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum DensityMode {
    Compact,
    Regular,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct DensityTokens {
    pub name: String,
    pub scale: f32,
    pub compact: bool,
    pub default_mode: DensityMode,
    pub compact_row_height: f32,
    pub regular_row_height: f32,
    pub bar_width_min: f32,
    pub bar_width_max: f32,
    pub bar_width_default: f32,
    pub axis_width: f32,
    pub axis_height: f32,
    pub heatmap_column_width: f32,
    pub dom_row_height: f32,
    pub tape_row_height: f32,
    pub dom_max_visible_rows: u16,
    pub tape_max_visible_rows: u16,
    pub dom_column_widths: [f32; 8],
    pub dom_header_padding_y: f32,
    pub dom_cell_padding_x: f32,
    pub dom_spread_height: f32,
    pub dom_imbalance_height: f32,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct SpacingTokens {
    pub unit: f32,
    pub panel_padding: f32,
    pub panel_gap: f32,
    pub header_height: f32,
    pub table_row_height: f32,
    pub control_gap: f32,
    pub shell_padding_x: f32,
    pub shell_padding_y: f32,
    pub command_bar_gap: f32,
    pub panel_header_padding_top: f32,
    pub panel_header_padding_right: f32,
    pub panel_header_padding_bottom: f32,
    pub panel_header_padding_left: f32,
    pub table_cell_padding_x: f32,
    pub table_cell_padding_y: f32,
    pub status_bar_padding_x: f32,
    pub status_bar_padding_y: f32,
    pub heatmap_tile_gap: f32,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct BorderTokens {
    pub width: f32,
    pub radius: f32,
    pub small_radius: f32,
    pub pill_radius: f32,
    pub divider_width: f32,
    pub menu_radius: f32,
    pub dialog_radius: f32,
    pub backtest_card_radius: f32,
    pub focus_width: f32,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct StateTokens {
    pub up: String,
    pub down: String,
    pub up_container: String,
    pub down_container: String,
    pub live: String,
    pub stale: String,
    pub replay: String,
    pub fixture: String,
    pub locked: String,
    pub disabled: String,
    pub error: String,
    pub warning: String,
    pub hover: String,
    pub active: String,
    pub focused: String,
    pub selected: String,
    pub neutral: String,
    pub status: String,
    pub status_container: String,
    pub status_on_container: String,
    // Wave 0 aliases retained for consumers that read state link colors.
    pub link_group_a: String,
    pub link_group_b: String,
    pub link_group_c: String,
    pub link_group_d: String,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct ChartTokens {
    pub background: String,
    pub grid: String,
    pub text: String,
    pub crosshair: String,
    pub volume_up: String,
    pub volume_down: String,
    pub candle_up: String,
    pub candle_down: String,
    pub axis_width: f32,
    pub axis_height: f32,
    pub grid_opacity: f32,
    pub text_size: f32,
    pub crosshair_width: f32,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct HeatmapTokens {
    pub bid: String,
    pub ask: String,
    pub mono: String,
    pub contrast_bid: String,
    pub contrast_ask: String,
    pub alpha_min: f32,
    pub alpha_max: f32,
    pub column_decay: f32,
    pub intensity_percentile: f32,
    pub column_width: f32,
    pub capacity: u16,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct OrderflowTokens {
    pub positive: String,
    pub negative: String,
    pub poc: String,
    pub vwap: String,
    pub last_trade: String,
    pub cell_text_size: f32,
    pub text_min_bar_width: f32,
    pub max_bubbles_per_bar: u16,
    pub max_tick_bubbles: u16,
    pub bubble_threshold: f32,
    pub bubble_fill_alpha: f32,
    pub bubble_stroke_alpha: f32,
    pub imbalance_ratio: f32,
    pub stacked_imbalance_min_count: u16,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct MotionTokens {
    pub trade_flash_decay_ms: u32,
    pub dom_level_move_ms: u32,
    pub panel_transition_ms: u32,
    pub hover_delay_ms: u32,
    pub default_easing: String,
    pub high_frequency_allowed_properties: Vec<String>,
    pub respect_reduced_motion: bool,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct VisibilityTokens {
    pub max_bubbles_per_bar: u16,
    pub max_tick_bubbles: u16,
    pub tick_bubble_ttl_ms: u32,
    pub large_trade_min_notional: f32,
    pub max_visible_dom_rows: u16,
    pub max_tape_rows: u16,
    pub max_heatmap_columns: u16,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct SafetyTokens {
    pub trading_locked_by_default: bool,
    pub show_fixture_badge: bool,
    pub confirm_flatten: bool,
    pub confirm_reverse: bool,
    pub confirm_cancel_all: bool,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct ColorIntensityTokens {
    pub heatmap_alpha_max: f32,
    pub heatmap_alpha_min: f32,
    pub imbalance_ratio: f32,
    pub stacked_imbalance_min_count: u16,
    pub bubble_fill_alpha: f32,
    pub bubble_stroke_alpha: f32,
    pub heatmap_column_decay: f32,
    pub heatmap_intensity_percentile: f32,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct TapeTokens {
    pub large_trade_threshold: f32,
    pub large_trade_tier_multipliers: [f32; 3],
    pub aggregation_enabled: bool,
    pub cumulative_min_volume: f32,
    pub cumulative_max_volume: f32,
    pub separated_min_volume: f32,
    pub separated_max_volume: f32,
    pub filtered_row_opacity: f32,
    pub speed_window_ms: u32,
    pub speed_level_thresholds: [f32; 3],
    pub speed_sample_cap: u16,
    pub row_height_px: f32,
    pub show_speed_indicator: bool,
    pub show_notional_column: bool,
    pub minimize_volume_values: bool,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct InteractionTokens {
    pub motion: MotionTokens,
    pub visibility: VisibilityTokens,
    pub safety: SafetyTokens,
    pub color_intensity: ColorIntensityTokens,
    pub tape: TapeTokens,
    pub tooltip_z_index: u16,
    pub status_badge_z_index: u16,
    pub confirm_modal_z_index: u16,
    pub min_tap_size_px: f32,
    pub column_resize_handle_px: f32,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct IconTokens {
    pub family: String,
    pub style: String,
    pub optical_size_range: String,
    pub weight_range: String,
    pub fill_range: String,
    pub grade_range: String,
    pub stylesheet_url: String,
    pub css_class: String,
    pub default_size_px: f32,
    pub source: String,
    pub bundled: bool,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct FontResource {
    pub family: String,
    pub weights: Vec<u16>,
    pub subsets: Vec<String>,
    pub source: String,
    pub bundled: bool,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct ResourceTokens {
    pub fonts: Vec<FontResource>,
    pub icons: IconTokens,
    pub missing_binary_assets: Vec<String>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct SourceMapping {
    pub token_family: String,
    pub source_path: String,
    pub source_selector: String,
    pub notes: String,
}

/// Return exact source references used to derive this crate's public tokens.
/// This is intentionally data rather than a markdown document so app/render
/// lanes can include it in diagnostics and migration reports.
pub fn source_mappings() -> Vec<SourceMapping> {
    vec![
        mapping(
            "material",
            "app/globals.css",
            ":root, .dark, .tv",
            "Material system color roles",
        ),
        mapping(
            "terminal",
            "app/globals.css",
            "--term-up/down/chart-*",
            "Price direction and chart aliases",
        ),
        mapping(
            "links",
            "app/globals.css",
            "--link-group-a/b/c/d",
            "ATAS A/B/C/D link dots",
        ),
        mapping(
            "shell",
            "app/terminal.css",
            ".command-bar, .panel-header, .status-bar",
            "Chrome spacing, borders, and hierarchy",
        ),
        mapping(
            "panel-shell",
            "components/terminal/panel-container.tsx",
            "groupDotClassName / panel header",
            "Link-group and locked/status badge semantics",
        ),
        mapping(
            "backtest",
            "app/backtest.css",
            ".bt-card, .bt-metric-card, .bt-eq-line, .bt-dd-line",
            "Roomier cards and chart/orderflow accents",
        ),
        mapping(
            "table",
            "app/terminal.css",
            ".data-table, .dom-row",
            "Table and DOM density",
        ),
        mapping(
            "tape",
            "app/terminal.css",
            ".tape-row",
            "Tape row height and flash semantics",
        ),
        mapping(
            "heatmap",
            "app/terminal.css",
            "--term-hm-*",
            "Liquidity hue palette",
        ),
        mapping(
            "interaction",
            "lib/interactionTokens.ts",
            "INTERACTION_TOKENS",
            "Rendering limits and reduced-motion defaults",
        ),
        mapping(
            "fonts",
            "app/layout.tsx",
            "Roboto_Mono",
            "400/500/700 latin font semantics",
        ),
        mapping(
            "icons",
            "app/layout.tsx",
            "Material Symbols Outlined stylesheet",
            "20..48 opsz, 100..700 weight, 0..1 fill, -50..200 grade",
        ),
    ]
}

fn mapping(family: &str, path: &str, selector: &str, notes: &str) -> SourceMapping {
    SourceMapping {
        token_family: family.into(),
        source_path: path.into(),
        source_selector: selector.into(),
        notes: notes.into(),
    }
}

#[derive(Clone, Copy, Debug, Eq, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum BaselineStatus {
    PendingCapture,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct VisualBaseline {
    pub name: String,
    pub width: u32,
    pub height: u32,
    pub theme: ThemeKind,
    pub fixture: String,
    pub status: BaselineStatus,
    pub screenshot_directory: String,
    pub required_views: Vec<String>,
}

/// Fixed-window/fixed-fixture baseline metadata from `migration/baseline/inventory.json`.
/// Screenshot binaries are intentionally not fabricated; all entries remain pending capture.
pub fn visual_baselines() -> Vec<VisualBaseline> {
    let views = ["shell", "default-workspace", "table", "chart", "status-bar"];
    let make = |name: &str, width: u32, height: u32, theme: ThemeKind| VisualBaseline {
        name: name.into(),
        width,
        height,
        theme,
        fixture: "default-workspace".into(),
        status: BaselineStatus::PendingCapture,
        screenshot_directory: "migration/baseline/screenshots".into(),
        required_views: views.iter().map(|view| (*view).into()).collect(),
    };
    vec![
        make("default-terminal", 1440, 900, ThemeKind::Dark),
        make("quote-dense", 1920, 1080, ThemeKind::Terminal),
        make("light-restore", 1440, 900, ThemeKind::Light),
    ]
}

fn typography() -> TypographyTokens {
    TypographyTokens {
        brand_family: "Roboto Mono".into(),
        plain_family: "Roboto Mono".into(),
        cjk_fallback_family: "system-ui".into(),
        title_size: 14.0,
        body_size: 13.0,
        label_size: 11.0,
        numeric_size: 12.0,
        title_weight: 600,
        body_weight: 400,
        regular_weight: 400,
        medium_weight: 500,
        strong_weight: 700,
        numeric_tabular: true,
        panel_title_tracking_em: 0.08,
        label_tracking_em: 0.04,
    }
}

fn spacing() -> SpacingTokens {
    SpacingTokens {
        unit: 4.0,
        panel_padding: 8.0,
        panel_gap: 4.0,
        header_height: 28.0,
        table_row_height: 24.0,
        control_gap: 6.0,
        shell_padding_x: 16.0,
        shell_padding_y: 8.0,
        command_bar_gap: 16.0,
        panel_header_padding_top: 6.0,
        panel_header_padding_right: 8.0,
        panel_header_padding_bottom: 6.0,
        panel_header_padding_left: 12.0,
        table_cell_padding_x: 12.0,
        table_cell_padding_y: 6.0,
        status_bar_padding_x: 16.0,
        status_bar_padding_y: 6.0,
        heatmap_tile_gap: 4.0,
    }
}

fn density() -> DensityTokens {
    DensityTokens {
        name: "terminal".into(),
        scale: 1.0,
        compact: true,
        default_mode: DensityMode::Compact,
        compact_row_height: 18.0,
        regular_row_height: 24.0,
        bar_width_min: 6.0,
        bar_width_max: 48.0,
        bar_width_default: 22.0,
        axis_width: 64.0,
        axis_height: 20.0,
        heatmap_column_width: 3.0,
        dom_row_height: 19.0,
        tape_row_height: 22.0,
        dom_max_visible_rows: 28,
        tape_max_visible_rows: 44,
        dom_column_widths: [56.0, 46.0, 38.0, 72.0, 38.0, 46.0, 56.0, 28.0],
        dom_header_padding_y: 3.0,
        dom_cell_padding_x: 3.0,
        dom_spread_height: 16.0,
        dom_imbalance_height: 18.0,
    }
}

fn borders() -> BorderTokens {
    BorderTokens {
        width: 1.0,
        radius: 4.0,
        small_radius: 3.0,
        pill_radius: 999.0,
        divider_width: 1.0,
        menu_radius: 8.0,
        dialog_radius: 8.0,
        backtest_card_radius: 10.0,
        focus_width: 2.0,
    }
}

fn interaction() -> InteractionTokens {
    InteractionTokens {
        motion: MotionTokens {
            trade_flash_decay_ms: 450,
            dom_level_move_ms: 80,
            panel_transition_ms: 200,
            hover_delay_ms: 300,
            default_easing: "ease-out".into(),
            high_frequency_allowed_properties: vec!["opacity".into(), "transform".into()],
            respect_reduced_motion: true,
        },
        visibility: VisibilityTokens {
            max_bubbles_per_bar: 3,
            max_tick_bubbles: 120,
            tick_bubble_ttl_ms: 900,
            large_trade_min_notional: 300.0,
            max_visible_dom_rows: 28,
            max_tape_rows: 44,
            max_heatmap_columns: 600,
        },
        safety: SafetyTokens {
            trading_locked_by_default: true,
            show_fixture_badge: true,
            confirm_flatten: true,
            confirm_reverse: true,
            confirm_cancel_all: true,
        },
        color_intensity: ColorIntensityTokens {
            heatmap_alpha_max: 0.78,
            heatmap_alpha_min: 0.08,
            imbalance_ratio: 3.0,
            stacked_imbalance_min_count: 3,
            bubble_fill_alpha: 0.28,
            bubble_stroke_alpha: 0.8,
            heatmap_column_decay: 0.998,
            heatmap_intensity_percentile: 0.99,
        },
        tape: TapeTokens {
            large_trade_threshold: 100.0,
            large_trade_tier_multipliers: [1.0, 4.0, 12.0],
            aggregation_enabled: true,
            cumulative_min_volume: 0.0,
            cumulative_max_volume: 0.0,
            separated_min_volume: 0.0,
            separated_max_volume: 0.0,
            filtered_row_opacity: 0.4,
            speed_window_ms: 5000,
            speed_level_thresholds: [2.0, 6.0, 12.0],
            speed_sample_cap: 64,
            row_height_px: 22.0,
            show_speed_indicator: true,
            show_notional_column: true,
            minimize_volume_values: true,
        },
        tooltip_z_index: 20,
        status_badge_z_index: 30,
        confirm_modal_z_index: 40,
        min_tap_size_px: 24.0,
        column_resize_handle_px: 6.0,
    }
}

fn resources() -> ResourceTokens {
    ResourceTokens {
        fonts: vec![FontResource {
            family: "Roboto Mono".into(),
            weights: vec![400, 500, 700],
            subsets: vec!["latin".into()],
            source: "app/layout.tsx next/font/google Roboto_Mono".into(),
            bundled: false,
        }],
        icons: IconTokens {
            family: "Material Symbols Outlined".into(),
            style: "outlined".into(),
            optical_size_range: "20..48".into(),
            weight_range: "100..700".into(),
            fill_range: "0..1".into(),
            grade_range: "-50..200".into(),
            stylesheet_url: "https://fonts.googleapis.com/css2?family=Material+Symbols+Outlined:opsz,wght,FILL,GRAD@20..48,100..700,0..1,-50..200&display=swap".into(),
            css_class: "material-symbols-outlined".into(),
            default_size_px: 18.0,
            source: "app/layout.tsx Google Fonts stylesheet".into(),
            bundled: false,
        },
        missing_binary_assets: vec![
            "Roboto Mono font binaries (400/500/700 latin) are not present in crates/katana-theme".into(),
            "Material Symbols Outlined font binary is not present in crates/katana-theme".into(),
            "Visual baseline screenshot binaries are pending capture".into(),
        ],
    }
}

struct ColorPalette<'a> {
    background: &'a str,
    surface_variant: &'a str,
    low: &'a str,
    container: &'a str,
    high: &'a str,
    highest: &'a str,
    foreground: &'a str,
    muted: &'a str,
    primary: &'a str,
    primary_container: &'a str,
    secondary: &'a str,
    tertiary: &'a str,
    error: &'a str,
    outline: &'a str,
    outline_variant: &'a str,
    on_primary: &'a str,
    on_primary_container: &'a str,
    secondary_container: &'a str,
    on_secondary: &'a str,
    on_secondary_container: &'a str,
    tertiary_container: &'a str,
    on_tertiary: &'a str,
    on_tertiary_container: &'a str,
    on_error: &'a str,
    error_container: &'a str,
    on_error_container: &'a str,
    inverse_surface: &'a str,
    inverse_on_surface: &'a str,
    inverse_primary: &'a str,
    surface_dim: &'a str,
    surface_bright: &'a str,
    surface_lowest: &'a str,
}

fn colors(palette: ColorPalette<'_>) -> ColorTokens {
    let ColorPalette {
        background,
        surface_variant,
        low,
        container,
        high,
        highest,
        foreground,
        muted,
        primary,
        primary_container,
        secondary,
        tertiary,
        error,
        outline,
        outline_variant,
        on_primary,
        on_primary_container,
        secondary_container,
        on_secondary,
        on_secondary_container,
        tertiary_container,
        on_tertiary,
        on_tertiary_container,
        on_error,
        error_container,
        on_error_container,
        inverse_surface,
        inverse_on_surface,
        inverse_primary,
        surface_dim,
        surface_bright,
        surface_lowest,
    } = palette;
    ColorTokens {
        background: background.into(),
        surface: background.into(),
        surface_variant: surface_variant.into(),
        surface_container_low: low.into(),
        surface_container: container.into(),
        surface_container_high: high.into(),
        surface_container_highest: highest.into(),
        foreground: foreground.into(),
        foreground_muted: muted.into(),
        primary: primary.into(),
        primary_container: primary_container.into(),
        secondary: secondary.into(),
        tertiary: tertiary.into(),
        error: error.into(),
        outline: outline.into(),
        outline_variant: outline_variant.into(),
        on_primary: on_primary.into(),
        on_primary_container: on_primary_container.into(),
        secondary_container: secondary_container.into(),
        on_secondary: on_secondary.into(),
        on_secondary_container: on_secondary_container.into(),
        tertiary_container: tertiary_container.into(),
        on_tertiary: on_tertiary.into(),
        on_tertiary_container: on_tertiary_container.into(),
        on_error: on_error.into(),
        error_container: error_container.into(),
        on_error_container: on_error_container.into(),
        on_background: foreground.into(),
        on_surface: foreground.into(),
        on_surface_variant: muted.into(),
        shadow: "#000000".into(),
        scrim: "#000000".into(),
        inverse_surface: inverse_surface.into(),
        inverse_on_surface: inverse_on_surface.into(),
        inverse_primary: inverse_primary.into(),
        surface_dim: surface_dim.into(),
        surface_bright: surface_bright.into(),
        surface_container_lowest: surface_lowest.into(),
    }
}

fn build_theme(
    kind: ThemeKind,
    colors: ColorTokens,
    terminal: TerminalColorTokens,
    links: LinkGroupTokens,
) -> ThemeTokens {
    let states = StateTokens {
        up: terminal.up.clone(),
        down: terminal.down.clone(),
        up_container: terminal.up_container.clone(),
        down_container: terminal.down_container.clone(),
        live: terminal.live.clone(),
        stale: colors.primary.clone(),
        replay: colors.secondary.clone(),
        fixture: colors.foreground_muted.clone(),
        locked: colors.error.clone(),
        disabled: colors.outline.clone(),
        error: colors.error.clone(),
        warning: colors.primary.clone(),
        hover: colors.surface_container_highest.clone(),
        active: colors.surface_container_high.clone(),
        focused: colors.primary.clone(),
        selected: colors.primary_container.clone(),
        neutral: colors.foreground_muted.clone(),
        status: colors.secondary.clone(),
        status_container: colors.secondary_container.clone(),
        status_on_container: colors.on_secondary_container.clone(),
        link_group_a: links.a.clone(),
        link_group_b: links.b.clone(),
        link_group_c: links.c.clone(),
        link_group_d: links.d.clone(),
    };
    let d = density();
    let i = interaction();
    ThemeTokens {
        kind,
        chart: ChartTokens {
            background: terminal.chart_background.clone(),
            grid: terminal.chart_grid.clone(),
            text: terminal.chart_text.clone(),
            crosshair: colors.primary.clone(),
            volume_up: terminal.up.clone(),
            volume_down: terminal.down.clone(),
            candle_up: terminal.up.clone(),
            candle_down: terminal.down.clone(),
            axis_width: d.axis_width,
            axis_height: d.axis_height,
            grid_opacity: 0.5,
            text_size: 10.0,
            crosshair_width: 1.0,
        },
        terminal: terminal.clone(),
        links: links.clone(),
        heatmap: HeatmapTokens {
            bid: terminal.up.clone(),
            ask: terminal.down.clone(),
            mono: colors.secondary.clone(),
            contrast_bid: "#22d3ee".into(),
            contrast_ask: "#fb923c".into(),
            alpha_min: i.color_intensity.heatmap_alpha_min,
            alpha_max: i.color_intensity.heatmap_alpha_max,
            column_decay: i.color_intensity.heatmap_column_decay,
            intensity_percentile: i.color_intensity.heatmap_intensity_percentile,
            column_width: d.heatmap_column_width,
            capacity: i.visibility.max_heatmap_columns,
        },
        orderflow: OrderflowTokens {
            positive: terminal.up.clone(),
            negative: terminal.down.clone(),
            poc: colors.primary.clone(),
            vwap: colors.secondary.clone(),
            last_trade: colors.primary.clone(),
            cell_text_size: 10.0,
            text_min_bar_width: 26.0,
            max_bubbles_per_bar: i.visibility.max_bubbles_per_bar,
            max_tick_bubbles: i.visibility.max_tick_bubbles,
            bubble_threshold: i.visibility.large_trade_min_notional,
            bubble_fill_alpha: i.color_intensity.bubble_fill_alpha,
            bubble_stroke_alpha: i.color_intensity.bubble_stroke_alpha,
            imbalance_ratio: i.color_intensity.imbalance_ratio,
            stacked_imbalance_min_count: i.color_intensity.stacked_imbalance_min_count,
        },
        interaction: i,
        resources: resources(),
        typography: typography(),
        spacing: spacing(),
        density: d,
        borders: borders(),
        states,
        colors,
    }
}

fn light_tokens() -> ThemeTokens {
    build_theme(
        ThemeKind::Light,
        colors(ColorPalette {
            background: "#fff8f2", surface_variant: "#f0e0cf", low: "#fdf2e5", container: "#f7ecdf",
            high: "#f2e6da", highest: "#ece1d4", foreground: "#201b13", muted: "#4f4539",
            primary: "#8a5100", primary_container: "#ffddb4", secondary: "#006874", tertiary: "#006d3d",
            error: "#ba1a1a", outline: "#817567", outline_variant: "#d3c4b4", on_primary: "#ffffff",
            on_primary_container: "#2c1600", secondary_container: "#97f0ff", on_secondary: "#ffffff",
            on_secondary_container: "#001f24", tertiary_container: "#97f7b6", on_tertiary: "#ffffff",
            on_tertiary_container: "#00210e", on_error: "#ffffff", error_container: "#ffdad6",
            on_error_container: "#410002", inverse_surface: "#362f27", inverse_on_surface: "#fbeee2",
            inverse_primary: "#ffb95c", surface_dim: "#e4d8cc", surface_bright: "#fff8f2",
            surface_lowest: "#ffffff",
        }),
        TerminalColorTokens {
            up: "#006d3d".into(),
            down: "#ba1a1a".into(),
            up_container: "#97f7b6".into(),
            on_up_container: "#00210e".into(),
            down_container: "#ffdad6".into(),
            on_down_container: "#410002".into(),
            live: "#006d3d".into(),
            chart_grid: "#d3c4b4".into(),
            chart_background: "transparent".into(),
            chart_text: "#4f4539".into(),
        },
        LinkGroupTokens {
            a: "#c62828".into(),
            b: "#1565c0".into(),
            c: "#2e7d32".into(),
            d: "#f9a825".into(),
            independent: "#817567".into(),
        },
    )
}

fn dark_tokens() -> ThemeTokens {
    build_theme(
        ThemeKind::Dark,
        colors(ColorPalette {
            background: "#0a0804", surface_variant: "#4f4539", low: "#12100a", container: "#171410",
            high: "#211d16", highest: "#2c2820", foreground: "#efe5d8", muted: "#cbbfae",
            primary: "#ffb443", primary_container: "#4a2f00", secondary: "#4fd8eb", tertiary: "#4ee38a",
            error: "#ff5449", outline: "#94886f", outline_variant: "#3a342a", on_primary: "#1f1400",
            on_primary_container: "#ffddb4", secondary_container: "#004f58", on_secondary: "#00363d",
            on_secondary_container: "#97f0ff", tertiary_container: "#00522c", on_tertiary: "#00391d",
            on_tertiary_container: "#97f7b6", on_error: "#400002", error_container: "#8c1d18",
            on_error_container: "#ffdad6", inverse_surface: "#efe5d8", inverse_on_surface: "#362f27",
            inverse_primary: "#8a5100", surface_dim: "#0a0804", surface_bright: "#3f382c",
            surface_lowest: "#050403",
        }),
        TerminalColorTokens {
            up: "#4ee38a".into(),
            down: "#ff5449".into(),
            up_container: "#00522c".into(),
            on_up_container: "#97f7b6".into(),
            down_container: "#8c1d18".into(),
            on_down_container: "#ffdad6".into(),
            live: "#4ee38a".into(),
            chart_grid: "#3a342a".into(),
            chart_background: "transparent".into(),
            chart_text: "#cbbfae".into(),
        },
        LinkGroupTokens {
            a: "#ff5449".into(),
            b: "#5b9cff".into(),
            c: "#4ee38a".into(),
            d: "#ffd54f".into(),
            independent: "#94886f".into(),
        },
    )
}

fn terminal_tokens() -> ThemeTokens {
    build_theme(
        ThemeKind::Terminal,
        colors(ColorPalette {
            background: "#131722", surface_variant: "#2a2e39", low: "#181c27", container: "#1e222d",
            high: "#252935", highest: "#2a2e39", foreground: "#d1d4dc", muted: "#9598a1",
            primary: "#2962ff", primary_container: "#14315e", secondary: "#5b9cff", tertiary: "#5b9cff",
            error: "#ef5350", outline: "#4f5866", outline_variant: "#2a2e39", on_primary: "#ffffff",
            on_primary_container: "#ccdbff", secondary_container: "#1c3055", on_secondary: "#001c3b",
            on_secondary_container: "#d6e3ff", tertiary_container: "#1c3055", on_tertiary: "#001c3b",
            on_tertiary_container: "#d6e3ff", on_error: "#ffffff", error_container: "#3a1f22",
            on_error_container: "#ffb4ab", inverse_surface: "#d1d4dc", inverse_on_surface: "#1e222d",
            inverse_primary: "#2962ff", surface_dim: "#131722", surface_bright: "#2a2e39",
            surface_lowest: "#0c0e15",
        }),
        TerminalColorTokens {
            up: "#ef5350".into(),
            down: "#26a69a".into(),
            up_container: "#3a1f22".into(),
            on_up_container: "#ff8a80".into(),
            down_container: "#12332b".into(),
            on_down_container: "#8ff0d5".into(),
            live: "#26a69a".into(),
            chart_grid: "#2a2e39".into(),
            chart_background: "transparent".into(),
            chart_text: "#9598a1".into(),
        },
        LinkGroupTokens {
            a: "#ff6e6e".into(),
            b: "#5b9cff".into(),
            c: "#4ee38a".into(),
            d: "#ffd54f".into(),
            independent: "#4f5866".into(),
        },
    )
}

pub fn shell_style(tokens: &ThemeTokens) -> ComponentStyle {
    ComponentStyle {
        background: tokens.colors.background.clone(),
        foreground: tokens.colors.on_background.clone(),
        border: tokens.colors.outline_variant.clone(),
        radius: tokens.borders.radius,
        padding: tokens.spacing.shell_padding_y,
        gap: tokens.spacing.command_bar_gap,
    }
}

pub fn panel_header_style(tokens: &ThemeTokens) -> ComponentStyle {
    ComponentStyle {
        background: tokens.colors.surface_container.clone(),
        foreground: tokens.colors.primary.clone(),
        border: tokens.colors.outline_variant.clone(),
        radius: tokens.borders.radius,
        padding: tokens.spacing.panel_header_padding_top,
        gap: tokens.spacing.control_gap,
    }
}

pub fn table_style(tokens: &ThemeTokens) -> ComponentStyle {
    ComponentStyle {
        background: tokens.colors.surface_container_low.clone(),
        foreground: tokens.colors.on_surface.clone(),
        border: tokens.colors.outline_variant.clone(),
        radius: 0.0,
        padding: tokens.spacing.table_cell_padding_y,
        gap: tokens.spacing.table_cell_padding_x,
    }
}

pub fn chart_style(tokens: &ThemeTokens) -> ComponentStyle {
    ComponentStyle {
        background: tokens.chart.background.clone(),
        foreground: tokens.chart.text.clone(),
        border: tokens.chart.grid.clone(),
        radius: 0.0,
        padding: tokens.chart.axis_height,
        gap: tokens.chart.axis_width,
    }
}

pub fn orderflow_style(tokens: &ThemeTokens) -> ComponentStyle {
    ComponentStyle {
        background: tokens.colors.surface_container_low.clone(),
        foreground: tokens.orderflow.positive.clone(),
        border: tokens.chart.grid.clone(),
        radius: tokens.borders.small_radius,
        padding: tokens.density.compact_row_height,
        gap: tokens.density.bar_width_default,
    }
}

pub fn dialog_style(tokens: &ThemeTokens) -> ComponentStyle {
    ComponentStyle {
        background: tokens.colors.surface_container_high.clone(),
        foreground: tokens.colors.on_surface.clone(),
        border: tokens.colors.outline_variant.clone(),
        radius: tokens.borders.dialog_radius,
        padding: tokens.spacing.panel_padding,
        gap: tokens.spacing.control_gap,
    }
}

pub fn status_bar_style(tokens: &ThemeTokens) -> ComponentStyle {
    ComponentStyle {
        background: tokens.colors.surface_container.clone(),
        foreground: tokens.states.status.clone(),
        border: tokens.colors.outline_variant.clone(),
        radius: 0.0,
        padding: tokens.spacing.status_bar_padding_y,
        gap: tokens.spacing.control_gap,
    }
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct ComponentStyle {
    pub background: String,
    pub foreground: String,
    pub border: String,
    pub radius: f32,
    pub padding: f32,
    pub gap: f32,
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn theme_kind_ids_round_trip() {
        for kind in [ThemeKind::Light, ThemeKind::Dark, ThemeKind::Terminal] {
            assert_eq!(ThemeKind::from_id(kind.id()), Some(kind));
        }
    }

    #[test]
    fn theme_kind_rejects_unknown_id() {
        assert_eq!(ThemeKind::from_id("unknown"), None);
    }

    #[test]
    fn all_themes_have_complete_material_and_terminal_roles() {
        for theme in
            [ThemeKind::Light, ThemeKind::Dark, ThemeKind::Terminal].map(ThemeTokens::for_kind)
        {
            assert!(!theme.colors.primary.is_empty());
            assert!(!theme.colors.on_surface.is_empty());
            assert!(!theme.colors.surface_container_highest.is_empty());
            assert!(!theme.terminal.chart_grid.is_empty());
            assert_eq!(theme.chart.volume_up, theme.terminal.up);
            assert_eq!(theme.chart.volume_down, theme.terminal.down);
        }
    }

    #[test]
    fn interaction_invariants_preserve_terminal_density_and_safety() {
        let theme = ThemeTokens::dark();
        assert!(theme.density.compact_row_height < theme.density.regular_row_height);
        assert_eq!(theme.density.dom_row_height, 19.0);
        assert_eq!(theme.density.tape_row_height, 22.0);
        assert_eq!(theme.heatmap.capacity, 600);
        assert!(theme.interaction.safety.trading_locked_by_default);
        assert!(theme.interaction.safety.show_fixture_badge);
        assert!(theme.interaction.motion.respect_reduced_motion);
    }

    #[test]
    fn baseline_metadata_is_explicitly_pending_without_fabricated_assets() {
        let baselines = visual_baselines();
        assert_eq!(baselines.len(), 3);
        assert!(
            baselines
                .iter()
                .all(|baseline| baseline.status == BaselineStatus::PendingCapture)
        );
        assert_eq!(baselines[0].width, 1440);
        assert_eq!(baselines[0].height, 900);
    }

    #[test]
    fn source_mapping_reports_legacy_authority() {
        let mappings = source_mappings();
        assert!(
            mappings
                .iter()
                .any(|mapping| mapping.source_path == "app/globals.css")
        );
        assert!(
            mappings
                .iter()
                .any(|mapping| mapping.source_path == "lib/interactionTokens.ts")
        );
    }
}
