// SPDX-License-Identifier: AGPL-3.0-only
import { I18nProvider } from '@lingui/react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeAll, describe, expect, it } from 'vite-plus/test'
import { activateLocale, i18n } from '../../i18n/i18n'
import { emptyConfig, resolveSettings, setSetting } from '../kit/config'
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
