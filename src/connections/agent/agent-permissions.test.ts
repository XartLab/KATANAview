// SPDX-License-Identifier: AGPL-3.0-only
import '../../i18n/test-locale'
import { describe, expect, it } from 'vite-plus/test'
import {
  agentKey,
  checkIdentity,
  clampLevel,
  decide,
  decodeAgentPermissions,
  DEFAULT_LEVELS,
  firstOpenLevel,
  levelBlockedReason,
  newGrant,
  normalizeLevels,
  parseAgentKey,
  PRESETS,
  presetOf,
  RESOURCE_INFO,
  RESOURCES,
  strictest,
  type AgentGrant,
  type Levels,
} from './agent-permissions'

const grant = (levels: Partial<Levels>, scope: AgentGrant['scope'] = 'all'): AgentGrant => ({
  ...newGrant({ kind: 'script', name: 't' }, 1),
  levels: { ...DEFAULT_LEVELS, ...levels },
  scope,
})

describe('档位', () => {
  it('每项资源的每一档：能选的原样，选不了的只往更严压', () => {
    for (const resource of RESOURCES) {
      for (const level of ['allow', 'ask', 'deny'] as const) {
        const clamped = clampLevel(resource, level)
        expect(RESOURCE_INFO[resource].levels).toContain(clamped)
        if (RESOURCE_INFO[resource].levels.includes(level)) expect(clamped).toBe(level)
      }
    }
    expect(clampLevel('orders', 'allow')).toBe('ask')
    expect(clampLevel('ledgerWrite', 'allow')).toBe('ask')
    expect(clampLevel('state', 'ask')).toBe('deny')
    expect(clampLevel('tradeRead', 'ask')).toBe('deny')
    expect(clampLevel('panels', 'whatever')).toBe('deny')
  })

  it('灰掉的档位写明原因，能选的没有；一键开启先问、读才直接允许', () => {
    for (const resource of RESOURCES)
      for (const level of ['deny', 'ask', 'allow'] as const)
        expect(levelBlockedReason(resource, level) === null).toBe(RESOURCE_INFO[resource].levels.includes(level))
    expect(levelBlockedReason('orders', 'allow')).toContain('下单必须经人确认')
    expect(levelBlockedReason('ledgerWrite', 'allow')).toContain('台账补录必须经人确认')
    expect(levelBlockedReason('state', 'ask')).toContain('等人确认')
    expect(RESOURCES.map(firstOpenLevel)).toEqual(['allow', 'allow', 'ask', 'ask', 'ask', 'ask'])
  })

  it('strictest：拒绝 > 先问 > 允许', () => {
    expect(strictest(['allow', 'ask', 'allow'])).toBe('ask')
    expect(strictest(['allow', 'deny', 'ask'])).toBe('deny')
    expect(strictest(['allow'])).toBe('allow')
  })

  it('默认档只有读界面状态', () => {
    expect(RESOURCES.filter((resource) => DEFAULT_LEVELS[resource] !== 'deny')).toEqual(['state'])
  })

  it('三个预设都在每项资源的合法档位里，并能认回来', () => {
    for (const preset of PRESETS) {
      for (const resource of RESOURCES) expect(RESOURCE_INFO[resource].levels).toContain(preset.levels[resource])
      expect(presetOf(preset.levels)).toBe(preset.id)
    }
    expect(presetOf({ ...DEFAULT_LEVELS, panels: 'allow' })).toBeNull()
  })

  it('normalizeLevels：手改存储也放不出订单允许', () => {
    expect(normalizeLevels({ orders: 'allow', ledgerWrite: 'allow', panels: 'allow', junk: 'allow' })).toEqual({
      ...DEFAULT_LEVELS,
      orders: 'ask',
      ledgerWrite: 'ask',
      panels: 'allow',
    })
  })
})

