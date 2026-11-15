// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { definitionOfInstrument, createInstrumentMaster } from './instrument-master'
import type { Instrument } from './instruments'
import { checkDefinition } from './conformance/test-invariants'
import { SIM_INSTRUMENTS } from './sim/sim-market'
import { RECORD_SCHEMAS, UNDEF_PRICE, UNDEF_TIMESTAMP, msToNs } from './wire/standard/index.ts'

const stock = (code: string, venue: string, name: string): Instrument => ({
  ref: `${code}.${venue}`,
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
})
const perp: Instrument = {
  ref: 'BTCUSDT-PERP.BINANCE',
  code: 'BTCUSDT.P',
  symbol: 'BTCUSDT',
  venue: 'BINANCE',
  category: 'crypto',
  product: 'perp',
  base: 'BTC',
  quote: 'USDT',
  precision: 1,
  tickSize: 0.1,
}

const MAOTAI: Instrument = { ...stock('600519', 'XSHG', '贵州茅台'), board: 'main' }
const PING_AN = stock('000001', 'XSHE', '平安银行')
const INDEX_000001 = { ...stock('000001', 'XSHG', '上证指数'), category: 'indices' as const }

describe('definitionOfInstrument：目录的品种换成标准定义', () => {
  it('id 拆成 raw_symbol 与 exchange；A 股是 K 类、永续是 F 类；对得上一致性套件的定义不变量', () => {
    const stockDef = definitionOfInstrument(MAOTAI)
    expect(stockDef).toMatchObject({
      raw_symbol: '600519',
      exchange: 'XSHG',
      instrument_class: 'K',
      x_name: '贵州茅台',
    })
    expect(stockDef.hd.instrument).toBe('600519.XSHG')
    const perpDef = definitionOfInstrument(perp)
    expect(perpDef).toMatchObject({
      raw_symbol: 'BTCUSDT-PERP',
      exchange: 'BINANCE',
      instrument_class: 'F',
      x_product: 'perp',
    })
    expect(perpDef.expiration).toBe(UNDEF_TIMESTAMP)
    expect(perpDef.high_limit_price).toBe(UNDEF_PRICE)
    for (const def of [stockDef, perpDef]) expect(checkDefinition(def)).toEqual([])
  })

  it('每个模拟品种都换得出合格的定义（场所在登记表里）', () => {
    for (const instrument of SIM_INSTRUMENTS)
      expect(checkDefinition(definitionOfInstrument(instrument)), instrument.ref).toEqual([])
  })

  it('OKX 永续的每张 0.01 币写进 unit_of_measure_qty（1e-9 定点），contract_multiplier 是整数 1，线上往返一样（#1961）', () => {
    const okx: Instrument = {
      ...perp,
      ref: 'BTCUSDT-PERP.OKX',
      venue: 'OKX',
      contractMultiplier: 1,
      unitOfMeasureQty: 0.01,
      unitOfMeasure: 'BTC',
    }
    const def = definitionOfInstrument(okx)
    expect(def).toMatchObject({ contract_multiplier: 1, unit_of_measure_qty: 10_000_000n, unit_of_measure: 'BTC' })
    expect(checkDefinition(def)).toEqual([])
    const schema = RECORD_SCHEMAS.definition
    expect(schema.decode(schema.encode(def))).toEqual(def)
  })

  it('小数乘数装不进 contract_multiplier（i32）：线协议拒绝，不悄悄取整', () => {
    const def = { ...definitionOfInstrument(perp), contract_multiplier: 0.01 }
    expect(RECORD_SCHEMAS.definition.safeEncode(def).success).toBe(false)
  })

  it('小于 5e-10 的正数不静默变 0n：报错并带品种名', () => {
    expect(() => definitionOfInstrument({ ...perp, unitOfMeasureQty: 1e-10 })).toThrow(
      `${perp.ref} 的 unitOfMeasureQty`,
    )
    expect(() => definitionOfInstrument({ ...perp, tickSize: 4e-10 })).toThrow('tickSize')
    expect(definitionOfInstrument({ ...perp, unitOfMeasureQty: 5e-10 }).unit_of_measure_qty).toBe(1n)
  })

  it('不是「代码.场所」的 id 抛错（旧的代码@数据源写法不再认）', () => {
    expect(() => definitionOfInstrument({ ...MAOTAI, ref: '600519@sse' })).toThrow('代码.场所')
  })
})

