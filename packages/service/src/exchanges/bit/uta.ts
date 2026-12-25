// SPDX-License-Identifier: AGPL-3.0-only
// UTA CLI 的 JSON 契约（2026-12-22 核对 src/main.rs、src/lib.rs、src/venues/bit/mod.rs）。
// 只启动进程调用公开查询，不引入 UTA 源码，不启动交易网关。
import { execFile } from 'node:child_process'
import { isAbsolute } from 'node:path'
import { bitSnapshotFrom } from '@katanaview/ledger'
import { z } from 'zod'
import type { BitOrder, BitSnapshot } from './ledger.ts'

export type UtaReadOptions = {
  bin?: string
  signal?: AbortSignal
  /** 额外品种与查询区间（Unix 秒）。上游按品种查，最多返回 1000 条，并非账户全部历史。 */
  history?: { symbols: readonly string[]; startAt?: number; endAt?: number }
}

type Credentials = { accessKey: string; secretKey: string }
type ReadArgs =
  | ['balance' | 'holdings' | 'open-orders']
  | ['order-history', '--symbol', string, '--start-at', string, '--end-at', string]

// UTA 的 Decimal 是普通十进制字符串（最多 128 字节），订单号最多 64 位。保留原精度。
const decimal = z
  .string()
  .max(128)
  .regex(/^-?\d+(\.\d+)?$/)
const symbol = z.string().regex(/^[A-Z0-9][A-Z0-9.-]{0,31}\.US$/)
const balance = z.tuple([z.object({ asset: z.literal('USD'), cash: decimal, available: decimal.nullable() })])
const holdings = z.array(
  z.object({ asset: symbol, unit: z.literal('shares'), quantity: decimal, available: decimal.nullable() }),
)
const orders = z.array(
  z.object({
    reference: z.object({ symbol, id: z.string().regex(/^\d{1,64}$/) }),
    side: z.enum(['buy', 'sell']),
    state: z.enum(['pending', 'open', 'partial', 'filled', 'canceled', 'expired', 'rejected', 'unknown']),
    native_order_type: z.string(),
    quantity: decimal,
    unit: z.literal('shares'),
    price: decimal.nullable(),
    filled_quantity: decimal,
    filled_unit: z.literal('shares'),
    average_fill_price: decimal.nullable(),
  }),
)
const openOrders = z.object({ orders, next_after_id: z.null() })

const invalid = () => new Error('UTA BIT invalid response')
const invalidRequest = () => new Error('UTA BIT invalid request')

function readOrder(row: z.infer<typeof orders>[number]): BitOrder {
  return {
    id: row.reference.id,
    symbol: row.reference.symbol,
    side: row.side,
    state: row.state === 'open' ? 'working' : row.state,
    type: row.native_order_type === 'LO' ? 'limit' : row.native_order_type === 'MO' ? 'market' : null,
    qty: row.quantity,
    price: row.price,
    filledQty: row.filled_quantity,
    avgPrice: row.average_fill_price,
    // UTA 仅给当前累计成交量和均价，没有委托时间、独立成交号或逐笔成交时间。
    createdAt: null,
    updatedAt: null,
  }
}

function historySymbol(value: string): string {
  const ticker = value
    .trim()
    .toUpperCase()
    .replace(/\.(US|BIT|XNAS|XNYS|ARCX|XASE|BATS)$/, '')
  const stock = symbol.safeParse(ticker + '.US')
  if (!stock.success) throw invalidRequest()
  return stock.data
}

