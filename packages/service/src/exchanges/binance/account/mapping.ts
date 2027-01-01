// SPDX-License-Identifier: AGPL-3.0-only
// 币安账户的原始数据换成共用的样子（wire/account.ts）：委托、成交、持仓、余额。数量本来就是基础币，不用换算。
import type { ReportedCashflow } from '@katanaview/execution'
import { canon, parseDec } from '@katanaview/ledger'
import type { AccountBalance, AccountFill, AccountOrder, AccountPosition } from '@katanaview/market/wire/account'
import { parseRef, refOf, type BinanceProduct } from '../symbols.ts'

export type SpotOrderRaw = {
  symbol: string
  orderId: number
  orderListId?: number
  clientOrderId: string
  price: string
  origQty: string
  executedQty: string
  cummulativeQuoteQty: string
  status: string
  timeInForce: string
  type: string
  side: string
  stopPrice?: string
  time: number
  updateTime: number
}
export type PerpOrderRaw = {
  symbol: string
  orderId: number
  clientOrderId: string
  price: string
  avgPrice: string
  origQty: string
  executedQty: string
  status: string
  timeInForce: string
  type: string
  origType?: string
  side: string
  positionSide: string
  reduceOnly?: boolean
  closePosition?: boolean
  stopPrice?: string
  time: number
  updateTime: number
}
export type AlgoRaw = {
  algoId: number
  clientAlgoId: string
  orderType: string
  symbol: string
  side: string
  positionSide: string
  quantity: string
  algoStatus: string
  triggerPrice?: string
  price?: string
  reduceOnly?: boolean
  closePosition?: boolean
  createTime: number
  updateTime: number
  /** 触发以后下出来的那张的委托号；没触发是空的或 0。 */
  actualOrderId?: string | number
}
export type SpotTradeRaw = {
  symbol: string
  id: number
  orderId: number
  price: string
  qty: string
  commission?: string
  commissionAsset?: string
  time: number
  isBuyer: boolean
  isMaker: boolean
}
export type PerpTradeRaw = {
  symbol: string
  id: number
  orderId: number
  price: string
  qty: string
  commission?: string
  commissionAsset?: string
  time: number
  side: string
  maker: boolean
}
export type SpotAccountRaw = {
  uid?: number
  canTrade?: boolean
  balances: { asset: string; free: string; locked: string }[]
}
export type PerpAccountRaw = {
  totalMarginBalance: string
  assets: {
    asset: string
    walletBalance: string
    unrealizedProfit: string
    marginBalance: string
    initialMargin: string
    availableBalance: string
    crossWalletBalance: string
    crossUnPnl: string
    updateTime?: number
  }[]
}
export type PerpPositionRaw = {
  symbol: string
  positionSide: string
  positionAmt: string
  entryPrice: string
  markPrice: string
  unRealizedProfit: string
  liquidationPrice: string
  isolatedMargin: string
  isolatedWallet: string
  marginAsset: string
  initialMargin: string
  maintMargin: string
  updateTime: number
}
export type SymbolConfigRaw = { symbol: string; marginType: string; leverage: number }

export const sideOf = (side: string): 'buy' | 'sell' => (side === 'SELL' ? 'sell' : 'buy')

/** 现货和合约的代码、成交号会重，加上 -PERP 分开。 */
export const instIdOf = (product: BinanceProduct, symbol: string) => (product === 'perp' ? `${symbol}-PERP` : symbol)
/** 品种 id；交割合约这类目录里没有的是 null，不猜。 */
export function refFrom(product: BinanceProduct, symbol: string): string | null {
  const ref = refOf(product, symbol)
  const parsed = parseRef(ref)
  return parsed?.product === product && parsed.symbol === symbol ? ref : null
}
/** 委托号在币安只在一个品种里唯一，台账里一个账户一套，所以带上品种。 */
export const orderIdOf = (product: BinanceProduct, symbol: string, id: number | string) =>
  `${instIdOf(product, symbol)}/${id}`
