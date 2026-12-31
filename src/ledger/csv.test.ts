// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { activateLocale } from '../i18n/i18n'
import {
  decodeCsvBytes,
  describeMapping,
  detectProfile,
  exportTradesCsv,
  parseCsv,
  parseLocalTime,
  previewCsv,
} from './csv'
import { createLedger, createMemoryPort, type TradeInput } from '@katanaview/ledger'
import { BTC_PERP, T0, trade, usdt } from '@katanaview/ledger/testing'

// 币安导出的样子是按文档与记忆写的测试数据，待用真实导出文件核对（见 csv.ts 开头）
const BINANCE = `Date(UTC),Symbol,Side,Price,Quantity,Amount,Fee,Fee Coin,Realized Profit,Quote Asset
2026-10-01 00:05:00,BTCUSDT,SELL,101.5,2,203,0.0406,USDT,3,USDT
2026-10-01 00:01:00,BTCUSDT,BUY,100,2,200,0.04,USDT,0,USDT
`
const BINANCE_API = `id,orderId,symbol,side,price,qty,quoteQty,commission,commissionAsset,time,buyer,maker,positionSide,realizedPnl
9007199254740993,12345678901234567890,ETHUSDT,BUY,50,1,50,0.001,BNB,1790812800000,true,true,LONG,0
`

let counter = 0
const importAccount = async () => {
  const ledger = createLedger({
    open: () => Promise.resolve(createMemoryPort()),
    now: () => T0 + 86_400_000,
    newId: () => String(++counter),
  })
  await ledger.ready
  const id = (
    ledger.action({ type: 'account.create', name: '导入', currency: 'USDT', source: 'import' }, 'ui') as { id: string }
  ).id
  return { ledger, id }
}

describe('CSV：币安 U 本位永续', () => {
  it('认出格式，按 UTC 读时间，文件是新→旧排的就倒过来，品种带 -PERP.BINANCE', async () => {
    expect(detectProfile(['Date(UTC)', 'Symbol', 'Side', 'Price'])).toBe('binance-um')
    const parsed = await parseCsv(BINANCE, { fileName: 'b.csv' })
    expect(parsed.errors).toEqual([])
    expect(parsed.rows.map((r) => [r.instrument, r.side, r.qty, r.price, r.time])).toEqual([
      ['BTCUSDT-PERP.BINANCE', 'buy', '2', '100', Date.UTC(2026, 9, 1, 0, 1)],
      ['BTCUSDT-PERP.BINANCE', 'sell', '2', '101.5', Date.UTC(2026, 9, 1, 0, 5)],
    ])
    expect(parsed.rows[0].fees).toEqual([{ kind: 'commission', amount: '0.04', currency: 'USDT' }])
    expect(parsed.instruments).toEqual([{ ref: 'BTCUSDT-PERP.BINANCE', kind: 'linear', base: 'BTC', quote: 'USDT' }])
    expect(parsed.reportedPnl).toEqual([{ currency: 'USDT', amount: '3' }])
    expect(parsed.warnings.join()).toContain('没有成交号')
  })

  it('新→旧的文件里同一毫秒的几笔，按交易所实际的先后（文件里靠后的先发生）', async () => {
    const same = `Date(UTC),Symbol,Side,Price,Quantity,Fee,Fee Coin
2026-10-01 00:05:00,BTCUSDT,SELL,101,1,0,USDT
2026-10-01 00:01:00,BTCUSDT,BUY,100,3,0,USDT
2026-10-01 00:01:00,BTCUSDT,BUY,100,2,0,USDT
`
    const parsed = await parseCsv(same, { fileName: 'same.csv' })
    expect(parsed.rows.map((r) => r.qty)).toEqual(['2', '3', '1'])
  })

  it('导入进台账：配对盈亏跟交易所报的已实现盈亏对得上；同一份文件再导入全部跳过', async () => {
    const { ledger, id } = await importAccount()
    const parsed = await parseCsv(BINANCE, { fileName: 'b.csv' })
    const commit = () =>
      ledger.action(
        { type: 'import.commit', account: id, rows: parsed.rows, file: parsed.file, instruments: parsed.instruments },
        'import',
      )
    expect(commit()).toMatchObject({ ok: true, added: 2 })
    expect(ledger.query({ kind: 'matches', account: id })).toMatchObject([
      { pnl: '3', ticks: null, fees: [{ currency: 'USDT', amount: '0.0806' }] },
    ])
    expect(commit()).toMatchObject({ ok: true, added: 0, skipped: 2 })
  })

  it('REST 风格的列：成交号、订单号当字符串读（超过 2^53 不丢位），毫秒时间戳、BNB 手续费、做市、仓位方向', async () => {
    const parsed = await parseCsv(BINANCE_API, { fileName: 'api.csv', profile: 'binance-um' })
    expect(parsed.errors).toEqual([])
    expect(parsed.rows[0]).toMatchObject({
      execId: '9007199254740993',
      orderId: '12345678901234567890',
      time: 1790812800000,
      liquidity: 'maker',
      positionSide: 'long',
      fees: [{ kind: 'commission', amount: '0.001', currency: 'BNB' }],
    })
  })

  it('切到英文：错误、列映射的字段名和格式名都是英文', async () => {
    try {
      await activateLocale('en')
      const parsed = await parseCsv('a,b\n1,2\n', { fileName: 'x.csv', profile: 'binance-um' })
      expect(parsed.errors[0]).toMatch(/^Missing columns: time, symbol/)
      expect(describeMapping('katana', ['instrument']).map((entry) => entry.field)).toContain('Instrument')
      expect(parseLocalTime('2024-01-01', 'UTC')).toBe('Time "2024-01-01" is not year-month-day hour:minute:second')
    } finally {
      await activateLocale('zh-CN')
    }
  })

  it('错误：不是 U 本位永续的代码、缺列、数字不对，都带行号，整批不能提交', async () => {
    const bad = `Date(UTC),Symbol,Side,Price,Quantity,Fee,Fee Coin
2026-10-01 00:01:00,BTCUSD_PERP,BUY,100,2,0.1,BTC
2026-10-01 00:02:00,BTCUSDT,HOLD,100,2,0.1,USDT
2026-10-01 00:03:00,BTCUSDT,BUY,1e3,2,0.1,USDT
`
    const parsed = await parseCsv(bad, { fileName: 'bad.csv' })
    expect(parsed.errors).toHaveLength(3)
    expect(parsed.errors[0]).toContain('第 2 行')
    expect((await parseCsv('a,b\n1,2\n', { fileName: 'x.csv', profile: 'binance-um' })).errors[0]).toContain(
      '缺少这些列',
    )
    expect((await parseCsv('a,b\n1,2\n', { fileName: 'x.csv' })).errors[0]).toContain('认不出')
  })
})

