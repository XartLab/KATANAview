// SPDX-License-Identifier: AGPL-3.0-only
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import type { Liquidation } from '@katanaview/market/datafeed'
import { safeSegment } from '../warehouse/layout.ts'
import { ALWAYS_WRITABLE, type WriteLock } from '../warehouse/write-lock.ts'

// 永续衍生品序列的本机存档（#1995 M5）：资金费率、持仓量、强平。交易所的历史接口只给一段（币安持仓量 1 个月、OKX 最近 1440 条，
// 强平两家都没有历史），所以每次取到的都并进存档，存档里的会越攒越长：取到的优先，没取到的（交易所已经不给的更早的）留着。
// 强平只有这一条路：从本机服务接入起累积，没有补的办法。
//
// 临时做法，跟进票 #2009（进仓库）。为什么没进数据仓库（warehouse/，DBN 帧）：仓库这一版只存 K 线（ohlcv-*），statistics 与 x-liquidation 的 DBN 编码、
// 覆盖区间与回补还没有，等仓库的下一票（0045 写的「逐笔与盘口下一票」）一起做；这里先用最简单的整文件 JSON（原子替换），
// 记录形状按 0044：资金费率与持仓量对应 statistics（X_FUNDING_RATE、OPEN_INTEREST），强平对应 x-liquidation。
// 存在 <数据目录>/derivatives/<种类>/<品种>.json，不进仓库的目录，「清空历史缓存」（historyCache.clear）连它一起清：设置里写的是清空本机存的全部历史，强平清了补不回来，所以界面上本来就要二次确认。

/** 一行：time（毫秒）加若干数（缺的是 null）。 */
export type DerivRow = { time: number } & Record<string, number | null>

/**
 * 一个序列最多留多少行：按最细的持仓量周期（5 分钟，一天 288 个点）留两年 = 210,240，取整 210,000；
 * 资金费率（一天 3 期）与强平（币安每品种每秒最多一笔，实际远少于此）按这个上限也够。超了丢最老的。
 * 待定：整文件 JSON 满行时的体积与重写耗时没测过，测量票 #2008；换进仓库的跟进票 #2009。
 */
export const MAX_ROWS = 210_000

/** 写盘合并的间隔：一次取数常常连着并好几次，隔这么久才落盘一次。 */
const FLUSH_MS = 2000

export type DerivativesStore = {
  /** 读一个序列（升序、按 time 不重复）；没有是空数组。 */
  read(kind: string, key: string): Promise<DerivRow[]>
  /** 并入行（time 相同的以新的为准），升序存回；落盘稍后，close 时落完。 */
  merge(kind: string, key: string, rows: readonly DerivRow[]): Promise<void>
  /** 清空：内存与磁盘上的全部序列（等在途的写盘落完再删，免得删完又被写回来）。 */
  clear(): Promise<void>
  /** 清空时通知（强平的内存环跟着清，不然清完图上还能看到）；返回取消订阅函数。 */
  onClear(listener: () => void): () => void
  close(): Promise<void>
}

/**
 * 一行的身份：资金费率与持仓量一个时刻只有一行（time 相同的以新的为准）；强平同一毫秒可以有好几笔（OKX 不限频），
 * 所以身份是时间、价、量、方向合在一起（同一笔重复并入只留一份）。
 */
const identityOf = (kind: string): ((row: DerivRow) => string) =>
  kind === 'liquidations' ? (row) => `${row.time}|${row.price}|${row.amount}|${row.sell}` : (row) => String(row.time)

export function mergeRows(old: readonly DerivRow[], fresh: readonly DerivRow[], kind = ''): DerivRow[] {
  const identity = identityOf(kind)
  const byIdentity = new Map<string, DerivRow>()
  for (const row of old) byIdentity.set(identity(row), row)
  for (const row of fresh) byIdentity.set(identity(row), row)
  const merged = [...byIdentity.values()].sort((a, b) => a.time - b.time)
  return merged.length > MAX_ROWS ? merged.slice(merged.length - MAX_ROWS) : merged
}

const parse = (text: string): DerivRow[] => {
  const value: unknown = JSON.parse(text)
  if (!Array.isArray(value)) throw new Error('not an array')
  return value.filter(
    (row): row is DerivRow =>
      typeof row === 'object' && row !== null && Number.isFinite((row as { time?: unknown }).time as number),
  )
}

/** 强平在存档里的一行（0044 的 x-liquidation 的子集）：sell 为 1 是多头被强平（强平单卖出）。 */
export const toRow = (item: Liquidation): DerivRow => ({
  time: item.time,
  price: item.price,
  amount: item.amount,
  sell: item.side === 'sell' ? 1 : 0,
})
export const fromRow = (row: DerivRow): Liquidation => {
  const side = row.sell === 1 ? 'sell' : 'buy'
  return {
    id: `${row.time}-${side}-${row.price}-${row.amount}`,
    time: row.time,
    price: row.price!,
    amount: row.amount!,
    side,
  }
}