export const rawIdOf = (id: string) => id.slice(id.lastIndexOf('/') + 1)

const positive = (value: string | undefined) => (Number(value) > 0 ? Number(value) : null)

const STATES: Readonly<Record<string, string>> = {
  NEW: 'live',
  PENDING_NEW: 'live',
  PENDING_CANCEL: 'live',
  PARTIALLY_FILLED: 'partially_filled',
  FILLED: 'filled',
}
/** 认不得的终态（EXPIRED、EXPIRED_IN_MATCH、REJECTED……）按撤销记。 */
export const stateOf = (status: string) => STATES[status] ?? 'canceled'

const CONDITIONAL = new Set([
  'STOP',
  'STOP_MARKET',
  'TAKE_PROFIT',
  'TAKE_PROFIT_MARKET',
  'TRAILING_STOP_MARKET',
  'STOP_LOSS',
  'STOP_LOSS_LIMIT',
  'TAKE_PROFIT_LIMIT',
])
/** 触发了才下的那几种。合约里 origType 是它、type 是触发后的。 */
export const isConditional = (type: string | undefined) => type !== undefined && CONDITIONAL.has(type)

function kindOf(type: string, tif: string): string {
  if (type === 'LIMIT_MAKER' || tif === 'GTX') return 'post_only'
  if (type.includes('MARKET') || type === 'STOP_LOSS') return 'market'
  return tif === 'IOC' ? 'ioc' : tif === 'FOK' ? 'fok' : 'limit'
}

/** 我们下的单的客户端号（client-order-id.ts 算的 k 开头、只有字母数字；改过的带 -序号）。 */
export const isOurs = (clientId: string) => /^k[A-Za-z0-9]{8,31}$/.test(clientId)

type Common = {
  product: BinanceProduct
  symbol: string
  id: number | string
  clientId: string
  side: string
  type: string
  tif: string
  status: string
  price: string
  qty: string
  filled: string
  avgPrice: number | null
  reduceOnly?: boolean
  createdAt: number
  updatedAt: number
}
export const orderOf = (raw: Common): AccountOrder => ({
  id: orderIdOf(raw.product, raw.symbol, raw.id),
  clientId: raw.clientId,
  instId: instIdOf(raw.product, raw.symbol),
  ref: refFrom(raw.product, raw.symbol),
  side: sideOf(raw.side),
  kind: kindOf(raw.type, raw.tif),
  state: stateOf(raw.status),
  price: positive(raw.price),
  size: Number(raw.qty),
  filled: Number(raw.filled),
  avgFillPrice: raw.avgPrice,
  tag: '',
  external: !isOurs(raw.clientId),
  ...(raw.reduceOnly ? { reduceOnly: true } : {}),
  createdAt: raw.createdAt,
  updatedAt: raw.updatedAt,
})

export const averageOf = (quote: string, filled: string) =>
  Number(filled) > 0 && Number(quote) > 0 ? Number(quote) / Number(filled) : null

export const spotOrder = (raw: SpotOrderRaw, clientId: string): AccountOrder =>
  orderOf({
    product: 'spot',
    symbol: raw.symbol,
    id: raw.orderId,
    clientId,
    side: raw.side,
    type: raw.type,
    tif: raw.timeInForce,
    status: raw.status,
    price: raw.price,
    qty: raw.origQty,
    filled: raw.executedQty,
    avgPrice: averageOf(raw.cummulativeQuoteQty, raw.executedQty),
    createdAt: raw.time,
    updatedAt: raw.updateTime,
  })
export const perpOrder = (raw: PerpOrderRaw, clientId: string): AccountOrder =>
  orderOf({
    product: 'perp',
    symbol: raw.symbol,
    id: raw.orderId,
    clientId,
    side: raw.side,
    type: raw.type,
    tif: raw.timeInForce,
    status: raw.status,
    price: raw.price,
    qty: raw.origQty,
    filled: raw.executedQty,
    avgPrice: positive(raw.avgPrice),
    reduceOnly: raw.reduceOnly === true || raw.closePosition === true,
    createdAt: raw.time,
    updatedAt: raw.updateTime,
  })

