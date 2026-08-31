//! Pure, GPUI-independent KATANAview domain kernel.
//!
//! This crate owns the observable terminal contracts and state transitions used by the
//! native client: panel registration, workspaces, link groups, GO Bar commands, replay,
//! hotkeys and the PAPER risk boundary.  It deliberately has no UI, network or timer
//! dependencies.  The legacy Web implementation remains a read-only migration baseline.
//!
//! Migration notes:
//! * Panel types stay open (`PanelType(String)`) so unknown archived values can be reported
//!   and dropped without making the rest of a workspace unreadable.
//! * `add_instance_as_tab` enforces the OpenSpec singleton rule even though the legacy
//!   `addInstanceAsTab` helper could bypass it.  This is a safety/contract correction, not
//!   an invitation to maintain a second runtime behavior.
//! * PAPER orders remain rejected even after unlock or confirmation.  Confirmation tokens
//!   are UI state only, and intentionally retain the legacy prefix-only validation boundary.

use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::collections::{BTreeMap, BTreeSet, HashSet};
use std::fmt;
use std::sync::LazyLock;

mod workspace_templates;

pub use workspace_templates::{
    TemplateCatalog, TemplateIssue, TemplateProvenance, WorkspacePreset, WorkspaceTemplate,
    WorkspaceTemplateFamily, instantiate_template, template_catalog, validate_template,
};

// -----------------------------------------------------------------------------
// Panel contracts and registry
// -----------------------------------------------------------------------------

/// A panel type is kept open so a newer archive can be read before its native implementation
/// is registered.  Migration reports and drops unknown values instead of aborting recovery.
#[derive(Clone, Debug, Default, Eq, Hash, Ord, PartialEq, PartialOrd, Serialize, Deserialize)]
#[serde(transparent)]
pub struct PanelType(String);

impl PanelType {
    pub fn new(value: impl Into<String>) -> Self {
        Self(value.into())
    }

    pub fn as_str(&self) -> &str {
        &self.0
    }

    pub fn is_known(&self) -> bool {
        known_panel_types()
            .iter()
            .any(|kind| kind.as_str() == self.as_str())
    }
}

impl From<&str> for PanelType {
    fn from(value: &str) -> Self {
        Self::new(value)
    }
}

impl From<String> for PanelType {
    fn from(value: String) -> Self {
        Self(value)
    }
}

impl fmt::Display for PanelType {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        self.0.fmt(f)
    }
}

/// Existing panel data lanes.  Values preserve the legacy registry vocabulary.
#[derive(Clone, Copy, Debug, Eq, PartialEq, Serialize, Deserialize)]
pub enum PanelTier {
    #[serde(rename = "HOT")]
    Hot,
    #[serde(rename = "SLOW")]
    Slow,
    #[serde(rename = "HYBRID")]
    Hybrid,
    #[serde(rename = "AUDIT")]
    Audit,
}

#[derive(Clone, Copy, Debug, Eq, PartialEq, Serialize, Deserialize)]
pub enum PanelTransport {
    #[serde(rename = "kd-feed")]
    KdFeed,
    #[serde(rename = "query")]
    Query,
    #[serde(rename = "worker-job")]
    WorkerJob,
    #[serde(rename = "local")]
    Local,
}

#[derive(Clone, Copy, Debug, Eq, PartialEq, Serialize, Deserialize)]
pub enum PanelMode {
    #[serde(rename = "FIXTURE")]
    Fixture,
    #[serde(rename = "LIVE")]
    Live,
    #[serde(rename = "PARTIAL")]
    Partial,
    #[serde(rename = "STALE")]
    Stale,
}

#[derive(Clone, Debug, Eq, PartialEq, Serialize, Deserialize)]
pub struct PanelLane {
    pub tier: PanelTier,
    pub transport: PanelTransport,
    pub mode: PanelMode,
}

#[derive(Clone, Debug, Eq, PartialEq, Serialize, Deserialize)]
pub struct PanelMeta {
    pub label: String,
    pub icon: String,
    pub w: u16,
    pub h: u16,
    #[serde(rename = "minW")]
    pub min_w: u16,
    #[serde(rename = "minH")]
    pub min_h: u16,
    pub lane: PanelLane,
}

#[derive(Clone, Copy, Debug, Eq, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum FieldKind {
    Boolean,
    Select,
    Number,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct FieldOption {
    pub value: String,
    pub label: String,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct FieldSpec {
    pub key: String,
    pub label: String,
    pub kind: FieldKind,
    pub default: Value,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub options: Option<Vec<FieldOption>>,
}

/// The panel type contract. `multi_instance: false` is the singleton behavior.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct PanelSpec {
    #[serde(rename = "type")]
    pub r#type: PanelType,
    pub meta: PanelMeta,
    pub commands: Vec<String>,
    #[serde(rename = "quoteBound")]
    pub quote_bound: bool,
    #[serde(rename = "multiInstance")]
    pub multi_instance: bool,
    #[serde(default)]
    pub settings: Vec<FieldSpec>,
}

impl PanelSpec {
    pub fn singleton(&self) -> bool {
        !self.multi_instance
    }
}

pub type PanelConfig = BTreeMap<String, Value>;

/// A concrete panel in a workspace. `group: None` is the legacy `null` independent group.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct PanelInstance {
    pub id: String,
    #[serde(rename = "type")]
    pub r#type: PanelType,
    #[serde(rename = "containerId")]
    pub container_id: String,
    pub group: Option<LinkGroup>,
    #[serde(default)]
    pub config: PanelConfig,
}

#[derive(Clone, Copy, Debug, Eq, Hash, Ord, PartialEq, PartialOrd, Serialize, Deserialize)]
pub enum LinkGroup {
    #[serde(rename = "A")]
    A,
    #[serde(rename = "B")]
    B,
    #[serde(rename = "C")]
    C,
    #[serde(rename = "D")]
    D,
}

impl LinkGroup {
    pub fn parse(value: &str) -> Option<Self> {
        match value.trim().to_ascii_uppercase().as_str() {
            "A" => Some(Self::A),
            "B" => Some(Self::B),
            "C" => Some(Self::C),
            "D" => Some(Self::D),
            _ => None,
        }
    }

    pub const fn as_str(self) -> &'static str {
        match self {
            Self::A => "A",
            Self::B => "B",
            Self::C => "C",
            Self::D => "D",
        }
    }
}

pub const LINK_GROUPS: [LinkGroup; 4] = [LinkGroup::A, LinkGroup::B, LinkGroup::C, LinkGroup::D];
pub type GroupQuoteMap = BTreeMap<LinkGroup, String>;

pub fn default_group_quotes(symbol: impl Into<String>) -> GroupQuoteMap {
    let symbol = symbol.into();
    LINK_GROUPS
        .into_iter()
        .map(|group| (group, symbol.clone()))
        .collect()
}

pub fn set_group_symbol(
    mut group_quotes: GroupQuoteMap,
    group: LinkGroup,
    symbol: impl Into<String>,
) -> GroupQuoteMap {
    group_quotes.insert(group, symbol.into());
    group_quotes
}

/// GO Bar bare symbols and watchlist selections always route to the A/main group.
pub fn route_global_entry_symbol(
    group_quotes: &GroupQuoteMap,
    symbol: impl Into<String>,
) -> GroupQuoteMap {
    set_group_symbol(group_quotes.clone(), LinkGroup::A, symbol)
}

pub fn resolve_instance_symbol(
    panel: &PanelInstance,
    group_quotes: &GroupQuoteMap,
    fallback: &str,
) -> String {
    match panel.group {
        Some(group) => group_quotes
            .get(&group)
            .filter(|value| !value.is_empty())
            .cloned()
            .unwrap_or_else(|| fallback.to_owned()),
        None => panel
            .config
            .get("symbol")
            .and_then(Value::as_str)
            .filter(|value| !value.is_empty())
            .unwrap_or(fallback)
            .to_owned(),
    }
}

pub fn cycle_group(current: Option<LinkGroup>) -> Option<LinkGroup> {
    match current {
        Some(LinkGroup::A) => Some(LinkGroup::B),
        Some(LinkGroup::B) => Some(LinkGroup::C),
        Some(LinkGroup::C) => Some(LinkGroup::D),
        Some(LinkGroup::D) => None,
        None => Some(LinkGroup::A),
    }
}

pub fn change_instance_group(
    panel: &PanelInstance,
    next_group: Option<LinkGroup>,
    group_quotes: &GroupQuoteMap,
) -> PanelInstance {
    if panel.group == next_group {
        return panel.clone();
    }
    let mut next = panel.clone();
    if next_group.is_none()
        && let Some(previous) = panel.group.and_then(|group| group_quotes.get(&group)) {
            next.config
                .insert("symbol".to_owned(), Value::String(previous.clone()));
        }
    next.group = next_group;
    next
}

pub fn pin_independent_symbol(panel: &PanelInstance, symbol: impl Into<String>) -> PanelInstance {
    if panel.group.is_some() {
        return panel.clone();
    }
    let mut next = panel.clone();
    next.config
        .insert("symbol".to_owned(), Value::String(symbol.into()));
    next
}

fn field(key: &str, label: &str, kind: FieldKind, default: Value) -> FieldSpec {
    FieldSpec {
        key: key.to_owned(),
        label: label.to_owned(),
        kind,
        default,
        options: None,
    }
}

fn select_field(key: &str, label: &str, default: &str, options: &[(&str, &str)]) -> FieldSpec {
    FieldSpec {
        key: key.to_owned(),
        label: label.to_owned(),
        kind: FieldKind::Select,
        default: Value::String(default.to_owned()),
        options: Some(
            options
                .iter()
                .map(|(value, label)| FieldOption {
                    value: (*value).to_owned(),
                    label: (*label).to_owned(),
                })
                .collect(),
        ),
    }
}

fn lane(tier: PanelTier, transport: PanelTransport, mode: PanelMode) -> PanelLane {
    PanelLane {
        tier,
        transport,
        mode,
    }
}

struct SpecOptions {
    quote_bound: bool,
    multi_instance: bool,
    settings: Vec<FieldSpec>,
}

fn spec(
    kind: &str,
    label: &str,
    icon: &str,
    dimensions: (u16, u16, u16, u16),
    lane: PanelLane,
    commands: &[&str],
    options: SpecOptions,
) -> PanelSpec {
    PanelSpec {
        r#type: PanelType::from(kind),
        meta: PanelMeta {
            label: label.to_owned(),
            icon: icon.to_owned(),
            w: dimensions.0,
            h: dimensions.1,
            min_w: dimensions.2,
            min_h: dimensions.3,
            lane,
        },
        commands: commands
            .iter()
            .map(|command| (*command).to_owned())
            .collect(),
        quote_bound: options.quote_bound,
        multi_instance: options.multi_instance,
        settings: options.settings,
    }
}

fn chart_settings() -> Vec<FieldSpec> {
    vec![
        field(
            "indicators",
            "指标目录（自定义抽屉渲染，非通用表单字段）",
            FieldKind::Boolean,
            json!(true),
        ),
        select_field(
            "timeframe",
            "时间范围（周期）",
            "1D",
            &[("1D", "1D"), ("5D", "5D"), ("1M", "1M"), ("1Y", "1Y")],
        ),
        select_field(
            "candleStyle",
            "蜡烛样式",
            "solid",
            &[("solid", "实心"), ("hollow", "空心")],
        ),
    ]
}

fn orderbook_settings() -> Vec<FieldSpec> {
    vec![
        select_field(
            "mode",
            "DOM Trader 模式",
            "onlyDom",
            &[("onlyDom", "仅 DOM"), ("domTrader", "DOM Trader")],
        ),
        field(
            "autoCentre",
            "自动居中（Auto Centre）",
            FieldKind::Boolean,
            json!(true),
        ),
        select_field(
            "pnlDisplay",
            "盈亏显示单位",
            "ticks",
            &[
                ("ticks", "跳动数（Ticks）"),
                ("cash", "金额（Cash）"),
                ("percent", "百分比（Percent）"),
            ],
        ),
        field(
            "notesEnabled",
            "显示按价位备注列",
            FieldKind::Boolean,
            json!(false),
        ),
    ]
}

fn tape_settings() -> Vec<FieldSpec> {
    vec![
        field(
            "aggregate",
            "聚合打印（同价同向连续成交合并）",
            FieldKind::Boolean,
            json!(true),
        ),
        field(
            "filterMin",
            "累计过滤·最小手数（0=不过滤）",
            FieldKind::Number,
            json!(0),
        ),
        field(
            "filterMax",
            "累计过滤·最大手数（0=无上限）",
            FieldKind::Number,
            json!(0),
        ),
        field(
            "largeThreshold",
            "大单高亮阈值（手，0=关闭）",
            FieldKind::Number,
            json!(100),
        ),
        field(
            "showSpeed",
            "显示 TAPE 速度指示",
            FieldKind::Boolean,
            json!(true),
        ),
        field(
            "showNotional",
            "显示成交额列",
            FieldKind::Boolean,
            json!(true),
        ),
        field(
            "compactVolume",
            "成交量缩写（万/亿）",
            FieldKind::Boolean,
            json!(true),
        ),
        field("rowHeight", "行高（px）", FieldKind::Number, json!(22)),
        field("sepMin", "分离打印·最小手数", FieldKind::Number, json!(0)),
        field(
            "sepMax",
            "分离打印·最大手数（0=无上限）",
            FieldKind::Number,
            json!(0),
        ),
    ]
}

