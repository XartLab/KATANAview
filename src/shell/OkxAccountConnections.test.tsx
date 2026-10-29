// SPDX-License-Identifier: AGPL-3.0-only
import { CAPABILITY_IDS, emptyAccountState, type SourceInfo } from '@katanaview/market/wire'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, describe, expect, it } from 'vite-plus/test'
import type { LocalServiceMonitor, LocalServiceState } from '../connections/local-service'
import type { OkxAccountStore, OkxAccountView } from '../connections/okx-account'
import { serviceSources } from '../connections/service-sources'
import { OkxAccountConnections } from './OkxAccountConnections'

// 连接窗里的 OKX 模拟盘一节：三盏灯各自的状态、密钥表单（没有任何已填的值）、连上后的账户概览。组件渲染成字符串测结构。

const fixed = (state: LocalServiceState): LocalServiceMonitor => ({
  get: () => state,
  endpoint: () => null,
  subscribe: () => () => {},
  refresh: () => {},
})
const CONNECTED: LocalServiceState = { status: 'connected', version: '0.1.0', latencyMs: 5 }

const okxInfo = (patch: SourceInfo['capabilities'] = {}): SourceInfo => {
  const capabilities: SourceInfo['capabilities'] = {}
  for (const id of CAPABILITY_IDS) capabilities[id] = { ok: true }
  return {
    id: 'okx',
    venues: ['okx'],
    name: 'OKX',
    scope: '现货 + 永续',
    note: '',
    firstTime: 0,
    state: 'ready',
    capabilities: { ...capabilities, ...patch },
  }
}

const store = (view: OkxAccountView): OkxAccountStore => ({ get: () => view, subscribe: () => () => {} })
const html = (state: LocalServiceState, view: OkxAccountView = { state: null, live: false }) =>
  renderToStaticMarkup(<OkxAccountConnections monitor={fixed(state)} account={store(view)} />)

afterEach(() => serviceSources.set([]))

describe('OKX 模拟盘一节', () => {
  it('没有密钥：账户「未配置」带原因，行情是绿灯；密钥表单在，输入框是密码框且都是空的', () => {
    serviceSources.set([
      okxInfo({
        account: { ok: false, reason: { code: 'not_configured', text: '还没填 OKX 模拟盘密钥' } },
        trading: { ok: false, reason: { code: 'not_configured', text: '账户没连上，不能下单' } },
      }),
    ])
    const out = html(CONNECTED)
    expect(out).toContain('aria-label="行情：已连接"')
    expect(out).toContain('aria-label="账户：未配置"')
    expect(out).toContain('aria-label="能否下单：不能下单"')
    expect(out).toContain('还没填 OKX 模拟盘密钥')
    // 三个输入框：都是 password、都没有 value（界面不预填、不回显）
    const inputs = [...out.matchAll(/<input[^>]*>/g)].map((match) => match[0])
    expect(inputs).toHaveLength(3)
    for (const input of inputs) {
      expect(input).toContain('type="password"')
      expect(input).toContain('autoComplete="off"')
      expect(input).not.toMatch(/value="[^"]/)
    }
    expect(out).toContain('保存并连接')
    expect(out).not.toContain('账户概览')
  })

  it('保存按钮在三项没填全时是禁用的', () => {
    serviceSources.set([okxInfo()])
    expect(html(CONNECTED)).toMatch(/<button[^>]*disabled[^>]*>保存并连接/)
  })

  it('账户连上：三盏灯的状态，加账户概览（总权益、持仓、在途委托、持仓模式）和外部下单告警', () => {
    serviceSources.set([
      okxInfo({
        trading: { ok: false, reason: { code: 'source_unsupported', text: '这一版账户只读，下单要等执行网关接上' } },
      }),
    ])
    const state = {
      ...emptyAccountState(),
      equityUsd: 12345.5,
      balances: [
        {
          ccy: 'USDT',
          equity: 10000,
          cash: 10000,
          available: 10000,
          frozen: 0,
          equityUsd: 10000,
          unrealizedPnl: 0,
          updatedAt: 1,
        },
      ],
      config: {
        uid: '1',
        level: '2',
        levelName: '单币种保证金模式',
        positionMode: 'net_mode',
        positionModeName: '净持仓',
        permissions: ['read_only'],
        demo: true,
      },
      orders: [
        {
          id: 'O1',
          clientId: '',
          instId: 'BTC-USDT',
          ref: 'BTCUSDT@okx',
          side: 'buy' as const,
          kind: 'limit',
          state: 'live',
          price: 59000,
          size: 1,
          filled: 0,
          avgFillPrice: null,
          tag: '',
          external: true,
          createdAt: 1,
          updatedAt: 1,
        },
      ],
      alerts: [
        {
          id: 'external:O1',
          kind: 'external_order' as const,
          message: '外部下单：BTC-USDT 买 1 @59000',
          instId: 'BTC-USDT',
          orderId: 'O1',
          time: 1,
        },
      ],
      syncedAt: 1,
    }
    const out = html(CONNECTED, { live: true, state })
    expect(out).toContain('aria-label="账户：已连接"')
    expect(out).toContain('12,345.50')
    expect(out).toContain('净持仓（net_mode）')
    expect(out).toContain('1 张')
    expect(out).toContain('aria-label="外部下单"')
    expect(out).toContain('外部下单：BTC-USDT 买 1 @59000')
  })

  it('双向持仓和净持仓一样：概览只显示是哪种，「能否下单」不因为持仓模式变黄', () => {
    serviceSources.set([
      okxInfo({
        trading: { ok: false, reason: { code: 'source_unsupported', text: '这一版账户只读，下单要等执行网关接上' } },
      }),
    ])
    const state = {
      ...emptyAccountState(),
      config: {
        uid: '1',
        level: '2',
        levelName: '单币种保证金模式',
        positionMode: 'long_short_mode',
        positionModeName: '双向持仓',
        permissions: ['read_only'],
        demo: true,
      },
      syncedAt: 1,
    }
    const out = html(CONNECTED, { live: true, state })
    expect(out).toContain('双向持仓（long_short_mode）')
    // 灯是灰的（class 里只有 k-led），不是黄的；也没有任何「不符」的说法。
    expect(out).toMatch(/<span class="k-led" role="img" aria-label="能否下单：不能下单"/)
    expect(out).not.toContain('不符')
  })

  it('账户通道没连着时不画概览（不拿旧数据装新的）', () => {
    serviceSources.set([okxInfo()])
    const out = html(CONNECTED, { live: false, state: { ...emptyAccountState(), equityUsd: 99 } })
    expect(out).not.toContain('OKX 模拟盘账户')
  })

  it('本机服务没连上：三盏灯灰，没有密钥表单', () => {
    const out = html({ status: 'absent' })
    expect(out).toContain('aria-label="行情：未连接"')
    expect(out).toContain('aria-label="账户：未连接"')
    expect(out).not.toContain('<form')
  })
})