/** GET /fapi/v1/income（incomeType=FUNDING_FEE）的一行（币安 U 本位合约文档）。 */
export type FundingIncomeRaw = {
  symbol: string
  incomeType: string
  income: string
  asset: string
  time: number
  tranId: number | string
}

export function reportedFundingIncome(raw: FundingIncomeRaw): ReportedCashflow | null {
  if (raw.incomeType !== 'FUNDING_FEE') return null
  const instrument = refFrom('perp', raw.symbol)
  const currency = raw.asset?.trim()
  const tranId = raw.tranId === undefined || raw.tranId === null ? '' : String(raw.tranId).trim()
  const amount = parseDec(raw.income)
  if (
    !instrument ||
    !currency ||
    !tranId ||
    !amount ||
    amount.isZero() ||
    !Number.isSafeInteger(raw.time) ||
    raw.time <= 0
  )
    return null
  return {
    dedupeKey: `binance:income:${tranId}`,
    time: raw.time,
    kind: 'funding',
    currency,
    amount: canon(amount),
    instrument,
  }
}

/** 币安现货充值历史接口的一行（Wallet REST API 文档）。 */
export type DepositHistoryRaw = {
  id?: string
  amount: string
  coin: string
  /** 0=pending, 1=success, 2=rejected, 6=credited but cannot withdraw（均已入账现货钱包）, 7=Wrong Deposit, 8=Waiting User Confirm。 */
  status: number
  insertTime?: number
  completeTime?: number
  /** 0=现货钱包，1=资金钱包；交易账户边界仅包含现货（及已开通的 U 本位合约），资金钱包充提不计入。 */
  walletType?: number
}

/** 币安现货提现历史接口的一行（Wallet REST API 文档）。 */
export type WithdrawHistoryRaw = {
  id: string
  amount: string
  transactionFee?: string
  coin: string
  /** 0=Email Sent, 1=Cancelled, 2=Awaiting Approval, 3=Rejected, 4=Processing, 5=Failure, 6=Completed。 */
  status: number
  applyTime?: string
  completeTime?: string
  walletType?: number
}

/** 币安万向划转历史接口的一行（Wallet REST API 文档）。 */
export type UniversalTransferRaw = {
  asset: string
  amount: string
  type: string
  status: string
  tranId: number | string
  timestamp: number
}

/** 仍在途（未到达终态）的币安充提或万向划转，用于钉住水位并跟踪至完成 / 取消 / 失败。 */
export type PendingBinanceTransfer = {
  key: string
  kind: 'deposit' | 'withdraw' | 'transfer'
  submittedAt: number
}

/** 解析币安提现记录里的 UTC 时间串（'YYYY-MM-DD HH:mm:ss'）或毫秒数。 */
export function parseBinanceUtcTime(value: string | number | undefined): number | null {
  if (typeof value === 'number') return Number.isSafeInteger(value) && value > 0 ? value : null
  if (typeof value !== 'string') return null
  const trimmed = value.trim()
  if (!trimmed) return null
  if (/^\d+$/.test(trimmed)) {
    const ms = Number(trimmed)
    return Number.isSafeInteger(ms) && ms > 0 ? ms : null
  }
  const normalized = trimmed.includes('T') ? trimmed : trimmed.replace(' ', 'T')
  const withZone = /[zZ]|[+-]\d{2}:?\d{2}$/.test(normalized) ? normalized : `${normalized}Z`
  const ms = Date.parse(withZone)
  return Number.isSafeInteger(ms) && ms > 0 ? ms : null
}

