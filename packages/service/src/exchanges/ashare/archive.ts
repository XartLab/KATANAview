// SPDX-License-Identifier: AGPL-3.0-only
// A 股按交易日取的数据集的每日存档（#447）：涨停四池上游只留约 30 天，过了就再也拿不到，所以收盘后存一份到本机。
// - 放哪：服务数据目录下 ashare/archive/{YYYY-MM-DD}/{编号}.json，一个数据集一天一个文件，内容就是线上的那张表（DatasetTable）。
//   没给数据目录就只存在内存里（这次运行内翻回去看同一天不再问上游）。
// - 什么时候算定了：那天北京时间 15:05 之后（收盘 15:00，留 5 分钟给上游落定，#447「15:05 之后」）。定了的那天先读存档，没有再问上游，
//   问到的存下来；没定的（盘中、盘前）每次都问上游，不存，免得把盘中的数当成那天的终值。
// - 写先写临时文件再改名（replace-file.ts）；读到坏文件当没有，记一条日志，再问上游覆盖它。
// - 同一个数据目录开了两个服务进程时，只有拿着仓库写入锁的那个写（warehouse/lock.ts）；另一个存的只留在自己内存里。

import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { DatasetTable } from '@katanaview/market/wire/dataset'
import { ALWAYS_WRITABLE, type WriteLock } from '../../warehouse/write-lock.ts'
import { replaceFile } from './replace-file.ts'

const BEIJING = 8 * 3_600_000
/** 北京时间 15:05：这之后那天的数算定了。 */
export const SETTLE_MINUTE = 15 * 60 + 5

/** 'YYYY-MM-DD' 那天北京时间 15:05 的毫秒 epoch。 */
export const settledAt = (date: string): number => Date.parse(`${date}T00:00:00Z`) - BEIJING + SETTLE_MINUTE * 60_000

export type Archive = {
  /** 存档里的那张表；没有（或文件坏了）是 null。 */
  read(date: string, key: string): Promise<DatasetTable | null>
  write(date: string, key: string, table: DatasetTable): Promise<void>
  /**
   * 定了的那天先读存档、没有再 load 并存下；没定的直接 load。whole 说这张表全不全：存着的不全就当没有、重新问，问来的不全就不存。
   * mend 是重新问也失败、或者问来的比存着的还少时，拿旧存档修一份给这次用（写明哪里不好），不写回去；不给就报这次的错。
   */
  through(
    key: string,
    date: string,
    load: () => Promise<DatasetTable>,
    whole?: (table: DatasetTable) => boolean,
    mend?: (stored: DatasetTable) => DatasetTable,
  ): Promise<DatasetTable>
}

const isTable = (value: unknown): value is DatasetTable => {
  const table = value as Partial<DatasetTable> | null
  return (
    !!table &&
    typeof table.dataset === 'string' &&
    typeof table.asOf === 'number' &&
    typeof table.availableAt === 'number' &&
    !!table.source &&
    typeof table.source.provider === 'string' &&
    Array.isArray(table.rows)
  )
}

export function createArchive(options: {
  dataDir?: string
  /** 数据目录的写权限（history.writeLock），每次写的时候现问；不给就是能写。 */
  writer?: WriteLock
  now?: () => number
  log?: (message: string, error?: unknown) => void
}): Archive {
  const { log, writer = ALWAYS_WRITABLE } = options
  const now = options.now ?? Date.now
  const folder = options.dataDir ? join(options.dataDir, 'ashare', 'archive') : null
  const memory = new Map<string, DatasetTable>()
  /** 正在写的文件：同一份的几次写排队，留下的是最后要存的那次。 */
  const writing = new Map<string, Promise<void>>()
  const fileOf = (date: string, key: string) => join(folder!, date, `${key}.json`)

  const archive: Archive = {
    async read(date, key) {
      const own = memory.get(`${date}/${key}`)
      if (own || !folder) return own ?? null
      let text: string
      try {
        text = await readFile(fileOf(date, key), 'utf8')
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null
        throw error
      }
      try {
        const table: unknown = JSON.parse(text)
        if (isTable(table)) return table
      } catch {
        // 下面一起记
      }
      log?.(`A 股存档 ${date}/${key}.json 读不出来，当作没有，重新问上游`)
      return null
    },
    async write(date, key, table) {
      if (!folder) return void memory.set(`${date}/${key}`, table)
      const file = fileOf(date, key)
      const before = writing.get(file)
      const turn = (async () => {
        await before?.catch(() => {})
        const stored = await writer.write(async () => {
          await replaceFile(file, JSON.stringify(table))
          return true
        })
        // 没拿着锁：留在自己内存里。写了盘就去掉没锁时留的那份，不让它挡着盘上的。
        if (stored) memory.delete(`${date}/${key}`)
        else memory.set(`${date}/${key}`, table)
      })()
      writing.set(file, turn)
      try {
        await turn
      } finally {
        if (writing.get(file) === turn) writing.delete(file)
      }
    },
    async through(key, date, load, whole = () => true, mend) {
      if (now() < settledAt(date)) return load()
      const stored = await archive.read(date, key)
      if (stored && whole(stored)) return stored
      const repair = (why: unknown): DatasetTable | undefined => {
        if (stored && mend) log?.(`A 股存档 ${date}/${key} 不好，重取又没取到，去掉坏的那部分照给`, why)
        return stored && mend ? mend(stored) : undefined
      }
      let table: DatasetTable
      try {
        table = await load()
      } catch (error) {
        const mended = repair(error)
        if (!mended) throw error
        return mended
      }
      // 快过保留期时上游会回一张空的：比存着的还少，不拿它换掉。
      if (stored && mend && table.rows.length < mend(stored).rows.length)
        return repair(`${table.rows.length} rows`) ?? table
      if (!whole(table)) return table
      // 存不下不影响这次的结果：记一条日志，下次再问上游。
      await archive.write(date, key, table).catch((error: unknown) => log?.(`A 股存档 ${date}/${key} 写不进去`, error))
      return table
    },
  }
  return archive
}
