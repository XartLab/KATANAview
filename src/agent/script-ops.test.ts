// SPDX-License-Identifier: AGPL-3.0-only
import '../i18n/test-locale'
import 'fake-indexeddb/auto'
import { readFileSync } from 'node:fs'
import { reportStats } from '@katanaview/market/backtest-stats'
import { loadPine, type PineRun } from '@katanaview/pine-wasm'
import { afterEach, expect, it, vi } from 'vite-plus/test'
import { toBacktest } from '../analysis/pine/strategy'
import { backtestPine } from '../analysis/pine/study'
import { newConnection } from '../connections/connect/connection'
import { readVersions } from '../analysis/script/history'
import { BACKTEST_SETTING, pineCostKey, withCosts } from '../panels/kit/order/backtest-setup'
import { registerScriptDraft } from '../panels/kit/run-script'
import { emptyWorkspaceState, serializeWorkspaceState, WORKSPACE_STORAGE_KEY } from '../workspace/model'
import { createConsoleController } from '../workspace/store'
import { createAgentApi } from './bridge'
import { builtinToolHost } from './builtin-tools'
import { pageMarketContext } from './market'

// 模拟行情走服务线协议。只把浏览器 Worker 换成同进程的真实 WASM。
vi.mock('../connections/sources/service-sources', async (original) => {
  const actual = await original<typeof import('../connections/sources/service-sources')>()
  const { simWire } = await import('../connections/service/test-service')
  const wire = simWire()
  const sources = actual.createServiceSources({ link: wire.link })
  sources.set([wire.info])
  return { ...actual, serviceSources: sources }
})
vi.mock('../analysis/pine/client', async (original) => {
  const actual = await original<typeof import('../analysis/pine/client')>()
  const pine = await loadPine(readFileSync(new URL('../../packages/pine-wasm/wasm/pine.wasm', import.meta.url)))
  return { ...actual, runPine: async (request: PineRun) => ({ ok: true, result: pine.run(request) }) }
})

afterEach(() => {
  vi.useRealTimers()
})
const caller = { kind: 'cli', name: 'research' } as const
const market = { symbol: '605990.XSHG', period: '1d', count: 20 }
const strategy = (hold: number) => `//@version=6
strategy("baseline", commission_type=strategy.commission.cash_per_order, commission_value=2, slippage=1)
if bar_index % 5 == 0
    strategy.entry("L", strategy.long)
if bar_index % 5 == ${hold}
    strategy.close("L")`
const first = { name: 'baseline', code: strategy(1), why: 'baseline' }

function setup() {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(Date.parse('2026-09-30T20:00:00+08:00'))
  const data = new Map([[WORKSPACE_STORAGE_KEY, serializeWorkspaceState(emptyWorkspaceState())]])
  const storage = {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => void data.set(key, value),
  }
  const controller = createConsoleController(storage)
  controller.receiveConnections([{ ...newConnection({ id: 'c-sim', provider: 'sim' }), on: true }])
  controller.registerAgent(caller)
  const grant = (panels: 'allow' | 'ask' | 'deny') => controller.setAgentGrant('cli:research', { levels: { panels } })
  const host = builtinToolHost(createAgentApi(controller), controller.agentGrant)
  async function call(tool: string, ...args: unknown[]) {
    const reply = await host.run(caller, tool, args)
    return JSON.parse(reply.text)
  }
  return { controller, storage, grant, call }
}

