// SPDX-License-Identifier: AGPL-3.0-only
// 注意力路由的状态与决策日志（决策记录 0057 第 5 节）：状态存数据目录的 attention/state.json（变化后防抖写盘，原子替换），
// 决策日志追加到 attention/log.jsonl（一行一条，超过上限滚掉最旧的）。核心包不碰盘，这里是它在服务里的那一半。
// 写盘失败只记日志，不抛：推送比存盘重要。不给目录就只在内存里（测试、没有数据目录的运行）。
import { appendFileSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  DEFAULT_PARAMS,
  SESSIONS,
  createState,
  type AttentionParams,
  type AttentionState,
  type LogRow,
} from '@katanaview/attention'

/** 状态变化后等多久再写盘。起步值，待定（#2209）。 */
export const STATE_DEBOUNCE_MS = 2000
/** 决策日志最多留多少行。起步值，待定（#2209）：每条事件一行，约 300 字节，5000 行约 1.5 MB。 */
export const LOG_MAX_ROWS = 5000

export type AttentionStore = {
  params: AttentionParams
  state(): AttentionState
  /** 换上新状态；persist 为 false 时只改内存（定时的预算更新在门槛价没动时不必写盘）。 */
  update(next: AttentionState, persist?: boolean): void
  /** 追加一行决策日志。 */
  append(row: LogRow): void
  /** 把还没写的状态立刻写盘（关服务时调）。 */
  flush(): void
  close(): void
}

export type AttentionStoreOptions = {
  /** 存在这个目录下（state.json、log.jsonl）；不给就只在内存里。 */
  dir?: string
  params?: AttentionParams
  /** 起一个一次性的定时器（防抖用）；返回取消函数。 */
  after: (ms: number, run: () => void) => () => void
  debounceMs?: number
  logMaxRows?: number
  log?: (message: string, error?: unknown) => void
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)
const isCount = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value) && value >= 0
const isBeta = (value: unknown): boolean => isRecord(value) && isCount(value.a) && isCount(value.b)

/** 读回来的状态认形状：对不上整份丢掉，从头开始（不拼凑，坏数据不该把门槛价与处理概率带偏）。 */
export function parseState(value: unknown): AttentionState | null {
  if (!isRecord(value) || !isRecord(value.lambda) || !Array.isArray(value.interrupts)) return null
  if (!SESSIONS.every((session) => isCount((value.lambda as Record<string, unknown>)[session]))) return null
  const interrupts = value.interrupts.every(
    (item) =>
      isRecord(item) && typeof item.at === 'number' && SESSIONS.includes(item.session as (typeof SESSIONS)[number]),
  )
  if (!interrupts) return null
  if (value.stepAt !== null && typeof value.stepAt !== 'number') return null
  if (!isRecord(value.nudges) || !Object.values(value.nudges).every(isBeta)) return null
  if (
    !isRecord(value.outcomes) ||
    !Object.values(value.outcomes).every((byBucket) => isRecord(byBucket) && Object.values(byBucket).every(isBeta))
  )
    return null
  return value as unknown as AttentionState
}

export function createAttentionStore(options: AttentionStoreOptions): AttentionStore {
  const params = options.params ?? DEFAULT_PARAMS
  const log = options.log ?? (() => {})
  const debounceMs = options.debounceMs ?? STATE_DEBOUNCE_MS
  const maxRows = options.logMaxRows ?? LOG_MAX_ROWS
  const stateFile = options.dir && join(options.dir, 'state.json')
  const logFile = options.dir && join(options.dir, 'log.jsonl')

  let state = createState(params)
  let rows = 0
  let dirty = false
  let cancel: (() => void) | null = null

  if (options.dir && stateFile && logFile) {
    try {
      mkdirSync(options.dir, { recursive: true })
      if (existsSync(stateFile)) {
        const parsed = parseState(JSON.parse(readFileSync(stateFile, 'utf-8')) as unknown)
        if (parsed) state = parsed
        else log('attention state file has an unexpected shape; starting from scratch')
      }
      if (existsSync(logFile)) rows = readFileSync(logFile, 'utf-8').split('\n').filter(Boolean).length
    } catch (error) {
      log('attention state could not be read; starting from scratch', error)
    }
  }

  const write = () => {
    cancel = null
    if (!dirty || !stateFile) return
    dirty = false
    try {
      const tmp = `${stateFile}.tmp`
      writeFileSync(tmp, `${JSON.stringify(state)}\n`, 'utf-8')
      renameSync(tmp, stateFile)
    } catch (error) {
      log('attention state could not be written', error)
    }
  }

  return {
    params,
    state: () => state,
    update(next, persist = true) {
      state = next
      if (!persist || !stateFile) return
      dirty = true
      cancel ??= options.after(debounceMs, write)
    },
    append(row) {
      if (!logFile) return
      try {
        appendFileSync(logFile, `${JSON.stringify(row)}\n`, 'utf-8')
        rows += 1
        if (rows > maxRows) {
          // 超过上限：滚掉最旧的，只留最新的 maxRows 行。
          const kept = readFileSync(logFile, 'utf-8').split('\n').filter(Boolean).slice(-maxRows)
          const tmp = `${logFile}.tmp`
          writeFileSync(tmp, `${kept.join('\n')}\n`, 'utf-8')
          renameSync(tmp, logFile)
          rows = kept.length
        }
      } catch (error) {
        log('attention decision log could not be written', error)
      }
    },
    flush() {
      cancel?.()
      write()
    },
    close() {
      cancel?.()
      write()
    },
  }
}