/** dir 不给就只在内存里（没有数据目录的服务）；writer 是数据目录写权限（history.writeLock），不给就是能写。 */
export function createDerivativesStore(
  dir: string | undefined,
  log?: (message: string, error?: unknown) => void,
  now: () => number = Date.now,
  writer: WriteLock = ALWAYS_WRITABLE,
): DerivativesStore {
  const memory = new Map<string, DerivRow[]>()
  const loading = new Map<string, Promise<DerivRow[]>>()
  const dirty = new Set<string>()
  /** 已经持锁落过盘的序列：刚接过写锁的进程头一次写盘前先读盘合并，免得盖掉前一个进程写下的强平与费率。 */
  const synced = new Set<string>()
  /** 每个序列的并入排一条队：并入是「读、合、存」三步，并发的两次不排队后一次会盖掉前一次（强平丢了补不回来）。 */
  const queues = new Map<string, Promise<unknown>>()
  /** clear 一次加一：清空前就在读盘的 load 读完不许把旧数据写回内存。 */
  let generation = 0
  const clearListeners = new Set<() => void>()
  let timer: ReturnType<typeof setTimeout> | null = null
  let flushing: Promise<void> = Promise.resolve()
  const id = (kind: string, key: string) => `${kind}\0${key}`
  const pathOf = (kind: string, key: string) => join(dir!, safeSegment(kind), `${safeSegment(key)}.json`)

  const load = (kind: string, key: string): Promise<DerivRow[]> => {
    const at = id(kind, key)
    const have = memory.get(at)
    if (have) return Promise.resolve(have)
    let pending = loading.get(at)
    if (!pending) {
      const born = generation
      pending = (async () => {
        let rows: DerivRow[] = []
        if (dir) {
          try {
            rows = parse(await readFile(pathOf(kind, key), 'utf8'))
          } catch (error) {
            // 文件不存在是正常的；读不懂的当没有（下次并入时整个换掉），记一笔。
            if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
              log?.(`衍生品存档读不懂，改名留着、当作没有：${kind}/${key}`, error)
              // 强平补不回来：读不懂的文件改名留着，不让下次并入静默覆盖；没持写锁不动盘上文件。
              await writer.write(() =>
                rename(pathOf(kind, key), `${pathOf(kind, key)}.corrupt-${now()}`).catch(() => {}),
              )
            }
          }
        }
        // 读的这段时间里可能已经有人并入了：并在一起。
        if (born !== generation) return []
        rows = mergeRows(rows, memory.get(at) ?? [], kind)
        memory.set(at, rows)
        loading.delete(at)
        return rows
      })()
      loading.set(at, pending)
    }
    return pending
  }

  const flush = (): Promise<void> => {
    timer = null
    if (!dir || dirty.size === 0) return flushing
    const batch = [...dirty]
    dirty.clear()
    const previous = flushing
    const next = writer
      .write(async () => {
        await previous
        for (const at of batch) {
          const [kind, key] = at.split('\0') as [string, string]
          const target = pathOf(kind, key)
          const temp = `${target}.${now()}.tmp`
          try {
            let rows = memory.get(at) ?? []
            if (!synced.has(at)) {
              try {
                rows = mergeRows(parse(await readFile(target, 'utf8')), rows, kind)
                memory.set(at, rows)
              } catch {
                // 没有旧文件或读不懂：按内存里的写
              }
            }
            await mkdir(dirname(target), { recursive: true })
            await writeFile(temp, JSON.stringify(rows))
            await rename(temp, target)
            synced.add(at)
          } catch (error) {
            log?.(`衍生品存档写不进去：${kind}/${key}`, error)
          }
        }
      })
      .then(() => {})
    flushing = next
    return flushing
  }

  return {
    read: load,
    merge(kind, key, rows) {
      const at = id(kind, key)
      const run = (queues.get(at) ?? Promise.resolve()).then(async () => {
        const merged = mergeRows(await load(kind, key), rows, kind)
        memory.set(at, merged)
        if (!dir) return
        dirty.add(at)
        timer ??= setTimeout(() => void flush(), FLUSH_MS)
      })
      queues.set(
        at,
        run.catch(() => {}),
      )
      return run
    },
    async clear() {
      if (timer) clearTimeout(timer)
      timer = null
      dirty.clear()
      await flushing
      generation += 1
      memory.clear()
      loading.clear()
      queues.clear()
      synced.clear()
      if (dir) await writer.write(() => rm(dir, { recursive: true, force: true }))
      for (const listener of clearListeners) listener()
    },
    onClear(listener) {
      clearListeners.add(listener)
      return () => clearListeners.delete(listener)
    },
    async close() {
      if (timer) clearTimeout(timer)
      await flush()
    },
  }
}
