// SPDX-License-Identifier: AGPL-3.0-only
import type { TraceSpan } from './trace-spans'

// 时间线的夹具（测试与浏览器里画组件用；规格 #1067：全部数据驱动，夹具就能画出来）。

const T0 = 1_000_000

/** 一轮已经结束：2 次模型调用、3 次工具调用（第 2 次失败）、一段等待、一次交接，外加一个没有时间的孤立工具结果。 */
export const SETTLED_TURN: { spans: TraceSpan[]; now: number } = {
  now: T0 + 9000,
  spans: [
    { id: 'm1', kind: 'model', name: '', source: 'claude', startedAt: T0, endedAt: T0 + 800, status: 'done' },
    {
      id: 't1',
      parentId: 'm1',
      kind: 'tool',
      name: 'katana.describe',
      startedAt: T0 + 800,
      endedAt: T0 + 1500,
      status: 'done',
      input: '{"what":"workspace"}',
      output: 'workspace has a chart and a watchlist',
    },
    {
      id: 't2',
      parentId: 'm1',
      kind: 'tool',
      name: 'market.history',
      startedAt: T0 + 800,
      endedAt: T0 + 2600,
      status: 'failed',
      input: '{"symbol":"SIM-1"}',
      error: 'unknown symbol',
    },
    { id: 'w1', kind: 'wait', name: 'awaiting answer', startedAt: T0 + 2600, endedAt: T0 + 3600, status: 'done' },
    {
      id: 'h1',
      kind: 'handoff',
      name: 'hand off to backtest',
      source: 'backtest',
      startedAt: T0 + 3600,
      endedAt: T0 + 3700,
      status: 'done',
    },
    { id: 'm2', kind: 'model', name: '', source: 'claude', startedAt: T0 + 3700, endedAt: T0 + 4300, status: 'done' },
    {
      id: 't3',
      parentId: 'm2',
      kind: 'tool',
      name: 'analysis.stats',
      startedAt: T0 + 4300,
      endedAt: T0 + 9000,
      status: 'done',
      input: '{"count":200}',
      output: 'stats result',
    },
    { id: 'x1', kind: 'tool', name: 'orphan.result', startedAt: null, status: 'done' },
  ],
}

/** 一轮还在跑：第一次调用已回，第二次还没有结果。 */
export const RUNNING_TURN: { spans: TraceSpan[]; now: number } = {
  now: T0 + 3000,
  spans: [
    { id: 'm1', kind: 'model', name: '', startedAt: T0, endedAt: T0 + 500, status: 'done' },
    {
      id: 't1',
      parentId: 'm1',
      kind: 'tool',
      name: 'katana.describe',
      startedAt: T0 + 500,
      endedAt: T0 + 1200,
      status: 'done',
    },
    { id: 'm2', kind: 'model', name: '', startedAt: T0 + 1200, endedAt: T0 + 1600, status: 'done' },
    { id: 't2', parentId: 'm2', kind: 'tool', name: 'analysis.stats', startedAt: T0 + 1600, status: 'running' },
  ],
}