describe('CSV：时区', () => {
  it('固定偏移与 IANA 名字', () => {
    expect(parseLocalTime('2026-10-01 08:00:00', 'UTC')).toBe(Date.UTC(2026, 9, 1, 8))
    expect(parseLocalTime('2026-10-01 08:00:00', '+08:00')).toBe(Date.UTC(2026, 9, 1, 0))
    expect(parseLocalTime('2026-10-01 08:00:00', 'Asia/Shanghai')).toBe(Date.UTC(2026, 9, 1, 0))
    expect(parseLocalTime('2026-10-01 08:00:00.5', '-05:00')).toBe(Date.UTC(2026, 9, 1, 13, 0, 0, 500))
  })

  it('夏令时切换那一小时：不存在 / 出现两次的时间报错，不猜', () => {
    expect(parseLocalTime('2026-03-08 02:30:00', 'America/New_York')).toEqual(expect.stringContaining('不存在'))
    expect(parseLocalTime('2026-11-01 01:30:00', 'America/New_York')).toEqual(expect.stringContaining('两次'))
    expect(parseLocalTime('2026-07-01 12:00:00', 'America/New_York')).toBe(Date.UTC(2026, 6, 1, 16))
    expect(parseLocalTime('2026-07-01 12:00:00', 'Mars/Base')).toEqual(expect.stringContaining('不认识的时区'))
    expect(parseLocalTime('昨天', 'UTC')).toEqual(expect.stringContaining('不是'))
  })

  it('币安的时间按用户选的时区读', async () => {
    const parsed = await parseCsv(BINANCE, { fileName: 'b.csv', timeZone: '+08:00' })
    expect(parsed.rows[0].time).toBe(Date.UTC(2026, 8, 30, 16, 1))
    expect(parsed.file.timeZone).toBe('+08:00')
  })

  it('文件编码：UTF-8 读得出，GBK 的字节按 UTF-8 严格读会报错', () => {
    expect(decodeCsvBytes(new TextEncoder().encode('备注').buffer)).toBe('备注')
    expect(decodeCsvBytes(new Uint8Array([0xb1, 0xb8, 0xd7, 0xa2]).buffer)).toEqual({
      error: expect.stringContaining('UTF-8'),
    })
    expect(decodeCsvBytes(new Uint8Array([0xb1, 0xb8, 0xd7, 0xa2]).buffer, 'gbk')).toBe('备注')
  })
})

