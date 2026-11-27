// SPDX-License-Identifier: AGPL-3.0-only
import { t } from '@lingui/core/macro'

// 下单面板没有能下单的账户时，「连接交易账户」这个入口现在能不能走通（#1667）。
// 账户都来自本机服务里的网关：服务没连上就连不了；连上了，网关装配了哪些场所就能开 / 连哪些账户——
// 模拟盘场所（source 'paper'，用实时行情在本机撮合，不依赖账户通道）和交易所场所（OKX、QMT、Alpaca 的模拟盘……）；
// 回放场所（'replay'）不算：回放账户走「开始回放」，不经连接窗。

export type TradeEntry =
  | { open: true; paper: boolean; exchange: boolean }
  | {
      open: false
      /** 禁用「连接交易账户」时写给人看的原因。 */
      reason: string
    }

export function tradeEntry(
  connected: boolean,
  venues: readonly { source: string }[],
  storage: 'ok' | 'unreadable' | 'disabled' = 'ok',
): TradeEntry {
  if (!connected) return { open: false, reason: t`本机服务没连上，连不了交易账户：账户都来自本机服务。` }
  if (storage === 'disabled')
    return { open: false, reason: t`别的本机服务进程占着交易的数据目录，这个进程没有启用交易。` }
  const paper = venues.some((venue) => venue.source === 'paper')
  const exchange = venues.some((venue) => venue.source !== 'paper' && venue.source !== 'replay')
  if (!paper && !exchange)
    return { open: false, reason: t`这个本机服务没有装配可下单的账户：没有模拟盘，也没有交易所模拟盘。` }
  return { open: true, paper, exchange }
}

/** 入口能走通时，写一句它解锁什么。 */
export function tradeEntryText(entry: Extract<TradeEntry, { open: true }>): string {
  if (entry.paper && entry.exchange)
    return t`连接窗里可以开模拟盘账户（用实时行情练手，不用真钱），或连接交易所的模拟盘账户；有了账户就能在这里下单。`
  if (entry.paper) return t`连接窗里可以开模拟盘账户（用实时行情练手，不用真钱）；有了账户就能在这里下单。`
  return t`连接窗里可以连接交易所的模拟盘账户；连上后就能在这里下单。`
}
