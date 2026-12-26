// SPDX-License-Identifier: AGPL-3.0-only
import { I18nProvider } from '@lingui/react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, expect, it, vi } from 'vite-plus/test'
import { estop, type EstopDone, type EstopRecord } from '../../execution/estop'
import { tradingEnv, type TradingEnv } from '../../execution/test-env'
import { activateLocale, i18n } from '../../i18n/i18n'
import { EstopReport } from './EstopReport'

let env: TradingEnv
afterEach(async () => {
  vi.restoreAllMocks()
  env?.dispose()
  await activateLocale('zh-CN')
})

const order = {
  account: 'acc-1',
  instrument: 'BTCUSDT-PERP.OKX',
  side: 'buy',
  type: 'limit',
  qty: '1',
  filledQty: '0',
  price: '100',
  state: 'working',
}
const result: EstopDone = {
  ok: true,
  id: 'e1',
  at: 1000,
  alreadyLocked: false,
  engineRequested: true,
  canceled: [{ ...order, id: 'o-canceled', qty: '0.1', filledQty: '0.04', state: 'canceled' }],
  closed: [{ ...order, id: 'o-rejected', state: 'rejected' }],
  requested: [],
  kept: [],
  failed: [{ ...order, id: 'o-failed', reason: 'venue said no' }],
  positions: [{ account: 'acc-1', instrument: 'BTCUSDT-PERP.OKX', leg: 'net', qty: '-2', avgPrice: '100' }],
}
async function render(change: Partial<EstopRecord>, locale: 'zh-CN' | 'en' = 'zh-CN') {
  env = await tradingEnv()
  await activateLocale(locale)
  vi.spyOn(estop, 'get').mockReturnValue({
    id: 'e1',
    askedAt: 1000,
    outcome: 'done',
    code: null,
    reason: null,
    result,
    receipt: null,
    ...change,
  })
  return renderToStaticMarkup(
    <I18nProvider i18n={i18n}>
      <EstopReport execution={env.client} ledger={env.ledger} />
    </I18nProvider>,
  )
}

it('有撤失败、引擎没回执：标题写还有 2 项没确认，逐单写单号、原因、账户，余仓写明没平，解锁不恢复策略', async () => {
  const html = await render({})
  for (const text of [
    '还有 2 项没确认',
    'o-failed',
    'venue said no',
    'o-canceled',
    'acc-1',
    '1 个仓位没有止损',
    '成交了 0.04，撤掉 0.06',
    '被拒 1',
    '急停没有平它',
    '解锁不会自动恢复策略',
  ])
    expect(html).toContain(text)
  expect(html.indexOf('o-failed')).toBeLessThan(html.indexOf('o-canceled'))
  // 没有止损的仓位排在所有单前面
  expect(html.indexOf('急停没有平它')).toBeLessThan(html.indexOf('o-failed'))
})

it('引擎说收到了、实例还在跑：写未确认停止并列出是哪些；停下以后才写已停', async () => {
  const receipt = { at: 1001, ok: true, estopId: 'e1', stoppedAt: null, running: ['trend-btc', 'trend-sol'] }
  const html = await render({ receipt })
  expect(html).toContain('未确认停止')
  expect(html).toContain('trend-btc, trend-sol')
  expect(html).not.toContain('引擎已停')
  env.dispose()
  expect(await render({ receipt: { ...receipt, running: [], stoppedAt: 1500 } })).toContain('引擎已停')
})

it('没收到回复：三行都是未确认，写去哪核查，旧清单标明不是这一次的，不出现「已执行」', async () => {
  const html = await render({ outcome: 'unconfirmed', code: 'unknown' })
  expect(html).toContain('没收到急停的结果')
  expect(html).toContain('先到交易所的网页或 App')
  expect(html).toContain('不是这一次的')
  expect(html).not.toContain('已执行')
  expect(html).not.toContain('已锁上')
})

it('英文界面不漏汉字', async () => {
  expect(await render({}, 'en')).not.toMatch(/[\u4e00-\u9fff]/)
  env.dispose()
  expect(await render({ outcome: 'unconfirmed' }, 'en')).not.toMatch(/[\u4e00-\u9fff]/)
})
