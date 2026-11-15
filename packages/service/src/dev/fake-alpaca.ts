// SPDX-License-Identifier: AGPL-3.0-only
// 假的 Alpaca（HTTP + WebSocket，本地起）：给 Alpaca 连接器的测试和浏览器测试用，不连真 Alpaca。只在 dev/ 里（依赖规则 no-sim-in-product）。
// 形状照 2026-11-15 读到的 Alpaca 文档（exchanges/alpaca/endpoints.ts 的出处）：
// - REST：行情（/data 前缀）的 bars、trades、snapshots、latest quote，交易接口（/paper、/live 前缀）的 assets、clock、calendar；
//   鉴权看 APCA-API-KEY-ID 与 APCA-API-SECRET-KEY 两个头，不对回 401 {code, message}。bars 与 trades 支持 sort=desc、limit、start、end、page_token（按下标的假令牌）。
//   只认 1Min 与 1Day 两种 timeframe（假的历史只存了这两种），别的回 400。
// - WebSocket（/stream/v2/<feed>）：连上发 connected，收 auth（密钥不对回 402 并关），subscribe / unsubscribe 回当前全部订阅；
//   同一时刻只许一条连接，第二条回 406（真 Alpaca 多数套餐的限制）。测试里能推成交、报价、K 线、断开连接。
// 密钥是测试自己约定的一对（FAKE_ALPACA_KEY、FAKE_ALPACA_SECRET）；假服务不记录也不回显收到的密钥。

import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { WebSocketServer, type WebSocket } from 'ws'
import type { AlpacaEndpoints } from '../exchanges/alpaca/endpoints.ts'

export const FAKE_ALPACA_KEY = 'PKFAKEALPACA0001'
export const FAKE_ALPACA_SECRET = 'fakealpacasecret0000000000000000000000001'

export type FakeBar = { t: string; o: number; h: number; l: number; c: number; v: number; n: number; vw: number }
export type FakeTrade = { t: string; x: string; p: number; s: number; c: string[]; i: number; z: string }
export type FakeAsset = {
  symbol: string
  name: string
  class: string
  exchange: string
  status: string
  tradable: boolean
}
export type FakeSocket = {
  feed: string
  channels: Record<string, Set<string>>
  push(message: Record<string, unknown>): void
  drop(code?: number): void
  readonly open: boolean
}

export type FakeAlpaca = {
  endpoints: AlpacaEndpoints
  /** 设一个符号的历史（升序）。 */
  setBars(symbol: string, timeframe: '1Min' | '1Day', bars: FakeBar[]): void
  setTrades(symbol: string, trades: FakeTrade[]): void
  setAssets(assets: FakeAsset[]): void
  /** 往所有订了这个频道与符号的连接推一条流消息（T 决定频道）。 */
  push(message: Record<string, unknown> & { T: 't' | 'q' | 'b' | 'd'; S: string }): void
  /** 之后的 REST 一律回这个状态（带 {message}）；null 恢复。 */
  failRest(status: number | null): void
  /** /v2/clock 回的时间（ISO）；null 是真的现在。 */
  setClock(iso: string | null): void
  /** 之后的流鉴权一律回 402。 */
  rejectStream(on: boolean): void
  requests: { host: string; path: string; query: Record<string, string> }[]
  sockets(): FakeSocket[]
  history(): FakeSocket[]
  dropAll(code?: number): void
  close(): Promise<void>
}

const CHANNEL_OF_TYPE = { t: 'trades', q: 'quotes', b: 'bars', d: 'dailyBars' } as const
const CHANNELS = [
  'trades',
  'quotes',
  'bars',
  'updatedBars',
  'dailyBars',
  'statuses',
  'lulds',
  'corrections',
  'cancelErrors',
]

const rawText = (data: Buffer | ArrayBuffer | Buffer[]): string =>
  Array.isArray(data) ? Buffer.concat(data).toString('utf8') : Buffer.from(data as ArrayBuffer).toString('utf8')

