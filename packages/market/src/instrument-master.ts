// SPDX-License-Identifier: AGPL-3.0-only
import type { Instrument } from './instruments'
import {
  RTYPE,
  UNDEF_PRICE,
  UNDEF_TIMESTAMP,
  msToNs,
  parseInstrumentId,
  toFixed,
  type RecordOf,
} from './wire/standard/index.ts'

// 品种主表与代码映射（决策记录 0047，#1638）。
// - 主表就是标准的 definition 记录（决策记录 0044）：一个品种 id（代码.场所）一串版本，版本的 ts_event 是这一版开始生效的时间；
//   名称、板块、风险警示这类变化记一版 M，退市记一版 D（security_update_action），不改旧版本。
// - 每个数据源一张代码映射：源里的原代码（腾讯的 sh600519、OKX 的 BTC-USDT-SWAP）↔ 品种 id，带生效日期与失效日期（含起不含止）。
//   更名、退市、代码变更的结构照 LEAN 的 map files（github.com/QuantConnect/Lean，Data/equity/usa/map_files：一个品种一份，
//   每行「生效日期,当时的代码」，最后一行是退市日；2026-11-06 读，细节待核对）：同一个原代码在不同日期可以指向不同的 id，
//   同一个 id 在不同日期可以对应不同的原代码。现在每个源只给得出「当前」这一条（from、to 都是 null），结构先留着。
// - 品种 id 里的代码是我们规范化的代码（BTCUSDT-PERP），源里的原代码可以完全是另一个写法，所以映射不是恒等式。
// 纯内存、不碰网络与磁盘；服务把各源的品种目录灌进来（packages/service/src/instrument-master.ts）。

/** 一条代码映射：源 source 里的原代码 sourceCode 从 from（含）到 to（不含）是品种 id。from 为 null 是「从有记录起」，to 为 null 是「至今」。 */
export type CodeMapRow = {
  source: string
  sourceCode: string
  id: string
  from: string | null
  to: string | null
  /** 这一行为什么结束：代码变更或退市（还在用的行没有）。 */
  endedBy?: 'code_changed' | 'delisted'
}

export type MasterEntry = { instrument: Instrument; sourceCode: string }

type Definition = RecordOf<'definition'>

const DATE = /^\d{4}-\d{2}-\d{2}$/
const dateNs = (date: string): bigint => msToNs(Date.parse(`${date}T00:00:00Z`))

/**
 * 正的定点量（最小价位、步长、最小量、合约大小）：小于 5e-10 的正数 toFixed 会静默变成 0n，线上看起来是「没有」；这里显式报错并带品种名。
 * 0 照旧是 0n（数据源就是这么给的）。
 */
function positiveFixed(ref: string, field: string, value: number): bigint {
  if (value > 0 && value < 5e-10)
    throw new RangeError(`${ref} 的 ${field} 是 ${value}，小于 1e-9 刻度的一半，定点表示会变成 0`)
  return toFixed(value)
}

