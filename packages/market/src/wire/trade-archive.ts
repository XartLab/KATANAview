// SPDX-License-Identifier: AGPL-3.0-only
import type { Text } from './message.ts'
import { z } from 'zod'

// 逐笔存档（#1786）的线上约定：设置与现状（tradeArchive.get / tradeArchive.set）。足迹柱的编码在 recorded-bars.ts。
// 纯类型与校验，不碰 Node 与 DOM（依赖规则 market-wire-pure）。

/** 容量上限的下限（字节）：要装得下当天正在录的，不然删旧的也腾不出地方。默认三个品种一天约 0.03 GB（trade-settings.ts 的实测），取 1 GB 够再录几十个。 */
export const TRADE_CAP_MIN = 1_000_000_000
/** 保留天数的上限：OKX 的历史逐笔只给最近 3 个月（adapter.ts 的 HISTORY_TRADES_WINDOW_MS），再长补不到。 */
export const TRADE_DAYS_MAX = 89

/** 改设置：只写要改的项。 */
export const tradeArchiveInputSchema = z
  .object({
    enabled: z.boolean().optional(),
    instruments: z
      .array(z.string().min(1).max(64))
      .max(500)
      .refine((list) => new Set(list).size === list.length, 'duplicate symbol')
      .optional(),
    days: z.number().int().min(1).max(TRADE_DAYS_MAX).optional(),
    capBytes: z.number().int().min(TRADE_CAP_MIN).optional(),
    /** 往回补多深：recent 只补最近几天，all 补满保留天数。 */
    backfill: z.enum(['recent', 'all']).optional(),
    /**
     * 调小天数或上限会删掉存过的时，要带上回的现状里 confirm.token 才改。没带、或会删的跟那时说的已经不一样了：不改、不删，
     * 重新写明会删多少。
     */
    confirm: z.string().max(64).optional(),
  })
  .strict()
export type TradeArchiveInput = z.infer<typeof tradeArchiveInputSchema>

export type TradeArchiveItem = {
  symbol: string
  /** 正在收实时成交。 */
  recording: boolean
  error?: Text
  /** 从现在往回连续有记录到哪一刻；还没有是 null。 */
  reached: number | null
  /** 存着的最后一笔。 */
  to: number | null
  /** 还在往回补。 */
  filling: boolean
  /** 存着的里头缺了几段；lost 是不会再补的（交易所给不出，或早于往回补的那几天）。 */
  gaps: { from: number; to: number; lost: boolean }[]
  bytes: number
}

/** 数据目录的写入锁不是被别的进程占着、而是建不了：磁盘不支持硬链接（换磁盘才行），或一时出错（服务每隔一会儿自己再试）。 */
export type LockProblem = 'no_hard_links' | 'lock_failed'

/** 现状。available 为假：服务没有数据目录或仓库打不开，不录。readOnly：写入锁在另一个本机服务手里，由它录。 */
export type TradeArchiveStatus =
  | { available: false }
  | {
      available: true
      readOnly: boolean
      /** 只读是因为写入锁建不了；没有就是别的服务在录。 */
      lockProblem?: LockProblem
      enabled: boolean
      days: number
      capBytes: number
      backfill: 'recent' | 'all'
      usedBytes: number
      /** 按保留天数与容量，往回补到哪一刻为止。 */
      target: number
      error?: string
      items: TradeArchiveItem[]
      /** 刚才那次改动会删掉这么多，没得到确认所以没改：days 是涉及几个 UTC 日，token 认的是会删的这些文件。 */
      confirm?: { days: number; bytes: number; token: string }
      /** 刚才要加的品种录不了的原因，什么也没改。 */
      refused?: Text
    }
