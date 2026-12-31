// SPDX-License-Identifier: AGPL-3.0-only
// 目录的工作台侧策略（#2401）。只放用途、形状和需要平台取数的属性；渲染与完整 schema 来自 KatanaUI。
// definition、面板搜索和 Agent 工具也要读，不能让它们连带加载 React 目录。
import type { DatasetShape } from '@katanaview/market/wire/dataset'

export const LOCAL_LAYOUT = ['Row', 'Column', 'Text']
export type KitGroup =
  | 'company'
  | 'statements'
  | 'valuation'
  | 'peers'
  | 'news'
  | 'screening'
  | 'macro'
  | 'ownership'
  | 'expectations'
  | 'research'
  | 'execution'
  | 'controls'
  | 'layout'

type Kind = DatasetShape | 'input' | 'value' | 'text' | 'layout'
export type KitView = {
  group: KitGroup
  kind: Kind
  data: readonly string[]
  optional: readonly string[]
}

function group(group: KitGroup) {
  return (kind: Kind, data = '', optional = ''): KitView => ({
    group,
    kind,
    data: data ? data.split(' ') : [],
    optional: optional ? optional.split(' ') : [],
  })
}

const company = group('company')
const accounts = group('statements')
const valuation = group('valuation')
const peers = group('peers')
const news = group('news')
const screening = group('screening')
const macro = group('macro')
const ownership = group('ownership')
const expectations = group('expectations')
const research = group('research')
const execution = group('execution')
const control = group('controls')
const layout = group('layout')

declare const __KATANA_LINKED_A2UI__: boolean

