// SPDX-License-Identifier: AGPL-3.0-only
import type { DatasetRow } from '@katanaview/market/wire/dataset'
import { registerSources, sourcesOf } from './cite-source'
import { sameTheme, type ThemeFocus } from './theme-focus'

// 看板里每个工具跟不跟着选中的题材（#3124）。一行一只股票的筛行，一行一个题材或板块的把别的变暗，剩下的在格子上写一句。
// 新工具没列进来时按 other 处理：照样写「这格不分题材」，不会默默不变；三页内置看板的工具都要列，有测试查。

export type ThemeLink =
  /**
   * 筛行。count 是「几只里认出几只」数哪张表（一格用几张表时，数格子里列出来的那张），where 是格子只列其中哪些行；
   * head 为真是格子里还有全市场的数。
   */
  | { kind: 'stocks'; count: string; where?: (row: DatasetRow) => boolean; head?: true }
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
  'cn-auction-hold': { kind: 'stocks', count: 'cn.prevLimitUp' },
  'cn-auction': { kind: 'stocks', count: 'cn.auction' },
  'cn-popularity': { kind: 'stocks', count: 'cn.hotStocks' },
  'cn-ladder-groups': { kind: 'stocks', count: 'cn.ladder', head: true },
  'cn-ladder-replay': { kind: 'stocks', count: 'cn.ladder' },
  'cn-limit-up-feed': { kind: 'stocks', count: 'cn.limitUpReasons' },
  'cn-dragon-tiger': { kind: 'stocks', count: 'cn.dragonTigerStocks' },
  'cn-resealed': { kind: 'stocks', count: 'cn.limitUp', where: (row) => Number(row.breaks) > 0 },
  'cn-broken-drop': { kind: 'stocks', count: 'cn.broken' },
  'cn-near-limit': { kind: 'stocks', count: 'cn.nearLimit' },
  'cn-speed-up': { kind: 'stocks', count: 'cn.changes' },
  'cn-speed-down': { kind: 'stocks', count: 'cn.changes' },
  'cn-market-changes': { kind: 'stocks', count: 'cn.changes' },
  'cn-next-seal': { kind: 'stocks', count: 'cn.limitUpReasons' },
  'cn-theme-lanes': { kind: 'stocks', count: 'cn.limitUpReasons' },
  'cn-seal-outcome': { kind: 'stocks', count: 'cn.prevLimitUp' },
  'cn-limit-up-list': { kind: 'stocks', count: 'cn.ladder' },
  'cn-theme-rotation': { kind: 'themes', dataset: 'cn.themeMatrix', field: 'theme' },
  'cn-themes': { kind: 'themes', dataset: 'cn.themes', field: 'theme' },
  'cn-board-rank': { kind: 'themes', dataset: 'cn.boards', field: 'name' },
  'cn-fund-flow': { kind: 'themes', dataset: 'cn.fundFlow', field: 'name' },
  'cn-money-shift': { kind: 'themes', dataset: 'cn.boardFlowTrail', field: 'name' },
  'cn-board-quadrant': { kind: 'themes', dataset: 'cn.boardRankRotation', field: 'member' },
  'cn-market-strip': { kind: 'none', why: 'market' },
  'cn-breadth-distribution': { kind: 'none', why: 'market' },
  'cn-close-compare': { kind: 'none', why: 'market' },
  'cn-market-breadth': { kind: 'none', why: 'market' },
  'cn-daily-digest': { kind: 'none', why: 'market' },
  'cn-morning-brief': { kind: 'none', why: 'other' },
  'cn-overseas': { kind: 'none', why: 'other' },
  'cn-indices': { kind: 'none', why: 'other' },
  'cn-news': { kind: 'none', why: 'other' },
  'cn-intraday': { kind: 'none', why: 'other' },
  'cn-recap': { kind: 'none', why: 'other' },
  'cn-dragon-tiger-seats': { kind: 'none', why: 'other' },
  'cn-next-day': { kind: 'none', why: 'other' },
  'cn-futures-oi': { kind: 'none', why: 'other' },
}

const OTHER: ThemeLink = { kind: 'none', why: 'other' }
export const themeLinkOf = (tool: string): ThemeLink => THEME_LINKS[tool] ?? OTHER

