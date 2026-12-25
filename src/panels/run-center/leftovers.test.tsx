// SPDX-License-Identifier: AGPL-3.0-only
import type { EngineInstance, EngineOrder, EnginePosition, EngineSnapshot } from '@katanaview/market/wire/engine'
import { I18nProvider } from '@lingui/react'
import { renderToString } from 'react-dom/server'
import { beforeAll, describe, expect, it } from 'vite-plus/test'
import { activateLocale, i18n } from '../../i18n/i18n'
import { StopLeftovers, Unattended } from './Leftovers'
import { leftovers, unattended } from './leftovers-model'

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
    triggerPrice: '55',
    price: null,
    role,
  }) as EngineOrder
const snapshot = (patch: Partial<EngineSnapshot>, exec = 'sandbox') =>
  ({
    engine: { exec },
    instances: [],
    strategies: [],
    positions: [],
    orders: [],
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

  it('停止框列出仓位和止损，不把会撤掉的入场单算成留下的', () => {
    const out = html(<StopLeftovers snapshot={stopped} instanceId="a" />)
    expect(out).toContain('不会平仓')
    expect(out).toContain('@ 55')
    expect(out).toContain('不归这个实例')
    expect(out).not.toContain('入场')
  })

  it('没有东西留下就什么也不写', () => {
    expect(html(<StopLeftovers snapshot={snapshot({ instances: [instance('a', 'running')] })} instanceId="a" />)).toBe(
      '',
    )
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
