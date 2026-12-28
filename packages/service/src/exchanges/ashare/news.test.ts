// SPDX-License-Identifier: AGPL-3.0-only
// 三家快讯的解析与归并：样例是 2026-12-26 的真实响应（news.fixture.json），不连网。
import { readFileSync } from 'node:fs'
import { hasNativeEngine } from '@katanaview/data-engine'
import type { DatasetRow, DatasetTable } from '@katanaview/market/wire/dataset'
import { describe, expect, it } from 'vite-plus/test'
import { clsQuery, parseCls } from './cls.ts'
import { parseEastmoneyNews } from './eastmoney-news.ts'
import { parseJin10 } from './jin10.ts'
import { splitNews } from './news-text.ts'
import { newsTable, type NewsWay } from './news.ts'

type Jin10Item = { id: string; time: string; data: { content: string } & Record<string, unknown> } & Record<
  string,
  unknown
>
type ClsItem = { id: number; ctime: number; content: string } & Record<string, unknown>
const fixture = JSON.parse(readFileSync(new URL('./news.fixture.json', import.meta.url), 'utf8')) as {
  jin10: Jin10Item[]
  cls: { errno: number; data: { roll_data: ClsItem[] } }
  eastmoney: unknown
}
const script = (items: unknown) => `var newest = ${JSON.stringify(items)};`
const roll = (items: unknown[]) => ({ errno: 0, data: { roll_data: items } })
const beijing = (text: string) => Date.parse(`${text}+08:00`)

const got = (provider: string, rows: DatasetRow[]): NewsWay => ({
  provider,
  result: {
    status: 'fulfilled',
    value: {
      dataset: 'cn.news',
      asOf: rows[0].time as number,
      availableAt: rows[0].time as number,
      source: { provider, fallback: false },
      rows,
    } satisfies DatasetTable,
  },
})
const down = (provider: string): NewsWay => ({
  provider,
  result: { status: 'rejected', reason: new Error(`${provider} timeout`) },
})

describe('金十快讯', () => {
  it('会员内容与英文版不收；【标题】拆出来，报头日期去掉；重点用来源自己标的', () => {
    const rows = parseJin10(script(fixture.jin10))
    expect(rows.map((row) => row.title)).toEqual([
      '俄罗斯外贸银行：增发股票总额达3749亿卢布',
      '沪铜主力合约日内涨超2.00%，现报93890.00元/吨',
      '英国国王圣诞致辞：科技再耀眼，也不能遮蔽人性光辉',
      '金价将创13年来最大年度跌幅，华尔街预计明年底将回升至4500美元',
      '成都：深入实施“人工智能+”行动、激发产业创新活力专项行动',
    ])
    expect(rows[1]).toMatchObject({ id: 'jin10:20261225232843601800', important: true, summary: '' })
    expect(rows[2].summary).toMatch(/^英国国王查尔斯三世/)
    expect(rows[0].time).toBe(beijing('2026-12-26T00:02:37'))
  })

  it('锁住的条目就算带着字也不收', () => {
    const [first] = fixture.jin10.filter((item) => item.data.content.includes('沪铜'))
    const locked = { ...first, id: 'x', data: { ...first.data, lock: true, vip_title: '会员标题' } }
    expect(parseJin10(script([locked, first])).map((row) => row.id)).toEqual([`jin10:${first.id}`])
  })

  it('不是那个形状的是格式变了，不当空表', () => {
    expect(() => parseJin10('<html></html>')).toThrow('格式不对')
    expect(() => parseJin10(script([{ id: 1, time: '刚刚', data: {} }]))).toThrow('格式不对')
    expect(() => parseJin10(script([]))).toThrow('一条能读的都没有')
  })
})

describe('财联社电报', () => {
  it('签名按参数算，跟网页发的一致；参数换个先后不变', () => {
    expect(clsQuery()).toMatch(/&sign=d41556984a26bb242d388ce81c66a176$/)
    expect(clsQuery({ b: '2', a: '1' })).toBe(clsQuery({ a: '1', b: '2' }))
  })

  it('关联股票、题材、B 级重点；没有标题的拿第一句', () => {
    const rows = parseCls(fixture.cls)
    expect(rows.at(-1)).toMatchObject({
      title: '*ST启环：收到深交所终止上市事先告知书',
      important: true,
      symbols: '000826.XSHE',
      subjects: 'A股公告速递',
    })
    expect(rows[0]).toMatchObject({
      title: '俄罗斯外贸银行宣布增发股票总额达3749亿卢布',
      summary: '',
      important: false,
      symbols: null,
      subjects: '期货市场情报,银行业动态',
      time: beijing('2026-12-26T00:05:14'),
    })
  })

  it('广告不收；签名错是失败', () => {
    const [first, second] = fixture.cls.data.roll_data
    expect(parseCls(roll([{ ...first, is_ad: 1 }, second])).map((row) => row.id)).toEqual([`cls:${second.id}`])
    expect(() => parseCls({ errno: '10012', msg: '签名错误' })).toThrow('10012')
  })
})

