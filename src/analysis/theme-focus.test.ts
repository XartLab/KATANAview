// SPDX-License-Identifier: AGPL-3.0-only
import type { DatasetRow } from '@katanaview/market/wire/dataset'
import { describe, expect, it } from 'vite-plus/test'
import { sameTheme } from '@katanaview/market/cn-themes'
import { needsBoard, relatedRow, resolveTheme, themeChips, type Source, type ThemeDay } from './theme-focus'

// 规则见 docs/architecture/ashare-board/rules.md。

const ready = (rows: readonly DatasetRow[]): Source => ({ status: 'ready', rows })
const loading: Source = { status: 'loading' }
const failed: Source = { status: 'failed', reason: '上游 502' }
const day = (patch: Partial<ThemeDay> = {}): ThemeDay => ({
  today: ready([
    { symbol: 'A', reasons: '芯片+算力', changePercent: 10 },
    { symbol: 'B', reasons: '算力', changePercent: 20 },
  ]),
  previous: ready([
    // B 昨天是芯片，今天按算力涨停：只认今天的。
    { symbol: 'B', reasons: '芯片' },
    { symbol: 'C', reasons: '芯片+摘帽' },
  ]),
  pools: [
    ready([
      { symbol: 'A', industry: '计算机设', changePercent: 10 },
      { symbol: 'B', industry: '计算机设', changePercent: 20 },
    ]),
    ready([{ symbol: 'D', industry: '贸易Ⅱ', changePercent: 3 }]),
    ready([]),
    ready([{ symbol: 'C', industry: '半导体', changePercent: -4 }]),
  ],
  ...patch,
})
/** 腾讯板块里没有同名的。 */
const absent: Source = { ...failed, absent: true }
const members = (name: string, on = day(), board: Source = failed, tencent: Source = absent) => {
  const focus = resolveTheme(name, on, tencent, board)
  return focus.status === 'ready' ? [focus.basis, ...[...focus.members].sort()] : focus.status
}

describe('规则一：一只股票算不算这个题材', () => {
  it('腾讯有同名的板块：成分加上涨停原因写了它的，两边各几只都记着', () => {
    const listed = ready([{ symbol: 'A' }, { symbol: 'X' }])
    expect(resolveTheme('芯片', day(), listed, failed)).toEqual({
      status: 'ready',
      name: '芯片',
      basis: 'tencent',
      members: new Set(['A', 'X', 'C']),
      named: new Set(['A', 'C']),
      listed: 2,
    })
    // 涨停原因里没有这个名字也照成分认，不去问新浪。
    expect(members('半导体', day(), failed, listed)).toEqual(['tencent', 'A', 'X'])
    expect(needsBoard('电子器件', day(), listed)).toBe(false)
  })

  it('成分还在取就等，不先按涨停原因亮几只再换；没取到只按涨停原因认，写明缺什么', () => {
    expect(members('芯片', day(), failed, loading)).toBe('loading')
    expect(resolveTheme('芯片', day(), failed, failed)).toMatchObject({ basis: 'today', lost: '上游 502' })
    expect(resolveTheme('芯片', day(), absent, failed)).not.toHaveProperty('lost')
    expect(resolveTheme('没有的题材', day(), failed, absent)).toMatchObject({ status: 'unknown', reason: '上游 502' })
  })

  it('有成分、涨停原因没取到：照成分认，写明可能漏', () => {
    expect(resolveTheme('芯片', day({ today: failed }), ready([{ symbol: 'X' }]), failed)).toMatchObject({
      members: new Set(['X', 'B', 'C']),
      partial: '上游 502',
    })
  })

  it('没有同名的，先认涨停原因：那天涨停的只看那天，没涨停的看前一个交易日', () => {
    expect(members('芯片')).toEqual(['today', 'A', 'C'])
    expect(members('算力')).toEqual(['today', 'A', 'B'])
    expect(members('摘帽')).toEqual(['previous', 'C'])
  })

  it('原因里没有才认股票池的行业：去掉级别记号，只比前四个字', () => {
    expect(members('计算机设备')).toEqual(['industry', 'A', 'B'])
    expect(members('贸易')).toEqual(['industry', 'D'])
    expect(members('半导')).toBe('unknown')
  })

  it('没有同名的腾讯板块时，第一个认得出的来源说了算，后面的来源有同名的也不看', () => {
    const board = ready([{ symbol: 'Z' }])
    expect(members('芯片', day(), board)).toEqual(['today', 'A', 'C'])
    expect(members('半导体', day(), board)).toEqual(['industry', 'C'])
    expect(needsBoard('芯片', day(), absent)).toBe(false)
    expect(needsBoard('电子器件', day(), absent)).toBe(true)
    expect(members('电子器件', day(), board)).toEqual(['board', 'Z'])
  })

  it('都没有这个名字是认不出，不是空名单', () => {
    expect(members('没有的题材')).toBe('unknown')
    expect(members('没有的题材', day(), ready([]))).toBe('unknown')
  })

  it('前一步没取到就停住，不拿后一步的名单顶', () => {
    const board = ready([{ symbol: 'Z' }])
    expect(resolveTheme('芯片', day({ today: failed }), absent, board)).toEqual({
      status: 'unknown',
      name: '芯片',
      reason: '上游 502',
    })
    expect(members('半导体', day({ previous: failed }), board)).toBe('unknown')
    expect(members('电子器件', day({ pools: [failed] }), board)).toBe('unknown')
    expect(needsBoard('电子器件', day({ pools: [failed] }), absent)).toBe(false)
  })

  it('新浪说没有这个板块，跟成分表没取到，是两种认不出：没取到的写原因', () => {
    expect(resolveTheme('电子器件', day(), absent, { ...failed, absent: true })).toEqual({
      status: 'unknown',
      name: '电子器件',
    })
    expect(resolveTheme('电子器件', day(), absent, failed)).toMatchObject({ status: 'unknown', reason: '上游 502' })
  })

  it('只差前一个交易日的：照那天的筛，并写明', () => {
    expect(resolveTheme('芯片', day({ previous: failed }), absent, failed)).toEqual({
      status: 'ready',
      name: '芯片',
      basis: 'today',
      members: new Set(['A']),
      partial: '上游 502',
    })
  })
})

