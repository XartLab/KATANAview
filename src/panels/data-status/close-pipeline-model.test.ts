// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import type { PipelineRun, PipelineStage, PipelineState } from '../../connections/sources/close-pipeline'
import {
  activeStage,
  datasetCounts,
  defaultOpen,
  IDLE_POLL_MS,
  minutesSeconds,
  pollMs,
  RUNNING_POLL_MS,
  stageProgress,
  statusTone,
} from './close-pipeline-model'

const stage = (over: Partial<PipelineStage>): PipelineStage => ({
  id: 'fetch',
  state: 'pending',
  done: 0,
  total: 0,
  startedAt: null,
  endedAt: null,
  tookMs: null,
  counts: {},
  notes: [],
  ...over,
})
const run = (id: string, over: Partial<PipelineRun> = {}): PipelineRun => ({
  id,
  date: '2026-12-15',
  via: 'schedule',
  source: 'ashare',
  status: 'done',
  startedAt: 0,
  endedAt: 1,
  tookMs: 1,
  history: null,
  stages: [],
  ...over,
})
const state = (over: Partial<PipelineState>): PipelineState => ({
  source: 'ashare',
  running: null,
  lastSuccess: null,
  waiting: null,
  checking: false,
  runs: [],
  ...over,
})

describe('「数据 › 盘后」的纯逻辑', () => {
  it('在跑或服务在看该不该跑时每秒读、闲着每分钟读、读不到按闲着', () => {
    expect(pollMs(state({ running: run('a', { status: 'running' }) }))).toBe(RUNNING_POLL_MS)
    expect(pollMs(state({ checking: true }))).toBe(RUNNING_POLL_MS)
    expect(pollMs(state({}))).toBe(IDLE_POLL_MS)
    expect(pollMs(null)).toBe(IDLE_POLL_MS)
  })

  it('整次的语气：成功 ok、部分成功 warn、失败 danger、在跑 neutral', () => {
    expect(['done', 'partial', 'failed', 'running'].map((s) => statusTone(s as PipelineRun['status']))).toEqual([
      'ok',
      'warn',
      'danger',
      'neutral',
    ])
  })

  it('默认展开最上面那条（在跑的补跑排在下面也不展开它），没有记录是 null', () => {
    const running = run('r', { status: 'running', date: '2026-12-01' })
    expect(defaultOpen(state({ running, runs: [run('a'), running] }))).toBe('a')
    expect(defaultOpen(state({ runs: [run('b'), run('c')] }))).toBe('b')
    expect(defaultOpen(state({}))).toBeNull()
  })

  it('在跑的阶段、进度不超过总数、数据集的行数', () => {
    const fetch = stage({ state: 'running', done: 12, total: 10, counts: { members: 3, 'dataset:cn.limitUp': 52 } })
    expect(activeStage(run('a', { stages: [stage({ state: 'done' }), fetch] }))).toBe(fetch)
    expect(activeStage(null)).toBeNull()
    expect(stageProgress(fetch)).toEqual({ done: 10, total: 10 })
    expect(datasetCounts(fetch)).toEqual([{ id: 'cn.limitUp', rows: 52 }])
  })

  it('耗时拆成分与秒', () => {
    expect(minutesSeconds(65_400)).toEqual({ minutes: 1, seconds: 5 })
    expect(minutesSeconds(4_600)).toEqual({ minutes: 0, seconds: 5 })
  })
})
