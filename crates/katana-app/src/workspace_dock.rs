//! Workspace graph to native DockArea adapter.
//!
//! Planning is deliberately independent of GPUI so persisted composition can be
//! diagnosed without opening a window. The GPUI half only materializes a valid
//! plan and never reinterprets workspace geometry.

use std::{
    collections::{BTreeMap, BTreeSet},
    sync::Arc,
};

use gpui::{App, Axis, Window, px};
use gpui_component::dock::{DockArea, DockItem, PanelView};
use katana_domain::{LayoutItem, Workspace};
use katana_panels::{PanelHost, PanelMountContext, PanelSurface, registered_specs};
use katana_theme::ThemeTokens;

/// A complete, immutable snapshot of the active Workspace's Dock composition.
#[derive(Clone, Debug)]
pub struct DockPlan {
    pub workspace_id: String,
    pub rows: Vec<DockRowPlan>,
}

#[derive(Clone, Debug)]
pub struct DockRowPlan {
    pub y: i32,
    pub height: u16,
    /// The row's share of all retained row heights.
    pub ratio: f32,
    pub containers: Vec<DockContainerPlan>,
}

#[derive(Clone, Debug)]
pub struct DockContainerPlan {
    pub container_id: String,
    pub x: i32,
    pub height: u16,
    pub width: u16,
    /// The persisted 12-column share (`width / 12`).
    pub ratio: f32,
    pub min_w: u16,
    pub min_h: u16,
    pub active_index: usize,
    pub tabs: Vec<DockTabPlan>,
}

#[derive(Clone, Debug)]
pub struct DockTabPlan {
    pub title: String,
    pub surface: PanelSurface,
    pub mount: PanelMountContext,
}

/// Located planning diagnostic. Invalid graphs are never partially mounted.
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct DockPlanIssue {
    pub location: String,
    pub message: String,
}

impl DockPlanIssue {
    fn new(location: impl Into<String>, message: impl Into<String>) -> Self {
        Self {
            location: location.into(),
            message: message.into(),
        }
    }
}

fn overlaps(left: &LayoutItem, right: &LayoutItem) -> bool {
    let left_right = left.x + i32::from(left.w);
    let right_right = right.x + i32::from(right.w);
    let left_bottom = left.y + i32::from(left.h);
    let right_bottom = right.y + i32::from(right.h);
    left.x < right_right && right.x < left_right && left.y < right_bottom && right.y < left_bottom
}

