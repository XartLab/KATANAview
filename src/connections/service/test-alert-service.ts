// SPDX-License-Identifier: AGPL-3.0-only
import {
  applyAlertAction,
  createWatch,
  decodeAlerts,
  findTriggers,
  recordAlerts,
  type AlertAction,
  type AlertBook,
} from '@katanaview/alerts'
import type { AlertsRead } from './monitor'

// 单测与面板测试里的假本机服务（告警这一半）：告警簿在这里，用 @katanaview/alerts 的同一份规则增删改，不起进程。
// 用法：把 act、read 换进 monitorClient（vi.spyOn(monitorClient, 'act').mockImplementation(fake.act)），down 设成 true 就是连不上。
// 它只替代服务那头的存取；服务里的判定、推送在 packages/service 自己的测试里测。

export function createFakeAlertService(now: () => number = Date.now) {
  let book: AlertBook = decodeAlerts(null)
  let rev = 0
  const tag = Math.random().toString(36).slice(2, 8)
  let ids = 0
  const watches = new Map<string, ReturnType<typeof createWatch>>()
  const service = {
    down: false,
    /** 服务没有行情源可盯的品种：建或恢复这样的告警回「没法判断」。 */
    unserved: new Set<string>(),
    get book() {
      return book
    },
    set(next: AlertBook) {
      book = next
      rev += 1
    },
    act: async (action: AlertAction) => {
      if (service.down) return { ok: false as const, error: 'offline' }
      const outcome = applyAlertAction(book, action, now(), () => `x-${(ids += 1)}`)
      if (outcome.result.ok && action.type === 'create' && service.unserved.has(action.symbol))
        return {
          ok: true as const,
          value: {
            ok: false,
            message: { id: 'service.alerts.noSource', message: '本机服务没有这个品种的行情源，没法判断' },
          },
        }
      if (outcome.book !== book) service.set(outcome.book)
      return { ok: true as const, value: outcome.result }
    },
    read: async (known: string | null): Promise<AlertsRead> => {
      if (service.down) return null
      if (known === `${tag}-${rev}`) return { kind: 'same' }
      return {
        kind: 'changed',
        view: { rev: `${tag}-${rev}`, at: now(), book, escalated: [], unjudged: [], faults: {} },
      }
    },
    /** 一笔成交：按服务那头的判定规则看有没有告警触发，触发了记进告警簿。 */
    trade(symbol: string, price: number) {
      let watch = watches.get(symbol)
      if (!watch) watches.set(symbol, (watch = createWatch()))
      const fired = findTriggers(book.alerts, symbol, watch, [{ time: now(), price }])
      if (fired.length > 0) service.set(recordAlerts(book, fired, [], () => `t-${(ids += 1)}`))
    },
  }
  return service
}