fn footprint_settings() -> Vec<FieldSpec> {
    vec![
        FieldSpec {
            key: "mode".to_owned(),
            label: "足迹模式".to_owned(),
            kind: FieldKind::Select,
            default: json!("bidAsk"),
            options: Some(vec![
                FieldOption {
                    value: "bidAsk".to_owned(),
                    label: "Bid × Ask（双列买卖量）".to_owned(),
                },
                FieldOption {
                    value: "delta".to_owned(),
                    label: "Delta（买卖差值）".to_owned(),
                },
                FieldOption {
                    value: "volume".to_owned(),
                    label: "Volume（总成交量）".to_owned(),
                },
                FieldOption {
                    value: "__more__".to_owned(),
                    label: "更多模式（即将推出）".to_owned(),
                },
            ]),
        },
        field(
            "showPoc",
            "POC 高亮（最大成交量价位）",
            FieldKind::Boolean,
            json!(true),
        ),
        field(
            "drawBorders",
            "簇单元格边框",
            FieldKind::Boolean,
            json!(true),
        ),
        field(
            "showImbalance",
            "失衡高亮 Imbalance",
            FieldKind::Boolean,
            json!(true),
        ),
        field(
            "imbalanceRatio",
            "失衡阈值比例（如 1.5 = 150%）",
            FieldKind::Number,
            json!(3.0),
        ),
        field(
            "stackedImbalanceMinCount",
            "连续失衡最小档数",
            FieldKind::Number,
            json!(3),
        ),
    ]
}

fn liquidity_settings() -> Vec<FieldSpec> {
    vec![
        field("capacity", "历史列数上限", FieldKind::Number, json!(600)),
        select_field(
            "intensityMode",
            "强度归一化",
            "adaptive",
            &[("adaptive", "自适应（分位数）"), ("max", "滚动最大值")],
        ),
        field(
            "intensity",
            "强度上限（alpha）",
            FieldKind::Number,
            json!(78),
        ),
        field("columnDecay", "列衰减系数", FieldKind::Number, json!(0.998)),
        field("colWidth", "列宽（px·密度）", FieldKind::Number, json!(3)),
        select_field(
            "palette",
            "色带",
            "classic",
            &[
                ("classic", "经典双色"),
                ("mono", "单色密度"),
                ("contrast", "高对比"),
            ],
        ),
    ]
}

fn orderflow_chart_settings() -> Vec<FieldSpec> {
    vec![
        field(
            "largeTradeMinNotional",
            "大单气泡阈值（手数）",
            FieldKind::Number,
            json!(300),
        ),
        field(
            "maxBubblesPerBar",
            "每根 bar 最多气泡数",
            FieldKind::Number,
            json!(3),
        ),
    ]
}

fn build_panel_specs() -> Vec<PanelSpec> {
    vec![
        spec(
            "watchlist",
            "自选股",
            "format_list_bulleted",
            (3, 13, 2, 6),
            lane(PanelTier::Hot, PanelTransport::KdFeed, PanelMode::Fixture),
            &["WL"],
            SpecOptions {
                quote_bound: false,
                multi_instance: false,
                settings: vec![],
            }
        ),
        spec(
            "chart",
            "K线图表",
            "candlestick_chart",
            (6, 13, 3, 8),
            lane(PanelTier::Hot, PanelTransport::KdFeed, PanelMode::Fixture),
            &["CHART", "GP"],
            SpecOptions {
                quote_bound: true,
                multi_instance: true,
                settings: chart_settings(),
            }
        ),
        spec(
            "orderbook",
            "盘口深度 DOM",
            "reorder",
            (3, 16, 2, 10),
            lane(PanelTier::Hot, PanelTransport::KdFeed, PanelMode::Fixture),
            &["DEPTH", "DOM", "OB"],
            SpecOptions {
                quote_bound: true,
                multi_instance: true,
                settings: orderbook_settings(),
            }
        ),
        spec(
            "tape",
            "逐笔成交 TAPE",
            "receipt_long",
            (2, 16, 2, 8),
            lane(PanelTier::Hot, PanelTransport::KdFeed, PanelMode::Fixture),
            &["TAPE", "TIME", "TS"],
            SpecOptions {
                quote_bound: true,
                multi_instance: true,
                settings: tape_settings(),
            }
        ),
        spec(
            "footprint",
            "足迹图 FOOTPRINT",
            "grid_on",
            (5, 16, 4, 10),
            lane(PanelTier::Hot, PanelTransport::KdFeed, PanelMode::Fixture),
            &["FLOW", "FOOT", "FP"],
            SpecOptions {
                quote_bound: true,
                multi_instance: true,
                settings: footprint_settings(),
            }
        ),
        spec(
            "liquidity",
            "流动性热力图",
            "gradient",
            (5, 14, 3, 8),
            lane(PanelTier::Hot, PanelTransport::KdFeed, PanelMode::Fixture),
            &["BOOKMAP", "LHM", "LHMAP"],
            SpecOptions {
                quote_bound: true,
                multi_instance: true,
                settings: liquidity_settings(),
            }
        ),
        spec(
            "news",
            "资讯",
            "newspaper",
            (4, 9, 2, 6),
            lane(PanelTier::Slow, PanelTransport::Query, PanelMode::Fixture),
            &["NEWS"],
            SpecOptions {
                quote_bound: false,
                multi_instance: false,
                settings: vec![],
            }
        ),
        spec(
            "screener",
            "筛选器",
            "filter_alt",
            (4, 9, 3, 6),
            lane(PanelTier::Slow, PanelTransport::Query, PanelMode::Fixture),
            &["SCR"],
            SpecOptions {
                quote_bound: false,
                multi_instance: false,
                settings: vec![],
            }
        ),
        spec(
            "options",
            "期权链",
            "account_tree",
            (5, 10, 4, 6),
            lane(PanelTier::Slow, PanelTransport::Local, PanelMode::Fixture),
            &["OMON", "OPT"],
            SpecOptions {
                quote_bound: true,
                multi_instance: true,
                settings: vec![],
            }
        ),
        spec(
            "ai",
            "AI 分析",
            "neurology",
            (3, 13, 3, 8),
            lane(PanelTier::Slow, PanelTransport::Query, PanelMode::Fixture),
            &["AI"],
            SpecOptions {
                quote_bound: true,
                multi_instance: true,
                settings: vec![],
            }
        ),
        spec(
            "prediction",
            "预测市场",
            "casino",
            (3, 10, 3, 6),
            lane(PanelTier::Slow, PanelTransport::Local, PanelMode::Fixture),
            &["PM"],
            SpecOptions {
                quote_bound: false,
                multi_instance: false,
                settings: vec![],
            }
        ),
        spec(
            "order",
            "持仓 & 订单",
            "swap_horiz",
            (5, 12, 4, 8),
            lane(PanelTier::Slow, PanelTransport::Local, PanelMode::Fixture),
            &["PORT", "TRADE", "POS", "ORDERS"],
            SpecOptions {
                quote_bound: false,
                multi_instance: false,
                settings: vec![],
            }
        ),
        spec(
            "ticket",
            "下单票 Trade Ticket",
            "point_of_sale",
            (3, 14, 3, 10),
            lane(PanelTier::Slow, PanelTransport::Local, PanelMode::Fixture),
            &["TICKET", "QTRADE"],
            SpecOptions {
                quote_bound: true,
                multi_instance: true,
                settings: vec![],
            }
        ),
        spec(
            "alerts",
            "告警",
            "notifications_active",
            (6, 7, 3, 4),
            lane(PanelTier::Slow, PanelTransport::Local, PanelMode::Fixture),
            &["ALRT"],
            SpecOptions {
                quote_bound: false,
                multi_instance: false,
                settings: vec![],
            }
        ),
        spec(
            "heatmap",
            "热力图",
            "grid_view",
            (4, 9, 3, 6),
            lane(PanelTier::Hot, PanelTransport::KdFeed, PanelMode::Fixture),
            &["HMAP"],
            SpecOptions {
                quote_bound: false,
                multi_instance: false,
                settings: vec![],
            }
        ),
        spec(
            "tvterminal",
            "TV终端",
            "monitoring",
            (8, 14, 6, 10),
            lane(PanelTier::Hot, PanelTransport::KdFeed, PanelMode::Fixture),
            &["TT"],
            SpecOptions {
                quote_bound: true,
                multi_instance: true,
                settings: vec![],
            }
        ),
        spec(
            "backtest",
            "策略回测",
            "query_stats",
            (6, 12, 4, 8),
            lane(PanelTier::Slow, PanelTransport::Query, PanelMode::Fixture),
            &["BT"],
            SpecOptions {
                quote_bound: true,
                multi_instance: true,
                settings: vec![],
            }
        ),
        spec(
            "viz",
            "图表库",
            "bar_chart",
            (6, 12, 4, 8),
            lane(PanelTier::Slow, PanelTransport::Query, PanelMode::Fixture),
            &["VIZ"],
            SpecOptions {
                quote_bound: false,
                multi_instance: false,
                settings: vec![],
            }
        ),
        spec(
            "financials",
            "财务报表",
            "account_balance",
            (6, 12, 4, 8),
            lane(PanelTier::Slow, PanelTransport::Query, PanelMode::Fixture),
            &["FIN"],
            SpecOptions {
                quote_bound: true,
                multi_instance: true,
                settings: vec![],
            }
        ),
        spec(
            "fundmetrics",
            "基本面",
            "analytics",
            (4, 10, 3, 7),
            lane(PanelTier::Slow, PanelTransport::Query, PanelMode::Fixture),
            &["RATIO"],
            SpecOptions {
                quote_bound: true,
                multi_instance: true,
                settings: vec![],
            }
        ),
        spec(
            "shareholding",
            "股东结构",
            "pie_chart",
            (4, 10, 3, 7),
            lane(PanelTier::Slow, PanelTransport::Query, PanelMode::Fixture),
            &["HOLD"],
            SpecOptions {
                quote_bound: true,
                multi_instance: true,
                settings: vec![],
            }
        ),
        spec(
            "dividends",
            "股息",
            "payments",
            (4, 10, 3, 7),
            lane(PanelTier::Slow, PanelTransport::Query, PanelMode::Fixture),
            &["DIV"],
            SpecOptions {
                quote_bound: true,
                multi_instance: true,
                settings: vec![],
            }
        ),
        spec(
            "sentiment",
            "市场情绪",
            "sentiment_satisfied",
            (4, 10, 3, 7),
            lane(PanelTier::Hot, PanelTransport::KdFeed, PanelMode::Fixture),
            &["SENT"],
            SpecOptions {
                quote_bound: true,
                multi_instance: true,
                settings: vec![],
            }
        ),
        spec(
            "events",
            "财经日历",
            "calendar_month",
            (4, 12, 3, 8),
            lane(PanelTier::Slow, PanelTransport::Query, PanelMode::Fixture),
            &["CAL"],
            SpecOptions {
                quote_bound: false,
                multi_instance: false,
                settings: vec![],
            }
        ),
        spec(
            "rotation",
            "板块轮动",
            "scatter_plot",
            (5, 11, 4, 8),
            lane(PanelTier::Slow, PanelTransport::Query, PanelMode::Fixture),
            &["RRG"],
            SpecOptions {
                quote_bound: false,
                multi_instance: false,
                settings: vec![],
            }
        ),
        spec(
            "optanalytics",
            "期权分析",
            "finance",
            (6, 12, 4, 8),
            lane(PanelTier::Slow, PanelTransport::Query, PanelMode::Fixture),
            &["OPTA"],
            SpecOptions {
                quote_bound: true,
                multi_instance: true,
                settings: vec![],
            }
        ),
        spec(
            "portanalytics",
            "组合分析",
            "donut_large",
            (6, 12, 4, 8),
            lane(PanelTier::Slow, PanelTransport::Query, PanelMode::Fixture),
            &["PORTA"],
            SpecOptions {
                quote_bound: false,
                multi_instance: false,
                settings: vec![],
            }
        ),
        spec(
            "correlation",
            "相关性",
            "grid_4x4",
            (5, 10, 4, 7),
            lane(PanelTier::Slow, PanelTransport::Query, PanelMode::Fixture),
            &["CORR"],
            SpecOptions {
                quote_bound: false,
                multi_instance: false,
                settings: vec![],
            }
        ),
        spec(
            "stresstest",
            "压力测试",
            "warning",
            (5, 10, 4, 7),
            lane(PanelTier::Slow, PanelTransport::Query, PanelMode::Fixture),
            &["STRESS"],
            SpecOptions {
                quote_bound: false,
                multi_instance: false,
                settings: vec![],
            }
        ),
        spec(
            "intel",
            "情报时间线",
            "history_toggle_off",
            (4, 12, 3, 8),
            lane(PanelTier::Slow, PanelTransport::Query, PanelMode::Fixture),
            &["INTEL"],
            SpecOptions {
                quote_bound: false,
                multi_instance: false,
                settings: vec![],
            }
        ),
        spec(
            "fx",
            "外汇监控",
            "currency_exchange",
            (5, 10, 4, 7),
            lane(PanelTier::Hot, PanelTransport::KdFeed, PanelMode::Fixture),
            &["FX"],
            SpecOptions {
                quote_bound: false,
                multi_instance: false,
                settings: vec![],
            }
        ),
        spec(
            "journal",
            "交易日志",
            "fact_check",
            (8, 14, 6, 10),
            lane(PanelTier::Slow, PanelTransport::Query, PanelMode::Fixture),
            &["JRNL", "STAT"],
            SpecOptions {
                quote_bound: false,
                multi_instance: false,
                settings: vec![],
            }
        ),
        spec(
            "web",
            "网页",
            "public",
            (6, 12, 4, 8),
            lane(PanelTier::Slow, PanelTransport::Local, PanelMode::Live),
            &["WEB"],
            SpecOptions {
                quote_bound: false,
                multi_instance: false,
                settings: vec![],
            }
        ),
        spec(
            "vbtstats",
            "回测统计",
            "insights",
            (6, 14, 4, 10),
            lane(
                            PanelTier::Hybrid,
                            PanelTransport::WorkerJob,
                            PanelMode::Live,
                        ),
            &["VBT"],
            SpecOptions {
                quote_bound: true,
                multi_instance: true,
                settings: vec![],
            }
        ),
        spec(
            "vbtsweep",
            "参数扫描",
            "view_module",
            (6, 12, 4, 8),
            lane(
                            PanelTier::Hybrid,
                            PanelTransport::WorkerJob,
                            PanelMode::Live,
                        ),
            &["SWEEP"],
            SpecOptions {
                quote_bound: true,
                multi_instance: true,
                settings: vec![],
            }
        ),
        spec(
            "vbtmonthly",
            "月度收益",
            "calendar_view_month",
            (6, 10, 4, 7),
            lane(
                            PanelTier::Hybrid,
                            PanelTransport::WorkerJob,
                            PanelMode::Live,
                        ),
            &["MRET"],
            SpecOptions {
                quote_bound: true,
                multi_instance: true,
                settings: vec![],
            }
        ),
        spec(
            "vbtmaemfe",
            "MAE/MFE",
            "scatter_plot",
            (5, 10, 4, 7),
            lane(
                            PanelTier::Hybrid,
                            PanelTransport::WorkerJob,
                            PanelMode::Live,
                        ),
            &["MAE"],
            SpecOptions {
                quote_bound: true,
                multi_instance: true,
                settings: vec![],
            }
        ),
        spec(
            "evidence",
            "Run Evidence",
            "verified",
            (4, 8, 3, 5),
            lane(PanelTier::Audit, PanelTransport::Local, PanelMode::Fixture),
            &["EVID"],
            SpecOptions {
                quote_bound: false,
                multi_instance: false,
                settings: vec![],
            }
        ),
        spec(
            "flowsummary",
            "订单流摘要",
            "insights",
            (12, 3, 6, 2),
            lane(PanelTier::Hot, PanelTransport::KdFeed, PanelMode::Fixture),
            &["OFS"],
            SpecOptions {
                quote_bound: true,
                multi_instance: false,
                settings: vec![],
            }
        ),
        spec(
            "orderflowchart",
            "订单流图",
            "blur_linear",
            (8, 16, 5, 10),
            lane(PanelTier::Hot, PanelTransport::KdFeed, PanelMode::Fixture),
            &["OFC"],
            SpecOptions {
                quote_bound: true,
                multi_instance: true,
                settings: orderflow_chart_settings(),
            }
        ),
        spec(
            "hotkeys",
            "热键中心 Hotkey Center",
            "keyboard",
            (5, 14, 4, 8),
            lane(PanelTier::Slow, PanelTransport::Local, PanelMode::Fixture),
            &["HKEYS", "HOTKEYS"],
            SpecOptions {
                quote_bound: false,
                multi_instance: false,
                settings: vec![],
            }
        ),
        spec(
            "orderflowdebug",
            "订单流调试",
            "bug_report",
            (4, 10, 3, 6),
            lane(PanelTier::Audit, PanelTransport::Local, PanelMode::Fixture),
            &["DEBUG", "OFDEBUG"],
            SpecOptions {
                quote_bound: false,
                multi_instance: false,
                settings: vec![],
            }
        ),
    ]
}

