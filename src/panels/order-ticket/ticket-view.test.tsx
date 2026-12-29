// SPDX-License-Identifier: AGPL-3.0-only
import { I18nProvider } from '@lingui/react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeAll, describe, expect, it } from 'vite-plus/test'
import { activateLocale, i18n } from '../../i18n/i18n'
import { emptyConfig, resolveSettings, setSetting } from '../kit/config'
import { detectImmediateExecution, immediateWarningText } from './immediate-exec'
import { PricePicks } from './PricePicks'
import { orderTicketSpec } from './spec'

beforeAll(() => activateLocale('zh-CN'))

describe('下单栏显示设置', () => {
  it('填的数量不进撤销历史：退成空的会拿默认数量顶上（#3460）', () => {
    expect(orderTicketSpec.fields.find((field) => field.key === 'qtyEntry')?.noHistory).toBe(true)
  })

  it('改数量单位就清掉填的数，表单没显示时也一样；写回同一个单位、从没填过的不动（#3460）', () => {
    const put = (config: ReturnType<typeof emptyConfig>, key: string, value: unknown) => {
      const next = setSetting(orderTicketSpec, config, key, value)
      if (typeof next === 'string') throw new Error(next)
      return next
    }
    const entryOf = (config: ReturnType<typeof emptyConfig>) =>
      resolveSettings(orderTicketSpec, config.settings).qtyEntry
    const typed = put(emptyConfig(), 'qtyEntry', '4 contract')
    expect(entryOf(put(typed, 'qtyUnit', 'contract'))).toBe('4 contract')
    const away = put(typed, 'qtyUnit', 'base')
    expect(entryOf(away)).toBe('cleared')
    expect(entryOf(put(away, 'qtyUnit', 'contract'))).toBe('cleared')
    expect(entryOf(put(emptyConfig(), 'qtyUnit', 'base'))).toBe('')
  })

  it('外观按面板存取，重开恢复设置，订单类型不受影响', () => {
    const original = emptyConfig()
    const view = { density: 'comfortable', showFunds: false, showPricePicks: false, showStrategy: false }
    let saved = original
    for (const [key, value] of Object.entries({ type: 'market', ...view })) {
      const next = setSetting(orderTicketSpec, saved, key, value)
      if (typeof next === 'string') throw new Error(next)
      saved = next
    }
    expect(resolveSettings(orderTicketSpec, JSON.parse(JSON.stringify(saved.settings)))).toMatchObject({
      type: 'market',
      ...view,
    })
    expect(resolveSettings(orderTicketSpec, original.settings)).toMatchObject({
      type: 'limit',
      density: 'compact',
      showFunds: true,
      showPricePicks: true,
      showStrategy: true,
    })
  })
  it('中间价只在能算出价格时出现，不与已有的对手价模式混淆', () => {
    const html = (midpoint: string | null) =>
      renderToStaticMarkup(
        <I18nProvider i18n={i18n}>
          <PricePicks active="counter" book midpoint={midpoint} onPick={() => {}} />
        </I18nProvider>,
      )
    expect(html(null)).not.toContain('中间价')
    const valid = html('100.5')
    expect(valid).toContain('中间价')
    expect(valid).toContain('100.5')
    expect(valid).toContain('aria-pressed="true">对手价')
  })
})

describe('下单前的穿价提示', () => {
  it.each([
    ['buy', '买入', '101', '100.5'],
    ['sell', '卖出', '99.5', '99.5'],
  ] as const)('%s 只做 Maker 时提示核价，切回普通限价单时恢复成交提示', (side, label, price, reference) => {
    const warning = detectImmediateExecution({
      side,
      type: 'limit',
      price,
      stopPrice: '',
      last: '100',
      book: { bid: 99.5, ask: 100.5 },
    })
    expect(warning).not.toBeNull()
    const format = (value: string) => Number(value).toFixed(2)
    const crossing = `${label}限价 ${format(price)} 已穿价（参考 ${format(reference)}）`
    expect(immediateWarningText(warning!, 'post_only', label, format)).toBe(
      `${crossing}。只做 Maker 的订单不能主动成交，请核对价格。`,
    )
    for (const tif of ['GTC', 'IOC', 'FOK'] as const)
      expect(immediateWarningText(warning!, tif, label, format)).toBe(`${crossing}，提交后将立即成交`)
  })

  it('从只做 Maker 切到条件单，触发提示仍按最新价显示', () => {
    const warning = detectImmediateExecution({
      side: 'sell',
      type: 'stop_limit',
      price: '100',
      stopPrice: '100.5',
      last: '100',
      book: null,
    })
    expect(warning).not.toBeNull()
    expect(immediateWarningText(warning!, 'post_only', '卖出', String)).toBe(
      '卖出触发价 100.5 已满足触发条件（最新 100），提交后将立即触发',
    )
  })
})
