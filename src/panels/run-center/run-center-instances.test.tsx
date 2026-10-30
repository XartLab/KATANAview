// SPDX-License-Identifier: AGPL-3.0-only
import type { EngineInstance, EngineSnapshot, ParamsSchema } from '@katanaview/market/wire'
import { I18nProvider } from '@lingui/react'
import { createStore } from '@tanstack/react-store'
import { renderToString } from 'react-dom/server'
import { beforeAll, describe, expect, it } from 'vite-plus/test'
import type { EngineStore } from '../../connections/engine'
import { activateLocale, i18n } from '../../i18n/i18n'
import { PanelHostContext, type PanelHost } from '../kit/host'
import type { PanelContext } from '../kit/types'
import { InstanceParamsForm } from './InstanceParamsForm'
import { RunCenterBody } from './RunCenterBody'
import {
  changedParams,
  initialDraft,
  instanceActions,
  instanceLed,
  instanceRows,
  instanceStateName,
  paramErrors,
} from './run-center-model'

// 运行中心的实例列表与参数表单（#1478）：状态文字、只给当下合法的按钮、交易锁锁着时恢复是灰的、表单照 schema 生成且不在暂停时只读。
// 点击后的整条路径（经假引擎的暂停 → 改参数 → 恢复 → 只停开仓 → 停止）在 e2e/run-center.spec.ts。

beforeAll(() => activateLocale('zh-CN'))

const SCHEMA: ParamsSchema = {
  type: 'object',
  properties: {
    risk: { type: 'string', title: '每笔风险', default: '30' },
    entry_period: { type: 'integer', title: '入场周期', minimum: 2, maximum: 200, description: '突破前多少根' },
    mode: { type: 'string', enum: ['fast', 'slow'], title: '模式' },
    flip: { type: 'boolean', title: '反向' },
  },
}

const instance = (patch: Partial<EngineInstance>): EngineInstance => ({
  id: 'trend-btc',
  catalogId: 'trend_donchian',
  catalogVersion: '1.0.0',
  account: 'OKX-001',
  symbols: ['BTC-USDT-SWAP.OKX'],
  params: { risk: '30', entry_period: 20, mode: 'fast', flip: false },
  state: 'running',
  ...patch,
})

const snapshot = (instances: EngineInstance[], exec = 'sandbox'): EngineSnapshot => ({
  engine: { node: 'katana-engine', exec, venue: 'OKX', state: 'running', halted: null, ts: Date.now() },
  account: { accountId: 'OKX-001', balances: [] },
  strategies: [],
  catalog: [
    {
      id: 'trend_donchian',
      name: '唐奇安突破',
      version: '1.0.0',
      status: 'research',
      markets: ['crypto'],
      summary: '',
      sources: [],
      params: {},
      paramsSchema: SCHEMA,
      path: 'p',
    },
  ],
  instances,
  orders: [],
  fills: [],
  positions: [],
  interventions: null,
})

const store = (snap: EngineSnapshot): EngineStore => ({
  get: () => ({
    view: { link: 'connected', url: 'ws://127.0.0.1:1', snapshot: snap, receivedAt: Date.now(), budgets: {} },
    stop: { status: 'idle' },
  }),
  subscribe: () => () => {},
  stop: async () => ({ ok: true }),
  retry: () => {},
  instance: async () => ({ ok: true }),
  setParams: async () => ({ ok: true }),
})

const host = (locked: boolean) => ({ execution: { store: createStore({ locked }) } }) as unknown as PanelHost

const render = (snap: EngineSnapshot, locked = false) =>
  renderToString(
    <I18nProvider i18n={i18n}>
      <PanelHostContext.Provider value={host(locked)}>
        <RunCenterBody ctx={{} as PanelContext} store={store(snap)} />
      </PanelHostContext.Provider>
    </I18nProvider>,
  )

/** 实例那一行里的按钮名字（aria-label 是「动作 实例号」）。 */
const buttons = (html: string, id: string): string[] =>
  [...html.matchAll(new RegExp(`aria-label="([^"]+) ${id}"`, 'g'))].map((match) => match[1]!)