static PANEL_SPECS: LazyLock<Vec<PanelSpec>> = LazyLock::new(build_panel_specs);
static PANEL_ALIASES: LazyLock<BTreeMap<String, PanelType>> = LazyLock::new(|| {
    panel_specs()
        .iter()
        .flat_map(|spec| {
            spec.commands
                .iter()
                .map(|alias| (alias.to_ascii_uppercase(), spec.r#type.clone()))
        })
        .collect()
});
static KNOWN_PANEL_TYPES: LazyLock<Vec<PanelType>> = LazyLock::new(|| {
    panel_specs()
        .iter()
        .map(|spec| spec.r#type.clone())
        .collect()
});

pub fn panel_specs() -> &'static [PanelSpec] {
    PANEL_SPECS.as_slice()
}

pub fn known_panel_types() -> &'static [PanelType] {
    KNOWN_PANEL_TYPES.as_slice()
}

pub fn panel_spec(kind: impl AsRef<str>) -> Option<&'static PanelSpec> {
    panel_specs()
        .iter()
        .find(|spec| spec.r#type.as_str() == kind.as_ref())
}

pub fn panel_aliases() -> &'static BTreeMap<String, PanelType> {
    &PANEL_ALIASES
}

pub fn panel_type_for_alias(alias: &str) -> Option<PanelType> {
    panel_aliases()
        .get(&alias.trim().to_ascii_uppercase())
        .cloned()
}

#[derive(Clone, Debug, Default)]
pub struct PanelRegistry {
    specs: Vec<PanelSpec>,
}

impl PanelRegistry {
    pub fn new() -> Self {
        Self {
            specs: panel_specs().to_vec(),
        }
    }

    pub fn specs(&self) -> &[PanelSpec] {
        &self.specs
    }

    pub fn find(&self, kind: &str) -> Option<&PanelSpec> {
        self.specs.iter().find(|spec| spec.r#type.as_str() == kind)
    }

    pub fn resolve_alias(&self, alias: &str) -> Option<PanelType> {
        self.specs.iter().find_map(|spec| {
            spec.commands
                .iter()
                .any(|command| command.eq_ignore_ascii_case(alias.trim()))
                .then(|| spec.r#type.clone())
        })
    }
}

// -----------------------------------------------------------------------------
// Workspace, containers, layout and transitions
// -----------------------------------------------------------------------------

#[derive(Clone, Debug, Eq, PartialEq, Serialize, Deserialize)]
pub struct Container {
    pub id: String,
    #[serde(rename = "memberIds")]
    pub member_ids: Vec<String>,
    #[serde(rename = "activeId")]
    pub active_id: String,
}

#[derive(Clone, Debug, Eq, PartialEq, Serialize, Deserialize)]
pub struct LayoutItem {
    pub i: String,
    pub x: i32,
    pub y: i32,
    pub w: u16,
    pub h: u16,
    #[serde(default, rename = "minW", skip_serializing_if = "Option::is_none")]
    pub min_w: Option<u16>,
    #[serde(default, rename = "minH", skip_serializing_if = "Option::is_none")]
    pub min_h: Option<u16>,
}

#[derive(Clone, Copy, Debug, Default, Eq, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum MarketUniverse {
    #[default]
    All,
    Cn,
    Crypto,
    UsFutures,
    Global,
}

/// Container-keyed react-grid layout items (the native equivalent of the legacy RGL `Layout`).
pub type Layout = Vec<LayoutItem>;

/// Stable, UI-independent theme identity persisted with each workspace.
#[derive(Clone, Copy, Debug, Eq, Hash, Ord, PartialEq, PartialOrd, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
#[derive(Default)]
pub enum ThemeReference {
    Light,
    #[default]
    Dark,
    Terminal,
}

impl ThemeReference {
    pub const fn id(self) -> &'static str {
        match self {
            Self::Light => "light",
            Self::Dark => "dark",
            Self::Terminal => "terminal",
        }
    }

    pub const fn cycle(self) -> Self {
        match self {
            Self::Light => Self::Dark,
            Self::Dark => Self::Terminal,
            Self::Terminal => Self::Light,
        }
    }
}


/// Versioned workspace state.  Legacy fields are completed by migration before shell use.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
pub struct Workspace {
    pub id: String,
    pub name: String,
    #[serde(default)]
    pub panels: Vec<PanelInstance>,
    #[serde(default)]
    pub containers: Vec<Container>,
    #[serde(default)]
    pub layout: Vec<LayoutItem>,
    #[serde(default)]
    pub universe: MarketUniverse,
    #[serde(default, rename = "caseId", skip_serializing_if = "Option::is_none")]
    pub case_id: Option<String>,
    #[serde(default, rename = "groupQuotes")]
    pub group_quotes: GroupQuoteMap,
    #[serde(default)]
    pub filters: BTreeMap<String, Value>,
    #[serde(default)]
    pub theme: ThemeReference,
}

impl Workspace {
    pub fn new(id: impl Into<String>, name: impl Into<String>, symbol: impl Into<String>) -> Self {
        Self {
            id: id.into(),
            name: name.into(),
            group_quotes: default_group_quotes(symbol),
            ..Self::default()
        }
    }
}

