// SPDX-License-Identifier: AGPL-3.0-only
import { useSelector } from '@tanstack/react-store'
import { useEffect, useMemo, useState } from 'react'
import { useDirectory, useLiveQuotes } from '../../connections/data-sources'
import { sourceFor } from '../../connections/sources'
import type { Ledger } from '../../ledger/ledger-store'
import { placesFor, type PlacesOf } from '../../ledger/format'
import { canon, D } from '../../ledger/num'
import type { OwnQuote, Prices } from '../../portfolio/money'
import { usePanelHost } from '../kit/host'
import { readSpecs, type LedgerState } from './ledger-view'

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

/**
 * 账户自己的行情（#336）：回放账户的现价与浮盈只用回放到的那一刻的价，不用实时行情（跟平仓确认框、回放交易面板同一个价）。
 * 回放到的最新价没有通知，回放中每 250ms 读一次（跟 use-trading 一样）；没有回放账户时不计时。
 */
export function useOwnQuote(): OwnQuote {
  const host = usePanelHost()
  useSelector(host.execution.store, (state) => state.version)
  const replaying = host.execution.replayAccount() !== undefined
  const [tick, setTick] = useState(0)
  useEffect(() => {
    if (!replaying) return
    const timer = setInterval(() => setTick((value) => value + 1), 250)
    return () => clearInterval(timer)
  }, [replaying])
  // tick 只是让取价的函数每 250ms 换一次身份、依赖它的表格重算
  // oxlint-disable-next-line react/exhaustive-deps
  return useMemo(() => (accountId, instrument) => host.execution.ownQuote(accountId, instrument), [host, tick])
}

/** 品种的价格、数量写几位小数：价格取品种目录的精度（没有取台账里最小价位），数量取台账里的数量步长（ledger/format.ts）。 */
export function useInstrumentPlaces(): PlacesOf {
  const host = usePanelHost()
  const specs = useLedgerRead(readSpecs)
  const connections = useSelector(host.store, (state) => state.prefs.connections)
  const directory = useDirectory(connections)
  return useMemo(
    () => (instrument) => placesFor(specs.get(instrument), directory?.byRef.get(instrument)?.precision ?? null),
    [specs, directory],
  )
}
