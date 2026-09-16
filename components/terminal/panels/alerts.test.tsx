// @vitest-environment jsdom
// 告警面板的订阅端行为测试：只测外部可观察行为——给定推送序列面板显示什么，
// 给定连接事件连接状态怎么变。推送流与时间通过注入控制，不触真实网络、不依赖挂钟。
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AlertsPanel, type AlertEventSource, type AlertStreamEvent } from './alerts'
import { makeTspResult } from '@/lib/tsp-envelope'
import { parseTspAlertBatch, TSP_ALERT_SOURCE } from '@/lib/tsp-monitor-alerts'

let container: HTMLDivElement
let root: Root
let clock = 1_757_000_100_000
let fetchMock = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) => new Response('{}', { status: 200 }))

/** 假推送流：测试自己决定何时 open、何时来帧、何时断开。 */
class FakeStream implements AlertEventSource {
  static instances: FakeStream[] = []
  readonly url: string
  readyState = 0
  private readonly listeners: Record<string, Array<(event: AlertStreamEvent) => void>> = {}
  closed = false

  constructor(url: string) {
    this.url = url
    FakeStream.instances.push(this)
  }

  addEventListener(type: string, listener: (event: AlertStreamEvent) => void): void {
    ;(this.listeners[type] ??= []).push(listener)
  }

  close(): void {
    this.closed = true
    this.readyState = 2
  }

  private emit(type: string, event: AlertStreamEvent = {}): void {
    for (const listener of this.listeners[type] ?? []) listener(event)
  }

  open(): void {
    this.readyState = 1
    this.emit('open')
  }

  heartbeat(): void {
    this.emit('heartbeat', { data: JSON.stringify({ at: clock }) })
  }

  /** 代理广播的规范化告警批次。 */
  push(upstreamAlerts: unknown[]): void {
    const parsed = parseTspAlertBatch({ alerts: upstreamAlerts })!
    this.emit('alerts', { data: JSON.stringify(makeTspResult(parsed, TSP_ALERT_SOURCE, '监控告警', clock)) })
  }

  pushRaw(payload: unknown): void {
    this.emit('alerts', { data: JSON.stringify(payload) })
  }

  streamError(error: string): void {
    this.emit('stream_error', {
      data: JSON.stringify({ records: [], fetchedAt: null, source: TSP_ALERT_SOURCE, status: 'error', dropped: 0, error }),
    })
  }

  /** 浏览器 EventSource 的两种断开：还会自动重连，或已经放弃。 */
  disconnect(final = false): void {
    this.readyState = final ? 2 : 0
    this.emit('error')
  }
}

const createEventSource = (url: string): AlertEventSource => new FakeStream(url)
const now = () => clock

const priceAlert = {
  ts: 1_757_000_000_000,
  source: 'price',
  rule_name: '浦发涨跌幅监控',
  symbol: '600000.SH',
  name: '浦发银行',
  change_pct: 0.031,
  severity: 'warn',
}
const signalAlert = { ts: 1_757_000_001_000, source: 'signal', rule_name: 'MA5 上穿 MA20', symbol: '000001.SZ', name: '平安银行' }
const strategyAlert = { ts: 1_757_000_002_000, source: 'strategy', rule_name: '布林突破策略', symbol: '002115.SZ', name: '三维通信' }
const sectorAlert = { ts: 1_757_000_003_000, source: 'sector', rule_name: '白酒板块异动' }

const optionsResult = {
  records: [
    { group: 'types', key: 'price', label: '价格/涨跌' },
    { group: 'types', key: 'signal', label: '信号' },
    { group: 'threshold_fields', key: 'change_pct', label: '日涨跌幅' },
    { group: 'builtin_signals', key: 'signal_ma_golden_5_20', label: 'MA5上穿MA20 (金叉)' },
  ],
  fetchedAt: 1_757_000_000_000,
  source: 'TSP 监控规则 · A 股研究数据',
  status: 'ok',
  dropped: 0,
} as const

async function render(symbol = '600519.SS', onSelect: (symbol: string) => void = vi.fn()) {
  await act(async () => root.render(<AlertsPanel symbol={symbol} onSelect={onSelect} createEventSource={createEventSource} now={now} />))
  await act(async () => {})
  return FakeStream.instances[0]!
}

beforeEach(() => {
  clock = 1_757_000_100_000
  FakeStream.instances = []
  container = document.createElement('div')
  document.body.append(container)
  root = createRoot(container)
  fetchMock = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) =>
    new Response(JSON.stringify(optionsResult), { status: 200 }),
  )
  vi.stubGlobal('fetch', fetchMock)
})