/// Build a Dock plan from the complete persisted Workspace graph.
///
/// This returns every detected issue in one pass. Callers must not mount a
/// partial plan when diagnostics are present.
pub fn build_dock_plan(
    workspace: &Workspace,
    theme: &ThemeTokens,
    fallback_symbol: &str,
) -> Result<DockPlan, Vec<DockPlanIssue>> {
    let mut issues = Vec::new();
    let specs = registered_specs()
        .iter()
        .map(|spec| (spec.r#type.as_str(), spec))
        .collect::<BTreeMap<_, _>>();
    let mut panels = BTreeMap::new();
    for panel in &workspace.panels {
        if panels.insert(panel.id.as_str(), panel).is_some() {
            issues.push(DockPlanIssue::new(
                format!("panel:{}", panel.id),
                "duplicate panel id",
            ));
        }
    }

    let mut containers = BTreeMap::new();
    for container in &workspace.containers {
        if containers
            .insert(container.id.as_str(), container)
            .is_some()
        {
            issues.push(DockPlanIssue::new(
                format!("container:{}", container.id),
                "duplicate container id",
            ));
        }
    }

    let mut layouts = BTreeMap::new();
    for item in &workspace.layout {
        if layouts.insert(item.i.as_str(), item).is_some() {
            issues.push(DockPlanIssue::new(
                format!("layout:{}", item.i),
                "duplicate layout id",
            ));
        }
        if item.x < 0 || item.y < 0 || item.w == 0 || item.h == 0 || item.x + i32::from(item.w) > 12
        {
            issues.push(DockPlanIssue::new(
                format!("layout:{}", item.i),
                "rectangle must be positive and inside the 12-column grid",
            ));
        }
    }
    for (index, left) in workspace.layout.iter().enumerate() {
        for right in workspace.layout.iter().skip(index + 1) {
            if overlaps(left, right) {
                issues.push(DockPlanIssue::new(
                    format!("layout:{}+{}", left.i, right.i),
                    "layout rectangles overlap",
                ));
            }
        }
    }

    let mut membership_count = BTreeMap::<&str, usize>::new();
    for container in &workspace.containers {
        let location = format!("container:{}", container.id);
        if container.member_ids.is_empty() {
            issues.push(DockPlanIssue::new(&location, "container has no tabs"));
        }
        let mut seen = BTreeSet::new();
        for member_id in &container.member_ids {
            if !seen.insert(member_id.as_str()) {
                issues.push(DockPlanIssue::new(
                    format!("{location}/member:{member_id}"),
                    "duplicate member id",
                ));
            }
            *membership_count.entry(member_id).or_default() += 1;
            match panels.get(member_id.as_str()) {
                Some(panel) if panel.container_id == container.id => {}
                Some(panel) => issues.push(DockPlanIssue::new(
                    format!("{location}/member:{member_id}"),
                    format!("panel belongs to container {}", panel.container_id),
                )),
                None => issues.push(DockPlanIssue::new(
                    format!("{location}/member:{member_id}"),
                    "member panel does not exist",
                )),
            }
        }
        if !container
            .member_ids
            .iter()
            .any(|member_id| member_id == &container.active_id)
        {
            issues.push(DockPlanIssue::new(
                format!("{location}/activeId"),
                "active tab is not a container member",
            ));
        }
        if !layouts.contains_key(container.id.as_str()) {
            issues.push(DockPlanIssue::new(
                &location,
                "container has no layout item",
            ));
        }
    }

    for panel in &workspace.panels {
        match membership_count
            .get(panel.id.as_str())
            .copied()
            .unwrap_or(0)
        {
            1 => {}
            0 => issues.push(DockPlanIssue::new(
                format!("panel:{}", panel.id),
                "panel is not retained by its container",
            )),
            _ => issues.push(DockPlanIssue::new(
                format!("panel:{}", panel.id),
                "panel appears in more than one container membership slot",
            )),
        }
        if !specs.contains_key(panel.r#type.as_str()) {
            issues.push(DockPlanIssue::new(
                format!("panel:{}", panel.id),
                format!("unknown panel type {}", panel.r#type.as_str()),
            ));
        }
    }
    for item in &workspace.layout {
        if !containers.contains_key(item.i.as_str()) {
            issues.push(DockPlanIssue::new(
                format!("layout:{}", item.i),
                "layout item does not reference a container",
            ));
        }
    }

    let mut row_heights = BTreeMap::<i32, u16>::new();
    for item in &workspace.layout {
        row_heights
            .entry(item.y)
            .and_modify(|height| *height = (*height).max(item.h))
            .or_insert(item.h);
    }
    if !issues.is_empty() {
        return Err(issues);
    }

    let total_height = row_heights
        .values()
        .copied()
        .map(u32::from)
        .sum::<u32>()
        .max(1) as f32;
    let host = PanelHost::new(workspace, theme);
    let mut rows = Vec::with_capacity(row_heights.len());
    for (y, height) in row_heights {
        let mut row_layout = workspace
            .layout
            .iter()
            .filter(|item| item.y == y)
            .collect::<Vec<_>>();
        row_layout.sort_by_key(|item| (item.x, item.i.as_str()));
        let mut row_containers = Vec::with_capacity(row_layout.len());
        for item in row_layout {
            let container = containers[item.i.as_str()];
            let mut tabs = Vec::with_capacity(container.member_ids.len());
            let mut min_w = item.min_w.unwrap_or(0);
            let mut min_h = item.min_h.unwrap_or(0);
            for member_id in &container.member_ids {
                let panel = panels[member_id.as_str()];
                let mounted = host
                    .mount(panel, fallback_symbol)
                    .expect("validated panel type");
                let spec = mounted.dispatch.spec;
                min_w = min_w.max(spec.meta.min_w);
                min_h = min_h.max(spec.meta.min_h);
                tabs.push(DockTabPlan {
                    title: spec.meta.label.clone(),
                    surface: mounted.dispatch.surface,
                    mount: mounted.context,
                });
            }
            let active_index = container
                .member_ids
                .iter()
                .position(|member_id| member_id == &container.active_id)
                .expect("validated active tab");
            row_containers.push(DockContainerPlan {
                container_id: container.id.clone(),
                x: item.x,
                width: item.w,
                height: item.h,
                ratio: f32::from(item.w) / 12.0,
                min_w,
                min_h,
                active_index,
                tabs,
            });
        }
        rows.push(DockRowPlan {
            y,
            height,
            ratio: f32::from(height) / total_height,
            containers: row_containers,
        });
    }

    Ok(DockPlan {
        workspace_id: workspace.id.clone(),
        rows,
    })
}
pub fn build_dock_item<F>(
    plan: &DockPlan,
    dock_area: &gpui::Entity<DockArea>,
    window: &mut Window,
    cx: &mut App,
    mut mount: F,
) -> Option<DockItem>
where
    F: FnMut(&DockTabPlan, &mut Window, &mut App) -> Arc<dyn PanelView>,
{
    // gpui-component accepts pixel-valued initial split weights. A common
    // normalized scale preserves ratios while avoiding source-product pixels.
    const SPLIT_WEIGHT: f32 = 1_000.0;

    let dock_weak = dock_area.downgrade();
    let mut row_items = Vec::with_capacity(plan.rows.len());
    let mut row_sizes = Vec::with_capacity(plan.rows.len());
    for row in &plan.rows {
        let mut container_items = Vec::with_capacity(row.containers.len());
        let mut container_sizes = Vec::with_capacity(row.containers.len());
        for container in &row.containers {
            let panels = container
                .tabs
                .iter()
                .map(|tab| mount(tab, window, cx))
                .collect::<Vec<_>>();
            let tabs =
                DockItem::tabs(panels, &dock_weak, window, cx).active_index(container.active_index);
            container_items.push(tabs);
            container_sizes.push(Some(px(container.ratio * SPLIT_WEIGHT)));
        }
        let row_item = if container_items.len() == 1 {
            container_items.pop().expect("one container")
        } else {
            DockItem::split_with_sizes(
                Axis::Horizontal,
                container_items,
                container_sizes,
                &dock_weak,
                window,
                cx,
            )
        };
        row_items.push(row_item);
        row_sizes.push(Some(px(row.ratio * SPLIT_WEIGHT)));
    }

    match row_items.len() {
        0 => None,
        1 => row_items.pop(),
        _ => Some(DockItem::split_with_sizes(
            Axis::Vertical,
            row_items,
            row_sizes,
            &dock_weak,
            window,
            cx,
        )),
    }
}

#[cfg(test)]
mod tests {
    use std::collections::BTreeMap;

    use katana_domain::{
        Container, LayoutItem, LinkGroup, PanelInstance, PanelType, Workspace, default_workspace,
    };
    use katana_theme::ThemeKind;

    use super::*;

    fn workspace_fixture() -> Workspace {
        let mut workspace = Workspace::new("ws-plan", "Plan", "AAPL");
        workspace.panels = vec![
            PanelInstance {
                id: "watch-a".into(),
                r#type: PanelType::from("watchlist"),
                container_id: "left".into(),
                group: Some(LinkGroup::A),
                config: BTreeMap::new(),
            },
            PanelInstance {
                id: "chart-a".into(),
                r#type: PanelType::from("chart"),
                container_id: "right".into(),
                group: Some(LinkGroup::A),
                config: BTreeMap::new(),
            },
            PanelInstance {
                id: "book-a".into(),
                r#type: PanelType::from("orderbook"),
                container_id: "right".into(),
                group: Some(LinkGroup::A),
                config: BTreeMap::new(),
            },
            PanelInstance {
                id: "tape-a".into(),
                r#type: PanelType::from("tape"),
                container_id: "bottom".into(),
                group: Some(LinkGroup::A),
                config: BTreeMap::new(),
            },
        ];
        workspace.containers = vec![
            Container {
                id: "left".into(),
                member_ids: vec!["watch-a".into()],
                active_id: "watch-a".into(),
            },
            Container {
                id: "right".into(),
                member_ids: vec!["chart-a".into(), "book-a".into()],
                active_id: "book-a".into(),
            },
            Container {
                id: "bottom".into(),
                member_ids: vec!["tape-a".into()],
                active_id: "tape-a".into(),
            },
        ];
        workspace.layout = vec![
            LayoutItem {
                i: "left".into(),
                x: 0,
                y: 0,
                w: 3,
                h: 8,
                min_w: None,
                min_h: None,
            },
            LayoutItem {
                i: "right".into(),
                x: 3,
                y: 0,
                w: 9,
                h: 8,
                min_w: None,
                min_h: None,
            },
            LayoutItem {
                i: "bottom".into(),
                x: 0,
                y: 8,
                w: 12,
                h: 4,
                min_w: None,
                min_h: None,
            },
        ];
        workspace
    }

    #[test]
    fn plans_unequal_columns_and_row_heights_from_persisted_grid() {
        let plan =
            build_dock_plan(&workspace_fixture(), &ThemeKind::Dark.tokens(), "MSFT").unwrap();
        assert_eq!(plan.rows.len(), 2);
        assert_eq!(plan.rows[0].containers.len(), 2);
        assert_eq!(plan.rows[0].containers[0].ratio, 0.25);
        assert_eq!(plan.rows[0].containers[1].ratio, 0.75);
        assert_eq!(plan.rows[0].ratio, 8.0 / 12.0);
        assert_eq!(plan.rows[1].ratio, 4.0 / 12.0);
    }

    #[test]
    fn preserves_tab_member_order_and_active_selection() {
        let plan =
            build_dock_plan(&workspace_fixture(), &ThemeKind::Terminal.tokens(), "MSFT").unwrap();
        let tabs = &plan.rows[0].containers[1];
        assert_eq!(
            tabs.tabs
                .iter()
                .map(|tab| tab.mount.panel.id.as_str())
                .collect::<Vec<_>>(),
            ["chart-a", "book-a"]
        );
        assert_eq!(tabs.active_index, 1);
        assert_eq!(tabs.tabs[0].mount.symbol, "AAPL");
        assert_eq!(tabs.tabs[0].mount.theme.kind, ThemeKind::Terminal);
    }

    #[test]
    fn mounts_every_registered_tab_on_a_concrete_surface() {
        let plan = build_dock_plan(
            &default_workspace("AAPL"),
            &ThemeKind::Dark.tokens(),
            "AAPL",
        )
        .unwrap();
        let alerts = plan
            .rows
            .iter()
            .flat_map(|row| &row.containers)
            .flat_map(|container| &container.tabs)
            .find(|tab| tab.mount.panel.r#type.as_str() == "alerts")
            .unwrap();
        assert_eq!(alerts.surface, PanelSurface::System);
        assert!(
            plan.rows
                .iter()
                .flat_map(|row| &row.containers)
                .flat_map(|container| &container.tabs)
                .all(|tab| tab.mount.panel.r#type.as_str() != "unknown")
        );
    }
    #[test]
    fn reports_the_complete_invalid_graph_without_gpui() {
        let mut workspace = workspace_fixture();
        workspace.containers[1].member_ids.push("missing".into());
        workspace.layout[2].y = 7;
        workspace.containers[1].active_id = "not-a-member".into();
        workspace.layout[2].x = 11;
        workspace.layout[2].w = 2;
        let issues = build_dock_plan(&workspace, &ThemeKind::Dark.tokens(), "AAPL").unwrap_err();
        assert!(
            issues
                .iter()
                .any(|issue| issue.message.contains("does not exist"))
        );
        assert!(
            issues
                .iter()
                .any(|issue| issue.message.contains("active tab"))
        );
        assert!(
            issues
                .iter()
                .any(|issue| issue.message.contains("12-column"))
        );
        assert!(issues.iter().any(|issue| issue.message.contains("overlap")));
    }
}