/** 错误仅报告失败环节。子进程异常、stdout、stderr、JSON 校验错误都可能包含账户资料。 */
async function read<T>(
  file: string,
  env: NodeJS.ProcessEnv,
  signal: AbortSignal,
  args: ReadArgs,
  schema: z.ZodType<T>,
): Promise<T> {
  if (signal.aborted) throw new Error('UTA BIT canceled')
  const failed = () => new Error(signal.aborted ? 'UTA BIT canceled' : 'UTA BIT query failed')
  const raw = await new Promise<string>((resolve, reject) => {
    try {
      execFile(
        file,
        ['--profile', 'bit', ...args],
        {
          env,
          signal,
          encoding: 'utf8',
          windowsHide: true,
          shell: false,
          // 单次 HTTP 请求默认超时 10 秒（bitstock-core），另留同等启动及退出时间。缓冲上限与 qmtcli 一致。
          timeout: 20_000,
          maxBuffer: 32 * 1024 * 1024,
        },
        (error, stdout) => (error ? reject(failed()) : resolve(stdout)),
      )
    } catch {
      reject(failed())
    }
  })
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    throw invalid()
  }
  const result = z.object({ ok: z.literal(true), profile: z.literal('bit'), data: schema }).safeParse(parsed)
  if (!result.success) throw invalid()
  return result.data.data
}

export async function readUtaSnapshot(credentials: Credentials, options: UtaReadOptions = {}): Promise<BitSnapshot> {
  const bin = options.bin ?? process.env.KATANA_UTA_BIN
  if (bin !== undefined && !isAbsolute(bin)) throw invalidRequest()
  const { accessKey, secretKey } = credentials
  if (!accessKey.trim() || !secretKey.trim() || accessKey.includes('\0') || secretKey.includes('\0'))
    throw invalidRequest()
  // 不继承父进程的实盘开关、代理、其他连接密钥或调试设置。程序参数里只有查询项。
  const env: NodeJS.ProcessEnv = {
    PATH: process.env.PATH,
    ...(process.platform === 'win32' ? { SystemRoot: process.env.SystemRoot } : {}),
    BITSTOCK_ACCESS_KEY: accessKey,
    BITSTOCK_SECRET_KEY: secretKey,
  }
  const at = Date.now()
  const endAt = options.history?.endAt ?? Math.floor(at / 1000)
  // 与面板的「近 24 小时委托」对应，按滚动 24 小时查，避免把服务所在时区的午夜当作美股日界。
  const startAt = options.history?.startAt ?? endAt - 24 * 60 * 60
  if (!Number.isSafeInteger(startAt) || !Number.isSafeInteger(endAt) || startAt <= 0 || startAt > endAt)
    throw invalidRequest()
  const tickers = new Set((options.history?.symbols ?? []).map(historySymbol))
  const controller = new AbortController()
  const signal = options.signal ? AbortSignal.any([controller.signal, options.signal]) : controller.signal
  const query = <T>(args: ReadArgs, schema: z.ZodType<T>) => read(bin ?? 'uta', env, signal, args, schema)
  try {
    const [[money], stocks, open] = await Promise.all([
      query(['balance'], balance),
      query(['holdings'], holdings),
      query(['open-orders'], openOrders),
    ])
    for (const row of stocks) tickers.add(row.asset)
    const merged = new Map<string, BitOrder>()
    for (const row of open.orders) {
      tickers.add(row.reference.symbol)
      merged.set(row.reference.symbol + ':' + row.reference.id, readOrder(row))
    }
    // 分品种串行查，避免持仓多时同时启动大量进程。稍后查到的订单可覆盖前面仍未完成的同单。
    for (const ticker of tickers) {
      const history = await query(
        ['order-history', '--symbol', ticker, '--start-at', String(startAt), '--end-at', String(endAt)],
        orders,
      )
      for (const row of history) {
        if (row.reference.symbol !== ticker) throw invalid()
        merged.set(ticker + ':' + row.reference.id, readOrder(row))
      }
    }
    const result = bitSnapshotFrom({
      at,
      cash: money.cash,
      available: money.available,
      equityUsd: null,
      positions: stocks.map((row) => ({
        symbol: row.asset,
        qty: row.quantity,
        available: row.available,
        avgPrice: null,
      })),
      orders: [...merged.values()],
    })
    if (!result) throw invalid()
    return result
  } finally {
    controller.abort()
  }
}
