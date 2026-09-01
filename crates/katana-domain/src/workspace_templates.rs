use crate::{
    Container, FieldKind, LayoutItem, LinkGroup, MarketUniverse, PanelInstance, PanelType,
    ThemeReference, Workspace, default_group_quotes, panel_spec,
};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::collections::{BTreeMap, BTreeSet};
use std::fmt;
use std::sync::LazyLock;

#[derive(Clone, Copy, Debug, Eq, Hash, Ord, PartialEq, PartialOrd, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum WorkspaceTemplateFamily {
    LiveMarketMonitor,
    CapitalFlowMap,
    LimitUpMomentum,
    ReviewAuction,
    SentimentRisk,
    MultiAssetCompare,
    ThemeResearch,
    EventIntelligence,
}

impl WorkspaceTemplateFamily {
    pub const ALL: [Self; 8] = [
        Self::LiveMarketMonitor,
        Self::CapitalFlowMap,
        Self::LimitUpMomentum,
        Self::ReviewAuction,
        Self::SentimentRisk,
        Self::MultiAssetCompare,
        Self::ThemeResearch,
        Self::EventIntelligence,
    ];

    pub const fn id(self) -> &'static str {
        match self {
            Self::LiveMarketMonitor => "live-market-monitor",
            Self::CapitalFlowMap => "capital-flow-map",
            Self::LimitUpMomentum => "limit-up-momentum",
            Self::ReviewAuction => "review-auction",
            Self::SentimentRisk => "sentiment-risk",
            Self::MultiAssetCompare => "multi-asset-compare",
            Self::ThemeResearch => "theme-research",
            Self::EventIntelligence => "event-intelligence",
        }
    }
}

impl fmt::Display for WorkspaceTemplateFamily {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        formatter.write_str(self.id())
    }
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkspaceTemplate {
    pub panels: Vec<PanelInstance>,
    pub containers: Vec<Container>,
    pub layout: Vec<LayoutItem>,
    pub universe: MarketUniverse,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub case_id: Option<String>,
    #[serde(default)]
    pub default_filters: BTreeMap<String, Value>,
    pub theme: ThemeReference,
}

#[derive(Clone, Debug, Eq, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TemplateProvenance {
    pub source_label: String,
    pub source_route: String,
    pub observed_title: String,
    pub adopted_structure: Vec<String>,
    pub rejected_properties: Vec<String>,
    pub code_copied: bool,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkspacePreset {
    pub id: String,
    pub title: String,
    pub family: WorkspaceTemplateFamily,
    pub template: WorkspaceTemplate,
    pub provenance: TemplateProvenance,
}

#[derive(Clone, Debug, Eq, PartialEq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum TemplateIssue {
    EmptyPresetId {
        preset_id: String,
    },
    EmptyIdentifier {
        preset_id: String,
        entity: String,
    },
    DuplicatePanelId {
        preset_id: String,
        panel_id: String,
    },
    DuplicateContainerId {
        preset_id: String,
        container_id: String,
    },
    DuplicateLayoutId {
        preset_id: String,
        container_id: String,
    },
    UnknownPanelType {
        preset_id: String,
        panel_id: String,
        panel_type: String,
    },
    SingletonMultiplicity {
        preset_id: String,
        panel_type: String,
        panel_ids: Vec<String>,
    },
    UnknownConfigKey {
        preset_id: String,
        panel_id: String,
        key: String,
    },
    InvalidConfigValue {
        preset_id: String,
        panel_id: String,
        key: String,
    },
    MissingIndependentSymbol {
        preset_id: String,
        panel_id: String,
    },
    PanelContainerMissing {
        preset_id: String,
        panel_id: String,
        container_id: String,
    },
    PanelMembershipCount {
        preset_id: String,
        panel_id: String,
        count: usize,
    },
    EmptyContainer {
        preset_id: String,
        container_id: String,
    },
    DuplicateContainerMember {
        preset_id: String,
        container_id: String,
        panel_id: String,
    },
    UnknownContainerMember {
        preset_id: String,
        container_id: String,
        panel_id: String,
    },
    MismatchedPanelContainer {
        preset_id: String,
        container_id: String,
        panel_id: String,
        declared_container_id: String,
    },
    InvalidActivePanel {
        preset_id: String,
        container_id: String,
        active_id: String,
    },
    MissingLayout {
        preset_id: String,
        container_id: String,
    },
    OrphanLayout {
        preset_id: String,
        container_id: String,
    },
    InvalidLayoutGeometry {
        preset_id: String,
        container_id: String,
        x: i32,
        y: i32,
        w: u16,
        h: u16,
    },
    OverlappingLayout {
        preset_id: String,
        first_container_id: String,
        second_container_id: String,
    },
    MinimumWidth {
        preset_id: String,
        container_id: String,
        panel_type: String,
        required: u16,
        declared: Option<u16>,
        actual: u16,
    },
    MinimumHeight {
        preset_id: String,
        container_id: String,
        panel_type: String,
        required: u16,
        declared: Option<u16>,
        actual: u16,
    },
    EmptyFilterKey {
        preset_id: String,
    },
}

#[derive(Debug)]
pub struct TemplateCatalog {
    presets: Vec<WorkspacePreset>,
    families: Vec<WorkspaceTemplateFamily>,
    preset_index: BTreeMap<String, usize>,
}

impl TemplateCatalog {
    pub fn presets(&self) -> &[WorkspacePreset] {
        &self.presets
    }

    pub fn families(&self) -> &[WorkspaceTemplateFamily] {
        &self.families
    }

    pub fn get(&self, id: &str) -> Option<&WorkspacePreset> {
        self.preset_index
            .get(id)
            .and_then(|index| self.presets.get(*index))
    }
}

