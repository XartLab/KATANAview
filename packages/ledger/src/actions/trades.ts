// SPDX-License-Identifier: AGPL-3.0-only
import { at } from '../at.ts'
import { dedupeIndexKey, type LedgerData } from '../data.ts'
import { isMessage, joinMessages } from '../message.ts'
import { isMultiple, normalize, parseDec } from '../num.ts'
import {
  FEE_KINDS,
  INSTRUMENT_KINDS,
  type Account,
  type Changes,
  type Fee,
  type TradePricing,
  type FeeKind,
  type FileMeta,
  type InstrumentKind,
  type InstrumentSpec,
  type Message,
  type PositionSide,
  type Trade,
} from '../types.ts'
import {
  MAX_ROWS,
  MAX_NOTE,
  MAX_ID,
  FUTURE_SKEW,
  type TradeInput,
  type InstrumentInput,
  type LedgerResult,
  type ActionContext,
} from './types.ts'
import {
  canCoverShortfall,
  pendingPrefix,
  fail,
  done,
  isRecord,
  text,
  optText,
  writeDenied,
  emptyBatchIds,
  newBatch,
} from './helpers.ts'

export function parseFees(value: unknown, where: Message): Fee[] | Message {
  if (value === undefined || value === null) return []
  if (!Array.isArray(value) || value.length > 8)
    return /*i18n*/ {
      id: 'ledger.trade.feesNotArray',
      message: '{where}：fees 要是不超过 8 项的数组',
      values: { where },
    }
  const out: Fee[] = []
  for (const entry of value) {
    if (!isRecord(entry))
      return /*i18n*/ {
        id: 'ledger.trade.feeShape',
        message: '{where}：fees 的每一项要有 kind、amount、currency',
        values: { where },
      }
    const amount = normalize(entry.amount)
    const currency = text(entry.currency, 16)
    const kind = (entry.kind ?? 'commission') as FeeKind
    if (amount === null || !currency || !FEE_KINDS.includes(kind))
      return /*i18n*/ {
        id: 'ledger.trade.feeInvalid',
        message: '{where}：手续费不合法（amount 是十进制字符串，currency 非空）',
        values: { where },
      }
    out.push({ kind, amount, currency })
  }
  return out
}

export type ParsedTrade = Omit<
  Trade,
  'id' | 'batchId' | 'origin' | 'seq' | 'rev' | 'deletedAt' | 'dedupeKey' | 'accountId'
>

