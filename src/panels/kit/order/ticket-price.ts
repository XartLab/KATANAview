// SPDX-License-Identifier: AGPL-3.0-only
import type { LinkGroup } from '../../../ui/Led'

/** 图上点选的报价只属于当前窗口内的一个票据，不进入模板、存档、交易命令或跨窗口广播。 */
export type TicketPrice = { accountId: string; instrument: string; price: string; group: LinkGroup | null }

export function createTicketPriceInbox() {
  // 新面板可能还在加载品种目录。只保留最后一次选价，等目标票据挂载，避免依赖定时器。
  let pending: { widget: string; quote: TicketPrice; valid: () => boolean } | null = null
  const receivers = new Map<string, (quote: TicketPrice) => void>()
  const dispatch = () => {
    if (!pending) return
    const receive = receivers.get(pending.widget)
    if (!receive) return
    const { quote, valid } = pending
    pending = null
    if (valid()) receive(quote)
  }
  return {
    send(widget: string, quote: TicketPrice, valid: () => boolean) {
      pending = { widget, quote, valid }
      dispatch()
    },
    prune() {
      if (pending && !pending.valid()) pending = null
    },
    subscribe(widget: string, receive: (quote: TicketPrice) => void) {
      receivers.set(widget, receive)
      dispatch()
      return () => {
        if (receivers.get(widget) === receive) receivers.delete(widget)
      }
    },
  }
}
