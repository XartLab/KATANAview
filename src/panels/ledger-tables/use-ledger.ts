// SPDX-License-Identifier: AGPL-3.0-only
import { openSourceIds } from '../../connections/connect/connection'
import { pricePrecision } from '@katanaview/market/rules'
import { useSelector } from '@tanstack/react-store'
import { useMemo, useSyncExternalStore } from 'react'
import { useAccountNamesVersion } from '../../connections/connect/account-names'
import { localService } from '../../connections/service/local-service'
import { useDirectory, useLiveQuotes } from '../../connections/sources/data-sources'
import { sourceFor } from '../../connections/sources/sources'
import { type Ledger, type OwnQuote, type Prices, placesFor, type PlacesOf, canon, D } from '@katanaview/ledger'
import { usePanelHost } from '../kit/host'
import { readSpecs, type LedgerState } from './ledger-view'

// 四张表读台账的钩子：订阅台账的版本号（每次内存快照变了加一），版本变了才重新读；读出来的行是这一版的快照。

export function useLedgerState(): LedgerState {
  const host = usePanelHost()
  return useSelector(host.ledger.store, (state) => state.status)
}

const KNOWN_ACCOUNTS_KEY = 'katana.hasAccounts'

/** 记录上次同步完成时是否有账户：服务重启或刷新后还在重连时，有账户的人看到「正在同步」而不是「还没有连接交易账户」（#3881）。 */
export function rememberAccounts(count: number): void {
  try {
    if (typeof localStorage === 'undefined') return
    if (count > 0) localStorage.setItem(KNOWN_ACCOUNTS_KEY, '1')
    else localStorage.removeItem(KNOWN_ACCOUNTS_KEY)
  } catch {
    // 隐私窗口等禁存场景静默跳过
  }
}

function hadAccounts(): boolean {
  try {
    return typeof localStorage !== 'undefined' && localStorage.getItem(KNOWN_ACCOUNTS_KEY) === '1'
  } catch {
    return false
  }
}

/** 之前已存在交易账户（记在偏好里的上次选中账户或上次同步标记）。 */
export function useHasKnownAccounts(): boolean {
  const host = usePanelHost()
  const tradeAccount = useSelector(host.store, (state) => state.prefs.tradeAccount)
  return Boolean(tradeAccount) || hadAccounts()
}

/**
 * 账户表是空的时，是「还没有连接交易账户」还是「正在同步」：
 * - 跟本机服务连着、台账镜像的首推还没收到（synced）就是同步中（#1459 决策 10）；
 * - 刷新时服务正在探测或刚连上但交易链路还没就绪，且用户已知有账户，也算同步中（#3881）。
 */
export function useAccountsSyncing(): boolean {
  const host = usePanelHost()
  const connected = useSelector(host.execution.store, (state) => state.connected)
  const synced = useSelector(host.execution.store, (state) => state.ledgerSynced)
  const known = useHasKnownAccounts()
  const status = () => localService.get().status
  const service = useSyncExternalStore(localService.subscribe, status, status)
  if (connected) return !synced
  return !synced && (service === 'checking' || service === 'connected') && known
}

/** 读台账：版本变了重读。read 是模块级的函数（引用要稳定）。 */
export function useLedgerRead<T>(read: (ledger: Ledger) => T): T {
  const host = usePanelHost()
  const version = useSelector(host.ledger.store, (state) => state.version)
  const status = useSelector(host.ledger.store, (state) => state.status)
  // 账户的显示名也是读的输入（连接改名、服务报了 uid，账户要重读，#1670）。
  const names = useAccountNamesVersion()
  // 版本、状态与显示名是读的输入（读的是台账这个可变对象，不是它们），所以放进依赖。
  // oxlint-disable-next-line react/exhaustive-deps
  return useMemo(() => read(host.ledger), [host.ledger, read, version, status, names])
}

/**
 * 品种的最新价（十进制字符串）：数据源连着、行情到了才有。数据源断开了留着的旧价不算（跟自选表一样）。
 * 浮动盈亏要它；没有的品种不在表里，界面写「—」。
 */
export function usePrices(instruments: readonly string[]): Prices {
  const host = usePanelHost()
  const connections = useSelector(host.store, (state) => openSourceIds(state.prefs.connections))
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
 * 价由服务推来（account.quote.watch），每变一次客户端的 quoteVersion 加一，取价的函数跟着换一次身份、依赖它的表格重算。
 */
export function useOwnQuote(): OwnQuote {
  const host = usePanelHost()
  useSelector(host.execution.store, (state) => state.version)
  const quoteVersion = useSelector(host.execution.store, (state) => state.quoteVersion)
  // quoteVersion 只是让取价的函数每次推送换一次身份
  // oxlint-disable-next-line react/exhaustive-deps
  return useMemo(() => (accountId, instrument) => host.execution.ownQuote(accountId, instrument), [host, quoteVersion])
}

/** 品种的价格、数量写几位小数：价格取品种目录的精度（没有取台账里最小价位），数量取台账里的数量步长（ledger/format.ts）。 */
export function useInstrumentPlaces(): PlacesOf {
  const host = usePanelHost()
  const specs = useLedgerRead(readSpecs)
  const connections = useSelector(host.store, (state) => openSourceIds(state.prefs.connections))
  const directory = useDirectory(connections)
  return useMemo(
    () => (instrument) => {
      const listed = directory?.byRef.get(instrument)
      return placesFor(specs.get(instrument), listed ? pricePrecision(listed) : null)
    },
    [specs, directory],
  )
}
