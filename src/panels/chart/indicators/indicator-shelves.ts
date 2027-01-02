// SPDX-License-Identifier: AGPL-3.0-only
import { i18n } from '@lingui/core'
import { declaresStrategy } from '../../../analysis/pine/declaration'
import { STRATEGY_GROUPS } from '../../../analysis/pine/tv-strategies'
import { SCRIPT_REF } from '../../../analysis/script/definition'
import { EXAMPLE_SCRIPTS, PINE_STRATEGY_EXAMPLES, type ExampleScript } from '../../../analysis/script/examples'
import { searchSavedScripts, type SavedScript } from '../../../analysis/script/library'
import {
  exampleReportName,
  LABELS,
  STRATEGY_GROUP_NAMES,
  STRATEGY_GROUP_OF,
} from '../../../analysis/script/strategy-labels'
import type { Layer } from '../../kit/types'
import {
  INDICATOR_CATEGORIES,
  INDICATORS,
  placementName,
  searchIndicators,
  type IndicatorCategory,
  type IndicatorDef,
} from './indicators'

/** 左边那一竖条。 */
export type Shelf =
  | 'chart'
  | 'favorites'
  | 'recent'
  | 'scripts'
  | 'presets'
  | 'strategies'
  | 'examples'
  | 'all'
  | IndicatorCategory

/** 列表里的一行：内置指标、自己的脚本、示例都是它，点法一样。 */
export type ShelfRow = { key: string; name: string; note: string } & (
  | { kind: 'indicator'; item: IndicatorDef; alias: string | null }
  | { kind: 'script'; saved: SavedScript }
  | { kind: 'example'; example: ExampleScript }
)
export type ShelfGroup = { id: string; rows: ShelfRow[] }

const STRATEGIES = [...EXAMPLE_SCRIPTS, ...PINE_STRATEGY_EXAMPLES].filter((item) => exampleReportName(item.id))
const EXAMPLES = EXAMPLE_SCRIPTS.filter((item) => !exampleReportName(item.id))

const indicatorRow = (item: IndicatorDef, alias: string | null = null): ShelfRow => ({
  key: item.ref,
  kind: 'indicator',
  name: item.name,
  note: item.summary ?? placementName(item.placement),
  item,
  alias,
})
const scriptRow = (saved: SavedScript): ShelfRow => ({
  key: saved.id,
  kind: 'script',
  name: saved.name,
  note: '',
  saved,
})
// 自带策略的名字写成「中文 · 英文原名」，行上只写前半，搜索两半都认。
const fullName = (example: ExampleScript) => i18n._(LABELS[example.id].name)
const exampleRow = (example: ExampleScript): ShelfRow => ({
  key: example.id,
  kind: 'example',
  name: fullName(example).split(' · ')[0]!,
  note: i18n._(LABELS[example.id].note),
  example,
})

type Prefs = { scripts: SavedScript[]; indicatorFavorites: string[]; indicatorRecents: string[] }

const byRef = (refs: readonly string[]) =>
  refs.flatMap((ref) => INDICATORS.find((item) => item.ref === ref) ?? []).map((item) => indicatorRow(item))

const inCategory = (id: IndicatorCategory) =>
  INDICATORS.filter((item) => item.category === id).map((item) => indicatorRow(item))

/** 搜什么都搜全部，不用先想它在哪一类；没搜就是左边选中的那一类。空的组不列。 */
export function shelfGroups(shelf: Shelf, query: string, prefs: Prefs): ShelfGroup[] {
  const needle = query.trim().toLowerCase()
  const groups = (): ShelfGroup[] => {
    if (needle) {
      const match = (items: readonly ExampleScript[]) =>
        items.filter((item) => `${item.id} ${fullName(item)}`.toLowerCase().includes(needle)).map(exampleRow)
      return [
        { id: 'scripts', rows: searchSavedScripts(prefs.scripts, query).map(scriptRow) },
        { id: 'all', rows: searchIndicators(query).map(({ item, alias }) => indicatorRow(item, alias)) },
        { id: 'strategies', rows: match(STRATEGIES) },
        { id: 'examples', rows: match(EXAMPLES) },
      ]
    }
    switch (shelf) {
      case 'chart':
      case 'presets':
      case 'scripts':
        return []
      case 'favorites':
        return [{ id: shelf, rows: byRef(prefs.indicatorFavorites) }]
      case 'recent':
        return [{ id: shelf, rows: byRef(prefs.indicatorRecents) }]
      case 'examples':
        return [{ id: shelf, rows: EXAMPLES.map(exampleRow) }]
      case 'strategies':
        return [
          { id: 'scripts', rows: prefs.scripts.filter((saved) => isStrategyScript(saved)).map(scriptRow) },
          ...STRATEGY_GROUPS.map((group) => ({
            id: group,
            rows: STRATEGIES.filter((item) => STRATEGY_GROUP_OF[item.id] === group).map(exampleRow),
          })),
        ]
      case 'all':
        // 人人都用的技术指标排最前；社区指标很多，只在「社区」和搜索里出。
        return (
          ['technical', ...INDICATOR_CATEGORIES.filter((id) => id !== 'technical' && id !== 'community')] as const
        ).map((id) => ({ id, rows: inCategory(id) }))
      default:
        return [{ id: shelf, rows: inCategory(shelf) }]
    }
  }
  return groups().filter((group) => group.rows.length > 0)
}

const isStrategyScript = (saved: SavedScript) => !!saved.language && declaresStrategy(saved.script)

export const strategyGroupName = (id: string) =>
  STRATEGY_GROUPS.some((group) => group === id)
    ? i18n._(STRATEGY_GROUP_NAMES[id as (typeof STRATEGY_GROUPS)[number]])
    : null

/** 这一行在图上的那几层，后加的在后。 */
export function rowLayers(row: ShelfRow, layers: readonly Layer[]): Layer[] {
  if (row.kind === 'indicator') return layers.filter((layer) => layer.ref === row.item.ref)
  if (row.kind === 'example')
    return layers.filter(
      (layer) => layer.ref === (row.example.ref ?? SCRIPT_REF) && layer.script === row.example.script,
    )
  const { saved } = row
  return layers.filter(
    (layer) =>
      layer.scriptId === saved.id ||
      (!layer.scriptId && !saved.language && layer.ref === SCRIPT_REF && layer.script === saved.script),
  )
}
