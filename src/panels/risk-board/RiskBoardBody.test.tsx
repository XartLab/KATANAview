// SPDX-License-Identifier: AGPL-3.0-only
import { afterEach, describe, expect, it, vi } from 'vite-plus/test'
import { activateLocale } from '../../i18n/i18n'
import { rawPrint } from '@katanaview/execution/testing'
import { mountRisk, PERP, START, disposeEnvs } from '../loss-limits/risk-test-env'
import { RiskBoardBody } from './RiskBoardBody'
import { riskBoardSpec } from './spec'
import { CATALOG_ITEMS } from '../catalog'
import { isBuilt, specFor } from '../registry'

afterEach(disposeEnvs)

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

  it('切到英文：空态和底行都是英文', async () => {
    await activateLocale('en')
    try {
      const { html } = await mount()
      const out = html()
      expect(out).toContain('No limits yet')
      expect(out).toContain('Tables › Risk Management')
      expect(out).toContain('Set limits in Risk Management')
      expect(out).not.toContain('还没有限额')
    } finally {
      await activateLocale('zh-CN')
    }
  })

  it('越限：整格 is-breached，条满格，写「越限 120%」与动作；底行写账户被限额锁住', async () => {
    const env = await mount()
    await env.set({ kind: 'dailyLoss', value: '50', action: 'reduceOnly' })
    await env.loseTo(94)
    await env.evaluate()
    const out = env.html()
    expect(out).toContain('kc-rb-cell is-breached')
    expect(out).toContain('日亏限额')
    expect(out).toContain('当前 · 估算')
    expect(out).toContain('限额 50.00 USDT')
    expect(out).toContain('aria-valuenow="120"')
    expect(out).toContain('data-tone="danger" data-state="breach"')
    expect(out).toContain('预警 80%, 限额 100%')
    expect(out).toContain('越限 120%')
    expect(out).toContain('只许减仓 · 已锁')
    expect(out).toContain('账户被限额锁住')
    expect(out).toContain('越限 1 · 接近 0')
    // 底行只留交易锁、锁定原因的简称、计数和去风险管理的链接；没有给开发者看的话，也没有账户对照
    const bottom = out.slice(out.indexOf('<footer'))
    expect(bottom).toContain('A 账户只许减仓 · 日亏限额越限')
    expect(bottom).toContain('在风险管理里设置限额')
    expect(bottom).not.toContain('只显示')
    expect(bottom).not.toContain('回放A')
  })

  it('同一个数只在一处：格子里的当前值，底行不重复写（锁的原因里不带数）', async () => {
    const env = await mount()
    await env.set({ kind: 'dailyLoss', value: '50', action: 'reduceOnly' })
    await env.loseTo(94)
    await env.evaluate()
    // 锁住之后价又掉了：格子读的是现在这一次评估，底行不拿锁住那一刻的数来比
    env.fake.feed(PERP, [rawPrint(START + 30, 90, 1)])
    await env.evaluate()
    const out = env.html()
    const cell = /<span class="v">(?:<span class="k-live-flash">)?([^<]*)<\/span>/.exec(out)?.[1]
    expect(cell).toBe('100.00 USDT')
    const bottom = out.slice(out.indexOf('<footer'))
    expect(bottom).not.toMatch(/\d+\.\d\d/)
    expect(bottom).not.toContain('USDT')
  })

  it('接近：is-near，写「接近 80%」；交易锁没锁时 LED 是灭的、写「未锁」', async () => {
    const env = await mount()
    await env.set({ kind: 'dailyLoss', value: '50', action: 'lock' })
    await env.loseTo(96)
    const out = env.html()
    expect(out).toContain('kc-rb-cell is-near')
    expect(out).toContain('data-tone="warn" data-state="warn"')
    expect(out).toContain('接近 80%')
    expect(out).toContain('交易锁未锁')
    expect(out).not.toContain('账户被限额锁住')
  })

  it('全局交易锁锁上：底行写「已锁定，只许减仓」（和限额锁不是一回事）', async () => {
    const env = await mount()
    await env.set({ kind: 'maxTrades', value: '5', action: 'reduceOnly' })
    await env.execution.setLocked(true)
    await env.settle()
    const out = env.html()
    expect(out).toContain('交易锁已锁')
    expect(out).toContain('已锁定，只许减仓')
  })

  it('Top-1 集中度只有一个品种：写「不适用」的原因，不画条', async () => {
    const env = await mount()
    await env.set({ kind: 'topConcentration', value: '60', action: 'reduceOnly' })
    const out = env.html()
    expect(out).toContain('仓位不到两个品种，暂不适用')
    // 不适用只写一次，也不带越限动作
    expect(out.match(/不适用/g)).toHaveLength(1)
    expect(out).not.toContain('只许减仓')
    expect(out).not.toContain('正常')
    expect(out).not.toContain('role="meter"')
    // 没有当前值就不画读数窗：不放「—」占位
    expect(out).not.toContain('—')
    expect(out).not.toContain('k-lcd')
  })
})