export function parseTrade(
  input: unknown,
  where: Message,
  account: Account,
  data: LedgerData,
  now: number,
  extraSpecs: ReadonlyMap<string, InstrumentSpec>,
): ParsedTrade | Message {
  if (!isRecord(input))
    return /*i18n*/ { id: 'ledger.parse.notObject', message: '{where}：不是对象', values: { where } }
  const instrument = text(input.instrument, MAX_ID)
  if (!instrument)
    return /*i18n*/ { id: 'ledger.trade.noInstrument', message: '{where}：缺 instrument', values: { where } }
  const spec = data.instruments.get(instrument) ?? extraSpecs.get(instrument)
  if (!spec)
    return /*i18n*/ {
      id: 'ledger.trade.unknownSpec',
      message: '{where}：台账里没有品种 {instrument} 的规格，先 instrument.upsert',
      values: { where, instrument },
    }
  if (input.side !== 'buy' && input.side !== 'sell')
    return /*i18n*/ { id: 'ledger.parse.badSide', message: '{where}：side 是 buy 或 sell', values: { where } }
  const qty = normalize(input.qty)
  const price = normalize(input.price)
  if (qty === null || !parseDec(qty)?.gt(0))
    return /*i18n*/ { id: 'ledger.trade.badQty', message: '{where}：qty 要是大于 0 的十进制字符串', values: { where } }
  if (price === null || !parseDec(price)?.gt(0))
    return /*i18n*/ {
      id: 'ledger.trade.badPrice',
      message: '{where}：price 要是大于 0 的十进制字符串',
      values: { where },
    }
  // 交易所成交按回报记账，当前申报规格可能与成交时不同。本机加密部分成交也可能小于申报单位。
  const venue = account.source === 'sim' || account.source === 'live'
  if (
    !venue &&
    !((account.paper?.market === 'crypto' || account.source === 'replay') && spec.minQty !== undefined) &&
    !isMultiple(parseDec(qty)!, parseDec(spec.qtyStep)!)
  )
    return /*i18n*/ {
      id: 'ledger.trade.qtyStep',
      message: '{where}：qty {qty} 不是数量步长 {qtyStep} 的整数倍',
      values: { where, qty, qtyStep: spec.qtyStep },
    }
  if (!venue && !isMultiple(parseDec(price)!, parseDec(spec.tickSize)!))
    return /*i18n*/ {
      id: 'ledger.trade.tickSize',
      message: '{where}：price {price} 不是最小价位 {tickSize} 的整数倍',
      values: { where, price, tickSize: spec.tickSize },
    }
  if (typeof input.time !== 'number' || !Number.isSafeInteger(input.time) || input.time <= 0)
    return /*i18n*/ { id: 'ledger.trade.badTime', message: '{where}：time 是 UTC 毫秒时间戳', values: { where } }
  if (input.time > now + FUTURE_SKEW)
    return /*i18n*/ { id: 'ledger.trade.futureTime', message: '{where}：成交时间在未来', values: { where } }
  const fees = parseFees(input.fees, where)
  if (isMessage(fees)) return fees
  const positionSide = (input.positionSide ?? null) as PositionSide | null
  if (positionSide !== null && !['long', 'short', 'both'].includes(positionSide))
    return /*i18n*/ { id: 'ledger.trade.badPositionSide', message: '{where}：positionSide 不合法', values: { where } }
  if (account.positionMode === 'hedge' && positionSide !== 'long' && positionSide !== 'short')
    return /*i18n*/ {
      id: 'ledger.trade.hedgeNeedsSide',
      message: '{where}：对冲账户的成交要写 positionSide（long 或 short）',
      values: { where },
    }
  const liquidity = (input.liquidity ?? null) as 'maker' | 'taker' | null
  if (liquidity !== null && liquidity !== 'maker' && liquidity !== 'taker')
    return /*i18n*/ { id: 'ledger.trade.badLiquidity', message: '{where}：liquidity 不合法', values: { where } }
  const effectHint = (input.effectHint ?? null) as 'open' | 'close' | null
  if (effectHint !== null && effectHint !== 'open' && effectHint !== 'close')
    return /*i18n*/ { id: 'ledger.trade.badEffectHint', message: '{where}：effectHint 不合法', values: { where } }
  const kind = input.kind ?? 'fill'
  if (kind !== 'fill' && kind !== 'opening')
    return /*i18n*/ { id: 'ledger.trade.badKind', message: '{where}：kind 是 fill 或 opening', values: { where } }
  const execId = optText(input.execId, MAX_ID)
  const orderId = optText(input.orderId, MAX_ID)
  const note = optText(input.note, MAX_NOTE)
  const playbookId = optText(input.playbookId, MAX_ID)
  const pricing = pricingFrom(input.pricing)
  if (pricing === undefined)
    return /*i18n*/ {
      id: 'ledger.trade.badPricing',
      message:
        '{where}：pricing 要有 basis（open_auction、close_auction、last、limit、liquidation）、raw（大于 0）与 slippageBps（不小于 0）',
      values: { where },
    }
  if (execId === undefined || orderId === undefined || note === undefined || playbookId === undefined)
    return /*i18n*/ {
      id: 'ledger.trade.badTextFields',
      message: '{where}：execId、orderId、note、playbookId 是不超长的字符串',
      values: { where },
    }
  return {
    instrument,
    kind,
    side: input.side,
    qty,
    price,
    time: input.time,
    execId,
    orderId,
    fees,
    liquidity,
    positionSide,
    effectHint,
    note: note ?? '',
    playbookId,
    ...(pricing ? { pricing } : {}),
  }
}

export const PRICING_BASES: readonly TradePricing['basis'][] = [
  'open_auction',
  'close_auction',
  'last',
  'limit',
  'liquidation',
]

/** 成交价的来历（#3044）：不给是 null；给了三项都要对。 */
export function pricingFrom(value: unknown): TradePricing | null | undefined {
  if (value === undefined || value === null) return null
  if (!isRecord(value) || !PRICING_BASES.includes(value.basis as TradePricing['basis'])) return undefined
  const raw = typeof value.raw === 'string' ? normalize(value.raw) : null
  const bps = typeof value.slippageBps === 'string' ? normalize(value.slippageBps) : null
  if (raw === null || bps === null || !parseDec(raw)!.gt(0) || parseDec(bps)!.lt(0)) return undefined
  return { basis: value.basis as TradePricing['basis'], raw, slippageBps: bps }
}

/** 有交易所成交号用成交号；没有就用字段拼的键，加上「文件里第几条完全相同的」，这样同一份文件再导入能一条条对上，文件里确实重复的两笔仍是两笔。 */
export function dedupeKeyOf(trade: ParsedTrade, ordinal: number): string {
  if (trade.execId) return `exec:${trade.instrument}:${trade.execId}`
  return `h:${trade.instrument}|${trade.time}|${trade.side}|${trade.price}|${trade.qty}|${trade.orderId ?? ''}|${ordinal}`
}

