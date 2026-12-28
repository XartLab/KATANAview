// SPDX-License-Identifier: AGPL-3.0-only
import { lotsToEnd, type AlertAction } from '@katanaview/alerts'
import type { Account, Ledger, PositionRow, Trade } from '@katanaview/ledger'
import { venueById } from '@katanaview/market/catalog'
import { localClock, tradingDayOn } from '@katanaview/market/rules'
import type { AlertMirror } from '../../connections/service/alerts-mirror'
import { lotsAbsent } from '../../connections/service/lots-absent'
import type { ExecutionClient } from '../../execution/client'
import type { ActionResult } from '../../panels/kit/types'

// 持仓提醒（#3067）跟着台账停：批次卖完（FIFO 扣光）、成本或买入日改过、改成均价记账，它的提醒停下并写明原因（endLots）。台账里
// 根本没有那笔买入的不停（告警簿几个浏览器共用，台账各是各的），记进 lotsAbsent 让告警面板说明。台账在页面里，告警簿在本机服务里，
// 所以由页面来对：台账读好了（ready）、交易账户的镜像连上并首推完了、告警镜像读到了，三样都齐才对，免得启动时台账还空着就把提醒全停了。
// 交易链路一直连不上时，服务推来的账户不停（宁可多提醒，不凭缺的记录停掉）；本机手工账户照常停。
// 几个标签页各对各的：endLots 对已经标过的不再改，重复发也无害。卖出发生在页面关着的时候（模拟盘的委托在服务里成交），下次打开页面时停。

type Sources = {
  ledger: Pick<Ledger, 'queryAll' | 'store' | 'isMirroredAccount'>
  execution: Pick<ExecutionClient, 'store'>
  mirror: Pick<AlertMirror, 'store'>
  act: (action: AlertAction) => Promise<ActionResult>
}

/** 成交时刻所属的交易日，跟设提醒的对话框同一个算法（settlementBasis 的 tradeDateOf）。 */
function buyDayOf(instrument: string, time: number): string | undefined {
  const rules = venueById(instrument.slice(instrument.lastIndexOf('.') + 1))?.rules
  return rules ? tradingDayOn(localClock(time, rules.timeZone).date, rules.calendar) : undefined
}

const show = (keys: readonly string[]) => {
  const before = lotsAbsent.state.keys
  if (keys.length !== before.size || keys.some((key) => !before.has(key)))
    lotsAbsent.setState(() => ({ keys: new Set(keys) }))
}

export function followLotReminders({ ledger, execution, mirror, act }: Sources): () => void {
  let running = false
  let again = false
  const check = () => {
    if (running) {
      again = true
      return
    }
    const { link, book } = mirror.store.state
    // 服务推来的账户（模拟盘、交易所）要等镜像确认首推完了（连上且 ledgerSynced）：还没连上、首推中、换库重推中，
    // 缺的记录不代表卖完或删了（#3078）。本机的手工、导入账户台账读好了就是全的，不等交易链路。
    const synced = execution.store.state.connected && execution.store.state.ledgerSynced
    if (link !== 'online' || ledger.store.state.status !== 'ready') return
    if (!book.alerts.some((alert) => alert.lot && !alert.lot.ended)) return show([])
    // 要判「缺了」，读不限条数的全量（query 有展示上限，超过 1000 条就截断，截掉的会被当成卖完，#3078）。
    const accounts = ledger.queryAll({ kind: 'accounts' }) as Account[]
    const rows = ledger.queryAll({ kind: 'positions' }) as PositionRow[]
    const lots = rows.flatMap((row) =>
      row.lots.map((lot) => ({
        account: row.accountId,
        trade: lot.id,
        cost: Number(lot.price),
        day: buyDayOf(row.instrument, lot.time),
      })),
    )
    // 均价记账没有分批次（台账只给一个合成的批次）：还持有这个品种就不能说卖完了。
    const average = new Set(accounts.filter((account) => account.costMethod === 'average').map((account) => account.id))
    const averaged = rows.flatMap((row) =>
      average.has(row.accountId) && row.lots.length > 0 ? [{ account: row.accountId, symbol: row.instrument }] : [],
    )
    const buys = (ledger.queryAll({ kind: 'trades' }) as Trade[]).map((trade) => ({
      account: trade.accountId,
      trade: trade.id,
    }))
    const known = new Set(buys.map((buy) => `${buy.account}\n${buy.trade}`))
    const has = new Set(accounts.map((account) => account.id))
    show(
      book.alerts.flatMap(({ lot }) => {
        if (!lot || lot.ended) return []
        // 服务的账户没同步完时缺什么都不作数。
        if (!synced && (!has.has(lot.account) || ledger.isMirroredAccount(lot.account))) return []
        const key = `${lot.account}\n${lot.trade}`
        return known.has(key) ? [] : [key]
      }),
    )
    // 没同步完时只认本机账户里看得见的批次变化。
    const ends = lotsToEnd(book.alerts, { buys, lots, averaged }).filter(
      (end) => synced || !ledger.isMirroredAccount(end.account),
    )
    if (ends.length === 0) return
    running = true
    void act({ type: 'endLots', lots: ends }).finally(() => {
      running = false
      if (again) {
        again = false
        check()
      }
    })
  }
  const stops = [ledger.store.subscribe(check), execution.store.subscribe(check), mirror.store.subscribe(check)].map(
    (subscription) => () => subscription.unsubscribe(),
  )
  check()
  return () => {
    for (const stop of stops) stop()
    show([])
  }
}
