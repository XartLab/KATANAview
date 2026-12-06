// SPDX-License-Identifier: AGPL-3.0-only
import { I18nProvider } from '@lingui/react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeAll, describe, expect, it } from 'vite-plus/test'
import { activateLocale, i18n } from '../../i18n/i18n'
import { SealLine } from './SealLine'
import type { Seal } from './symbol-details-model'

// 封单那一行（#2168 审查）：盘口断开（live=false）时，封死、没封死（对面有挂单 / 板价上无量）三种结论都要标出是断开前最后一次收到的。

beforeAll(() => activateLocale('zh-CN'))

const render = (seal: Seal, live: boolean) =>
  renderToStaticMarkup(
    <I18nProvider i18n={i18n}>
      <SealLine seal={seal} by="amount" onBy={() => {}} precision={2} live={live} />
    </I18nProvider>,
  )

const sealed: Seal = { status: 'real', side: 'up', price: 11, against: 0, qty: 120_000, amount: 1_320_000 }
const open: Seal = { status: 'fake', side: 'up', price: 11, against: 3_000, qty: 50_000, amount: 550_000 }
const unknown: Seal = { status: 'fake', side: 'down', price: 9, against: 0, qty: 0, amount: 0 }

describe('封单那一行', () => {
  it('盘口断开时封死、两种没封死都标「盘口断开」，说是最后一次收到的', () => {
    for (const seal of [sealed, open, unknown]) {
      const html = render(seal, false)
      expect(html).toContain('data-stale="true"')
      expect(html).toContain('盘口断开')
    }
    expect(render(sealed, false)).toContain('封单额')
    expect(render(unknown, true)).toContain('跌停价上没有封单')
    expect(render(open, true)).toMatch(/还有 \S+ 挂单没清/)
  })
  it('盘口实时时不标', () => {
    for (const seal of [sealed, open, unknown]) {
      const html = render(seal, true)
      expect(html).not.toContain('data-stale')
      expect(html).not.toContain('盘口断开')
    }
  })
})
