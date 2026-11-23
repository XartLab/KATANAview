// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { emptyFilter, formatSymbolRef } from '@katanaview/market/catalog'
import { parseSymbolQuery } from '@katanaview/market/query'
import { searchInstruments, type Instrument } from '@katanaview/market/instruments'
import { pinyinOf, withPinyin } from './pinyin.ts'

// 拼音的生成（#2235）：默认读音、多音字的首字母候选、ST 等前缀、字母数字原样；再用生成出来的目录走一遍真实的搜索排序。

const stock = (code: string, name: string, venue = 'XSHG', extra: Partial<Instrument> = {}): Instrument =>
  withPinyin({
    ref: formatSymbolRef(code, venue),
    code,
    symbol: code,
    venue,
    category: 'stocks',
    product: 'spot',
    base: code,
    quote: 'CNY',
    precision: 2,
    tickSize: 0.01,
    name,
    ...extra,
  })

describe('pinyinOf', () => {
  it('全拼取默认读音，首字母逐字取首', () => {
    expect(pinyinOf('贵州茅台')).toEqual({ full: ['guizhoumaotai'], initials: ['gzmt'] })
    expect(pinyinOf('中国平安')).toEqual({ full: ['zhongguopingan'], initials: ['zgpa'] })
  })

  it('默认读音按词语上下文选（重庆的重读 chong），多音字别的读音只加首字母候选', () => {
    const chongqing = pinyinOf('重庆啤酒')!
    expect(chongqing.full).toEqual(['chongqingpijiu'])
    expect(chongqing.initials[0]).toBe('cqpj')
    expect(chongqing.initials).toContain('zqpj')
    const yangtze = pinyinOf('长江电力')!
    expect(yangtze.initials).toEqual(expect.arrayContaining(['cjdl', 'zjdl']))
    expect(yangtze.initials[0]).toBe('cjdl')
  })

  it('ü 写作 v（输入法里就是敲 v），不能被吞掉：中国铝业、绿地控股、吕梁', () => {
    expect(pinyinOf('中国铝业')!.full).toEqual(['zhongguolvye'])
    expect(pinyinOf('绿地控股')!.full).toEqual(['lvdikonggu'])
    expect(pinyinOf('吕梁')!.full).toEqual(['lvliang'])
    expect(pinyinOf('绿地控股')!.initials[0]).toBe('ldkg')
  })

  it('ST、*ST、N 这类标记：带标记与不带标记的写法都收', () => {
    const st = pinyinOf('*ST国华')!
    expect(st.full).toEqual(['stguohua', 'guohua'])
    expect(st.initials).toEqual(['stgh', 'gh'])
    expect(pinyinOf('N新股')!.initials).toEqual(['nxg', 'xg'])
  })

  it('字母与数字原样（转小写），全角换半角，空格与标点丢掉', () => {
    expect(pinyinOf('沪深300ETF')).toEqual({ full: ['hushen300etf'], initials: ['hs300etf'] })
    expect(pinyinOf('TCL科技')).toEqual({ full: ['tclkeji'], initials: ['tclkj'] })
    expect(pinyinOf('万科Ａ')).toMatchObject({ full: ['wankea'], initials: ['wka', 'mka'] })
    expect(pinyinOf('中国 平安')).toEqual({ full: ['zhongguopingan'], initials: ['zgpa'] })
  })

  it('没有汉字的简称没有拼音', () => {
    expect(pinyinOf('SPY')).toBeUndefined()
    expect(pinyinOf('')).toBeUndefined()
    expect(withPinyin({ ...stock('000001', ''), name: undefined })).not.toHaveProperty('pinyin')
  })

  it('多音字组合有上限，长简称不会把目录撑大', () => {
    expect(pinyinOf('长长长长长长长长长长长长')!.initials.length).toBeLessThanOrEqual(16)
  })
})

describe('用生成出来的拼音搜（A 股夹具目录，不联网）', () => {
  const CATALOG: Instrument[] = [
    stock('600519', '贵州茅台'),
    stock('600903', '贵州燃气'),
    stock('000858', '五粮液', 'XSHE'),
    stock('600036', '招商银行'),
    stock('000001', '平安银行', 'XSHE'),
    stock('000001', '上证指数', 'XSHG', { category: 'indices' }),
    stock('510300', '沪深300ETF', 'XSHG', { kind: 'fund' }),
    stock('603288', '海天味业'),
  ]
  const find = (text: string) =>
    searchInstruments(CATALOG, new Map(), parseSymbolQuery(text), emptyFilter()).map((row) => row.base)

  it('gzmt、GZMT、贵州、600519 都把 600519 排第一', () => {
    for (const text of ['gzmt', 'GZMT', '贵州茅台', '600519', 'guizhoumaotai']) expect(find(text)[0]).toBe('600519')
    expect(find('贵州')).toEqual(['600519', '600903'])
  })

  it('首字母只敲前几个：gz 两只贵州都在，gzm 只有茅台；拼音排在代码前缀后面', () => {
    expect(find('gz')).toEqual(['600519', '600903'])
    expect(find('gzm')).toEqual(['600519'])
    // 代码前缀在后面的含有之前
    expect(find('000').slice(0, 2)).toEqual(['000858', '000001'])
  })

  it('完全相同的首字母排在只是开头相同的前面', () => {
    const more = [...CATALOG, stock('600000', '贵州茅台酒业')]
    const rows = searchInstruments(more, new Map(), parseSymbolQuery('gzmt'), emptyFilter()).map((row) => row.base)
    expect(rows).toEqual(['600519', '600000'])
  })

  it('全拼的中间也找得到（至少三个字母），两个字母的首字母不在中间乱配', () => {
    expect(find('maotai')).toEqual(['600519'])
    expect(find('mt')).toEqual([])
  })

  it('搜索词里的空格不算：gui zhou', () => {
    expect(find('gui zhou')).toEqual(['600519', '600903'])
  })

  it('ETF 与带标记的简称', () => {
    expect(find('hs300')[0]).toBe('510300')
    expect(
      searchInstruments([stock('000004', '*ST国华', 'XSHE')], new Map(), parseSymbolQuery('gh'), emptyFilter()).length,
    ).toBe(1)
  })
})