describe('CSV：自家格式', () => {
  const setup = async () => {
    const { ledger, id } = await importAccount()
    ledger.action({ type: 'instrument.upsert', spec: BTC_PERP }, 'ui')
    const manual = (
      ledger.action({ type: 'account.create', name: '手工, "主"', currency: 'USDT' }, 'ui') as { id: string }
    ).id
    ledger.action(
      {
        type: 'trade.add',
        account: manual,
        trades: [
          trade(1, 'buy', '2', '100', {
            fees: [usdt('0.4'), { kind: 'tax', amount: '1', currency: 'CNY' }],
            execId: 'e1',
            note: '第一行\n第二行, "引号"',
          }),
          trade(2, 'sell', '2', '101.5', { fees: [usdt('0.6')], note: '=HYPERLINK("http://x")' }),
          trade(2, 'buy', '1', '99', {
            fees: [{ kind: 'commission', amount: '-0.01', currency: 'USDT' }],
            liquidity: 'maker',
          }),
        ] as TradeInput[],
      },
      'ui',
    )
    return { ledger, id, manual }
  }
  const out = (ledger: Awaited<ReturnType<typeof setup>>['ledger']) => {
    const trades = ledger.query({ kind: 'trades' }) as Parameters<typeof exportTradesCsv>[0]
    return exportTradesCsv(trades, {
      accountName: (id) => ledger.snapshot().accounts.get(id)?.name ?? '',
      spec: (instrument) => ledger.snapshot().instruments.get(instrument),
    })
  }

  it('导出再导入：成交原样回来（含换行、引号、逗号、负手续费、多项手续费），规格跟着走', async () => {
    const { ledger, id } = await setup()
    const csv = out(ledger)
    expect(csv.startsWith('﻿# katana-ledger v1 trades\n')).toBe(true)
    const parsed = await parseCsv(csv, { fileName: 'out.csv' })
    expect(parsed.errors).toEqual([])
    expect(parsed.instruments).toEqual([
      {
        ref: BTC_PERP.ref,
        kind: 'linear',
        base: 'BTC',
        quote: 'USDT',
        tickSize: '0.1',
        contractSize: '1',
        qtyStep: '0.001',
      },
    ])
    const original = (ledger.query({ kind: 'trades' }) as TradeInput[]).map((t) => t)
    expect(parsed.rows).toHaveLength(3)
    expect(parsed.rows[0]).toMatchObject({ note: '第一行\n第二行, "引号"', execId: 'e1', fees: original[0].fees })
    // 公式注入：导出时加了单引号保护，读回来去掉
    expect(csv).toContain("'=HYPERLINK")
    expect(parsed.rows[1].note).toBe('=HYPERLINK("http://x")')
    expect(parsed.rows[2]).toMatchObject({
      liquidity: 'maker',
      fees: [{ kind: 'commission', amount: '-0.01', currency: 'USDT' }],
    })
    // 导进另一个账户，配对盈亏一样
    const result = ledger.action(
      { type: 'import.commit', account: id, rows: parsed.rows, file: parsed.file, instruments: parsed.instruments },
      'import',
    )
    expect(result).toMatchObject({ ok: true, added: 3 })
    expect(ledger.query({ kind: 'summary', account: id })).toMatchObject([
      { closedPnl: [{ currency: 'USDT', amount: '3' }] },
    ])
  })

  it('数字格子（负号开头的手续费）不被当公式保护，往返一致', async () => {
    const { ledger } = await setup()
    expect(out(ledger)).toContain('commission:-0.01:USDT')
  })

  it('不认识的格式版本、缺列、坏时间都拒绝，不迁移', async () => {
    const csv = out((await setup()).ledger)
    const v2 = csv.replace('# katana-ledger v1 trades', '# katana-ledger v2 trades')
    expect((await parseCsv(v2, { fileName: 'x.csv' })).errors[0]).toContain('不认识的格式版本')
    const noVersion = csv.split('\n').slice(1).join('\n')
    expect((await parseCsv(noVersion, { fileName: 'x.csv', profile: 'katana' })).errors[0]).toContain(
      '不认识的格式版本',
    )
    expect(
      (await parseCsv(csv.replace(/2026-10-01T00:01:00.000Z/, 'yesterday'), { fileName: 'x.csv' })).errors[0],
    ).toContain('time_utc')
  })
})

describe('CSV：导入预览', () => {
  it('认出格式、列对上哪一列、前几行原样、总行数；缺的列标 null', async () => {
    const preview = await previewCsv(BINANCE, undefined, 1)
    expect(preview).toMatchObject({ profile: 'binance-um', rows: 2 })
    expect(preview.sample).toEqual([
      ['2026-10-01 00:05:00', 'BTCUSDT', 'SELL', '101.5', '2', '203', '0.0406', 'USDT', '3', 'USDT'],
    ])
    const by = Object.fromEntries(preview.mapping.map((m) => [m.field, m]))
    expect(by['价格']).toEqual({ field: '价格', column: 'Price', required: true })
    expect(by['手续费币种'].column).toBe('Fee Coin')
    expect(by['成交号']).toEqual({ field: '成交号', column: null, required: false })
  })

  it('指定格式覆盖自动识别；认不出格式时映射为空', async () => {
    expect((await previewCsv(BINANCE_API, 'binance-um')).mapping.find((m) => m.field === '成交号')?.column).toBe('id')
    expect(await previewCsv('a,b\n1,2\n')).toMatchObject({ profile: null, mapping: [], rows: 1 })
  })

  it('KATANA 自己的导出：必填列缺了会标出来', () => {
    const mapping = describeMapping('katana', ['instrument', 'side'])
    expect(mapping.filter((m) => m.required && m.column === null).map((m) => m.field)).toContain('价格')
    expect(mapping.find((m) => m.field === '方向')?.column).toBe('side')
  })
})