export const sameFact = (a: Trade, b: ParsedTrade) =>
  a.price === b.price && a.qty === b.qty && a.side === b.side && a.time === b.time

export function specFrom(
  input: unknown,
  existing: InstrumentSpec | undefined,
  where: Message,
): InstrumentSpec | Message {
  if (!isRecord(input))
    return /*i18n*/ { id: 'ledger.instrument.notObject', message: '{where}：规格不是对象', values: { where } }
  const ref = text(input.ref, MAX_ID)
  const base = text(input.base, 16)
  const quote = text(input.quote, 16)
  if (!ref || !base || !quote)
    return /*i18n*/ {
      id: 'ledger.instrument.missingFields',
      message: '{where}：规格要有 ref、base、quote',
      values: { where },
    }
  if (!INSTRUMENT_KINDS.includes(input.kind as InstrumentKind))
    return /*i18n*/ {
      id: 'ledger.instrument.badKind',
      message: '{where}：kind 是 {list}',
      values: { where, list: INSTRUMENT_KINDS.join(', ') },
    }
  const kind = input.kind as InstrumentKind
  const tickSize = normalize(input.tickSize ?? '0')
  const contractSize = normalize(input.contractSize ?? '1')
  const qtyStep = normalize(input.qtyStep ?? '0')
  const minQty = input.minQty === undefined ? undefined : normalize(input.minQty)
  const dustBelow = input.dustBelow === undefined ? undefined : normalize(input.dustBelow)
  if (tickSize === null || parseDec(tickSize)!.lt(0))
    return /*i18n*/ {
      id: 'ledger.instrument.badTickSize',
      message: '{where}：tickSize 是不小于 0 的十进制字符串（0 是不知道）',
      values: { where },
    }
  if (contractSize === null || !parseDec(contractSize)!.gt(0))
    return /*i18n*/ {
      id: 'ledger.instrument.badContractSize',
      message: '{where}：contractSize 要大于 0',
      values: { where },
    }
  if (
    minQty === null ||
    (minQty !== undefined && parseDec(minQty)!.lt(0)) ||
    qtyStep === null ||
    parseDec(qtyStep)!.lt(0)
  )
    return /*i18n*/ {
      id: 'ledger.instrument.badQtyStep',
      message: '{where}：qtyStep 是不小于 0 的十进制字符串（0 是不校验）',
      values: { where },
    }
  if (dustBelow === null || (dustBelow !== undefined && parseDec(dustBelow)!.lt(0)))
    return /*i18n*/ {
      id: 'ledger.instrument.badDustBelow',
      message: '{where}：dustBelow 是不小于 0 的十进制字符串',
      values: { where },
    }
  const allowShort = typeof input.allowShort === 'boolean' ? input.allowShort : kind !== 'spot' && kind !== 'stock'
  return {
    ref,
    kind,
    base,
    quote,
    tickSize,
    contractSize,
    qtyStep,
    ...(minQty === undefined ? {} : { minQty }),
    ...(dustBelow === undefined ? {} : { dustBelow }),
    allowShort,
    rev: existing?.rev ?? 0,
    deletedAt: null,
  }
}