/** 一次 query 的筛行：rows 按现在选中的题材筛，close 在 query 销毁时调。 */
export type RowFilter = {
  rows: (rows: DatasetRow[]) => DatasetRow[]
  close: () => void
}
/** query 开一条：dataset 是哪张表，again 是「选中的变了，拿手上这份再筛一遍」。 */
export type OpenRowFilter = (dataset: string, again: () => void) => RowFilter

/** 一格的计数：total 是全部几只（或几行题材），kept 是选中题材的几只（或几行）；表还没到是 null。 */
export type ThemeCount = { total: number; kept: number } | null

const symbolOf = (row: DatasetRow): string => (typeof row.symbol === 'string' ? row.symbol : '')

/**
 * 连板梯队的行带着整档的合计（几只、几进几）：筛完按剩下的行重算，不然标题说 5 只、下面只有 1 行。
 * 进级数等于封住的只数时才能从行里数出来；有票封住了却不在昨天的名单里，这一档的进级写不出，留空。
 */
export function recountTiers(rows: readonly DatasetRow[], all: readonly DatasetRow[]): DatasetRow[] {
  const sealed = (list: readonly DatasetRow[], tier: unknown) =>
    list.filter((row) => row.tier === tier && row.status === 'sealed').length
  return rows.map((row) => {
    const count = sealed(rows, row.tier)
    const counted = row.tierPromoted !== null && row.tierPromoted === sealed(all, row.tier)
    return {
      ...row,
      tierCount: count,
      tierPromoted: counted ? count : null,
      tierCandidates: counted ? rows.filter((item) => item.tier === row.tier).length : null,
    }
  })
}

/** 一格一个：把选中的题材交给这一格的每次 query，并数出这格几只里几只。 */
export function createThemeFilter(link: ThemeLink) {
  let focus: ThemeFocus = { status: 'none' }
  const tables = new Map<object, { dataset: string; again: () => void; rows: readonly DatasetRow[] | null }>()
  const listeners = new Set<() => void>()
  let count: ThemeCount = null

  const keep = (row: DatasetRow): boolean => {
    const symbol = symbolOf(row)
    return symbol === '' || focus.status !== 'ready' || focus.members.has(symbol)
  }
  const recount = () => {
    const next = countNow()
    if (next?.total === count?.total && next?.kept === count?.kept) return
    count = next
    for (const listener of listeners) listener()
  }
  function countNow(): ThemeCount {
    if (link.kind === 'none') return null
    const wanted = link.kind === 'stocks' ? link.count : link.dataset
    const rows = [...tables.values()].flatMap((table) =>
      table.rows && (wanted === ANY || table.dataset === wanted) ? [table.rows] : [],
    )
    if (rows.length === 0) return null
    if (link.kind === 'themes') {
      const names = new Set(rows.flat().map((row) => String(row[link.field] ?? '')))
      const picked = focus.status === 'none' ? '' : focus.name
      return { total: names.size, kept: [...names].filter((name) => sameTheme(name, picked)).length }
    }
    // 同一只票在表里可以有几行（异动一次一行），数的是几只。
    const listed = rows.flat().filter(link.where ?? (() => true))
    const symbols = new Set(listed.map(symbolOf).filter(Boolean))
    const members = focus.status === 'ready' ? focus.members : null
    return {
      total: symbols.size,
      kept: members ? [...symbols].filter((item) => members.has(item)).length : symbols.size,
    }
  }

  const open: OpenRowFilter = (dataset, again) => {
    const key = {}
    tables.set(key, { dataset, again, rows: null })
    return {
      rows: (rows) => {
        tables.set(key, { dataset, again, rows })
        // query 在渲染期间也会往外写：计数晚一个微任务报，不在别的组件渲染到一半时改这一格的状态。
        queueMicrotask(recount)
        if (link.kind !== 'stocks' || focus.status !== 'ready') return rows
        const kept = rows.filter(keep)
        return registerSources(dataset === 'cn.ladder' ? recountTiers(kept, rows) : kept, sourcesOf(rows))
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
    /** 选中的题材变了（或名单跟着数据重算了）：手上的表再筛一遍，不重新取。 */
    set: (next: ThemeFocus) => {
      if (next === focus) return
      focus = next
      if (link.kind === 'stocks') for (const table of tables.values()) if (table.rows) table.again()
      recount()
    },
  }
}
