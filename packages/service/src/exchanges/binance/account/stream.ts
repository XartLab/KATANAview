// SPDX-License-Identifier: AGPL-3.0-only
// 币安的私有推送：现货走 WebSocket API 的签名订阅，合约走 listenKey。两条都连上才算连上，断一条就算断（再连上会重新对一遍）。
// 出处：binance-spot-api-docs 的 web-socket-api.md「userDataStream.subscribe.signature」与 user-data-stream.md（2026-12-30 读）；
// 合约的 ORDER_TRADE_UPDATE、ACCOUNT_UPDATE、listenKeyExpired 读自 USDⓈ-M Futures 的 user-data-streams 各页（镜像），ALGO_UPDATE 照 npm binance 3.9.0 的类型。
import type { Agent } from 'node:http'
import type { ReportedAlgo } from '@katanaview/execution'
import type { AccountFill, AccountOrder } from '@katanaview/market/wire/account'
import type { AccountRead, AccountStream, ExchangeEnv, StreamPush } from '../../account-manager.ts'
import { backoffDelay } from '../../backoff.ts'
import { asExchangeError } from '../../exchange-error.ts'
import { createReconnectingSocket, type ReconnectingSocket } from '../../reconnecting-socket.ts'
import { BINANCE_TUNING, type BinanceTuning } from '../market.ts'
import type { ClientIds } from './client-ids.ts'
import type { AccountEndpoints } from './endpoints.ts'
import { averageOf, fillOf, isConditional, isOurs, orderIdOf, orderOf, type AlgoRaw } from './mapping.ts'
import type { AccountReader } from './reader.ts'
import { failureOf, signOf, type BinanceCredentials, type PrivateRest } from './rest.ts'

export type BinancePush =
  | { kind: 'order'; order: AccountOrder | null; fill: AccountFill | null }
  | ({ kind: 'funds' } & Pick<AccountRead, 'equityUsd' | 'balances' | 'positions'>)

/** listenKey 60 分钟不续就失效，文档建议每 30 分钟续一次。 */
const KEEPALIVE_MS = 30 * 60_000
/** 余额、持仓变了用 REST 重读一份：推送里没有强平价、保证金和可用。最快这么久读一次（一次 39 权重，现货每分钟上限 6000、合约 2400）。 */
const FUNDS_GAP_MS = 1_000
const FUNDS_SOON_MS = 100
/** 订阅被临时拒了（限频、币安那头出错）隔多久再订。 */
const RESUBSCRIBE_MS = 5_000
/**
 * 收到 ACCOUNT_UPDATE(FUNDING_FEE) 推送后往回多查 60 秒（#2030）：
 * 覆盖币安 REST recvWindow 上限（60 秒）、时钟偏差及 WS 推送与 /fapi/v1/income 结算时间戳的边界差；
 * 重复记录由台账按 binance:income:<tranId> 去重。
 */
const FUNDING_LOOKBACK_MS = 60_000
/** 币安 WS 资金费推送常早于 /fapi/v1/income 落库（实机可达 1.5 秒以上）：未拉到新记录时按退避再查这么多次。 */
const FUNDING_EMPTY_RETRIES = 6
/** 判定某条新拉到的资金费就是这次 WS 推送对应结算的容差（毫秒）：窄于 60 秒回查窗，避免把前一次已落库的旧记录误判成新结算而提前停试。 */
const FUNDING_MATCH_SLACK_MS = 5_000

type SpotReport = {
  s: string
  c: string
  C: string
  S: string
  o: string
  f: string
  q: string
  p: string
  X: string
  x: string
  i: number
  l: string
  z: string
  Z: string
  L: string
  n: string | null
  N: string | null
  T: number
  t: number
  m: boolean
  O: number
}
type PerpReport = {
  s: string
  c: string
  S: string
  o: string
  f: string
  q: string
  p: string
  ap: string
  x: string
  X: string
  i: number
  l: string
  z: string
  L: string
  n?: string
  N?: string
  T: number
  t: number
  m: boolean
  R: boolean
  ot: string
  ps: string
  cp?: boolean
}
type AlgoReport = {
  caid: string
  aid: number
  s: string
  o: string
  S: string
  ps: string
  q: string
  X: string
  ai?: string
}

