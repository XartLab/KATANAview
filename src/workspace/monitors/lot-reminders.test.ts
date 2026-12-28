// SPDX-License-Identifier: AGPL-3.0-only
import { applyAlertAction, decodeAlerts, lotReminderPlan, type AlertAction, type AlertBook } from '@katanaview/alerts'
import { createStore } from '@tanstack/react-store'
import { describe, expect, it } from 'vite-plus/test'
import { lotsAbsent } from '../../connections/service/lots-absent'
import { followLotReminders } from './lot-reminders'

// 持仓提醒跟着台账停（#3067）：台账、交易账户镜像、告警镜像三样都齐了才对；批次卖完发一次 endLots，标过的不再发。

const plan = lotReminderPlan({
  lot: { account: 'acc', trade: 'b1', symbol: '600519.XSHG', cost: '10', buyDay: '2026-09-28' },
  tick: 0.01,
  targetPct: 10,
  stopPct: 5,
  due: null,
  leadDays: 1,
  tradingDays: ['2026-09-28'],
})
const withLot: AlertBook = applyAlertAction(
  decodeAlerts(null),
  { type: 'setLot', account: 'acc', trade: 'b1', symbol: '600519.XSHG', drafts: plan.ok ? plan.drafts : [] },
  0,
  () => String(Math.random()),
).book

/** mirrored：acc 是服务推来的账户（模拟盘、交易所）；否则是本机的手工账户。 */
function rig({ mirrored = false, foreign = false } = {}) {
  let held = true
  let present = true
  let price = '10'
  let time = Date.parse('2026-09-28T02:00:00Z')
  let average = false
  const ledger = {
    isMirroredAccount: (id: string) => mirrored && present && id === 'acc',
    store: createStore({ status: 'loading' as string, version: 0 }),
    // query 是有展示上限（1000 条）的读口：这里假装它截断成空，只有 queryAll 给全量（#3078）。
    query: () => [],
    queryAll: (request: { kind: string }) =>
      request.kind === 'trades'
        ? present && !foreign
          ? [{ id: 'b1', accountId: 'acc' }]
          : []
        : request.kind === 'accounts'
          ? present
            ? [{ id: 'acc', costMethod: average ? 'average' : 'fifo' }]
            : []
          : present && !foreign
            ? [
                {
                  accountId: 'acc',
                  instrument: '600519.XSHG',
                  lots: held ? [{ id: average ? 'average' : 'b1', price, time }] : [],
                },
              ]
            : [],
  }
  const execution = { store: createStore({ connected: true, ledgerSynced: false }) }
  const mirror = { store: createStore({ link: 'pending' as string, book: withLot }) }
  const sent: AlertAction[] = []
  const stop = followLotReminders({
    ledger: ledger as never,
    execution: execution as never,
    mirror: mirror as never,
    act: async (action) => {
      sent.push(action)
      if (action.type === 'endLots')
        mirror.store.setState((state) => ({ ...state, book: applyAlertAction(state.book, action, 0, () => 'x').book }))
      return { ok: true }
    },
  })
  return {
    sent,
    stop,
    /** 成本改过（用户改了成交价：除权除息后手工调整）、账户改成均价记账。 */
    adjust: (change: { price?: string; average?: boolean; time?: number }) => {
      price = change.price ?? price
      time = change.time ?? time
      average = change.average ?? average
      ledger.store.setState((state) => ({ ...state, version: state.version + 1 }))
    },
    sell: () => {
      held = false
      ledger.store.setState((state) => ({ ...state, version: state.version + 1 }))
    },
    ready: () => {
      ledger.store.setState((state) => ({ ...state, status: 'ready' }))
      execution.store.setState((state) => ({ ...state, ledgerSynced: true }))
      mirror.store.setState((state) => ({ ...state, link: 'online' }))
    },
    /** 账户整个不在台账里（服务的账户还没推来，或删了）。 */
    drop: () => {
      present = false
      ledger.store.setState((state) => ({ ...state, version: state.version + 1 }))
    },
    disconnect: () => execution.store.setState(() => ({ connected: false, ledgerSynced: false })),
    /** 告警镜像读到了、交易账户首推也到了，只有台账还在读。 */
    othersReady: () => {
      execution.store.setState((state) => ({ ...state, ledgerSynced: true }))
      mirror.store.setState((state) => ({ ...state, link: 'online' }))
    },
  }
}

const flush = () => new Promise((resolve) => setTimeout(resolve, 0))

describe('持仓提醒跟着台账停', () => {
  it('台账还没读好时不动（启动时批次还没出来，不能当成卖完）', async () => {
    const { sent, sell, othersReady } = rig()
    othersReady()
    sell()
    await flush()
    expect(sent).toEqual([])
  })

  it('交易链路还没连上（首推没开始）：服务的账户还没推来，不当删了（#3078）', async () => {
    const { sent, ready, disconnect, drop } = rig({ mirrored: true })
    ready()
    disconnect()
    drop()
    await flush()
    expect(sent).toEqual([])
  })

  it('服务的账户重推中（ledgerSynced 是 false）：批次缺了不当卖完（#3078）', async () => {
    const { sent, ready, disconnect, sell } = rig({ mirrored: true })
    ready()
    disconnect()
    sell()
    await flush()
    expect(sent).toEqual([])
  })

  it('本机的手工账户不等交易链路：台账读好了就是全的，卖完就停', async () => {
    const { sent, ready, disconnect, sell } = rig()
    ready()
    disconnect()
    sell()
    await flush()
    expect(sent).toEqual([{ type: 'endLots', lots: [{ account: 'acc', trade: 'b1', reason: 'soldOut' }] }])
  })

  it('台账很大、有上限的 query 截断了也不当卖完：读的是不限条数的全量（#3078）', async () => {
    const { sent, ready } = rig()
    ready()
    await flush()
    expect(sent).toEqual([])
  })

  it.each([{ price: '8.5' }, { average: true }, { time: Date.parse('2026-09-24T02:00:00Z') }])(
    '批次还持有但对不上了（%o）：停下写 changed，不写成卖完',
    async (change) => {
      const { sent, ready, adjust } = rig()
      ready()
      await flush()
      adjust(change)
      await flush()
      expect(sent).toEqual([{ type: 'endLots', lots: [{ account: 'acc', trade: 'b1', reason: 'changed' }] }])
    },
  )

  it('批次卖完：发一次 endLots 写明卖完了；之后不再发', async () => {
    const { sent, sell, ready, stop } = rig()
    ready()
    await flush()
    expect(sent).toEqual([])
    sell()
    await flush()
    expect(sent).toEqual([{ type: 'endLots', lots: [{ account: 'acc', trade: 'b1', reason: 'soldOut' }] }])
    sell()
    await flush()
    expect(sent).toHaveLength(1)
    stop()
  })

  it.each([{}, { drop: true }])(
    '另一个浏览器的台账里没有这笔买入（%o）：提醒不停，记下缺了',
    async ({ drop: gone }) => {
      const other = rig({ foreign: true })
      other.ready()
      if (gone) other.drop()
      await flush()
      expect(other.sent).toEqual([])
      expect([...lotsAbsent.state.keys]).toEqual(['acc\nb1'])
      other.stop()
      expect([...lotsAbsent.state.keys]).toEqual([])
    },
  )
})
