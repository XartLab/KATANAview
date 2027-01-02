// SPDX-License-Identifier: AGPL-3.0-only
import type { Text } from './message.ts'
import type { LockProblem } from './trade-archive.ts'
import { z } from 'zod'

// 盘口存档（#4040）的线上约定：设置、缺口与覆盖现状。纯类型与校验，不碰 Node 与 DOM（依赖规则 market-wire-pure）。

/** 容量上限的下限（字节）：保证装得下当天正在录的盘口。 */
export const BOOK_CAP_MIN = 1_000_000_000
/** 保留天数的上限（天）。 */
export const BOOK_DAYS_MAX = 30
/** 每侧最多录多少档（对齐 OKX books 频道 400 档上限）。 */
export const BOOK_DEPTH_MAX = 400

/** 盘口录制缺口原因：断线、序号跳号、校验失败重订、服务重启或未录制。绝不编造假盘口填补。 */
export type BookGapReason = 'disconnect' | 'seq_gap' | 'checksum' | 'restart' | 'unrecorded'

export type BookGap = {
  from: number
  to: number
  reason: BookGapReason
}

export type BookCoverage = {
  from: number
  to: number
  recording: boolean
  gaps: BookGap[]
}

export const bookArchiveInputSchema = z
  .object({
    enabled: z.boolean().optional(),
    instruments: z
      .array(z.string().min(1).max(64))
      .max(50)
      .refine((list) => new Set(list).size === list.length, 'duplicate symbol')
      .optional(),
    days: z.number().int().min(1).max(BOOK_DAYS_MAX).optional(),
    capBytes: z.number().int().min(BOOK_CAP_MIN).optional(),
    depthLimit: z.number().int().min(10).max(BOOK_DEPTH_MAX).optional(),
  })
  .strict()
export type BookArchiveInput = z.infer<typeof bookArchiveInputSchema>

export type BookArchiveItem = {
  symbol: string
  recording: boolean
  error?: Text
  from: number | null
  to: number | null
  gaps: BookGap[]
  bytes: number
}

export type BookArchiveStatus =
  | { available: false }
  | {
      available: true
      readOnly: boolean
      lockProblem?: LockProblem
      enabled: boolean
      days: number
      capBytes: number
      depthLimit: number
      usedBytes: number
      items: BookArchiveItem[]
    }
