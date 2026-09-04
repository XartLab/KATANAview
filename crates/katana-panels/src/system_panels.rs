//! Native system-panel components that are outside the table, market, orderflow and quant lanes.
//!
//! These panels are concrete views, not registry placeholders. They keep their display state
//! instance-local and expose fixture provenance until a real provider is wired.

use gpui::{Context, IntoElement, ParentElement, Render, Styled, Window, div, px};
use gpui_component::StyledExt as _;
use katana_theme::ThemeTokens;

use crate::PanelMountContext;

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum SystemPanelKind {
    Ai,
    Viz,
    TvTerminal,
    Alerts,
    Events,
    Rotation,
    OptionAnalytics,
    Correlation,
    Fx,
    Web,
    Hotkeys,
    OrderflowDebug,
}

impl SystemPanelKind {
    pub fn from_panel_type(kind: &str) -> Option<Self> {
        match kind {
            "ai" => Some(Self::Ai),
            "viz" => Some(Self::Viz),
            "tvterminal" => Some(Self::TvTerminal),
            "alerts" => Some(Self::Alerts),
            "events" => Some(Self::Events),
            "rotation" => Some(Self::Rotation),
            "optanalytics" => Some(Self::OptionAnalytics),
            "correlation" => Some(Self::Correlation),
            "fx" => Some(Self::Fx),
            "web" => Some(Self::Web),
            "hotkeys" => Some(Self::Hotkeys),
            "orderflowdebug" => Some(Self::OrderflowDebug),
            _ => None,
        }
    }

    pub const fn title(self) -> &'static str {
        match self {
            Self::Ai => "AI 分析",
            Self::Viz => "图表库",
            Self::TvTerminal => "TV 终端",
            Self::Alerts => "告警",
            Self::Events => "财经日历",
            Self::Rotation => "板块轮动",
            Self::OptionAnalytics => "期权分析",
            Self::Correlation => "相关性",
            Self::Fx => "外汇监控",
            Self::Web => "网页",
            Self::Hotkeys => "热键中心",
            Self::OrderflowDebug => "订单流调试",
        }
    }

    fn rows(self) -> Vec<(&'static str, &'static str)> {
        match self {
            Self::Ai => vec![
                ("模型", "Neuberg AI · fixture inference"),
                ("结论", "只读研究假设，不构成交易指令"),
                ("证据", "AAPL price / orderflow snapshot"),
                ("状态", "等待外部模型验证"),
            ],
            Self::Viz => vec![
                ("图表", "K线 · 成交量 · 基准线"),
                ("交互", "viewport / crosshair / theme"),
                ("数据", "固定 fixture，非实时行情"),
                ("状态", "可渲染基础图表配置"),
            ],
            Self::TvTerminal => vec![
                ("边界", "Browser Compat Lane"),
                ("权限", "只读；不得拥有 Shell 或交易状态"),
                ("资源", "allowlisted TradingView bundle"),
                ("状态", "隔离 WebView 挂载点已登记"),
            ],
            Self::Alerts => vec![
                ("告警", "4 条 fixture 规则"),
                ("触发", "AAPL RSI · NVDA price · TSLA volume"),
                ("投递", "应用内；外部通知未启用"),
                ("状态", "监控中 · 非交易动作"),
            ],
            Self::Events => vec![
                ("今天", "FOMC · CPI · earnings calendar"),
                ("AAPL", "财报 · 2025-02-06"),
                ("NVDA", "分红除息 · 2025-02-28"),
                ("状态", "fixture calendar · not live"),
            ],
            Self::Rotation => vec![
                ("领先", "科技 · 动量 82"),
                ("改善", "能源 · 动量 61"),
                ("走弱", "公用事业 · 动量 38"),
                ("窗口", "20D relative strength"),
            ],
            Self::OptionAnalytics => vec![
                ("IV Rank", "63.4"),
                ("偏斜", "+4.8 vol pts"),
                ("期限结构", "contango"),
                ("状态", "fixture chain · not live"),
            ],
            Self::Correlation => vec![
                ("窗口", "60 trading sessions"),
                ("AAPL / MSFT", "0.78"),
                ("AAPL / BTC", "0.31"),
                ("缺失值", "0 · pairwise complete"),
            ],
            Self::Fx => vec![
                ("EUR/USD", "1.0842 · +0.18%"),
                ("USD/JPY", "156.82 · -0.24%"),
                ("GBP/USD", "1.2711 · +0.07%"),
                ("状态", "fixture quote lane"),
            ],
            Self::Web => vec![
                ("模式", "Controlled browser-bound surface"),
                ("来源", "URL must be explicitly allowlisted"),
                ("权限", "no shell / workspace / trade access"),
                ("状态", "等待用户打开受控页面"),
            ],
            Self::Hotkeys => vec![
                ("工作区", "Ctrl+1…9"),
                ("回放", "Space · ← · →"),
                ("命令", ": / GO bar"),
                ("交易", "PAPER LOCKED · shortcuts reject"),
            ],
            Self::OrderflowDebug => vec![
                ("协议", "kd-protocol v0"),
                ("通道", "dom · tape · footprint · liquidity"),
                ("一致性", "single sequence / shared mid"),
                ("状态", "fixture diagnostics"),
            ],
        }
    }
}

