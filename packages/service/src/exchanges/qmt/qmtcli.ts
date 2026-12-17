// SPDX-License-Identifier: AGPL-3.0-only
// 经 qmtcli（2233admin/qmtcli，MIT）读大 QMT 账户：`qmtcli account asset|positions|orders|trades`，走 QMT 客户端里的策略桥，只读。
// 字段照 qmtcli 的 bridge/daqmt_server.py（_position_to_dict / _order_to_dict / _trade_to_dict / AssetHandler），换成本目录 protocol.ts 的形状，
// 后面的对账、台账回报沿用 mapping.ts。

import { execFile } from 'node:child_process'
import type { BridgeAsset, BridgeOrder, BridgePosition, BridgeSnapshot, BridgeTrade } from './protocol.ts'

export type RunQmtcli = (argv: readonly string[], timeoutMs: number) => Promise<string>

export class QmtcliError extends Error {
  readonly kind: 'spawn' | 'bridge' | 'format'
  constructor(kind: 'spawn' | 'bridge' | 'format', message: string) {
    super(message)
    this.name = 'QmtcliError'
    this.kind = kind
  }
}

/** 命令按空白切开，不经 shell：`qmtcli`、`uv run qmtcli`、`C:\tools\qmtcli.exe` 都行。 */
export function splitCommand(command: string): string[] {
  return command.trim().split(/\s+/).filter(Boolean)
}

export const runQmtcli: RunQmtcli = (argv, timeoutMs) =>
  new Promise((resolve, reject) => {
    const [file, ...args] = argv
    if (!file) return reject(new QmtcliError('spawn', 'empty command'))
    execFile(
      file,
      args,
      { timeout: timeoutMs, windowsHide: true, encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 },
      (error, stdout) => {
        // qmtcli 失败时退出码 1，stdout 仍是 {ok:false,error}：有输出就交给解析去报
        if (error && !stdout) return reject(new QmtcliError('spawn', error.message))
        resolve(stdout)
      },
    )
  })

const SHANGHAI_DAY = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Shanghai' })

/** QMT 的时间串：HHMMSS（当天）、YYYYMMDDHHMMSS，或带分隔符的同样内容；按北京时间。认不出用 fallback。 */
export function qmtTime(raw: unknown, fallback: number): number {
  const digits = String(raw ?? '').replace(/\D/g, '')
  let day: string
  let clock: string
  if (digits.length === 6) {
    day = SHANGHAI_DAY.format(fallback).replaceAll('-', '')
    clock = digits
  } else if (digits.length === 14) {
    day = digits.slice(0, 8)
    clock = digits.slice(8)
  } else return fallback
  const iso = `${day.slice(0, 4)}-${day.slice(4, 6)}-${day.slice(6, 8)}T${clock.slice(0, 2)}:${clock.slice(2, 4)}:${clock.slice(4, 6)}+08:00`
  const ms = Date.parse(iso)
  return Number.isFinite(ms) ? ms : fallback
}

const STATUS: Record<number, BridgeOrder['status']> = {
  48: 'working',
  49: 'working',
  50: 'working',
  51: 'cancelling',
  52: 'cancelling',
  53: 'canceled',
  54: 'canceled',
  55: 'partial',
  56: 'filled',
  57: 'rejected',
}

const dec = (value: unknown): string => {
  const n = Number(value)
  return Number.isFinite(n) ? String(Number(n.toFixed(4))) : '0'
}
const int = (value: unknown): number => {
  const n = Number(value)
  return Number.isFinite(n) ? Math.trunc(n) : 0
}
const side = (value: unknown): BridgeOrder['side'] => (value === 'buy' || value === 'sell' ? value : 'unknown')
const record = (value: unknown): Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : {}
const codeOf = (row: Record<string, unknown>, exchangeKey: string): string => {
  const code = String(row.code ?? '')
  if (code.includes('.')) return code
  const exchange = String(row[exchangeKey] ?? '')
  return exchange ? `${code}.${exchange}` : code
}