export type FakeAlpacaOptions = {
  port?: number
  /** 一条连接最多订几个不同的符号（Basic 套餐是 30）；超了回 405，订阅原样不变，不回 subscription。默认不限。 */
  symbolLimit?: number
}

export async function createFakeAlpaca(options: FakeAlpacaOptions = {}): Promise<FakeAlpaca> {
  const port = options.port ?? 0
  const bars = new Map<string, FakeBar[]>()
  const trades = new Map<string, FakeTrade[]>()
  let assets: FakeAsset[] = [
    {
      symbol: 'AAPL',
      name: 'Apple Inc. Common Stock',
      class: 'us_equity',
      exchange: 'NASDAQ',
      status: 'active',
      tradable: true,
    },
    {
      symbol: 'MSFT',
      name: 'Microsoft Corporation Common Stock',
      class: 'us_equity',
      exchange: 'NASDAQ',
      status: 'active',
      tradable: true,
    },
    {
      symbol: 'IBM',
      name: 'International Business Machines Corporation Common Stock',
      class: 'us_equity',
      exchange: 'NYSE',
      status: 'active',
      tradable: true,
    },
    {
      symbol: 'SPY',
      name: 'SPDR S&P 500 ETF Trust',
      class: 'us_equity',
      exchange: 'ARCA',
      status: 'active',
      tradable: true,
    },
    { symbol: 'OTCX', name: 'An OTC stock', class: 'us_equity', exchange: 'OTC', status: 'active', tradable: true },
    {
      symbol: 'GONE',
      name: 'Delisted Corp',
      class: 'us_equity',
      exchange: 'NYSE',
      status: 'inactive',
      tradable: false,
    },
    { symbol: 'BTC/USD', name: 'Bitcoin', class: 'crypto', exchange: 'CRYPTO', status: 'active', tradable: true },
  ]
  let failure: number | null = null
  let rejectAuth = false
  let clockAt: string | null = null
  const requests: FakeAlpaca['requests'] = []
  const live = new Set<Internal>()
  const all: Internal[] = []
  type Internal = FakeSocket & { ws: WebSocket; authed: boolean }

  const authorized = (request: IncomingMessage) =>
    request.headers['apca-api-key-id'] === FAKE_ALPACA_KEY &&
    request.headers['apca-api-secret-key'] === FAKE_ALPACA_SECRET

  /** 按 sort、limit、start、end 与「令牌 = 已经给过多少条」翻页。 */
  function page<T extends { t: string }>(
    rows: readonly T[],
    query: Record<string, string>,
  ): { rows: T[]; next: string | null } {
    const start = query.start ? Date.parse(query.start) : -Infinity
    const end = query.end ? Date.parse(query.end) : Infinity
    let inside = rows.filter((row) => Date.parse(row.t) >= start && Date.parse(row.t) <= end)
    if (query.sort === 'desc') inside = [...inside].reverse()
    const from = query.page_token ? Number(query.page_token) : 0
    const limit = Math.min(Number(query.limit ?? 1000), 10_000)
    const slice = inside.slice(from, from + limit)
    return { rows: slice, next: from + limit < inside.length ? String(from + limit) : null }
  }

  const server: Server = createServer((request: IncomingMessage, response: ServerResponse) => {
    const url = new URL(request.url ?? '/', 'http://127.0.0.1')
    const [, host = '', ...rest] = url.pathname.split('/')
    const path = `/${rest.join('/')}`
    const query = Object.fromEntries(url.searchParams)
    requests.push({ host, path, query })
    const send = (status: number, body: unknown) => {
      response.writeHead(status, { 'content-type': 'application/json' })
      response.end(JSON.stringify(body))
    }
    if (!authorized(request)) return send(401, { code: 40110000, message: 'request is not authorized' })
    if (failure !== null) return send(failure, { code: 50000000, message: 'fake failure' })
    const known = (symbol: string) => assets.some((asset) => asset.symbol === symbol)
    if (host === 'data') {
      const symbols = (query.symbols ?? '').split(',').filter(Boolean)
      if (path === '/v2/stocks/bars') {
        if (query.timeframe !== '1Min' && query.timeframe !== '1Day')
          return send(400, { code: 40010001, message: `fake only has 1Min and 1Day, not ${query.timeframe}` })
        const out: Record<string, FakeBar[]> = {}
        let next: string | null = null
        for (const symbol of symbols) {
          const result = page(bars.get(`${symbol}:${query.timeframe}`) ?? [], query)
          if (result.rows.length > 0) out[symbol] = result.rows
          next = next ?? result.next
        }
        return send(200, { bars: out, next_page_token: next })
      }
      if (path === '/v2/stocks/trades') {
        const out: Record<string, FakeTrade[]> = {}
        let next: string | null = null
        for (const symbol of symbols) {
          const result = page(trades.get(symbol) ?? [], query)
          if (result.rows.length > 0) out[symbol] = result.rows
          next = next ?? result.next
        }
        return send(200, { trades: out, next_page_token: next })
      }
      if (path === '/v2/stocks/snapshots') {
        const out: Record<string, unknown> = {}
        for (const symbol of symbols) {
          const day = bars.get(`${symbol}:1Day`) ?? []
          const minute = bars.get(`${symbol}:1Min`) ?? []
          const last = minute.at(-1)
          if (!last) continue
          out[symbol] = {
            latestTrade: { p: last.c, s: 1, t: last.t, x: 'V', i: 1, c: ['@'], z: 'C' },
            dailyBar: day.at(-1) ?? { ...last, vw: last.c },
            prevDailyBar: day.at(-2) ?? { ...last, c: last.o },
          }
        }
        return send(200, out)
      }
      const latest = /^\/v2\/stocks\/([^/]+)\/quotes\/latest$/.exec(path)
      if (latest) {
        if (!known(latest[1])) return send(404, { code: 40410000, message: 'symbol not found' })
        return send(200, {
          symbol: latest[1],
          quote: { ap: 100.02, as: 1, ax: 'V', bp: 100, bs: 1, bx: 'V', c: ['R'], t: new Date().toISOString(), z: 'C' },
        })
      }
    }
    if (host === 'paper' || host === 'live') {
      if (path === '/v2/assets')
        return send(
          200,
          assets.filter((asset) => !query.status || asset.status === query.status),
        )
      if (path === '/v2/clock')
        return send(200, {
          timestamp: clockAt ?? new Date().toISOString(),
          is_open: true,
          next_open: new Date().toISOString(),
          next_close: new Date().toISOString(),
        })
      if (path === '/v2/calendar') {
        const from = Date.parse(`${query.start ?? '2026-11-16'}T00:00:00Z`)
        const rows = [0, 1, 2].map((offset) => ({
          date: new Date(from + offset * 86_400_000).toISOString().slice(0, 10),
          open: '09:30',
          close: '16:00',
          session_open: '0400',
          session_close: '2000',
          settlement_date: '2026-11-18',
        }))
        return send(200, rows)
      }
    }
    return send(404, { code: 40410000, message: `fake: no route ${host} ${path}` })
  })

  const sockets = new WebSocketServer({ noServer: true })
  server.on('upgrade', (request, socket, head) => {
    const url = new URL(request.url ?? '/', 'http://127.0.0.1')
    const match = /^\/stream\/v2\/(iex|sip|delayed_sip)$/.exec(url.pathname)
    if (!match) {
      socket.end('HTTP/1.1 404 X\r\nConnection: close\r\nContent-Length: 0\r\n\r\n')
      return
    }
    sockets.handleUpgrade(request, socket, head, (ws) => {
      const channels: Record<string, Set<string>> = Object.fromEntries(
        CHANNELS.map((name) => [name, new Set<string>()]),
      )
      const self: Internal = {
        ws,
        authed: false,
        feed: match[1],
        channels,
        push(message) {
          if (ws.readyState === ws.OPEN) ws.send(JSON.stringify([message]))
        },
        drop: (code) => (code === undefined ? ws.terminate() : ws.close(code)),
        get open() {
          return ws.readyState === ws.OPEN
        },
      }
      const crowded = [...live].some((other) => other.open)
      live.add(self)
      all.push(self)
      const say = (message: Record<string, unknown>) => ws.readyState === ws.OPEN && ws.send(JSON.stringify([message]))
      if (crowded) {
        say({ T: 'error', code: 406, msg: 'connection limit exceeded' })
        live.delete(self)
        ws.close(1008)
        return
      }
      say({ T: 'success', msg: 'connected' })
      const state = () => ({
        T: 'subscription',
        ...Object.fromEntries(CHANNELS.map((name) => [name, [...channels[name]]])),
      })
      ws.on('message', (data) => {
        const message = JSON.parse(rawText(data)) as { action?: string; key?: string; secret?: string } & Record<
          string,
          unknown
        >
        if (message.action === 'auth') {
          if (rejectAuth || message.key !== FAKE_ALPACA_KEY || message.secret !== FAKE_ALPACA_SECRET) {
            say({ T: 'error', code: 402, msg: 'auth failed' })
            return ws.close(1008)
          }
          self.authed = true
          return void say({ T: 'success', msg: 'authenticated' })
        }
        if (!self.authed) return void say({ T: 'error', code: 401, msg: 'not authenticated' })
        if (message.action !== 'subscribe' && message.action !== 'unsubscribe') return
        if (message.action === 'subscribe' && options.symbolLimit !== undefined) {
          const distinct = new Set(CHANNELS.flatMap((name) => [...channels[name]]))
          for (const name of CHANNELS) {
            const symbols = message[name]
            if (Array.isArray(symbols)) for (const symbol of symbols as string[]) distinct.add(symbol)
          }
          if (distinct.size > options.symbolLimit)
            return void say({ T: 'error', code: 405, msg: 'symbol limit exceeded' })
        }
        for (const name of CHANNELS) {
          const symbols = message[name]
          if (!Array.isArray(symbols)) continue
          for (const symbol of symbols as string[])
            if (message.action === 'subscribe') channels[name].add(symbol)
            else channels[name].delete(symbol)
        }
        say(state())
      })
      ws.on('close', () => live.delete(self))
    })
  })

  await new Promise<void>((resolve) => server.listen(port, '127.0.0.1', resolve))
  const base = `127.0.0.1:${(server.address() as AddressInfo).port}`

  return {
    endpoints: {
      data: `http://${base}/data`,
      paper: `http://${base}/paper`,
      live: `http://${base}/live`,
      stream: `ws://${base}/stream`,
    },
    setBars: (symbol, timeframe, rows) => void bars.set(`${symbol}:${timeframe}`, rows),
    setTrades: (symbol, rows) => void trades.set(symbol, rows),
    setAssets: (rows) => void (assets = rows),
    push(message) {
      const channel = CHANNEL_OF_TYPE[message.T]
      for (const item of live) if (item.authed && item.channels[channel].has(message.S)) item.push(message)
    },
    failRest: (status) => void (failure = status),
    rejectStream: (on) => void (rejectAuth = on),
    setClock: (iso) => void (clockAt = iso),
    requests,
    sockets: () => [...live].filter((item) => item.open),
    history: () => all,
    dropAll(code) {
      for (const item of Array.from(live)) item.drop(code)
    },
    async close() {
      for (const item of Array.from(live)) item.ws.terminate()
      sockets.close()
      server.closeAllConnections()
      await new Promise<void>((resolve) => server.close(() => resolve()))
    },
  }
}