pub struct SystemPanelView {
    kind: SystemPanelKind,
    context: PanelMountContext,
    theme: ThemeTokens,
}

impl SystemPanelView {
    pub fn fixture(kind: SystemPanelKind, context: PanelMountContext, theme: ThemeTokens) -> Self {
        Self { kind, context, theme }
    }

    pub fn kind(&self) -> SystemPanelKind {
        self.kind
    }

    pub fn panel_id(&self) -> &str {
        &self.context.panel.id
    }
}
fn color(value: &str) -> gpui::Rgba {
    gpui::Rgba::try_from(value).unwrap_or_else(|_| gpui::rgb(0x2a2116))
}

impl Render for SystemPanelView {
    fn render(&mut self, _window: &mut Window, _cx: &mut Context<Self>) -> impl IntoElement {
        let foreground = color(&self.theme.colors.foreground);
        let muted = color(&self.theme.colors.foreground_muted);
        let outline = color(&self.theme.colors.outline_variant);
        let surface = color(&self.theme.colors.surface);
        let accent = color(&self.theme.colors.primary);

        let mut rows = div().v_flex().flex_grow().gap(px(4.0));
        for (label, value) in self.kind.rows() {
            rows = rows.child(
                div()
                    .items_center()
                    .justify_between()
                    .px(px(8.0))
                    .py(px(5.0))
                    .border_b_1()
                    .border_color(outline)
                    .child(div().text_xs().text_color(muted).child(label))
                    .child(div().text_xs().text_color(foreground).child(value)),
            );
        }

        div()
            .size_full()
            .v_flex()
            .px(px(10.0))
            .py(px(8.0))
            .gap(px(6.0))
            .bg(surface)
            .text_color(foreground)
            .child(
                div()
                    .items_center()
                    .justify_between()
                    .border_b_1()
                    .border_color(outline)
                    .pb(px(6.0))
                    .child(div().text_sm().text_color(accent).child(self.kind.title()))
                    .child(div().text_xs().text_color(muted).child(self.context.symbol.clone())),
            )
            .child(
                div()
                    .text_xs()
                    .text_color(muted)
                    .child(format!("FIXTURE · instance {} · not LIVE", self.context.panel.id)),
            )
            .child(rows)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use katana_domain::{LinkGroup, MarketUniverse, PanelInstance};
    use std::collections::BTreeMap;

    fn context(kind: &str) -> PanelMountContext {
        PanelMountContext {
            panel: PanelInstance {
                id: format!("{kind}-1"),
                r#type: kind.into(),
                container_id: "container-1".into(),
                group: Some(LinkGroup::A),
                config: BTreeMap::new(),
            },
            symbol: "AAPL".into(),
            universe: MarketUniverse::Global,
            case_id: Some("fixture".into()),
            filters: BTreeMap::new(),
            theme: ThemeTokens::dark(),
        }
    }

    #[test]
    fn every_system_type_has_a_concrete_view() {
        for kind in [
            "ai", "viz", "tvterminal", "alerts", "events", "rotation", "optanalytics",
            "correlation", "fx", "web", "hotkeys", "orderflowdebug",
        ] {
            let resolved = SystemPanelKind::from_panel_type(kind).unwrap();
            let view = SystemPanelView::fixture(resolved, context(kind), ThemeTokens::dark());
            assert_eq!(view.panel_id(), format!("{kind}-1"));
            assert!(!resolved.rows().is_empty());
        }
    }
}
