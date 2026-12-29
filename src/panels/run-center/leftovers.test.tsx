// SPDX-License-Identifier: AGPL-3.0-only
import type { EngineInstance, EngineOrder, EnginePosition, EngineSnapshot } from '@katanaview/market/wire/engine'
import { I18nProvider } from '@lingui/react'
import { renderToString } from 'react-dom/server'
import { beforeAll, describe, expect, it } from 'vite-plus/test'
import { activateLocale, i18n } from '../../i18n/i18n'
import { StopLeftovers, Unattended } from './StopLeftovers'
import { leftovers, unattended, uncovered } from './leftovers-model'

beforeAll(() => activateLocale('zh-CN'))

const instance = (id: string, state: string) => ({ id, state, symbols: ['SOL-USDT-SWAP.OKX'] }) as EngineInstance
const position = (strategyId: string, quantity = '1') =>
  ({
    strategyId,
    instrumentId: 'SOL-USDT-SWAP.OKX',
    positionSide: 'LONG',
    quantity,
    avgPxOpen: '61.96',
  }) as EnginePosition
const order = (strategyId: string, role: string, orderStatus = 'ACCEPTED') =>
  ({
    clientOrderId: `${strategyId}-${role}-${orderStatus}`,
    strategyId,
    instrumentId: 'SOL-USDT-SWAP.OKX',
    orderSide: 'SELL',
    orderType: 'STOP_MARKET',
    orderStatus,
    quantity: '1',
    filledQty: '0',
    triggerPrice: '55',
    price: null,
    role,
  }) as EngineOrder
const snapshot = (patch: Partial<EngineSnapshot>, exec = 'sandbox') =>
  ({
    engine: { exec },
    account: { accountId: 'OKX-001' },
    instances: [],
    strategies: [],
    positions: [],
    orders: [],
    instruments: [],
    ...patch,
  }) as unknown as EngineSnapshot
const html = (node: React.ReactNode) =>
  renderToString(<I18nProvider i18n={i18n}>{node}</I18nProvider>).replaceAll('<!-- -->', '')

describe('停下以后还留着什么', () => {
  const stopped = snapshot({
    instances: [instance('a', 'stopped')],
    positions: [position('a'), position('EXTERNAL', '2')],
    orders: [order('a', 'stop'), order('a', 'entry'), order('a', 'tp', 'CANCELED')],
  })

  it('实例自己的和别人名下的分开', () => {
    const found = leftovers(stopped, 'a')
    expect(found.positions.map((item) => item.strategyId)).toEqual(['a'])
    expect(found.others.map((item) => item.strategyId)).toEqual(['EXTERNAL'])
    expect(found.orders.map((item) => item.role)).toEqual(['stop', 'entry'])
  })

  it('同一个框里能平仓时，不再说这里不能平仓', () => {
    const out = html(<StopLeftovers snapshot={stopped} current instanceId="a" closable />)
    expect(out).toContain('平仓并停止')
    expect(out).not.toContain('不能平仓')
  })

  it('停止框列出仓位和止损，说清停后没人管；没撤的入场单单列', () => {
    const out = html(<StopLeftovers snapshot={stopped} current instanceId="a" />)
    expect(out).toContain('不会平仓')
    expect(out).toContain('@ 55')
    expect(out).toContain('没有策略再管')
    expect(out).toContain('没成交的入场单')
    expect(out).toContain('不归这个实例')
    expect(out).not.toContain('没有任何保护')
  })

  it('仓位和挂单按同一个单位写：读到乘数是币数、张数在悬停里；读不到都写张', () => {
    const held = { positions: [position('a', '0.69')], orders: [{ ...order('a', 'stop'), quantity: '0.69' }] }
    const spec = { instrumentId: 'SOL-USDT-SWAP.OKX', multiplier: '0.1', priceIncrement: '0.01', sizeIncrement: '0.01' }
    const out = html(<StopLeftovers snapshot={snapshot({ ...held, instruments: [spec] })} current instanceId="a" />)
    expect(out.match(/title="0\.69 张">0\.069 SOL</g)).toHaveLength(2)
    const bare = html(<StopLeftovers snapshot={snapshot(held)} current instanceId="a" />)
    expect(bare.match(/>0\.69 张</g)).toHaveLength(2)
  })

  it('模拟撮合：停掉引擎仓位会保留，不写成清掉（k-atana#3853）', () => {
    const out = html(<StopLeftovers snapshot={stopped} current instanceId="a" />)
    expect(out).toContain('仓位会保留')
    expect(out).not.toContain('清掉')
  })

  it('没有止损就写没有，不写成有保护单', () => {
    const bare = snapshot({ positions: [position('a')] })
    for (const out of [
      html(<StopLeftovers snapshot={bare} current instanceId="a" />),
      html(<Unattended snapshot={bare} current />),
    ]) {
      expect(out).toContain('没有任何保护')
      expect(out).not.toContain('保护单还留着')
    }
  })

  it('止损数量不够、方向反了、撤掉了都不算盖住', () => {
    const held = position('a', '2')
    expect(uncovered(held, [order('a', 'stop')])).toBe('1')
    expect(uncovered(held, [{ ...order('a', 'stop'), orderSide: 'BUY' }])).toBe('2')
    expect(uncovered(held, [order('b', 'stop')])).toBe('2')
  })

  it('只挂着入场单也要列出来', () => {
    const only = snapshot({ instances: [instance('a', 'stopped')], orders: [order('a', 'entry')] })
    expect(html(<StopLeftovers snapshot={only} current instanceId="a" />)).toContain('没成交的入场单')
    expect(html(<Unattended snapshot={only} current />)).toContain('没成交的入场单')
  })

  it('过期或读不到：明说不知道，不能看着像什么都不留', () => {
    const empty = snapshot({ instances: [instance('a', 'running')] })
    for (const out of [
      html(<StopLeftovers snapshot={empty} current={false} instanceId="a" />),
      html(<StopLeftovers snapshot={null} current={false} />),
    ])
      expect(out).toContain('不知道停止后会留下什么')
    expect(html(<StopLeftovers snapshot={stopped} current={false} instanceId="a" />)).toContain('最后一次读到的')
  })

  it('没有东西留下就什么也不写', () => {
    const empty = snapshot({ instances: [instance('a', 'running')] })
    expect(html(<StopLeftovers snapshot={empty} current instanceId="a" />)).toBe('')
  })

  it('在跑、暂停、只停开仓的实例算有人管，停了和出错的不算', () => {
    for (const state of ['running', 'paused', 'entries_stopped'])
      expect(unattended(snapshot({ instances: [instance('a', state)], positions: [position('a')] })).positions).toEqual(
        [],
      )
    for (const state of ['stopped', 'error'])
      expect(
        unattended(snapshot({ instances: [instance('a', state)], positions: [position('a')] })).positions,
      ).toHaveLength(1)
  })

  it('常驻提示：实盘指向交易所，快照过期要说', () => {
    const real = snapshot({ positions: [position('EXTERNAL')] }, 'okx-demo')
    const out = html(<Unattended snapshot={real} current={false} />)
    expect(out).toContain('1 个仓位没有在跑的策略管')
    expect(out).toContain('交易所的网页')
    expect(out).toContain('快照过期')
  })

  it('回放和模拟撮合不指向交易所', () => {
    for (const exec of ['sandbox', 'replay'])
      expect(html(<Unattended snapshot={snapshot({ positions: [position('x')] }, exec)} current />)).toContain(
        '模拟撮合',
      )
  })
})
