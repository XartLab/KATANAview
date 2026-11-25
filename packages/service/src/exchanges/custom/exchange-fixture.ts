// SPDX-License-Identifier: AGPL-3.0-only
// 按配置接的数据源 v2（#2258）的测试夹具：一个假交易所（币安 K 线那种数组行 + 成交 + 持仓量），不连外网。
// K 线每分钟一根，形状是确定的函数；走动中的那根随「现在」变（最高只升、最低不变、成交量只增），和真交易所的实时 K 线一样。

export const MINUTE = 60_000
/** 假交易所的第一根 K 线（UTC 2026-10-06 09:00）。 */
export const FIRST_BAR = Date.UTC(2026, 9, 6, 9, 0)

/** 一根 K 线在它走了 secs 秒时的样子。 */
export function barAt(index: number, secs: number) {
  const open = 100 + (index % 5)
  return {
    open,
    high: open + 1 + secs * 0.01,
    low: open - 1,
    close: open + secs * 0.01,
    volume: 1 + secs,
  }
}

export type FakeExchange = {
  fetch: typeof fetch
  /** 收到的请求（路径加查询串）。 */
  requests: string[]
  /** 让下一批请求都以这个状态码失败；null 恢复。 */
  failWith: (status: number | null) => void
  /** 响应前把 K 线行改一下（测「漏一个字段」之类）。 */
  mutateRows: (change: ((row: unknown[]) => unknown[]) | null) => void
}

export type FakeExchangeOptions = {
  /** 「现在」，毫秒；走动中的那根 K 线与最新的成交取决于它。 */
  now: () => number
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })

export function createFakeExchange(options: FakeExchangeOptions): FakeExchange {
  const requests: string[] = []
  let failing: number | null = null
  let mutate: ((row: unknown[]) => unknown[]) | null = null
  const fetchImpl = (async (input: Parameters<typeof fetch>[0]) => {
    const url = new URL(input instanceof Request ? input.url : input)
    requests.push(`${url.pathname}${url.search}`)
    if (failing !== null) return json({ error: 'down' }, failing)
    const now = options.now()
    if (url.pathname === '/v1/klines') {
      const symbol = url.searchParams.get('symbol')
      if (symbol !== 'BTC-USDT' && symbol !== 'BTCUSDT') return json({ error: 'unknown symbol' }, 400)
      const start = Number(url.searchParams.get('startTime') ?? FIRST_BAR)
      const end = Number(url.searchParams.get('endTime') ?? now)
      const limit = Number(url.searchParams.get('limit') ?? 1000)
      const rows: unknown[][] = []
      for (
        let at = Math.max(FIRST_BAR, Math.ceil((start - FIRST_BAR) / MINUTE) * MINUTE + FIRST_BAR);
        at <= end;
        at += MINUTE
      ) {
        if (at > now || rows.length >= limit) break
        const index = (at - FIRST_BAR) / MINUTE
        const bar = barAt(index, at + MINUTE > now ? Math.floor((now - at) / 1000) : 59)
        const row = [
          at,
          String(bar.open),
          String(bar.high),
          String(bar.low),
          String(bar.close),
          String(bar.volume),
          at + MINUTE - 1,
          String(bar.volume * bar.close),
        ]
        rows.push(mutate ? mutate(row) : row)
      }
      return json(rows)
    }
    if (url.pathname === '/v1/trades') {
      // 每 10 秒一笔，成交号是时间的函数
      const since = Number(url.searchParams.get('since') ?? 0)
      const trades: Array<Record<string, unknown>> = []
      for (let at = Math.ceil(Math.max(since, FIRST_BAR) / 10_000) * 10_000; at <= now; at += 10_000)
        trades.push({
          id: `t${at / 10_000}`,
          ts: at,
          px: String(100 + ((at / 10_000) % 7)),
          qty: '0.5',
          taker: at % 20_000 ? 'buy' : 'sell',
        })
      return json({ data: { trades } })
    }
    if (url.pathname === '/v1/open-interest') {
      const from = Number(url.searchParams.get('from') ?? FIRST_BAR)
      const rows: Array<Record<string, unknown>> = []
      for (let at = Math.ceil(Math.max(from, FIRST_BAR) / 300_000) * 300_000; at <= now; at += 300_000)
        rows.push({
          t: at,
          oi: String(1000 + ((at / 300_000) % 11)),
          oiUsd: String((1000 + ((at / 300_000) % 11)) * 100),
        })
      return json({ code: 0, data: rows })
    }
    return json({ error: 'not found' }, 404)
  }) as typeof fetch
  return {
    fetch: fetchImpl,
    requests,
    failWith: (status) => {
      failing = status
    },
    mutateRows: (change) => {
      mutate = change
    },
  }
}

/** 假交易所对应的 v2 配置：K 线（时间翻页，3 根一页，为了让测试翻起来）、成交、持仓量。 */
export const DEMO_YAML = `
id: demo-ex
name: Demo exchange
venue: DEMOEX
instruments:
  - { code: BTCUSDT, base: BTC, quote: USDT, tick: 0.01, precision: 2 }
records:
  ohlcv-1m:
    history:
      url: https://api.demo-ex.test/v1/klines
      partition: { param: symbol, format: 'template:{base}-{quote}' }
      params:
        start: { name: startTime, format: epoch_ms }
        end: { name: endTime, format: epoch_ms }
        limit: limit
      query: { interval: 1m }
      field_map: { '0': ts_event, '1': open, '2': high, '3': low, '4': close, '5': volume, '7': x_amount }
      formats: { ts_event: epoch_ms }
      paginator: { type: time, page_size: 3 }
      rpm: 6000
    poll: { interval: 5, lookback: 180 }
    probe: { instrument: BTCUSDT, start: '2026-10-06T09:10:00Z', end: '2026-10-06T09:20:00Z', min_records: 5 }
datasets:
  crypto.openInterest:
    url: https://api.demo-ex.test/v1/open-interest
    params:
      symbol: { name: symbol, format: 'template:{base}-{quote}' }
      period: { name: period, values: { M5: 5m, H1: 1h } }
      from: { name: from, format: epoch_ms }
      to: { name: to, format: epoch_ms }
    response_path: data
    field_map: { t: time, oi: openInterest, oiUsd: openInterestValue }
    formats: { time: epoch_ms, openInterest: base coin, openInterestValue: USD }
    rpm: 6000
`