pub fn default_workspace(symbol: impl Into<String>) -> Workspace {
    let symbol = symbol.into();
    let panel_types = [
        "watchlist",
        "chart",
        "orderbook",
        "tape",
        "footprint",
        "liquidity",
        "ai",
        "screener",
        "heatmap",
        "news",
        "options",
        "order",
        "prediction",
        "alerts",
    ];
    let panels: Vec<PanelInstance> = panel_types
        .iter()
        .map(|kind| {
            let id = format!("{kind}-1");
            PanelInstance {
                id: id.clone(),
                r#type: PanelType::from(*kind),
                container_id: format!("ct-{kind}-1"),
                group: Some(LinkGroup::A),
                config: BTreeMap::new(),
            }
        })
        .collect();
    let containers = panels
        .iter()
        .map(|panel| Container {
            id: panel.container_id.clone(),
            member_ids: vec![panel.id.clone()],
            active_id: panel.id.clone(),
        })
        .collect();
    let positions = [
        (0, 0, 3, 16),
        (3, 0, 4, 16),
        (7, 0, 3, 16),
        (10, 0, 2, 16),
        (0, 16, 7, 15),
        (7, 16, 5, 15),
        (0, 31, 7, 14),
        (7, 31, 5, 14),
        (0, 45, 4, 9),
        (4, 45, 4, 9),
        (8, 45, 4, 10),
        (0, 55, 4, 10),
        (4, 55, 4, 10),
        (8, 55, 4, 10),
    ];
    let layout = panels
        .iter()
        .zip(positions)
        .map(|(panel, (x, y, w, h))| LayoutItem {
            i: panel.container_id.clone(),
            x,
            y,
            w,
            h,
            min_w: panel_spec(panel.r#type.as_str()).map(|spec| spec.meta.min_w),
            min_h: panel_spec(panel.r#type.as_str()).map(|spec| spec.meta.min_h),
        })
        .collect();
    Workspace {
        id: "ws-1".to_owned(),
        name: "Live Market".to_owned(),
        panels,
        containers,
        layout,
        universe: MarketUniverse::All,
        case_id: None,
        group_quotes: default_group_quotes(symbol),
        filters: BTreeMap::new(),
        theme: ThemeReference::Dark,
    }
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct WorkspaceCollection {
    pub workspaces: Vec<Workspace>,
    #[serde(rename = "activeId")]
    pub active_id: String,
}

impl Default for WorkspaceCollection {
    fn default() -> Self {
        let workspace = default_workspace("AAPL");
        Self {
            active_id: workspace.id.clone(),
            workspaces: vec![workspace],
        }
    }
}

impl WorkspaceCollection {
    pub fn active(&self) -> Option<&Workspace> {
        self.workspaces
            .iter()
            .find(|workspace| workspace.id == self.active_id)
    }

    pub fn switch(&self, id: &str) -> Self {
        if self.workspaces.iter().any(|workspace| workspace.id == id) {
            Self {
                active_id: id.to_owned(),
                ..self.clone()
            }
        } else {
            self.clone()
        }
    }

    pub fn update_active(&self, workspace: Workspace) -> Self {
        let workspaces = self
            .workspaces
            .iter()
            .map(|current| {
                if current.id == workspace.id {
                    workspace.clone()
                } else {
                    current.clone()
                }
            })
            .collect();
        Self {
            workspaces,
            active_id: self.active_id.clone(),
        }
    }
}

fn next_id(prefix: &str, kind: &str, ids: impl Iterator<Item = String>) -> String {
    let mut next = 1u64;
    let stem = if kind.is_empty() {
        prefix.to_owned()
    } else {
        format!("{prefix}{kind}-")
    };
    for id in ids {
        if let Some(number) = id
            .strip_prefix(&stem)
            .and_then(|value| value.parse::<u64>().ok())
        {
            next = next.max(number.saturating_add(1));
        }
    }
    format!("{stem}{next}")
}

fn new_instance_id(workspace: &Workspace, kind: &PanelType) -> String {
    next_id(
        "",
        kind.as_str(),
        workspace.panels.iter().map(|panel| panel.id.clone()),
    )
}

fn new_container_id(workspace: &Workspace) -> String {
    next_id(
        "ct-",
        "",
        workspace
            .containers
            .iter()
            .map(|container| container.id.clone()),
    )
}

fn seed_layout_item(container_id: &str, kind: &PanelType) -> Option<LayoutItem> {
    panel_spec(kind.as_str()).map(|spec| LayoutItem {
        i: container_id.to_owned(),
        x: 0,
        y: 0,
        w: spec.meta.w,
        h: spec.meta.h,
        min_w: Some(spec.meta.min_w),
        min_h: Some(spec.meta.min_h),
    })
}

#[derive(Clone, Debug, PartialEq)]
pub struct AddPanelResult {
    pub workspace: Workspace,
    pub created: bool,
    pub instance_id: String,
}

pub fn add_instance_as_new_container(
    workspace: &Workspace,
    kind: impl Into<PanelType>,
    group: Option<LinkGroup>,
) -> AddPanelResult {
    let kind = kind.into();
    let Some(spec) = panel_spec(kind.as_str()) else {
        return AddPanelResult {
            workspace: workspace.clone(),
            created: false,
            instance_id: String::new(),
        };
    };
    if spec.singleton()
        && let Some(existing) = workspace.panels.iter().find(|panel| panel.r#type == kind) {
            let containers = workspace
                .containers
                .iter()
                .map(|container| {
                    if container.id == existing.container_id {
                        Container {
                            active_id: existing.id.clone(),
                            ..container.clone()
                        }
                    } else {
                        container.clone()
                    }
                })
                .collect();
            return AddPanelResult {
                workspace: Workspace {
                    containers,
                    ..workspace.clone()
                },
                created: false,
                instance_id: existing.id.clone(),
            };
        }
    let instance_id = new_instance_id(workspace, &kind);
    let container_id = new_container_id(workspace);
    let instance = PanelInstance {
        id: instance_id.clone(),
        r#type: kind.clone(),
        container_id: container_id.clone(),
        group,
        config: BTreeMap::new(),
    };
    let container = Container {
        id: container_id.clone(),
        member_ids: vec![instance_id.clone()],
        active_id: instance_id.clone(),
    };
    let mut next = workspace.clone();
    next.panels.push(instance);
    next.containers.push(container);
    if let Some(item) = seed_layout_item(&container_id, &kind) {
        next.layout.push(item);
    }
    AddPanelResult {
        workspace: next,
        created: true,
        instance_id,
    }
}

pub fn toggle_singleton_panel(
    workspace: &Workspace,
    kind: impl Into<PanelType>,
) -> (Workspace, bool) {
    let kind = kind.into();
    if let Some(existing) = workspace.panels.iter().find(|panel| panel.r#type == kind) {
        (close_instance(workspace, &existing.id), false)
    } else {
        (
            add_instance_as_new_container(workspace, kind, Some(LinkGroup::A)).workspace,
            true,
        )
    }
}

pub fn add_instance_as_tab(
    workspace: &Workspace,
    kind: impl Into<PanelType>,
    container_id: &str,
    group: Option<LinkGroup>,
) -> (Workspace, String) {
    let kind = kind.into();
    let Some(spec) = panel_spec(kind.as_str()) else {
        return (workspace.clone(), String::new());
    };
    if let Some(existing) = workspace
        .panels
        .iter()
        .find(|panel| spec.singleton() && panel.r#type == kind)
    {
        return (
            set_active_tab(workspace, &existing.container_id, &existing.id),
            existing.id.clone(),
        );
    }
    if !workspace
        .containers
        .iter()
        .any(|container| container.id == container_id)
    {
        return (workspace.clone(), String::new());
    }
    let instance_id = new_instance_id(workspace, &kind);
    let instance = PanelInstance {
        id: instance_id.clone(),
        r#type: kind,
        container_id: container_id.to_owned(),
        group,
        config: BTreeMap::new(),
    };
    let mut next = workspace.clone();
    next.panels.push(instance);
    if let Some(container) = next
        .containers
        .iter_mut()
        .find(|container| container.id == container_id)
    {
        container.member_ids.push(instance_id.clone());
        container.active_id = instance_id.clone();
    }
    (next, instance_id)
}

pub fn close_instance(workspace: &Workspace, instance_id: &str) -> Workspace {
    let Some(instance) = workspace
        .panels
        .iter()
        .find(|panel| panel.id == instance_id)
    else {
        return workspace.clone();
    };
    let mut next = workspace.clone();
    next.panels.retain(|panel| panel.id != instance_id);
    let Some(container) = workspace
        .containers
        .iter()
        .find(|container| container.id == instance.container_id)
    else {
        return next;
    };
    let index = container
        .member_ids
        .iter()
        .position(|id| id == instance_id)
        .unwrap_or(0);
    let remaining: Vec<String> = container
        .member_ids
        .iter()
        .filter(|id| id.as_str() != instance_id)
        .cloned()
        .collect();
    if remaining.is_empty() {
        next.containers.retain(|item| item.id != container.id);
        next.layout.retain(|item| item.i != container.id);
    } else {
        let active_id = if container.active_id == instance_id {
            remaining[index.min(remaining.len() - 1)].clone()
        } else {
            container.active_id.clone()
        };
        if let Some(current) = next
            .containers
            .iter_mut()
            .find(|item| item.id == container.id)
        {
            current.member_ids = remaining;
            current.active_id = active_id;
        }
    }
    next
}

pub fn set_active_tab(workspace: &Workspace, container_id: &str, instance_id: &str) -> Workspace {
    if !workspace.containers.iter().any(|container| {
        container.id == container_id && container.member_ids.iter().any(|id| id == instance_id)
    }) {
        return workspace.clone();
    }
    let mut next = workspace.clone();
    if let Some(container) = next
        .containers
        .iter_mut()
        .find(|container| container.id == container_id)
    {
        container.active_id = instance_id.to_owned();
    }
    next
}

pub fn move_instance_to_container(
    workspace: &Workspace,
    instance_id: &str,
    target_container_id: &str,
) -> Workspace {
    let Some(instance) = workspace
        .panels
        .iter()
        .find(|panel| panel.id == instance_id)
    else {
        return workspace.clone();
    };
    let Some(target) = workspace
        .containers
        .iter()
        .find(|container| container.id == target_container_id)
    else {
        return workspace.clone();
    };
    if instance.container_id == target.id {
        return workspace.clone();
    }
    let source_id = instance.container_id.clone();
    let mut next = workspace.clone();
    if let Some(panel) = next.panels.iter_mut().find(|panel| panel.id == instance_id) {
        panel.container_id = target.id.clone();
    }
    let source_remaining = workspace
        .containers
        .iter()
        .find(|container| container.id == source_id)
        .map(|container| {
            container
                .member_ids
                .iter()
                .filter(|id| id.as_str() != instance_id)
                .cloned()
                .collect::<Vec<_>>()
        })
        .unwrap_or_default();
    for container in &mut next.containers {
        if container.id == target.id {
            container.member_ids.push(instance_id.to_owned());
            container.active_id = instance_id.to_owned();
        } else if container.id == source_id {
            if container.active_id == instance_id {
                container.active_id = source_remaining.first().cloned().unwrap_or_default();
            }
            container.member_ids = source_remaining.clone();
        }
    }
    if source_remaining.is_empty() {
        next.containers
            .retain(|container| container.id != source_id);
        next.layout.retain(|item| item.i != source_id);
    }
    next
}

pub fn split_instance_to_new_container(workspace: &Workspace, instance_id: &str) -> Workspace {
    let Some(instance) = workspace
        .panels
        .iter()
        .find(|panel| panel.id == instance_id)
    else {
        return workspace.clone();
    };
    let Some(source) = workspace
        .containers
        .iter()
        .find(|container| container.id == instance.container_id)
    else {
        return workspace.clone();
    };
    if source.member_ids.len() <= 1 {
        return workspace.clone();
    }
    let container_id = new_container_id(workspace);
    let remaining: Vec<String> = source
        .member_ids
        .iter()
        .filter(|id| id.as_str() != instance_id)
        .cloned()
        .collect();
    let mut next = workspace.clone();
    if let Some(panel) = next.panels.iter_mut().find(|panel| panel.id == instance_id) {
        panel.container_id = container_id.clone();
    }
    if let Some(current) = next
        .containers
        .iter_mut()
        .find(|container| container.id == source.id)
    {
        current.member_ids = remaining.clone();
        if current.active_id == instance_id {
            current.active_id = remaining.first().cloned().unwrap_or_default();
        }
    }
    next.containers.push(Container {
        id: container_id.clone(),
        member_ids: vec![instance_id.to_owned()],
        active_id: instance_id.to_owned(),
    });
    if let Some(item) = seed_layout_item(&container_id, &instance.r#type) {
        next.layout.push(item);
    }
    next
}

pub fn update_instance_config(
    workspace: &Workspace,
    instance_id: &str,
    config: PanelConfig,
) -> Workspace {
    if !workspace.panels.iter().any(|panel| panel.id == instance_id) {
        return workspace.clone();
    }
    let mut next = workspace.clone();
    if let Some(panel) = next.panels.iter_mut().find(|panel| panel.id == instance_id) {
        panel.config = config;
    }
    next
}

pub fn update_layout(workspace: &Workspace, layout: Vec<LayoutItem>) -> Workspace {
    Workspace {
        layout,
        ..workspace.clone()
    }
}

pub fn change_panel_group(
    workspace: &Workspace,
    instance_id: &str,
    next_group: Option<LinkGroup>,
    group_quotes: &GroupQuoteMap,
) -> Workspace {
    let mut next = workspace.clone();
    if let Some(panel) = next.panels.iter_mut().find(|panel| panel.id == instance_id) {
        *panel = change_instance_group(panel, next_group, group_quotes);
    }
    next
}

pub fn pin_panel_symbol(
    workspace: &Workspace,
    instance_id: &str,
    symbol: impl Into<String>,
) -> Workspace {
    let symbol = symbol.into();
    let mut next = workspace.clone();
    if let Some(panel) = next.panels.iter_mut().find(|panel| panel.id == instance_id) {
        *panel = pin_independent_symbol(panel, symbol);
    }
    next
}

// -----------------------------------------------------------------------------
// Persistence migration and normalization
// -----------------------------------------------------------------------------

pub const CURRENT_WORKSPACE_SCHEMA_VERSION: u32 = 3;
pub const STORAGE_WORKSPACES_V2: &str = "terminal-workspaces-v2";
pub const STORAGE_WORKSPACES_V1: &str = "terminal-workspaces-v1";
pub const STORAGE_PANELS_V2: &str = "terminal-panels-v2";
pub const STORAGE_LAYOUT_V2: &str = "terminal-layout-v2";
pub const STORAGE_HOTKEY_OVERRIDES_V1: &str = "terminal-hotkey-overrides-v1";

#[derive(Clone, Debug, Default, Eq, PartialEq, Serialize, Deserialize)]
pub struct MigrationReport {
    #[serde(default)]
    pub unknown_panel_types: Vec<String>,
    #[serde(default)]
    pub dropped_panel_ids: Vec<String>,
    #[serde(default)]
    pub dropped_container_ids: Vec<String>,
    #[serde(default)]
    pub defaulted_filter_workspace_ids: Vec<String>,
    #[serde(default)]
    pub defaulted_theme_workspace_ids: Vec<String>,
    #[serde(default)]
    pub invalid_theme_workspace_ids: Vec<String>,
    #[serde(default)]
    pub warnings: Vec<String>,
}

impl MigrationReport {
    fn unknown(&mut self, id: &str, kind: &str) {
        self.unknown_panel_types.push(kind.to_owned());
        self.dropped_panel_ids.push(id.to_owned());
    }
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct MigrationResult {
    pub workspaces: Vec<Workspace>,
    #[serde(rename = "activeId", skip_serializing_if = "Option::is_none")]
    pub active_id: Option<String>,
    pub report: MigrationReport,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct LegacyPanelInstanceV1 {
    pub id: String,
    #[serde(rename = "type")]
    pub r#type: PanelType,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct LegacyWorkspaceV1 {
    pub id: String,
    pub name: String,
    pub panels: Vec<LegacyPanelInstanceV1>,
    #[serde(default)]
    pub layout: Vec<LayoutItem>,
    #[serde(default)]
    pub universe: Option<MarketUniverse>,
    #[serde(default, rename = "caseId")]
    pub case_id: Option<String>,
}

pub fn migrate_workspace_v1_to_v2<T: Serialize>(legacy: T) -> Workspace {
    migrate_workspace_v1_to_v2_with_symbol(legacy, "AAPL")
}

pub fn migrate_workspace_v1_to_v2_with_symbol<T: Serialize>(
    legacy: T,
    fallback_symbol: impl Into<String>,
) -> Workspace {
    let value = serde_json::to_value(legacy).unwrap_or(Value::Null);
    let mut report = MigrationReport::default();
    parse_workspace_value(&value, true, &fallback_symbol.into(), &mut report)
}

pub fn migrate_workspaces_v1_to_v2<T: Serialize>(legacy: T) -> Vec<Workspace> {
    let value = serde_json::to_value(legacy).unwrap_or(Value::Array(Vec::new()));
    let Some(array) = value.as_array() else {
        return Vec::new();
    };
    array
        .iter()
        .map(migrate_workspace_v1_to_v2)
        .collect()
}

pub fn is_legacy_v1_shape(value: &Value) -> bool {
    let Some(workspaces) = value
        .as_array()
        .or_else(|| value.get("workspaces").and_then(Value::as_array))
    else {
        return false;
    };
    if workspaces.is_empty() {
        return true;
    }
    workspaces.iter().all(|workspace| {
        workspace
            .get("panels")
            .and_then(Value::as_array)
            .map(|panels| {
                panels
                    .iter()
                    .all(|panel| panel.get("containerId").is_none())
            })
            .unwrap_or(true)
    })
}

fn parse_layout(value: Option<&Value>) -> Vec<LayoutItem> {
    value
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .filter_map(|item| {
            let object = item.as_object()?;
            let i = object.get("i")?.as_str()?.to_owned();
            if i.is_empty() {
                return None;
            }
            let x = object.get("x").and_then(Value::as_i64).unwrap_or(0) as i32;
            let y = object.get("y").and_then(Value::as_i64).unwrap_or(0) as i32;
            let w = object
                .get("w")
                .and_then(Value::as_u64)
                .unwrap_or(1)
                .min(u16::MAX as u64) as u16;
            let h = object
                .get("h")
                .and_then(Value::as_u64)
                .unwrap_or(1)
                .min(u16::MAX as u64) as u16;
            if w == 0 || h == 0 {
                return None;
            }
            Some(LayoutItem {
                i,
                x,
                y,
                w,
                h,
                min_w: object
                    .get("minW")
                    .and_then(Value::as_u64)
                    .map(|v| v.min(u16::MAX as u64) as u16),
                min_h: object
                    .get("minH")
                    .and_then(Value::as_u64)
                    .map(|v| v.min(u16::MAX as u64) as u16),
            })
        })
        .collect()
}

fn parse_group(value: Option<&Value>, legacy_v1: bool) -> Option<LinkGroup> {
    if legacy_v1 {
        return Some(LinkGroup::A);
    }
    value.and_then(Value::as_str).and_then(LinkGroup::parse)
}

fn parse_group_quotes(value: Option<&Value>, fallback_symbol: &str) -> GroupQuoteMap {
    let Some(object) = value.and_then(Value::as_object) else {
        return default_group_quotes(fallback_symbol);
    };
    let mut result = GroupQuoteMap::new();
    for group in LINK_GROUPS {
        let Some(symbol) = object
            .get(group.as_str())
            .and_then(Value::as_str)
            .filter(|symbol| !symbol.is_empty())
        else {
            return default_group_quotes(fallback_symbol);
        };
        result.insert(group, symbol.to_owned());
    }
    result
}

fn parse_workspace_value(
    value: &Value,
    legacy_v1: bool,
    fallback_symbol: &str,
    report: &mut MigrationReport,
) -> Workspace {
    let Some(object) = value.as_object() else {
        report
            .warnings
            .push("workspace record is not an object; replaced with defaults".to_owned());
        return default_workspace(fallback_symbol);
    };
    let id = object
        .get("id")
        .and_then(Value::as_str)
        .filter(|id| !id.is_empty())
        .unwrap_or("ws-legacy")
        .to_owned();
    let name = object
        .get("name")
        .and_then(Value::as_str)
        .unwrap_or("Live Market")
        .to_owned();
    let mut panels = Vec::new();
    if let Some(raw_panels) = object.get("panels").and_then(Value::as_array) {
        for raw in raw_panels {
            let Some(panel_object) = raw.as_object() else {
                continue;
            };
            let Some(panel_id) = panel_object
                .get("id")
                .and_then(Value::as_str)
                .filter(|id| !id.is_empty())
            else {
                continue;
            };
            let Some(kind) = panel_object
                .get("type")
                .and_then(Value::as_str)
                .filter(|kind| !kind.is_empty())
            else {
                continue;
            };
            if panel_spec(kind).is_none() {
                report.unknown(panel_id, kind);
                continue;
            }
            let config = panel_object
                .get("config")
                .and_then(Value::as_object)
                .map(|map| {
                    map.iter()
                        .map(|(key, value)| (key.clone(), value.clone()))
                        .collect()
                })
                .unwrap_or_default();
            let container_id = panel_object
                .get("containerId")
                .and_then(Value::as_str)
                .filter(|id| !id.is_empty())
                .unwrap_or(panel_id)
                .to_owned();
            panels.push(PanelInstance {
                id: panel_id.to_owned(),
                r#type: PanelType::from(kind),
                container_id,
                group: parse_group(panel_object.get("group"), legacy_v1),
                config,
            });
        }
    }

    let valid_panel_ids: HashSet<String> = panels.iter().map(|panel| panel.id.clone()).collect();
    let mut containers = Vec::new();
    if let Some(raw_containers) = object.get("containers").and_then(Value::as_array) {
        for raw in raw_containers {
            let Some(container_object) = raw.as_object() else {
                continue;
            };
            let Some(container_id) = container_object
                .get("id")
                .and_then(Value::as_str)
                .filter(|id| !id.is_empty())
            else {
                continue;
            };
            let members = container_object
                .get("memberIds")
                .and_then(Value::as_array)
                .map(|ids| {
                    ids.iter()
                        .filter_map(Value::as_str)
                        .filter(|id| valid_panel_ids.contains(*id))
                        .map(str::to_owned)
                        .collect::<Vec<_>>()
                })
                .unwrap_or_default();
            if members.is_empty() {
                report.dropped_container_ids.push(container_id.to_owned());
                continue;
            }
            let active_id = container_object
                .get("activeId")
                .and_then(Value::as_str)
                .filter(|id| members.iter().any(|member| member == id))
                .map(str::to_owned)
                .unwrap_or_else(|| members[0].clone());
            containers.push(Container {
                id: container_id.to_owned(),
                member_ids: members,
                active_id,
            });
        }
    }
    let mut container_ids: HashSet<String> = containers
        .iter()
        .map(|container| container.id.clone())
        .collect();
    for panel in &panels {
        if !container_ids.contains(&panel.container_id) {
            container_ids.insert(panel.container_id.clone());
            containers.push(Container {
                id: panel.container_id.clone(),
                member_ids: vec![panel.id.clone()],
                active_id: panel.id.clone(),
            });
        } else if let Some(container) = containers
            .iter_mut()
            .find(|container| container.id == panel.container_id)
            && !container
                .member_ids
                .iter()
                .any(|member| member == &panel.id)
            {
                container.member_ids.push(panel.id.clone());
            }
    }
    let retained_container_ids: HashSet<String> = containers
        .iter()
        .map(|container| container.id.clone())
        .collect();
    let layout = parse_layout(object.get("layout"))
        .into_iter()
        .filter(|item| retained_container_ids.contains(&item.i))
        .collect();
    let universe = match object.get("universe").and_then(Value::as_str) {
        Some("cn") => MarketUniverse::Cn,
        Some("crypto") => MarketUniverse::Crypto,
        Some("us_futures") => MarketUniverse::UsFutures,
        Some("global") => MarketUniverse::Global,
        _ => MarketUniverse::All,
    };
    let filters = match object.get("filters") {
        Some(Value::Object(filters)) => filters
            .iter()
            .map(|(key, value)| (key.clone(), value.clone()))
            .collect(),
        Some(_) => {
            report.defaulted_filter_workspace_ids.push(id.clone());
            report.warnings.push(format!(
                "workspace {id} filters were not an object; defaulted to empty"
            ));
            BTreeMap::new()
        }
        None => {
            report.defaulted_filter_workspace_ids.push(id.clone());
            BTreeMap::new()
        }
    };
    let theme = match object.get("theme") {
        Some(Value::String(theme)) => match theme.as_str() {
            "light" => ThemeReference::Light,
            "dark" => ThemeReference::Dark,
            "terminal" => ThemeReference::Terminal,
            _ => {
                report.invalid_theme_workspace_ids.push(id.clone());
                report.defaulted_theme_workspace_ids.push(id.clone());
                report.warnings.push(format!(
                    "workspace {id} theme {theme:?} is unsupported; defaulted to dark"
                ));
                ThemeReference::Dark
            }
        },
        Some(theme) => {
            report.invalid_theme_workspace_ids.push(id.clone());
            report.defaulted_theme_workspace_ids.push(id.clone());
            report.warnings.push(format!(
                "workspace {id} theme {theme} is unsupported; defaulted to dark"
            ));
            ThemeReference::Dark
        }
        None => {
            report.defaulted_theme_workspace_ids.push(id.clone());
            ThemeReference::Dark
        }
    };
    Workspace {
        id,
        name,
        panels,
        containers,
        layout,
        universe,
        case_id: object
            .get("caseId")
            .and_then(Value::as_str)
            .map(str::to_owned),
        group_quotes: parse_group_quotes(object.get("groupQuotes"), fallback_symbol),
        filters,
        theme,
    }
}

pub fn normalize_workspace_groups(
    mut workspace: Workspace,
    fallback_symbol: impl Into<String>,
) -> Workspace {
    let fallback_symbol = fallback_symbol.into();
    for panel in &mut workspace.panels {
        // Deserialized Rust values can only hold A/B/C/D/null; this routine still makes
        // the missing-group and missing-symbol behavior explicit for callers.
        if panel.group.is_none() {
            continue;
        }
    }
    if LINK_GROUPS.iter().any(|group| {
        !workspace
            .group_quotes
            .get(group)
            .is_some_and(|symbol| !symbol.is_empty())
    }) {
        workspace.group_quotes = default_group_quotes(fallback_symbol);
    }
    workspace
}

/// Migrate any supported persisted payload. `value` may be the v3/v2 envelope, v1 envelope,
/// a bare v1/v2 workspace array, or the v0 panels/layout storage fixture.
pub fn migrate_persisted_workspaces(
    value: &Value,
    fallback_symbol: impl Into<String>,
) -> MigrationResult {
    let fallback_symbol = fallback_symbol.into();
    let mut report = MigrationReport::default();
    let (raw_workspaces, active_id) = if let Some(object) = value.as_object() {
        if let Some(storage) = object.get("storage").and_then(Value::as_object) {
            let panels = storage
                .get(STORAGE_PANELS_V2)
                .cloned()
                .unwrap_or_else(|| Value::Array(Vec::new()));
            let layout = storage
                .get(STORAGE_LAYOUT_V2)
                .cloned()
                .unwrap_or_else(|| Value::Array(Vec::new()));
            let selected = object
                .get("selectedSymbol")
                .and_then(Value::as_str)
                .unwrap_or(&fallback_symbol);
            let workspace = json!({
                "id": "ws-legacy",
                "name": "Live Market",
                "panels": panels,
                "layout": layout,
                "groupQuotes": { "A": selected, "B": selected, "C": selected, "D": selected }
            });
            (vec![workspace], None)
        } else if let Some(workspaces) = object.get("workspaces").and_then(Value::as_array) {
            (
                workspaces.clone(),
                object
                    .get("activeId")
                    .and_then(Value::as_str)
                    .map(str::to_owned),
            )
        } else {
            (vec![value.clone()], None)
        }
    } else if let Some(array) = value.as_array() {
        (array.clone(), None)
    } else {
        (Vec::new(), None)
    };
    let legacy_v1 = raw_workspaces.iter().all(|workspace| {
        workspace
            .get("panels")
            .and_then(Value::as_array)
            .map(|panels| {
                panels
                    .iter()
                    .all(|panel| panel.get("containerId").is_none())
            })
            .unwrap_or(true)
    });
    let mut workspaces: Vec<Workspace> = raw_workspaces
        .iter()
        .map(|workspace| parse_workspace_value(workspace, legacy_v1, &fallback_symbol, &mut report))
        .collect();
    if workspaces.is_empty()
        || (workspaces
            .iter()
            .all(|workspace| workspace.panels.is_empty())
            && !report.unknown_panel_types.is_empty())
    {
        workspaces = vec![default_workspace(fallback_symbol)];
        report
            .warnings
            .push("no recoverable panel remained; default workspace restored".to_owned());
    }
    let active_id = active_id
        .filter(|id| workspaces.iter().any(|workspace| workspace.id == *id))
        .or_else(|| workspaces.first().map(|workspace| workspace.id.clone()));
    MigrationResult {
        workspaces,
        active_id,
        report,
    }
}

pub fn migrate_workspace_archive(
    value: &Value,
    fallback_symbol: impl Into<String>,
) -> MigrationResult {
    migrate_persisted_workspaces(value, fallback_symbol)
}

pub fn migrate_hotkey_overrides(value: &Value) -> BTreeMap<String, Option<String>> {
    value
        .as_object()
        .map(|object| {
            object
                .iter()
                .filter_map(|(id, value)| {
                    if value.is_null() {
                        Some((id.clone(), None))
                    } else {
                        value.as_str().map(|key| (id.clone(), Some(key.to_owned())))
                    }
                })
                .collect()
        })
        .unwrap_or_default()
}

// -----------------------------------------------------------------------------
// GO Bar command plans and aliases
// -----------------------------------------------------------------------------

#[derive(Clone, Copy, Debug, Eq, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum CommandKind {
    Backtest,
    Review,
    News,
    Risk,
    Theme,
    Panel,
    BareSymbol,
}

#[derive(Clone, Debug, Eq, PartialEq, Serialize, Deserialize)]
pub enum CommandIntent {
    Backtest { strategy_id: String, symbol: String },
    Review { run_id: String },
    News { symbol: String },
    Risk,
    Theme,
    Panel { panel_type: PanelType },
    BareSymbol { symbol: String },
}

#[derive(Clone, Debug, Eq, PartialEq, Serialize, Deserialize)]
pub struct CommandError {
    pub code: String,
    pub message: String,
}

#[derive(Clone, Debug, Eq, PartialEq, Serialize, Deserialize)]
pub struct CommandPlan {
    pub input: String,
    pub kind: Option<CommandKind>,
    pub intent: Option<CommandIntent>,
    #[serde(default)]
    pub steps: Vec<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub summary: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub error: Option<CommandError>,
}

impl CommandPlan {
    pub fn error(
        input: impl Into<String>,
        code: impl Into<String>,
        message: impl Into<String>,
    ) -> Self {
        Self {
            input: input.into(),
            kind: None,
            intent: None,
            steps: Vec::new(),
            summary: None,
            error: Some(CommandError {
                code: code.into(),
                message: message.into(),
            }),
        }
    }
}

fn strategy_alias(value: &str) -> Option<(&'static str, &'static str)> {
    match value.to_ascii_uppercase().as_str() {
        "RSI" => Some(("rsi_reversion", "RSI 反转")),
        "MA" | "均线" => Some(("ma_cross", "双均线")),
        "BB" | "BOLL" => Some(("bbands_breakout", "布林突破")),
        _ => None,
    }
}

/// Parse only the legacy verb grammar.  A non-verb input returns `None`, allowing callers to
/// fall back to panel aliases or a bare symbol exactly as the Web command bar did.
pub fn parse_go_command(raw: &str) -> Option<CommandPlan> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return None;
    }
    let parts: Vec<&str> = trimmed.split_whitespace().collect();
    let verb = parts[0].to_ascii_uppercase();
    if verb == "BT" && parts.len() >= 3 {
        let (strategy_id, strategy_label) = strategy_alias(parts[1])?;
        let symbol = parts[2].to_ascii_uppercase();
        return Some(CommandPlan {
            input: trimmed.to_owned(),
            kind: Some(CommandKind::Backtest),
            intent: Some(CommandIntent::Backtest {
                strategy_id: strategy_id.to_owned(),
                symbol: symbol.clone(),
            }),
            steps: vec![
                "打开 Lab · Strategy Builder Board".to_owned(),
                format!("Symbol: {symbol}"),
                format!("Strategy: {strategy_label}"),
                "Panels: 回测配置 · 资金曲线 · Run Evidence".to_owned(),
            ],
            summary: Some(format!(
                "bt {} {} → Lab · {} · {}",
                parts[1], symbol, strategy_label, symbol
            )),
            error: None,
        });
    }
    if verb == "REVIEW"
        && parts
            .get(1)
            .is_some_and(|part| part.eq_ignore_ascii_case("run"))
        && parts.get(2).is_some()
    {
        let run_id = parts[2].to_owned();
        return Some(CommandPlan {
            input: trimmed.to_owned(),
            kind: Some(CommandKind::Review),
            intent: Some(CommandIntent::Review {
                run_id: run_id.clone(),
            }),
            steps: vec![
                "打开 Lab · Strategy Builder Board".to_owned(),
                format!("Run: {run_id}"),
                "Panels: 资金曲线 · Run Evidence（聚焦证据）".to_owned(),
            ],
            summary: Some(format!("review run {run_id} → Lab · Evidence 聚焦")),
            error: None,
        });
    }
    if verb == "NEWS" && parts.get(1).is_some() {
        let symbol = parts[1].to_ascii_uppercase();
        return Some(CommandPlan {
            input: trimmed.to_owned(),
            kind: Some(CommandKind::News),
            intent: Some(CommandIntent::News {
                symbol: symbol.clone(),
            }),
            steps: vec![
                format!("Symbol: {symbol}"),
                "打开面板: 资讯 NEWS".to_owned(),
            ],
            summary: Some(format!("news {symbol} → 选中标的并打开资讯面板")),
            error: None,
        });
    }
    if verb == "RISK" {
        return Some(CommandPlan {
            input: trimmed.to_owned(),
            kind: Some(CommandKind::Risk),
            intent: Some(CommandIntent::Risk),
            steps: vec!["打开面板: 压力测试 STRESS".to_owned()],
            summary: Some("risk → 打开压力测试面板".to_owned()),
            error: None,
        });
    }
    if verb == "THEME" {
        return Some(CommandPlan {
            input: trimmed.to_owned(),
            kind: Some(CommandKind::Theme),
            intent: Some(CommandIntent::Theme),
            steps: vec!["切换主题选择器".to_owned()],
            summary: Some("theme → 切换主题".to_owned()),
            error: None,
        });
    }
    None
}

/// Parse the complete command-bar fallback chain: verb → panel alias → bare symbol → error.
pub fn parse_go_bar(raw: &str) -> CommandPlan {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return CommandPlan::error(trimmed, "EMPTY_COMMAND", "请输入代码、面板别名或命令");
    }
    if let Some(plan) = parse_go_command(trimmed) {
        return plan;
    }
    let normalized = {
        let mut parts: Vec<&str> = trimmed.split_whitespace().collect();
        if parts.last().is_some_and(|part| {
            part.eq_ignore_ascii_case("GO") || part.eq_ignore_ascii_case("EQUITY")
        }) {
            parts.pop();
        }
        parts.join(" ").to_ascii_uppercase()
    };
    if let Some(panel_type) = panel_type_for_alias(&normalized) {
        return CommandPlan {
            input: trimmed.to_owned(),
            kind: Some(CommandKind::Panel),
            intent: Some(CommandIntent::Panel {
                panel_type: panel_type.clone(),
            }),
            steps: vec![format!("打开面板: {panel_type}")],
            summary: Some(format!("{normalized} → {panel_type}")),
            error: None,
        };
    }
    if normalized.split_whitespace().count() == 1 && !normalized.is_empty() {
        let symbol = normalized;
        return CommandPlan {
            input: trimmed.to_owned(),
            kind: Some(CommandKind::BareSymbol),
            intent: Some(CommandIntent::BareSymbol {
                symbol: symbol.clone(),
            }),
            steps: vec![format!("Symbol: {symbol}")],
            summary: Some(format!("{symbol} → A 组")),
            error: None,
        };
    }
    CommandPlan::error(
        trimmed,
        "UNKNOWN_COMMAND",
        format!("未找到命令或代码：{trimmed}"),
    )
}

pub fn parse_command(raw: &str) -> CommandPlan {
    parse_go_bar(raw)
}

// -----------------------------------------------------------------------------
// Replay state machine and pure replay-control helpers
// -----------------------------------------------------------------------------

#[derive(Clone, Copy, Debug, Eq, PartialEq, Serialize, Deserialize)]
pub enum ReplayMode {
    #[serde(rename = "FIXTURE PLAYBACK")]
    FixturePlayback,
    #[serde(rename = "REPLAY")]
    Replay,
    #[serde(rename = "LIVE")]
    Live,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct ReplayState {
    pub mode: ReplayMode,
    pub seq: u64,
    pub clock: f64,
    pub replay: bool,
    pub playing: bool,
    #[serde(skip)]
    previous_mode: Option<ReplayMode>,
}

impl Default for ReplayState {
    fn default() -> Self {
        Self {
            mode: ReplayMode::FixturePlayback,
            seq: 0,
            clock: 1.0,
            replay: false,
            playing: true,
            previous_mode: None,
        }
    }
}

impl ReplayState {
    pub fn enter_replay(&self) -> Self {
        if self.replay {
            return self.clone();
        }
        Self {
            mode: ReplayMode::Replay,
            replay: true,
            playing: false,
            previous_mode: Some(self.mode),
            ..self.clone()
        }
    }

    pub fn exit_replay(&self) -> Self {
        if !self.replay {
            return self.clone();
        }
        Self {
            mode: self.previous_mode.unwrap_or(ReplayMode::FixturePlayback),
            replay: false,
            playing: true,
            previous_mode: None,
            ..self.clone()
        }
    }

    pub fn play(&self) -> Self {
        if !self.replay || self.playing {
            return self.clone();
        }
        Self {
            playing: true,
            ..self.clone()
        }
    }

    pub fn pause(&self) -> Self {
        if !self.replay || !self.playing {
            return self.clone();
        }
        Self {
            playing: false,
            ..self.clone()
        }
    }

    pub fn toggle_playing(&self) -> Self {
        if !self.replay {
            self.clone()
        } else if self.playing {
            self.pause()
        } else {
            self.play()
        }
    }

    pub fn step(&self, steps: i64) -> Self {
        if !self.replay || steps <= 0 {
            return self.clone();
        }
        Self {
            seq: self.seq.saturating_add(steps as u64),
            ..self.clone()
        }
    }

    pub fn seek(&self, target: f64) -> Self {
        if !self.replay || !target.is_finite() || target <= self.seq as f64 {
            return self.clone();
        }
        Self {
            seq: target.floor() as u64,
            ..self.clone()
        }
    }

    /// Mirrors `kd-feed.setClockSpeed`: non-finite input is ignored, finite input clamps to
    /// the 0.1..10 source range, including while replay is paused.
    pub fn set_clock_speed(&self, speed: f64) -> Self {
        if !speed.is_finite() {
            return self.clone();
        }
        Self {
            clock: speed.clamp(0.1, 10.0),
            ..self.clone()
        }
    }
}

pub fn enter_replay(state: &ReplayState) -> ReplayState {
    state.enter_replay()
}
pub fn exit_replay(state: &ReplayState) -> ReplayState {
    state.exit_replay()
}
pub fn play_replay(state: &ReplayState) -> ReplayState {
    state.play()
}
pub fn pause_replay(state: &ReplayState) -> ReplayState {
    state.pause()
}
pub fn toggle_replay_playing(state: &ReplayState) -> ReplayState {
    state.toggle_playing()
}
pub fn step_replay(state: &ReplayState, steps: i64) -> ReplayState {
    state.step(steps)
}
pub fn seek_replay_to_seq(state: &ReplayState, target: f64) -> ReplayState {
    state.seek(target)
}
pub fn set_clock_speed(state: &ReplayState, speed: f64) -> ReplayState {
    state.set_clock_speed(speed)
}

pub const REPLAY_SPEEDS: [f64; 5] = [0.5, 1.0, 2.0, 5.0, 8.0];

pub fn is_valid_replay_speed(speed: f64) -> bool {
    REPLAY_SPEEDS
        .iter()
        .any(|candidate| (*candidate - speed).abs() < f64::EPSILON)
}

pub fn format_replay_speed(speed: f64) -> String {
    let rounded = (speed * 10.0).round() / 10.0;
    if rounded.fract() == 0.0 {
        format!("{rounded:.0}x")
    } else {
        format!("{rounded:.1}x")
    }
}

pub fn describe_seek(from_seq: i64, to_seq: i64) -> String {
    if to_seq <= from_seq {
        "目标位置早于或等于当前位置，未快进".to_owned()
    } else {
        format!("快进 {} 帧 → seq {to_seq}", to_seq - from_seq)
    }
}

pub fn seq_to_progress_pct(current_seq: i64, start_seq: i64, window_size: i64) -> f64 {
    if window_size <= 0 {
        return 0.0;
    }
    (((current_seq - start_seq) as f64 / window_size as f64) * 100.0).clamp(0.0, 100.0)
}

pub fn progress_pct_to_seq(pct: f64, start_seq: i64, window_size: i64) -> i64 {
    let pct = if pct.is_finite() {
        pct.clamp(0.0, 100.0)
    } else {
        0.0
    };
    (start_seq as f64 + (pct / 100.0) * window_size as f64).round() as i64
}

// -----------------------------------------------------------------------------
// Hotkeys, scope resolution and keyup/hold semantics
// -----------------------------------------------------------------------------

#[derive(Clone, Copy, Debug, Eq, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum HotkeyScope {
    Global,
    Panel,
}

#[derive(Clone, Copy, Debug, Eq, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum HotkeyCategory {
    Global,
    Trading,
    Charting,
    SmartDom,
    Screenshot,
}

#[derive(Clone, Debug, Eq, PartialEq, Serialize, Deserialize)]
pub struct HotkeyBinding {
    pub id: String,
    pub label: String,
    pub category: HotkeyCategory,
    pub scope: HotkeyScope,
    #[serde(default, rename = "panelType", skip_serializing_if = "Option::is_none")]
    pub panel_type: Option<String>,
    pub key: Option<String>,
    #[serde(default, rename = "allowWhenTyping")]
    pub allow_when_typing: bool,
    #[serde(default)]
    pub hold: bool,
}

#[derive(Clone, Debug, Eq, PartialEq, Serialize, Deserialize)]
pub struct HotkeyConflict {
    pub key: String,
    pub ids: Vec<String>,
}

pub fn normalize_key(key: &str) -> String {
    let parts: Vec<&str> = key.split('+').collect();
    let main = parts.last().copied().unwrap_or_default();
    let main = if main.chars().count() == 1 {
        main.to_ascii_lowercase()
    } else {
        main.to_owned()
    };
    let modifiers = ["ctrl", "alt", "shift"];
    let normalized: Vec<&str> = modifiers
        .into_iter()
        .filter(|modifier| {
            parts[..parts.len().saturating_sub(1)]
                .iter()
                .any(|part| part.eq_ignore_ascii_case(modifier))
        })
        .collect();
    if normalized.is_empty() {
        main
    } else {
        format!("{}+{main}", normalized.join("+"))
    }
}

pub fn combo_from_event(key: &str, ctrl: bool, alt: bool, shift: bool) -> String {
    let mut parts = Vec::new();
    if ctrl {
        parts.push("Ctrl");
    }
    if alt {
        parts.push("Alt");
    }
    if shift {
        parts.push("Shift");
    }
    parts.push(key);
    normalize_key(&parts.join("+"))
}

#[derive(Clone, Debug, Default, Eq, PartialEq)]
pub struct HotkeyRegistry {
    bindings: BTreeMap<String, HotkeyBinding>,
}

impl HotkeyRegistry {
    pub fn empty() -> Self {
        Self::default()
    }

    pub fn from(bindings: impl IntoIterator<Item = HotkeyBinding>) -> Self {
        let mut registry = Self::empty();
        for binding in bindings {
            registry = registry.register(binding);
        }
        registry
    }

    pub fn register(&self, binding: HotkeyBinding) -> Self {
        let mut bindings = self.bindings.clone();
        bindings.insert(binding.id.clone(), binding);
        Self { bindings }
    }

    pub fn unregister(&self, id: &str) -> Self {
        if !self.bindings.contains_key(id) {
            return self.clone();
        }
        let mut bindings = self.bindings.clone();
        bindings.remove(id);
        Self { bindings }
    }

    pub fn get(&self, id: &str) -> Option<&HotkeyBinding> {
        self.bindings.get(id)
    }

    pub fn all(&self) -> Vec<HotkeyBinding> {
        self.bindings.values().cloned().collect()
    }

    pub fn by_category(&self, category: HotkeyCategory) -> Vec<HotkeyBinding> {
        self.bindings
            .values()
            .filter(|binding| binding.category == category)
            .cloned()
            .collect()
    }

    pub fn resolve(&self, key: &str, focused_panel_type: Option<&str>) -> Option<HotkeyBinding> {
        let normalized = normalize_key(key);
        if let Some(panel_type) = focused_panel_type
            && let Some(binding) = self.bindings.values().find(|binding| {
                binding
                    .key
                    .as_deref()
                    .is_some_and(|bound| normalize_key(bound) == normalized)
                    && binding.scope == HotkeyScope::Panel
                    && binding.panel_type.as_deref() == Some(panel_type)
            }) {
                return Some(binding.clone());
            }
        self.bindings
            .values()
            .find(|binding| {
                binding
                    .key
                    .as_deref()
                    .is_some_and(|bound| normalize_key(bound) == normalized)
                    && binding.scope == HotkeyScope::Global
            })
            .cloned()
    }

    pub fn find_conflicts(&self) -> Vec<HotkeyConflict> {
        let mut by_key: BTreeMap<String, Vec<String>> = BTreeMap::new();
        for binding in self.bindings.values() {
            if let Some(key) = binding.key.as_deref() {
                by_key
                    .entry(normalize_key(key))
                    .or_default()
                    .push(binding.id.clone());
            }
        }
        by_key
            .into_iter()
            .filter_map(|(key, mut ids)| {
                if ids.len() > 1 {
                    ids.sort();
                    Some(HotkeyConflict { key, ids })
                } else {
                    None
                }
            })
            .collect()
    }

    pub fn has_conflict(&self, id: &str) -> bool {
        self.get(id)
            .and_then(|binding| binding.key.as_deref())
            .is_some_and(|_| {
                self.find_conflicts()
                    .iter()
                    .any(|conflict| conflict.ids.iter().any(|item| item == id))
            })
    }

    pub fn rebind(&self, id: &str, new_key: Option<String>) -> Result<Self, String> {
        let Some(binding) = self.get(id) else {
            return Err(String::new());
        };
        if let Some(key) = new_key.as_deref() {
            let normalized = normalize_key(key);
            if let Some(occupant) = self.bindings.values().find(|other| {
                other.id != id
                    && other
                        .key
                        .as_deref()
                        .is_some_and(|bound| normalize_key(bound) == normalized)
            }) {
                return Err(occupant.id.clone());
            }
        }
        Ok(self.register(HotkeyBinding {
            key: new_key,
            ..binding.clone()
        }))
    }
}

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub struct DispatchContext {
    pub trading_locked: bool,
    pub replay: bool,
    pub text_input_focused: bool,
}

#[derive(Clone, Debug, Eq, PartialEq)]
pub enum DispatchDecision {
    Suppressed {
        reason: DispatchSuppression,
    },
    Dispatch {
        binding: HotkeyBinding,
        locked: bool,
    },
}

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum DispatchSuppression {
    NoBinding,
    TypingBlocked,
    ReplaySilent,
}

pub fn resolve_dispatch(
    registry: &HotkeyRegistry,
    key: &str,
    focused_panel_type: Option<&str>,
    context: DispatchContext,
) -> DispatchDecision {
    let Some(binding) = registry.resolve(key, focused_panel_type) else {
        return DispatchDecision::Suppressed {
            reason: DispatchSuppression::NoBinding,
        };
    };
    if context.text_input_focused && !binding.allow_when_typing {
        return DispatchDecision::Suppressed {
            reason: DispatchSuppression::TypingBlocked,
        };
    }
    if binding.category == HotkeyCategory::Trading && context.replay {
        return DispatchDecision::Suppressed {
            reason: DispatchSuppression::ReplaySilent,
        };
    }
    DispatchDecision::Dispatch {
        locked: binding.category == HotkeyCategory::Trading && context.trading_locked,
        binding,
    }
}

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum HotkeyPhase {
    KeyDown,
    KeyUp,
}

#[derive(Clone, Debug, Eq, PartialEq)]
pub enum HotkeyDispatch {
    Decision(DispatchDecision),
    HoldReleased { binding: HotkeyBinding },
}

pub fn dispatch_hotkey(
    registry: &HotkeyRegistry,
    key: &str,
    focused_panel_type: Option<&str>,
    context: DispatchContext,
    phase: HotkeyPhase,
) -> HotkeyDispatch {
    if phase == HotkeyPhase::KeyDown {
        return HotkeyDispatch::Decision(resolve_dispatch(
            registry,
            key,
            focused_panel_type,
            context,
        ));
    }
    match registry.resolve(key, focused_panel_type) {
        Some(binding)
            if binding.hold && !(context.text_input_focused && !binding.allow_when_typing) =>
        {
            HotkeyDispatch::HoldReleased { binding }
        }
        _ => HotkeyDispatch::Decision(DispatchDecision::Suppressed {
            reason: DispatchSuppression::NoBinding,
        }),
    }
}

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub struct TradingHotkeyDefaults {
    pub buy_market: Option<&'static str>,
    pub sell_market: Option<&'static str>,
    pub buy_ask: Option<&'static str>,
    pub buy_bid: Option<&'static str>,
    pub sell_ask: Option<&'static str>,
    pub sell_bid: Option<&'static str>,
    pub cancel_all: Option<&'static str>,
    pub cancel_limit_orders: Option<&'static str>,
    pub cancel_stop_orders: Option<&'static str>,
    pub cancel_asks: Option<&'static str>,
    pub cancel_bids: Option<&'static str>,
    pub switch_reduce_only: Option<&'static str>,
    pub temp_reduce_only: Option<&'static str>,
    pub switch_post_only: Option<&'static str>,
}

pub const DEFAULT_TRADING_HOTKEYS: TradingHotkeyDefaults = TradingHotkeyDefaults {
    buy_market: Some("ArrowUp"),
    sell_market: Some("ArrowDown"),
    buy_ask: None,
    buy_bid: Some("a"),
    sell_ask: Some("d"),
    sell_bid: None,
    cancel_all: Some("e"),
    cancel_limit_orders: Some("z"),
    cancel_stop_orders: Some("x"),
    cancel_asks: None,
    cancel_bids: None,
    switch_reduce_only: None,
    temp_reduce_only: Some("c"),
    switch_post_only: None,
};

pub fn default_trading_hotkeys() -> BTreeMap<String, Option<String>> {
    [
        ("buyMarket", DEFAULT_TRADING_HOTKEYS.buy_market),
        ("sellMarket", DEFAULT_TRADING_HOTKEYS.sell_market),
        ("buyAsk", DEFAULT_TRADING_HOTKEYS.buy_ask),
        ("buyBid", DEFAULT_TRADING_HOTKEYS.buy_bid),
        ("sellAsk", DEFAULT_TRADING_HOTKEYS.sell_ask),
        ("sellBid", DEFAULT_TRADING_HOTKEYS.sell_bid),
        ("cancelAll", DEFAULT_TRADING_HOTKEYS.cancel_all),
        (
            "cancelLimitOrders",
            DEFAULT_TRADING_HOTKEYS.cancel_limit_orders,
        ),
        (
            "cancelStopOrders",
            DEFAULT_TRADING_HOTKEYS.cancel_stop_orders,
        ),
        ("cancelAsks", DEFAULT_TRADING_HOTKEYS.cancel_asks),
        ("cancelBids", DEFAULT_TRADING_HOTKEYS.cancel_bids),
        (
            "switchReduceOnly",
            DEFAULT_TRADING_HOTKEYS.switch_reduce_only,
        ),
        ("tempReduceOnly", DEFAULT_TRADING_HOTKEYS.temp_reduce_only),
        ("switchPostOnly", DEFAULT_TRADING_HOTKEYS.switch_post_only),
    ]
    .into_iter()
    .map(|(id, key)| (id.to_owned(), key.map(str::to_owned)))
    .collect()
}

pub fn hotkey_action_for_key(key: &str) -> Option<String> {
    let normalized = if key.chars().count() == 1 {
        key.to_ascii_lowercase()
    } else {
        key.to_owned()
    };
    default_trading_hotkeys()
        .into_iter()
        .find_map(|(action, binding)| {
            (binding.as_deref() == Some(normalized.as_str())).then_some(action)
        })
}

#[derive(Clone, Copy, Debug, Eq, PartialEq, Serialize, Deserialize)]
#[derive(Default)]
pub struct TradeModeFlags {
    #[serde(rename = "reduceOnly")]
    pub reduce_only: bool,
    #[serde(rename = "postOnly")]
    pub post_only: bool,
    #[serde(rename = "tempReduceOnlyPrevValue")]
    pub temp_reduce_only_prev_value: Option<bool>,
}


pub fn initial_trade_mode_flags() -> TradeModeFlags {
    TradeModeFlags::default()
}
pub fn toggle_reduce_only(flags: TradeModeFlags) -> TradeModeFlags {
    TradeModeFlags {
        reduce_only: !flags.reduce_only,
        ..flags
    }
}
pub fn toggle_post_only(flags: TradeModeFlags) -> TradeModeFlags {
    TradeModeFlags {
        post_only: !flags.post_only,
        ..flags
    }
}
pub fn activate_temp_reduce_only(flags: TradeModeFlags) -> TradeModeFlags {
    if flags.temp_reduce_only_prev_value.is_some() {
        TradeModeFlags {
            reduce_only: true,
            ..flags
        }
    } else {
        TradeModeFlags {
            reduce_only: true,
            temp_reduce_only_prev_value: Some(flags.reduce_only),
            ..flags
        }
    }
}
pub fn release_temp_reduce_only(flags: TradeModeFlags) -> TradeModeFlags {
    let Some(previous) = flags.temp_reduce_only_prev_value else {
        return flags;
    };
    TradeModeFlags {
        reduce_only: previous,
        temp_reduce_only_prev_value: None,
        ..flags
    }
}
#[derive(Clone, Copy, Debug, Eq, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum OrderIntentKind {
    Market,
    Limit,
    TakeProfit,
    StopLoss,
    Flatten,
    Reverse,
    CancelAll,
    CancelLimitOrders,
    CancelStopOrders,
}