/** 币安现货充值转台账转入流水（按 id 去重）。 */
export function reportedBinanceDeposit(raw: DepositHistoryRaw): ReportedCashflow | null {
  if (raw.status !== 1 && raw.status !== 6) return null
  if (raw.walletType !== undefined && raw.walletType !== 0) return null
  const id = raw.id?.trim()
  const currency = raw.coin?.trim()
  const amount = parseDec(raw.amount)
  const time = raw.completeTime && raw.completeTime > 0 ? raw.completeTime : raw.insertTime
  if (
    !id ||
    !currency ||
    !amount ||
    !amount.gt(0) ||
    typeof time !== 'number' ||
    !Number.isSafeInteger(time) ||
    time <= 0
  )
    return null
  return {
    dedupeKey: `binance:deposit:${id}`,
    time,
    kind: 'deposit',
    currency,
    amount: canon(amount),
    instrument: null,
  }
}

/** 币安现货充值若尚未到达终态（非 1=success / 2=rejected / 6=credited / 7=Wrong Deposit），返回其提交时间以持续跟踪。 */
export function pendingBinanceDeposit(raw: DepositHistoryRaw): PendingBinanceTransfer | null {
  if (raw.walletType !== undefined && raw.walletType !== 0) return null
  if (raw.status === 1 || raw.status === 2 || raw.status === 6 || raw.status === 7) return null
  const id = raw.id?.trim()
  const submittedAt = raw.insertTime
  if (!id || typeof submittedAt !== 'number' || !Number.isSafeInteger(submittedAt) || submittedAt <= 0) return null
  return { key: `binance:deposit:${id}`, kind: 'deposit', submittedAt }
}

/**
 * 币安现货提现转台账转出流水（按 id 去重）。
 * 币安提现接口的 amount 暂按从现货钱包扣出的总额处理（手续费 transactionFee 从 amount 内扣，不再额外加收；待核对实盘回包），
 * 台账按出账记负号（-amount）。
 */
export function reportedBinanceWithdraw(raw: WithdrawHistoryRaw): ReportedCashflow | null {
  if (raw.status !== 6) return null
  if (raw.walletType !== undefined && raw.walletType !== 0) return null
  const id = raw.id?.trim()
  const currency = raw.coin?.trim()
  const amount = parseDec(raw.amount)
  const time = parseBinanceUtcTime(raw.completeTime) ?? parseBinanceUtcTime(raw.applyTime)
  if (!id || !currency || !amount || !amount.gt(0) || time === null) return null
  return {
    dedupeKey: `binance:withdraw:${id}`,
    time,
    kind: 'withdraw',
    currency,
    amount: canon(amount.negated()),
    instrument: null,
  }
}

/** 币安现货提现若尚未到达终态（非 1=Cancelled / 3=Rejected / 5=Failure / 6=Completed），返回其申请时间以持续跟踪。 */
export function pendingBinanceWithdraw(raw: WithdrawHistoryRaw): PendingBinanceTransfer | null {
  if (raw.walletType !== undefined && raw.walletType !== 0) return null
  if (raw.status === 1 || raw.status === 3 || raw.status === 5 || raw.status === 6) return null
  const id = raw.id?.trim()
  const submittedAt = parseBinanceUtcTime(raw.applyTime)
  if (!id || submittedAt === null) return null
  return { key: `binance:withdraw:${id}`, kind: 'withdraw', submittedAt }
}

/**
 * 按当前账户边界（现货 + 已开通时的 U 本位合约）返回需要查询的跨边界万向划转类型及方向：
 * - hasPerp=true：边界为 {MAIN, UMFUTURE}，排除 MAIN_UMFUTURE / UMFUTURE_MAIN（内部互转）；
 * - hasPerp=false：边界仅 {MAIN}，把 UMFUTURE_MAIN / MAIN_UMFUTURE 也算跨边界划转。
 */
