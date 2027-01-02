// SPDX-License-Identifier: AGPL-3.0-only
import { rm } from 'node:fs/promises'
import { join } from 'node:path'
import {
  createHistoryCache,
  type HistoryCache,
  type HistoryChunkAccept,
  type HistoryStore,
} from '@katanaview/market/history-cache'
import type { HistoryCacheControl } from '@katanaview/market/wire/serve'
import type { HistoryCacheStatus } from '@katanaview/market/wire/protocol'
import type { ServedFeed } from '@katanaview/market/wire/source'
import { ASHARE_SOURCE_ID } from '../exchanges/ashare/index.ts'
import {
  createBackfill,
  scheduleAshareSettle,
  type Backfill,
  type BackfillReport,
  type BackfillSource,
} from './backfill.ts'
import { createFeedBackfillSource, createWarehouseBarStore } from './bars-store.ts'
import { createBookArchive, type BookArchive } from './book-archive.ts'
import { openBookSettings } from './book-settings.ts'
import { createTradeArchive, type TradeArchive } from './trade-archive.ts'
import { openTradeSettings } from './trade-settings.ts'
import { openWarehouse, type Warehouse } from './warehouse.ts'
import { openWriteLock, type ProcessLock, type WriteLock } from './write-lock.ts'

// 服务进程里的历史缓存（决策记录 0045，取代 0033 里 history-store.ts 的磁盘块缓存，那份已整个删掉）：给了数据目录就开本地仓库
// （<数据目录>/warehouse/），K 线的块读写落进仓库，没过完的最新一块走仓库的增量更新（bars-store.ts）；仓库装不下的（逐笔、非标准周期等）不存，下次再问数据源。
// 没给数据目录就只用内存（行为同样正确，只是重启后重取）。外壳的 child.ts 与开发入口 dev/run.ts 各造一份，交给各个连接器的适配器共用；
// control 给设置里的「本地历史数据」（historyCache.get / historyCache.clear 两个 op）：
// - status.usedBytes 是仓库占的字节数；仓库不自动淘汰，没有上限。
// - clear 清内存与仓库（用户手动的清理，界面上要二次确认）。
// - trades 是逐笔存档的现状与设置（trade-archive.ts，#1786）：它有自己的保留天数与容量上限。
// 每次启动（写入方）把旧的 <数据目录>/history/ 与 history-cache.json 整个删掉：旧块缓存的内容都是从交易所公开接口重取得到的，
// 不迁移、不留兼容层，升级后第一次打开会重新下载历史 K 线。
// 回补（backfill.ts）事件驱动：启动、数据源断线重连后（reconnected）、A 股每个交易日 15:05 之后。

/** 旧块缓存留下的东西：块目录与上限设置。 */
export async function removeLegacyHistory(dataDir: string, log?: (message: string) => void): Promise<boolean> {
  const targets = [join(dataDir, 'history'), join(dataDir, 'history-cache.json')]
  let removed = false
  for (const target of targets) {
    const existed = await rm(target, { recursive: true }).then(
      () => true,
      () => false,
    )
    removed ||= existed
  }
  if (removed) log?.('已删掉旧的历史块缓存（不迁移，历史 K 线会重新下载）')
  return removed
}

export type ServiceHistoryCache = {
  cache: HistoryCache
  control: HistoryCacheControl
  /** 仓库对象（打不开或没有数据目录是 null）；等它开好。 */
  warehouse: Promise<Warehouse | null>
  /**
   * 数据目录的写权限（write-lock.ts）：数据目录里别的存档（A 股每日存档、日序列、盘中分钟序列、板块盘中快照、日线存档与缺失表、衍生品存档）都照它决定写不写，每次写的时候现问。
   * 只看这个进程拿着锁没有，仓库打不开（VERSION 不认识）不影响；没有数据目录、还没拿到、已经关掉时不可写。
   */
  writeLock: WriteLock
  /** 数据源断线重连上了：回补那个来源断开期间的缺口。适配器在自己连接重连时调。 */
  reconnected(source: string): void
  /** 回补（没有仓库或没开回补是 undefined）；等它开好。 */
  backfill: Promise<Backfill | undefined>
  /** 这个来源（索引帧里记的 source）原来的取数口：数据状态的「重新取」用；没有这个来源是 undefined。 */
  sourceOf(source: string): BackfillSource | undefined
  /** 逐笔存档（#1786）；没有数据目录是 undefined。连接器交上怎么取（attach）它才开始录。 */
  trades: TradeArchive | undefined
  /** 盘口存档（#4040）；没有数据目录是 undefined。连接器交上怎么取（attach）它才开始录。 */
  books: BookArchive | undefined
  /** 停回补、放写入锁（进程退出时锁也会自己放，这个给测试与有序关闭用）。 */
  close(): Promise<void>
}

