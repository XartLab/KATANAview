// SPDX-License-Identifier: AGPL-3.0-only
import type { Bar } from '@katanaview/chart'
import { describe, expect, it } from 'vite-plus/test'
import { chartCsv, isoTime, type CsvStudy } from './chart-data-csv'

const T0 = Date.UTC(2026, 9, 8, 3, 0, 0)
const bar = (index: number, patch: Partial<Bar> = {}): Bar => ({
  time: T0 + index * 60_000,
  open: 100 + index,
  high: 101 + index,
  low: 99 + index,
  close: 100.5 + index,
  volume: 10 + index,
  ...patch,
})
const base = { precision: 2, timeZone: 'utc', studies: [] } as const
const rows = (csv: string) => csv.split('\r\n')

describe('chartCsv', () => {
  it('表头是 time、open、high、low、close、volume；一根 K 线一行，早的在前，CRLF 换行', () => {
    const csv = chartCsv({ ...base, bars: [bar(0), bar(1)] })
    expect(csv).toBe(
      [
        'time,open,high,low,close,volume',
        '2026-10-08T03:00:00Z,100.00,101.00,99.00,100.50,10',
        '2026-10-08T03:01:00Z,101.00,102.00,100.00,101.50,11',
        '',
      ].join('\r\n'),
    )
  })

  it('价格按图的精度写（舍入而不是截断），成交量按原样、去掉浮点尾巴', () => {
    const csv = chartCsv({
      ...base,
      precision: 3,
      bars: [bar(0, { open: 1.00049, high: 1.0006, low: 0.9994, close: 1, volume: 0.1 + 0.2 })],
    })
    expect(rows(csv)[1]).toBe('2026-10-08T03:00:00Z,1.000,1.001,0.999,1.000,0.3')
    expect(rows(chartCsv({ ...base, precision: 0, bars: [bar(0, { close: 100.5 })] }))[1]).toContain(',101,')
  })

  it('指标：只有一条线的列名是图例上的名字，多条线的后面加线的名字；小数位用指标自己的，没有值留空', () => {
    const studies: CsvStudy[] = [
      { label: 'SMA 2 收盘', precision: 2, plots: [{ title: 'SMA', values: [null, 100.25, 101.255] }] },
      {
        label: 'MACD 12 26 9 收盘',
        precision: 4,
        plots: [
          { title: '柱', values: [0.1, null, null] },
          { title: '信号', values: [null, null, -0.00005] },
        ],
      },
      { label: 'OBV', precision: 0, plots: [{ title: 'OBV', values: [12_345.4, 12_000_000, null] }] },
    ]
    const csv = chartCsv({ ...base, bars: [bar(0), bar(1), bar(2)], studies })
    const lines = rows(csv)
    expect(lines[0]).toBe('time,open,high,low,close,volume,SMA 2 收盘,MACD 12 26 9 收盘 柱,MACD 12 26 9 收盘 信号,OBV')
    expect(lines[1].split(',').slice(6)).toEqual(['', '0.1000', '', '12345'])
    expect(lines[2].split(',').slice(6)).toEqual(['100.25', '', '', '12000000'])
    // toFixed 的舍入跟图例一致（101.255 在浮点里是 101.25499…）；负的很小的数留负号，跟图例一样。
    expect(lines[3].split(',').slice(6)).toEqual(['101.25', '', '-0.0001', ''])
    expect(lines).toHaveLength(5)
  })

  it('没有线的指标（只画标注、表格）不出列', () => {
    const csv = chartCsv({ ...base, bars: [bar(0)], studies: [{ label: '失衡比率', precision: 2, plots: [] }] })
    expect(rows(csv)[0]).toBe('time,open,high,low,close,volume')
  })

  it('不是有限数的值留空，不写 NaN / Infinity', () => {
    const csv = chartCsv({
      ...base,
      bars: [bar(0, { open: Number.NaN, volume: Number.POSITIVE_INFINITY })],
      studies: [{ label: 'X', precision: 2, plots: [{ title: 'X', values: [Number.NaN] }] }],
    })
    expect(rows(csv)[1]).toBe('2026-10-08T03:00:00Z,,101.00,99.00,100.50,,')
  })

  it('列名里有逗号、引号、换行时加引号，引号写两个', () => {
    const csv = chartCsv({
      ...base,
      bars: [bar(0)],
      studies: [
        { label: 'A,B', precision: 0, plots: [{ title: 'x', values: [1] }] },
        { label: 'say "hi"\nnow', precision: 0, plots: [{ title: 'x', values: [2] }] },
      ],
    })
    expect(csv.startsWith('time,open,high,low,close,volume,"A,B","say ""hi""\nnow"\r\n')).toBe(true)
    expect(csv.endsWith(',1,2\r\n')).toBe(true)
  })

  it('没有 K 线时只有表头', () => {
    expect(chartCsv({ ...base, bars: [] })).toBe('time,open,high,low,close,volume\r\n')
  })

  it('有一根不是整秒开的（非时间柱）就整份文件都带毫秒，行数仍等于 K 线数', () => {
    const csv = chartCsv({ ...base, bars: [bar(0), bar(1, { time: T0 + 1500 }), bar(2, { time: T0 + 1500 })] })
    expect(
      rows(csv)
        .slice(1, 4)
        .map((line) => line.split(',')[0]),
    ).toEqual(['2026-10-08T03:00:00.000Z', '2026-10-08T03:00:01.500Z', '2026-10-08T03:00:01.500Z'])
    expect(rows(csv)).toHaveLength(5)
  })

  it('时间按图表的时区设置：UTC 写 Z，本地写偏移，两者是同一个时刻', () => {
    const utc = chartCsv({ ...base, bars: [bar(0)] })
    const local = chartCsv({ ...base, timeZone: 'local', bars: [bar(0)] })
    expect(rows(utc)[1].split(',')[0]).toBe('2026-10-08T03:00:00Z')
    expect(rows(local)[1].split(',')[0]).toMatch(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d[+-]\d\d:\d\d$/)
  })
})

describe('isoTime', () => {
  it('UTC：Z 结尾，可带毫秒', () => {
    expect(isoTime(Date.UTC(2026, 0, 2, 3, 4, 5), 'utc')).toBe('2026-01-02T03:04:05Z')
    expect(isoTime(Date.UTC(2026, 0, 2, 3, 4, 5, 6), 'utc', true)).toBe('2026-01-02T03:04:05.006Z')
  })

  it('本地：解析回来是同一个时刻，墙上时间跟本地时间一致，冬夏令各按那一刻的偏移', () => {
    for (const time of [Date.UTC(2026, 0, 15, 12, 30, 45), Date.UTC(2026, 6, 15, 12, 30, 45), 0, -86_400_000]) {
      const text = isoTime(time, 'local')
      const date = new Date(time)
      const wall = [date.getFullYear(), date.getMonth() + 1, date.getDate(), date.getHours(), date.getMinutes()]
        .map((value, index) => String(value).padStart(index === 0 ? 4 : 2, '0'))
        .join('')
      expect(Date.parse(text)).toBe(time)
      expect(text.slice(0, 16).replace(/[-T:]/g, '')).toBe(wall)
      const offset = -date.getTimezoneOffset()
      const sign = offset < 0 ? '-' : '+'
      const minutes = Math.abs(offset)
      expect(text.slice(19)).toBe(
        `${sign}${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`,
      )
    }
  })
})
