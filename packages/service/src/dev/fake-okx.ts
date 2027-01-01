// SPDX-License-Identifier: AGPL-3.0-only
// 「假 OKX」（#404）：本地的 REST + WebSocket 假服务，按 OKX v5 公开行情的格式回夹具里的数据，测试里让 OkxRest / OkxStream 连它，
// 不碰真实的 okx.com（沙箱连不上，CI 也不该依赖外网）。只在开发 / 测试入口出现（依赖规则 service-dev-only-via-dev-entry、no-sim-in-product；
// 打包产物另有标记检查）。数据全是自己构造的，见 fake-okx-data.ts 开头。
//
// 假在哪里要说清楚：它只实现适配器用到的那几个接口，分页、限条数、「近期接口只留最新一段」这些行为是按记忆里的 OKX 规则写的（待核对），
// 所以它能证明「适配器按这套规则处理对了」，证明不了「OKX 真的是这套规则」，后者要本机连真行情验。

import { listenFake } from './listen-fake.ts'
import { createRateMeter } from '../exchanges/rate-rules.ts'
import { OKX_RULES } from '../exchanges/okx/rules.ts'
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { WebSocket, WebSocketServer } from 'ws'
import { bookChecksum, type RawLevel } from '../exchanges/okx/book.ts'
import type { OkxTicker } from '../exchanges/okx/types.ts'
import type { OkxCredentials } from '../exchanges/okx/account/credentials.ts'
import { createFakeAccount, PRIVATE_CHANNELS, type FakeAccount, type PrivateChannel } from './fake-okx-account.ts'
import {
  FAKE_BAR_MS,
  FAKE_OI_PERIOD_MS,
  FAKE_OI_ROWS,
  FAKE_INSTRUMENTS,
  FAKE_NOW,
  FAKE_OPEN_INTEREST,
  FAKE_RECENT_BARS,
  FAKE_TICKERS,
  FAKE_TOTAL_BARS,
  FAKE_TRADE_COUNT,
  fakeBarTime,
  fakeCandleRow,
  fakeFundingRate,
  fakeFundingTime,
  fakeOpenInterestCcy,
  fakeTrade,
} from './fake-okx-data.ts'

export type FakeRequest = { method: string; path: string; query: Record<string, string> }
/** 私有频道的订阅没有 instId（有 instType），这里记 instType 或空串。 */
export type FakeSubscription = { op: 'subscribe' | 'unsubscribe'; channel: string; instId: string }

export type FakeBookChange = {
  bids?: readonly (readonly [string, string])[]
  asks?: readonly (readonly [string, string])[]
}
export type FakeBookOptions = {
  /** 推送里的校验和故意错一位。 */
  badChecksum?: boolean
  /** 这条推送不发出去（模拟丢包）：服务端的盘口和序号照常前进，下一条的 prevSeqId 客户端就接不上。 */
  lose?: boolean
}