#[derive(Clone, Copy, Debug, Eq, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum OrderSide {
    Buy,
    Sell,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct OrderIntent {
    pub kind: OrderIntentKind,
    pub symbol: String,
    pub side: Option<OrderSide>,
    pub qty: Option<f64>,
    pub price: Option<f64>,
    #[serde(rename = "reduceOnly")]
    pub reduce_only: bool,
    #[serde(rename = "postOnly")]
    pub post_only: bool,
    #[serde(rename = "confirmToken")]
    pub confirm_token: Option<String>,
}

impl OrderIntent {
    pub fn market(symbol: impl Into<String>, side: OrderSide, qty: f64) -> Self {
        Self {
            kind: OrderIntentKind::Market,
            symbol: symbol.into(),
            side: Some(side),
            qty: Some(qty),
            price: None,
            reduce_only: false,
            post_only: false,
            confirm_token: None,
        }
    }
}

#[derive(Clone, Copy, Debug, Eq, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "UPPERCASE")]
pub enum TradingMode {
    Paper,
    Live,
}

#[derive(Clone, Copy, Debug, Eq, PartialEq, Serialize, Deserialize)]
pub struct TradingLockState {
    pub locked: bool,
    pub mode: TradingMode,
}

pub fn initial_lock_state() -> TradingLockState {
    TradingLockState {
        locked: true,
        mode: TradingMode::Paper,
    }
}
pub fn unlock(state: TradingLockState) -> TradingLockState {
    if state.mode == TradingMode::Paper {
        TradingLockState {
            locked: false,
            ..state
        }
    } else {
        state
    }
}
pub fn relock(state: TradingLockState) -> TradingLockState {
    TradingLockState {
        locked: true,
        ..state
    }
}

