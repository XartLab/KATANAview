// SPDX-License-Identifier: AGPL-3.0-only
import { I18nProvider } from '@lingui/react'
import { isValidElement, type ComponentType, type ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vite-plus/test'
import { i18n } from '../../i18n/i18n'
import { textOf } from '../../i18n/text'
import { Button } from '../../ui/Button'
import { Select } from '../../ui/Select'
import { ListTable } from '../kit/ListTable'
import { KitHistoryView } from './KitHistoryView'
import type {
  KitHistoryResult,
  KitHistoryRun,
  KitHistorySnapshot,
  KitHistoryStrategy,
} from '../../connections/kit-history'

const STRATEGIES: KitHistoryStrategy[] = ['weekly_top10', 'buffered_top10', 'risk_adjusted', 'downside', 'balanced']
const NAMES = ['每周前十策略', '缓冲换仓前十策略', '风险调整策略', '下行风险策略', '均衡配置策略']
const RUNS: KitHistoryRun[] = STRATEGIES.map((strategy, index) => ({
  strategy,
  signals: [
    {
      anchor: `2025-10-${20 + index}`,
      execute: `2025-11-${10 + index}`,
      targets: [`target-${index}-a`, `target-${index}-b`],
    },
  ],
  orders: [
    {
      at: `order-date-${index}`,
      symbol: `order-${index}`,
      side: 'buy',
      qty: `1${index}00`,
      state: `rejected-${index}`,
      reason: `reason-${index}`,
    },
    { at: `sell-date-${index}`, symbol: `sell-${index}`, side: 'sell', qty: `2${index}00`, state: `filled-${index}` },
  ],
  fills: [
    {
      at: `fill-date-${index}`,
      symbol: `fill-${index}`,
      side: 'buy',
      qty: `3${index}00`,
      price: `18.${index}300`,
      fees: `5.${index}400`,
    },
  ],
  positions: [{ symbol: `holding-${index}`, qty: `4${index}00`, close: `19.${index}500`, value: `7600.${index}600` }],
  cash: `9000.${index}700`,
  equity: `16600.${index}800`,
}))
const RESULT: KitHistoryResult = {
  start: '2024-01-02',
  end: '2025-11-14',
  universe: 321,
  excludedActions: ['excluded-A', 'excluded-B'],
  assumptions: [
    'Assumption: no intraday execution',
    'Assumption: fees supplied by engine',
    'Assumption: post-hoc universe',
  ],
  runs: RUNS,
}

function propsOf<Props>(node: ReactNode, type: ComponentType<Props>): Props | undefined {
  if (Array.isArray(node)) {
    for (const child of node) {
      const props = propsOf(child, type)
      if (props) return props
    }
    return undefined
  }
  if (!isValidElement<{ children?: ReactNode }>(node)) return undefined
  if (node.type === type) return node.props as Props
  return propsOf(node.props.children, type)
}

const render = (snapshot: KitHistorySnapshot) =>
  renderToStaticMarkup(
    <I18nProvider i18n={i18n}>
      <KitHistoryView snapshot={snapshot} onRun={() => {}} />
    </I18nProvider>,
  )

// Node-only convention: call the returned control handler inside the Probe's render, so React
// rerenders the same hook state. Browser keyboard/pointer behavior is the parent's integration check.
function select(strategy: KitHistoryStrategy, result = RESULT) {
  const selections: (string | null)[] = []
  function Probe() {
    const tree = KitHistoryView({ snapshot: { status: 'ready', result }, onRun: () => {} })
    const control = propsOf(tree, Select)!
    selections.push(control.value)
    if (control.value !== strategy) control.onValue(strategy)
    return tree
  }
  const html = renderToStaticMarkup(
    <I18nProvider i18n={i18n}>
      <Probe />
    </I18nProvider>,
  )
  expect(selections.at(-1)).toBe(strategy)
  return html
}

function expectRecords(html: string, run: KitHistoryRun) {
  for (const signal of run.signals) {
    expect(html).toContain(signal.anchor)
    expect(html).toContain(signal.execute)
    for (const target of signal.targets) expect(html).toContain(target)
  }
  for (const order of run.orders) {
    for (const value of [order.at, order.symbol, order.qty, order.state, order.reason]) {
      if (value) expect(html).toContain(value)
    }
  }
  for (const fill of run.fills) {
    for (const value of [fill.at, fill.symbol, fill.qty, fill.price, fill.fees]) expect(html).toContain(value)
  }
  for (const position of run.positions) {
    for (const value of Object.values(position)) expect(html).toContain(value)
  }
  expect(html).toContain(run.cash)
  expect(html).toContain(run.equity)
}

function expectNoRecords(html: string) {
  for (const run of RUNS) {
    expect(html).not.toContain(run.cash)
    expect(html).not.toContain(run.equity)
    expect(html).not.toContain(run.fills[0]!.symbol)
    expect(html).not.toContain(run.positions[0]!.symbol)
  }
  expect(html).not.toContain('role="table"')
}

describe('KitHistoryView', () => {
  it('idle is explicit, does not auto-start, and dispatches only the supplied run callback', () => {
    const onRun = vi.fn()
    let click: (() => void) | undefined
    function Probe() {
      const tree = KitHistoryView({ snapshot: { status: 'idle' }, onRun })
      const button = propsOf(tree, Button)!
      expect(button.disabled).toBe(false)
      click = button.onClick as () => void
      return tree
    }
    const html = renderToStaticMarkup(
      <I18nProvider i18n={i18n}>
        <Probe />
      </I18nProvider>,
    )
    expect(html).toContain('运行本地历史模拟')
    expect(html).toContain('尚未运行历史模拟')
    expect(html).toContain('type="button"')
    expect(onRun).not.toHaveBeenCalled()
    click!()
    expect(onRun).toHaveBeenCalledTimes(1)
    expectNoRecords(html)
  })

  it('running disables execution and hides a previous ready result', () => {
    const html = render({ status: 'running', message: 'loading local history', result: RESULT })
    expect(html).toContain('正在运行本地历史模拟')
    expect(html).toContain('loading local history')
    expect(html).toContain('aria-busy="true"')
    expect(html).toMatch(/<button[^>]*\sdisabled(?=[\s=>])[^>]*>/)
    expect(html).not.toContain(RESULT.start)
    expectNoRecords(html)
  })

  it('error exposes the supplied failure, not stale data or a fabricated successful run', () => {
    const html = render({ status: 'error', message: 'local file missing: history.parquet', result: RESULT })
    expect(html).toContain('role="alert"')
    expect(html).toContain('历史模拟失败')
    expect(html).toContain('local file missing: history.parquet')
    expect(html).not.toContain('历史模拟已完成')
    expect(html).not.toContain(RESULT.start)
    expectNoRecords(html)
  })

  it('ready visibly defaults to the first strategy and supplies five distinct descriptive choices', () => {
    let choices: readonly (readonly [string, string])[] = []
    function Probe() {
      const tree = KitHistoryView({ snapshot: { status: 'ready', result: RESULT }, onRun: () => {} })
      const control = propsOf(tree, Select)!
      choices = control.options
      expect(control.label).toBe('选择历史模拟策略')
      return tree
    }
    const html = renderToStaticMarkup(
      <I18nProvider i18n={i18n}>
        <Probe />
      </I18nProvider>,
    )
    expect(choices.map(([id]) => id)).toEqual(STRATEGIES)
    expect(choices.map(([, name]) => name)).toEqual(NAMES)
    expect(new Set(choices.map(([, name]) => name)).size).toBe(5)
    expect(html).toContain('查看策略结果')
    expect(html).toContain('历史模拟已完成')
    expect(html).toContain('role="combobox"')
    expectRecords(html, RUNS[0]!)
    expect(html).toContain('买入')
    expect(html).toContain('卖出')
  })

  it.each(STRATEGIES)('selection binds every record and untouched decimal string to %s only', (strategy) => {
    const html = select(strategy)
    const own = RUNS.find((run) => run.strategy === strategy)!
    expectRecords(html, own)
    for (const other of RUNS.filter((run) => run !== own)) {
      expect(html).not.toContain(other.cash)
      expect(html).not.toContain(other.equity)
      expect(html).not.toContain(other.signals[0]!.targets[0]!)
      expect(html).not.toContain(other.orders[0]!.symbol)
      expect(html).not.toContain(other.fills[0]!.symbol)
      expect(html).not.toContain(other.positions[0]!.symbol)
    }
  })

  it('renders every parent assumption, dates, pool count, exclusions, and an explicit research warning', () => {
    const html = render({ status: 'ready', result: RESULT })
    for (const text of [
      RESULT.start,
      RESULT.end,
      String(RESULT.universe),
      ...RESULT.excludedActions,
      ...RESULT.assumptions.map(textOf),
    ]) {
      expect(html).toContain(text)
    }
    expect(html).toContain('股票池数量')
    expect(html).toContain('排除的含公司行动股票')
    expect(html).toContain('期末模拟现金')
    expect(html).toContain('期末模拟权益（非实盘业绩）')
    expect(html).toContain('全部模拟订单')
    expect(html).toContain('模拟成交与费用')
    for (const status of ['idle', 'running', 'error', 'ready'] as const) {
      const stateHtml = render({ status })
      expect(stateHtml).toContain('历史事后研究')
      expect(stateHtml).toContain('与真实订单分开')
      expect(stateHtml).toContain('不是网站实盘业绩')
      expect(stateHtml).toContain('不代表未来收益')
    }
  })

  it('does not truncate orders or merge rejected orders into executed fills', () => {
    const orders = Array.from({ length: 31 }, (_, index) => ({
      at: `date-${index}`,
      symbol: `complete-order-${index}`,
      side: 'sell' as const,
      qty: '100',
      state: 'rejected',
      reason: `unfilled-reason-${index}`,
    }))
    const run = { ...RUNS[0]!, signals: [], orders, fills: [] }
    function Probe() {
      const tree = KitHistoryView({
        snapshot: { status: 'ready', result: { ...RESULT, runs: [run] } },
        onRun: () => {},
      })
      const table = propsOf(tree, ListTable<KitHistoryRun['orders'][number]>)!
      // The house table virtualizes its DOM; all rows must reach it unchanged, including the last.
      expect(table.label).toBe('全部模拟订单')
      expect(table.rows).toBe(orders)
      expect(table.rows).toHaveLength(31)
      expect(table.rows.at(-1)?.symbol).toBe('complete-order-30')
      return tree
    }
    const html = renderToStaticMarkup(
      <I18nProvider i18n={i18n}>
        <Probe />
      </I18nProvider>,
    )
    expect(html).toContain('没有模拟成交')
  })

  it('handles ready without a result or runs without inventing monetary data', () => {
    for (const snapshot of [
      { status: 'ready' as const },
      { status: 'ready' as const, result: { ...RESULT, runs: [] } },
    ]) {
      const html = render(snapshot)
      expect(html).toContain('不显示模拟数据')
      expect(html).not.toContain('期末模拟现金')
      expect(html).not.toContain('期末模拟权益')
      expectNoRecords(html)
    }
  })

  it('shows empty records, absent assumptions and no exclusions honestly, preserving supplied zero cash', () => {
    const run: KitHistoryRun = {
      strategy: 'balanced',
      signals: [],
      orders: [],
      fills: [],
      positions: [],
      cash: '0.0000',
      equity: '0.0000',
    }
    const html = render({
      status: 'ready',
      result: { ...RESULT, universe: 0, assumptions: [], excludedActions: [], runs: [run] },
    })
    for (const text of ['没有信号记录', '没有模拟订单', '没有模拟成交', '没有模拟持仓', '未提供研究假设', '0.0000']) {
      expect(html).toContain(text)
    }
    expect(html).toContain('排除的含公司行动股票')
    expect(html).toContain('无')
    expect(html).toContain('均衡配置策略')
    expect(html).not.toContain('role="table"')
    expect(html).not.toContain(RUNS[0]!.cash)
  })

  it('renders an empty target list without inventing a position or execution outcome', () => {
    const run = { ...RUNS[0]!, signals: [{ anchor: 'anchor-date', execute: 'execute-date', targets: [] }] }
    const html = render({ status: 'ready', result: { ...RESULT, runs: [run] } })
    expect(html).toContain('anchor-date')
    expect(html).toContain('execute-date')
    expect(html).toContain('无目标股票')
  })
})
