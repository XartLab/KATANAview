// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import {
  ACCOUNTS_UNAVAILABLE,
  agentInvite,
  connectedCount,
  describeServiceStatus,
  describeSourceCard,
  matchCards,
  SEARCH_FROM,
} from './connection-view'
import type { LocalServiceState } from './local-service'
import type { ServiceLinkState } from './service-link'
import type { DataSource, SourceState } from './source-types'

// 「连接」窗的卡片怎么写状态、数怎么数、搜索怎么找；顶栏本机服务弹出层在各种状态下写什么、给不给处理办法。

const source = (id: string, patch: Partial<DataSource> = {}): DataSource =>
  ({
    id: `service:${id}`,
    venues: [id],
    name: `${id}（本机服务）`,
    scope: '开发与测试',
    note: `${id} 的说明`,
    state: 'ready' as SourceState,
    ...patch,
  }) as DataSource

const UP: LocalServiceState = { status: 'connected', version: '0.1.0', latencyMs: 5 }
const LINK_UP: ServiceLinkState = { status: 'up', version: '0.1.0' }

describe('数据源卡片的状态', () => {
  it('开着、能力声明可用、真实请求却失败（币安 451）：不写「已连接」，红灯，原因写在行内', () => {
    const failure = { category: 'region' as const, text: '币安不允许这个网络所在的地区访问（HTTP 451）' }
    const view = describeSourceCard(source('binance', { failure }), true, UP, LINK_UP)
    expect(view).toMatchObject({ tone: 'danger', status: '出错：币安不允许这个网络所在的地区访问（HTTP 451）' })
    expect(connectedCount([view])).toBe(0)
    expect(describeSourceCard(source('binance'), true, UP, LINK_UP)).toMatchObject({ tone: 'ok', status: '已连接' })
  })

  it('一个源声明几个交易所：详情里「交易所」一行用「、」连着写，搜任何一个都找得到', () => {
    const view = describeSourceCard(source('cn', { venues: ['sse', 'szse', 'bse'] }), false, UP, LINK_UP)
    expect(view.venues).toEqual(['sse', 'szse', 'bse'])
    expect(view.facts[0]).toEqual({ label: '交易所', value: '上交所、深交所、北交所' })
    expect(matchCards([view], '北交所')).toHaveLength(1)
    expect(matchCards([view], 'szse')).toHaveLength(1)
    expect(matchCards([view], 'binance')).toHaveLength(0)
  })

  it('没连：未连接，主操作是「连接」；名字去掉服务拼上的「（本机服务）」，来源写进详情', () => {
    const view = describeSourceCard(source('sim'), false, UP, LINK_UP)
    expect(view).toMatchObject({ name: 'sim', tone: 'off', status: '未连接', action: '连接', on: false })
    expect(view.facts).toContainEqual({ label: '来源', value: '本机服务' })
  })

  it('连着且服务、行情通道都好：已连接，主操作是「断开」', () => {
    expect(describeSourceCard(source('sim'), true, UP, LINK_UP)).toMatchObject({
      tone: 'ok',
      status: '已连接',
      action: '断开',
    })
  })

  it('数据源自己有问题：没连时就写，开着时带上「已开启」', () => {
    expect(describeSourceCard(source('a', { state: 'needs_setup' }), false, UP, LINK_UP)).toMatchObject({
      tone: 'warn',
      status: '还没配置',
    })
    expect(describeSourceCard(source('a', { state: 'unavailable' }), false, UP, LINK_UP)).toMatchObject({
      tone: 'warn',
      status: '现在不可用',
    })
    expect(describeSourceCard(source('a', { state: 'unavailable' }), true, UP, LINK_UP)).toMatchObject({
      tone: 'warn',
      status: '已开启，数据源现在不可用',
    })
  })

  it('开着但本机服务或行情通道有问题：不写「已连接」，写原因', () => {
    const down: LocalServiceState = { status: 'disconnected', message: '连不上本机服务', wasConnected: true }
    expect(describeSourceCard(source('a'), true, down, LINK_UP)).toMatchObject({
      tone: 'warn',
      status: '已开启，本机服务没连上',
    })
    // 本机链路好好的、服务到交易所的行情断了（#744 的 Codex 审查）：照样不写「已连接」。
    expect(describeSourceCard(source('a', { offline: 'OKX 行情连接断开，正在重连' }), true, UP, LINK_UP)).toMatchObject(
      {
        tone: 'warn',
        status: '已开启，OKX 行情连接断开，正在重连',
      },
    )
    expect(describeSourceCard(source('a'), true, UP, { status: 'retrying', message: '连不上本机服务' })).toMatchObject({
      tone: 'warn',
      status: '已开启，行情通道断开了，正在重连',
    })
    expect(describeSourceCard(source('a'), true, UP, { status: 'incompatible', message: '版本对不上' })).toMatchObject({
      tone: 'danger',
      status: expect.stringContaining('版本对不上'),
    })
    expect(describeSourceCard(source('a'), true, UP, { status: 'connecting' })).toMatchObject({ tone: 'on' })
  })

  it('卡片上的字里没有开发者术语', () => {
    const texts = [
      describeSourceCard(source('a'), false, UP, LINK_UP),
      describeSourceCard(source('a'), true, UP, {
        status: 'rejected',
        message: '本机服务重启过，界面手里的凭据已失效',
      }),
      describeSourceCard(source('a', { state: 'needs_setup' }), true, UP, LINK_UP),
    ].map((view) => view.status)
    for (const text of texts) expect(text).not.toMatch(/token|protocol|window\.|Gateway|正式构建/i)
  })
})