/** 目录里的品种换成标准定义；tsEventMs 是这一版开始生效的时间（毫秒），不知道写 0。 */
export function definitionOfInstrument(instrument: Instrument, tsEventMs = 0): Definition {
  const parsed = parseInstrumentId(instrument.ref)
  if (!parsed) throw new Error(`品种 id 不是「代码.场所」：${instrument.ref}`)
  const ts = msToNs(tsEventMs)
  const class_ =
    instrument.category === 'stocks' || instrument.category === 'indices'
      ? 'K'
      : instrument.product === 'perp'
        ? 'F'
        : 'X'
  return {
    hd: { rtype: RTYPE.definition, ts_event: ts, instrument: instrument.ref },
    ts_recv: ts,
    min_price_increment: positiveFixed(instrument.ref, 'tickSize', instrument.tickSize),
    expiration: UNDEF_TIMESTAMP,
    activation: UNDEF_TIMESTAMP,
    high_limit_price: UNDEF_PRICE,
    low_limit_price: UNDEF_PRICE,
    ...(instrument.contractMultiplier === undefined ? {} : { contract_multiplier: instrument.contractMultiplier }),
    ...(instrument.unitOfMeasureQty === undefined
      ? {}
      : { unit_of_measure_qty: positiveFixed(instrument.ref, 'unitOfMeasureQty', instrument.unitOfMeasureQty) }),
    ...(instrument.unitOfMeasure === undefined ? {} : { unit_of_measure: instrument.unitOfMeasure }),
    ...(instrument.minQty === undefined
      ? {}
      : { min_trade_vol: positiveFixed(instrument.ref, 'minQty', instrument.minQty) }),
    currency: instrument.quote,
    raw_symbol: parsed.symbol,
    exchange: parsed.venue,
    asset: instrument.base,
    instrument_class: class_,
    security_update_action: 'A',
    x_asset_class: instrument.category as Definition['x_asset_class'],
    x_product: instrument.product as Definition['x_product'],
    x_price_precision: instrument.precision,
    ...(instrument.qtyStep === undefined
      ? {}
      : { x_qty_increment: positiveFixed(instrument.ref, 'qtyStep', instrument.qtyStep) }),
    ...(instrument.name === undefined ? {} : { x_name: instrument.name }),
    ...(instrument.board === undefined ? {} : { x_board: instrument.board }),
    ...(instrument.flags?.length ? { x_flags: [...instrument.flags] } : {}),
    ...(instrument.kind === undefined ? {} : { x_kind: instrument.kind }),
    ...(instrument.listedOn === undefined ? {} : { x_listed_on: instrument.listedOn }),
    ...(instrument.delaySeconds === undefined ? {} : { x_delay_seconds: instrument.delaySeconds }),
  }
}

const sameBody = (a: Definition, b: Definition): boolean => {
  const body = (record: Definition) =>
    JSON.stringify(
      { ...record, hd: { ...record.hd, ts_event: 0n }, ts_recv: 0n, security_update_action: '' },
      (_key, value: unknown) => (typeof value === 'bigint' ? value.toString() : value),
    )
  return body(a) === body(b)
}

export type InstrumentMaster = {
  /**
   * 灌一个源的品种目录（asOf 是目录的日期，'YYYY-MM-DD'）。新品种记一版 A（生效时间不知道，记 0）与一条「当前」的映射；已有的品种内容变了记一版 M（生效时间 asOf），
   * 没变不记。目录里没有的品种不动（目录可能只是一部分，退市要显式 delist）。
   */
  load(source: string, entries: readonly MasterEntry[], asOf: string): void
  /** 品种 id 在 on（'YYYY-MM-DD'，不给是现在）生效的那一版定义；没有登记过或那天还没有是 undefined。退市以后给的是 D 那一版。 */
  definition(id: string, on?: string): Definition | undefined
  /** 现在每个品种的最新一版定义，按 id 排序（品种主表）。 */
  definitions(): Definition[]
  /** 源里的原代码在 on 那天是哪个品种；没有映射是 undefined。 */
  idOf(source: string, sourceCode: string, on?: string): string | undefined
  /** 品种在 on 那天在源里叫什么；这个源没有它是 undefined。 */
  sourceCodeOf(source: string, id: string, on?: string): string | undefined
  /** 退市：on 起记 D 版，所有源里它的映射在 on 结束。 */
  delist(id: string, on: string): void
  /** 代码变更：旧 id 在 on 退市（映射在 on 结束），新品种从 on 起有定义和映射，新旧 id 连成一条沿革。 */
  changeCode(change: { source: string; from: string; to: MasterEntry; on: string }): void
  /** 品种沿革：从最早的 id 到它自己（没有代码变更就只有它自己）。 */
  lineage(id: string): string[]
  /** 全部代码映射（含已结束的），给体检与导出看。 */
  mapRows(): readonly CodeMapRow[]
}

