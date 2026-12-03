// SPDX-License-Identifier: AGPL-3.0-only
import { createGateway, type ReplayPort } from '@katanaview/execution'
import {
  canon,
  createLedger,
  createMemoryPort,
  D,
  dec,
  messageText,
  type InstrumentInput,
  type Order,
  type Trade,
} from '@katanaview/ledger'
import { rulesFor, type Quote24h } from '@katanaview/market'
import { z } from 'zod'
import { parseRef, toInstrument } from '../exchanges/ashare/symbols.ts'
import { createPaper } from '../trading/paper.ts'
import type { ReplayScope } from '../trading/venues.ts'

const strategies = ['weekly_top10', 'buffered_top10', 'risk_adjusted', 'downside', 'balanced'] as const
type Strategy = (typeof strategies)[number]
const codeSchema = z.string().regex(/^\d{6}\.(SH|SZ)$/)
const barSchema = z.object({
  prevClose: z.number().positive().finite(),
  open: z.number().positive().finite(),
  high: z.number().positive().finite(),
  low: z.number().positive().finite(),
  close: z.number().positive().finite(),
  volume: z.number().positive().finite(),
})
const rankingSchema = z.array(codeSchema).length(100)
const inputSchema = z.object({
  universe: z.literal(100),
  model: z.object({
    checkpoint: z.string().min(1).max(200),
    trainEnd: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    valStart: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  }),
  excludedActions: z.array(codeSchema),
  anchors: z
    .array(
      z.object({
        anchor: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
        executionDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
        rankings: z.object({
          weekly_top10: rankingSchema,
          risk_adjusted: rankingSchema,
          downside: rankingSchema,
          balanced: rankingSchema,
        }),
        bars: z.record(codeSchema, barSchema),
      }),
    )
    .min(2),
})
export type HistoricalInput = z.infer<typeof inputSchema>

type Run = {
  strategy: Strategy
  signals: { anchor: string; execute: string; targets: string[] }[]
  orders: { at: string; symbol: string; side: 'buy' | 'sell'; qty: string; state: string; reason?: string }[]
  fills: { at: string; symbol: string; side: 'buy' | 'sell'; qty: string; price: string; fees: string }[]
  positions: { symbol: string; qty: string; close: string; value: string }[]
  cash: string
  equity: string
}

const refOf = (code: string) => `${code.slice(0, 6)}.${code.endsWith('.SH') ? 'XSHG' : 'XSHE'}`
const codeOf = (ref: string) => `${ref.slice(0, 6)}.${ref.endsWith('.XSHG') ? 'SH' : 'SZ'}`
const clockText = (time: number) => new Date(time).toISOString()
const noReplay: ReplayPort = {
  current: () => null,
  subscribe: () => () => {},
  fidelity: () => 'tick',
  tape: () => () => {},
  bars: () => () => {},
}

const validDay = (value: string) => {
  const time = Date.parse(`${value}T00:00:00Z`)
  return Number.isFinite(time) && new Date(time).toISOString().slice(0, 10) === value
}

function validate(raw: HistoricalInput): HistoricalInput {
  const input = inputSchema.parse(raw)
  const excluded = new Set(input.excludedActions)
  if (excluded.size !== input.excludedActions.length) throw new Error('duplicate corporate-action exclusion')
  let previous = ''
  let previousExecution = ''
  let universe: string[] | undefined
  for (const anchor of input.anchors) {
    if (
      !validDay(anchor.anchor) ||
      !validDay(anchor.executionDate) ||
      anchor.anchor <= previous ||
      anchor.anchor < previousExecution ||
      anchor.executionDate <= anchor.anchor
    )
      throw new Error('invalid historical timeline')
    previous = anchor.anchor
    previousExecution = anchor.executionDate
    const keys = Object.keys(anchor.bars).sort()
    if (keys.length !== 100 || keys.some((key) => !codeSchema.safeParse(key).success))
      throw new Error('invalid history universe')
    if (universe && keys.some((key, i) => key !== universe![i])) throw new Error('history universe changed')
    universe = keys
    for (const ranking of Object.values(anchor.rankings)) {
      if (new Set(ranking).size !== 100 || [...ranking].sort().some((key, i) => key !== keys[i]))
        throw new Error('invalid prediction ranking')
    }
    for (const bar of Object.values(anchor.bars))
      if (bar.high < Math.max(bar.open, bar.low, bar.close) || bar.low > Math.min(bar.open, bar.high, bar.close))
        throw new Error('invalid historical bar')
  }
  if (input.excludedActions.some((code) => !universe!.includes(code)))
    throw new Error('unknown corporate-action exclusion')
  return input
}