export function binanceTransferTypes(hasPerp: boolean): readonly { type: string; kind: 'deposit' | 'withdraw' }[] {
  const spotBoundary: { type: string; kind: 'deposit' | 'withdraw' }[] = [
    { type: 'FUNDING_MAIN', kind: 'deposit' },
    { type: 'MAIN_FUNDING', kind: 'withdraw' },
    { type: 'MARGIN_MAIN', kind: 'deposit' },
    { type: 'MAIN_MARGIN', kind: 'withdraw' },
    { type: 'CMFUTURE_MAIN', kind: 'deposit' },
    { type: 'MAIN_CMFUTURE', kind: 'withdraw' },
    { type: 'OPTION_MAIN', kind: 'deposit' },
    { type: 'MAIN_OPTION', kind: 'withdraw' },
    { type: 'PORTFOLIO_MARGIN_MAIN', kind: 'deposit' },
    { type: 'MAIN_PORTFOLIO_MARGIN', kind: 'withdraw' },
  ]
  if (!hasPerp)
    return [...spotBoundary, { type: 'UMFUTURE_MAIN', kind: 'deposit' }, { type: 'MAIN_UMFUTURE', kind: 'withdraw' }]
  return [
    ...spotBoundary,
    { type: 'FUNDING_UMFUTURE', kind: 'deposit' },
    { type: 'UMFUTURE_FUNDING', kind: 'withdraw' },
    { type: 'MARGIN_UMFUTURE', kind: 'deposit' },
    { type: 'UMFUTURE_MARGIN', kind: 'withdraw' },
    { type: 'OPTION_UMFUTURE', kind: 'deposit' },
    { type: 'UMFUTURE_OPTION', kind: 'withdraw' },
  ]
}

/** 币安万向划转转台账转入转出流水（按 tranId 去重，只记 CONFIRMED）。 */
export function reportedBinanceTransfer(
  raw: UniversalTransferRaw,
  kind: 'deposit' | 'withdraw',
): ReportedCashflow | null {
  if (raw.status !== 'CONFIRMED') return null
  const tranId = raw.tranId === undefined || raw.tranId === null ? '' : String(raw.tranId).trim()
  const currency = raw.asset?.trim()
  const amount = parseDec(raw.amount)
  if (!tranId || !currency || !amount || !amount.gt(0) || !Number.isSafeInteger(raw.timestamp) || raw.timestamp <= 0)
    return null
  return {
    dedupeKey: `binance:transfer:${tranId}`,
    time: raw.timestamp,
    kind,
    currency,
    amount: canon(kind === 'deposit' ? amount : amount.negated()),
    instrument: null,
  }
}

/** 币安万向划转若处于 PENDING 状态，返回其提交时间以持续跟踪。 */
export function pendingBinanceTransfer(raw: UniversalTransferRaw): PendingBinanceTransfer | null {
  if (raw.status !== 'PENDING') return null
  const tranId = raw.tranId === undefined || raw.tranId === null ? '' : String(raw.tranId).trim()
  if (!tranId || !Number.isSafeInteger(raw.timestamp) || raw.timestamp <= 0) return null
  return { key: `binance:transfer:${tranId}`, kind: 'transfer', submittedAt: raw.timestamp }
}

export type FillRaw = {
  product: BinanceProduct
  symbol: string
  id: number
  orderId: number | string
  clientId: string
  side: string
  price: string
  qty: string
  commission?: string | null
  commissionAsset?: string | null
  maker: boolean
  external: boolean
  time: number
}
/** 币安的手续费是付出为正，共用的是付出为负。 */
export const fillOf = (raw: FillRaw): AccountFill => ({
  id: `${instIdOf(raw.product, raw.symbol)}:${raw.id}`,
  tradeId: String(raw.id),
  orderId: orderIdOf(raw.product, raw.symbol, raw.orderId),
  clientId: raw.clientId,
  instId: instIdOf(raw.product, raw.symbol),
  ref: refFrom(raw.product, raw.symbol),
  side: sideOf(raw.side),
  price: Number(raw.price),
  size: Number(raw.qty),
  fee: raw.commissionAsset && Number(raw.commission) ? -Number(raw.commission) : 0,
  feeCcy: raw.commissionAsset ?? '',
  liquidity: raw.maker ? 'maker' : 'taker',
  tag: '',
  external: raw.external,
  time: raw.time,
})

