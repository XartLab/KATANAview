// SPDX-License-Identifier: AGPL-3.0-only
import { expect, it } from 'vite-plus/test'
import { rowLink, linkAction, seriesScope, wireQueryLinks } from './row-link'
import { tableData } from './table-rows'
import { env } from './ashare-test-env'
import { insightAxes } from './view-switch'
import { insightChanges } from './views/InsightView'

it('无需逐件指定 link，按公开通道解析，旧列名、禁用和显式通道优先', () => {
  const rows = [{ instrument_id: '601800.XSHG', sector: '材料', trade_date: '2026-12-30', orderId: 'o' }]
  expect(rowLink(rows)).toEqual({ field: 'instrument_id', channel: 'symbol' })
  expect(rowLink(rows, { linkAs: 'sector' })).toEqual({ field: 'sector', channel: 'sector' })
  expect(rowLink(rows, { linkAs: 'tradeDate' })).toEqual({ field: 'trade_date', channel: 'tradeDate' })
  expect(rowLink(rows, { link: 'sector', linkAs: 'sector' })).toEqual({ field: 'sector', channel: 'sector' })
  expect(rowLink(rows, { link: 'code' })).toEqual({ field: 'code', channel: 'symbol' })
  expect(rowLink(rows, { link: '' }).field).toBeUndefined()
})
it('冲突列、可疑值和不公开的订单号不会被当作品种', () => {
  for (const rows of [
    [],
    [{ symbol: 'S', instrumentId: 'T' }],
    [{ symbol: 'S' }, { instrument: 'S' }],
    [{ tradeDate: 'xxx' }],
    [{ symbol: ' ' }, { symbol: 42 }],
    [{ orderId: '1', accountId: 'a', tradeId: '1' }],
  ])
    expect(rowLink(rows).field).toBeUndefined()
  expect(rowLink([{ sector: '原材料' }])).toEqual({ field: 'sector', channel: 'sector' })
})

it('带时点的成交与序列共用 showRange，一次选择不额外发 symbol；无时间不猜，显式旧 link 保留原行为', () => {
  const actions: unknown[][] = []
  const env = {
    link: (...args: unknown[]) => {
      actions.push(args)
    },
    showRange: (...args: unknown[]) => {
      actions.push(args)
      return { ok: true as const }
    },
  }
  const fill = { instrument_id: 'A.XSHG', ts_event: 1700000000000 }
  const data = { rows: [fill], fields: null }
  const binding = linkAction(env, data)
  binding.onRow?.(fill)
  binding.onRow?.({ ...fill, ts_event: null })
  binding.onRow?.({ ...fill, ts_event: 1700000000 })
  binding.onRow?.({ ...fill, ts_event: 1700000000000000 })
  binding.onRow?.({ ts_event: 123 })
  linkAction(env, data, { link: 'instrument_id' }).onRow?.(fill)
  const bar = { symbol: 'B.XSHE', at: 1700000000010 }
  linkAction(
    env,
    { rows: [bar], fields: [{ name: 'at', role: 'time', type: 'time', label: '时间' }] },
    {},
    'at',
  ).onRow?.(bar)
  expect(actions).toEqual([
    ['A.XSHG', fill.ts_event, fill.ts_event],
    ['symbol', 'A.XSHG'],
    ['symbol', 'A.XSHG'],
    ['symbol', 'A.XSHG'],
    ['symbol', 'A.XSHG'],
    ['B.XSHE', bar.at, bar.at],
  ])
})

it('只为时序明细补查询声明的参数，保留固定品种和日期范围，不改原始定义', () => {
  const query = { '@call': 'query', args: { dataset: 'cn.intraday' } }
  const detail = { id: 'root', component: 'AiInsightCard', rows: query }
  const table = { ...detail, component: 'Table' }
  const disabled = { ...detail, link: '' }
  const explicit = {
    ...detail,
    rows: { ...query, args: { ...query.args, params: { symbol: '399001.XSHE', date: '2026-09-30' } } },
  }
  const custom = { ...detail, rows: { ...query, args: { ...query.args, params: { '@path': '/params' } } } }
  const range = {
    ...detail,
    rows: { ...query, args: { ...query.args, params: { symbols: ['000001.XSHG'], start: '2026-09-28' } } },
  }
  const wired = wireQueryLinks([detail, table, disabled, explicit, custom, range], env.dataset)
  expect(wired[0].rows).toMatchObject({
    args: { params: { symbol: { '@path': '/symbol' }, date: { '@path': '/tradeDate' } } },
  })
  expect(wired.slice(1)).toEqual([table, disabled, explicit, custom, range])
  expect(detail.rows.args).toEqual({ dataset: 'cn.intraday' })
  const fields = env.dataset('cn.intraday')!.spec.fields
  expect(insightAxes(fields)).toMatchObject({ xField: 'time', valueField: 'price' })
  expect(insightAxes(fields, { valueField: 'changePercent' })).toMatchObject({ format: 'percent' })
})

it('多品种的分时只比较同一品种的相邻读数，绝不跨缺口或品种', () => {
  const rows = [
    { symbol: 'A', time: 1, price: 7 },
    { symbol: 'B', time: 1, price: 950 },
    { symbol: 'A', time: 2, price: 9 },
  ]
  const data = tableData(rows)
  const action = rowLink(rows)
  expect(seriesScope(data, action, 'A', 'time').rows).toEqual([rows[0], rows[2]])
  expect(seriesScope(data, action, null, 'time').rows).toEqual([])
  expect(seriesScope(data, action, 'unlisted', 'time').rows).toEqual([])
  expect(seriesScope(data, { field: 'time', channel: 'tradeDate' }, 'A', 'time')).toBe(data)
  expect(insightChanges([10, 12, null, 80, 74, 80, 80, 81])).toEqual([
    { point: 4, amount: -6 },
    { point: 5, amount: 6 },
    { point: 1, amount: 2 },
  ])
})