export type FakeOkx = {
  /** REST 的根地址，给 OkxRest 的 baseUrl。 */
  url: string
  /** WebSocket 地址，给 OkxStream 的 wsUrl。 */
  wsUrl: string
  /** 收到的 REST 请求（按到达顺序）。 */
  requests: FakeRequest[]
  /** 收到的订阅 / 退订（按到达顺序）。 */
  subscriptions: FakeSubscription[]
  /** 登录过的那些连接（私有流）各是什么时候建的，毫秒。 */
  privateConnects: number[]
  /** 因为超限被拒的：池的名字，按先后。 */
  limited: string[]
  /** 现在连着几条 WebSocket。 */
  sockets(): number
  /** 往订阅了这个主题的连接发一条推送，返回发给了几条连接。 */
  push(channel: string, instId: string, frame: { action?: 'snapshot' | 'update'; data: unknown[] }): number
  /** 盘口：订阅 books 时先发一本整本（带当前序号与校验和）；之后用 updateBook 推增量。 */
  setBook(
    instId: string,
    bids: readonly (readonly [string, string])[],
    asks: readonly (readonly [string, string])[],
  ): void
  updateBook(instId: string, change: FakeBookChange, options?: FakeBookOptions): void
  /** 假 OKX 现在的 books 序号。 */
  bookSeq(instId: string): number
  /** 断开 WebSocket（okx-api 会自己重连）。给了 channel 就只断订了这个频道的连接（私有或公共），其余连接不动。 */
  dropSockets(channel?: string): void
  /** 打到 path 的读请求先不回话，返回放行。 */
  holdPath(path: string): () => void
  /** 接下来 count 次 WebSocket 握手直接拒掉（HTTP 503），okx-api 会按重连间隔再试。 */
  refuseConnections(count: number): void
  /** 私有账户（#405）：验签、账户数据、推送。 */
  account: FakeAccount
  /** 再开一个账户：按 API Key 认人，数据、推送、计数各是各的。 */
  addAccount(credentials: OkxCredentials, uid: string): FakeAccount
  /** 暂存委托频道的推送；返回的函数按原顺序放行，REST 与撮合照常。 */
  holdOrders(): () => void
  /** WebSocket 登录请求的结果：登录成功 / 被拒的次数在 account.counts；这里是收到过多少条 login。 */
  logins(): number
  /** 接下来 times 次打到 path 的 REST 请求回 OKX 的错误体。 */
  failNext(path: string, times?: number): void
  close(): Promise<void>
}

type Book = { bids: Map<string, string>; asks: Map<string, string>; seq: number }

const sortedLevels = (side: Map<string, string>, descending: boolean): RawLevel[] =>
  [...side.entries()]
    .sort((a, b) => (descending ? Number(b[0]) - Number(a[0]) : Number(a[0]) - Number(b[0])))
    .map(([price, size]) => ({ price, size }))

const row = (level: RawLevel): string[] => [level.price, level.size, '0', '1']

function bookFrame(
  book: Book,
  previous: number,
  action: 'snapshot' | 'update',
  changed: FakeBookChange | null,
  bad: boolean,
) {
  const bids = sortedLevels(book.bids, true)
  const asks = sortedLevels(book.asks, false)
  const checksum = bookChecksum(bids, asks) + (bad ? 1 : 0)
  const asRows = (levels: readonly (readonly [string, string])[] | undefined) =>
    (levels ?? []).map(([price, size]) => row({ price, size }))
  return {
    action,
    data: [
      {
        asks: changed ? asRows(changed.asks) : asks.map(row),
        bids: changed ? asRows(changed.bids) : bids.map(row),
        ts: String(FAKE_NOW),
        checksum,
        prevSeqId: previous,
        seqId: book.seq,
      },
    ],
  }
}

const ok = (data: unknown[]) => JSON.stringify({ code: '0', msg: '', data })
const failure = () => JSON.stringify({ code: '50011', msg: 'Too Many Requests', data: [] })

export type FakeOkxOptions = {
  restNow?: () => number
  /** 24 小时行情；不给用 FAKE_TICKERS（别的测试用的那份）。体检的跨口径检查要行情与 K 线口径一致，自己给一份。 */
  tickers?: Readonly<Record<'SPOT' | 'SWAP', readonly OkxTicker[]>>
  /** 模拟盘（请求带 x-simulated-trading: 1）的品种目录；不给与实盘同一份，null 是读不到（#3546）。 */
  demoInstruments?: typeof FAKE_INSTRUMENTS | null
}

