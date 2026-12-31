// SPDX-License-Identifier: AGPL-3.0-only
import '../../i18n/test-locale'
import { expect, it } from 'vite-plus/test'
import { commonPnlCurrency, commonQuote, engineTerms, symbolRef, type EngineDirectory } from '../kit/engine-symbol'
import { heldSize } from './held-size'
import { exitDraftOf, parseExitDraft, volumeAllowed, volumeCandidates, volumeRows } from './exit-limits-model'

const first = 'FOOUSD-PERP.VENUE'
const next = 'BARUSD-PERP.VENUE'
const entry = {
  ref: first,
  product: 'perp',
  category: 'crypto',
  base: 'FOO',
  quote: 'USD',
  unitOfMeasure: 'FOO',
  unitOfMeasureQty: 0.01,
  contractMultiplier: 5,
} as const
type Item = NonNullable<ReturnType<EngineDirectory['get']>>
const directory = new Map<string, Item>([
  [first, entry],
  [next, { ...entry, base: 'BAR', unitOfMeasure: 'BAR', ref: next }],
  ['BARUSD-PERP.OTHER', { ...entry, ref: 'BARUSD-PERP.OTHER', base: 'BAR', unitOfMeasure: 'BAR' }],
  ['FOOUSD.VENUE', { ...entry, ref: 'FOOUSD.VENUE', product: 'spot' }],
  ['BTCUSD-PERP.VENUE', { ...entry, ref: 'BTCUSD-PERP.VENUE', base: 'BTC', unitOfMeasure: 'USD' }],
  ['FOOEUR-PERP.VENUE', { ...entry, ref: 'FOOEUR-PERP.VENUE', quote: 'EUR' }],
  ['OLD.VENUE', { ...entry, ref: 'OLD.VENUE', delaySeconds: 900 }],
])

it('明确的单位和乘数优先于币名猜测，反向合约结算与计价币分开', () => {
  expect(symbolRef('FOOUSD.P.VENUE')).toBe(first)
  expect(engineTerms(first, directory)?.kind).toBe('linear')
  expect(heldSize([], first, '4', directory).text).toBe('0.2 FOO')
  expect(heldSize('base', first, '4', directory).text).toBe('4 FOO')
  expect(heldSize('unknown', first, '4', directory).text).toBe('4 张')
  expect(commonQuote(['BTCUSD-PERP.VENUE'], directory)).toBe('USD')
  expect(commonPnlCurrency(['BTCUSD-PERP.VENUE'], directory)).toBe('BTC')
})

it('按原始报价币比成交额，排除跨场所、跨产品、异币、延迟、非法值和重复报价', () => {
  expect(volumeAllowed([first], [], directory)).toBe(true)
  expect(volumeAllowed([first, next], [], directory)).toBe(true)
  expect(volumeAllowed(['605990.XSHG'])).toBe(true)
  const rows = [
    first,
    next,
    'FOOUSD.VENUE',
    'BARUSD-PERP.OTHER',
    'FOOEUR-PERP.VENUE',
    'OLD.VENUE',
    'BTCUSD-PERP.VENUE',
  ].map((instrumentId) => ({ instrumentId, quoteVolume24h: '30' }))
  expect(volumeRows(rows, [first], directory).map((x) => x.id)).toEqual([first, next])
  expect(
    volumeRows([...rows, { instrumentId: 'FOOUSD.P.VENUE', quoteVolume24h: '30' }], [first], directory).map(
      (r) => r.id,
    ),
  ).toEqual([next])
  expect(volumeRows([{ instrumentId: next, quoteVolume24h: '-1' }], [first], directory)).toEqual([])
  expect(volumeCandidates([first], ['FOOUSD.P.VENUE', next])).toEqual([first, next])
  const draft = { ...exitDraftOf(undefined), volumeTop: { on: true, count: '1', picked: [next] } }
  expect(parseExitDraft(draft, [first], directory).values.volumeTop).toBe('1:' + first + ',' + next)
  expect(parseExitDraft(draft, ['FOOEUR-PERP.VENUE'], directory).errors.volumeTop).toBeTruthy()
})
