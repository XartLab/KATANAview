// SPDX-License-Identifier: AGPL-3.0-only
import { plural } from '@lingui/core/macro'
import { useLingui } from '@lingui/react/macro'
import { formatMoneyAmount, type ReconcileRun } from '@katanaview/ledger'
import type { ReconcileState } from './reconcile-model'

// 顶上一行状态（产品稿「对账与盈亏结构」）：「跟 OKX 对上了」或「差 0.42 USDT · 1 笔没对上」。
// 下面一行写这条记录实际比的区间（UTC）：记录只比最近一段，所选时间窗比它长时，状态行不能整窗说对上了，只说比过的那段。

const utcDay = (time: number) => new Date(time).toISOString().slice(5, 10)

export function StatusLine({
  state,
  currency,
  venue,
  run,
  windowFrom,
}: {
  state: ReconcileState
  currency: string
  venue: string
  run: ReconcileRun | null
  /** 所选时间窗的起点（UTC 毫秒）。 */
  windowFrom: number
}) {
  const { t } = useLingui()
  const longer = run !== null && windowFrom < run.from
  const span = run ? t`${utcDay(run.from)} 至 ${utcDay(run.to)}` : ''
  let text: string
  if (state.kind === 'ok') text = longer ? t`✓ ${span} 这段跟 ${venue} 对上了` : t`✓ 跟 ${venue} 对上了`
  else if (state.kind === 'diff') {
    const count = plural(state.count, { other: '# 笔没对上' })
    text = state.amount === null ? count : t`差 ${formatMoneyAmount(state.amount, currency)} ${currency} · ${count}`
  } else if (state.kind === 'incomplete')
    text = t`${venue} 给的成交没覆盖这段时间，或有成交换算不了单位，没法说对没对上`
  else text = t`还没跟 ${venue} 对过账：连着账户、收到成交快照后会自动对一次`
  const notes: string[] = []
  if (run) notes.push(t`比了 ${span}（UTC）`)
  if (longer) notes.push(t`所选时间窗更长，更早的成交没比`)
  if (run?.diffs.some((diff) => diff.kind === 'missing' || diff.kind === 'extra'))
    notes.push(t`差额不含整笔多出或少了的成交`)
  return (
    <>
      <p className={`kc-rc-status is-${state.kind}`} role="status" data-state={state.kind}>
        {text}
      </p>
      {notes.length > 0 && <p className="kc-rc-range">{notes.join(' · ')}</p>}
    </>
  )
}
