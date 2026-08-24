//! GPUI panel composition boundary.
//!
//! Panels consume domain/data/render contracts and theme tokens. They must not own workspace,
//! link-group, or RiskGate state; those transitions remain in `katana-domain`.

pub mod market_panels;
pub mod orderflow_panels;
pub mod quant_panels;
pub mod table_panels;

use katana_domain::{
    MarketUniverse, PanelConfig, PanelInstance, PanelSpec, Workspace, panel_spec, panel_specs,
    resolve_instance_symbol,
};
use katana_theme::ThemeTokens;

/// The integration surface exposed to the native shell.
///
/// The domain crate remains the only source of panel metadata.  This enum only
/// selects the lane that owns the rendering behavior; it does not duplicate
/// panel specifications or keep panel state.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum PanelSurface {
    Table,
    Market,
    Orderflow,
    Quant,
    Pending,
}

pub const PENDING_PANEL_REASON: &str = "UNAVAILABLE: native panel renderer is not implemented";

#[derive(Clone, Copy, Debug)]
pub struct PanelDispatch {
    pub spec: &'static PanelSpec,
    pub surface: PanelSurface,
    /// Present only for a registered type whose native surface is not implemented.
    pub unavailable_reason: Option<&'static str>,
}

impl PanelDispatch {
    pub const fn is_available(self) -> bool {
        self.unavailable_reason.is_none()
    }
}

/// Owned one-time mount snapshot. Views retain this state per instance; render callbacks do not
/// re-read or clone the Workspace on every frame.
#[derive(Clone, Debug, PartialEq)]
pub struct PanelMountContext {
    pub panel: PanelInstance,
    pub symbol: String,
    pub universe: MarketUniverse,
    pub case_id: Option<String>,
    pub filters: PanelConfig,
    pub theme: ThemeTokens,
}

#[derive(Clone, Debug)]
pub struct PanelMount {
    pub dispatch: PanelDispatch,
    pub context: PanelMountContext,
}

pub fn build_mount_context(
    workspace: &Workspace,
    panel: &PanelInstance,
    theme: &ThemeTokens,
    fallback: &str,
) -> PanelMountContext {
    PanelMountContext {
        panel: panel.clone(),
        symbol: resolve_instance_symbol(panel, &workspace.group_quotes, fallback),
        universe: workspace.universe,
        case_id: workspace.case_id.clone(),
        filters: workspace.filters.clone(),
        theme: theme.clone(),
    }
}

#[derive(Clone, Debug)]
pub struct PanelHost<'a> {
    pub workspace: &'a Workspace,
    pub theme: &'a ThemeTokens,
}

impl<'a> PanelHost<'a> {
    pub fn new(workspace: &'a Workspace, theme: &'a ThemeTokens) -> Self {
        Self { workspace, theme }
    }

    /// Resolve a domain panel type at the single shell integration boundary.
    pub fn dispatch(&self, kind: &str) -> Option<PanelDispatch> {
        dispatch_panel(kind)
    }

    /// Resolve registry metadata and snapshot instance-local state with one canonical lookup.
    /// Unknown types return `None`; known Pending types return a mount carrying an UNAVAILABLE
    /// reason so the shell cannot silently drop their container.
    pub fn mount(&self, panel: &PanelInstance, fallback: &str) -> Option<PanelMount> {
        let dispatch = dispatch_panel(panel.r#type.as_str())?;
        Some(PanelMount {
            dispatch,
            context: build_mount_context(self.workspace, panel, self.theme, fallback),
        })
    }

    pub fn registered_specs(&self) -> &'static [PanelSpec] {
        registered_specs()
    }
}

/// The only registry exposed to the shell.  `katana-domain` owns and builds the
/// 42 canonical specs and their 59 aliases.
pub fn registered_specs() -> &'static [PanelSpec] {
    panel_specs()
}