export function positionsOf(
  rows: readonly PerpPositionRaw[],
  account: PerpAccountRaw,
  configs: readonly SymbolConfigRaw[],
): AccountPosition[] {
  const configOf = new Map(configs.map((item) => [item.symbol, item]))
  const held = rows.filter((row) => Number(row.positionAmt) !== 0)
  const isolated = (row: PerpPositionRaw) =>
    configOf.get(row.symbol)?.marginType === 'ISOLATED' || Number(row.isolatedWallet) > 0
  /** 保证金率：这份仓位的保证金是维持保证金的几倍，到 1 就强平。全仓的按保证金币种合着算。 */
  const ratioOf = (row: PerpPositionRaw): number | null => {
    if (isolated(row)) {
      const maintenance = Number(row.maintMargin)
      return maintenance > 0 ? (Number(row.isolatedWallet) + Number(row.unRealizedProfit)) / maintenance : null
    }
    const same = held.filter((item) => !isolated(item) && item.marginAsset === row.marginAsset)
    const maintenance = same.reduce((sum, item) => sum + Number(item.maintMargin), 0)
    const asset = account.assets.find((item) => item.asset === row.marginAsset)
    return asset && maintenance > 0 ? (Number(asset.crossWalletBalance) + Number(asset.crossUnPnl)) / maintenance : null
  }
  return held.map((row) => ({
    id: `${row.symbol}:${row.positionSide}`,
    instId: instIdOf('perp', row.symbol),
    ref: refFrom('perp', row.symbol),
    type: 'SWAP',
    qty: Number(row.positionAmt),
    avgPrice: positive(row.entryPrice),
    markPrice: positive(row.markPrice),
    unrealizedPnl: Number(row.unRealizedProfit),
    liquidationPrice: positive(row.liquidationPrice),
    leverage: configOf.get(row.symbol)?.leverage ?? null,
    marginRatio: ratioOf(row),
    margin: Number(isolated(row) ? row.isolatedMargin : row.initialMargin),
    marginMode: isolated(row) ? 'isolated' : 'cross',
    updatedAt: row.updateTime,
  }))
}

/**
 * 现货和合约两个钱包合成一份：同一个币种加在一起。合约的权益币安自己折好了美元；现货按最新价折，找不到价的按 0 折（数量照写）。
 */
export function balancesOf(
  spot: SpotAccountRaw,
  perp: PerpAccountRaw | null,
  prices: ReadonlyMap<string, number>,
  at: number,
): { equityUsd: number; balances: AccountBalance[] } {
  const usd = (asset: string): number =>
    asset === 'USDT'
      ? 1
      : (prices.get(`${asset}USDT`) ?? (prices.has(`USDT${asset}`) ? 1 / prices.get(`USDT${asset}`)! : 0))
  const rows = new Map<string, AccountBalance>()
  const add = (ccy: string, more: Partial<AccountBalance>) => {
    const row = rows.get(ccy) ?? {
      ccy,
      equity: 0,
      cash: 0,
      available: 0,
      frozen: 0,
      equityUsd: 0,
      unrealizedPnl: 0,
      updatedAt: at,
    }
    for (const key of ['equity', 'cash', 'available', 'frozen', 'unrealizedPnl'] as const) row[key] += more[key] ?? 0
    rows.set(ccy, row)
  }
  let spotUsd = 0
  for (const { asset, free, locked } of spot.balances) {
    const total = Number(free) + Number(locked)
    if (total === 0) continue
    spotUsd += total * usd(asset)
    add(asset, { equity: total, cash: total, available: Number(free), frozen: Number(locked) })
  }
  for (const item of perp?.assets ?? []) {
    if (Number(item.walletBalance) === 0 && Number(item.marginBalance) === 0) continue
    add(item.asset, {
      equity: Number(item.marginBalance),
      cash: Number(item.walletBalance),
      available: Number(item.availableBalance),
      frozen: Number(item.initialMargin),
      unrealizedPnl: Number(item.unrealizedProfit),
    })
  }
  const balances = [...rows.values()].map((row) => ({ ...row, equityUsd: row.equity * usd(row.ccy) }))
  return { equityUsd: spotUsd + Number(perp?.totalMarginBalance ?? 0), balances }
}