export function createBinanceStream(options: {
  env: ExchangeEnv
  endpoints: AccountEndpoints
  credentials: BinanceCredentials
  perp: PrivateRest
  reader: AccountReader
  ids: ClientIds
  /** 旧单被换掉以前先成交了，新换的那张要撤掉。 */
  onSurplus: (order: AccountOrder, clientId: string) => void
  agent?: Agent
  tuning?: Pick<BinanceTuning, 'backoff' | 'idleMs' | 'perpIdleMs' | 'stableMs'>
  now?: () => number
  log: (message: string) => void
}): AccountStream<BinancePush> & { reread(): void } {
  const { env, credentials, perp, reader, ids, log } = options
  const tuning = options.tuning ?? BINANCE_TUNING
  const now = options.now ?? Date.now
  let push: (item: StreamPush<BinancePush>) => void = () => {}
  let onLink: (state: 'up' | 'down') => void = () => {}
  let closed = false
  let spotUp = false
  let perpUp = false
  let up = false
  let perpSocket: ReconnectingSocket | null = null
  let perpTries = 0
  let fundingFails = 0
  let transferFails = 0
  const timers = new Set<ReturnType<typeof setTimeout>>()
  const later = (ms: number, run: () => void) => {
    const timer = setTimeout(() => {
      timers.delete(timer)
      if (!closed) run()
    }, ms)
    timers.add(timer)
    return timer
  }

  function settle() {
    const next = spotUp && perpUp
    if (next === up || closed) return
    up = next
    if (!up) {
      fundingFails = 0
      fundingEmptyTries = 0
      fundingExpectedAt = null
      fundingFrom = null
      transferFails = 0
      transferEmptyTries = 0
      transferExpectedAt = null
      transferFrom = null
    }
    onLink(up ? 'up' : 'down')
  }

  // ---- 余额、持仓 ----

  let fundsBusy = false
  let fundsDirty = false
  let fundsAt = 0
  function touchFunds() {
    fundsDirty = true
    if (fundsBusy) return
    fundsBusy = true
    later(Math.max(FUNDS_SOON_MS, fundsAt + FUNDS_GAP_MS - Date.now()), () => void loadFunds())
  }
  async function loadFunds() {
    fundsDirty = false
    fundsAt = Date.now()
    try {
      const funds = await reader.funds()
      if (!closed && up) push({ kind: 'data', data: { kind: 'funds', ...funds } })
    } catch (error) {
      log(`funds: ${asExchangeError(error).message}`)
      fundsDirty = true
    } finally {
      fundsBusy = false
    }
    if (fundsDirty && !closed && up) touchFunds()
  }

  let fundingBusy = false
  let fundingFrom: number | null = null
  let fundingExpectedAt: number | null = null
  let fundingEmptyTries = 0
  const fundingSeen = new Set<string>()
  function touchFunding(from: number, delay = FUNDS_SOON_MS) {
    fundingFrom = fundingFrom === null ? from : Math.min(fundingFrom, from)
    if (fundingBusy) return
    fundingBusy = true
    later(delay, () => void loadFunding())
  }
  async function loadFunding() {
    const from = fundingFrom
    fundingFrom = null
    if (from === null) {
      fundingBusy = false
      return
    }
    let failed = false
    let emptyDelay: number | null = null
    try {
      const cashflows = await reader.funding(from, now())
      fundingFails = 0
      const fresh = cashflows.filter((item) => !fundingSeen.has(item.dedupeKey))
      for (const item of fresh) fundingSeen.add(item.dedupeKey)
      if (!closed && up && fresh.length > 0) push({ kind: 'cashflows', cashflows: fresh })
      const expectedAt = fundingExpectedAt
      const matched = expectedAt !== null && fresh.some((item) => item.time >= expectedAt - FUNDING_MATCH_SLACK_MS)
      if (matched) {
        fundingExpectedAt = null
        fundingEmptyTries = 0
      } else if (expectedAt !== null && !closed && up) {
        if (fundingEmptyTries < FUNDING_EMPTY_RETRIES) {
          emptyDelay = backoffDelay(fundingEmptyTries++, tuning.backoff)
          fundingFrom = fundingFrom === null ? from : Math.min(fundingFrom, from)
        } else {
          fundingExpectedAt = null
          fundingEmptyTries = 0
        }
      }
    } catch (error) {
      failed = true
      log(`funding: ${asExchangeError(error).message}`)
      fundingFrom = fundingFrom === null ? from : Math.min(fundingFrom, from)
    } finally {
      fundingBusy = false
    }
    if (fundingFrom !== null && !closed && up)
      touchFunding(fundingFrom, failed ? backoffDelay(fundingFails++, tuning.backoff) : (emptyDelay ?? FUNDS_SOON_MS))
  }

  let transferBusy = false
  let transferFrom: number | null = null
  let transferExpectedAt: number | null = null
  let transferEmptyTries = 0
  const transferSeen = new Set<string>()
  function touchTransfers(from: number, delay = FUNDS_SOON_MS) {
    transferFrom = transferFrom === null ? from : Math.min(transferFrom, from)
    if (transferBusy) return
    transferBusy = true
    later(delay, () => void loadTransfers())
  }
  async function loadTransfers() {
    const from = transferFrom
    transferFrom = null
    if (from === null) {
      transferBusy = false
      return
    }
    let failed = false
    let emptyDelay: number | null = null
    try {
      const cashflows = await reader.transfers(from, now())
      transferFails = 0
      const fresh = cashflows.filter((item) => !transferSeen.has(item.dedupeKey))
      for (const item of fresh) transferSeen.add(item.dedupeKey)
      if (!closed && up && fresh.length > 0) push({ kind: 'cashflows', cashflows: fresh })
      const expectedAt = transferExpectedAt
      const matched = expectedAt !== null && fresh.some((item) => item.time >= expectedAt - FUNDING_MATCH_SLACK_MS)
      if (matched) {
        transferExpectedAt = null
        transferEmptyTries = 0
      } else if (expectedAt !== null && !closed && up) {
        if (transferEmptyTries < FUNDING_EMPTY_RETRIES) {
          emptyDelay = backoffDelay(transferEmptyTries++, tuning.backoff)
          transferFrom = transferFrom === null ? from : Math.min(transferFrom, from)
        } else {
          transferExpectedAt = null
          transferEmptyTries = 0
        }
      }
    } catch (error) {
      failed = true
      log(`transfers: ${asExchangeError(error).message}`)
      transferFrom = transferFrom === null ? from : Math.min(transferFrom, from)
    } finally {
      transferBusy = false
    }
    if (transferFrom !== null && !closed && up)
      touchTransfers(
        transferFrom,
        failed ? backoffDelay(transferFails++, tuning.backoff) : (emptyDelay ?? FUNDS_SOON_MS),
      )
  }

  // ---- 委托、成交 ----

  function report(clientId: string, order: AccountOrder, fill: AccountFill | null) {
    ids.seen(clientId)
    const replaced = ids.replaced(clientId, order.filled)
    const surplus = ids.surplus(clientId, order.filled)
    if (surplus) options.onSurplus(order, surplus)
    push({ kind: 'data', data: { kind: 'order', order: replaced ? null : order, fill } })
    if (fill) touchFunds()
  }

  function spotReport(raw: SpotReport) {
    // 撤单的回报里 c 是撤单请求自己的号，C 才是原来那张的
    const clientId = raw.C || raw.c
    const base = ids.baseOf(clientId)
    const order = orderOf({
      product: 'spot',
      symbol: raw.s,
      id: raw.i,
      clientId: base,
      side: raw.S,
      type: raw.o,
      tif: raw.f,
      status: raw.X,
      price: raw.p,
      qty: raw.q,
      filled: raw.z,
      avgPrice: averageOf(raw.Z, raw.z),
      createdAt: raw.O,
      updatedAt: raw.T,
    })
    report(clientId, order, raw.x === 'TRADE' ? spotFill(raw, base, order.external) : null)
  }
  const spotFill = (raw: SpotReport, clientId: string, external: boolean) =>
    fillOf({
      product: 'spot',
      symbol: raw.s,
      id: raw.t,
      orderId: raw.i,
      clientId,
      side: raw.S,
      price: raw.L,
      qty: raw.l,
      commission: raw.n,
      commissionAsset: raw.N,
      maker: raw.m,
      external,
      time: raw.T,
    })

  /** 条件单触发出来、还不知道是哪张条件单的：先压着，问清楚再报，不然会记成别处下的单。 */
  const waiting = new Map<string, PerpReport[]>()
  function perpReport(raw: PerpReport) {
    const id = orderIdOf('perp', raw.s, raw.i)
    const held = waiting.get(id)
    if (held) return void held.push(raw)
    if (isConditional(raw.ot) && !ids.linked(id) && !isOurs(ids.baseOf(raw.c))) {
      waiting.set(id, [raw])
      return void resolve(id, raw.s)
    }
    writePerp(raw)
  }
  async function resolve(id: string, symbol: string) {
    try {
      reader.learn(await reader.algoHistory(symbol))
      release(id)
    } catch (error) {
      log(`algo: ${asExchangeError(error).message}`)
      waiting.delete(id)
      push({ kind: 'stale' })
    }
  }
  function release(id: string) {
    const rows = waiting.get(id) ?? []
    waiting.delete(id)
    if (!closed) for (const raw of rows) writePerp(raw)
  }
  function writePerp(raw: PerpReport) {
    const clientId = ids.raw(orderIdOf('perp', raw.s, raw.i), raw.c)
    const base = ids.baseOf(clientId)
    const order = orderOf({
      product: 'perp',
      symbol: raw.s,
      id: raw.i,
      clientId: base,
      side: raw.S,
      type: raw.o,
      tif: raw.f,
      status: raw.X,
      price: raw.p,
      qty: raw.q,
      filled: raw.z,
      avgPrice: Number(raw.ap) > 0 ? Number(raw.ap) : null,
      reduceOnly: raw.R || raw.cp === true,
      createdAt: raw.T,
      updatedAt: raw.T,
    })
    const fill =
      raw.x === 'TRADE'
        ? fillOf({
            product: 'perp',
            symbol: raw.s,
            id: raw.t,
            orderId: raw.i,
            clientId: base,
            side: raw.S,
            price: raw.L,
            qty: raw.l,
            commission: raw.n ?? null,
            commissionAsset: raw.N ?? null,
            maker: raw.m,
            external: order.external,
            time: raw.T,
          })
        : null
    report(clientId, order, fill)
  }

  function algoReport(raw: AlgoReport, at: number) {
    const row: AlgoRaw = {
      algoId: raw.aid,
      clientAlgoId: raw.caid,
      orderType: raw.o,
      symbol: raw.s,
      side: raw.S,
      positionSide: raw.ps,
      quantity: raw.q,
      algoStatus: raw.X,
      createTime: at,
      updateTime: at,
      ...(raw.ai ? { actualOrderId: raw.ai } : {}),
    }
    ids.seen(raw.caid)
    reader.learn([row])
    const ended: ReportedAlgo[] = reader.ended(row)
    if (ended.length > 0) push({ kind: 'algos', algos: ended })
    if (Number(raw.ai) > 0) release(orderIdOf('perp', raw.s, raw.ai!))
  }

  // ---- 现货 ----

  let subscribeId = 0
  const spotSocket = createReconnectingSocket(
    {
      url: () => options.endpoints.spotWs,
      backoff: tuning.backoff,
      idleMs: tuning.idleMs,
      stableMs: tuning.stableMs,
      ...(options.agent ? { agent: options.agent } : {}),
    },
    {
      open: () => subscribeSpot(),
      close: ({ error, status, code }) => {
        log(`spot stream closed ${status ?? code}${error ? ` ${error}` : ''}`)
        spotUp = false
        settle()
      },
      message(text) {
        const item = parse(text) as
          | { id?: number; status?: number; error?: unknown; event?: { e?: string } & Record<string, unknown> }
          | undefined
        if (!item) return
        if (item.id !== undefined) {
          if (item.id !== subscribeId) return
          if (item.status === 200) {
            spotUp = true
            return settle()
          }
          const failure = failureOf(item.status ?? 0, item.error, credentials)
          log(`spot subscribe: ${failure.code} ${failure.message}`)
          if (failure.final) return push({ kind: 'failed', error: failure })
          return void later(RESUBSCRIBE_MS, () => spotSocket.isOpen() && subscribeSpot())
        }
        const { event } = item
        if (event?.e === 'executionReport') spotReport(event as unknown as SpotReport)
        else if (event?.e === 'outboundAccountPosition' || event?.e === 'balanceUpdate') {
          if (event.e === 'balanceUpdate' && env === 'live') {
            const at =
              (typeof event.T === 'number' ? event.T : undefined) ??
              (typeof event.E === 'number' ? event.E : undefined) ??
              now()
            transferExpectedAt = transferExpectedAt === null ? at : Math.max(transferExpectedAt, at)
            transferEmptyTries = 0
            touchTransfers(Math.max(0, at - FUNDING_LOOKBACK_MS))
          }
          touchFunds()
        } else if (event?.e === 'eventStreamTerminated') spotSocket.restart()
      },
    },
  )
  function subscribeSpot() {
    const params = { apiKey: credentials.apiKey, timestamp: now() }
    subscribeId += 1
    spotSocket.send(
      JSON.stringify({
        id: subscribeId,
        method: 'userDataStream.subscribe.signature',
        // 参数按字母序排好再签
        params: {
          ...params,
          signature: signOf(`apiKey=${params.apiKey}&timestamp=${params.timestamp}`, credentials.apiSecret),
        },
      }),
    )
  }

  // ---- 合约 ----

  async function connectPerp() {
    if (closed) return
    try {
      const { listenKey } = await perp.call<{ listenKey: string }>('POST', '/fapi/v1/listenKey')
      if (closed) return
      // 失效的 listenKey 也连得上，只是什么都不推：所以每次重连都换新的，不让套接字自己重连
      const socket = createReconnectingSocket(
        {
          url: () => `${options.endpoints.perpWs}/ws/${listenKey}`,
          backoff: tuning.backoff,
          idleMs: tuning.perpIdleMs ?? tuning.idleMs,
          stableMs: tuning.stableMs,
          ...(options.agent ? { agent: options.agent } : {}),
        },
        {
          open: () => {
            perpTries = 0
            perpUp = true
            keepAlive(socket)
            settle()
          },
          close: ({ error, status, code }) => {
            log(`perp stream closed ${status ?? code}${error ? ` ${error}` : ''}`)
            if (perpSocket === socket) retryPerp()
          },
          message: (text) => perpMessage(text),
        },
      )
      perpSocket = socket
      socket.start()
    } catch (error) {
      const failure = asExchangeError(error)
      // 没有合约权限：只看现货。密钥本身不对时现货那边会说
      if (failure.code === '-2015') {
        perpUp = true
        return settle()
      }
      log(`listenKey: ${failure.code} ${failure.message}`)
      if (failure.final) return push({ kind: 'failed', error: failure })
      retryPerp()
    }
  }
  function retryPerp() {
    perpSocket?.stop()
    perpSocket = null
    perpUp = false
    settle()
    later(backoffDelay(perpTries++, tuning.backoff), () => void connectPerp())
  }
  function keepAlive(socket: ReconnectingSocket) {
    later(KEEPALIVE_MS, () => {
      if (perpSocket !== socket) return
      perp.call('PUT', '/fapi/v1/listenKey').then(
        () => keepAlive(socket),
        (error: unknown) => {
          log(`keepalive: ${asExchangeError(error).message}`)
          if (perpSocket === socket) retryPerp()
        },
      )
    })
  }
  function perpMessage(text: string) {
    const outer = parse(text) as { data?: unknown } | undefined
    const event = (outer?.data ?? outer) as { e?: string; E?: number; T?: number; o?: unknown } | undefined
    switch (event?.e) {
      case 'ORDER_TRADE_UPDATE':
        return perpReport(event.o as PerpReport)
      case 'ALGO_UPDATE':
        return algoReport(event.o as AlgoReport, event.E ?? now())
      case 'ACCOUNT_UPDATE': {
        const reason = (event as { a?: { m?: string } }).a?.m
        if (reason === 'FUNDING_FEE') {
          const at = event.T ?? event.E ?? now()
          fundingExpectedAt = fundingExpectedAt === null ? at : Math.max(fundingExpectedAt, at)
          fundingEmptyTries = 0
          touchFunding(Math.max(0, at - FUNDING_LOOKBACK_MS))
        } else if ((reason === 'DEPOSIT' || reason === 'WITHDRAW') && env === 'live') {
          const at = event.T ?? event.E ?? now()
          transferExpectedAt = transferExpectedAt === null ? at : Math.max(transferExpectedAt, at)
          transferEmptyTries = 0
          touchTransfers(Math.max(0, at - FUNDING_LOOKBACK_MS))
        }
        return touchFunds()
      }
      case 'ACCOUNT_CONFIG_UPDATE':
      case 'MARGIN_CALL':
        return touchFunds()
      case 'listenKeyExpired':
        return retryPerp()
      default:
    }
  }

  function parse(text: string): unknown {
    try {
      return JSON.parse(text)
    } catch {
      return undefined
    }
  }

  return {
    onLink: (listener) => void (onLink = listener),
    start(handler) {
      push = handler
      spotSocket.start()
      void connectPerp()
    },
    reread: () => push({ kind: 'stale' }),
    close() {
      closed = true
      for (const timer of timers) clearTimeout(timer)
      timers.clear()
      spotSocket.stop()
      perpSocket?.stop()
    },
  }
}