#[derive(Clone, Copy, Debug, Eq, PartialEq, Serialize, Deserialize)]
pub enum RiskDecision {
    #[serde(rename = "ALLOWED")]
    Allowed,
    #[serde(rename = "REJECTED")]
    Rejected,
}

#[derive(Clone, Debug, Eq, PartialEq, Serialize, Deserialize)]
pub struct RiskVerdict {
    pub decision: RiskDecision,
    pub reason: String,
    #[serde(rename = "wasConfirmed")]
    pub was_confirmed: bool,
    #[serde(default)]
    pub side_effects: BTreeSet<String>,
}

pub fn requires_confirm_token(kind: OrderIntentKind) -> bool {
    matches!(kind, OrderIntentKind::Flatten | OrderIntentKind::Reverse)
}

/// Prefix-only validity intentionally mirrors the source boundary; a token never authorizes
/// an order in PAPER, it only lets UI distinguish an explicitly confirmed dangerous intent.
pub fn request_confirm_token(intent: &OrderIntent) -> String {
    format!(
        "confirm-{}-{}",
        format_order_kind(intent.kind),
        intent.symbol
    )
}

pub fn is_confirm_token_valid(intent: &OrderIntent) -> bool {
    !requires_confirm_token(intent.kind)
        || intent
            .confirm_token
            .as_deref()
            .is_some_and(|token| token.starts_with("confirm-"))
}

