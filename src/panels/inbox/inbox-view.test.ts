// SPDX-License-Identifier: AGPL-3.0-only
import '../../i18n/test-locale'
import { describe, expect, it } from 'vite-plus/test'
import type { AgentId } from '../../connections/agent/agents'
import type { InboxEntry } from '../../connections/agent/inbox'
import { alertChartTarget, entryTitle, jumpSession, mergePages, sourceLabel } from './inbox-view'

const entry = (patch: Partial<InboxEntry> = {}): InboxEntry => ({
  id: 'a',
  ts: 1,
  source: 'openalice',
  body: '# 报告\n正文',
  files: [],
  readAt: null,
  origin: { kind: 'interactive', sessionId: 's', workspaceId: 'ws' },
  ...patch,
})

describe('收件箱的纯逻辑', () => {
  it('标题：自己的优先，没有取正文第一行', () => {
    expect(entryTitle(entry({ title: '自己的' }))).toBe('自己的')
    expect(entryTitle(entry())).toBe('报告')
    expect(entryTitle(entry({ body: ' ' }))).toBe('')
  })

  it('来源的名字：内置的有名字，别的写 id', () => {
    expect(sourceLabel('openalice')).toBe('OpenAlice')
    expect(sourceLabel('service')).toBe('本机服务')
    expect(sourceLabel('alerts')).toBe('价格告警')
    expect(sourceLabel('agent-x')).toBe('agent-x')
  })

  it('回到会话：只有带会话的 interactive、连着 Agent；OpenAlice 的条目在自带后端下回不去', () => {
    expect(jumpSession(entry(), 'openalice')).toEqual({ wsId: 'ws', sessionId: 's' })
    expect(jumpSession(entry(), null)).toBeNull()
    expect(jumpSession(entry(), 'builtin')).toBeNull()
    const own = entry({ source: 'agent', origin: { kind: 'interactive', sessionId: 's', workspaceId: 'builtin' } })
    expect(jumpSession(own, 'builtin')).toEqual({ wsId: 'builtin', sessionId: 's' })
    expect(jumpSession(entry({ origin: { kind: 'headless', runId: 'r' } }), 'openalice')).toBeNull()
    expect(jumpSession(entry({ origin: { kind: 'interactive', sessionId: 's' } }), 'openalice')).toBeNull()
  })

  it('回到会话：每种来源配每个后端，回不去的是 null（报告里没有 MCP 对话；OpenAlice 的只有它和模拟认得）', () => {
    // Record 让新增后端时这里编译不过，逼着补上它回不回得去。
    const expected: Record<AgentId, { alice: boolean; other: boolean }> = {
      openalice: { alice: true, other: true },
      sim: { alice: true, other: true },
      builtin: { alice: false, other: true },
      mcp: { alice: false, other: false },
    }
    for (const [agent, want] of Object.entries(expected) as [AgentId, (typeof expected)[AgentId]][]) {
      expect([agent, jumpSession(entry(), agent) !== null]).toEqual([agent, want.alice])
      expect([agent, jumpSession(entry({ source: 'agent' }), agent) !== null]).toEqual([agent, want.other])
    }
  })

  it('翻页合并：同一条只留第一页那份', () => {
    const merged = mergePages(
      [entry({ id: 'a' }), entry({ id: 'b' })],
      [entry({ id: 'b', body: 'old' }), entry({ id: 'c' })],
    )
    expect(merged.map((item) => item.id)).toEqual(['a', 'b', 'c'])
    expect(merged[1]!.body).not.toBe('old')
  })

  it('看图目标：价格告警和个股/封单异动回到品种与触发时刻，板块异动、多品种和普通报告返回 null', () => {
    expect(
      alertChartTarget(
        entry({
          source: 'alerts',
          ts: 1_700_000_000_000,
          facts: { kind: 'alert.price', subject: 'BTCUSDT.OKX' },
        }),
      ),
    ).toEqual({ symbol: 'BTCUSDT.OKX', at: 1_700_000_000_000 })

    expect(
      alertChartTarget(
        entry({
          source: 'cn-watch',
          ts: 1_700_000_010_000,
          facts: { kind: 'cn.limit_up', subject: '600519.XSHG', name: '贵州茅台' },
        }),
      ),
    ).toEqual({ symbol: '600519.XSHG', at: 1_700_000_010_000 })

    expect(
      alertChartTarget(
        entry({
          source: 'cn-watch',
          facts: { kind: 'cn.board', subject: 'BK0001', name: '算力' },
        }),
      ),
    ).toBeNull()

    expect(
      alertChartTarget(
        entry({
          source: 'alerts',
          ts: 1_700_000_020_000,
          title: '提醒触发：ETHUSDT.BINANCE',
          body: '**提醒触发**（需要处理）\n\n- 对象：ETHUSDT.BINANCE',
        }),
      ),
    ).toEqual({ symbol: 'ETHUSDT.BINANCE', at: 1_700_000_020_000 })

    expect(
      alertChartTarget(
        entry({
          source: 'alerts',
          title: '错过的提醒：BTCUSDT.OKX、ETHUSDT.OKX',
          body: '**错过的提醒**（需要处理）\n\n- 对象：BTCUSDT.OKX、ETHUSDT.OKX',
        }),
      ),
    ).toBeNull()

    expect(alertChartTarget(entry({ source: 'service', title: '回补完成' }))).toBeNull()
  })
})