describe('「已连接」的数', () => {
  it('回归（#380）：数的就是写着「已连接」的卡，不是存下来的 id，也不含有问题的', () => {
    const list = [source('a'), source('b'), source('c'), source('d', { state: 'unavailable' })]
    // 存下来的连接里有 b、d，还有服务现在没报的 gone。
    const saved = ['service:b', 'service:d', 'service:gone']
    const cards = list.map((item) => describeSourceCard(item, saved.includes(item.id), UP, LINK_UP))
    expect(cards.filter((card) => card.status === '已连接')).toHaveLength(1)
    expect(connectedCount(cards)).toBe(1)
  })

  it('一个都没连是 0；全连上是总数', () => {
    const list = [source('a'), source('b')]
    expect(connectedCount(list.map((item) => describeSourceCard(item, false, UP, LINK_UP)))).toBe(0)
    expect(connectedCount(list.map((item) => describeSourceCard(item, true, UP, LINK_UP)))).toBe(2)
  })
})

describe('搜索', () => {
  const cards = ['binance', 'okx', 'sim'].map((id) => describeSourceCard(source(id), false, UP, LINK_UP))

  it('按名字、交易所、说明找，不分大小写，多个词都要含', () => {
    expect(matchCards(cards, 'BIN').map((card) => card.id)).toEqual(['service:binance'])
    expect(matchCards(cards, 'okx 说明').map((card) => card.id)).toEqual(['service:okx'])
    expect(matchCards(cards, 'binance okx')).toEqual([])
    expect(matchCards(cards, '  ')).toHaveLength(3)
  })

  it('一屏放不下才出搜索', () => {
    expect(SEARCH_FROM).toBeGreaterThan(4)
  })
})

describe('交易账户一块与给 Agent 的那句话', () => {
  it('账户没开放时写原因和现在能做什么，用户的话', () => {
    expect(ACCOUNTS_UNAVAILABLE.title).toBe('实盘账户还没开放')
    expect(ACCOUNTS_UNAVAILABLE.body).toContain('回放交易')
    expect(`${ACCOUNTS_UNAVAILABLE.title}${ACCOUNTS_UNAVAILABLE.body}`).not.toMatch(/Execution Gateway|交易锁|window\./)
  })

  it('给 Agent 的那句只指路：读页面地址下的 llms.txt，不夹接口调用', () => {
    expect(agentInvite('http://127.0.0.1:5173')).toBe(
      'Read http://127.0.0.1:5173/llms.txt and connect yourself to KATANA',
    )
    expect(agentInvite('http://127.0.0.1:5173/')).toBe(
      'Read http://127.0.0.1:5173/llms.txt and connect yourself to KATANA',
    )
    expect(agentInvite('http://127.0.0.1:5173')).not.toContain('window.katana')
  })
})

describe('顶栏的本机服务弹出层', () => {
  it('都好：绿灯，写「已连接本机服务」，有状态、版本、行情通道三行，没有处理办法', () => {
    const view = describeServiceStatus(UP, LINK_UP)
    expect(view).toMatchObject({ tone: 'ok', label: '已连接本机服务', advice: null, recheck: false })
    expect(view.rows.map((row) => [row.label, row.value])).toEqual([
      ['状态', '已连接'],
      ['版本', '0.1.0'],
      ['行情通道', '已连上'],
    ])
  })

  it('没有找到服务：灰灯，写怎么办，能重新检查', () => {
    const view = describeServiceStatus({ status: 'absent' }, { status: 'idle' })
    expect(view).toMatchObject({ tone: 'off', label: '未连接本机服务', recheck: true })
    expect(view.advice).toContain('桌面版')
    expect(`${view.advice}${view.hint}`).not.toContain('pnpm')
  })

  it('连上过又断了：红灯、写原因；没连上过：黄灯', () => {
    const lost = describeServiceStatus(
      { status: 'disconnected', message: '本机服务已退出', wasConnected: true },
      { status: 'idle' },
    )
    expect(lost).toMatchObject({ tone: 'danger', label: '本机服务已断开', recheck: true })
    expect(lost.rows).toContainEqual({ label: '原因', value: '本机服务已退出', tone: 'off' })
    const never = describeServiceStatus(
      { status: 'disconnected', message: '连不上本机服务', wasConnected: false },
      { status: 'idle' },
    )
    expect(never).toMatchObject({ tone: 'warn', label: '连不上本机服务' })
  })

  it('服务好、行情通道有问题：灯随行情通道变色，写处理办法', () => {
    const retrying = describeServiceStatus(UP, { status: 'retrying', message: '连不上本机服务' })
    expect(retrying).toMatchObject({ tone: 'warn', label: '行情通道已断开', recheck: true })
    expect(retrying.advice).toContain('自动重连')
    const incompatible = describeServiceStatus(UP, { status: 'incompatible', message: '版本对不上，请更新' })
    expect(incompatible).toMatchObject({ tone: 'danger', label: '行情通道版本不符', advice: '版本对不上，请更新' })
    const rejected = describeServiceStatus(UP, { status: 'rejected', message: '本机服务重启过，界面手里的凭据已失效' })
    expect(rejected.tone).toBe('danger')
    expect(rejected.advice).toContain('重新检查')
  })

  it('行情通道在连、待用时灯仍是绿的：这不是问题', () => {
    expect(describeServiceStatus(UP, { status: 'connecting' })).toMatchObject({ tone: 'ok', advice: null })
    expect(describeServiceStatus(UP, { status: 'waiting' })).toMatchObject({ tone: 'ok', advice: null })
  })
})