fn format_order_kind(kind: OrderIntentKind) -> &'static str {
    match kind {
        OrderIntentKind::Market => "market",
        OrderIntentKind::Limit => "limit",
        OrderIntentKind::TakeProfit => "takeProfit",
        OrderIntentKind::StopLoss => "stopLoss",
        OrderIntentKind::Flatten => "flatten",
        OrderIntentKind::Reverse => "reverse",
        OrderIntentKind::CancelAll => "cancelAll",
        OrderIntentKind::CancelLimitOrders => "cancelLimitOrders",
        OrderIntentKind::CancelStopOrders => "cancelStopOrders",
    }
}

pub fn evaluate_intent(intent: &OrderIntent, lock: TradingLockState) -> RiskVerdict {
    let was_confirmed = is_confirm_token_valid(intent);
    let reason = if lock.locked {
        "交易已锁定：演示模式下单已被 RiskGate 拦截"
    } else {
        "RiskGate P0：全部真实下单路径关闭，仅 PAPER 结构演示"
    };
    RiskVerdict {
        decision: RiskDecision::Rejected,
        reason: reason.to_owned(),
        was_confirmed,
        side_effects: BTreeSet::new(),
    }
}

pub fn evaluate_intent_during_replay(
    intent: &OrderIntent,
    lock: TradingLockState,
    replay: bool,
) -> RiskVerdict {
    if replay {
        return RiskVerdict {
            decision: RiskDecision::Rejected,
            reason: "回放模式：交易快捷键已静默".to_owned(),
            was_confirmed: is_confirm_token_valid(intent),
            side_effects: BTreeSet::new(),
        };
    }
    evaluate_intent(intent, lock)
}

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum NonTradingIntent {
    OpenPanel,
    SwitchWorkspace,
    ChangeTheme,
    SelectSymbol,
    ReplayControl,
}

