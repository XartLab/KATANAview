import { describe, expect, it, vi } from 'vite-plus/test'
import { mountRisk } from '../loss-limits/risk-test-env'
import { RiskBoardBody } from './RiskBoardBody'
import { riskBoardSpec } from './spec'
import { CATALOG_ITEMS } from '../catalog'
import { isBuilt, specFor } from '../registry'

// 风险看板的结构：格子、三档的类名与文字、使用度条（role=meter）、估算标、底行的交易锁与账户锁。点击在 e2e/risk-board.spec.ts 里测。

vi.mock('../ledger-tables/use-ledger', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../ledger-tables/use-ledger')>()),
  usePrices: () => new Map<string, string>(),
}))

const mount = () => mountRisk((ctx) => <RiskBoardBody ctx={ctx} />)

describe('风险看板', () => {
  it('目录「量化」组里我们自己的入口，已实装，注册表里是这一份规格，没有设置页', () => {
    const items = CATALOG_ITEMS.filter((item) => item.kind === 'riskBoard')
    expect(items).toHaveLength(1)
    expect(items[0].source).toBe('KATANA')
    expect(isBuilt('riskBoard')).toBe(true)
    expect(specFor('riskBoard')).toBe(riskBoardSpec)
    expect(riskBoardSpec.tabs).toEqual([])
  })

  it('没有限额：写「还没有限额」，指到风险管理，不画格子', async () => {
    const { html } = await mount()
    const out = html()
    expect(out).toContain('还没有限额')
    expect(out).toContain('表格 › 风险管理')
    expect(out).not.toContain('kc-rb-cell')
  })

  it('越限：整格 is-breached，条满格，写「越限 276%」与动作；底行写账户被限额锁住和短码对照', async () => {
    const env = await mount()
    env.set({ kind: 'dailyLoss', value: '50', action: 'reduceOnly' })
    env.loseTo(94)
    env.gateway.risk.sync(env.account)
    const out = env.html()
    expect(out).toContain('kc-rb-cell is-breached')
    expect(out).toContain('日亏限额')
    expect(out).toContain('当前 · 估算')
    expect(out).toContain('限额 50.00 USDT')
    expect(out).toMatch(/aria-valuenow="100"/)
    expect(out).toContain('越限 120%')
    expect(out).toContain('只许减仓 · 已锁')
    expect(out).toContain('账户被限额锁住')
    expect(out).toContain('A 回放A')
    expect(out).toContain('越限 1 · 接近 0')
  })

  it('接近：is-near，写「接近 80%」；交易锁没锁时 LED 是灭的、写「未锁」', async () => {
    const env = await mount()
    env.set({ kind: 'dailyLoss', value: '50', action: 'lock' })
    env.loseTo(96)
    const out = env.html()
    expect(out).toContain('kc-rb-cell is-near')
    expect(out).toContain('接近 80%')
    expect(out).toContain('交易锁未锁')
    expect(out).not.toContain('账户被限额锁住')
  })

  it('全局交易锁锁上：底行写「已锁定，连平仓和撤单也拦」（和限额锁不是一回事）', async () => {
    const env = await mount()
    env.set({ kind: 'maxTrades', value: '5', action: 'reduceOnly' })
    env.gateway.setLocked(true)
    const out = env.html()
    expect(out).toContain('交易锁已锁')
    expect(out).toContain('已锁定，连平仓和撤单也拦')
  })

  it('Top-1 集中度只有一个品种：写「不适用」的原因，不画条', async () => {
    const env = await mount()
    env.set({ kind: 'topConcentration', value: '60', action: 'reduceOnly' })
    const out = env.html()
    expect(out).toContain('不到两个品种')
    expect(out).toContain('不适用')
    expect(out).not.toContain('正常')
    expect(out).not.toContain('role="meter"')
    // 没有当前值就不画读数窗：不放「—」占位
    expect(out).not.toContain('—')
    expect(out).not.toContain('k-lcd')
  })
})
