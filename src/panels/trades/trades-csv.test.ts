// SPDX-License-Identifier: AGPL-3.0-only
import type { Trade } from '@katanaview/ledger'
import { describe, expect, it } from 'vite-plus/test'
import { csvCell, csvFileName, csvText, safeFileName, shownRange, tradesCsv, tradesInRange } from './trades-csv'

const at = (iso: string) => Date.parse(`${iso}+08:00`)
const trade = (patch: Partial<Trade>): Trade =>
  ({
    id: 't',
    accountId: 'a',
    instrument: '600519.XSHG',
    kind: 'fill',
    side: 'buy',
    qty: '1000',
    price: '1688.5',
    time: at('2026-10-21T09:45:03'),
    fees: [],
    note: '',
    ...patch,
  }) as Trade

const labels = {
  headers: {
    account: '账户',
    instrument: '品种',
    side: '方向',
    qty: '数量',
    price: '价格',
    time: '时间（北京时间）',
    fees: '手续费',
    note: '备注',
  },
  feeCurrency: '手续费币种',
  side: (side: Trade['side']) => (side === 'buy' ? '买入' : '卖出'),
  instrument: (ref: string) => ref.split('.')[0],
}

describe('CSV 格子与行', () => {
  it('逗号、引号、换行整格加引号，引号写两遍；普通格原样', () => {
    expect(csvCell('a,b')).toBe('"a,b"')
    expect(csvCell('说 "好"')).toBe('"说 ""好"""')
    expect(csvCell('第一行\n第二行')).toBe('"第一行\n第二行"')
    expect(csvCell('回车\r')).toBe('"回车\r"')
    expect(csvCell('1688.5')).toBe('1688.5')
    expect(
      csvText([
        ['a', 'b,c'],
        ['1', ''],
      ]),
    ).toBe('a,"b,c"\r\n1,\r\n')
  })
})

describe('成交台账 CSV（#2788）', () => {
  it('列与交易表一致；时间写北京时间；数值不带千分位；手续费只写数、币种单列', () => {
    const csv = tradesCsv(
      [
        trade({ fees: [{ kind: 'commission', amount: '5', currency: 'CNY' } as Trade['fees'][number]] }),
        trade({
          side: 'sell',
          qty: '12345678',
          time: Date.parse('2026-10-21T17:00:00Z'),
          fees: [
            { kind: 'commission', amount: '0.1', currency: 'CNY' },
            { kind: 'tax', amount: '0.25', currency: 'CNY' },
          ] as Trade['fees'],
        }),
      ],
      '主账户',
      labels,
    )
    expect(csv.split('\r\n')).toEqual([
      '账户,品种,方向,数量,价格,时间（北京时间）,手续费,手续费币种,备注',
      '主账户,600519,买入,1000,1688.5,2026-10-21 09:45:03,5,CNY,',
      '主账户,600519,卖出,12345678,1688.5,2026-10-22 01:00:00,0.35,CNY,',
      '',
    ])
  })

  it('备注里的逗号、引号、换行转义；以 = 开头的文字补单引号，不被表格软件当公式', () => {
    const csv = tradesCsv([trade({ note: '=1+1,"追高"\n下次别' })], '=HYPERLINK', labels)
    expect(csv.split('\r\n')[1]).toBe(
      `'=HYPERLINK,600519,买入,1000,1688.5,2026-10-21 09:45:03,,,"'=1+1,""追高""\n下次别"`,
    )
  })

  it('几种币种的手续费按币种分开写', () => {
    const csv = tradesCsv(
      [
        trade({
          fees: [
            { kind: 'commission', amount: '0.1', currency: 'BNB' },
            { kind: 'commission', amount: '2', currency: 'USDT' },
          ] as Trade['fees'],
        }),
      ],
      'a',
      labels,
    )
    expect(csv.split('\r\n')[1].endsWith(',0.1;2,BNB;USDT,')).toBe(true)
  })

  it('手续费币种是导入来的自由文本，以 = 开头的也补单引号', () => {
    const csv = tradesCsv(
      [trade({ fees: [{ kind: 'commission', amount: '1', currency: '=1+1' }] as Trade['fees'] })],
      'a',
      labels,
    )
    expect(csv.split('\r\n')[1].endsWith(",1,'=1+1,")).toBe(true)
  })

  it('区间按北京时间的日期筛、含两头；不限的那头写成交里最早 / 最晚那天', () => {
    const list = [
      trade({ id: '1', time: at('2026-10-20T14:59:00') }),
      trade({ id: '2', time: Date.parse('2026-10-20T16:30:00Z') }), // 北京时间 10-21 00:30
      trade({ id: '3', time: at('2026-10-23T10:00:00') }),
    ]
    expect(tradesInRange(list, { from: '', to: '' }).map((t) => t.id)).toEqual(['1', '2', '3'])
    expect(tradesInRange(list, { from: '2026-10-21', to: '' }).map((t) => t.id)).toEqual(['2', '3'])
    expect(tradesInRange(list, { from: '', to: '2026-10-21' }).map((t) => t.id)).toEqual(['1', '2'])
    expect(shownRange(list, { from: '', to: '' })).toEqual({ from: '2026-10-20', to: '2026-10-23' })
    expect(shownRange(list, { from: '2026-10-01', to: '' })).toEqual({ from: '2026-10-01', to: '2026-10-23' })
    expect(shownRange([], { from: '', to: '' })).toBeNull()
  })
})

describe('文件名', () => {
  it('带账户名与区间；只留字母数字（含中文）、空格与 . _ -', () => {
    expect(csvFileName('*ST 模拟/主账户: A股', '成交台账', { from: '2026-10-01', to: '2026-12-08' })).toBe(
      'ST 模拟_主账户 A股 成交台账 2026-10-01_2026-12-08.csv',
    )
    expect(safeFileName('a<b>c|d?e"f\\g\u0007')).toBe('a_b_c_d_e_f_g')
    expect(safeFileName('*ST·账户（全年）')).toBe('ST_账户_全年')
    expect(safeFileName('账户（全年） 成交台账')).toBe('账户_全年 成交台账')
  })
})