it('外部助手只用五个工具就能建稿并改三轮，保留各版理由、结果和评价', async () => {
  const { grant, call } = setup()
  grant('allow')
  expect(await call('scripts_write', { ...first, why: '  ' })).toMatchObject({ ok: false })
  const { id } = await call('scripts_write', first)
  for (const n of [1, 2, 3]) {
    const { code, previousHash, versions } = await call('scripts_read', id)
    expect(code).toBe(strategy(n))
    const trial = await call('scripts_run', { id, ...market })
    expect(trial).toMatchObject({ bars: 16, heldOut: 4, trades: 3 })
    const at = versions.at(-1).at
    expect(await call('scripts_judge', { id, at, useful: n === 2, why: 'compare' })).toEqual({ ok: true })
    expect(
      await call('scripts_write', { id, previousHash, code: strategy(n + 1), why: `hold ${n + 1}` }),
    ).toMatchObject({ ok: true, id })
  }
  expect(await call('scripts_list')).toEqual([{ id, kind: 'strategy', name: 'baseline', why: 'hold 4', versions: 4 }])
  const { versions } = await call('scripts_read', id)
  expect(versions).toMatchObject(
    ['baseline', 'hold 2', 'hold 3', 'hold 4'].map((why, i) => ({
      why,
      by: 'cli:research',
      ...(i < 3 ? { result: { trades: 3, bars: 16 }, verdict: { useful: i === 1, why: 'compare' } } : {}),
    })),
  )
})

it('拒绝时不写，先问时直到人接受才建稿，拒绝评价不改变版本', async () => {
  const { grant, call, controller } = setup()
  grant('deny')
  expect(await call('scripts_write', first)).toMatchObject({ code: 'denied' })
  grant('ask')
  const pending = await call('scripts_write', first)
  expect(pending.status).toBe('pending')
  expect(await call('scripts_list')).toEqual([])
  expect(await controller.proposals.accept(pending.id)).toMatchObject({ ok: true })
  const [{ id }] = await call('scripts_list')
  const before = await call('scripts_read', id)
  const judge = await call('scripts_judge', { id, at: before.versions[0].at, useful: true, why: 'compare' })
  expect(judge.status).toBe('pending')
  controller.proposals.reject(judge.id)
  expect(await call('scripts_read', id)).toEqual(before)
  const trial = await call('scripts_run', { id, ...market, final: true })
  expect(trial.trades).toBe(4)
  expect(await call('scripts_read', id)).toEqual(before)
  const record = controller.proposals.store.state.items.find((item) => item.op === 'scripts.run')!
  expect(await controller.proposals.accept(record.id)).toMatchObject({ ok: true })
  expect((await call('scripts_read', id)).versions[0]).toMatchObject({ checked: true, result: trial })
  grant('deny')
  expect(await call('scripts_run', { id, ...market })).toMatchObject({ code: 'denied' })
  expect((await call('scripts_read', id)).versions[0].result).toMatchObject({ bars: 20 })
})

it('确认前开始输入或另一窗口保存都拒绝，旧指纹即使提交相同代码也不能认领或建副本', async () => {
  const { grant, call, controller, storage } = setup()
  grant('allow')
  const { id, previousHash } = await call('scripts_write', first)
  const edit = { id, previousHash, code: strategy(2), why: 'hold' }
  expect(await call('scripts_write', { ...edit, previousHash: undefined })).toMatchObject({ ok: false })
  grant('ask')
  const queued = await call('scripts_write', edit)
  const close = registerScriptDraft(id, () => strategy(3))
  try {
    expect(await controller.proposals.accept(queued.id)).toMatchObject({ ok: false })
    expect((await call('scripts_read', id)).code).toBe(first.code)
  } finally {
    close()
  }
  const second = await call('scripts_write', edit)
  const other = createConsoleController(storage)
  expect(await other.scriptLibraryAction({ type: 'edit', id, previousHash, script: strategy(4) })).toMatchObject({
    ok: true,
  })
  expect(await controller.proposals.accept(second.id)).toMatchObject({ ok: false })
  grant('allow')
  expect(await call('scripts_write', { ...edit, code: strategy(4) })).toMatchObject({ ok: false })
  expect(await call('scripts_list')).toEqual([{ id, kind: 'strategy', name: 'baseline', why: 'baseline', versions: 1 }])
  expect((await call('scripts_read', id)).code).toBe(strategy(4))
  const current = await call('scripts_read', id)
  expect(await call('scripts_write', { ...edit, previousHash: current.previousHash })).toMatchObject({ ok: true })
  expect((await readVersions(id)).map(({ code }) => code)).toEqual([first.code, strategy(4), strategy(2)])
})