export type ServiceHistoryCacheOptions = {
  /** 默认开：回补仓库里的缺口。 */
  backfill?: boolean
  now?: () => number
  /** 回补有结果时（补了、没数据、跳过）：收件箱靠它收到「回补完成 / 失败」（#1915 第四刀）。 */
  onBackfill?: (report: BackfillReport) => void
  /** 清空本地历史时一并清的别处存档（衍生品存档，#1995）：跟仓库一起清，失败就让这次清空失败。 */
  onClear?: () => Promise<void>
  /** 写入锁被占着时多久再试一次（不写是仓库的默认值）。 */
  takeOverMs?: number
}

export function createServiceHistoryCache(
  dataDir: string | undefined,
  log?: (message: string, error?: unknown) => void,
  options: ServiceHistoryCacheOptions = {},
): ServiceHistoryCache {
  const feeds = new Map<string, ServedFeed>()
  // 连接器包缓存时给的整块检查（A 股分钟线，#3031）：回补写仓库之前也过一遍，残缺的不进仓库（history-cache.ts 的 accept）。
  const accepts = new Map<string, HistoryChunkAccept>()
  const now = options.now ?? (() => Date.now())
  let stopAshare: { stop(): void } | undefined
  let backfill: Backfill | undefined
  let closed = false
  let activating: Promise<void> | undefined

  /** 拿到写锁（启动即拿到，或之后接过锁）后清旧块缓存并起回补（#3478）。 */
  const startWriting = async (warehouse: Warehouse) => {
    if (closed || backfill || !dataDir) return
    await removeLegacyHistory(dataDir, (message) => log?.(message))
    if (closed || backfill || warehouse.readOnly) return
    if (options.backfill !== false) {
      backfill = createBackfill({
        warehouse,
        sourceOf: (series) =>
          series.source ? createFeedBackfillSource(feeds, series.source, accepts.get(series.source)) : undefined,
        now,
        log,
        onReport: (report) => {
          log?.(`仓库回补：补了 ${report.filled.length} 段，跳过 ${report.skipped.length} 个序列`)
          options.onBackfill?.(report)
        },
      })
      stopAshare = scheduleAshareSettle(backfill, ASHARE_SOURCE_ID, now)
      backfill.trigger('startup')
    }
  }

  // 先拿锁再开仓库：仓库打不开，拿着锁的话数据目录里别的存档照样能写。
  const locking = dataDir
    ? openWriteLock(join(dataDir, 'warehouse', '.lock'), { takeOverMs: options.takeOverMs, log })
    : Promise.resolve(undefined)
  let lock: ProcessLock | undefined
  void locking.then((found) => (lock = found))

  const ready = (async () => {
    const lock = await locking
    if (!dataDir || !lock) return null
    let warehouse: Warehouse | null = null
    try {
      warehouse = await openWarehouse({
        dir: join(dataDir, 'warehouse'),
        now: options.now,
        lock,
        onTakeOver: (taken) => {
          if (!closed) activating = startWriting(taken)
        },
        log,
      })
    } catch (error) {
      log?.('本地仓库打不开，这次历史只放在内存里', error)
    }
    if (warehouse && !warehouse.readOnly) await startWriting(warehouse)
    return warehouse
  })()

  // 仓库的块存储带状态（在途的 refresh、装不下的序列），每个仓库只造一个。
  const stores = new WeakMap<Warehouse, HistoryStore>()
  function barStoreOf(warehouse: Warehouse): HistoryStore {
    let found = stores.get(warehouse)
    if (!found) stores.set(warehouse, (found = createWarehouseBarStore({ warehouse, log })))
    return found
  }

  const store: HistoryStore | undefined = dataDir
    ? {
        async read(id) {
          const warehouse = await ready
          return warehouse ? barStoreOf(warehouse).read(id) : null
        },
        async write(id, rows) {
          const warehouse = await ready
          if (warehouse) await barStoreOf(warehouse).write(id, rows)
        },
        async refresh(id, fetch) {
          const warehouse = await ready
          return warehouse ? barStoreOf(warehouse).refresh!(id, fetch) : null
        },
      }
    : undefined

  const inner = createHistoryCache({ ...(store ? { store } : {}), ...(options.now ? { wall: options.now } : {}), log })
  const cache: HistoryCache = {
    wrap(feed, source, wrapOptions) {
      feeds.set(source, feed)
      if (wrapOptions?.accept) accepts.set(source, wrapOptions.accept)
      return inner.wrap(feed, source, wrapOptions)
    },
    clearMemory: inner.clearMemory,
  }

  // 仓库是异步开的，连接器是同步装的：先记下来，开好了再交。仓库打不开就一直没有。
  const archive = ready.then(async (warehouse) =>
    warehouse
      ? createTradeArchive({
          store: warehouse.trades,
          settings: await openTradeSettings(join(dataDir!, 'trade-archive.json'), log),
          ...(options.now ? { now: options.now } : {}),
          log,
        })
      : null,
  )
  let made: TradeArchive | null = null
  void archive.then((found) => void (made = found))
  const bookArchive = ready.then(async (warehouse) =>
    warehouse
      ? createBookArchive({
          store: warehouse.books,
          settings: await openBookSettings(join(dataDir!, 'book-archive.json'), log),
          ...(options.now ? { now: options.now } : {}),
          log,
        })
      : null,
  )
  const books: BookArchive | undefined = dataDir
    ? {
        attach: (port) => void bookArchive.then((found) => found?.attach(port)),
        coverage: async (...args) => (await bookArchive)?.coverage(...args) ?? null,
        events: async (...args) => (await bookArchive)?.events(...args) ?? null,
        depthHistory: async (...args) => (await bookArchive)?.depthHistory(...args) ?? [],
        status: async () => (await bookArchive)?.status() ?? { available: false },
        set: async (input) => (await bookArchive)?.set(input) ?? { available: false },
        clear: async (wipe) => {
          const found = await bookArchive
          await (found ? found.clear(wipe) : wipe())
        },
        close: async () => (await bookArchive)?.close(),
      }
    : undefined

  const trades: TradeArchive | undefined = dataDir
    ? {
        attach: (port) => void archive.then((made) => made?.attach(port)),
        coverage: async (...args) => (await archive)?.coverage(...args) ?? null,
        timeBars: async (...args) => (await archive)?.timeBars(...args) ?? null,
        volumeAtPrice: async (...args) => (await archive)?.volumeAtPrice(...args) ?? null,
        trades: async (...args) => (await archive)?.trades(...args) ?? [],
        kept: () => made?.kept() ?? [],
        watch(listener) {
          let stop: (() => void) | undefined
          let stopped = false
          void archive.then((found) => {
            if (!stopped) stop = found?.watch(listener)
          })
          return () => {
            stopped = true
            stop?.()
          }
        },
        status: async () => (await archive)?.status() ?? { available: false },
        set: async (input) => (await archive)?.set(input) ?? { available: false },
        clear: async (wipe) => {
          const made = await archive
          await (made ? made.clear(wipe) : wipe())
        },
        close: async () => (await archive)?.close(),
      }
    : undefined

  const status = async (): Promise<HistoryCacheStatus> => {
    const warehouse = await ready
    if (!dataDir || !warehouse) return { persistent: false, usedBytes: 0 }
    return { persistent: true, usedBytes: await warehouse.usedBytes() }
  }

  return {
    cache,
    writeLock: {
      held: () => lock?.held() ?? false,
      // 刚启动、头一次还没试完的，等它有结果再说；已拿到锁时同步登记，关闭不会漏等。
      write: (task) => (lock ? lock.write(task) : locking.then((found) => found?.write(task))),
    },
    warehouse: ready,
    get backfill() {
      return ready.then(() => activating).then(() => backfill)
    },
    sourceOf: (source) => createFeedBackfillSource(feeds, source, accepts.get(source)),
    reconnected(source) {
      backfill?.trigger('reconnected', source)
    },
    control: {
      status,
      async clear() {
        cache.clearMemory()
        const warehouse = await ready
        if (warehouse) await trades!.clear(() => books!.clear(() => warehouse.clear()))
        await options.onClear?.()
        return status()
      },
      ...(trades ? { trades: { status: trades.status, set: trades.set } } : {}),
    },
    trades,
    books,
    async close() {
      closed = true
      const warehouse = await ready
      const settle = async () => {
        await activating
        stopAshare?.stop()
        backfill?.stop()
        await backfill?.idle()
        await books?.close()
        await trades?.close()
        await warehouse?.close()
      }
      const lock = await locking
      await (lock ? lock.close(settle) : settle())
    },
  }
}
