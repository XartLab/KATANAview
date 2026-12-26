// SPDX-License-Identifier: AGPL-3.0-only
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'
import { tradeArchiveInputSchema } from '@katanaview/market/wire/trade-archive'
import { z } from 'zod'

// 逐笔存档的设置（#1786）：开没开、录哪些品种、留几天、最多占多少、往回补多深。存在 <数据目录>/trade-archive.json，设置里能改；文件读不懂就用默认。

export type TradeSettingsData = {
  /** 总开关：关了不录也不补，存过的留着。 */
  enabled: boolean
  /** 永续的统一品种名。 */
  instruments: string[]
  days: number
  capBytes: number
  /** 往回补多深：recent 只补最近 RECENT_DAYS 天，all 补满保留天数。只管补过去的，新录的都留满 days。 */
  backfill: 'recent' | 'all'
  /** 因为到了容量上限删到了哪一天（1970 起的天数）：不再往这天以前补，不然补了又删。上限调大时清掉。 */
  evicted: number | null
}

/**
 * 默认往回补几天：三个默认品种补满 30 天要从交易所取约 9 GB、连着跑五天半，3 天约 0.7 GB、11 小时
 * （2026-12-26 实测：每页 100 笔连响应头约 2 KB，近 30 天三个品种共 4.37 亿个成交号、近 3 天 3460 万个，按限频一秒约 900 个），
 * 第一次打开不该一声不响下载那么多；更早的由用户在设置里点「往回补满」。
 */
export const RECENT_DAYS = 3

/**
 * 默认录三个 USDT 永续、留 30 天。
 * 上限 3 GB 按实测推（2026-12-26，真 OKX）：BTC 整整 24 小时 502 万个成交号落盘 18.1 MB（每号 3.61 字节）；
 * ETH、SOL 录了 4–6 小时，每号 2.92、1.93 字节，按近 24 小时的 432 万、70 万号折 12.6 MB、1.4 MB。合约 32 MB 一天、30 天 1 GB。
 * 近几天里最忙的一天（680 万、690 万、120 万）约 47 MB，30 天都这么忙是 1.4 GB。取它的两倍多，留给多录几个品种。
 */
export const DEFAULT_TRADE_SETTINGS: TradeSettingsData = {
  enabled: true,
  instruments: ['BTCUSDT-PERP.OKX', 'ETHUSDT-PERP.OKX', 'SOLUSDT-PERP.OKX'],
  days: 30,
  capBytes: 3 * 1024 ** 3,
  backfill: 'recent',
  evicted: null,
}

const fileSchema = tradeArchiveInputSchema
  .omit({ confirm: true })
  .extend({ evicted: z.number().int().nullable().optional() })

export type TradeSettings = {
  get(): TradeSettingsData
  set(patch: Partial<TradeSettingsData>): Promise<void>
  /** 重读文件：接手别的进程录的时候，设置可能被它改过。 */
  reload(): Promise<void>
}

export async function openTradeSettings(
  file: string | undefined,
  log?: (message: string, error?: unknown) => void,
): Promise<TradeSettings> {
  let current = DEFAULT_TRADE_SETTINGS
  const reload = async () => {
    if (!file) return
    try {
      current = { ...DEFAULT_TRADE_SETTINGS, ...fileSchema.parse(JSON.parse(await readFile(file, 'utf8'))) }
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') log?.('逐笔存档的设置读不懂，用默认的', error)
    }
  }
  await reload()
  let tail: Promise<void> = Promise.resolve()
  return {
    get: () => current,
    reload,
    set(patch) {
      const next = tail.then(async () => {
        const given = Object.entries(patch).filter(([, value]) => value !== undefined)
        const merged: TradeSettingsData = { ...current, ...Object.fromEntries(given) }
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