describe('规则二：选中的题材什么时候还算数', () => {
  it('没选是没选；数没到齐不筛', () => {
    expect(members('')).toBe('none')
    expect(members('芯片', day({ today: loading }))).toBe('loading')
    expect(members('芯片', day({ previous: loading }))).toBe('loading')
    expect(members('半导体', day({ pools: [loading] }))).toBe('loading')
    expect(members('电子器件', day(), loading)).toBe('loading')
  })

  it('换到没有这个题材的一天：认不出，不带着旧名单', () => {
    const other = day({ today: ready([{ symbol: 'E', reasons: '白酒' }]), previous: ready([]), pools: [ready([])] })
    expect(members('芯片', other)).toBe('unknown')
    expect(members('芯片', day())).toEqual(['today', 'A', 'C'])
  })

  it('盘前还没有涨停：题材条列昨天的，名单按昨天的原因认', () => {
    const early = day({ today: ready([]), pools: [] })
    expect(themeChips(early)).toMatchObject({ previous: true, chips: [{ name: '芯片', count: 2, change: null }, {}] })
    expect(members('芯片', early)).toEqual(['previous', 'B', 'C'])
  })
})

describe('一行跟选中的题材有没有关系', () => {
  const picked = new Set(['A'])
  const news = (patch: object) => ({ title: '收评', summary: '', subjects: null, symbols: null, ...patch })
  it('有代码的看名单；没代码、也不是快讯的说不上', () => {
    expect(relatedRow({ symbol: 'A' }, '芯片', picked)).toBe(true)
    expect(relatedRow({ symbol: 'B', name: '芯片一号' }, '芯片', picked)).toBe(false)
    expect(relatedRow({ up: 3 }, '芯片', picked)).toBeNull()
  })
  it('快讯看题材、关联股票、标题与正文', () => {
    expect(relatedRow(news({}), '芯片', picked)).toBe(false)
    expect(relatedRow(news({ subjects: '券商动态,芯片' }), '芯片', picked)).toBe(true)
    expect(relatedRow(news({ symbols: 'Z,A' }), '芯片', picked)).toBe(true)
    expect(relatedRow(news({ title: '国产芯片出货创新高' }), '芯片', picked)).toBe(true)
    expect(relatedRow(news({ summary: '芯片龙头' }), '芯片', picked)).toBe(true)
  })
})

describe('题材条', () => {
  it('按涨停只数、再按涨幅排；涨幅是这几只涨停票的平均，昨天涨停今天没封住的不混进来', () => {
    expect(themeChips(day())).toEqual({
      previous: false,
      chips: [
        { name: '算力', count: 2, change: 15, priced: 2 },
        { name: '芯片', count: 1, change: 10, priced: 1 },
      ],
    })
  })
})

it('一行一个题材的表：同名才算，级别记号不算', () => {
  expect(sameTheme('贸易Ⅱ', '贸易')).toBe(true)
  expect(sameTheme('计算机设备', '计算机设')).toBe(false)
  expect(sameTheme('', '')).toBe(false)
})