export function createInstrumentMaster(): InstrumentMaster {
  const versions = new Map<string, Definition[]>()
  const rows: CodeMapRow[] = []
  const predecessors = new Map<string, string>()

  const checkDate = (date: string) => {
    if (!DATE.test(date) || Number.isNaN(Date.parse(`${date}T00:00:00Z`)))
      throw new Error(`日期要写 YYYY-MM-DD：${date}`)
  }
  const latest = (id: string) => versions.get(id)?.at(-1)
  const push = (definition: Definition) => {
    const list = versions.get(definition.hd.instrument) ?? []
    const last = list.at(-1)
    if (last && definition.hd.ts_event < last.hd.ts_event)
      throw new Error(`定义的生效时间早于已有的版本：${definition.hd.instrument}`)
    list.push(definition)
    versions.set(definition.hd.instrument, list)
  }
  const active = (row: CodeMapRow, on: string | undefined) =>
    on === undefined ? row.to === null : (row.from === null || row.from <= on) && (row.to === null || on < row.to)
  const open = (source: string, id: string) =>
    rows.find((row) => row.source === source && row.id === id && row.to === null)

  const register = (source: string, entry: MasterEntry, on: string, fresh: boolean) => {
    const { instrument, sourceCode } = entry
    const next = definitionOfInstrument(instrument, Date.parse(`${on}T00:00:00Z`))
    const last = latest(instrument.ref)
    // 目录只知道「现在」：灌进来的第一版不知道从哪天生效，记 0（未知，所有日期都取得到）；代码变更带来的新品种从 on 起有。
    if (!last) push(fresh ? { ...next, hd: { ...next.hd, ts_event: 0n }, ts_recv: 0n } : next)
    else if (last.security_update_action === 'D' || !sameBody(last, next))
      push({ ...next, security_update_action: 'M' })
    const existing = open(source, instrument.ref)
    if (existing) {
      if (existing.sourceCode !== sourceCode)
        throw new Error(
          `${source} 里 ${instrument.ref} 的原代码从 ${existing.sourceCode} 变成 ${sourceCode}，要走 changeCode`,
        )
      return
    }
    const clash = rows.find((row) => row.source === source && row.sourceCode === sourceCode && row.to === null)
    if (clash) throw new Error(`${source} 的原代码 ${sourceCode} 已经是 ${clash.id}，不能再指向 ${instrument.ref}`)
    rows.push({ source, sourceCode, id: instrument.ref, from: fresh ? null : on, to: null })
  }

  const delist = (id: string, on: string) => {
    checkDate(on)
    const last = latest(id)
    if (!last) throw new Error(`没有登记过这个品种：${id}`)
    if (last.security_update_action === 'D') return
    push({ ...last, hd: { ...last.hd, ts_event: dateNs(on) }, ts_recv: dateNs(on), security_update_action: 'D' })
    for (const row of rows) if (row.id === id && row.to === null) Object.assign(row, { to: on, endedBy: 'delisted' })
  }

  return {
    load(source, entries, asOf) {
      checkDate(asOf)
      for (const entry of entries) register(source, entry, asOf, true)
    },
    definition(id, on) {
      const list = versions.get(id)
      if (!list) return undefined
      if (on === undefined) return list.at(-1)
      checkDate(on)
      const at = dateNs(on)
      return [...list].reverse().find((item) => item.hd.ts_event <= at)
    },
    definitions() {
      return [...versions.keys()].sort().map((id) => latest(id)!)
    },
    idOf(source, sourceCode, on) {
      if (on !== undefined) checkDate(on)
      return rows.find((row) => row.source === source && row.sourceCode === sourceCode && active(row, on))?.id
    },
    sourceCodeOf(source, id, on) {
      if (on !== undefined) checkDate(on)
      return rows.find((row) => row.source === source && row.id === id && active(row, on))?.sourceCode
    },
    delist,
    changeCode({ source, from, to, on }) {
      checkDate(on)
      const old = open(source, from)
      if (!old) throw new Error(`${source} 里没有在用的 ${from}`)
      if (latest(to.instrument.ref)) throw new Error(`新品种 ${to.instrument.ref} 已经登记过`)
      delist(from, on)
      Object.assign(old, { endedBy: 'code_changed' })
      register(source, to, on, false)
      predecessors.set(to.instrument.ref, from)
    },
    lineage(id) {
      const chain = [id]
      for (let previous = predecessors.get(id); previous !== undefined; previous = predecessors.get(previous))
        chain.unshift(previous)
      return chain
    },
    mapRows: () => rows,
  }
}
