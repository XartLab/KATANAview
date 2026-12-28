// SPDX-License-Identifier: AGPL-3.0-only
import { readFile } from 'node:fs/promises'
import { tryParseJsonRecord } from '../safe-json.ts'

// 每个 schema × 品种 × 分区最近一次取数的结果（#1632，决策记录 0045 第 11 条）：落在分区文件旁边的小 JSON（<分区>.fetch.json），
// 体检命令的缺口一节读它，写出「上次为什么没补上」。它只是诊断记录，不是真相：覆盖区间与数据仍然只看帧索引，这份文件丢了、读不懂都只是少了一条原因。
// 只留最近一次（每次取数整份覆盖）：保留多条要定淘汰规则与条数上限，那些数没有依据；缺口一节只问「上次发生了什么」。
// 代价：同一分区里后来的取数（比如另一段成功了）会盖掉先前那一段的失败原因；读的一边按区间重叠判断，对不上就说没有这一段的记录。

export type FetchResult = 'rows' | 'confirmed-no-data' | 'source-returned-empty' | 'failed'

export type FetchOutcome = {
  /** 取数的墙钟（毫秒）。 */
  at: number
  source: string
  result: FetchResult
  /** 这次取数覆盖的区间 [from, to)（纳秒；跨分区的取数在每个分区里按分区裁开）。 */
  from: bigint
  to: bigint
  /** result 是 rows 时拿到几行。 */
  rows?: number
  /** result 是 failed 时的原因（错误信息，截断到 REASON_LIMIT 个字符）。 */
  reason?: string
}

export const OUTCOME_SUFFIX = '.fetch.json'
const VERSION = 1
/** 错误信息可能很长（上游把整页 HTML 当错误体回来）：只留够读的开头，文件不跟着变大。 */
export const REASON_LIMIT = 300

const RESULTS: ReadonlySet<string> = new Set<FetchResult>([
  'rows',
  'confirmed-no-data',
  'source-returned-empty',
  'failed',
])

export function encodeOutcome(outcome: FetchOutcome): string {
  return JSON.stringify({
    v: VERSION,
    at: outcome.at,
    source: outcome.source,
    result: outcome.result,
    from: outcome.from.toString(),
    to: outcome.to.toString(),
    ...(outcome.rows === undefined ? {} : { rows: outcome.rows }),
    ...(outcome.reason === undefined ? {} : { reason: outcome.reason.slice(0, REASON_LIMIT) }),
  })
}

/** 读不懂（不是 JSON、版本不认识、字段不对）一律当没有：不迁移，不报错。 */
export function decodeOutcome(text: string): FetchOutcome | null {
  try {
    const body = tryParseJsonRecord(text)
    if (!body) return null
    if (body.v !== VERSION) return null
    if (typeof body.at !== 'number' || typeof body.source !== 'string') return null
    if (typeof body.result !== 'string' || !RESULTS.has(body.result)) return null
    if (typeof body.from !== 'string' || typeof body.to !== 'string') return null
    if (!/^\d+$/.test(body.from) || !/^\d+$/.test(body.to)) return null
    return {
      at: body.at,
      source: body.source,
      result: body.result as FetchResult,
      from: BigInt(body.from),
      to: BigInt(body.to),
      ...(typeof body.rows === 'number' ? { rows: body.rows } : {}),
      ...(typeof body.reason === 'string' ? { reason: body.reason } : {}),
    }
  } catch {
    return null
  }
}

export async function readOutcome(path: string): Promise<FetchOutcome | null> {
  const text = await readFile(path, 'utf8').catch(() => null)
  return text === null ? null : decodeOutcome(text)
}

export type RecordedOutcome = { partition: string; outcome: FetchOutcome }

/** 一次取数的描述（记录时写进每个涉及的分区）。 */
export type FetchRecord = Omit<FetchOutcome, 'at'>