export function parseEnvelope(stdout: string, what: string): unknown {
  const line = stdout.trim().split(/\r?\n/).at(-1) ?? ''
  let body: unknown
  try {
    body = JSON.parse(line)
  } catch {
    throw new QmtcliError('format', `qmtcli account ${what} 的输出不是 JSON`)
  }
  const env = record(body)
  if (env.ok !== true) throw new QmtcliError('bridge', String(env.error ?? `qmtcli account ${what} 失败`))
  return env.data
}

export type QmtcliAccount = { account: string; snapshot: BridgeSnapshot }

export type QmtcliReader = { read(): Promise<QmtcliAccount> }

export function createQmtcliReader(options: {
  command: string
  run?: RunQmtcli
  timeoutMs?: number
  now?: () => number
}): QmtcliReader {
  const base = splitCommand(options.command)
  const run = options.run ?? runQmtcli
  const timeoutMs = options.timeoutMs ?? 15_000
  const now = options.now ?? Date.now
  const ask = async (what: string) => parseEnvelope(await run([...base, 'account', what], timeoutMs), what)

  return {
    async read() {
      const [assetData, positionData, orderData, tradeData] = await Promise.all(
        ['asset', 'positions', 'orders', 'trades'].map(ask),
      )
      const at = now()
      const assetRow = record(assetData)
      const account = String(assetRow.account_id ?? '')
      if (!account) throw new QmtcliError('format', 'qmtcli account asset 没有 account_id')

      const positions: BridgePosition[] = Object.values(record(positionData))
        .map(record)
        .filter((row) => int(row.volume) > 0)
        .map((row) => ({
          code: codeOf(row, 'exchange_id'),
          volume: int(row.volume),
          can_use: int(row.can_use_volume),
          avg_price: dec(row.open_price),
          market_value: dec(row.market_value),
        }))

      const trades: BridgeTrade[] = (
        Array.isArray(record(tradeData).trades) ? (record(tradeData).trades as unknown[]) : []
      )
        .map(record)
        .map((row) => ({
          trade_id: String(row.trade_id ?? ''),
          order_id: String(row.order_id ?? ''),
          sysid: String(row.order_id ?? ''),
          code: codeOf(row, 'exchange'),
          side: side(row.direction),
          qty: int(row.volume),
          price: dec(row.price),
          amount: dec(row.amount),
          remark: String(row.user_order_id ?? ''),
          strategy_name: '',
          time: qmtTime(row.trade_time, at),
        }))

      // 委托没有成交均价：按这张单的成交回报算（金额和 ÷ 数量和）
      const fills = new Map<string, { qty: number; amount: number }>()
      for (const trade of trades) {
        const sum = fills.get(trade.order_id) ?? { qty: 0, amount: 0 }
        sum.qty += trade.qty
        sum.amount += Number(trade.amount) || Number(trade.price) * trade.qty
        fills.set(trade.order_id, sum)
      }

      const orders: BridgeOrder[] = (
        Array.isArray(record(orderData).orders) ? (record(orderData).orders as unknown[]) : []
      )
        .map(record)
        .map((row) => {
          const id = String(row.order_id ?? '')
          const fill = fills.get(id)
          const code = int(row.status)
          return {
            order_id: id,
            sysid: id,
            code: codeOf(row, 'exchange_id'),
            side: side(row.direction),
            qty: int(row.volume),
            price: dec(row.price),
            traded: int(row.filled_volume),
            avg_price: fill && fill.qty > 0 ? dec(fill.amount / fill.qty) : '0',
            status: STATUS[code] ?? 'unknown',
            status_code: code,
            status_msg: String(row.status_name ?? ''),
            remark: String(row.user_order_id ?? ''),
            strategy_name: '',
            time: qmtTime(row.order_time, at),
          }
        })

      const marketValue = positions.reduce((sum, item) => sum + Number(item.market_value), 0)
      const asset: BridgeAsset = {
        cash: dec(assetRow.cash),
        // 策略桥只给可用资金和总资产，不给冻结：记 0，不拿差额去猜
        frozen: '0',
        market_value: dec(marketValue),
        total: dec(assetRow.total_asset),
      }
      return { account, snapshot: { type: 'snapshot', id: 0, time: at, asset, positions, orders, trades } }
    },
  }
}
