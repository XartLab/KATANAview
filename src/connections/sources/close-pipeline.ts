// SPDX-License-Identifier: AGPL-3.0-only
import { sharedEndpoint } from '../agent/builtin-chat'
import type { ServiceEndpoint } from '../service/local-service'

// A 股盘后管道（#2998，TSP I07）：本机服务收盘后取数、校验、重算增强表（packages/service/src/close-pipeline/），这里读它的状态与运行记录、
// 点「现在跑」。服务的包不进前端依赖图，响应的形状在这里自己校验：不认的阶段、说明丢掉，不编。

export type StageId = 'fetch' | 'validate' | 'compute'
export type StageState = 'pending' | 'running' | 'done' | 'partial' | 'failed' | 'skipped'
export type RunStatus = 'running' | 'done' | 'partial' | 'failed'
/** refill：存档补齐后，把按残缺历史算过的那天自动重算的一次。 */
export type RunVia = 'schedule' | 'catchUp' | 'manual' | 'refill'
export type NoteCode =
  | 'no_source'
  | 'universe'
  | 'not_ready'
  | 'not_on_date'
  | 'load_failed'
  | 'dataset_failed'
  | 'bad_rows'
  | 'gaps'
  | 'short'
  | 'write_failed'
  | 'interrupted'
  | 'error'

export type PipelineNote = {
  code: NoteCode
  level: 'info' | 'warn' | 'error'
  count?: number
  samples?: string[]
  dataset?: string
  detail?: string
}

export type PipelineStage = {
  id: StageId
  state: StageState
  done: number
  total: number
  startedAt: number | null
  endedAt: number | null
  /** 用了多少毫秒（真实时间）；没跑完是 null。 */
  tookMs: number | null
  counts: Record<string, number>
  notes: PipelineNote[]
}

export type PipelineRun = {
  id: string
  date: string
  via: RunVia
  source: string | null
  status: RunStatus
  startedAt: number
  endedAt: number | null
  tookMs: number | null
  /** 算增强表时最长的一段日线有几根；没到计算阶段是 null。 */
  history: number | null
  stages: PipelineStage[]
}

export type PipelineWaiting =
  | { date: string; reason: 'close' | 'data' | 'source'; detail?: string }
  /** 那天有了，存档里到那天的日线还不够增强表最长的回看窗口：已到 have 天，要 need 天。 */
  | { date: string; reason: 'history'; have: number; need: number }

export type PipelineState = {
  source: string | null
  running: PipelineRun | null
  lastSuccess: { date: string; endedAt: number; status: 'done' | 'partial' } | null
  waiting: PipelineWaiting | null
  /** 服务正在看该不该跑（看完可能马上起一次）。 */
  checking: boolean
  runs: PipelineRun[]
}

/** 「现在跑」的结果：error 是服务回的原因码（busy、invalid_date）；没连上服务是 'offline'。 */
export type StartReply = { ok: true; run: PipelineRun } | { ok: false; error: string }

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)
const num = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value)
const str = (value: unknown): value is string => typeof value === 'string'
const numOrNull = (value: unknown): number | null => (num(value) ? value : null)
const oneOf = <T extends string>(value: unknown, options: readonly T[]): value is T =>
  str(value) && (options as readonly string[]).includes(value)

const STAGES = ['fetch', 'validate', 'compute'] as const
const STAGE_STATES = ['pending', 'running', 'done', 'partial', 'failed', 'skipped'] as const
const STATUSES = ['running', 'done', 'partial', 'failed'] as const
const VIAS = ['schedule', 'catchUp', 'manual', 'refill'] as const
const LEVELS = ['info', 'warn', 'error'] as const
const CODES = [
  'no_source',
  'universe',
  'not_ready',
  'not_on_date',
  'load_failed',
  'dataset_failed',
  'bad_rows',
  'gaps',
  'short',
  'write_failed',
  'interrupted',
  'error',
] as const

function parseNote(value: unknown): PipelineNote | null {
  if (!isRecord(value) || !oneOf(value.code, CODES) || !oneOf(value.level, LEVELS)) return null
  const note: PipelineNote = { code: value.code, level: value.level }
  if (num(value.count)) note.count = value.count
  if (Array.isArray(value.samples)) note.samples = value.samples.filter(str)
  if (str(value.dataset)) note.dataset = value.dataset
  if (str(value.detail)) note.detail = value.detail
  return note
}

