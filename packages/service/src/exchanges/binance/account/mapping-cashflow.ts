// SPDX-License-Identifier: AGPL-3.0-only
// 币安现货充提与万向划转原始记录到台账流水的映射。
import type { ReportedCashflow } from '@katanaview/execution'
import { canon, parseDec } from '@katanaview/ledger'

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
