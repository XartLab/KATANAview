// SPDX-License-Identifier: AGPL-3.0-only
/* oxlint-disable katana-i18n/no-cjk-literal -- 下单撤单的失败原因写进委托备注与日志，是存档文字，不随界面语言变 */
// 经 qmtcli（2233admin/qmtcli，MIT）读大 QMT 账户：`qmtcli account asset|positions|orders|trades`，走 QMT 客户端里的策略桥；下单撤单见文件末尾。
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
  const digits = textOf(raw).replace(/\D/g, '')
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
// 协议字段转文字：空缺是 ''，数字与布尔照常转，对象写成 JSON（不留 [object Object]）。
const textOf = (value: unknown): string => {
  if (typeof value === 'string') return value
  if (typeof value === 'number' || typeof value === 'boolean' || typeof value === 'bigint') return String(value)
  if (typeof value === 'object' && value !== null) return JSON.stringify(value)
  return ''
}
const codeOf = (row: Record<string, unknown>, exchangeKey: string): string => {
  const code = textOf(row.code)
  if (code.includes('.')) return code
  const exchange = textOf(row[exchangeKey])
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
  if (env.ok !== true) throw new QmtcliError('bridge', textOf(env.error ?? `qmtcli account ${what} 失败`))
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
      const account = textOf(assetRow.account_id)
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
          trade_id: textOf(row.trade_id),
          order_id: textOf(row.order_id),
          sysid: textOf(row.order_id),
          code: codeOf(row, 'exchange'),
          side: side(row.direction),
          qty: int(row.volume),
          price: dec(row.price),
          amount: dec(row.amount),
          remark: textOf(row.user_order_id),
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
          const id = textOf(row.order_id)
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
            status_msg: textOf(row.status_name),
            remark: textOf(row.user_order_id),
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

// ---- 下单与撤单：qmtcli buy|sell|cancel 经策略桥 ----
// 桥的回答（bridge/daqmt_server.py）：202 submitted 带 order_id 与 broker_accepted；200 duplicate（同一个 user_order_id 同样的条款）；
// 409 conflict（条款不同）或 unknown（上一次结果未知）；400 rejected；403 trading is disabled；502 unknown（passorder 发了但账户里没见到单，retry_safe=false）。
// qmtcli 只在 2xx 时打 {ok:true,data}；非 2xx 打 {ok:false,error:"bridge refused <path>: HTTP <码> <回答原文>"}，所以状态码要从 error 里拆。

export type QmtcliPlaceOrder = { code: string; side: 'buy' | 'sell'; qty: number; price: string; remark: string }

export type QmtcliPlaceOutcome =
  | { kind: 'accepted'; orderId: string }
  /** 同一个备注已经提交过：单在桥那边，要去账户里按备注核实、拿委托号。 */
  | { kind: 'duplicate' }
  /** 桥在 dry_run：这一单没有真发出去。 */
  | { kind: 'dry_run' }
  | { kind: 'rejected'; message: string }
  /** 发没发出去不知道：不重发，等下一次读账户按备注核实。 */
  | { kind: 'unknown'; message: string }

export type QmtcliCancelOutcome =
  | { kind: 'ok' }
  | { kind: 'rejected'; message: string }
  | { kind: 'unknown'; message: string }

export type QmtcliLimits = { up: string; down: string; pre_close: string }

export type QmtcliTrader = {
  place(order: QmtcliPlaceOrder): Promise<QmtcliPlaceOutcome>
  cancel(orderId: string): Promise<QmtcliCancelOutcome>
  /** 当天涨跌停价（qmtcli market instrument）；取不到是 null。 */
  limits(code: string): Promise<QmtcliLimits | null>
}

type Failure = { status: number | null; detail: Record<string, unknown>; text: string }

function lastLine(stdout: string): Record<string, unknown> | null {
  const line = stdout.trim().split(/\r?\n/).at(-1) ?? ''
  try {
    const body: unknown = JSON.parse(line)
    return typeof body === 'object' && body !== null && !Array.isArray(body) ? (body as Record<string, unknown>) : null
  } catch {
    return null
  }
}

function failureOf(error: string): Failure {
  const matched = /HTTP (\d{3}) ([\s\S]*)$/.exec(error)
  if (!matched) return { status: null, detail: {}, text: error }
  const detail = lastLine(matched[2] ?? '') ?? {}
  const text = textOf(detail.message ?? detail.error ?? matched[2] ?? error)
  return { status: Number(matched[1]), detail, text }
}

export const DRY_RUN_TEXT = 'qmtcli 桥在 dry_run：把 connection.json 的 dry_run 改成 false，重启策略，这一单没有发出去'
const TRADING_DISABLED_TEXT =
  'qmtcli 桥没开下单（trading is disabled）：把 connection.json 的 trading_enabled 改成 true，重启策略，这一单没有发出去'

export function createQmtcliTrader(options: {
  command: string
  run?: RunQmtcli
  /** 单次 qmtcli 调用最多等多久，毫秒；桥自己的超时（--timeout）比它短。 */
  timeoutMs?: number
}): QmtcliTrader {
  const base = splitCommand(options.command)
  const run = options.run ?? runQmtcli
  const timeoutMs = options.timeoutMs ?? 20_000
  const bridgeSeconds = Math.max(1, Math.floor(timeoutMs / 2000))

  async function call(args: readonly string[]): Promise<{ stdout: string } | { spawnError: QmtcliError }> {
    try {
      return { stdout: await run([...base, ...args], timeoutMs) }
    } catch (error) {
      return { spawnError: error instanceof QmtcliError ? error : new QmtcliError('spawn', String(error)) }
    }
  }

  /** 命令根本没跑起来（找不到、没权限）才算没发出去；超时、被杀不知道。 */
  const notStarted = (error: QmtcliError) => /ENOENT|EACCES|not found|empty command/i.test(error.message)

  return {
    async place(order) {
      const result = await call([
        order.side,
        order.code,
        String(order.qty),
        order.price,
        '--user-order-id',
        order.remark,
        '--timeout',
        String(bridgeSeconds),
      ])
      if ('spawnError' in result) {
        const message = `跑不起 qmtcli：${result.spawnError.message}`
        return notStarted(result.spawnError) ? { kind: 'rejected', message } : { kind: 'unknown', message }
      }
      const body = lastLine(result.stdout)
      if (!body) return { kind: 'unknown', message: 'qmtcli 下单的输出不是 JSON' }
      if (body.ok === true) {
        const data = record(body.data)
        if (data.status === 'dry_run') return { kind: 'dry_run' }
        if (data.status === 'duplicate') return { kind: 'duplicate' }
        if (data.status === 'submitted' && data.order_id) return { kind: 'accepted', orderId: textOf(data.order_id) }
        return { kind: 'unknown', message: `桥的回答认不得：${JSON.stringify(data).slice(0, 200)}` }
      }
      const failure = failureOf(textOf(body.error))
      const { status } = failure
      if (status === 403) return { kind: 'rejected', message: TRADING_DISABLED_TEXT }
      // 409 里 unknown 是上一次结果没确认：要先对账；conflict 是同一个号条款不同，没有发出去
      if (status === 409 && failure.detail.status !== 'unknown') return { kind: 'rejected', message: failure.text }
      if (status !== null && status >= 400 && status < 500 && status !== 409)
        return { kind: 'rejected', message: failure.text }
      if (status === null && /connection file/.test(failure.text)) return { kind: 'rejected', message: failure.text }
      return { kind: 'unknown', message: failure.text }
    },
    async cancel(orderId) {
      const result = await call(['cancel', orderId, '--timeout', String(bridgeSeconds)])
      if ('spawnError' in result) {
        const message = `跑不起 qmtcli：${result.spawnError.message}`
        return notStarted(result.spawnError) ? { kind: 'rejected', message } : { kind: 'unknown', message }
      }
      const body = lastLine(result.stdout)
      if (!body) return { kind: 'unknown', message: 'qmtcli 撤单的输出不是 JSON' }
      if (body.ok === true) return { kind: 'ok' }
      const failure = failureOf(textOf(body.error))
      if (failure.status === 403) return { kind: 'rejected', message: TRADING_DISABLED_TEXT }
      if (failure.status !== null) return { kind: 'rejected', message: failure.text }
      return { kind: 'unknown', message: failure.text }
    },
    async limits(code) {
      const result = await call(['market', 'instrument', code, '--timeout', String(bridgeSeconds)])
      if ('spawnError' in result) return null
      const body = lastLine(result.stdout)
      if (!body || body.ok !== true) return null
      const detail = record(body.data)
      const up = Number(detail.UpStopPrice)
      const down = Number(detail.DownStopPrice)
      if (!(up > 0) || !(down > 0)) return null
      return { up: dec(up), down: dec(down), pre_close: dec(detail.PreClose) }
    },
  }
}