function parseStage(value: unknown): PipelineStage | null {
  if (!isRecord(value) || !oneOf(value.id, STAGES) || !oneOf(value.state, STAGE_STATES)) return null
  const counts: Record<string, number> = {}
  if (isRecord(value.counts))
    for (const [key, count] of Object.entries(value.counts)) if (num(count)) counts[key] = count
  return {
    id: value.id,
    state: value.state,
    done: num(value.done) ? value.done : 0,
    total: num(value.total) ? value.total : 0,
    startedAt: numOrNull(value.startedAt),
    endedAt: numOrNull(value.endedAt),
    tookMs: numOrNull(value.tookMs),
    counts,
    notes: Array.isArray(value.notes) ? value.notes.flatMap((note) => parseNote(note) ?? []) : [],
  }
}

export function parseRun(value: unknown): PipelineRun | null {
  if (!isRecord(value)) return null
  const { id, date, via, source, status, startedAt, endedAt, tookMs, history, stages } = value
  if (!str(id) || !str(date) || !oneOf(via, VIAS) || !oneOf(status, STATUSES) || !num(startedAt)) return null
  return {
    id,
    date,
    via,
    source: str(source) ? source : null,
    status,
    startedAt,
    endedAt: numOrNull(endedAt),
    tookMs: numOrNull(tookMs),
    history: numOrNull(history),
    stages: Array.isArray(stages) ? stages.flatMap((stage) => parseStage(stage) ?? []) : [],
  }
}

export function parsePipelineState(value: unknown): PipelineState | null {
  if (!isRecord(value) || !Array.isArray(value.runs)) return null
  const last = value.lastSuccess
  const waiting = value.waiting
  return {
    source: str(value.source) ? value.source : null,
    running: parseRun(value.running),
    lastSuccess:
      isRecord(last) && str(last.date) && num(last.endedAt) && oneOf(last.status, ['done', 'partial'] as const)
        ? { date: last.date, endedAt: last.endedAt, status: last.status }
        : null,
    waiting:
      isRecord(waiting) && str(waiting.date) && waiting.reason === 'history' && num(waiting.have) && num(waiting.need)
        ? { date: waiting.date, reason: 'history', have: waiting.have, need: waiting.need }
        : isRecord(waiting) && str(waiting.date) && oneOf(waiting.reason, ['close', 'data', 'source'] as const)
          ? { date: waiting.date, reason: waiting.reason, ...(str(waiting.detail) ? { detail: waiting.detail } : {}) }
          : null,
    checking: value.checking === true,
    runs: value.runs.flatMap((run) => parseRun(run) ?? []),
  }
}

type Fetch = (input: string, init?: RequestInit) => Promise<Response>

export function createClosePipelineClient(
  endpoint: () => Promise<ServiceEndpoint | null> = sharedEndpoint,
  fetchImpl: Fetch = (input, init) => fetch(input, init),
) {
  const call = async (path: string, init: RequestInit = {}): Promise<Response | null> => {
    const at = await endpoint()
    if (!at) return null
    try {
      return await fetchImpl(`${at.url}${path}`, {
        ...init,
        headers: {
          Authorization: `Bearer ${at.token}`,
          ...(init.body === undefined ? {} : { 'Content-Type': 'application/json' }),
        },
      })
    } catch {
      return null
    }
  }
  return {
    /** 读不到（没连服务、服务不是这一版）是 null。 */
    async get(): Promise<PipelineState | null> {
      const res = await call('/close-pipeline')
      return res?.ok ? parsePipelineState(await res.json().catch(() => null)) : null
    },
    /** 手动跑一次；date 不给是最近一个收了盘的交易日。 */
    async start(date?: string): Promise<StartReply> {
      const res = await call('/close-pipeline/run', { method: 'POST', body: JSON.stringify(date ? { date } : {}) })
      if (!res) return { ok: false, error: 'offline' }
      const body: unknown = await res.json().catch(() => null)
      if (!res.ok) return { ok: false, error: isRecord(body) && str(body.error) ? body.error : 'failed' }
      const run = isRecord(body) ? parseRun(body.run) : null
      return run ? { ok: true, run } : { ok: false, error: 'failed' }
    },
  }
}

export const closePipelineClient = createClosePipelineClient()