/// Route a registered panel type to exactly one implementation lane.
///
/// Unknown types return `None`. A known but not-yet-rendered type resolves to `Pending` with an
/// explicit UNAVAILABLE reason; callers must mount that diagnostic instead of dropping it.
pub fn dispatch_panel(kind: &str) -> Option<PanelDispatch> {
    let spec = panel_spec(kind)?;
    let surface = match spec.r#type.as_str() {
        "watchlist" | "screener" | "news" | "financials" | "fundmetrics" | "shareholding"
        | "dividends" | "options" | "positions" => PanelSurface::Table,
        "chart" | "orderbook" | "tape" => PanelSurface::Market,
        "footprint" | "liquidity" | "heatmap" | "orderflowchart" | "flowsummary" => {
            PanelSurface::Orderflow
        }
        "backtest" | "vbtstats" | "vbtsweep" | "vbtmonthly" | "vbtmaemfe" | "evidence"
        | "portanalytics" | "ticket" | "order" | "stresstest" | "journal" | "intel"
        | "sentiment" | "prediction" => PanelSurface::Quant,
        _ => PanelSurface::Pending,
    };
    Some(PanelDispatch {
        spec,
        surface,
        unavailable_reason: (surface == PanelSurface::Pending).then_some(PENDING_PANEL_REASON),
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::BTreeMap;

    #[test]
    fn exposes_domain_registry_without_copying_specs() {
        assert_eq!(registered_specs().len(), 42);
        assert_eq!(katana_domain::panel_aliases().len(), 59);
        assert!(std::ptr::eq(
            registered_specs().as_ptr(),
            panel_specs().as_ptr()
        ));
    }

    #[test]
    fn dispatches_each_rendered_lane_and_truthful_pending() {
        assert_eq!(
            dispatch_panel("watchlist").unwrap().surface,
            PanelSurface::Table
        );
        assert_eq!(
            dispatch_panel("chart").unwrap().surface,
            PanelSurface::Market
        );
        assert_eq!(
            dispatch_panel("footprint").unwrap().surface,
            PanelSurface::Orderflow
        );
        assert_eq!(
            dispatch_panel("backtest").unwrap().surface,
            PanelSurface::Quant
        );
        let pending = dispatch_panel("correlation").unwrap();
        assert_eq!(pending.surface, PanelSurface::Pending);
        assert_eq!(pending.unavailable_reason, Some(PENDING_PANEL_REASON));
        assert!(
            pending
                .unavailable_reason
                .unwrap()
                .starts_with("UNAVAILABLE")
        );
        assert!(dispatch_panel("not-a-panel").is_none());
    }

    #[test]
    fn mount_context_keeps_same_kind_instances_independent() {
        let mut workspace = Workspace::new("workspace", "Workspace", "FALLBACK");
        workspace
            .group_quotes
            .insert(katana_domain::LinkGroup::A, "AAPL".to_owned());
        workspace
            .group_quotes
            .insert(katana_domain::LinkGroup::B, "MSFT".to_owned());
        workspace.filters.insert("market".to_owned(), "cn".into());
        let panel = |id: &str, group, timeframe: &str| PanelInstance {
            id: id.to_owned(),
            r#type: "chart".into(),
            container_id: format!("container-{id}"),
            group: Some(group),
            config: BTreeMap::from([("timeframe".to_owned(), timeframe.to_owned().into())]),
        };
        let first = panel("chart-a", katana_domain::LinkGroup::A, "1m");
        let second = panel("chart-b", katana_domain::LinkGroup::B, "1D");
        let theme = ThemeTokens::dark();
        let host = PanelHost::new(&workspace, &theme);
        let first = host.mount(&first, "FALLBACK").unwrap();
        let second = host.mount(&second, "FALLBACK").unwrap();

        assert_eq!(first.context.panel.id, "chart-a");
        assert_eq!(first.context.symbol, "AAPL");
        assert_eq!(first.context.panel.config["timeframe"].as_str(), Some("1m"));
        assert_eq!(second.context.panel.id, "chart-b");
        assert_eq!(second.context.symbol, "MSFT");
        assert_eq!(
            second.context.panel.config["timeframe"].as_str(),
            Some("1D")
        );
        assert_ne!(first.context.panel.config, second.context.panel.config);
        assert_eq!(first.context.filters, workspace.filters);
    }
}
