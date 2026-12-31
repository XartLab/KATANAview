// SPDX-License-Identifier: AGPL-3.0-only
import { canon, dec, parseDec, ZERO } from '@katanaview/ledger'
import { done, type ExecutionRow } from './execution-monitor'
import type { childTimeline } from './execution-latency'

function stamp(at: number | undefined): at is number {
  return at !== undefined && Number.isSafeInteger(at) && at >= 0 && at <= 8640000000000000
}

// newSlice 在本机按手数对齐后写入 size，并记录完整周期的起止时刻。
// 固定片数只能由这份计划给出，不能从子单数、成交数或场所的平均单量推算。
function fixedPlan({ order }: ExecutionRow) {
  const run = order.localTwap?.run
  const interval = order.twapIntervalMs
  if (!run || run.method.kind !== 'twap' || !interval || !stamp(run.startedAt) || !stamp(run.endsAt)) return null
  const count = (run.endsAt - run.startedAt) / interval
  const size = parseDec(run.method.szLimit),
    qty = parseDec(order.quantity)
  if (!size?.gt(0) || !qty?.gte(size) || !Number.isSafeInteger(count) || count < 1) return null
  const tail = qty.minus(size.times(count - 1))
  if (!tail.gt(0) || tail.gt(size)) return null
  return { count, size: canon(size), tail: canon(tail), start: run.startedAt, end: run.endsAt, interval }
}

export function sliceAudit(row: ExecutionRow, now: number | undefined) {
  const local = row.order.localTwap
  if (!local || local.run.method.kind !== 'twap') return null
  const { run } = local
  const plan = fixedPlan(row)
  const interval = row.order.twapIntervalMs
  const pieces = [...(run.completed ?? []), ...(run.piece ? [run.piece] : [])]
  let conflict = !!row.conflict
  let recorded = ZERO
  let previous = 0,
    gapCount = 0,
    timed = 0,
    lastAt: number | null = null
  const reports = pieces.map((piece, i) => {
    const { no, filledQty, qty } = piece
    const at = stamp(piece.openedAt) ? piece.openedAt : null
    const prior = pieces[i - 1]?.openedAt
    const filled = parseDec(filledQty)
    const expected = plan && no <= plan.count ? (no === plan.count ? plan.tail : plan.size) : null
    if (
      !Number.isSafeInteger(no) ||
      no <= previous ||
      (plan && no > plan.count) ||
      (piece.open && i !== pieces.length - 1) ||
      !parseDec(qty)?.gt(0) ||
      !filled?.gte(0) ||
      filled.gt(qty) ||
      (expected && !dec(qty).eq(expected)) ||
      (at !== null && lastAt !== null && at < lastAt)
    )
      conflict = true
    else recorded = recorded.plus(filled)
    const missingBefore = no - previous - 1
    gapCount += missingBefore
    previous = no
    if (at !== null) {
      timed++
      lastAt = at
    }
    // 缺片时不把跨片的时间差误报成相邻两次挂出的偏差。
    const gap = !missingBefore && at !== null && stamp(prior) && prior <= at ? at - prior : null
    const target = plan && expected ? plan.start + (no - 1) * plan.interval : null
    return {
      piece,
      at,
      missingBefore,
      gap,
      gapDelta: gap !== null && interval ? gap - interval : null,
      target,
      delay: target !== null && at !== null ? at - target : null,
    }
  })
  if (row.filled !== null && (recorded.gt(row.filled) || (!gapCount && pieces.length && !recorded.eq(row.filled))))
    conflict = true
  // 回放按账户存档时刻而不是现实时间。终态只截到真实终止事件，后续未到期片不计入等待。
  const ended = done(row.order)
  const clock = ended ? row.order.endTime : local.source === 'replay' ? local.replayAt : now
  const due =
    plan && stamp(clock) && clock >= plan.start && (lastAt === null || clock >= lastAt) && !conflict
      ? Math.min(plan.count, 1 + Math.floor((clock - plan.start) / plan.interval))
      : null
  const pending = due === null ? null : Math.max(0, due - previous)
  const next = plan && !conflict && !ended && previous < plan.count ? plan.start + previous * plan.interval : null
  const delay = next !== null && pending && stamp(clock) ? clock - next : null
  return {
    plan,
    interval,
    reports,
    conflict,
    ended,
    timed,
    due,
    pending,
    next,
    delay,
    archivedGaps: conflict ? null : gapCount,
    recorded: !conflict && pieces.length ? canon(recorded) : null,
    open: !ended && run.piece?.open ? run.piece.no : null,
    stalled: local.source === 'paper' && row.problem === 'stalled' && !ended,
  }
}

// 缺提交时间的子单仍算场所回报，不计入可核实的发单数；不从相邻时差猜漏发片数。
export function childPacing(timeline: ReturnType<typeof childTimeline>) {
  return {
    sent: timeline.filter((x) => x.at !== null).length,
    missingTime: timeline.filter((x) => x.at === null).length,
    delayed: timeline.filter((x) => x.gapDelta !== null && x.gapDelta > 0).length,
    stalled: timeline.filter((x) => x.row.problem === 'stalled').length,
  }
}
