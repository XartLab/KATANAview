// SPDX-License-Identifier: AGPL-3.0-only
import { msg } from '@lingui/core/macro'
import { dec, parseDec, type AccountSource, type Dec, type Side } from '@katanaview/ledger'
import type { PanelHost } from '../host'
import type { FieldSpec, PanelContext } from '../types'

// 下单要不要先确认，全应用只有这一条规则（用户 2026-12-18：「要直接交易，也少下错单」）：个人偏好里的「超过这个名义价值要确认」。
// 空着 = 不确认（默认），只有一个例外：实盘账户的新单和反手一律先确认（#3625）。填了，名义价值超过它的单先弹确认框。
// 图上下单与拖动、盘口点击与快捷交易、平仓反手、下单面板都按它，改的是同一个。

/** 设置页里的那一项（全局偏好，不存进面板配置）。tab 是各面板自己放它的那一页。 */
export const confirmAboveField = (tab: string): FieldSpec => ({
  key: 'confirmAbove',
  label: msg`超过这个名义价值要确认`,
  tab,
  type: 'text',
  default: '',
  maxLength: 24,
  placeholder: msg`空着不确认`,
  pref: 'confirmAbove',
  tip: msg({
    message:
      '按账户币种的名义价值（价 × 数量）。空着是直接下单（实盘账户的新单和反手仍先确认）；填 1000，超过 1000 的单先弹确认框。图、盘口、仓位表、下单面板共用这一项。',
    context: 'tooltip',
  }),
})

/** 设置页里的「原生随单止盈止损」（全局偏好，默认开）：挂单没成交时给它加止盈止损，交易所能随单挂就撤了重挂带上，不由网关代管。 */
export const nativeBracketAttachField = (tab: string): FieldSpec => ({
  key: 'nativeBracketAttach',
  label: msg`原生随单止盈止损`,
  tab,
  type: 'bool',
  default: true,
  pref: 'nativeBracketAttach',
  hint: msg`给还没成交的挂单加止盈止损时，撤了重挂、止盈止损随单发给交易所`,
  tip: msg({
    message:
      '开着：交易所（OKX）支持随单止盈止损、这张挂单一手没成交、也没挂过止盈止损时，撤了它带止盈止损重新挂（排队位置丢失）。关着或不满足条件：由网关代管，入场单成交后才把止盈止损发出去，成交到发出之间有一次往返没有保护。',
    context: 'tooltip',
  }),
})

/**
 * 要不要弹确认框：门槛空着或不是正数就不弹；设了门槛而名义价值算不出（缺价）时弹：宁可多问一次，不让大单悄悄过去。
 */
export function confirmNeeded(threshold: unknown, notional: Dec | null): boolean {
  const limit = typeof threshold === 'string' ? parseDec(threshold.trim()) : null
  if (!limit || limit.lte(0)) return false
  return notional === null || notional.gt(limit)
}

/**
 * source 给下单账户的来源：实盘没设门槛时每张新单都弹；设了就按门槛。
 * 必填，免得新的下单入口漏传：平仓、只减仓、改单、止盈止损这些不加确认的，明写 undefined。
 */
export function needsConfirm(
  host: Pick<PanelHost, 'store'>,
  notional: Dec | null,
  source: AccountSource | undefined,
): boolean {
  const threshold = host.store.get().prefs.confirmAbove
  return (source === 'live' && !parseDec(String(threshold ?? '').trim())?.gt(0)) || confirmNeeded(threshold, notional)
}

/** 数量 × 价；任一缺了是 null（不猜）。 */
export function notionalOf(qty: string | null | undefined, price: string | number | null | undefined): Dec | null {
  const quantity = qty === null || qty === undefined ? null : parseDec(String(qty).trim())
  const unit = price === null || price === undefined ? null : parseDec(String(price).trim())
  return quantity && unit ? quantity.abs().times(unit.abs()) : null
}

/** 一个账户在一个品种上的持仓名义价值（数量 × 最新价，没有最新价用均价）；没有持仓是 0。times 是反手的两倍。 */
export function positionNotional(
  host: Pick<PanelHost, 'execution'>,
  accountId: string,
  instrument: string,
  times = 1,
  /** 只算其中一份（OKX 的全仓 / 逐仓、方向腿）；不给是几份的合计。 */
  only?: { mode?: 'cross' | 'isolated'; leg: string },
): Dec | null {
  let total = dec('0')
  for (const row of host.execution.positions(accountId)) {
    if (row.instrument !== instrument || dec(row.qty).isZero()) continue
    if (only?.mode && (row.mode !== only.mode || row.leg !== only.leg)) continue
    const notional = notionalOf(row.qty, row.last ?? row.avgPrice)
    if (!notional) return null
    total = total.plus(notional.abs().times(times))
  }
  return total
}

/** 几条仓位一起平 / 反手的名义价值合计；有一条算不出就是 null。 */
export function legsNotional(
  host: Pick<PanelHost, 'execution'>,
  legs: readonly { accountId: string; instrument: string; leg: string; mode?: 'cross' | 'isolated' }[],
  times = 1,
): Dec | null {
  let total = dec('0')
  for (const leg of legs) {
    const one = positionNotional(host, leg.accountId, leg.instrument, times, leg)
    if (one === null) return null
    total = total.plus(one)
  }
  return total
}

/** 要用户点头的一次动作：run 是点「确认」后做的事，cancel 是取消 / 关框时做的事（拖线要滑回原处）。 */
export type ConfirmRequest = {
  side: Side
  title: string
  lines: string[]
  run: () => void
  cancel?: () => void
}

/** 名义价值没超过门槛直接做；超过就开面板自己的 orderConfirm 对话框（图表注册了它）。 */
export function confirmThen(
  host: Pick<PanelHost, 'store'>,
  ctx: Pick<PanelContext, 'openPanelDialog'>,
  notional: Dec | null,
  request: ConfirmRequest,
  source: AccountSource | undefined,
): void {
  if (!needsConfirm(host, notional, source)) return request.run()
  ctx.openPanelDialog('orderConfirm', request)
}
