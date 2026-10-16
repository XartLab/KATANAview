import { useSelector } from '@tanstack/react-store'
import { useMemo } from 'react'
import { useLiveQuotes } from '../../connections/data-sources'
import { sourceFor } from '../../connections/sources'
import type { Ledger } from '../../ledger/ledger-store'
import { canon, D } from '../../ledger/num'
import { usePanelHost } from '../kit/host'
import type { Prices } from '../../portfolio/money'
import type { LedgerState } from './ledger-view'

// 四张表读台账的钩子：订阅台账的版本号（每次内存快照变了加一），版本变了才重新读；读出来的行是这一版的快照。

export function useLedgerState(): LedgerState {
  const host = usePanelHost()
  return useSelector(host.ledger.store, (state) => state.status)
}

/** 读台账：版本变了重读。read 是模块级的函数（引用要稳定）。 */
export function useLedgerRead<T>(read: (ledger: Ledger) => T): T {
  const host = usePanelHost()
  const version = useSelector(host.ledger.store, (state) => state.version)
  const status = useSelector(host.ledger.store, (state) => state.status)
  // 版本与状态是读的输入（读的是台账这个可变对象，不是它们），所以放进依赖。
  // oxlint-disable-next-line react/exhaustive-deps
  return useMemo(() => read(host.ledger), [host.ledger, read, version, status])
}

/**
 * 品种的最新价（十进制字符串）：数据源连着、行情到了才有。数据源断开了留着的旧价不算（跟自选表一样）。
 * 浮动盈亏要它；没有的品种不在表里，界面写「—」。
 */
export function usePrices(instruments: readonly string[]): Prices {
  const host = usePanelHost()
  const connections = useSelector(host.store, (state) => state.prefs.connections)
  const quotes = useLiveQuotes(instruments, connections)
  return useMemo(() => {
    const prices = new Map<string, string>()
    for (const ref of instruments) {
      const quote = quotes.get(ref)
      if (quote && sourceFor(ref, connections) !== null && Number.isFinite(quote.last))
        prices.set(ref, canon(new D(quote.last)))
    }
    return prices
  }, [instruments, quotes, connections])
}
