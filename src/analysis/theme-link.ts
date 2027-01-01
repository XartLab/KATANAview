// SPDX-License-Identifier: AGPL-3.0-only
import type { DatasetRow } from '@katanaview/market/wire/dataset'
import { sameTheme } from '@katanaview/market/cn-themes'
import { relatedRow, type ThemeFocus } from './theme-focus'

// 看板里每个工具跟不跟着选中的题材（#3124）。一行一只股票（或一条快讯）的把有关的排前面、其余变暗，一行一个题材或板块的把别的变暗，剩下的在格子上写一句。一行都不去掉：只剩两三只时半屏是空的，看着像没有数。
// 新工具没列进来时按 other 处理：照样写「这格不分题材」，不会默默不变；三页内置看板的工具都要列，有测试查。

export type ThemeLink =
  /** 按票变暗。count 是「几只里几只有关」数哪张表（一格用几张表时，数格子里列出来的那张），where 是格子只列其中哪些行。 */
  | { kind: 'stocks'; count: string; where?: (row: DatasetRow) => boolean }
  /** 快讯，一条一行：按它的题材、关联股票、写没写这个名字认。 */
  | { kind: 'news'; count: string }
  /** 变暗：dataset 的 field 是题材或板块的名字。 */
  | { kind: 'themes'; dataset: string; field: string }
  /** 不分题材：market 是全市场的数，other 是别的。 */
  | { kind: 'none'; why: 'market' | 'other' }

/** 数格子里取到的随便哪张表：这一格一次只取一张，取哪张由格子里的下拉定。 */
const ANY = '*'

export const THEME_LINKS: Readonly<Record<string, ThemeLink>> = {
  'cn-limit-pools': { kind: 'stocks', count: ANY },
  'cn-announcements': { kind: 'stocks', count: 'cn.announcements' },
  'cn-reminders': { kind: 'stocks', count: 'cn.announcements' },
  'cn-events': { kind: 'stocks', count: 'cn.events' },
  'cn-prev-today': { kind: 'stocks', count: 'cn.prevLimitUp' },
  'cn-auction-hold': { kind: 'stocks', count: 'cn.prevLimitUp' },
  'cn-auction': { kind: 'stocks', count: 'cn.auction' },
  'cn-auction-score': { kind: 'none', why: 'other' },
  'cn-popularity': { kind: 'stocks', count: 'cn.hotStocks' },
  'cn-ladder-groups': { kind: 'stocks', count: 'cn.ladder' },
  'cn-day-trails': { kind: 'stocks', count: 'cn.ladder' },
  'cn-ladder-replay': { kind: 'stocks', count: 'cn.ladder' },
  'cn-limit-up-feed': { kind: 'stocks', count: 'cn.limitUpReasons' },
  'cn-dragon-tiger': { kind: 'stocks', count: 'cn.dragonTigerStocks' },
  'cn-resealed': { kind: 'stocks', count: 'cn.limitUp', where: (row) => Number(row.breaks) > 0 },
  'cn-broken-drop': { kind: 'stocks', count: 'cn.broken' },
  'cn-seal-book': { kind: 'stocks', count: 'cn.seals' },
  'cn-near-limit': { kind: 'stocks', count: 'cn.nearLimit' },
  'cn-speed-up': { kind: 'stocks', count: 'cn.speed' },
  'cn-speed-down': { kind: 'stocks', count: 'cn.speed' },
  'cn-market-changes': { kind: 'stocks', count: 'cn.intradaySignals' },
  'cn-rocket-changes': { kind: 'stocks', count: 'cn.changes' },
  'cn-dive-changes': { kind: 'stocks', count: 'cn.changes' },
  'cn-next-seal': { kind: 'stocks', count: 'cn.limitUpReasons' },
  'cn-theme-lanes': { kind: 'stocks', count: 'cn.limitUpReasons' },
  'cn-seal-outcome': { kind: 'stocks', count: 'cn.prevLimitUp' },
  // 上面一张是梯队里还封着的，下面一张是炸板池（没有 status 这一列）。
  'cn-limit-up-list': {
    kind: 'stocks',
    count: ANY,
    where: (row) => row.status === undefined || row.status === 'sealed',
  },
  'cn-theme-rotation': { kind: 'themes', dataset: 'cn.themeMatrix', field: 'theme' },
  'cn-focus-today': { kind: 'themes', dataset: 'cn.themes', field: 'theme' },
  'cn-themes': { kind: 'themes', dataset: 'cn.themes', field: 'theme' },
  'cn-board-rank': { kind: 'themes', dataset: 'cn.boards', field: 'name' },
  'cn-fund-flow': { kind: 'themes', dataset: 'cn.fundFlow', field: 'name' },
  'cn-money-shift': { kind: 'themes', dataset: 'cn.boardFlowTrail', field: 'name' },
  'cn-board-quadrant': { kind: 'themes', dataset: 'cn.boardRankRotation', field: 'member' },
  'cn-market-strip': { kind: 'none', why: 'market' },
  'cn-recap-head': { kind: 'none', why: 'market' },
  'cn-market-pulse': { kind: 'none', why: 'market' },
  'cn-turnover-forecast': { kind: 'none', why: 'market' },
  'cn-sentiment-history': { kind: 'none', why: 'market' },
  'cn-market-phase': { kind: 'none', why: 'market' },
  'cn-fear-greed': { kind: 'none', why: 'market' },
  'cn-desk-pulse': { kind: 'none', why: 'market' },
  'cn-breadth-distribution': { kind: 'none', why: 'market' },
  'cn-close-compare': { kind: 'none', why: 'market' },
  'cn-market-breadth': { kind: 'none', why: 'market' },
  'cn-daily-digest': { kind: 'none', why: 'market' },
  'cn-concept-map': { kind: 'none', why: 'other' },
  'cn-board-rotation': { kind: 'none', why: 'other' },
  'cn-board-rank-rotation': { kind: 'none', why: 'other' },
  'cn-dragon-tiger-traders': { kind: 'none', why: 'other' },
  'cn-us-themes': { kind: 'none', why: 'other' },
  'cn-morning-brief': { kind: 'none', why: 'other' },
  'cn-overseas': { kind: 'none', why: 'other' },
  'cn-indices': { kind: 'none', why: 'other' },
  'cn-news': { kind: 'news', count: 'cn.news' },
  'cn-intraday': { kind: 'none', why: 'other' },
  'cn-recap': { kind: 'none', why: 'other' },
  'cn-dragon-tiger-seats': { kind: 'none', why: 'other' },
  'cn-next-day': { kind: 'none', why: 'other' },
  'cn-futures-oi': { kind: 'none', why: 'other' },
}