export const KIT_VIEWS: Readonly<Record<string, KitView>> = {
  ...(typeof __KATANA_LINKED_A2UI__ !== 'undefined' && __KATANA_LINKED_A2UI__
    ? {
        KatanaBeeswarm: execution('table', 'data'),
        KatanaBranchGraph: execution('table', 'nodes'),
        KatanaAgentHandoffs: execution('table', 'agents handoffs'),
        KatanaAiInsightCard: execution('series', 'points drivers'),
      }
    : {}),
  KatanaKeyStats: company('table', 'items'),
  KatanaQuoteCard: company('value', 'last', 'change changePct spark'),
  KatanaCompanyProfile: company('table', '', 'facts'),
  KatanaSymbolMark: company('text'),
  KatanaPriceTag: company('value', 'last', 'changePct'),
  KatanaStatementTable: accounts('matrix', 'items periods values'),
  KatanaKpiChart: accounts('series', 'series', 'value delta'),
  KatanaValuationBand: valuation('series', 'prices multiples', 'quantiles xLabels'),
  KatanaRatingGauge: valuation('value', 'score'),
  KatanaRangeBar: valuation('value', 'low high value'),
  KatanaRatingText: valuation('value', 'level'),
  KatanaCompsTable: peers('table', 'rows'),
  KatanaPeerCards: peers('table', 'items'),
  KatanaQuoteTable: peers('table', 'groups'),
  KatanaNewsReader: news('event', 'body', 'keyPoints symbols'),
  KatanaNewsFeed: news('event', 'items'),
  KatanaDocReader: news('event', 'blocks'),
  KatanaEventTimeline: news('event', 'events'),
  KatanaDataGrid: screening('table', 'rows'),
  KatanaWatchlist: screening('table', 'rows'),
  KatanaMarketHeatmap: screening('table', 'items'),
  KatanaLimitLadder: screening('table', 'levels'),
  KatanaTechnicalRating: screening('table', 'groups', 'rows pivots value'),
  KatanaSeriesExplorer: macro('series', 'points', 'events'),
  KatanaSmallMultiples: macro('series', 'items'),
  KatanaHorizonChart: macro('series', 'rows', 'xLabels'),
  KatanaBrushChart: macro('series', 'values xLabels'),
  KatanaSlopeChart: macro('table', 'items'),
  KatanaRidgeline: macro('table', 'groups'),
  KatanaQuantileLayers: macro('series', 'layers longShort xLabels', 'stats'),
  KatanaConnectedScatter: macro('series', 'series'),
  KatanaVintageSeries: macro('series', 'observations'),
  KatanaSeasonalChart: macro('series', 'years'),
  KatanaRegimeStrip: macro('series', 'segments', 'current'),
  KatanaAttributionBars: ownership('table', 'items', 'readouts'),
  KatanaFlowSankey: ownership('table', 'nodes links'),
  KatanaTreemap: ownership('table', 'items'),
  KatanaFlowGauges: ownership('table', 'gauges'),
  KatanaConsensusBlock: expectations('table', 'parties verdict'),
  KatanaEstimateBadge: expectations('text'),
  KatanaHypothesisLedger: research('table', 'items'),
  KatanaTransmissionChain: research('table', 'nodes edges'),
  KatanaParamScatter: research('table', 'points'),
  KatanaDecisionQueue: research('table', 'items'),
  KatanaWebSearch: research('table', 'sources'),
  KatanaCalendarHeatmap: execution('series', 'days', 'total'),
  KatanaUptimeBars: execution('series', 'cells', 'availability'),
  KatanaPerformanceStrip: execution('table', 'items', 'value'),
  KatanaEquityCurve: execution('series', 'points', 'benchmark'),
  KatanaMetricCard: execution('value', 'value', 'series changes'),
  KatanaPnlText: execution('value', 'value'),
  KatanaChangeText: execution('value', 'value'),
  KatanaSparkline: execution('series', 'values', 'times'),
  KatanaSparkTile: execution('series', 'value series', 'changePct'),
  KatanaSystemMonitor: execution('table', 'links strategies metrics events'),
  KatanaTaskList: execution('table', 'tasks'),
  KatanaLcd: execution('value', 'value'),
  KatanaRollingText: execution('value', 'value'),
  KatanaProgress: execution('value', '', 'value'),
  KatanaMeter: execution('value', 'value'),
  KatanaGaugeBar: execution('value', 'value', 'share'),
  KatanaButton: control('input'),
  KatanaTextField: control('input'),
  KatanaSelect: control('input'),
  KatanaSwitch: control('input'),
  KatanaSlider: control('input'),
  KatanaDateTimeInput: control('input'),
  KatanaCheckbox: control('input'),
  KatanaToggleGroup: control('input'),
  KatanaMultiSelect: control('input'),
  KatanaChipGroup: control('input'),
  KatanaNumberInput: control('input'),
  KatanaDecimalField: control('input'),
  KatanaPeriodPicker: control('input'),
  KatanaDateRangePicker: control('input'),
  KatanaDurationPicker: control('input'),
  KatanaCombobox: control('input'),
  KatanaPasswordInput: control('input'),
  KatanaCommand: control('input'),
  List: layout('layout'),
  Card: layout('layout'),
  Tabs: layout('layout'),
  Divider: layout('layout'),
  KatanaAccordion: layout('layout'),
  KatanaAlert: layout('text'),
  KatanaPanelFrame: layout('layout'),
  KatanaSplitter: layout('layout'),
  KatanaEmptyState: layout('text'),
  KatanaAiStatus: layout('text'),
  KatanaBadgeGroup: layout('text'),
  KatanaStatusBar: layout('layout'),
  KatanaStepPlayer: layout('layout'),
  KatanaToast: layout('text'),
  KatanaCodeBlock: layout('text'),
  KatanaJsonViewer: layout('text'),
  KatanaLed: layout('text'),
  KatanaStatusIcon: layout('text'),
}

export const KIT_NAMES = Object.keys(KIT_VIEWS)
export function kitView(name: string): KitView | undefined {
  return Object.hasOwn(KIT_VIEWS, name) ? KIT_VIEWS[name] : undefined
}
