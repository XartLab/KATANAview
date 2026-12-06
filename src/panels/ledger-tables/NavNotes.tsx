// SPDX-License-Identifier: AGPL-3.0-only
import { plural } from '@lingui/core/macro'
import { useLingui } from '@lingui/react/macro'
import type { DayClosesStatus } from './nav-view'

// 净值对基准下面的几行说明（#2710、#2728）：未定版的估算点、停牌按最近收盘、没价不估、盈亏币种跟账户不同不画、基准取不到的原因、没设初始资金（#2710）。
// 都是「图上为什么这样画」，不另起弹窗；一条一行。

export function NavNotes({
  provisional,
  lastLabel,
  asOfText,
  stale,
  missing,
  foreign,
  bench,
  fromFirst,
  noCash,
  lastMissing,
}: {
  provisional: { text: string } | null
  /** 估算点按什么价估（「回放最新价」「最新价」）。 */
  lastLabel: string
  asOfText: string
  stale: string[]
  missing: boolean
  /** 盈亏币种跟账户币种不同（币本位合约）：两个币种名；不是这种情况是 null。 */
  foreign: { pnl: string; account: string } | null
  bench: DayClosesStatus | null
  fromFirst: boolean
  noCash: boolean
  /** 当日估算点为什么没画（有仓位的品种缺价）。 */
  lastMissing: string | null
}) {
  const { t } = useLingui()
  const notes: string[] = []
  if (lastMissing) notes.push(lastMissing)
  if (provisional) notes.push(t`未定版：当日还没收盘，按${lastLabel}估 ${provisional.text}（${asOfText}），收盘后定版`)
  if (stale.length > 0)
    notes.push(
      t`${plural(stale.length, { other: '# 个交易日' })}没有收盘价（停牌：${stale.join(', ')}），按最近收盘价计`,
    )
  if (missing) notes.push(t`有持仓却还没有任何收盘价的日子，净值不估、曲线断开`)
  if (foreign)
    notes.push(
      t`这个品种的盈亏按 ${foreign.pnl} 计，跟账户币种 ${foreign.account} 不同、没有汇率换算，净值不画（不当成 0）`,
    )
  if (bench && bench.state === 'pending' && bench.reason !== 'loading')
    notes.push(
      bench.reason === 'offline'
        ? t`基准的数据源没连接，不画基准`
        : bench.reason === 'unknown'
          ? t`数据源里没有这个基准，不画基准`
          : t`基准没取到，不画基准`,
    )
  if (fromFirst) notes.push(t`起点之前没有基准收盘，基准从第一个定版日算起`)
  if (noCash) notes.push(t`没设初始资金：纵轴是累计净盈亏，没有收益率与基准`)
  if (notes.length === 0) return null
  return (
    <ul className="kc-nav-notes">
      {notes.map((note) => (
        <li key={note}>{note}</li>
      ))}
    </ul>
  )
}