afterEach(async () => {
  await act(async () => root.unmount())
  container.remove()
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

describe('AlertsPanel', () => {
  it('订阅代理路由并按四类监控归类推送到达的告警', async () => {
    const stream = await render()
    expect(stream.url).toBe('/api/data-management/alert-stream')

    await act(async () => {
      stream.open()
      stream.push([priceAlert, signalAlert, strategyAlert, sectorAlert])
    })

    const sections = [...container.querySelectorAll('section[aria-label]')]
    expect(sections.map((section) => section.querySelector('h3')?.textContent)).toEqual(['策略', '个股信号', '价格波动', '市场异动'])
    const byLabel = new Map(sections.map((section) => [section.querySelector('h3')!.textContent, section.textContent ?? '']))
    expect(byLabel.get('策略')).toContain('002115.SZ')
    expect(byLabel.get('策略')).toContain('布林突破策略')
    expect(byLabel.get('个股信号')).toContain('000001.SZ')
    expect(byLabel.get('价格波动')).toContain('600000.SS')
    // 板块监控与异动监控都是市场层面的异动，归入市场异动而不是自成一类。
    expect(byLabel.get('市场异动')).toContain('白酒板块异动')
    expect(byLabel.get('市场异动')).toContain('全市场')
    expect(container.textContent).toContain('4 条告警')
  })

  it('推送断开在面板上可见：重连中与已放弃两种断开都显式呈现', async () => {
    const stream = await render()
    await act(async () => {
      stream.open()
      stream.push([priceAlert])
    })
    expect(container.textContent).toContain('推送已连接')

    await act(async () => stream.disconnect())
    expect(container.querySelector('[role="alert"]')?.textContent).toContain('告警推送已断开，正在重连')
    expect(container.textContent).toContain('推送已断开 · 重连中')
    // 断开期间已收到的告警仍在，但状态不再声称已更新。
    expect(container.textContent).toContain('浦发涨跌幅监控')
    expect(container.textContent).not.toContain('已更新')

    await act(async () => stream.disconnect(true))
    expect(container.querySelector('[role="alert"]')?.textContent).toContain('告警推送已断开')
    expect(container.textContent).toContain('浏览器已停止自动重连')
    expect(container.textContent).toContain('未显示本地 fixture')
  })

  it('代理的断流帧带着上游原因进入错误态，并可重新订阅', async () => {
    const stream = await render()
    await act(async () => stream.open())
    await act(async () => stream.streamError('TSP 告警推送已断开'))

    expect(container.querySelector('[role="alert"]')?.textContent).toContain('TSP 告警推送已断开')
    expect(container.textContent).toContain('错误')

    const retry = [...container.querySelectorAll('button')].find((button) => button.textContent === '重新订阅')
    expect(retry).toBeDefined()
    await act(async () => retry!.click())
    await act(async () => {})

    expect(FakeStream.instances).toHaveLength(2)
    expect(stream.closed).toBe(true)
    await act(async () => {
      FakeStream.instances[1]!.open()
      FakeStream.instances[1]!.push([priceAlert])
    })
    expect(container.textContent).toContain('推送已连接')
    expect(container.querySelector('[role="alert"]')).toBeNull()
  })

  it('重连后重复推送的历史告警不再出现第二条', async () => {
    const stream = await render()
    await act(async () => {
      stream.open()
      stream.push([priceAlert, signalAlert])
    })
    expect(container.querySelectorAll('section[aria-label] button')).toHaveLength(2)

    await act(async () => stream.disconnect())
    await act(async () => {
      stream.open()
      // 重连后上游重播历史告警，并追加一条新的。
      stream.push([priceAlert, signalAlert, strategyAlert])
    })

    const rules = [...container.querySelectorAll('section[aria-label] button')].map((button) => button.textContent ?? '')
    expect(rules).toHaveLength(3)
    expect(rules.filter((text) => text.includes('浦发涨跌幅监控'))).toHaveLength(1)
    expect(rules.filter((text) => text.includes('MA5 上穿 MA20'))).toHaveLength(1)
    expect(container.textContent).toContain('3 条告警')
  })

  it('点击告警把交易品种推给主组，市场级告警不可点击', async () => {
    const onSelect = vi.fn()
    const stream = await render('600519.SS', onSelect)
    await act(async () => {
      stream.open()
      stream.push([signalAlert, sectorAlert])
    })

    const buttons = [...container.querySelectorAll<HTMLButtonElement>('section[aria-label] button')]
    const stockAlert = buttons.find((button) => button.textContent?.includes('MA5 上穿 MA20'))!
    await act(async () => stockAlert.click())
    expect(onSelect).toHaveBeenCalledWith('000001.SZ')

    const marketAlert = buttons.find((button) => button.textContent?.includes('白酒板块异动'))!
    expect(marketAlert.disabled).toBe(true)
    await act(async () => marketAlert.click())
    expect(onSelect).toHaveBeenCalledTimes(1)
  })

  it('渲染四种数据状态：空、有告警、部分丢弃、推送错误', async () => {
    const stream = await render()
    await act(async () => stream.open())
    expect(container.textContent).toContain('当前没有告警')
    expect(container.textContent).toContain('暂无告警')
    expect(container.querySelector('[role="alert"]')).toBeNull()

    await act(async () => stream.push([priceAlert]))
    expect(container.textContent).toContain('已更新')
    expect(container.textContent).not.toContain('当前没有告警')

    // 非法记录（缺少上游主键）在代理侧被丢弃，面板显示 partial 与丢弃计数。
    await act(async () => stream.push([signalAlert, { source: 'price', rule_name: '缺少时间戳' }]))
    expect(container.textContent).toContain('部分数据')
    expect(container.querySelector('[role="status"]')?.textContent).toContain('已丢弃 1 条非法监控告警记录')

    await act(async () => stream.pushRaw({ records: [], fetchedAt: null, source: TSP_ALERT_SOURCE, status: 'error', dropped: 0, error: 'TSP 接口返回 HTTP 500' }))
    expect(container.querySelector('[role="alert"]')?.textContent).toContain('TSP 接口返回 HTTP 500')
    expect(container.textContent).toContain('错误')
  })

  it('心跳停更时显式提示，不假装盘中没有信号', async () => {
    vi.useFakeTimers()
    const stream = await render()
    await act(async () => {
      stream.open()
      stream.push([priceAlert])
    })
    expect(container.textContent).toContain('推送已连接')

    clock += 60_000
    await act(async () => {
      await vi.advanceTimersByTimeAsync(6_000)
    })

    expect(container.querySelector('[role="alert"]')?.textContent).toContain('没有收到推送心跳')
    expect(container.textContent).toContain('推送停滞')

    clock += 1_000
    await act(async () => stream.heartbeat())
    expect(container.textContent).toContain('推送已连接')
    expect(container.textContent).not.toContain('没有收到推送心跳')
  })

  it('读取 TSP 监控规则选项作为可用规则的展示，规则求值仍在 TSP 侧', async () => {
    await render()

    expect(fetchMock.mock.calls[0]?.[0]).toBe('/api/data-management?view=tsp-monitor-options')
    expect(container.textContent).toContain('规则类型 2')
    expect(container.textContent).toContain('阈值字段 1')
    expect(container.textContent).toContain('内置信号 1')
    expect(container.textContent).toContain('自定义信号 0')
  })

  it('规则选项读取失败时显式降级，不影响推送订阅', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ detail: 'boom' }), { status: 502 })))
    const stream = await render()
    await act(async () => {
      stream.open()
      stream.push([priceAlert])
    })

    expect(container.textContent).toContain('监控规则选项暂不可用')
    expect(container.textContent).toContain('浦发涨跌幅监控')
  })

  it('非 A 股交易品种显式不适用：不订阅推送、不读规则选项、不显示任何告警', async () => {
    await act(async () =>
      root.render(<AlertsPanel symbol="AAPL" onSelect={vi.fn()} createEventSource={createEventSource} now={now} />),
    )
    await act(async () => {})

    expect(FakeStream.instances).toHaveLength(0)
    expect(fetchMock).not.toHaveBeenCalled()
    expect(container.textContent).toContain('不适用于当前交易品种')
    expect(container.textContent).toContain('AAPL')
    expect(container.textContent).toContain('未显示本地 fixture')
    expect(container.querySelector('section[aria-label]')).toBeNull()
  })

  it('切到 A 股交易品种后才建立订阅', async () => {
    await act(async () =>
      root.render(<AlertsPanel symbol="00700.HK" onSelect={vi.fn()} createEventSource={createEventSource} now={now} />),
    )
    await act(async () => {})
    expect(FakeStream.instances).toHaveLength(0)

    await act(async () =>
      root.render(<AlertsPanel symbol="000001.SZ" onSelect={vi.fn()} createEventSource={createEventSource} now={now} />),
    )
    await act(async () => {})

    expect(FakeStream.instances).toHaveLength(1)
    expect(FakeStream.instances[0]?.url).toBe('/api/data-management/alert-stream')
  })
})
