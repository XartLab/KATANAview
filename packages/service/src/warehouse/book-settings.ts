// SPDX-License-Identifier: AGPL-3.0-only
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'
import { bookArchiveInputSchema } from '@katanaview/market/wire/book-archive'
import { parseJsonWith } from '../safe-json.ts'

// 盘口存档设置（#4040）：开没开、录哪些品种、每侧录多少档、留几天、最多占多少空间。存在 <数据目录>/book-archive.json。

export type BookSettingsData = {
  enabled: boolean
  instruments: string[]
  days: number
  capBytes: number
  /** 每侧保留的盘口档位数（默认 100 档，覆盖核心挂单墙与热力区并控制落盘体积）。 */
  depthLimit: number
}

/**
 * 默认录三个核心 USDT 永续（与逐笔存档对齐），每侧 100 档，保留 7 天，容量上限 10 GB。
 * 依据见 docs/decisions.md（2027-01-02 实测 OKX 真实 400 档盘口与 zstd-3 压缩体积）。
 */
export const DEFAULT_BOOK_SETTINGS: BookSettingsData = {
  enabled: true,
  instruments: ['BTCUSDT-PERP.OKX', 'ETHUSDT-PERP.OKX', 'SOLUSDT-PERP.OKX'],
  days: 7,
  capBytes: 10 * 1024 ** 3,
  depthLimit: 100,
}

export type BookSettings = {
  get(): BookSettingsData
  readonly trusted: boolean
  set(patch: Partial<BookSettingsData>): Promise<void>
  reload(): Promise<void>
}

export async function openBookSettings(
  file: string | undefined,
  log?: (message: string, error?: unknown) => void,
): Promise<BookSettings> {
  let current = DEFAULT_BOOK_SETTINGS
  let trusted = true
  const read = async () => {
    if (!file) return
    try {
      current = { ...DEFAULT_BOOK_SETTINGS, ...parseJsonWith(await readFile(file, 'utf8'), bookArchiveInputSchema) }
      trusted = true
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return
      if (trusted) log?.('盘口存档设置读不出来，先用默认且不删旧文件', error)
      trusted = false
    }
  }
  await read()
  let tail: Promise<void> = Promise.resolve()
  const queue = (run: () => Promise<void>) => {
    const next = tail.then(run)
    tail = next.catch(() => {})
    return next
  }
  return {
    get: () => current,
    get trusted() {
      return trusted
    },
    reload: () => queue(read),
    set: (patch) =>
      queue(async () => {
        const given = Object.entries(patch).filter(([, value]) => value !== undefined)
        const merged: BookSettingsData = { ...current, ...Object.fromEntries(given) }
        if (file) {
          await mkdir(dirname(file), { recursive: true })
          await writeFile(`${file}.tmp`, JSON.stringify(merged))
          await rename(`${file}.tmp`, file)
        }
        current = merged
        trusted = true
      }),
  }
}