it('最终验算只交全段三数，与界面同一段行情、手续费和滑点的报告一致，只标记验过的版本', async () => {
  const { controller, grant, call } = setup()
  grant('allow')
  const { id, previousHash } = await call('scripts_write', first)
  const workspace = controller.activeWorkspace()
  const chart = controller.addWidget(workspace.id, workspace.layout.focusedPaneId, 'chart')!
  controller.panelAction(chart, { type: 'symbol', symbol: market.symbol })
  controller.panelAction(chart, { type: 'set', key: 'timeframe', value: 'D' })
  const layer = controller.panelAction(chart, { type: 'addLayer', ref: 'pine', scriptId: id, script: first.code })
  if (!layer.ok || !layer.id) throw new Error('Missing Pine layer')
  const costs = { mode: 'cash_per_order' as const, commission: 3, slippage: 2 }
  const value = withCosts({}, pineCostKey(market.symbol, layer.id), costs)
  expect(controller.panelAction(chart, { type: 'set', key: BACKTEST_SETTING, value }).ok).toBe(true)
  const bars = await pageMarketContext(controller).connection(market.symbol)!.fetch('D', 'none', market.count)
  const run = await backtestPine(first.code, {}, bars, 0.01, costs)
  if (!run.ok) throw new Error(run.error)
  const { trades, equity } = toBacktest(run.strategy).result
  const stats = reportStats(trades, equity, run.strategy.initial_capital)
  expect(stats).toMatchObject({ count: 4, commission: 24 })
  expect(await call('scripts_run', { id, ...market, final: true })).toEqual({
    netProfit: stats.netProfit,
    trades: stats.count,
    maxDrawdown: stats.maxDrawdown,
  })
  await call('scripts_write', { id, previousHash, code: strategy(2), why: 'hold' })
  expect((await call('scripts_read', id)).versions).toMatchObject([{ checked: true }, { checked: false }])
})

it('直接跑代码给出错误位置、指标尾值和日志，指标不能通过 final 读取留出段', async () => {
  const { call } = setup()
  const code = '//@version=6\nindicator("test")\nplot(bar_index, "index")\nif barstate.islast\n    log.info("last")'
  expect(await call('scripts_run', { code, ...market })).toMatchObject({
    lines: [{ name: 'index', values: [11, 12, 13, 14, 15] }],
    warnings: [],
    logs: [{ bar: 15, message: 'last' }],
  })
  expect(await call('scripts_run', { code, ...market, final: true })).toEqual({
    ok: false,
    message: expect.any(String),
  })
  const bad = await call('scripts_run', { code: '//@version=6\nindicator("bad")\nplot(missing)', ...market })
  expect(bad.errors[0]).toMatchObject({ line: 3, column: 6, reason: expect.stringMatching(/missing/) })
  expect(await call('scripts_list')).toEqual([])
})

it('外部助手能读全超过单次工具上限的脚本，拼回的指纹可以用于修改', async () => {
  const { grant, call } = setup()
  grant('allow')
  const code = first.code + '\n//' + '"long"'.repeat(40000)
  const { id } = await call('scripts_write', { ...first, code })
  let page = await call('scripts_read', id)
  let json = page.part
  while (page.nextOffset !== null) {
    page = await call('scripts_read', id, page.nextOffset)
    json += page.part
  }
  const read = JSON.parse(json)
  expect(read.code).toBe(code)
  expect(read.versions[0].why).toBe(first.why)
  expect(
    await call('scripts_write', { id, previousHash: read.previousHash, code: first.code, why: 'shorten' }),
  ).toMatchObject({ ok: true, id })
})
