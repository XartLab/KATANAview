// SPDX-License-Identifier: AGPL-3.0-only
import { t } from '@lingui/core/macro'
import { isCnVenue } from '@katanaview/market/catalog'

// A 股不做手动交易（用户 2026-11-27，#2396）：下单面板、盘口交易条、图上买卖条、「+」菜单、拖线改价、仓位的平仓与反手都不出入口，换成这一行字。
// 真正拦下单的是服务里的执行网关（packages/execution 的 manualBlockOf，入口一处，window.katana 与 MCP 的下单同样被拒）；
// 界面这一份只管不摆出点了也没用的按钮，场所表与网关那一份由 packages/service/src/trading/manual-block.test.ts 守着不漂。

/** 品种 id「代码.场所」里点后面那段。 */
const venueOf = (instrument: string): string | null => {
  const dot = instrument.lastIndexOf('.')
  return dot > 0 ? instrument.slice(dot + 1) : null
}

/** 这个品种不收手动单：是 A 股（沪、深、北）。 */
export function manualTradingBlocked(instrument: string | null | undefined): boolean {
  const venue = instrument ? venueOf(instrument) : null
  return venue !== null && isCnVenue(venue)
}

/** 界面上写的那一行（跟网关拒单的原因同一句话的头）。 */
export const manualTradingText = (): string => t`A 股暂不支持手动交易`

/** 这个品种要写的那一行：A 股的品种给原因，别的是 null。 */
export function manualTradingNote(instrument: string | null | undefined): string | null {
  return manualTradingBlocked(instrument) ? manualTradingText() : null
}

/** 不收手动单时的补充说明（下单面板里写在那一行下面）。 */
export function manualTradingDetail(): string {
  return t`A 股在这里看行情、盘面与回放，不下单；自动策略经 QMT 的执行与回报照常显示。`
}
