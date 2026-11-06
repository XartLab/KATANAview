// SPDX-License-Identifier: AGPL-3.0-only
import { randomBytes } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { readdir, rename, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { createHistoryCache, type HistoryCache, type HistoryStore } from '@katanaview/market'
import {
  HISTORY_CACHE_MAX_BYTES,
  HISTORY_CACHE_MIN_BYTES,
  type HistoryCacheControl,
  type HistoryCacheStatus,
  type ServedFeed,
} from '@katanaview/market/wire'
import { DEFAULT_HISTORY_CAP_BYTES, createDiskHistoryStore } from '../history-store.ts'
import { startBackfill, type BackfillSchedule } from './backfill.ts'
import { createFeedBackfillSource, createWarehouseBarStore } from './bars-store.ts'
import { openWarehouse, type Warehouse } from './warehouse.ts'

// 服务进程里的历史缓存（决策记录 0045，取代 0033 里 history-store.ts 里那份）：给了数据目录就开本地仓库（<数据目录>/warehouse/），
// K 线的块读写落进仓库，装不下的（逐笔、非标准周期、带主动买入量的币安 K 线等，见 bars-store.ts）仍落旧的块缓存（<数据目录>/history/，有上限、会淘汰）；
// 没给数据目录就只用内存（行为同样正确，只是重启后重取）。外壳的 child.ts 与开发入口 dev/run.ts 各造一份，交给各个连接器的适配器共用；
// control 给设置里的「历史缓存」（historyCache.* 这几个 op，线上协议不动）：
// - status.usedBytes 是仓库加旧缓存的总和；capBytes 只管旧缓存（仓库不自动淘汰，不受上限约束）。
// - clear 清内存、旧缓存、仓库（用户手动的清理）。
// 仓库首次启动（目录里还没有 VERSION）时删掉旧缓存里的标准周期 K 线块（bars-S1/M1/H1/D），不迁移、不留兼容层：这些块是从交易所公开 REST 重取得到的，
// 丢了只慢一次；逐笔与别的周期的块留着，等它们各自进仓库的那一票再删（那时这里就整个删掉 history/）。

const SETTINGS_FILE = 'history-cache.json'
const STANDARD_INTERVAL_DIRS = ['bars-S1', 'bars-M1', 'bars-H1', 'bars-D']

function savedCap(dataDir: string): number {
  try {
    const value = (JSON.parse(readFileSync(join(dataDir, SETTINGS_FILE), 'utf8')) as { capBytes?: unknown }).capBytes
    return typeof value === 'number' &&
      Number.isInteger(value) &&
      value >= HISTORY_CACHE_MIN_BYTES &&
      value <= HISTORY_CACHE_MAX_BYTES
      ? value
      : DEFAULT_HISTORY_CAP_BYTES
  } catch {
    return DEFAULT_HISTORY_CAP_BYTES
  }
}

async function saveCap(dataDir: string, capBytes: number): Promise<void> {
  const path = join(dataDir, SETTINGS_FILE)
  const temporary = `${path}.${process.pid}.${randomBytes(4).toString('hex')}.tmp`
  try {
    await writeFile(temporary, `${JSON.stringify({ capBytes })}\n`, { mode: 0o600, flag: 'wx' })
    await rename(temporary, path)
  } catch (error) {
    await rm(temporary, { force: true }).catch(() => {})
    throw error
  }
}

/** 旧缓存里 <数据源>/<品种>/bars-<标准周期>/ 整个删掉。 */
export async function removeLegacyStandardBars(historyDir: string, log?: (message: string) => void): Promise<number> {
  let removed = 0
  for (const source of await readdir(historyDir).catch(() => [] as string[])) {
    for (const symbol of await readdir(join(historyDir, source)).catch(() => [] as string[])) {
      for (const interval of STANDARD_INTERVAL_DIRS) {
        const path = join(historyDir, source, symbol, interval)
        const existed = await readdir(path).then(
          () => true,
          () => false,
        )
        if (!existed) continue
        await rm(path, { recursive: true, force: true })
        removed++
      }
    }
  }
  if (removed) log?.(`仓库首次启动，已删掉旧缓存里 ${removed} 个标准周期的 K 线目录（不迁移）`)
  return removed
}

export type ServiceHistoryCache = {
  cache: HistoryCache
  control: HistoryCacheControl
  /** 仓库对象（打不开或没有数据目录是 null）；等它开好。 */
  warehouse: Promise<Warehouse | null>
  /** 停回补、放写入锁（进程退出时锁也会自己放，这个给测试与有序关闭用）。 */
  close(): Promise<void>
}

export type ServiceHistoryCacheOptions = {
  /** 默认开：定时回补仓库里的缺口。 */
  backfill?: boolean
  now?: () => number
}

export function createServiceHistoryCache(
  dataDir: string | undefined,
  log?: (message: string, error?: unknown) => void,
  options: ServiceHistoryCacheOptions = {},
): ServiceHistoryCache {
  const feeds = new Map<string, ServedFeed>()
  let schedule: BackfillSchedule | undefined

  const ready = (async () => {
    if (!dataDir) return null
    let warehouse: Warehouse | null = null
    try {
      warehouse = await openWarehouse({ dir: join(dataDir, 'warehouse'), now: options.now, log })
    } catch (error) {
      log?.('本地仓库打不开，这次只用旧缓存', error)
    }
    const historyDir = join(dataDir, 'history')
    if (warehouse?.firstStart && !warehouse.readOnly) await removeLegacyStandardBars(historyDir, (m) => log?.(m))
    const legacy = createDiskHistoryStore({ dir: historyDir, capBytes: savedCap(dataDir), log })
    if (warehouse && !warehouse.readOnly && options.backfill !== false)
      schedule = startBackfill({
        warehouse,
        sourceOf: (series) => (series.source ? createFeedBackfillSource(feeds, series.source) : undefined),
        now: options.now ?? (() => Date.now()),
        log,
        onReport: (report) => {
          if (report.filled.length || report.skipped.length)
            log?.(
              `仓库回补：补了 ${report.filled.length} 段，跳过 ${report.skipped.length} 个序列，剩 ${report.remaining} 段`,
            )
        },
      })
    return { warehouse, legacy }
  })()

  const store: HistoryStore | undefined = dataDir
    ? {
        async read(id) {
          const { warehouse, legacy } = (await ready)!
          return (warehouse ? createWarehouseBarStore({ warehouse, legacy, log }) : legacy).read(id)
        },
        async write(id, rows) {
          const { warehouse, legacy } = (await ready)!
          return (warehouse ? createWarehouseBarStore({ warehouse, legacy, log }) : legacy).write(id, rows)
        },
      }
    : undefined

  const inner = createHistoryCache({ ...(store ? { store } : {}), ...(options.now ? { wall: options.now } : {}), log })
  const cache: HistoryCache = {
    wrap(feed, source) {
      feeds.set(source, feed)
      return inner.wrap(feed, source)
    },
    clearMemory: inner.clearMemory,
  }

  const status = async (): Promise<HistoryCacheStatus> => {
    const opened = await ready
    if (!opened) return { persistent: false, usedBytes: 0, capBytes: 0 }
    await opened.legacy.ready
    return {
      persistent: true,
      usedBytes: opened.legacy.usedBytes() + (opened.warehouse ? await opened.warehouse.usedBytes() : 0),
      capBytes: opened.legacy.capBytes(),
    }
  }

  return {
    cache,
    warehouse: ready.then((opened) => opened?.warehouse ?? null),
    control: {
      status,
      async setCap(capBytes) {
        const opened = await ready
        if (dataDir && opened) {
          await saveCap(dataDir, capBytes)
          await opened.legacy.setCap(capBytes)
        }
        return status()
      },
      async clear() {
        cache.clearMemory()
        const opened = await ready
        await opened?.legacy.clear()
        await opened?.warehouse?.clear()
        return status()
      },
    },
    async close() {
      const opened = await ready
      schedule?.stop()
      await opened?.warehouse?.close()
    },
  }
}