export async function startFakeOkx(options: FakeOkxOptions = {}): Promise<FakeOkx> {
  const tickers = options.tickers ?? FAKE_TICKERS
  const requests: FakeRequest[] = []
  const subscriptions: FakeSubscription[] = []
  const books = new Map<string, Book>()
  const failures = new Map<string, number>()
  const heldPaths = new Map<string, Promise<void>>()
  const sockets = new Map<WebSocket, Set<string>>()
  /** 登录成功的连接（私有频道只推给它们）。 */
  const authed = new Set<WebSocket>()
  const privateConnects: number[] = []
  let logins = 0

  const server: Server = createServer((req, res) => handle(req, res))
  let refusals = 0
  // 真规则：超了照真的 OKX 一样拒绝（表里没有的接口直接报错，逼着先去查官方文档）
  const meter = createRateMeter(OKX_RULES.demo, { now: options.restNow })
  const connects = createRateMeter(OKX_RULES.demo)
  const limited: string[] = []
  function overLimit(req: IncomingMessage, path: string, query: Record<string, string>, sent: string): boolean {
    let body: unknown
    try {
      body = sent ? JSON.parse(sent) : null
    } catch {
      body = null
    }
    const first = (Array.isArray(body) ? body[0] : body) as { instId?: string } | null
    const verdict = meter.spend(`${req.method} ${path}`, {
      user: String(req.headers['ok-access-key'] ?? ''),
      instrument: query.instId ?? query.instType ?? first?.instId,
      count: Array.isArray(body) ? body.length : 1,
    })
    if (!verdict.ok) limited.push(verdict.pool)
    return !verdict.ok
  }
  const wss = new WebSocketServer({
    server,
    verifyClient: (_info, done) => {
      if (refusals > 0) {
        refusals -= 1
        return done(false, 503)
      }
      if (connects.spend('WS connect', { user: '' }).ok) return done(true)
      limited.push('connects')
      done(false, 429)
    },
  })

  function handle(req: IncomingMessage, res: ServerResponse) {
    const url = new URL(req.url ?? '/', 'http://fake')
    // 本机别的程序扫端口会来问根路径，不是我们的请求；接口漏登记的仍在下面报错
    if (!url.pathname.startsWith('/api/')) return void res.writeHead(404).end()
    const query = Object.fromEntries(url.searchParams)
    requests.push({ method: req.method ?? 'GET', path: url.pathname, query })
    res.setHeader('content-type', 'application/json')
    const left = failures.get(url.pathname) ?? 0
    if (left > 0) {
      failures.set(url.pathname, left - 1)
      res.end(failure())
      return
    }
    const heldPath = heldPaths.get(url.pathname)
    const chunks: Buffer[] = []
    req.on('data', (chunk: Buffer) => chunks.push(chunk))
    req.on('end', async () => {
      await heldPath
      const sent = Buffer.concat(chunks).toString('utf8')
      if (overLimit(req, url.pathname, query, sent)) {
        res.statusCode = 429
        return void res.end(failure())
      }
      const privateReply = byKey(String(req.headers['ok-access-key'] ?? '')).rest(
        req.method ?? 'GET',
        req.url ?? '/',
        req.headers,
        sent,
      )
      if (privateReply) {
        // 没回话：掐断连接（客户端拿不到响应）
        if (privateReply.drop) return void req.socket.destroy()
        // 先不回话（测试要查询挂住）：放行以后才回
        if (privateReply.hold) await privateReply.hold
        res.statusCode = privateReply.status
        res.end(privateReply.text)
        return
      }
      const demo = req.headers['x-simulated-trading'] === '1' && options.demoInstruments !== undefined
      if (demo && url.pathname === '/api/v5/public/instruments')
        return void res.end(
          options.demoInstruments
            ? ok(options.demoInstruments.filter((item) => item.instType === query.instType))
            : failure(),
        )
      res.end(route(url.pathname, query))
    })
  }

  function route(path: string, query: Record<string, string>): string {
    switch (path) {
      case '/api/v5/public/instruments':
        return ok(FAKE_INSTRUMENTS.filter((item) => item.instType === query.instType))
      case '/api/v5/market/tickers':
        return ok([...(tickers[query.instType as 'SPOT' | 'SWAP'] ?? [])])
      case '/api/v5/public/open-interest':
        return ok([...FAKE_OPEN_INTEREST])
      case '/api/v5/public/funding-rate-history': {
        const limit = Math.min(Number(query.limit ?? 100), 100)
        const after = query.after === undefined ? Infinity : Number(query.after)
        const out: unknown[] = []
        // 假 OKX 只有最近 270 期（90 天，真接口「最近三个月」）。
        for (let index = 0; index < 270 && out.length < limit; index++) {
          const time = fakeFundingTime(index)
          if (time >= after) continue
          const rate = String(fakeFundingRate(time))
          out.push({
            fundingRate: rate,
            fundingTime: String(time),
            instId: query.instId,
            instType: 'SWAP',
            method: 'current_period',
            realizedRate: rate,
          })
        }
        return ok(out)
      }
      case '/api/v5/public/funding-rate': {
        const next = fakeFundingTime(0) + 8 * 3_600_000
        return ok([
          {
            fundingRate: String(fakeFundingRate(next)),
            fundingTime: String(next),
            nextFundingTime: String(next + 8 * 3_600_000),
            instId: query.instId,
            instType: 'SWAP',
          },
        ])
      }
      case '/api/v5/rubik/stat/contracts/open-interest-history': {
        const step = FAKE_OI_PERIOD_MS[query.period ?? '5m']
        if (!step) return ok([])
        const limit = Math.min(Number(query.limit ?? 100), 100)
        const end = query.end === undefined ? Infinity : Number(query.end)
        const latest = Math.floor(FAKE_NOW / step) * step
        const out: string[][] = []
        for (let index = 0; index < FAKE_OI_ROWS && out.length < limit; index++) {
          const time = latest - index * step
          if (time >= end) continue
          const coin = fakeOpenInterestCcy(time)
          out.push([String(time), String(coin * 100), String(coin), String(coin * 65_000)])
        }
        return ok(out)
      }
      case '/api/v5/market/candles':
        return ok(candles(query, FAKE_RECENT_BARS, 300))
      case '/api/v5/market/history-candles':
        return ok(candles(query, FAKE_TOTAL_BARS, 100))
      case '/api/v5/market/trades':
        return ok(trades(query.instId ?? '', 0, Math.min(Number(query.limit ?? 100), 500)))
      case '/api/v5/market/history-trades':
        return ok(historyTrades(query))
      default:
        // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 假上游的回包，模拟交易所的原话
        return JSON.stringify({ code: '50404', msg: `fake okx 没有 ${path}`, data: [] })
    }
  }

  /** 从第 first 根（0 = 最新）起取 count 根，只到 window 根为止。 */
  function candles(query: Record<string, string>, window: number, max: number): unknown[] {
    const step = FAKE_BAR_MS[query.bar ?? '']
    if (!step) return []
    const limit = Math.min(Number(query.limit ?? 100), max)
    const base = fakeBarTime(0, step)
    const after = query.after === undefined ? undefined : Number(query.after)
    // 第一根开盘时间严格早于 after 的序号。
    const first = after === undefined || after > base ? 0 : Math.floor((base - after) / step) + 1
    const out: string[][] = []
    for (let index = first; index < Math.min(window, first + limit); index++)
      out.push(fakeCandleRow(query.instId ?? '', fakeBarTime(index, step), step, index === 0))
    return out
  }

  function trades(instId: string, first: number, limit: number): unknown[] {
    const out: unknown[] = []
    for (let index = first; index < Math.min(FAKE_TRADE_COUNT, first + limit); index++)
      out.push(fakeTrade(instId, index))
    return out
  }

  function historyTrades(query: Record<string, string>): unknown[] {
    const limit = Math.min(Number(query.limit ?? 100), 100)
    const after = Number(query.after)
    let first = 0
    if (query.type === '1') first = FAKE_TRADE_COUNT - (after - 1_000_000) + 1
    else while (first < FAKE_TRADE_COUNT && Number(fakeTrade('', first).ts) >= after) first++
    return trades(query.instId ?? '', Math.max(0, first), limit)
  }

  const send = (socket: WebSocket, payload: unknown) => {
    if (socket.readyState === WebSocket.OPEN)
      socket.send(typeof payload === 'string' ? payload : JSON.stringify(payload))
  }
  const key = (channel: string, instId: string) => `${channel}:${instId}`
  /** liquidation-orders 按产品类型订，arg 里是 instType 不是 instId（OKX 官方文档，2026-11-12 读）；instId 参数这时放的是产品类型。 */
  const argOf = (channel: string, instId: string) =>
    channel === 'liquidation-orders' ? { channel, instType: instId } : { channel, instId }

  const push: FakeOkx['push'] = (channel, instId, frame) => {
    let count = 0
    for (const [socket, topics] of sockets) {
      if (!topics.has(key(channel, instId))) continue
      send(socket, { arg: argOf(channel, instId), ...frame })
      count += 1
    }
    return count
  }

  const privateArg = (channel: string) =>
    channel === 'account' || channel === 'balance_and_position' ? { channel } : { channel, instType: 'ANY' }
  const privateKey = (channel: string) => `private:${channel}`

  /** 往这个账户里登录过且订阅了这个私有频道的连接推一条。 */
  const pushPrivate = (channel: PrivateChannel, data: unknown[], owner: Fake) => {
    for (const [socket, topics] of sockets) {
      if (!authed.has(socket) || !topics.has(privateKey(channel)) || owners.get(socket) !== owner) continue
      send(socket, { arg: privateArg(channel), data })
    }
  }
  let heldOrders: unknown[][] | null = null
  const account = createFakeAccount({
    lotOf: (instId) => Number(options.demoInstruments?.find((item) => item.instId === instId)?.lotSz ?? 1),
    push(channel, data) {
      if (channel === 'orders' && heldOrders) heldOrders.push(data)
      else pushPrivate(channel, data, account)
    },
  })
  type Fake = typeof account
  /** 另开的账户；登录过的连接记它是谁的。 */
  const others: Fake[] = []
  const owners = new WeakMap<WebSocket, Fake>()
  const byKey = (key: string): Fake => others.find((item) => item.api.credentials.apiKey === key) ?? account

  const book = (instId: string): Book => {
    let current = books.get(instId)
    if (!current) books.set(instId, (current = { bids: new Map(), asks: new Map(), seq: 1000 }))
    return current
  }

  wss.on('connection', (socket) => {
    const topics = new Set<string>()
    const connectedAt = performance.now()
    sockets.set(socket, topics)
    socket.on('close', () => {
      sockets.delete(socket)
      authed.delete(socket)
    })
    socket.on('message', (raw) => {
      const text = (raw as Buffer).toString('utf8')
      if (text === 'ping') {
        send(socket, 'pong')
        return
      }
      let message: {
        op?: string
        args?: { channel: string; instId?: string; instType?: string; apiKey?: string }[]
      }
      try {
        message = JSON.parse(text) as typeof message
      } catch {
        return
      }
      if (message.op === 'login') {
        logins += 1
        const who = byKey(String(message.args?.[0]?.apiKey ?? ''))
        const verdict = who.verifyLogin((message.args?.[0] ?? {}) as Parameters<typeof account.verifyLogin>[0])
        if (verdict.ok) {
          authed.add(socket)
          privateConnects.push(connectedAt)
          owners.set(socket, who)
          who.api.counts.loginOk += 1
          send(socket, { event: 'login', code: '0', msg: '', connId: 'fake' })
        } else {
          who.api.counts.loginRejected += 1
          send(socket, { event: 'error', code: verdict.code, msg: verdict.msg, connId: 'fake' })
        }
        return
      }
      if (message.op !== 'subscribe' && message.op !== 'unsubscribe') return
      for (const arg of message.args ?? []) {
        subscriptions.push({ op: message.op, channel: arg.channel, instId: arg.instId ?? arg.instType ?? '' })
        if (PRIVATE_CHANNELS.includes(arg.channel)) {
          const channel = arg.channel as PrivateChannel
          if (message.op === 'subscribe') {
            if (!authed.has(socket)) {
              send(socket, { event: 'error', code: '60011', msg: 'Please log in', connId: 'fake' })
              continue
            }
            topics.add(privateKey(channel))
            send(socket, { event: 'subscribe', arg: privateArg(channel), connId: 'fake' })
            // 真 OKX 订阅 account、positions 后先推一次全量。
            const first = owners.get(socket)!.initial(channel)
            if (first) send(socket, { arg: privateArg(channel), data: first })
          } else {
            topics.delete(privateKey(channel))
            send(socket, { event: 'unsubscribe', arg: privateArg(channel), connId: 'fake' })
          }
          continue
        }
        const instId = arg.instId ?? arg.instType ?? ''
        if (message.op === 'subscribe') {
          topics.add(key(arg.channel, instId))
          send(socket, { event: 'subscribe', arg: argOf(arg.channel, instId), connId: 'fake' })
          // 真 OKX 订阅 books 先回一本整本（prevSeqId 是 -1）。
          // mark-price（#407）：订阅后推一帧当前标记价（取同品种行情的最新价，没有就 60000）
          if (arg.channel === 'mark-price') {
            const last = [...(tickers.SWAP ?? []), ...(tickers.SPOT ?? [])].find((item) => item.instId === instId)?.last
            send(socket, { arg, data: [{ instId, markPx: last ?? '60000', ts: String(Date.now()) }] })
          }
          if (arg.channel === 'books') {
            const current = book(instId)
            send(socket, { arg, ...bookFrame(current, -1, 'snapshot', null, false) })
          }
        } else {
          topics.delete(key(arg.channel, instId))
          send(socket, { event: 'unsubscribe', arg: argOf(arg.channel, instId), connId: 'fake' })
        }
      }
    })
  })

  await listenFake(server)
  const port = (server.address() as AddressInfo).port

  return {
    url: `http://127.0.0.1:${port}`,
    wsUrl: `ws://127.0.0.1:${port}`,
    requests,
    subscriptions,
    privateConnects,
    limited,
    sockets: () => sockets.size,
    account: account.api,
    addAccount(credentials, uid) {
      const made: Fake = createFakeAccount({ push: (channel, data) => pushPrivate(channel, data, made) })
      made.api.credentials = credentials
      made.api.setConfig({ uid })
      others.push(made)
      return made.api
    },
    holdOrders() {
      if (heldOrders) throw new Error('委托推送已暂停')
      const queue: unknown[][] = []
      heldOrders = queue
      return () => {
        if (heldOrders !== queue) return
        heldOrders = null
        for (const data of queue) pushPrivate('orders', data, account)
      }
    },
    logins: () => logins,
    push,
    setBook(instId, bids, asks) {
      const current = book(instId)
      current.bids = new Map(bids)
      current.asks = new Map(asks)
    },
    updateBook(instId, change, options = {}) {
      const current = book(instId)
      const previous = current.seq
      current.seq += 1
      for (const [price, size] of change.bids ?? []) {
        if (Number(size) === 0) current.bids.delete(price)
        else current.bids.set(price, size)
      }
      for (const [price, size] of change.asks ?? []) {
        if (Number(size) === 0) current.asks.delete(price)
        else current.asks.set(price, size)
      }
      if (options.lose) return
      push('books', instId, bookFrame(current, previous, 'update', change, options.badChecksum === true))
    },
    bookSeq: (instId) => book(instId).seq,
    holdPath(path) {
      let release = () => {}
      heldPaths.set(path, new Promise((resolve) => (release = resolve)))
      return () => {
        heldPaths.delete(path)
        release()
      }
    },
    dropSockets(channel) {
      for (const [socket, topics] of sockets) {
        const hit =
          channel === undefined ||
          topics.has(privateKey(channel)) ||
          [...topics].some((topic) => topic.startsWith(`${channel}:`))
        if (hit) socket.terminate()
      }
    },
    refuseConnections(count) {
      refusals = count
    },
    failNext(path, times = 1) {
      failures.set(path, times)
    },
    async close() {
      for (const socket of sockets.keys()) socket.terminate()
      await new Promise<void>((resolve) => wss.close(() => resolve()))
      await new Promise<void>((resolve) => {
        server.closeAllConnections()
        server.close(() => resolve())
      })
    },
  }
}
