// SPDX-License-Identifier: AGPL-3.0-only
import { canon, dec, ZERO } from '@katanaview/ledger'
import type { ReconcileState, StructureBar } from './reconcile-model'

// 盈亏结构图的版面（#1952）：每根柱子在竖直方向上从哪到哪（占整幅高度的百分比，0 在顶上）。纯函数。
// 瀑布那几根（按下单价、滑点、手续费、资金费、到手）一级接一级；浮动盈亏、没对上各自从 0 起。

export type Column = {
  id: StructureBar['id'] | 'mismatch' | 'actual'
  /** 柱子画在哪：顶上百分比与高度百分比；不画（空态）是 null。 */
  box: { top: number; height: number } | null
  /** 带符号的数；没有是 null。 */
  value: string | null
  tone: 'total' | 'gain' | 'cost' | 'hatch' | 'none'
  note: 'no-arrival' | 'not-implemented' | null
}

/** 柱子最矮多少百分比：差额比别的小几个数量级时也要看得见（点得到），不然「没对上」那根会画成一条线。 */
const MIN_HEIGHT = 4

export function layoutColumns(bars: readonly StructureBar[], state: ReconcileState): Column[] {
  const levels: number[] = [0]
  const plain: { id: Column['id']; from: number; to: number; value: string | null; tone: Column['tone'] }[] = []
  let level = ZERO
  // 按下单价画出来才一级接一级；它没有（外部下单没有下单价，不倒推），各步骤各自从 0 起
  const chained = bars.some((bar) => bar.id === 'arrival' && bar.kind === 'total')
  const mismatch = state.kind === 'diff' ? dec(state.amount ?? '0') : null
  const out: (Column | { pending: (typeof plain)[number] })[] = []
  for (const bar of bars) {
    if (bar.kind === 'unavailable') {
      out.push({ id: bar.id, box: null, value: null, tone: 'none', note: bar.reason })
    } else if (bar.kind === 'floating') {
      const value = bar.value === null ? null : dec(bar.value)
      if (value === null) out.push({ id: 'floating', box: null, value: null, tone: 'none', note: null })
      else {
        levels.push(value.toNumber())
        out.push({
          pending: {
            id: 'floating',
            from: 0,
            to: value.toNumber(),
            value: bar.value!,
            tone: value.lt(0) ? 'cost' : 'gain',
          },
        })
      }
    } else if (bar.kind === 'total') {
      const value = dec(bar.value)
      level = value
      levels.push(value.toNumber())
      const tone = bar.id === 'arrival' ? 'total' : value.lt(0) ? 'cost' : 'gain'
      out.push({ pending: { id: bar.id, from: 0, to: value.toNumber(), value: bar.value, tone } })
    } else {
      const value = dec(bar.value)
      const from = chained ? level : ZERO
      level = from.plus(value)
      levels.push(level.toNumber())
      out.push({
        pending: {
          id: bar.id,
          from: from.toNumber(),
          to: level.toNumber(),
          value: bar.value,
          tone: value.lt(0) ? 'cost' : 'gain',
        },
      })
    }
  }
  if (mismatch) {
    levels.push(mismatch.toNumber())
    out.push({
      pending: {
        id: 'mismatch',
        from: 0,
        to: mismatch.toNumber(),
        value: state.kind === 'diff' && state.amount !== null ? canon(mismatch) : null,
        tone: 'hatch',
      },
    })
  } else
    out.push({ id: 'mismatch', box: null, value: null, tone: state.kind === 'diff' ? 'hatch' : 'none', note: null })
  out.push({ id: 'actual', box: null, value: null, tone: 'none', note: 'not-implemented' })

  const hi = Math.max(...levels)
  const lo = Math.min(...levels)
  const span = hi - lo || 1
  return out.map((entry) => {
    if (!('pending' in entry)) return entry
    const { id, from, to, value, tone } = entry.pending
    const top = ((hi - Math.max(from, to)) / span) * 100
    const height = Math.max(MIN_HEIGHT, (Math.abs(to - from) / span) * 100)
    return { id, box: { top: Math.min(top, 100 - height), height }, value, tone, note: null }
  })
}