pub fn template_catalog() -> &'static TemplateCatalog {
    static CATALOG: LazyLock<TemplateCatalog> = LazyLock::new(build_catalog);
    &CATALOG
}

pub fn validate_template(preset: &WorkspacePreset) -> Vec<TemplateIssue> {
    let preset_id = preset.id.clone();
    let template = &preset.template;
    let mut issues = Vec::new();

    if preset.id.trim().is_empty() {
        issues.push(TemplateIssue::EmptyPresetId {
            preset_id: preset_id.clone(),
        });
    }

    let mut panel_ids = BTreeSet::new();
    let mut panels_by_id = BTreeMap::new();
    let mut instances_by_type: BTreeMap<String, Vec<String>> = BTreeMap::new();
    for panel in &template.panels {
        if panel.id.trim().is_empty() {
            issues.push(TemplateIssue::EmptyIdentifier {
                preset_id: preset_id.clone(),
                entity: "panel".to_owned(),
            });
        }
        if !panel_ids.insert(panel.id.clone()) {
            issues.push(TemplateIssue::DuplicatePanelId {
                preset_id: preset_id.clone(),
                panel_id: panel.id.clone(),
            });
        }
        panels_by_id.entry(panel.id.clone()).or_insert(panel);
        let Some(spec) = panel_spec(panel.r#type.as_str()) else {
            issues.push(TemplateIssue::UnknownPanelType {
                preset_id: preset_id.clone(),
                panel_id: panel.id.clone(),
                panel_type: panel.r#type.to_string(),
            });
            continue;
        };
        instances_by_type
            .entry(panel.r#type.to_string())
            .or_default()
            .push(panel.id.clone());

        for (key, value) in &panel.config {
            if key == "symbol" && panel.group.is_none() {
                if !value
                    .as_str()
                    .is_some_and(|symbol| !symbol.trim().is_empty())
                {
                    issues.push(TemplateIssue::InvalidConfigValue {
                        preset_id: preset_id.clone(),
                        panel_id: panel.id.clone(),
                        key: key.clone(),
                    });
                }
                continue;
            }
            let Some(field) = spec
                .settings
                .iter()
                .find(|field| field.key.as_str() == key.as_str())
            else {
                issues.push(TemplateIssue::UnknownConfigKey {
                    preset_id: preset_id.clone(),
                    panel_id: panel.id.clone(),
                    key: key.clone(),
                });
                continue;
            };
            let valid = match field.kind {
                FieldKind::Boolean => value.is_boolean(),
                FieldKind::Number => value.is_number(),
                FieldKind::Select => value.as_str().is_some_and(|selected| {
                    field.options.as_ref().is_some_and(|options| {
                        options.iter().any(|option| option.value == selected)
                    })
                }),
            };
            if !valid {
                issues.push(TemplateIssue::InvalidConfigValue {
                    preset_id: preset_id.clone(),
                    panel_id: panel.id.clone(),
                    key: key.clone(),
                });
            }
        }
        if spec.quote_bound
            && panel.group.is_none()
            && !panel
                .config
                .get("symbol")
                .and_then(Value::as_str)
                .is_some_and(|symbol| !symbol.trim().is_empty())
        {
            issues.push(TemplateIssue::MissingIndependentSymbol {
                preset_id: preset_id.clone(),
                panel_id: panel.id.clone(),
            });
        }
    }

    for (panel_type, panel_ids) in instances_by_type {
        if panel_ids.len() > 1 && panel_spec(&panel_type).is_some_and(|spec| spec.singleton()) {
            issues.push(TemplateIssue::SingletonMultiplicity {
                preset_id: preset_id.clone(),
                panel_type,
                panel_ids,
            });
        }
    }

    let mut container_ids = BTreeSet::new();
    let mut containers_by_id = BTreeMap::new();
    for container in &template.containers {
        if container.id.trim().is_empty() {
            issues.push(TemplateIssue::EmptyIdentifier {
                preset_id: preset_id.clone(),
                entity: "container".to_owned(),
            });
        }
        if !container_ids.insert(container.id.clone()) {
            issues.push(TemplateIssue::DuplicateContainerId {
                preset_id: preset_id.clone(),
                container_id: container.id.clone(),
            });
        }
        containers_by_id
            .entry(container.id.clone())
            .or_insert(container);
    }

    let mut membership_count: BTreeMap<String, usize> = BTreeMap::new();
    for container in &template.containers {
        if container.member_ids.is_empty() {
            issues.push(TemplateIssue::EmptyContainer {
                preset_id: preset_id.clone(),
                container_id: container.id.clone(),
            });
        }
        let mut members = BTreeSet::new();
        for member_id in &container.member_ids {
            if !members.insert(member_id.clone()) {
                issues.push(TemplateIssue::DuplicateContainerMember {
                    preset_id: preset_id.clone(),
                    container_id: container.id.clone(),
                    panel_id: member_id.clone(),
                });
            }
            *membership_count.entry(member_id.clone()).or_default() += 1;
            match panels_by_id.get(member_id) {
                None => issues.push(TemplateIssue::UnknownContainerMember {
                    preset_id: preset_id.clone(),
                    container_id: container.id.clone(),
                    panel_id: member_id.clone(),
                }),
                Some(panel) if panel.container_id.as_str() != container.id.as_str() => {
                    issues.push(TemplateIssue::MismatchedPanelContainer {
                        preset_id: preset_id.clone(),
                        container_id: container.id.clone(),
                        panel_id: member_id.clone(),
                        declared_container_id: panel.container_id.clone(),
                    });
                }
                Some(_) => {}
            }
        }
        if !container
            .member_ids
            .iter()
            .any(|member| member == &container.active_id)
            || !panels_by_id.contains_key(&container.active_id)
        {
            issues.push(TemplateIssue::InvalidActivePanel {
                preset_id: preset_id.clone(),
                container_id: container.id.clone(),
                active_id: container.active_id.clone(),
            });
        }
    }

    for panel in &template.panels {
        if !containers_by_id.contains_key(&panel.container_id) {
            issues.push(TemplateIssue::PanelContainerMissing {
                preset_id: preset_id.clone(),
                panel_id: panel.id.clone(),
                container_id: panel.container_id.clone(),
            });
        }
        let count = membership_count.get(&panel.id).copied().unwrap_or_default();
        if count != 1 {
            issues.push(TemplateIssue::PanelMembershipCount {
                preset_id: preset_id.clone(),
                panel_id: panel.id.clone(),
                count,
            });
        }
    }

    let mut layout_ids = BTreeSet::new();
    let mut layouts_by_id = BTreeMap::new();
    for item in &template.layout {
        if item.i.trim().is_empty() {
            issues.push(TemplateIssue::EmptyIdentifier {
                preset_id: preset_id.clone(),
                entity: "layout".to_owned(),
            });
        }
        if !layout_ids.insert(item.i.clone()) {
            issues.push(TemplateIssue::DuplicateLayoutId {
                preset_id: preset_id.clone(),
                container_id: item.i.clone(),
            });
        }
        layouts_by_id.entry(item.i.clone()).or_insert(item);
        if !containers_by_id.contains_key(&item.i) {
            issues.push(TemplateIssue::OrphanLayout {
                preset_id: preset_id.clone(),
                container_id: item.i.clone(),
            });
        }
        let right = i64::from(item.x) + i64::from(item.w);
        if item.x < 0 || item.y < 0 || item.w == 0 || item.h == 0 || right > 12 {
            issues.push(TemplateIssue::InvalidLayoutGeometry {
                preset_id: preset_id.clone(),
                container_id: item.i.clone(),
                x: item.x,
                y: item.y,
                w: item.w,
                h: item.h,
            });
        }
    }
    for container in &template.containers {
        if !layouts_by_id.contains_key(&container.id) {
            issues.push(TemplateIssue::MissingLayout {
                preset_id: preset_id.clone(),
                container_id: container.id.clone(),
            });
        }
    }

    for (index, first) in template.layout.iter().enumerate() {
        for second in template.layout.iter().skip(index + 1) {
            if rectangles_overlap(first, second) {
                issues.push(TemplateIssue::OverlappingLayout {
                    preset_id: preset_id.clone(),
                    first_container_id: first.i.clone(),
                    second_container_id: second.i.clone(),
                });
            }
        }
    }

    for container in &template.containers {
        let Some(item) = layouts_by_id.get(&container.id) else {
            continue;
        };
        let ((required_w, width_type), (required_h, height_type)) =
            container_minimums(container, &panels_by_id);
        let effective_w = item.min_w.unwrap_or(required_w).max(required_w);
        if item.min_w.is_some_and(|declared| declared < required_w) || item.w < effective_w {
            issues.push(TemplateIssue::MinimumWidth {
                preset_id: preset_id.clone(),
                container_id: container.id.clone(),
                panel_type: width_type,
                required: effective_w,
                declared: item.min_w,
                actual: item.w,
            });
        }
        let effective_h = item.min_h.unwrap_or(required_h).max(required_h);
        if item.min_h.is_some_and(|declared| declared < required_h) || item.h < effective_h {
            issues.push(TemplateIssue::MinimumHeight {
                preset_id: preset_id.clone(),
                container_id: container.id.clone(),
                panel_type: height_type,
                required: effective_h,
                declared: item.min_h,
                actual: item.h,
            });
        }
    }

    if template
        .default_filters
        .keys()
        .any(|key| key.trim().is_empty())
    {
        issues.push(TemplateIssue::EmptyFilterKey { preset_id });
    }

    issues
}

pub fn instantiate_template(
    preset: &WorkspacePreset,
    workspace_id: &str,
    name: &str,
    symbol: &str,
) -> Result<Workspace, Vec<TemplateIssue>> {
    let issues = validate_template(preset);
    if !issues.is_empty() {
        return Err(issues);
    }

    let template = &preset.template;
    let container_ids: BTreeMap<String, String> = template
        .containers
        .iter()
        .enumerate()
        .map(|(index, container)| {
            (
                container.id.clone(),
                format!("{workspace_id}-ct-{:02}", index + 1),
            )
        })
        .collect();
    let panel_ids: BTreeMap<String, String> = template
        .panels
        .iter()
        .enumerate()
        .map(|(index, panel)| {
            (
                panel.id.clone(),
                format!("{workspace_id}-panel-{:02}", index + 1),
            )
        })
        .collect();

    let panels = template
        .panels
        .iter()
        .map(|panel| PanelInstance {
            id: panel_ids[&panel.id].clone(),
            r#type: panel.r#type.clone(),
            container_id: container_ids[&panel.container_id].clone(),
            group: panel.group,
            config: panel.config.clone(),
        })
        .collect();
    let containers = template
        .containers
        .iter()
        .map(|container| Container {
            id: container_ids[&container.id].clone(),
            member_ids: container
                .member_ids
                .iter()
                .map(|panel_id| panel_ids[panel_id].clone())
                .collect(),
            active_id: panel_ids[&container.active_id].clone(),
        })
        .collect();
    let source_panels: BTreeMap<String, &PanelInstance> = template
        .panels
        .iter()
        .map(|panel| (panel.id.clone(), panel))
        .collect();
    let source_containers: BTreeMap<String, &Container> = template
        .containers
        .iter()
        .map(|container| (container.id.clone(), container))
        .collect();
    let layout = template
        .layout
        .iter()
        .map(|item| {
            let container = source_containers[&item.i];
            let ((min_w, _), (min_h, _)) = container_minimums(container, &source_panels);
            LayoutItem {
                i: container_ids[&item.i].clone(),
                x: item.x,
                y: item.y,
                w: item.w,
                h: item.h,
                min_w: Some(item.min_w.unwrap_or(min_w).max(min_w)),
                min_h: Some(item.min_h.unwrap_or(min_h).max(min_h)),
            }
        })
        .collect();

    Ok(Workspace {
        id: workspace_id.to_owned(),
        name: name.to_owned(),
        panels,
        containers,
        layout,
        universe: template.universe,
        case_id: template.case_id.clone(),
        group_quotes: default_group_quotes(symbol),
        filters: template.default_filters.clone(),
        theme: template.theme,
    })
}

fn rectangles_overlap(first: &LayoutItem, second: &LayoutItem) -> bool {
    let first_right = i64::from(first.x) + i64::from(first.w);
    let first_bottom = i64::from(first.y) + i64::from(first.h);
    let second_right = i64::from(second.x) + i64::from(second.w);
    let second_bottom = i64::from(second.y) + i64::from(second.h);
    i64::from(first.x) < second_right
        && i64::from(second.x) < first_right
        && i64::from(first.y) < second_bottom
        && i64::from(second.y) < first_bottom
}

fn container_minimums(
    container: &Container,
    panels_by_id: &BTreeMap<String, &PanelInstance>,
) -> ((u16, String), (u16, String)) {
    let mut width = (0, String::new());
    let mut height = (0, String::new());
    for member_id in &container.member_ids {
        let Some(panel) = panels_by_id.get(member_id) else {
            continue;
        };
        let Some(spec) = panel_spec(panel.r#type.as_str()) else {
            continue;
        };
        if spec.meta.min_w > width.0 {
            width = (spec.meta.min_w, spec.r#type.to_string());
        }
        if spec.meta.min_h > height.0 {
            height = (spec.meta.min_h, spec.r#type.to_string());
        }
    }
    (width, height)
}

#[derive(Clone)]
struct PanelSeed {
    kind: &'static str,
    group: Option<LinkGroup>,
    config: BTreeMap<String, Value>,
}

impl PanelSeed {
    fn linked(kind: &'static str, group: LinkGroup) -> Self {
        Self {
            kind,
            group: Some(group),
            config: BTreeMap::new(),
        }
    }

    fn independent(kind: &'static str, symbol: &'static str) -> Self {
        Self {
            kind,
            group: None,
            config: BTreeMap::from([("symbol".to_owned(), json!(symbol))]),
        }
    }

    fn with_config(mut self, key: &'static str, value: Value) -> Self {
        self.config.insert(key.to_owned(), value);
        self
    }
}

fn linked(kind: &'static str) -> PanelSeed {
    PanelSeed::linked(kind, LinkGroup::A)
}

fn build_archetype(family: WorkspaceTemplateFamily) -> WorkspaceTemplate {
    let seeds = match family {
        WorkspaceTemplateFamily::LiveMarketMonitor => vec![
            linked("watchlist"),
            linked("chart"),
            linked("orderbook"),
            linked("tape"),
            linked("footprint"),
            linked("liquidity"),
            linked("heatmap"),
            linked("screener"),
            linked("sentiment"),
            linked("news"),
            linked("alerts"),
        ],
        WorkspaceTemplateFamily::CapitalFlowMap => vec![
            linked("flowsummary"),
            linked("orderflowchart"),
            linked("heatmap"),
            linked("rotation"),
            linked("screener"),
            linked("chart"),
            linked("fundmetrics"),
        ],
        WorkspaceTemplateFamily::LimitUpMomentum => vec![
            linked("screener"),
            linked("sentiment"),
            linked("events"),
            linked("chart"),
            linked("watchlist"),
            linked("news"),
        ],
        WorkspaceTemplateFamily::ReviewAuction => vec![
            linked("sentiment"),
            linked("events"),
            linked("screener"),
            linked("chart"),
            linked("news"),
            linked("journal"),
            linked("evidence"),
        ],
        WorkspaceTemplateFamily::SentimentRisk => vec![
            linked("sentiment"),
            linked("stresstest"),
            linked("prediction"),
            linked("chart"),
            linked("heatmap"),
            linked("events"),
        ],
        WorkspaceTemplateFamily::MultiAssetCompare => vec![
            linked("watchlist"),
            PanelSeed::linked("chart", LinkGroup::A).with_config("timeframe", json!("1D")),
            PanelSeed::linked("chart", LinkGroup::B).with_config("timeframe", json!("5D")),
            PanelSeed::linked("chart", LinkGroup::C).with_config("timeframe", json!("1M")),
            PanelSeed::linked("chart", LinkGroup::D).with_config("timeframe", json!("1Y")),
            linked("correlation"),
            linked("fx"),
            linked("fundmetrics"),
            PanelSeed::independent("options", "SPY"),
        ],
        WorkspaceTemplateFamily::ThemeResearch => vec![
            linked("heatmap"),
            linked("rotation"),
            linked("screener"),
            linked("intel"),
            linked("news"),
            linked("chart"),
        ],
        WorkspaceTemplateFamily::EventIntelligence => vec![
            linked("events"),
            linked("intel"),
            linked("news"),
            linked("screener"),
            linked("chart"),
            linked("alerts"),
        ],
    };

    let mut type_counts: BTreeMap<&str, usize> = BTreeMap::new();
    let mut panels = Vec::with_capacity(seeds.len());
    let container_capacity = seeds.len().div_ceil(2);
    let mut containers = Vec::with_capacity(container_capacity);
    let mut layout = Vec::with_capacity(container_capacity);
    let mut y = 0_i32;
    let mut row_height = 0_u16;

    for (container_index, chunk) in seeds.chunks(2).enumerate() {
        let container_id = format!("ct-{:02}", container_index + 1);
        let mut member_ids = Vec::with_capacity(chunk.len());
        let mut min_w = 0;
        let mut min_h = 0;
        for seed in chunk {
            let count = type_counts.entry(seed.kind).or_default();
            *count += 1;
            let panel_id = format!("{}-{}", seed.kind, *count);
            let spec = panel_spec(seed.kind).expect("archetypes use the canonical panel registry");
            min_w = min_w.max(spec.meta.min_w);
            min_h = min_h.max(spec.meta.min_h);
            member_ids.push(panel_id.clone());
            panels.push(PanelInstance {
                id: panel_id,
                r#type: PanelType::from(seed.kind),
                container_id: container_id.clone(),
                group: seed.group,
                config: seed.config.clone(),
            });
        }
        containers.push(Container {
            id: container_id.clone(),
            active_id: member_ids[0].clone(),
            member_ids,
        });
        let h = min_h.max(10);
        row_height = row_height.max(h);
        layout.push(LayoutItem {
            i: container_id,
            x: if container_index % 2 == 0 { 0 } else { 6 },
            y,
            w: 6,
            h,
            min_w: Some(min_w),
            min_h: Some(min_h),
        });
        if container_index % 2 == 1 {
            y += i32::from(row_height);
            row_height = 0;
        }
    }

    let default_filters = match family {
        WorkspaceTemplateFamily::MultiAssetCompare => BTreeMap::from([
            ("assetClass".to_owned(), json!("multi")),
            ("session".to_owned(), json!("all")),
        ]),
        _ => BTreeMap::from([
            ("market".to_owned(), json!("cn")),
            ("session".to_owned(), json!("regular")),
        ]),
    };

    WorkspaceTemplate {
        panels,
        containers,
        layout,
        universe: if family == WorkspaceTemplateFamily::MultiAssetCompare {
            MarketUniverse::Global
        } else {
            MarketUniverse::Cn
        },
        case_id: Some(family.id().to_owned()),
        default_filters,
        theme: ThemeReference::Dark,
    }
}

#[derive(Clone, Copy)]
struct PresetDefinition {
    id: &'static str,
    title: &'static str,
    route: &'static str,
    family: WorkspaceTemplateFamily,
    adopted: &'static str,
    focus: &'static str,
    theme: ThemeReference,
    universe: MarketUniverse,
}

const PRESET_DEFINITIONS: &[PresetDefinition] = &[
    PresetDefinition {
        id: "intraday-capital-direction",
        title: "盘中资金动向",
        route: "/w/1121/index",
        family: WorkspaceTemplateFamily::CapitalFlowMap,
        adopted: "flow summary + trend + rankings/details",
        focus: "intraday-flow",
        theme: ThemeReference::Dark,
        universe: MarketUniverse::Cn,
    },
    PresetDefinition {
        id: "limit-up-ladder",
        title: "连板天梯综合版",
        route: "/w/1021/lianban",
        family: WorkspaceTemplateFamily::LimitUpMomentum,
        adopted: "tiered momentum lists",
        focus: "tiered-ladder",
        theme: ThemeReference::Dark,
        universe: MarketUniverse::Cn,
    },
    PresetDefinition {
        id: "daily-market-review",
        title: "A股每日复盘",
        route: "/t/fp",
        family: WorkspaceTemplateFamily::ReviewAuction,
        adopted: "ordered review sections",
        focus: "daily-review",
        theme: ThemeReference::Dark,
        universe: MarketUniverse::Cn,
    },
    PresetDefinition {
        id: "panic-gauge",
        title: "恐慌指数",
        route: "/w/1089/index",
        family: WorkspaceTemplateFamily::SentimentRisk,
        adopted: "primary risk metric + history",
        focus: "panic",
        theme: ThemeReference::Dark,
        universe: MarketUniverse::Cn,
    },
    PresetDefinition {
        id: "auction-statistics",
        title: "竞价数据统计",
        route: "/t/jingjianiu",
        family: WorkspaceTemplateFamily::ReviewAuction,
        adopted: "auction KPI/filter/table workflow",
        focus: "auction-statistics",
        theme: ThemeReference::Dark,
        universe: MarketUniverse::Cn,
    },
    PresetDefinition {
        id: "etf-live-map",
        title: "养好基-实时版",
        route: "/w/182/etf",
        family: WorkspaceTemplateFamily::MultiAssetCompare,
        adopted: "ETF grouping/search/filter",
        focus: "etf-live",
        theme: ThemeReference::Dark,
        universe: MarketUniverse::Cn,
    },
    PresetDefinition {
        id: "market-sentiment-summary",
        title: "市场情绪数据汇总",
        route: "/w/161/index",
        family: WorkspaceTemplateFamily::SentimentRisk,
        adopted: "breadth KPIs + linked history",
        focus: "breadth",
        theme: ThemeReference::Dark,
        universe: MarketUniverse::Cn,
    },
    PresetDefinition {
        id: "multi-symbol-compare",
        title: "多股同屏对比系统",
        route: "/t/duogu",
        family: WorkspaceTemplateFamily::MultiAssetCompare,
        adopted: "A/B/C/D linked comparison charts",
        focus: "multi-symbol",
        theme: ThemeReference::Dark,
        universe: MarketUniverse::Global,
    },
    PresetDefinition {
        id: "short-term-terminal",
        title: "短线看盘终端",
        route: "/t/duanxian",
        family: WorkspaceTemplateFamily::LiveMarketMonitor,
        adopted: "dense multi-lane monitor",
        focus: "short-term",
        theme: ThemeReference::Terminal,
        universe: MarketUniverse::Cn,
    },
    PresetDefinition {
        id: "global-indices",
        title: "全球指数大全",
        route: "/w/1019/index",
        family: WorkspaceTemplateFamily::MultiAssetCompare,
        adopted: "global universe overview",
        focus: "global-indices",
        theme: ThemeReference::Dark,
        universe: MarketUniverse::Global,
    },
    PresetDefinition {
        id: "capital-flow-wall",
        title: "资金流壁纸",
        route: "/w/188/index",
        family: WorkspaceTemplateFamily::CapitalFlowMap,
        adopted: "full-surface flow emphasis",
        focus: "flow-wall",
        theme: ThemeReference::Terminal,
        universe: MarketUniverse::Cn,
    },
    PresetDefinition {
        id: "sector-capital-flow",
        title: "板块资金流向",
        route: "/w/1018/index",
        family: WorkspaceTemplateFamily::CapitalFlowMap,
        adopted: "sector flow ranking + trend",
        focus: "sector-flow",
        theme: ThemeReference::Dark,
        universe: MarketUniverse::Cn,
    },
    PresetDefinition {
        id: "dark-market-terminal",
        title: "黑色主题的综合看盘模板",
        route: "/t/kanpan-dark",
        family: WorkspaceTemplateFamily::LiveMarketMonitor,
        adopted: "dense monitor, dark reference",
        focus: "market-monitor",
        theme: ThemeReference::Dark,
        universe: MarketUniverse::Cn,
    },
    PresetDefinition {
        id: "exhaustive-theme-board",
        title: "题材板块模板，信息超全",
        route: "/w/1013/index",
        family: WorkspaceTemplateFamily::ThemeResearch,
        adopted: "theme index + constituents",
        focus: "exhaustive-themes",
        theme: ThemeReference::Dark,
        universe: MarketUniverse::Cn,
    },
    PresetDefinition {
        id: "promotion-ladder",
        title: "连板个股今日晋级数据",
        route: "/w/3/board-flow",
        family: WorkspaceTemplateFamily::LimitUpMomentum,
        adopted: "promotion stages",
        focus: "promotion",
        theme: ThemeReference::Dark,
        universe: MarketUniverse::Cn,
    },
    PresetDefinition {
        id: "dragon-tiger-tracker",
        title: "龙虎榜追踪榜",
        route: "/w/33/index",
        family: WorkspaceTemplateFamily::EventIntelligence,
        adopted: "attributed event ranking",
        focus: "dragon-tiger",
        theme: ThemeReference::Dark,
        universe: MarketUniverse::Cn,
    },
    PresetDefinition {
        id: "sentiment-stock-trend",
        title: "市场情绪股走势",
        route: "/w/101/index",
        family: WorkspaceTemplateFamily::SentimentRisk,
        adopted: "grouped sentiment leaders",
        focus: "sentiment-leaders",
        theme: ThemeReference::Dark,
        universe: MarketUniverse::Cn,
    },
    PresetDefinition {
        id: "strongest-theme",
        title: "最强风口",
        route: "/w/183/index",
        family: WorkspaceTemplateFamily::LimitUpMomentum,
        adopted: "strongest-theme momentum",
        focus: "strongest-theme",
        theme: ThemeReference::Dark,
        universe: MarketUniverse::Cn,
    },
    PresetDefinition {
        id: "simple-limit-up-watch",
        title: "一个简单大气的股票涨停股看盘模板",
        route: "/w/181/watch",
        family: WorkspaceTemplateFamily::LimitUpMomentum,
        adopted: "focused limit-up watch",
        focus: "limit-up-watch",
        theme: ThemeReference::Light,
        universe: MarketUniverse::Cn,
    },
    PresetDefinition {
        id: "etf-tracker",
        title: "ETF跟踪助手",
        route: "/w/182/matrix",
        family: WorkspaceTemplateFamily::MultiAssetCompare,
        adopted: "ETF comparison matrix",
        focus: "etf-matrix",
        theme: ThemeReference::Dark,
        universe: MarketUniverse::Cn,
    },
    PresetDefinition {
        id: "core-theme-breakdown",
        title: "核心题材拆解看板",
        route: "/w/181/card-layout",
        family: WorkspaceTemplateFamily::ThemeResearch,
        adopted: "theme cards + evidence detail",
        focus: "core-theme",
        theme: ThemeReference::Dark,
        universe: MarketUniverse::Cn,
    },
    PresetDefinition {
        id: "main-capital-flow",
        title: "主力资金流向",
        route: "/w/180/index",
        family: WorkspaceTemplateFamily::CapitalFlowMap,
        adopted: "main-flow summary + ranks",
        focus: "main-flow",
        theme: ThemeReference::Dark,
        universe: MarketUniverse::Cn,
    },
    PresetDefinition {
        id: "light-market-terminal",
        title: "综合看盘看板(白)",
        route: "/t/kanpan-white",
        family: WorkspaceTemplateFamily::LiveMarketMonitor,
        adopted: "dense monitor, light reference",
        focus: "market-monitor",
        theme: ThemeReference::Light,
        universe: MarketUniverse::Cn,
    },
    PresetDefinition {
        id: "market-cloud",
        title: "大盘云图",
        route: "/w/178/market-cloud",
        family: WorkspaceTemplateFamily::CapitalFlowMap,
        adopted: "weighted market/flow heatmap",
        focus: "market-cloud",
        theme: ThemeReference::Dark,
        universe: MarketUniverse::Cn,
    },
    PresetDefinition {
        id: "hottest-theme-star-map",
        title: "市场最热题材星图",
        route: "/w/169/heat-cards",
        family: WorkspaceTemplateFamily::ThemeResearch,
        adopted: "weighted theme heatmap + detail",
        focus: "theme-star-map",
        theme: ThemeReference::Dark,
        universe: MarketUniverse::Cn,
    },
    PresetDefinition {
        id: "complete-theme-library",
        title: "全网最全题材库",
        route: "/w/169/index",
        family: WorkspaceTemplateFamily::ThemeResearch,
        adopted: "searchable theme/constituent index",
        focus: "theme-library",
        theme: ThemeReference::Dark,
        universe: MarketUniverse::Cn,
    },
    PresetDefinition {
        id: "hot-event-radar",
        title: "今天炒什么",
        route: "/w/40/index",
        family: WorkspaceTemplateFamily::EventIntelligence,
        adopted: "event index + attributed detail",
        focus: "hot-events",
        theme: ThemeReference::Dark,
        universe: MarketUniverse::Cn,
    },
    PresetDefinition {
        id: "popularity-quad-monitor",
        title: "人气榜四合一综合看盘模板",
        route: "/t/renqi",
        family: WorkspaceTemplateFamily::LiveMarketMonitor,
        adopted: "ranking tabs + market context",
        focus: "popularity",
        theme: ThemeReference::Dark,
        universe: MarketUniverse::Cn,
    },
    PresetDefinition {
        id: "market-close-review",
        title: "复盘总结—每日A股涨停复盘与数据分析",
        route: "/fupan",
        family: WorkspaceTemplateFamily::ReviewAuction,
        adopted: "close review charts/rankings",
        focus: "close-review",
        theme: ThemeReference::Dark,
        universe: MarketUniverse::Cn,
    },
    PresetDefinition {
        id: "auction-stock-selector",
        title: "竞价选牛股",
        route: "/w/87/index.vue",
        family: WorkspaceTemplateFamily::ReviewAuction,
        adopted: "focused auction ranking",
        focus: "auction-selector",
        theme: ThemeReference::Dark,
        universe: MarketUniverse::Cn,
    },
    PresetDefinition {
        id: "realtime-market-monitor",
        title: "实时看盘—A股盘中实时监控看板",
        route: "/kanpan",
        family: WorkspaceTemplateFamily::LiveMarketMonitor,
        adopted: "real-time dense monitor",
        focus: "realtime-monitor",
        theme: ThemeReference::Terminal,
        universe: MarketUniverse::Cn,
    },
];

fn build_catalog() -> TemplateCatalog {
    let archetypes: BTreeMap<WorkspaceTemplateFamily, WorkspaceTemplate> =
        WorkspaceTemplateFamily::ALL
            .into_iter()
            .map(|family| (family, build_archetype(family)))
            .collect();
    let rejected_properties = [
        "external branding",
        "external source code",
        "external CSS and typography",
        "external assets",
        "external color palette",
        "external data APIs and remote runtime",
    ];
    let mut presets = Vec::with_capacity(PRESET_DEFINITIONS.len());
    for (index, definition) in PRESET_DEFINITIONS.iter().enumerate() {
        let mut template = archetypes[&definition.family].clone();
        template.universe = definition.universe;
        template.theme = definition.theme;
        template
            .default_filters
            .insert("focus".to_owned(), json!(definition.focus));
        for container in &mut template.containers {
            let active_index = index % container.member_ids.len();
            container.active_id = container.member_ids[active_index].clone();
        }
        let timeframe = ["1D", "5D", "1M", "1Y"][index % 4];
        for panel in &mut template.panels {
            if panel.r#type.as_str() == "chart" {
                panel
                    .config
                    .insert("timeframe".to_owned(), json!(timeframe));
            }
        }
        presets.push(WorkspacePreset {
            id: definition.id.to_owned(),
            title: definition.title.to_owned(),
            family: definition.family,
            template,
            provenance: TemplateProvenance {
                source_label: format!("public structural observation #{index}"),
                source_route: definition.route.to_owned(),
                observed_title: definition.title.to_owned(),
                adopted_structure: vec![definition.adopted.to_owned()],
                rejected_properties: rejected_properties
                    .iter()
                    .map(|property| (*property).to_owned())
                    .collect(),
                code_copied: false,
            },
        });
    }

    assert_eq!(
        presets.len(),
        31,
        "the catalog contract requires 31 presets"
    );
    let mut preset_index = BTreeMap::new();
    let mut populated_families = BTreeSet::new();
    for (index, preset) in presets.iter().enumerate() {
        assert!(
            preset_index.insert(preset.id.clone(), index).is_none(),
            "duplicate preset id {}",
            preset.id
        );
        populated_families.insert(preset.family);
        let issues = validate_template(preset);
        assert!(
            issues.is_empty(),
            "invalid built-in preset {}: {issues:?}",
            preset.id
        );
    }
    assert_eq!(
        populated_families.len(),
        WorkspaceTemplateFamily::ALL.len(),
        "every template family must be non-empty"
    );

    TemplateCatalog {
        presets,
        families: WorkspaceTemplateFamily::ALL.to_vec(),
        preset_index,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn workspace_template_catalog_has_exact_inventory_and_valid_graphs() {
        let catalog = template_catalog();
        assert_eq!(crate::panel_specs().len(), 42);
        assert_eq!(catalog.families(), WorkspaceTemplateFamily::ALL.as_slice());
        assert_eq!(catalog.presets().len(), 31);
        assert_eq!(catalog.presets()[0].id, "intraday-capital-direction");
        assert_eq!(catalog.presets()[0].title, "盘中资金动向");
        assert_eq!(
            catalog.presets()[0].provenance.source_route,
            "/w/1121/index"
        );
        assert_eq!(catalog.presets()[30].id, "realtime-market-monitor");
        assert_eq!(catalog.presets()[30].provenance.source_route, "/kanpan");

        let ids: BTreeSet<_> = catalog
            .presets()
            .iter()
            .map(|preset| preset.id.as_str())
            .collect();
        assert_eq!(ids.len(), 31);
        for family in catalog.families() {
            assert!(
                catalog
                    .presets()
                    .iter()
                    .any(|preset| preset.family == *family)
            );
        }
        for preset in catalog.presets() {
            assert!(validate_template(preset).is_empty(), "{}", preset.id);
            assert!(!preset.provenance.code_copied);
            assert_eq!(preset.provenance.rejected_properties.len(), 6);
        }
    }

    #[test]
    fn workspace_template_validation_returns_all_located_issues() {
        let mut preset = template_catalog().presets()[0].clone();
        preset.template.panels[0].id = preset.template.panels[1].id.clone();
        preset.template.panels[0].r#type = PanelType::from("unknown-panel");
        preset.template.panels[6].r#type = PanelType::from("heatmap");
        preset.template.containers[0].active_id = "missing".to_owned();
        preset.template.containers[0]
            .member_ids
            .push("missing".to_owned());
        preset.template.layout[2].w = 1;
        preset.template.layout[2].h = 1;
        preset.template.layout[2].min_w = Some(1);
        preset.template.layout[2].min_h = Some(1);
        preset.template.layout[0].x = 11;
        preset.template.layout[0].w = 6;
        preset.template.layout[1].x = 11;
        preset.template.layout[1].y = 0;
        preset
            .template
            .default_filters
            .insert("".to_owned(), Value::Null);

        let issues = validate_template(&preset);
        assert!(
            issues
                .iter()
                .any(|issue| matches!(issue, TemplateIssue::DuplicatePanelId { .. }))
        );
        assert!(
            issues
                .iter()
                .any(|issue| matches!(issue, TemplateIssue::UnknownPanelType { .. }))
        );
        assert!(
            issues
                .iter()
                .any(|issue| matches!(issue, TemplateIssue::SingletonMultiplicity { .. }))
        );
        assert!(
            issues
                .iter()
                .any(|issue| matches!(issue, TemplateIssue::InvalidActivePanel { .. }))
        );
        assert!(
            issues
                .iter()
                .any(|issue| matches!(issue, TemplateIssue::UnknownContainerMember { .. }))
        );
        assert!(
            issues
                .iter()
                .any(|issue| matches!(issue, TemplateIssue::InvalidLayoutGeometry { .. }))
        );
        assert!(
            issues
                .iter()
                .any(|issue| matches!(issue, TemplateIssue::MinimumWidth { .. }))
        );
        assert!(
            issues
                .iter()
                .any(|issue| matches!(issue, TemplateIssue::MinimumHeight { .. }))
        );
        assert!(
            issues
                .iter()
                .any(|issue| matches!(issue, TemplateIssue::OverlappingLayout { .. }))
        );
        assert!(
            issues
                .iter()
                .any(|issue| matches!(issue, TemplateIssue::EmptyFilterKey { .. }))
        );
        assert!(instantiate_template(&preset, "ws-invalid", "Invalid", "AAPL").is_err());
    }

    #[test]
    fn workspace_template_instantiation_is_deterministic_and_independent() {
        let preset = template_catalog().get("multi-symbol-compare").unwrap();
        let catalog_before = preset.clone();
        let mut first = instantiate_template(preset, "ws-alpha", "Alpha", "AAPL").unwrap();
        let second = instantiate_template(preset, "ws-beta", "Beta", "AAPL").unwrap();
        let first_again = instantiate_template(preset, "ws-alpha", "Alpha", "AAPL").unwrap();

        assert_eq!(first, first_again);
        assert_ne!(first.id, second.id);
        assert!(first
            .panels
            .iter()
            .zip(&second.panels)
            .all(|(left, right)| left.id != right.id && left.container_id != right.container_id));
        for group in [LinkGroup::A, LinkGroup::B, LinkGroup::C, LinkGroup::D] {
            assert_eq!(first.group_quotes[&group], "AAPL");
        }
        let independent = first
            .panels
            .iter()
            .find(|panel| panel.group.is_none())
            .unwrap();
        assert_eq!(independent.config["symbol"], json!("SPY"));

        first.filters.insert("focus".to_owned(), json!("changed"));
        first.panels[0]
            .config
            .insert("local".to_owned(), json!(true));
        assert_ne!(first.filters, second.filters);
        assert!(!second.panels[0].config.contains_key("local"));
        assert_eq!(preset, &catalog_before);
    }

    #[test]
    fn workspace_template_round_trip_contains_composition_only() {
        let template = &template_catalog().presets()[0].template;
        let value = serde_json::to_value(template).unwrap();
        let object = value.as_object().unwrap();
        assert_eq!(
            object.keys().cloned().collect::<BTreeSet<_>>(),
            BTreeSet::from([
                "caseId".to_owned(),
                "containers".to_owned(),
                "defaultFilters".to_owned(),
                "layout".to_owned(),
                "panels".to_owned(),
                "theme".to_owned(),
                "universe".to_owned(),
            ])
        );
        let restored: WorkspaceTemplate = serde_json::from_value(value).unwrap();
        assert_eq!(&restored, template);
    }
}
