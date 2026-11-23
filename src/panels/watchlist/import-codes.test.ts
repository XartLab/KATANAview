// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { parseImport, venueOfCode } from './import-codes'

const refs = (text: string) => parseImport(text).map((row) => row.ref)

describe('自选导入的解析', () => {
  it('纯 6 位代码按代码段认交易所', () => {
    expect(venueOfCode('600519')).toBe('XSHG')
    expect(venueOfCode('688981')).toBe('XSHG')
    expect(venueOfCode('000001')).toBe('XSHE')
    expect(venueOfCode('300750')).toBe('XSHE')
    expect(venueOfCode('920001')).toBe('BJSE')
    expect(venueOfCode('510300')).toBe('XSHG')
    expect(venueOfCode('159915')).toBe('XSHE')
    expect(venueOfCode('123456')).toBeNull()
  })
  it('粘贴：空白、逗号、分号、换行都是分隔，去重，顺序照原文', () => {
    expect(refs('600519 000001,300750;600519\n920001')).toEqual([
      '600519.XSHG',
      '000001.XSHE',
      '300750.XSHE',
      '920001.BJSE',
    ])
  })
  it('带交易所的写法：SH600519、600519.SH、600519.XSHG', () => {
    expect(refs('SH600519 sz000001 600036.SH 300750.XSHE bj920001')).toEqual([
      '600519.XSHG',
      '000001.XSHE',
      '600036.XSHG',
      '300750.XSHE',
      '920001.BJSE',
    ])
  })
  it('通达信 .blk：7 位，第 1 位是市场', () => {
    expect(refs('1600519\r\n0000001\r\n0300750\r\n')).toEqual(['600519.XSHG', '000001.XSHE', '300750.XSHE'])
  })
  it('带表头的表只读「代码」列，名称列带给预览；东方财富的 ="000001" 去掉等号与引号', () => {
    const rows = parseImport('代码,名称,现价,涨幅\n="600519",贵州茅台,1500.50,1.2\n="000001",平安银行,10.2,-0.5\n')
    expect(rows).toEqual([
      { raw: '600519', ref: '600519.XSHG', name: '贵州茅台' },
      { raw: '000001', ref: '000001.XSHE', name: '平安银行' },
    ])
    expect(refs('代码\t名称\n600519\t贵州茅台')).toEqual(['600519.XSHG'])
  })
  it('认不出的列出来，不静默丢：段外的 6 位、长度不对的数字串；价格这类带小数的不当代码', () => {
    const rows = parseImport('600519 123456 12345 10.52 abc')
    expect(rows.map((row) => [row.raw, row.ref, row.why ?? null])).toEqual([
      ['600519', '600519.XSHG', null],
      ['123456', null, 'unknown-range'],
      ['12345', null, 'bad-length'],
    ])
  })
  it('同一个认不出的项只列一次（预览按原文当 key，#2168 审查）', () => {
    const rows = parseImport('12345 600519 12345\n123456 123456')
    expect(rows.map((row) => row.raw)).toEqual(['12345', '600519', '123456'])
  })
  it('7 位数只在整段都是一行一个 7 位码（通达信 .blk）时才当代码；夹在别的内容里的是成交量之类的数（#2168 审查）', () => {
    const rows = parseImport('600519 贵州茅台 1234567\n000001 平安银行 2345678')
    expect(rows.map((row) => [row.raw, row.ref, row.why ?? null])).toEqual([
      ['600519', '600519.XSHG', null],
      ['1234567', null, 'bad-length'],
      ['000001', '000001.XSHE', null],
      ['2345678', null, 'bad-length'],
    ])
    expect(refs('600519\n1600519')).toEqual(['600519.XSHG', null])
  })
  it('空文本没有项', () => {
    expect(parseImport('')).toEqual([])
    expect(parseImport('\n  \n')).toEqual([])
  })
})