export function addTrades(
  data: LedgerData,
  action: { account: string; trades: TradeInput[] } & {
    type: string
    platformCover?: string
    file?: FileMeta
    instruments?: InstrumentInput[]
  },
  ctx: ActionContext,
): { changes: Changes; result: LedgerResult } {
  const account = data.accounts.get(action.account)
  if (!account) return fail(/*i18n*/ { id: 'ledger.fail.noAccount', message: '没有这个账户' })
  const denied = writeDenied(account, ctx.origin)
  if (denied) return fail(denied)
  if (action.type === 'import.commit' && account.source !== 'import')
    return fail(/*i18n*/ { id: 'ledger.import.needsImportAccount', message: '导入只能进「导入」来源的账户' })
  if (!Array.isArray(action.trades) || action.trades.length === 0)
    return fail(/*i18n*/ { id: 'ledger.import.noTrades', message: '没有成交' })
  if (action.trades.length > MAX_ROWS)
    return fail(/*i18n*/ { id: 'ledger.import.tooManyTrades', message: '一次最多 {MAX_ROWS} 笔', values: { MAX_ROWS } })

  const extraSpecs = new Map<string, InstrumentSpec>()
  const newSpecs: InstrumentSpec[] = []
  for (const input of action.instruments ?? []) {
    const ref = isRecord(input) ? text(input.ref, MAX_ID) : null
    if (ref && data.instruments.has(ref)) continue
    const spec = specFrom(
      input,
      undefined,
      /*i18n*/ { id: 'ledger.where.instrument', message: '品种 {ref}', values: { ref: ref ?? '?' } },
    )
    if (isMessage(spec)) return fail(spec)
    extraSpecs.set(spec.ref, spec)
    newSpecs.push(spec)
  }

  const trades: Trade[] = []
  const ids: string[] = []
  const batch = `b-${ctx.newId()}`
  const seen = new Map<string, number>()
  const claimed = new Set<string>()
  let skipped = 0
  let conflicts = 0
  let seq = data.seq
  const errors: Message[] = []
  for (let index = 0; index < action.trades.length; index += 1) {
    const parsed = parseTrade(
      action.trades[index],
      /*i18n*/ { id: 'ledger.where.tradeNo', message: '第 {n} 笔', values: { n: index + 1 } },
      account,
      data,
      ctx.now,
      extraSpecs,
    )
    if (isMessage(parsed)) {
      if (errors.length < 3) errors.push(parsed)
      continue
    }
    const identical = `${parsed.instrument}|${parsed.time}|${parsed.side}|${parsed.price}|${parsed.qty}|${parsed.orderId ?? ''}`
    const ordinal = seen.get(identical) ?? 0
    seen.set(identical, ordinal + 1)
    const key = dedupeKeyOf(parsed, ordinal)
    const existingId = data.dedupe.get(dedupeIndexKey(account.id, key))
    const existing = existingId ? data.trades.get(existingId) : undefined
    if (existing || claimed.has(key)) {
      if (existing && !sameFact(existing, parsed)) conflicts += 1
      else skipped += 1
      continue
    }
    claimed.add(key)
    seq += 1
    const id = `t-${ctx.newId()}`
    ids.push(id)
    trades.push({
      ...parsed,
      id,
      accountId: account.id,
      seq,
      batchId: batch,
      origin: ctx.origin,
      dedupeKey: key,
      rev: 0,
      deletedAt: null,
    })
  }
  if (errors.length)
    return fail(
      /*i18n*/ {
        id: 'ledger.import.batchRejected',
        message: '{list}{more}（整批没有写入）',
        values: { list: joinMessages(errors), more: errors.length === 3 ? '……' : '' },
      },
    )
  if (trades.length === 0) {
    return done(
      {},
      {
        skipped,
        conflicts,
        added: 0,
        message: conflicts
          ? /*i18n*/ {
              id: 'ledger.import.allConflict',
              message: '{conflicts} 笔与已有记录冲突（同一成交号但价格或数量不同），没有写入',
              values: { conflicts },
            }
          : /*i18n*/ { id: 'ledger.import.allDuplicate', message: '全部是重复的，没有新增' },
      },
    )
  }
  const batchRecord = newBatch(
    ctx,
    action.type,
    account.id,
    { ...emptyBatchIds(), trades: ids },
    trades.length,
    skipped,
    action.file ?? null,
  )
  batchRecord.id = batch
  // 只有最后一笔本机全仓成交能带补款。去重和落盘共用成交批次。
  const changes: Changes = { instruments: newSpecs, trades, batches: [batchRecord] }
  if (action.platformCover !== undefined) {
    const amount = normalize(action.platformCover)
    if (!canCoverShortfall(account.source, ctx.origin) || trades.length !== 1 || !amount || !parseDec(amount)!.gt(0))
      return fail(
        /*i18n*/ { id: 'ledger.fail.invalidCover', message: '平台补款只随一笔模拟盘或回放成交写入，金额必须大于 0' },
      )
    const { time, instrument } = at(trades, 0)
    const id = `c-${ctx.newId()}`
    batchRecord.ids.cashflows.push(id)
    changes.cashflows = [
      {
        id,
        time,
        instrument,
        accountId: account.id,
        batchId: batch,
        origin: ctx.origin,
        rev: 0,
        deletedAt: null,
        kind: 'platform_cover',
        currency: account.currency,
        amount,
        // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 资金流水的备注是存档文字，不随界面语言变
        note: '穿仓由平台承担',
      },
    ]
  }
  const pending = batchRecord.state === 'pending'
  return done(changes, {
    batchId: batch,
    added: trades.length,
    skipped,
    conflicts,
    message: /*i18n*/ {
      id: 'ledger.import.added',
      message: '{pending}新增 {added} 笔{skipped}{conflicts}',
      values: {
        pending: pendingPrefix(pending),
        added: trades.length,
        skipped: skipped
          ? /*i18n*/ {
              id: 'ledger.import.skippedDuplicates',
              message: '，跳过重复 {skipped} 笔',
              values: { skipped },
            }
          : '',
        conflicts: conflicts
          ? /*i18n*/ {
              id: 'ledger.import.conflictsNotWritten',
              message: '，{conflicts} 笔冲突未写入',
              values: { conflicts },
            }
          : '',
      },
    },
  })
}