const OTHER: ThemeLink = { kind: 'none', why: 'other' }
export const themeLinkOf = (tool: string): ThemeLink => THEME_LINKS[tool] ?? OTHER

/** 一次 query 的记数：每次往外给表时报一声，close 在 query 销毁时调。 */
export type RowWatch = {
  rows: (rows: readonly DatasetRow[]) => void
  close: () => void
}
export type OpenRowWatch = (dataset: string) => RowWatch

/** 一格的计数：total 是全部几只（几行题材、几条快讯），kept 是跟选中题材有关的；表还没到是 null。 */
export type ThemeCount = { total: number; kept: number } | null

const symbolOf = (row: DatasetRow): string => (typeof row.symbol === 'string' ? row.symbol : '')

/** 一格一个：看着这一格的每次 query，数出这格几只里几只跟选中的题材有关。表本身不动。 */
export function createThemeCounter(link: ThemeLink) {
  let focus: ThemeFocus = { status: 'none' }
  const tables = new Map<object, { dataset: string; rows: readonly DatasetRow[] }>()
  const listeners = new Set<() => void>()
  let count: ThemeCount = null

  const recount = () => {
    const next = countNow()
    if (next?.total === count?.total && next?.kept === count?.kept) return
    count = next
    for (const listener of listeners) listener()
  }
  function countNow(): ThemeCount {
    if (link.kind === 'none') return null
    const wanted = link.kind === 'themes' ? link.dataset : link.count
    const rows = [...tables.values()].flatMap((table) =>
      wanted === ANY || table.dataset === wanted ? [table.rows] : [],
    )
    if (rows.length === 0) return null
    if (link.kind === 'themes') {
      const names = new Set(rows.flat().map((row) => String(row[link.field] ?? '')))
      const picked = focus.status === 'none' ? '' : focus.name
      return { total: names.size, kept: [...names].filter((name) => sameTheme(name, picked)).length }
    }
    const related = (row: DatasetRow) => focus.status === 'ready' && relatedRow(row, focus.name, focus.members) === true
    if (link.kind === 'news') return { total: rows.flat().length, kept: rows.flat().filter(related).length }
    // 同一只票在表里可以有几行（异动一次一行），数的是几只。
    const listed = rows.flat().filter((row) => symbolOf(row) !== '' && (link.where?.(row) ?? true))
    const size = (list: readonly DatasetRow[]) => new Set(list.map(symbolOf)).size
    return { total: size(listed), kept: size(listed.filter(related)) }
  }

  const open: OpenRowWatch = (dataset) => {
    const key = {}
    return {
      rows: (rows) => {
        tables.set(key, { dataset, rows })
        // query 在渲染期间也会往外写：计数晚一个微任务报，不在别的组件渲染到一半时改这一格的状态。
        queueMicrotask(recount)
      },
      close: () => {
        tables.delete(key)
        queueMicrotask(recount)
      },
    }
  }
  return {
    open,
    count: () => count,
    subscribe: (listener: () => void) => {
      listeners.add(listener)
      return () => void listeners.delete(listener)
    },
    /** 选中的题材变了，或名单跟着数据重算了。 */
    set: (next: ThemeFocus) => {
      if (next === focus) return
      focus = next
      recount()
    },
  }
}