#[derive(Clone, Debug, Eq, PartialEq)]
pub enum RiskGateOutcome {
    Trading(RiskVerdict),
    NonTrading { intent: NonTradingIntent },
}

pub fn evaluate_domain_intent(
    intent: RiskGateOutcome,
    lock: TradingLockState,
    replay: bool,
) -> RiskGateOutcome {
    match intent {
        RiskGateOutcome::Trading(verdict) => RiskGateOutcome::Trading(if replay {
            RiskVerdict {
                decision: RiskDecision::Rejected,
                reason: "回放模式：交易快捷键已静默".to_owned(),
                was_confirmed: verdict.was_confirmed,
                side_effects: BTreeSet::new(),
            }
        } else {
            let _ = lock;
            verdict
        }),
        non_trading => non_trading,
    }
}

#[derive(Clone, Copy, Debug, Default)]
pub struct RiskGate;

impl RiskGate {
    pub fn initial_lock_state() -> TradingLockState {
        initial_lock_state()
    }
    pub fn evaluate(&self, intent: &OrderIntent, lock: TradingLockState) -> RiskVerdict {
        evaluate_intent(intent, lock)
    }
    pub fn evaluate_replay(&self, intent: &OrderIntent, lock: TradingLockState) -> RiskVerdict {
        evaluate_intent_during_replay(intent, lock, true)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn registry_preserves_panel_and_alias_cardinality() {
        assert_eq!(panel_specs().len(), 42);
        assert_eq!(panel_aliases().len(), 59);
        assert_eq!(
            panel_type_for_alias("ob"),
            Some(PanelType::from("orderbook"))
        );
    }

    #[test]
    fn singleton_and_multi_instance_transitions() {
        let workspace = Workspace::new("ws", "Test", "AAPL");
        let first = add_instance_as_new_container(&workspace, "watchlist", Some(LinkGroup::A));
        let second =
            add_instance_as_new_container(&first.workspace, "watchlist", Some(LinkGroup::A));
        assert!(first.created);
        assert!(!second.created);
        let multi = add_instance_as_new_container(&second.workspace, "chart", Some(LinkGroup::A));
        let multi_again =
            add_instance_as_new_container(&multi.workspace, "chart", Some(LinkGroup::A));
        assert_ne!(multi.instance_id, multi_again.instance_id);
    }

    #[test]
    fn group_routing_isolated_and_independent() {
        let quotes = default_group_quotes("AAPL");
        let quotes = route_global_entry_symbol(&quotes, "MSFT");
        assert_eq!(quotes[&LinkGroup::A], "MSFT");
        assert_eq!(quotes[&LinkGroup::B], "AAPL");
        let mut panel = PanelInstance {
            id: "p".into(),
            r#type: "chart".into(),
            container_id: "c".into(),
            group: None,
            config: BTreeMap::new(),
        };
        panel = pin_independent_symbol(&panel, "TSLA");
        assert_eq!(resolve_instance_symbol(&panel, &quotes, "AAPL"), "TSLA");
    }

    #[test]
    fn replay_hotkey_and_risk_boundaries() {
        let state = enter_replay(&ReplayState::default());
        assert!(state.replay && !state.playing);
        let mut registry = HotkeyRegistry::empty();
        registry = registry.register(HotkeyBinding {
            id: "buy".into(),
            label: "Buy".into(),
            category: HotkeyCategory::Trading,
            scope: HotkeyScope::Global,
            panel_type: None,
            key: Some("a".into()),
            allow_when_typing: false,
            hold: false,
        });
        assert!(matches!(
            resolve_dispatch(
                &registry,
                "A",
                None,
                DispatchContext {
                    trading_locked: true,
                    replay: true,
                    text_input_focused: false
                }
            ),
            DispatchDecision::Suppressed {
                reason: DispatchSuppression::ReplaySilent
            }
        ));
        let verdict = evaluate_intent(
            &OrderIntent::market("AAPL", OrderSide::Buy, 1.0),
            initial_lock_state(),
        );
        assert_eq!(verdict.decision, RiskDecision::Rejected);
    }

    #[test]
    fn migration_drops_unknown_and_repairs_group_data() {
        let input = json!([{ "id": "ws", "name": "Recoverable", "panels": [{ "id": "chart-1", "type": "chart", "containerId": "ct-chart-1", "group": "E" }, { "id": "future", "type": "future-panel" }], "containers": [{ "id": "ct-chart-1", "memberIds": ["chart-1", "missing"], "activeId": "missing" }], "layout": [{ "i": "ct-chart-1", "x": 0, "y": 0, "w": 8, "h": 20 }] }]);
        let result = migrate_persisted_workspaces(&input, "AAPL");
        assert_eq!(result.workspaces[0].panels.len(), 1);
        assert_eq!(result.workspaces[0].panels[0].group, None);
        assert_eq!(result.report.unknown_panel_types, vec!["future-panel"]);
        assert_eq!(result.workspaces[0].group_quotes.len(), 4);
    }

    #[test]
    fn theme_reference_serialization_and_cycle_are_stable() {
        assert_eq!(ThemeReference::default(), ThemeReference::Dark);
        assert_eq!(ThemeReference::Light.id(), "light");
        assert_eq!(ThemeReference::Light.cycle(), ThemeReference::Dark);
        assert_eq!(ThemeReference::Dark.cycle(), ThemeReference::Terminal);
        assert_eq!(ThemeReference::Terminal.cycle(), ThemeReference::Light);
        assert_eq!(
            serde_json::to_value(ThemeReference::Terminal).unwrap(),
            json!("terminal")
        );
        assert!(serde_json::from_value::<ThemeReference>(json!("sepia")).is_err());

        let workspace: Workspace =
            serde_json::from_value(json!({ "id": "ws", "name": "Legacy" })).unwrap();
        assert!(workspace.filters.is_empty());
        assert_eq!(workspace.theme, ThemeReference::Dark);
    }

    #[test]
    fn migration_supports_v0_through_v3_without_rebuilding_recoverable_state() {
        let v0: Value = serde_json::from_str(include_str!(
            "../../../migration/baseline/fixtures/workspace-v0.json"
        ))
        .unwrap();
        let v1: Value = serde_json::from_str(include_str!(
            "../../../migration/baseline/fixtures/workspace-v1.json"
        ))
        .unwrap();
        let v2: Value = serde_json::from_str(include_str!(
            "../../../migration/baseline/fixtures/workspace-v2.json"
        ))
        .unwrap();
        let v3: Value = serde_json::from_str(include_str!(
            "../../../migration/baseline/fixtures/workspace-v3.json"
        ))
        .unwrap();

        let migrated =
            [&v0, &v1, &v2, &v3].map(|value| migrate_persisted_workspaces(value, "AAPL"));
        for result in &migrated {
            let workspace = &result.workspaces[0];
            assert_eq!(workspace.name, "Live Market");
            assert_eq!(
                workspace
                    .panels
                    .iter()
                    .map(|panel| panel.r#type.as_str())
                    .collect::<Vec<_>>(),
                vec!["watchlist", "chart"]
            );
            assert_eq!(workspace.layout.len(), 2);
            assert_eq!(workspace.universe, MarketUniverse::All);
            if workspace.id == "ws-legacy" {
                assert_eq!(workspace.case_id, None);
            } else {
                assert_eq!(workspace.case_id.as_deref(), Some("live-market"));
            }
            assert_eq!(workspace.group_quotes[&LinkGroup::A], "AAPL");
        }
        for result in &migrated[..3] {
            assert!(result.workspaces[0].filters.is_empty());
            assert_eq!(result.workspaces[0].theme, ThemeReference::Dark);
            assert_eq!(
                result.report.defaulted_filter_workspace_ids,
                vec![result.workspaces[0].id.clone()]
            );
            assert_eq!(
                result.report.defaulted_theme_workspace_ids,
                result.report.defaulted_filter_workspace_ids
            );
        }
        assert_eq!(migrated[3].active_id.as_deref(), Some("ws-1"));
        assert_eq!(migrated[3].workspaces[0].theme, ThemeReference::Terminal);
        assert_eq!(
            migrated[3].workspaces[0].filters.get("market"),
            Some(&json!("all"))
        );
        assert!(migrated[3].report.defaulted_filter_workspace_ids.is_empty());
        assert!(migrated[3].report.defaulted_theme_workspace_ids.is_empty());
    }

    #[test]
    fn migration_reports_invalid_theme_and_retains_recoverable_workspace() {
        let input = json!({
            "schemaVersion": 3,
            "activeId": "ws",
            "workspaces": [{
                "id": "ws",
                "name": "User Workspace",
                "panels": [{
                    "id": "chart-1",
                    "type": "chart",
                    "containerId": "ct-chart-1",
                    "group": "A",
                    "config": {"timeframe": "5D"}
                }],
                "containers": [{
                    "id": "ct-chart-1",
                    "memberIds": ["chart-1"],
                    "activeId": "chart-1"
                }],
                "layout": [{"i": "ct-chart-1", "x": 0, "y": 0, "w": 12, "h": 10}],
                "filters": {"session": "regular"},
                "theme": "sepia",
                "groupQuotes": {"A": "MSFT", "B": "NVDA", "C": "TSLA", "D": "AMD"}
            }]
        });
        let result = migrate_persisted_workspaces(&input, "AAPL");
        let workspace = &result.workspaces[0];
        assert_eq!(workspace.id, "ws");
        assert_eq!(workspace.panels[0].config["timeframe"], json!("5D"));
        assert_eq!(workspace.filters["session"], json!("regular"));
        assert_eq!(workspace.theme, ThemeReference::Dark);
        assert_eq!(workspace.group_quotes[&LinkGroup::B], "NVDA");
        assert_eq!(result.active_id.as_deref(), Some("ws"));
        assert_eq!(result.report.invalid_theme_workspace_ids, vec!["ws"]);
        assert_eq!(result.report.defaulted_theme_workspace_ids, vec!["ws"]);
    }

    #[test]
    fn migration_restores_default_only_when_no_known_panel_survives() {
        let input = json!({
            "schemaVersion": 3,
            "activeId": "ws-user",
            "workspaces": [{
                "id": "ws-user",
                "name": "Future Archive",
                "panels": [{
                    "id": "future-1",
                    "type": "future-panel",
                    "containerId": "ct-future-1"
                }],
                "containers": [{
                    "id": "ct-future-1",
                    "memberIds": ["future-1"],
                    "activeId": "future-1"
                }],
                "layout": [{"i": "ct-future-1", "x": 0, "y": 0, "w": 12, "h": 10}]
            }]
        });
        let result = migrate_persisted_workspaces(&input, "MSFT");
        assert_eq!(result.report.unknown_panel_types, vec!["future-panel"]);
        assert_eq!(result.workspaces.len(), 1);
        assert_eq!(result.workspaces[0].id, "ws-1");
        assert_eq!(result.active_id.as_deref(), Some("ws-1"));
        assert_eq!(result.workspaces[0].theme, ThemeReference::Dark);
        assert!(result.workspaces[0].filters.is_empty());
        assert_eq!(result.workspaces[0].group_quotes[&LinkGroup::A], "MSFT");
        assert!(
            result
                .report
                .warnings
                .iter()
                .any(|warning| warning.contains("default workspace restored"))
        );
    }

    #[test]
    fn hold_hotkey_restores_exact_previous_value_on_keyup() {
        let flags = activate_temp_reduce_only(initial_trade_mode_flags());
        let flags = release_temp_reduce_only(flags);
        assert!(!flags.reduce_only);
        assert_eq!(flags.temp_reduce_only_prev_value, None);
        let already = activate_temp_reduce_only(toggle_reduce_only(initial_trade_mode_flags()));
        assert!(release_temp_reduce_only(already).reduce_only);
    }
}
