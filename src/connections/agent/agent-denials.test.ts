// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import type { LogEntry } from '../../logging/log'
import { summarizeDenials, type DeniedFields } from './agent-denials'
import { DEFAULT_LEVELS, newGrant, type AgentGrant, type Levels } from './agent-permissions'

const grant = (levels: Partial<Levels> = {}, scope: AgentGrant['scope'] = 'all'): AgentGrant => ({
  ...newGrant({ kind: 'script', name: 'a' }, 1),
  levels: { ...DEFAULT_LEVELS, ...levels },
  scope,
})

let id = 0
const denied = (agent: string, fields: Partial<DeniedFields> = {}): LogEntry => ({
  id: ++id,
  at: 0,
  level: 'warn',
  source: 'agent',
  message: '被拒',
  data: { agent, denied: true, op: 'exec', resource: 'panels', reason: 'resource', ...fields },
})
const ran = (agent: string): LogEntry => ({
  id: ++id,
  at: 0,
  level: 'info',
  source: 'agent',
  message: '成功',
  data: { agent, op: 'exec' },
})

describe('summarizeDenials', () => {
  it('没有被拒就是空的', () => {
    expect(summarizeDenials([ran('script:a')], 'script:a', grant())).toEqual({ total: 0, resources: [], scope: 0 })
  })

  it('只数这个 Agent 自己的被拒，按资源分开数', () => {
    const entries = [
      denied('script:a'),
      denied('script:a'),
      denied('script:a', { resource: 'watch', op: 'alert' }),
      denied('script:b'),
      ran('script:a'),
    ]
    expect(summarizeDenials(entries, 'script:a', grant())).toEqual({
      total: 3,
      resources: [
        { resource: 'panels', count: 2 },
        { resource: 'watch', count: 1 },
      ],
      scope: 0,
    })
  })

  it('已经开启的资源不再提示，但被拒的总数还留着', () => {
    const summary = summarizeDenials([denied('script:a'), denied('script:a')], 'script:a', grant({ panels: 'ask' }))
    expect(summary).toEqual({ total: 2, resources: [], scope: 0 })
  })

  it('范围外和跨工作区的被拒算在范围上；范围改回全部以后不再提示', () => {
    const entries = [denied('script:a', { reason: 'scope' }), denied('script:a', { reason: 'cross' })]
    expect(summarizeDenials(entries, 'script:a', grant({ panels: 'allow' }, ['w1']))).toEqual({
      total: 2,
      resources: [],
      scope: 2,
    })
    expect(summarizeDenials(entries, 'script:a', grant({ panels: 'allow' })).scope).toBe(0)
  })

  it('待确认队列满了的被拒不提示开启（权限本来是够的）', () => {
    const entries = [denied('script:a', { reason: 'queue-full' })]
    expect(summarizeDenials(entries, 'script:a', grant({ panels: 'ask' }))).toEqual({
      total: 1,
      resources: [],
      scope: 0,
    })
  })

  it('不是 Agent 来源的日志、没有 data 的日志都跳过', () => {
    const other: LogEntry = { id: ++id, at: 0, level: 'info', source: 'connections', message: 'x' }
    const bare: LogEntry = { id: ++id, at: 0, level: 'info', source: 'agent', message: 'x' }
    expect(summarizeDenials([other, bare], 'script:a', grant()).total).toBe(0)
  })
})
