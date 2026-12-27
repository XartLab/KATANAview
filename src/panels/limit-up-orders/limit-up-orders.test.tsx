// SPDX-License-Identifier: AGPL-3.0-only
import { readdirSync, readFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { i18n } from '@lingui/core'
import { I18nProvider } from '@lingui/react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vite-plus/test'
import { TRADING_OPS } from '@katanaview/market/wire/trading'
import type { LimitUpState } from '../../execution/client'
import { PanelHostContext, type PanelHost } from '../kit/host'
import { DraftList } from './DraftList'
import { blankForm, exampleForms, formOf, reasonText, ruleOf, ruleText, type Draft } from './limit-up-model'
import { PlacedTable } from './PlacedTable'

const AT = Date.parse('2026-12-25T10:05:00+08:00')
const DRAFT: Draft = {
  id: 'aaaaaaaa-0000-4000-8000-000000000001',
  rule: 'r1',
  ruleName: '首板',
  mode: 'queue',
  day: '2026-12-25',
  account: 'paper',
  symbol: 'XSHG:600001',
  name: '甲股份',
  reasons: [{ kind: 'streak', value: 1, min: 1, max: 1 }],
  asOf: AT,
  createdAt: AT,
  validUntil: Date.parse('2026-12-25T15:00:00+08:00'),
  state: 'draft',
  version: 1,
  epoch: 'e1',
  quote: { at: AT, last: '11', limitUp: '11', limitDown: '9', sealed: true },
  ticket: { price: '11', qty: '900', cash: '9905.10', fees: '5.10', lotMin: 100, lotStep: 100, settlement: 'T+1' },
  picked: true,
  changes: [],
  confirmedAt: null,
  order: null,
  message: null,
  next: null,
} as unknown as Draft

const STATE: LimitUpState = {
  epoch: 'e1',
  day: '2026-12-25',
  open: true,
  settings: { account: 'paper', dayCash: '50000' },
  rules: [],
  scans: [],
  drafts: [DRAFT],
  fills: [],
  usedToday: '0',
  error: null,
}

const host = { execution: { limitUp: {} } } as unknown as PanelHost
const text = (node: React.ReactNode) =>
  renderToStaticMarkup(
    <I18nProvider i18n={i18n}>
      <PanelHostContext value={host}>{node}</PanelHostContext>
    </I18nProvider>,
  )
    .replace(/<[^>]+>/g, '|')
    .replace(/\|+/g, '|')
const act = () => Promise.resolve()

describe('规则表单', () => {
  it('空白表单什么都不预设：默认关、不限，必填的三项没填就存不了', () => {
    const form = blankForm()
    expect(form).toMatchObject({ enabled: false, excludeSt: false, excludeWide: false, ticketCash: '', maxDrafts: '' })
    expect(ruleOf(form)).toEqual({ wrong: expect.arrayContaining(['name', 'ticketCash', 'maxDrafts']) })
  })

  it('两条示例都是关着的，单票金额留空要人自己填；填上就能存，存完再打开还是那些字', () => {
    for (const example of exampleForms()) {
      expect(example.enabled).toBe(false)
      expect(ruleOf(example)).toEqual({ wrong: ['ticketCash'] })
      const result = ruleOf({ ...example, ticketCash: '20,000' })
      if (!('rule' in result)) throw new Error('应该能存')
      expect(result.rule.ticketCash).toBe('20000')
      expect(formOf(result.rule)).toEqual({ ...example, ticketCash: '20000' })
    }
  })

  it('换成扫板时排板才有的条件不带走；前后颠倒、不是数的都拦下', () => {
    const [queue] = exampleForms()
    const sweep = ruleOf({ ...queue, mode: 'sweep', addPercent: '0.5', ticketCash: '20000' })
    expect('rule' in sweep && sweep.rule).toMatchObject({ sealRatioMin: null, sealedTo: null, breaksMax: null })
    expect(ruleOf({ ...queue, ticketCash: '20000', streakMin: '3', streakMax: '1' })).toEqual({
      wrong: ['streakMin', 'streakMax'],
    })
    expect(ruleOf({ ...queue, ticketCash: '20000', sealedFrom: '9:45', sealedTo: '09:30' })).toEqual({
      wrong: ['sealedFrom', 'sealedTo'],
    })
    expect(ruleOf({ ...queue, ticketCash: '20000', sealRatioMin: '一' })).toEqual({ wrong: ['sealRatioMin'] })
  })

  it('概要与理由写出实际的数和门槛', () => {
    const [queue] = exampleForms()
    const result = ruleOf({ ...queue, ticketCash: '20000' })
    if (!('rule' in result)) throw new Error('应该能存')
    expect(ruleText(result.rule)).toEqual([
      '排板，按涨停价挂单',
      '1 板',
      '封单占流通 ≥1%',
      '首封 ≤10:30',
      '炸板 ≤0',
      '剔除 ST',
      '剔除 20cm、30cm',
      '单票 20,000.00 元',
      '一天最多 3 张',
    ])
    expect(reasonText({ kind: 'firstSealed', value: AT, from: null, to: '10:30' })).toBe('首封 10:05（要 ≤10:30）')
    expect(reasonText({ kind: 'sealRatio', value: 2.31, min: 1 })).toBe('封单占流通 2.31%（要 ≥1%）')
  })
})

describe('草稿与下过的', () => {
  it('草稿写明占用、涨跌停、整手、T+1、行情与表的时刻、有效期；没勾选时确认按钮点不了', () => {
    const html = text(<DraftList live state={STATE} act={act} />)
    for (const part of [
      '买 900 股 × 11.00',
      '占用 9,905.10 元，含费用 5.10',
      '涨停 11.00，跌停 9.00',
      '100 股一手，整手',
      'T+1，下一个交易日才能卖',
      '行情 10:05 · 选票的表 10:05 · 有效到 15:00',
      '勾选后确认',
    ])
      expect(html).toContain(part)
  })

  it('服务重启过、不再符合规则的草稿当场写明', () => {
    const html = text(
      <DraftList live state={{ ...STATE, epoch: 'e2', drafts: [{ ...DRAFT, picked: false }] }} act={act} />,
    )
    expect(html).toContain('本机服务重启过，要重新核对过才能下')
    expect(html).toContain('已经不符合写它的规则')
  })

  it('没成交的不写溢价；成交了、次日还没到的写还没到；到了写相对成交均价的百分比', () => {
    const placed = { ...DRAFT, state: 'placed' as const, order: 'o1' }
    const fill = { order: 'o1', state: 'working' as const, filled: '0', avgPrice: null, trouble: null }
    const row = (patch: Partial<Draft>, fills: object) =>
      text(
        <PlacedTable
          state={{
            ...STATE,
            drafts: [{ ...placed, ...patch }],
            fills: [{ ...fill, ...fills }] as LimitUpState['fills'],
          }}
        />,
      )
    expect(row({}, {})).toContain('|排着队，还没成交|—|—|')
    const filled = { state: 'filled', filled: '900', avgPrice: '11' }
    expect(row({}, filled)).toContain('|900 股 × 11.00|还没到|还没到|')
    expect(row({ next: { day: '2026-12-28', open: '11.55', close: '10.45' } }, filled)).toContain('|+5.00%|-5.00%|')
  })

  it('接不回来的、结果未知的、台账里找不到的写「待核实」，收盘没撤成的写还在撤，都不写排着队', () => {
    const fill = { order: 'o1', state: 'working', filled: '0', avgPrice: null, trouble: null }
    const row = (patch: Partial<Draft>, fills: object[]) =>
      text(
        <PlacedTable
          state={{
            ...STATE,
            drafts: [{ ...DRAFT, state: 'placed', order: 'o1', ...patch }],
            fills: fills as LimitUpState['fills'],
          }}
        />,
      )
    const cells = [
      row({}, [{ ...fill, trouble: 'unverified' }]),
      row({ state: 'placing', order: null }, []),
      row({}, []),
    ]
    for (const cell of cells) {
      expect(cell).toContain('待核实')
      expect(cell).not.toContain('排着队')
    }
    const overdue = row({}, [{ ...fill, trouble: 'overdue' }])
    expect(overdue).toContain('过了收盘还没撤掉')
    expect(overdue).not.toContain('排着队')
    const feed = row({}, [{ ...fill, trouble: 'feed' }])
    expect(feed).toContain('撮合行情断了，恢复后再撮合')
  })
})

// 除了确认框里那个按钮，没有别的地方能确认打板草稿：Agent、MCP、插件、脚本都够不着（#2453）。
describe('只有人能确认', () => {
  const ROOT = join(import.meta.dirname, '../../..')
  const walk = (dir: string): string[] =>
    readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
      if (entry.name === 'node_modules' || entry.name === 'dist') return []
      const path = join(dir, entry.name)
      return entry.isDirectory() ? walk(path) : [path]
    })
  const sources = ['src', 'packages']
    .flatMap((dir) => walk(join(ROOT, dir)))
    .filter((path) => /\.(?:ts|tsx|mjs)$/.test(path) && !/\.test\.tsx?$/.test(path))
    .map((path) => ({ name: relative(ROOT, path).replaceAll('\\', '/'), text: readFileSync(path, 'utf8') }))
  const using = (pattern: RegExp) => sources.filter(({ text: body }) => pattern.test(body)).map(({ name }) => name)

  it('打板的操作一律只给界面，没有一条给 Agent', () => {
    const ops = Object.entries(TRADING_OPS).filter(([name]) => name.startsWith('limitup.'))
    expect(ops).toHaveLength(8)
    for (const [, op] of ops) expect(op.roles).toEqual(['ui'])
  })

  it('网关的打板入口只有服务的交易操作在用；确认只有确认框在调', () => {
    expect(using(/\.placeLimitUp\(/)).toEqual(['packages/service/src/trading/ops.ts'])
    expect(using(/limitUp\.confirm\(/)).toEqual(['src/panels/limit-up-orders/ConfirmDialog.tsx'])
    expect(using(/'limitup\.confirm'/).sort()).toEqual([
      'packages/market/src/wire/trading.ts',
      'packages/service/src/trading/ops.ts',
      'src/execution/client.ts',
    ])
  })

  it('确认按钮只认真人的点击', () => {
    const dialog = sources.find(({ name }) => name === 'src/panels/limit-up-orders/ConfirmDialog.tsx')!
    expect(dialog.text).toMatch(/if \(!event\.nativeEvent\.isTrusted/)
  })

  it('Agent、MCP 的代码里没有打板', () => {
    expect(using(/limit-?up-?(?:orders|intake)|limitup\.|limitUp\./i).filter((name) => /agent|mcp/.test(name))).toEqual(
      [],
    )
  })
})
