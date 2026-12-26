// SPDX-License-Identifier: AGPL-3.0-only
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'
import { TRADE_CAP_MIN, tradeArchiveInputSchema } from '@katanaview/market/wire/trade-archive'
import { z } from 'zod'

// 逐笔存档的设置（#1786）：录哪些品种、留几天、最多占多少。存在 <数据目录>/trade-archive.json，设置里能改；文件读不懂就用默认。

export type TradeSettingsData = {
  /** 永续的统一品种名。 */
  instruments: string[]
  days: number
  capBytes: number
  /** 因为到了容量上限删到了哪一天（1970 起的天数）：不再往这天以前补，不然补了又删。上限调大时清掉。 */
  evicted: number | null
}

/**
 * 默认录三个 USDT 永续、留 30 天。
 * 上限 6 GB：CAP_BASIS_PLACEHOLDER
 */
export const DEFAULT_TRADE_SETTINGS: TradeSettingsData = {
  instruments: ['BTCUSDT-PERP.OKX', 'ETHUSDT-PERP.OKX', 'SOLUSDT-PERP.OKX'],
  days: 30,
  capBytes: Math.max(TRADE_CAP_MIN, 6_000_000_000),
  evicted: null,
}

const fileSchema = tradeArchiveInputSchema.extend({ evicted: z.number().int().nullable().optional() })

export type TradeSettings = {
  get(): TradeSettingsData
  set(patch: Partial<TradeSettingsData>): Promise<void>
}

export async function openTradeSettings(
  file: string | undefined,
  log?: (message: string, error?: unknown) => void,
): Promise<TradeSettings> {
  let current = DEFAULT_TRADE_SETTINGS
  if (file)
    try {
      current = { ...current, ...fileSchema.parse(JSON.parse(await readFile(file, 'utf8'))) }
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') log?.('逐笔存档的设置读不懂，用默认的', error)
    }
  let tail: Promise<void> = Promise.resolve()
  return {
    get: () => current,
    set(patch) {
      const next = tail.then(async () => {
        const merged = { ...current }
        if (patch.instruments !== undefined) merged.instruments = patch.instruments
        if (patch.days !== undefined) merged.days = patch.days
        if (patch.capBytes !== undefined) merged.capBytes = patch.capBytes
        if (patch.evicted !== undefined) merged.evicted = patch.evicted
        if (file) {
          await mkdir(dirname(file), { recursive: true })
          await writeFile(`${file}.tmp`, JSON.stringify(merged))
          await rename(`${file}.tmp`, file)
        }
        current = merged
      })
      tail = next.catch(() => {})
      return next
    },
  }
}
