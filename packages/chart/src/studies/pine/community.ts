// SPDX-License-Identifier: AGPL-3.0-only
import { emptyOutput, type StudyDef } from '../types'
import { pineStudy, type PineModule } from './adapter'

// 从 lightweight-charts-indicators 搬来的社区指标（TradingView 公开脚本的移植），只收文件头写明许可与 AGPL 兼容的
// （MPL-2.0、GPL-3.0、MIT）；没写许可、CC、查不到原脚本的不收。名字是原脚本名，各语言界面都照写。全部画在主图。
// 首屏只带这张目录；算法在 ./community-modules.ts，第一次算到才下载，下载完叫订阅者重算。

export const PINE_COMMUNITY = [
  {
    id: 'pivot-trendlines-with-breaks',
    title: 'Pivot Trendlines with Breaks [HG]',
    short: 'PivotTL',
  },
  {
    id: 'support-resistance-dynamic',
    title: 'Support Resistance - Dynamic',
    short: 'SRD',
  },
  { id: 'breakout-finder', title: 'Breakout Finder', short: 'Breakout' },
  {
    id: 'pivot-points-high-low-multi-time-frame',
    title: 'Pivot Points High Low Multi Time Frame',
    short: 'PivotHL MTF',
    notes: [['lowerTimeframe', 'Shorter than the chart timeframe: using chart bars']],
  },
  {
    id: 'market-structure-by-leviathan',
    title: 'Market Structure - By Leviathan',
    short: 'Structure',
  },
  { id: 'order-block-finder', title: 'Order Block Finder', short: 'OBF' },
  { id: 'double-zig-zag-with-hhll', title: 'Double Zig Zag with HHLL', short: 'DZZ' },
  { id: 'rsi-swing-indicator-v2', title: 'RSI Swing Indicator', short: 'RSI Swing' },
  {
    id: 'trendline-breakouts-with-targets',
    title: 'Trendline Breakouts With Targets [ Chartprime ]',
    short: 'TL Targets',
  },
  { id: 'breakout-boxes', title: 'Breakout Boxes [ChartPrime]', short: 'BoBoxes' },
] as const

export type CommunityId = (typeof PINE_COMMUNITY)[number]['id']

let modules: Record<CommunityId, PineModule> | undefined
let loading: Promise<void> | undefined
const listeners = new Set<() => void>()

/** 下载社区指标的算法；下完之前 compute 给空输出。下载失败的下次再试。 */
export function loadCommunityStudies(): Promise<void> {
  loading ??= import('./community-modules').then(
    ({ COMMUNITY_MODULES }) => {
      modules = COMMUNITY_MODULES
      for (const listener of listeners) listener()
    },
    (error: unknown) => {
      loading = undefined
      throw error
    },
  )
  return loading
}

/** 指标算法下载完时调；图表面板据此让引擎重算。 */
export function subscribeStudyModules(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

let warned = false

export function communityStudy(entry: (typeof PINE_COMMUNITY)[number]): StudyDef {
  const { id, title, short } = entry
  let made: StudyDef | undefined
  const real = () => (made ??= modules && pineStudy(id, title, short, modules[id]))
  return {
    id,
    title,
    short,
    overlay: true,
    precision: null,
    ...('notes' in entry ? { notes: entry.notes } : {}),
    get inputs() {
      return real()?.inputs ?? []
    },
    ready: () => modules !== undefined,
    compute(bars, inputs, env) {
      const def = real()
      if (def) return def.compute(bars, inputs, env)
      // 下载失败的下次重算再试；实时行情每一笔都重算，只记第一次。
      loadCommunityStudies().catch((error: unknown) => {
        if (!warned) console.warn('community indicators: download failed', error)
        warned = true
      })
      return emptyOutput()
    },
  }
}