it('标题与正文：第一句太长时截 80 字、正文留全；东方财富正文里标题的标点不同也不重复', () => {
  const long = '长'.repeat(90)
  expect(splitNews('', `${long}。后一句。`)).toEqual({ title: `${'长'.repeat(80)}…`, summary: `${long}。后一句。` })
  expect(splitNews('甲，乙', '【甲 乙】丙')).toEqual({ title: '甲，乙', summary: '丙' })
  expect(splitNews('甲', '【乙】丙')).toEqual({ title: '甲', summary: '【乙】丙' })
})

describe.skipIf(!hasNativeEngine())('三家归并', () => {
  const ways = () => [
    got('jin10', parseJin10(script(fixture.jin10))),
    got('cls', parseCls(fixture.cls)),
    got('eastmoney', parseEastmoneyNews(fixture.eastmoney)),
  ]

  it('三家报同一件事合成一行：列出三家，标题正文与时刻用金十的，重点、股票、题材合起来', () => {
    const table = newsTable(ways())
    const find = (word: string) => table.rows.filter((row) => (row.title as string).includes(word))
    expect(find('沪铜')).toEqual([
      expect.objectContaining({
        id: 'jin10:20261225232843601800',
        title: '沪铜主力合约日内涨超2.00%，现报93890.00元/吨',
        time: beijing('2026-12-25T23:28:43'),
        important: true,
        sources: 'jin10,cls,eastmoney',
        subjects: '期货市场情报',
      }),
    ])
    // 财联社与东方财富写的是「宣布增发」，说法一样；金十换了说法，宁可留两行。
    expect(find('外贸银行').map((row) => [row.title, row.sources])).toEqual([
      ['俄罗斯外贸银行宣布增发股票总额达3749亿卢布', 'cls,eastmoney'],
      ['俄罗斯外贸银行：增发股票总额达3749亿卢布', 'jin10'],
    ])
    expect(find('成都')).toEqual([expect.objectContaining({ sources: 'jin10,cls,eastmoney', subjects: '人工智能' })])
    expect(table.source).toEqual({ provider: 'jin10+cls+eastmoney', fallback: false })
    expect(table.rows.map((row) => row.time)).toEqual(
      [...table.rows].map((row) => row.time as number).sort((a, b) => b - a),
    )
  })

  it('只差品种、涨跌的不合；隔开半小时以上的同一句话是又发生了一次', () => {
    const at = beijing('2026-12-25T21:00:00')
    const row = (id: string, title: string, minutes: number) => ({
      id,
      title,
      time: at - minutes * 60_000,
      summary: '',
    })
    const titles = [
      row('a', '碳酸锂主力合约日内跌幅扩大至5%', 0),
      row('b', '氢氧化锂主力合约日内跌幅达5%', 1),
      row('c', '碳酸锂主力合约日内跌幅达5%', 2),
      row('d', '碳酸锂主力合约日内跌幅扩大至5%', 31),
    ]
    const source = { provider: 'cls', fallback: false as const }
    const table = { dataset: 'cn.news', asOf: at, availableAt: at, source, rows: titles }
    const result = newsTable([{ provider: 'cls', result: { status: 'fulfilled', value: table } }])
    expect(result.rows.map((item) => item.id)).toEqual(['a', 'b', 'c', 'd'])
  })

  it('跨午夜：零点前后两家报的同一件事合得上，日期各是各的', () => {
    const telegraph = fixture.cls.data.roll_data.find((item) => item.content.includes('沪铜'))!
    const flash = fixture.jin10.find((item) => item.data.content.includes('沪铜'))!
    const table = newsTable([
      got('jin10', parseJin10(script([{ ...flash, time: '2026-12-25 23:59:58' }]))),
      got('cls', parseCls(roll([{ ...telegraph, ctime: beijing('2026-12-26T00:00:03') / 1000 }]))),
    ])
    expect(table.rows).toHaveLength(1)
    expect(table.rows[0]).toMatchObject({ time: beijing('2026-12-25T23:59:58'), sources: 'jin10,cls' })
  })

  it('一家失败照给别家并写明缺谁；全失败把每家的原因都写上', () => {
    const [jin10, , eastmoney] = ways()
    const table = newsTable([jin10, down('cls'), eastmoney])
    expect(table.rows.length).toBeGreaterThan(0)
    expect(table.source).toEqual({
      provider: 'jin10+eastmoney',
      fallback: false,
      incomplete: 'Market news unavailable (cls): cls timeout',
    })
    expect(() => newsTable([down('jin10'), down('cls'), down('eastmoney')])).toThrow(
      '几家快讯都没取到：jin10 timeout；cls timeout；eastmoney timeout',
    )
  })
})
