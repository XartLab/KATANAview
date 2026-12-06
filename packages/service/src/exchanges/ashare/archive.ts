// SPDX-License-Identifier: AGPL-3.0-only
// A 股按交易日取的数据集的每日存档（#447）：涨停四池上游只留约 30 天，过了就再也拿不到，所以收盘后存一份到本机。
// - 放哪：服务数据目录下 ashare/archive/{YYYY-MM-DD}/{编号}.json，一个数据集一天一个文件，内容就是线上的那张表（DatasetTable）。
//   没给数据目录就只存在内存里（这次运行内翻回去看同一天不再问上游）。
// - 什么时候算定了：那天北京时间 15:05 之后（收盘 15:00，留 5 分钟给上游落定，#447「15:05 之后」）。定了的那天先读存档，没有再问上游，
//   问到的存下来；没定的（盘中、盘前）每次都问上游，不存，免得把盘中的数当成那天的终值。
// - 写先写临时文件再改名，进程中途退出不会留下半个文件；读到坏文件当没有，记一条日志，再问上游覆盖它。

import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { DatasetTable } from '@katanaview/market/wire/dataset'

const BEIJING = 8 * 3_600_000
/** 北京时间 15:05：这之后那天的数算定了。 */
const SETTLE_MINUTE = 15 * 60 + 5

/** 'YYYY-MM-DD' 那天北京时间 15:05 的毫秒 epoch。 */
export const settledAt = (date: string): number => Date.parse(`${date}T00:00:00Z`) - BEIJING + SETTLE_MINUTE * 60_000

export type Archive = {
  /** 存档里的那张表；没有（或文件坏了）是 null。 */
  read(date: string, key: string): Promise<DatasetTable | null>
  write(date: string, key: string, table: DatasetTable): Promise<void>
  /** 定了的那天先读存档、没有再 load 并存下；没定的直接 load。 */
  through(key: string, date: string, load: () => Promise<DatasetTable>): Promise<DatasetTable>
  /**
   * 写成功一次加一（这次运行里，从 0 起）：由存档派生、又缓存了结果的（近一年牛股的涨停原因起点，#2727）拿它当缓存键的一部分，
   * 后台补档写进来以后就重算，不停在补档前的样子。
   */
  revision(): number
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
  now?: () => number
  log?: (message: string, error?: unknown) => void
}): Archive {
  const { log } = options
  const now = options.now ?? Date.now
  const folder = options.dataDir ? join(options.dataDir, 'ashare', 'archive') : null
  const memory = new Map<string, DatasetTable>()
  const fileOf = (date: string, key: string) => join(folder!, date, `${key}.json`)
  let revision = 0

  const archive: Archive = {
    async read(date, key) {
      if (!folder) return memory.get(`${date}/${key}`) ?? null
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
      if (!folder) {
        memory.set(`${date}/${key}`, table)
        revision++
        return
      }
      await mkdir(join(folder, date), { recursive: true })
      const file = fileOf(date, key)
      await writeFile(`${file}.tmp`, JSON.stringify(table))
      await rename(`${file}.tmp`, file)
      revision++
    },
    async through(key, date, load) {
      if (now() < settledAt(date)) return load()
      const stored = await archive.read(date, key)
      if (stored) return stored
      const table = await load()
      // 存不下不影响这次的结果：记一条日志，下次再问上游。
      await archive.write(date, key, table).catch((error: unknown) => log?.(`A 股存档 ${date}/${key} 写不进去`, error))
      return table
    },
    revision: () => revision,
  }
  return archive
}
