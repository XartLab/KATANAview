// SPDX-License-Identifier: AGPL-3.0-only
import type { DatasetRow } from '@katanaview/market/wire/dataset'
import { t } from '@lingui/core/macro'
import type { OpenRowWatch } from '../../analysis/theme-link'
import { cnAmountText } from '../../analysis/format'

// 看板格子右上角的一句结论（#3124）：不用看表就知道这一格说了什么。数从这一格自己取到的表里来，不另取；没有合适的一句就不写。
// 工具正文第一行已经写着结论的（连板回放、题材龙头、打板盈亏……）不在这里再写一遍。

type Tables = ReadonlyMap<string, readonly DatasetRow[]>

const num = (value: unknown): number | null => (typeof value === 'number' && Number.isFinite(value) ? value : null)
const upDown = (rows: readonly DatasetRow[] | undefined): string | null => {
  const changes = (rows ?? []).flatMap((row) => num(row.changePercent) ?? [])
  if (changes.length === 0) return null
  const up = changes.filter((value) => value > 0).length
  const down = changes.filter((value) => value < 0).length
  return t`${up} 涨 ${down} 跌`
}
const top = (rows: readonly DatasetRow[] | undefined, by: string): DatasetRow | undefined =>
  [...(rows ?? [])].sort((a, b) => (num(b[by]) ?? -Infinity) - (num(a[by]) ?? -Infinity))[0]

const ANSWERS: Readonly<Record<string, (tables: Tables) => string | null>> = {
  'cn-themes': (tables) => {
    const best = top(tables.get('cn.themes'), 'count')
    return best ? t`${String(best.theme)} ${num(best.count) ?? 0} 只` : null
  },
  'cn-ladder-groups': (tables) => {
    const rows = tables.get('cn.ladder')
    if (!rows?.length) return null
    const again = rows.filter((row) => row.status === 'sealed' && (num(row.tier) ?? 0) > 1).length
    return t`${again} 只两板以上`
  },
  'cn-limit-up-list': (tables) => {
    const sealed = tables.get('cn.ladder')?.filter((row) => row.status === 'sealed').length
    return sealed === undefined ? null : t`封住 ${sealed} 只，炸板 ${tables.get('cn.broken')?.length ?? 0} 只`
  },
  'cn-broken-drop': (tables) => {
    const rows = tables.get('cn.broken')
    return rows ? t`${rows.length} 只没封回去` : null
  },
  'cn-limit-pools': (tables) => {
    const rows = [...tables.values()][0]
    return rows ? t`${rows.length} 只` : null
  },
  'cn-resealed': (tables) => {
    const rows = tables.get('cn.limitUp')
    return rows ? t`${rows.filter((row) => (num(row.breaks) ?? 0) > 0).length} 只` : null
  },
  'cn-market-changes': (tables) => {
    const rows = tables.get('cn.changes')
    return rows?.length ? t`${rows.length} 条` : null
  },
  'cn-overseas': (tables) => upDown(tables.get('cn.overseas')),
  'cn-indices': (tables) => upDown(tables.get('cn.indices')),
  'cn-board-rank': (tables) => {
    const best = top(tables.get('cn.boards'), 'changePercent')
    return best ? t`${String(best.name)}领涨` : null
  },
  'cn-dragon-tiger': (tables) => {
    const rows = tables.get('cn.dragonTigerStocks')
    if (!rows?.length) return null
    const net = rows.reduce((sum, row) => sum + (num(row.institutionNet) ?? 0), 0)
    if (net === 0) return t`上榜 ${rows.length} 只`
    return net > 0 ? t`机构净买 ${cnAmountText(net)}` : t`机构净卖 ${cnAmountText(-net)}`
  },
}

/** 取到了表，但说的就是「这天没有」：往日的封板盘口每一行都写着往日没存，涨停池的封单额也一个没有。 */
const BLANK: Readonly<Record<string, (tables: Tables) => boolean>> = {
  'cn-seal-book': (tables) => {
    const rows = tables.get('cn.seals')
    return (
      (rows?.length ?? 0) > 0 &&
      rows!.every(
        (row) => row.status === 'pending' && row.reason === 'historical' && typeof row.poolSealAmount !== 'number',
      )
    )
  },
}

/** 取到的这几张表说的就是「这天没有」。 */
export const isBlank = (tool: string, tables: Tables): boolean => BLANK[tool]?.(tables) ?? false

/** 这一格少了哪张表就没得看：别的几张取到了也只是配料，那天没存这一张就算这天没有。 */
export const MAIN_TABLE: Readonly<Record<string, string>> = {
  'cn-money-shift': 'cn.boardFlowTrail',
  'cn-board-rotation': 'cn.boardIntraday',
}

export type TileAnswer = {
  open: OpenRowWatch
  text: () => string | null
  /** 这一格这天没有可看的数（BLANK）。 */
  blank: () => boolean
  subscribe: (listener: () => void) => () => void
}

/** 一格一个：记着这一格各张表最新的行，算出那句话。工具没有要写的就是 null。 */
export function createTileAnswer(tool: string): TileAnswer | null {
  const answer = ANSWERS[tool]
  const empty = BLANK[tool] !== undefined
  if (!answer && !empty) return null
  const tables = new Map<string, readonly DatasetRow[]>()
  const listeners = new Set<() => void>()
  let text: string | null = null
  let blank = false
  const settle = () =>
    queueMicrotask(() => {
      const next = answer?.(tables) ?? null
      const none = isBlank(tool, tables)
      if (next === text && none === blank) return
      text = next
      blank = none
      for (const listener of listeners) listener()
    })
  return {
    open: (dataset) => ({
      rows: (rows) => {
        tables.set(dataset, rows)
        settle()
      },
      close: () => {
        tables.delete(dataset)
        settle()
      },
    }),
    text: () => text,
    blank: () => blank,
    subscribe: (listener) => {
      listeners.add(listener)
      return () => void listeners.delete(listener)
    },
  }
}

/** 同一次 query 要报给几处（题材的记数、右上角那句）。 */
export function openAll(...watches: readonly (OpenRowWatch | undefined)[]): OpenRowWatch | undefined {
  const wanted = watches.filter((watch) => watch !== undefined)
  if (wanted.length === 0) return undefined
  if (wanted.length === 1) return wanted[0]
  return (dataset) => {
    const opened = wanted.map((watch) => watch(dataset))
    return {
      rows: (rows) => {
        for (const item of opened) item.rows(rows)
      },
      close: () => {
        for (const item of opened) item.close()
      },
    }
  }
}