describe('decide', () => {
  it('每项资源 × 每一档', () => {
    for (const resource of RESOURCES) {
      for (const level of RESOURCE_INFO[resource].levels) {
        expect(decide(grant({ [resource]: level }), { resources: [resource] }).level).toBe(level)
      }
    }
  })

  it('没登记的 Agent 按默认档：只有读界面状态放行', () => {
    for (const resource of RESOURCES)
      expect(decide(undefined, { resources: [resource] }).level).toBe(resource === 'state' ? 'allow' : 'deny')
  })

  it('deny 优先：一次调用碰到两项资源，取最严的一档，并说是哪一项挡的', () => {
    const decision = decide(grant({ panels: 'allow', watch: 'deny' }), { resources: ['panels', 'watch'] })
    expect(decision).toMatchObject({ level: 'deny', resource: 'watch' })
    expect(decide(grant({ panels: 'allow', watch: 'ask' }), { resources: ['panels', 'watch'] })).toMatchObject({
      level: 'ask',
      resource: 'watch',
    })
  })

  it('范围：指定的工作区之外拒绝，之内照档位', () => {
    const scoped = grant({ panels: 'allow' }, ['ws-a'])
    expect(decide(scoped, { resources: ['panels'], workspaces: ['ws-a'] }).level).toBe('allow')
    expect(decide(scoped, { resources: ['panels'], workspaces: ['ws-b'] })).toMatchObject({
      level: 'deny',
      reason: 'scope',
    })
    expect(decide(grant({ panels: 'allow' }), { resources: ['panels'], workspaces: ['ws-b'] }).level).toBe('allow')
  })

  it('范围只管有工作区的资源：自选提醒没有工作区，不受范围限制', () => {
    const scoped = grant({ watch: 'allow' }, ['ws-a'])
    expect(decide(scoped, { resources: ['watch'], workspaces: ['ws-b'] }).level).toBe('allow')
    expect(decide(grant({ watch: 'allow' }, []), { resources: ['watch'] }).level).toBe('allow')
  })

  it('范围是空的：任何有工作区的调用都拒绝；新建的工作区不在指定范围里', () => {
    const none = grant({ panels: 'allow' }, [])
    expect(decide(none, { resources: ['panels'], workspaces: ['ws-1'] }).level).toBe('deny')
  })

  it('跨工作区的改动：范围不是全部就一律拒绝，是全部就照档位', () => {
    const call = { resources: ['panels'] as const, workspaces: ['ws-a'], crossWorkspace: true }
    expect(decide(grant({ panels: 'allow' }, ['ws-a']), call)).toMatchObject({ level: 'deny', reason: 'cross' })
    expect(decide(grant({ panels: 'allow' }), call).level).toBe('allow')
    expect(decide(grant({ panels: 'ask' }), call).level).toBe('ask')
  })

  it('读了存储里的不合法档：压成合法的再判', () => {
    const forged = { ...grant({}), levels: { ...DEFAULT_LEVELS, orders: 'allow' as never } }
    expect(decide(forged, { resources: ['orders'] }).level).toBe('ask')
  })
})

describe('身份', () => {
  it('必须有 kind 和名字', () => {
    expect(typeof checkIdentity(undefined)).toBe('string')
    expect(typeof checkIdentity({ kind: 'script' })).toBe('string')
    expect(typeof checkIdentity({ kind: 'script', name: '  ' })).toBe('string')
    expect(typeof checkIdentity({ kind: 'robot', name: 'x' })).toBe('string')
    expect(typeof checkIdentity({ kind: 'script', name: 'x'.repeat(65) })).toBe('string')
    expect(typeof checkIdentity({ kind: 'script', name: 'a<b>' })).toBe('string')
  })

  it('合法的身份去掉首尾空格，授权键是 kind:name，会话只是附带', () => {
    const identity = checkIdentity({ kind: 'openalice', name: ' ws-1 ', session: 's9' })
    expect(identity).toEqual({ kind: 'openalice', name: 'ws-1', session: 's9' })
    expect(agentKey(identity as { kind: 'openalice'; name: string })).toBe('openalice:ws-1')
  })

  it('命令行 Agent（经 MCP 来的）认 cli，授权键是 cli:<令牌名>，新登记只有默认档；授权键能拆回 cli', () => {
    const identity = checkIdentity({ kind: 'cli', name: 'claude-code' })
    expect(identity).toEqual({ kind: 'cli', name: 'claude-code' })
    expect(agentKey(identity as { kind: 'cli'; name: string })).toBe('cli:claude-code')
    expect(newGrant({ kind: 'cli', name: 'claude-code' }, 1)).toMatchObject({ kind: 'cli', levels: DEFAULT_LEVELS })
    expect(parseAgentKey('cli:claude-code')).toEqual({ kind: 'cli', name: 'claude-code' })
  })
})

describe('decodeAgentPermissions', () => {
  it('格式不认就当没有', () => {
    expect(decodeAgentPermissions(null).agents).toEqual({})
    expect(decodeAgentPermissions({ version: 2, agents: {} }).agents).toEqual({})
  })

  it('读出来的一律压一遍，键与身份对不上的丢掉', () => {
    const decoded = decodeAgentPermissions({
      version: 1,
      agents: {
        'script:a': {
          kind: 'script',
          name: 'a',
          levels: { orders: 'allow', state: 'allow' },
          scope: ['w1', 3],
          createdAt: 5,
        },
        'script:b': { kind: 'script', name: 'not-b', levels: {}, scope: 'all', createdAt: 5 },
        'script:c': 'junk',
      },
    })
    expect(Object.keys(decoded.agents)).toEqual(['script:a'])
    expect(decoded.agents['script:a']).toMatchObject({ levels: { orders: 'ask', state: 'allow' }, scope: ['w1'] })
  })
})
