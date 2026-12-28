// SPDX-License-Identifier: AGPL-3.0-only
import { I18nProvider } from '@lingui/react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeAll, describe, expect, it } from 'vite-plus/test'
import { activateLocale, i18n } from '../../i18n/i18n'
import { ExitFields, type ExitField } from './ExitFields'
import { OrderEditCard } from './OrderEditCard'
import { legChange, legSideOk } from './order-edit-legs'

beforeAll(() => activateLocale('zh-CN'))

describe('改单卡上挂单的止盈止损', () => {
  it('只交改过的那边：改价给新价，⊖ 撤给 null，新填的给价，没动的不给', () => {
    expect(legChange({ takeProfit: '110', stopLoss: '95' }, { takeProfit: '112', stopLoss: '95' })).toEqual({
      takeProfit: '112',
    })
    expect(legChange({ takeProfit: '110', stopLoss: '95' }, { takeProfit: '110', stopLoss: null })).toEqual({
      stopLoss: null,
    })
    expect(legChange({ takeProfit: null, stopLoss: null }, { takeProfit: '108', stopLoss: null })).toEqual({
      takeProfit: '108',
    })
    expect(legChange({ takeProfit: '110', stopLoss: '95' }, { takeProfit: '110', stopLoss: '95' })).toEqual({})
  })

  it('按改后的入场价判一边：买单止盈在上、止损在下，卖单反过来，没设的算对', () => {
    expect(legSideOk('buy', 100, 'takeProfit', '101')).toBe(true)
    expect(legSideOk('buy', 100, 'stopLoss', '101')).toBe(false)
    expect(legSideOk('sell', 100, 'stopLoss', '101')).toBe(true)
    expect(legSideOk('buy', 100, 'takeProfit', null)).toBe(true)
  })

  it('改的是挂单：卡上列出止盈、止损两行，各带价与 ⊖；不是挂单（没有 legs）不列', () => {
    const card = (legs?: { takeProfit: string | null; stopLoss: string | null }) =>
      renderToStaticMarkup(
        <I18nProvider i18n={i18n}>
          <OrderEditCard
            edit={{
              line: 'l',
              title: '买 限价',
              qty: '1',
              from: '100',
              price: '101',
              ...(legs ? { order: 'o1', side: 'buy' as const, legs } : {}),
            }}
            code="SIM1"
            format={(value) => value}
            onDecide={() => {}}
          />
        </I18nProvider>,
      )
    const out = card({ takeProfit: '110', stopLoss: null })
    expect(out).toContain('这张单的止盈止损')
    expect(out).toContain('撤掉止盈')
    expect(out).toContain('撤掉止损')
    expect(out).toContain('110')
    expect(card()).not.toContain('这张单的止盈止损')
  })
})

describe('下单面板止盈止损的触发价类型', () => {
  const field = (options: ('last' | 'mark' | 'index')[]): ExitField => ({
    value: '110',
    onValue: () => {},
    step: '0.1',
    base: '100',
    ticks: false,
    readout: null,
    onFlip: () => {},
    amount: null,
    trigger: { options, value: 'mark', onValue: () => {} },
  })
  const render = (options: ('last' | 'mark' | 'index')[]) =>
    renderToStaticMarkup(
      <I18nProvider i18n={i18n}>
        <ExitFields on onToggle={() => {}} disabled={null} takeProfit={field(options)} stopLoss={field(options)} />
      </I18nProvider>,
    )

  it('场所有不止一种价：止盈、止损各画一个触发价类型下拉；只有最新价的不画', () => {
    const rich = render(['last', 'mark', 'index'])
    expect(rich).toContain('止盈触发价类型')
    expect(rich).toContain('止损触发价类型')
    expect(rich).toContain('标记价')
    expect(rich).toContain('按所选价触发')
    const plain = render(['last'])
    expect(plain).not.toContain('触发价类型')
    expect(plain).toContain('按最新价触发')
  })
})