describe('品种主表：版本、代码映射、更名、退市、代码变更', () => {
  it('灌一个源的目录：每个品种一版定义和一条「当前」的映射；沪深同代码靠场所分开', () => {
    const master = createInstrumentMaster()
    master.load(
      'ashare',
      [
        { instrument: MAOTAI, sourceCode: 'sh600519' },
        { instrument: PING_AN, sourceCode: 'sz000001' },
        { instrument: INDEX_000001, sourceCode: 'sh000001' },
      ],
      '2026-11-06',
    )
    expect(master.definitions().map((d) => d.hd.instrument)).toEqual(['000001.XSHE', '000001.XSHG', '600519.XSHG'])
    expect(master.idOf('ashare', 'sh000001')).toBe('000001.XSHG')
    expect(master.idOf('ashare', 'sz000001')).toBe('000001.XSHE')
    expect(master.sourceCodeOf('ashare', '600519.XSHG')).toBe('sh600519')
    expect(master.idOf('ashare', 'nope')).toBeUndefined()
    expect(master.idOf('okx', 'sh600519')).toBeUndefined()
    // 第一版不知道从哪天生效：记 0，所有日期都取得到
    expect(master.definition('600519.XSHG', '1990-01-01')?.hd.ts_event).toBe(0n)
  })

  it('同一品种在不同源里的原代码不同，映射互不影响（永续在币安与 OKX 的写法）', () => {
    const master = createInstrumentMaster()
    master.load('binance', [{ instrument: perp, sourceCode: 'BTCUSDT-PERP' }], '2026-11-06')
    const okxPerp = { ...perp, ref: 'BTCUSDT-PERP.OKX', venue: 'OKX' }
    master.load('okx', [{ instrument: okxPerp, sourceCode: 'BTC-USDT-SWAP' }], '2026-11-06')
    expect(master.idOf('okx', 'BTC-USDT-SWAP')).toBe('BTCUSDT-PERP.OKX')
    expect(master.idOf('binance', 'BTC-USDT-SWAP')).toBeUndefined()
    expect(master.sourceCodeOf('binance', 'BTCUSDT-PERP.BINANCE')).toBe('BTCUSDT-PERP')
  })

  it('更名：内容变了记一版 M，旧日期看到旧名字；没变不记版本', () => {
    const master = createInstrumentMaster()
    master.load('ashare', [{ instrument: MAOTAI, sourceCode: 'sh600519' }], '2026-01-05')
    master.load('ashare', [{ instrument: MAOTAI, sourceCode: 'sh600519' }], '2026-02-01')
    master.load('ashare', [{ instrument: { ...MAOTAI, name: '茅台集团' }, sourceCode: 'sh600519' }], '2026-03-02')
    expect(master.definition('600519.XSHG', '2026-02-15')?.x_name).toBe('贵州茅台')
    expect(master.definition('600519.XSHG', '2026-03-02')).toMatchObject({
      x_name: '茅台集团',
      security_update_action: 'M',
    })
    expect(master.definition('600519.XSHG')?.x_name).toBe('茅台集团')
    expect(master.definitions()).toHaveLength(1)
  })

  it('退市：从退市日起记 D 版，映射在那天结束；之前的日期照旧查得到', () => {
    const master = createInstrumentMaster()
    master.load('ashare', [{ instrument: MAOTAI, sourceCode: 'sh600519' }], '2026-01-05')
    master.delist('600519.XSHG', '2026-06-01')
    expect(master.definition('600519.XSHG', '2026-05-31')?.security_update_action).toBe('A')
    expect(master.definition('600519.XSHG', '2026-06-01')?.security_update_action).toBe('D')
    expect(master.idOf('ashare', 'sh600519', '2026-05-31')).toBe('600519.XSHG')
    expect(master.idOf('ashare', 'sh600519', '2026-06-01')).toBeUndefined()
    expect(master.idOf('ashare', 'sh600519')).toBeUndefined()
    expect(master.mapRows()[0]).toMatchObject({ to: '2026-06-01', endedBy: 'delisted' })
    expect(() => master.delist('NOPE.XSHG', '2026-06-01')).toThrow('没有登记过')
  })

  it('代码变更：旧 id 退市、新 id 从变更日起；同一个源的原代码按日期指向不同的 id，沿革连起来', () => {
    const master = createInstrumentMaster()
    const OLD = stock('600001', 'XSHG', '旧名')
    const NEW = stock('600002', 'XSHG', '新名')
    master.load('ashare', [{ instrument: OLD, sourceCode: 'sh600001' }], '2026-01-05')
    master.changeCode({
      source: 'ashare',
      from: '600001.XSHG',
      to: { instrument: NEW, sourceCode: 'sh600002' },
      on: '2026-04-01',
    })
    expect(master.idOf('ashare', 'sh600001', '2026-03-31')).toBe('600001.XSHG')
    expect(master.idOf('ashare', 'sh600001', '2026-04-01')).toBeUndefined()
    expect(master.idOf('ashare', 'sh600002', '2026-03-31')).toBeUndefined()
    expect(master.idOf('ashare', 'sh600002')).toBe('600002.XSHG')
    expect(master.sourceCodeOf('ashare', '600001.XSHG', '2026-03-01')).toBe('sh600001')
    expect(master.definition('600001.XSHG')?.security_update_action).toBe('D')
    expect(master.definition('600002.XSHG', '2026-03-31')).toBeUndefined()
    expect(master.definition('600002.XSHG', '2026-04-01')?.hd.ts_event).toBe(msToNs(Date.UTC(2026, 3, 1)))
    expect(master.lineage('600002.XSHG')).toEqual(['600001.XSHG', '600002.XSHG'])
    expect(master.lineage('600519.XSHG')).toEqual(['600519.XSHG'])
    expect(master.mapRows()[0]).toMatchObject({ endedBy: 'code_changed', to: '2026-04-01' })
  })

  it('不合法的操作抛错：原代码被别的品种占着、已有映射的原代码变了、日期写法不对', () => {
    const master = createInstrumentMaster()
    master.load('ashare', [{ instrument: MAOTAI, sourceCode: 'sh600519' }], '2026-01-05')
    expect(() => master.load('ashare', [{ instrument: PING_AN, sourceCode: 'sh600519' }], '2026-01-06')).toThrow(
      '已经是',
    )
    expect(() => master.load('ashare', [{ instrument: MAOTAI, sourceCode: 'sh600520' }], '2026-01-06')).toThrow(
      'changeCode',
    )
    expect(() => master.load('ashare', [], '2026/01/06')).toThrow('YYYY-MM-DD')
    expect(() => master.definition('600519.XSHG', 'yesterday')).toThrow('YYYY-MM-DD')
  })
})