describe('实例列表', () => {
  it('一行一个实例：策略名加版本、账户带模拟牌、品种、状态文字', () => {
    const html = render(
      snapshot([instance({}), instance({ id: 'trend-eth', state: 'risk_paused', symbols: ['ETH-USDT-SWAP.OKX'] })]),
    )
    expect(html).toContain('2 个实例')
    expect(html).toContain('唐奇安突破')
    expect(html).toContain('OKX-001')
    expect(html).toContain('ETH-USDT-SWAP.OKX')
    expect(html).toContain('>运行<')
    expect(html).toContain('>风控暂停<')
    expect(html).toContain('>模拟<')
    expect(html).not.toContain('>实盘<')
  })

  it('执行端是实盘时账户旁边写「实盘」', () => {
    expect(render(snapshot([instance({})], 'okx-live'))).toContain('>实盘<')
  })

  it('状态文字和灯：六个状态各一个说法', () => {
    expect(
      (['running', 'paused', 'entries_stopped', 'risk_paused', 'stopped', 'error'] as const).map(instanceStateName),
    ).toEqual(['运行', '暂停', '只停开仓', '风控暂停', '已停', '出错'])
    expect((['running', 'paused', 'stopped', 'error'] as const).map(instanceLed)).toEqual([
      'ok',
      'warn',
      'off',
      'danger',
    ])
  })

  it('按钮只给当下合法的那几个（迁移表）', () => {
    expect(instanceActions('running')).toEqual(['pause', 'stop_entries', 'stop'])
    expect(instanceActions('paused')).toEqual(['resume', 'stop'])
    expect(instanceActions('entries_stopped')).toEqual(['pause', 'resume', 'stop'])
    expect(instanceActions('risk_paused')).toEqual(['resume', 'stop'])
    expect(instanceActions('stopped')).toEqual([])
    expect(instanceActions('error')).toEqual(['stop'])
    const html = render(
      snapshot([
        instance({ id: 'a', state: 'running' }),
        instance({ id: 'b', state: 'paused' }),
        instance({ id: 'c', state: 'stopped' }),
      ]),
    )
    expect(buttons(html, 'a')).toEqual(['暂停', '只停开仓', '停止', '参数'])
    expect(buttons(html, 'b')).toEqual(['恢复', '停止', '参数'])
    expect(buttons(html, 'c')).toEqual(['参数'])
  })

  it('交易锁锁着：恢复灰着，悬停说明写「交易锁锁着」；没锁时可点', () => {
    const snap = snapshot([instance({ id: 'b', state: 'paused' })])
    const locked = render(snap, true)
    const resume = /<span title="交易锁锁着"><button[^>]*aria-label="恢复 b"[^>]*>/.exec(locked)
    expect(resume?.[0]).toContain('disabled')
    const free = /<button[^>]*aria-label="恢复 b"[^>]*>/.exec(render(snap, false))
    expect(free?.[0]).not.toContain('disabled')
    expect(render(snap, false)).not.toContain('交易锁锁着')
    // 暂停、停止这些减风险的，锁着也照样能发
    const stop = /<button[^>]*aria-label="停止 b"[^>]*>/.exec(locked)
    expect(stop?.[0]).not.toContain('disabled')
  })

  it('引擎里没有实例：写明', () => {
    expect(render(snapshot([]))).toContain('引擎里没有实例')
  })

  it('实例经 catalogId 加版本对上策略库条目；对不上用编号', () => {
    const rows = instanceRows(snapshot([instance({}), instance({ id: 'x', catalogVersion: '9.9.9' })]))
    expect(rows.map((row) => [row.name, row.schema !== null])).toEqual([
      ['唐奇安突破', true],
      ['trend_donchian', false],
    ])
  })
})

describe('参数表单', () => {
  const formOf = (state: EngineInstance['state'], live = false) => {
    const snap = snapshot([instance({ state })], live ? 'okx-live' : 'sandbox')
    return renderToString(
      <I18nProvider i18n={i18n}>
        <InstanceParamsForm row={instanceRows(snap)[0]!} live={live} store={store(snap)} />
      </I18nProvider>,
    )
  }

  it('照 schema 生成：标签用 title、悬停用 description、数字框写上下限、下拉、勾选', () => {
    const html = formOf('paused')
    expect(html).toContain('每笔风险')
    expect(html).toContain('title="突破前多少根"')
    expect(html).toContain('2 – 200')
    expect(html).toContain('aria-label="入场周期"')
    expect(html).toContain('value="20"')
    expect(html).toContain('aria-label="模式"')
    expect(html).toContain('反向')
    expect(html).toContain('保存参数')
  })

  it('暂停时可改；不在暂停时只读，写明「暂停后才能改」', () => {
    expect(formOf('paused')).not.toContain('暂停后才能改')
    expect(/<input[^>]*aria-label="入场周期"[^>]*>/.exec(formOf('paused'))?.[0]).not.toContain('disabled')
    const running = formOf('running')
    expect(running).toContain('暂停后才能改')
    expect(/<input[^>]*aria-label="入场周期"[^>]*>/.exec(running)?.[0]).toContain('disabled')
    expect(/<button[^>]*type="submit"[^>]*>/.exec(running)?.[0]).toContain('disabled')
  })

  it('没改的不发，改了的才进 changedParams；不是数的当场报错', () => {
    const params = { risk: '30', entry_period: 20, mode: 'fast', flip: false }
    const draft = initialDraft(SCHEMA, params)
    expect(changedParams(SCHEMA, params, draft)).toEqual({ values: {}, errors: {} })
    expect(changedParams(SCHEMA, params, { ...draft, entry_period: '300', flip: true })).toEqual({
      values: { entry_period: 300, flip: true },
      errors: {},
    })
    expect(changedParams(SCHEMA, params, { ...draft, entry_period: 'abc' }).errors).toEqual({
      entry_period: '要填一个数',
    })
  })

  it('服务的拒绝原因拆回每个字段，翻成界面的话', () => {
    expect(paramErrors('entry_period: must be <= 200; risk: must be a string; leverage: unknown parameter')).toEqual({
      entry_period: '不能大于 200',
      risk: '要是文字',
      leverage: '这个策略没有这项参数',
    })
  })
})