async function simulate(input: HistoricalInput, strategy: Strategy): Promise<Run> {
  let now = Date.parse(`${input.anchors[0].executionDate}T09:30:00+08:00`)
  let seq = 0
  const quotes = new Map<string, Quote24h>()
  const subscribers = new Map<string, Set<(batch: Map<string, Quote24h>) => void>>()
  const scope = {
    clock: { now: () => now, every: () => () => {} },
    sources: { list: () => [{ id: 'history', venues: ['XSHG', 'XSHE'] }] },
    resolve: () => ({
      subscribeQuotes: (refs: string[], push: (batch: Map<string, Quote24h>) => void) => {
        for (const ref of refs) {
          const listeners = subscribers.get(ref) ?? new Set()
          listeners.add(push)
          subscribers.set(ref, listeners)
          const quote = quotes.get(ref)
          if (quote) push(new Map([[ref, quote]]))
        }
        return () => {
          for (const ref of refs) subscribers.get(ref)?.delete(push)
        }
      },
    }),
  } as unknown as ReplayScope
  const publish = (ref: string, last: number, prevClose: number) => {
    const quote = { last, prevClose } as Quote24h
    quotes.set(ref, quote)
    for (const push of subscribers.get(ref) ?? []) push(new Map([[ref, quote]]))
  }
  const ledger = createLedger({ open: () => Promise.resolve(createMemoryPort()), now: () => now })
  await ledger.ready
  const memory = new Map<string, string>()
  const gateway = createGateway({
    ledger,
    storage: { getItem: (key) => memory.get(key) ?? null, setItem: (key, value) => void memory.set(key, value) },
    replay: noReplay,
    paper: createPaper(scope, ['history'], () => false),
    specFor: (ref): InstrumentInput | null => {
      const symbol = parseRef(ref)
      const instrument = symbol ? toInstrument(symbol, '') : null
      return instrument
        ? {
            ref,
            kind: 'stock',
            base: instrument.code,
            quote: 'CNY',
            tickSize: String(instrument.tickSize),
            contractSize: '1',
            qtyStep: '0',
          }
        : null
    },
    wallNow: () => now,
    riskPollMs: 0,
  })
  try {
    const account = gateway.openPaperAccount({ name: `KiT ${strategy}`, market: 'ashare', initialCash: '1000000' })
    if (!account.ok || !account.id) throw new Error('cannot open isolated paper account')
    const id = account.id
    const signals: Run['signals'] = []
    const refused: Run['orders'] = []
    const excluded = new Set(input.excludedActions)
    const positions = () => ledger.derive().positions(id)
    const cash = () =>
      positions().reduce(
        (value, pos) => value.minus(dec(pos.qty).times(dec(pos.avgPrice ?? '0'))),
        dec(ledger.derive().summary(id)!.balance),
      )
    for (const step of input.anchors) {
      now = Date.parse(`${step.executionDate}T09:30:00+08:00`)
      const ranking = (strategy === 'buffered_top10' ? step.rankings.weekly_top10 : step.rankings[strategy]).filter(
        (code) => !excluded.has(code),
      )
      const held = new Set(
        positions()
          .filter((p) => dec(p.qty).gt(0))
          .map((p) => codeOf(p.instrument)),
      )
      const kept =
        strategy === 'buffered_top10'
          ? ranking
              .slice(0, 30)
              .filter((code) => held.has(code))
              .slice(0, 10)
          : []
      const selected = new Set([...kept, ...ranking.filter((code) => !kept.includes(code)).slice(0, 10 - kept.length)])
      const targets = ranking.filter((code) => selected.has(code))
      signals.push({ anchor: step.anchor, execute: step.executionDate, targets })
      const heldRows = positions()
      const total = heldRows.reduce(
        (value, pos) => value.plus(dec(pos.qty).times(dec(String(step.bars[codeOf(pos.instrument)].prevClose)))),
        cash(),
      )
      const desired = new Map<string, number>()
      for (const code of targets) {
        const ref = refOf(code)
        const parsed = parseRef(ref)!
        const instrument = toInstrument(parsed, '')!
        const rules = rulesFor(instrument, now)
        if (!rules) throw new Error(`missing stock rules for ${code}`)
        const size = total.div(10).div(step.bars[code].prevClose)
        const qty = size.div(rules.lot.step).integerValue(D.ROUND_DOWN).times(rules.lot.step).toNumber()
        if (qty < rules.lot.min)
          refused.push({
            at: clockText(now),
            symbol: code,
            side: 'buy',
            qty: String(qty),
            state: 'skipped',
            reason: 'lot_below_minimum',
          })
        desired.set(code, qty >= rules.lot.min ? qty : 0)
      }
      const existing = new Map(heldRows.map((pos) => [codeOf(pos.instrument), Number(pos.qty)]))
      const all = new Set([...existing.keys(), ...targets])
      const deltas = [...all].map((code) => ({ code, qty: (desired.get(code) ?? 0) - (existing.get(code) ?? 0) }))
      for (const side of ['sell', 'buy'] as const) {
        for (const delta of deltas.filter((item) => (side === 'sell' ? item.qty < 0 : item.qty > 0))) {
          const bar = step.bars[delta.code]
          const ref = refOf(delta.code)
          const parsed = parseRef(ref)!
          const info = toInstrument(parsed, '')!
          const rules = rulesFor(info, now)!
          const slipPrice = dec(String(bar.open))
            .times(side === 'buy' ? '1.001' : '0.999')
            .decimalPlaces(2, side === 'buy' ? D.ROUND_CEIL : D.ROUND_FLOOR)
            .toNumber()
          if (slipPrice <= 0) {
            refused.push({
              at: clockText(now),
              symbol: delta.code,
              side,
              qty: String(Math.abs(delta.qty)),
              state: 'skipped',
              reason: 'invalid_simulated_price',
            })
            continue
          }
          let qty = Math.abs(delta.qty)
          if (side === 'buy') {
            const affordable = cash()
              .minus(5)
              .div(dec(String(slipPrice)).times('1.00026'))
              .div(rules.lot.step)
              .integerValue(D.ROUND_DOWN)
              .times(rules.lot.step)
            qty = Math.min(qty, Math.max(0, affordable.toNumber()))
            if (qty < rules.lot.min) {
              refused.push({
                at: clockText(now),
                symbol: delta.code,
                side,
                qty: String(Math.abs(delta.qty)),
                state: 'skipped',
                reason: 'insufficient_cash',
              })
              continue
            }
          }
          publish(ref, slipPrice, bar.prevClose)
          const result = gateway.place(
            { account: id, instrument: ref, side, type: 'market', qty: String(qty) },
            'engine',
            {
              instance: strategy,
              state: 'running',
              limits: { maxPosition: '100000000', maxOrderNotional: '1000000000' },
              clientOrderId: `${strategy}-${++seq}`,
            },
          )
          if (!result.ok) {
            refused.push({
              at: clockText(now),
              symbol: delta.code,
              side,
              qty: String(qty),
              state: 'rejected',
              reason: messageText(result.message),
            })
            continue
          }
          now += 1
          publish(ref, slipPrice, bar.prevClose)
          if (result.id) {
            const order = (ledger.queryAll({ kind: 'orders', account: id }) as Order[]).find(
              (item) => item.id === result.id,
            )
            if (order && (order.state === 'working' || order.state === 'partial')) {
              const canceled = gateway.cancel(order.id, 'ui')
              if (!canceled.ok) throw new Error('无法撤销历史模拟挂单')
            }
          }
        }
      }
    }
    const last = input.anchors.at(-1)!
    const finalPositions = positions()
      .filter((pos) => !dec(pos.qty).isZero())
      .map((pos) => {
        const symbol = codeOf(pos.instrument)
        const close = String(last.bars[symbol].close)
        return { symbol, qty: pos.qty, close, value: canon(dec(pos.qty).times(dec(close))) }
      })
    const available = cash()
    const equity = finalPositions.reduce((value, pos) => value.plus(dec(pos.value)), available)
    const orders = (ledger.queryAll({ kind: 'orders', account: id }) as Order[]).map((order) => ({
      at: clockText(order.createdAt),
      symbol: codeOf(order.instrument),
      side: order.side,
      qty: order.qty,
      state: order.state,
      ...(order.comment ? { reason: order.comment } : {}),
    }))
    const fills = (ledger.queryAll({ kind: 'trades', account: id }) as Trade[])
      .filter((trade) => trade.kind === 'fill')
      .map((trade) => ({
        at: clockText(trade.time),
        symbol: codeOf(trade.instrument),
        side: trade.side,
        qty: trade.qty,
        price: trade.price,
        fees: canon(trade.fees.reduce((value, fee) => value.plus(dec(fee.amount)), new D(0))),
      }))
    await ledger.flush()
    return {
      strategy,
      signals,
      orders: [...orders, ...refused].sort((a, b) => a.at.localeCompare(b.at)),
      fills,
      positions: finalPositions,
      cash: canon(available),
      equity: canon(equity),
    }
  } finally {
    gateway.dispose()
    ledger.close()
  }
}

