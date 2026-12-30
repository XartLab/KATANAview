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

it('留着的单里有触发后会反向的：标题点名，逐张写方向、数量、触发价和最多反向多少，不写成都处理好了', async () => {
  const kept = [
    {
      ...order,
      id: 'o-big',
      side: 'sell',
      type: 'stop',
      qty: '0.05',
      price: '58000',
      reduceOnly: false,
      reverse: '0.03',
    },
    { ...order, id: 'o-safe', side: 'sell', type: 'stop', price: '57000', reduceOnly: true },
  ]
  const html = await render({ result: { ...result, engineRequested: false, closed: [], failed: [], kept } })
  for (const text of [
    '1 张触发后可能反向开仓或加仓',
    '最多会开出 0.03 空仓',
    '58,000',
    '留着的条件单',
    '只会减仓，急停不撤',
  ])
    expect(html).toContain(text)
  expect(html).toContain('data-tone="bad"')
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

it('没能从交易所确认：写明到交易所看，标题不写都撤了', async () => {
  const clean = { ...result, engineRequested: false, canceled: [], closed: [], failed: [], positions: [] }
  expect(await render({ result: clean })).toContain('该撤的单都撤了')
  env.dispose()
  const html = await render({ result: { ...clean, exchangeUnconfirmed: true } })
  expect(html).toContain('没能从交易所确认，请到交易所看')
  expect(html).toContain('还有 1 项没确认')
  expect(html).not.toContain('该撤的单都撤了')
})

it('没读到的几样逐个点名', async () => {
  const html = await render({
    result: { ...result, exchangeUnconfirmed: true, exchangeUnread: ['iceberg', 'twap', 'positions'] },
  })
  expect(html).toContain('没能从交易所确认：冰山委托、时间加权委托、仓位没读到，请到交易所看')
})

it('撤掉的平仓方向的限价单：总数写在前面，逐张写品种、方向、价、量，并说止盈没有了', async () => {
  const tp = { ...order, side: 'sell', state: 'canceled', closing: true as const }
  const canceled = [
    { ...tp, id: 'tp-1', price: '120', qty: '2' },
    { ...tp, id: 'tp-2', price: '130' },
    { ...order, id: 'buy-1', state: 'canceled' },
  ]
  const html = await render({ result: { ...result, canceled } })
  expect(html).toContain('撤掉的单里有 2 张和仓位方向相反')
  expect(html.match(/当止盈挂的话，要重新挂/g)).toHaveLength(2)
  const text = html.replace(/<[^>]+>/g, '')
  expect(text).toMatch(/BTCUSDT\S* 卖\S* 限价\S* 2 @ 120/)
  expect(text).toMatch(/BTCUSDT\S* 卖\S* 限价\S* 1 @ 130/)
})

it('英文界面不漏汉字', async () => {
  const all = {
    exchangeUnconfirmed: true as const,
    exchangeUnread: ['orders', 'conditional,oco', 'trigger', 'chase'] as const,
  }
  const canceled = [{ ...order, id: 'tp', state: 'canceled', closing: true as const }]
  expect(
    await render({ result: { ...result, ...all, exchangeUnread: [...all.exchangeUnread], canceled } }, 'en'),
  ).not.toMatch(/[\u4e00-\u9fff]/)
  env.dispose()
  expect(await render({ result: { ...result, exchangeUnconfirmed: true } }, 'en')).not.toMatch(/[\u4e00-\u9fff]/)
  env.dispose()
  expect(await render({}, 'en')).not.toMatch(/[\u4e00-\u9fff]/)
  env.dispose()
  expect(await render({ outcome: 'unconfirmed' }, 'en')).not.toMatch(/[\u4e00-\u9fff]/)
})
