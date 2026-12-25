// SPDX-License-Identifier: AGPL-3.0-only
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vite-plus/test'
import { activateLocale } from '../../i18n/i18n'
import { LossLimitsBody } from './LossLimitsBody'
import { rawPrint } from '@katanaview/execution/testing'
import { mountRisk, PERP, START, disposeEnvs } from './risk-test-env'
import { lossLimitsSpec } from './spec'

afterEach(disposeEnvs)

// 亏损限额面板的结构：限额、使用度条（role=meter）、估算标、触发状态、待生效的放宽、不经网关的标注。
// 点击与确认流程在 e2e/loss-limits.spec.ts 里测；检查与下锁在 execution 包的 risk 测试里测。

// 实时行情的订阅（useSyncExternalStore，没有服务端快照）在这里用不上：测试里的账户都是回放账户，价由场所给
vi.mock('../ledger-tables/use-ledger', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../ledger-tables/use-ledger')>()),
  usePrices: () => new Map<string, string>(),
}))

const mount = () => mountRisk((ctx) => <LossLimitsBody ctx={ctx} />)

describe('亏损限额面板', () => {
  it('账户内的统计与历史只读所选账户的视图；独立面板仍可看全部并重置', async () => {
    let selected: string | undefined
    const env = await mountRisk((ctx) => (
      <LossLimitsBody
        ctx={{
          ...ctx,
          instance: { ...ctx.instance, kind: selected === undefined ? 'riskManager' : 'accounts' },
          settings: { account: selected ?? '' },
        }}
      />
    ))
    await env.set({ kind: 'dailyLoss', value: '50', action: 'reduceOnly' })
    await env.loseTo(94)
    await env.evaluate()
    expect(env.execution.risk.view(env.account)?.history.length).toBeGreaterThan(0)
    const other = env.ledger.action(
      { type: 'account.create', name: '手工B', source: 'manual', currency: 'USDT' } as never,
      'ui',
    )
    if (!other.ok || !other.id) throw new Error('未生成手工账户')
    const view = vi.spyOn(env.execution.risk, 'view')
    selected = env.account
    const first = env.html()
    expect(first).toContain('1 条限额 · 越限 1')
    expect(first).not.toContain('手工B')
    expect(view).toHaveBeenCalledExactlyOnceWith(selected)
    view.mockClear()
    selected = other.id
    const second = env.html()
    expect(second).toContain('手工B')
    expect(second).not.toContain('回放A')
    expect(second).not.toContain('日亏限额')
    expect(view).toHaveBeenCalledExactlyOnceWith(selected)
    selected = ''
    expect(env.html()).not.toContain('回放A')
    env.execution.store.setState((state) => ({ ...state, riskStatus: 'unreadable' }))
    selected = env.account
    expect(env.html()).not.toContain('重置风控设置')
    selected = undefined
    const full = env.html()
    expect(full).toContain('重置风控设置')
    expect(full).toContain('回放A')
    expect(full).toContain('手工B')
  })

  it('规格：目录「表格」组的「风险管理」，已实装，没有设置页', async () => {
    expect(lossLimitsSpec.kind).toBe('riskManager')
    expect(lossLimitsSpec.tabs).toEqual([])
  })

  it('没设限额的账户：写「还没有限额」，今日盈亏与笔数照样给，标估算', async () => {
    const { html } = await mount()
    const out = html()
    expect(out).toContain('这个账户还没有限额')
    expect(out).toContain('今日 0.00 USDT（估算）· 开仓 0 笔')
    expect(out).toContain('添加限额…')
    expect(out).not.toContain('role="meter"')
  })

  it('越限的日亏：使用度条显示实际 120%（红），状态写「已触发」与动作，当前值标估算，账户标题行写锁', async () => {
    const env = await mount()
    await env.set({ kind: 'dailyLoss', value: '50', action: 'reduceOnly' })
    await env.loseTo(94)
    await env.evaluate()
    const out = env.html()
    expect(out).toContain('日亏限额')
    expect(out).toContain('50.00 USDT')
    expect(out).toContain('60.00 USDT')
    expect(out).toContain('估算')
    expect(out).toMatch(/aria-valuenow="120"/)
    expect(out).toContain('data-tone="danger" data-state="breach"')
    expect(out).toContain('已触发')
    expect(out).toContain('只许减仓')
    expect(out).toContain('账户被限额锁住')
  })

  it('账户标题行的锁和限额表同一行读同一次评估：锁住之后价又掉了，两处的当前值一样，不用锁住那一刻存下的数', async () => {
    const env = await mount()
    await env.set({ kind: 'dailyLoss', value: '50', action: 'reduceOnly' })
    await env.loseTo(94)
    await env.evaluate()
    env.fake.feed(PERP, [rawPrint(START + 30, 90, 1)])
    await env.evaluate()
    const out = env.html()
    const lock = /只许减仓 · 日亏限额 [^<]*?当前 ([\d,.]+ USDT)/.exec(out)?.[1]
    expect(lock).toBe('100.00 USDT')
    expect(out).toContain('>100.00 USDT<')
    expect(out).not.toContain('当前 60')
  })

  it('接近：使用度 80% 琥珀，状态写「接近」，没有锁', async () => {
    const env = await mount()
    await env.set({ kind: 'dailyLoss', value: '50', action: 'lock' })
    await env.loseTo(96)
    const out = env.html()
    expect(out).toContain('data-tone="warn" data-state="warn"')
    expect(out).toMatch(/aria-valuenow="80"/)
    expect(out).toContain('>接近<')
    expect(out).not.toContain('账户被限额锁住')
  })

  it('放宽待生效：写「放宽待生效」「旧限额继续管用」和倒计时，确认按钮在冷却里是灰的；旧值照常显示', async () => {
    const env = await mount()
    await env.set({ kind: 'maxTrades', value: '5', action: 'reduceOnly' })
    const loosened = await env.set({ kind: 'maxTrades', value: '10', action: 'reduceOnly' })
    expect(loosened).toMatchObject({ ok: true, effect: 'pending' })
    const out = env.html()
    expect(out).toContain('放宽待生效')
    expect(out).toContain('拟放宽至 10 笔')
    expect(out).toContain('旧限额继续管用')
    expect(out).toMatch(/剩 \d\d:\d\d:\d\d/)
    expect(out).toMatch(/<button[^>]*disabled=""[^>]*>确认放宽生效/)
    expect(out).toContain('>5 笔<')
  })

  it('单不是在这里下的账户（手工）：写「仅提示 · 拦不住下单」，不装作能拦', async () => {
    const env = await mount()
    const created = env.ledger.action(
      { type: 'account.create', name: '手工B', source: 'manual', currency: 'USDT' } as never,
      'ui',
    )
    expect(created.ok).toBe(true)
    // 手工账户在服务里没有网关，也就没有限额：说清楚，不装作能管
    expect(env.html()).toContain('手工B：单不是在这里下的')
  })
})

describe('亏损限额面板切到英文', () => {
  beforeAll(() => activateLocale('en'))
  afterAll(() => activateLocale('zh-CN'))
  it('没设限额的账户：标题、空态和按钮都是英文', async () => {
    const { html } = await mount()
    const out = html()
    expect(out).toContain('Loss limits')
    expect(out).toContain('This account has no limits yet.')
    expect(out).toContain('Add limit…')
    expect(out).not.toContain('还没有限额')
  })
})