export async function runAshareHistory(raw: HistoricalInput) {
  const input = validate(raw)
  const runs: Run[] = []
  for (const strategy of strategies) runs.push(await simulate(input, strategy))
  return {
    start: input.anchors[0].anchor,
    end: input.anchors.at(-1)!.executionDate,
    universe: input.universe,
    excludedActions: input.excludedActions,
    assumptions: [
      input.anchors[0].anchor <= input.model.trainEnd
        ? /*i18n*/ {
            id: 'kit.history.training',
            message:
              '事后历史演示：{checkpoint} 元数据声明训练截止 {trainEnd}；首个锚点处于所报训练期内，信号的历史可用时间未证实。',
            values: { checkpoint: input.model.checkpoint, trainEnd: input.model.trainEnd },
          }
        : /*i18n*/ {
            id: 'kit.history.unverified',
            message: '事后历史演示：{checkpoint} 元数据声明训练截止 {trainEnd}；样本外资格和信号的历史可用时间未核实。',
            values: { checkpoint: input.model.checkpoint, trainEnd: input.model.trainEnd },
          },
      /*i18n*/ {
        id: 'kit.history.universe',
        message: '固定 100 股样本池，并非当时全市场或官网历史持仓；每项独立 100 万元模拟资金。',
      },
      /*i18n*/ {
        id: 'kit.history.price',
        message:
          '以锚点收盘信息为信号输入；用下一交易日日 K 开盘价加减单边 10bp 并分向取整作为模拟报价，假设下单后的合成事件可同价成交，不是真实逐笔。',
      },
      /*i18n*/ {
        id: 'kit.history.limitations',
        message: '历史 ST、上市状态及官方涨跌停参考价未核实；代码规则以普通股及前收近似，不保证真实可成交。',
      },
      /*i18n*/ {
        id: 'kit.history.actions',
        message: '排除区间内出现股本变动或除权除息记录的股票；按实际持仓执行缓冲和再平衡。',
      },
      /*i18n*/ {
        id: 'kit.history.fees',
        message: '费率：佣金万 2.5、每笔最低 5 元，双边过户费十万分之一，卖出印花税万分之五。',
      },
      /*i18n*/ {
        id: 'kit.history.adjustment',
        message: '预测使用模型复权口径，模拟成交与现金使用通达信非复权日线；预测不是官网成交或实盘收益。',
      },
      /*i18n*/ {
        id: 'kit.history.forecast',
        message:
          '本次运行使用已保存在本机的 KiT 历史预测，不重新调用模型；原推理脚本要求未来 20 根数据可用，存在事后筛选。',
      },
      /*i18n*/ {
        id: 'kit.history.memory',
        message: '五个账户各自仅在内存中计算；页面刷新可查看当前结果，服务重启后须重新运行，不连接真实账户。',
      },
    ],
    runs,
  }
}
