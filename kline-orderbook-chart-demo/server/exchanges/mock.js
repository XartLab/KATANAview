const BASE_PRICES = {
  BTCUSDT: 68_000,
  ETHUSDT: 3_500,
  SOLUSDT: 150,
  BNBUSDT: 600,
  XRPUSDT: 0.6,
}

function basePrice(symbol) {
  return BASE_PRICES[symbol.toUpperCase()] || 100
}

function seededNoise(seed) {
  const value = Math.sin(seed * 12.9898 + 78.233) * 43758.5453
  return (value - Math.floor(value)) * 2 - 1
}

function makeHistory(symbol, count = 240) {
  const tick = basePrice(symbol) >= 10 ? basePrice(symbol) / 1000 : basePrice(symbol) / 1000
  const interval = 60_000
  const end = Math.floor(Date.now() / interval) * interval
  const history = []
  let close = basePrice(symbol)

  for (let i = count - 1; i >= 0; i--) {
    const index = count - i
    const drift = Math.sin(index / 17) * close * 0.0018
    const noise = seededNoise(index + symbol.length) * close * 0.0012
    const open = close
    close = Math.max(tick, open + drift + noise)
    const spread = Math.max(tick * 4, close * (0.0015 + Math.abs(seededNoise(index + 7)) * 0.0015))
    const high = Math.max(open, close) + spread
    const low = Math.min(open, close) - spread
    const volume = Math.max(1, 80 + Math.abs(seededNoise(index + 13)) * 180)
    history.push({
      time: end - i * interval,
      open,
      high,
      low,
      close,
      volume,
    })
  }

  return history
}

function makeOiHistory(klines) {
  return klines.map((k, i) => ({
    time: k.time,
    oi: 1_000_000 + i * 800 + Math.sin(i / 13) * 45_000,
  }))
}

function makeDepth(symbol, midPrice, step) {
  const tick = Math.max(midPrice / 1000, 0.0001)
  const bids = []
  const asks = []

  for (let i = 1; i <= 120; i++) {
    const distance = i * tick
    const wave = 1 + Math.sin((step + i) / 9) * 0.25
    const wall = i % 23 === 0 ? 4 : 1
    const qty = (20 + Math.abs(seededNoise(step * 121 + i)) * 60) * wave * wall
    bids.push([midPrice - distance, qty])
    asks.push([midPrice + distance, qty * (0.85 + Math.abs(seededNoise(step + i * 3)) * 0.3)])
  }

  return { bids, asks, time: Date.now() + step * 1000 }
}

export class MockAdapter {
  constructor(symbol, onKline, onTrade, onDepth) {
    this.symbol = symbol.toUpperCase()
    this.onKline = onKline
    this.onTrade = onTrade
    this.onDepth = onDepth
    this._destroyed = false
    this._timers = []
    this._marketStep = 0
    this._depthStep = 0
    this._tradeStep = 0
    this._time = Math.floor(Date.now() / 60_000) * 60_000
    this._bar = null
  }

  start() {
    const history = makeHistory(this.symbol, 240)
    const last = history[history.length - 1]
    this._bar = { ...last }
    this._time = last.time

    this._emitDepth()
    this._timers.push(setInterval(() => this._emitDepth(), 150))
    this._timers.push(setInterval(() => this._emitTrade(), 120))
    this._timers.push(setInterval(() => this._emitKline(), 1000))
  }

  destroy() {
    this._destroyed = true
    for (const timer of this._timers) clearInterval(timer)
    this._timers.length = 0
  }

  _nextPrice(seed = this._marketStep) {
    const move = Math.sin(seed / 8) * 0.0008 + seededNoise(seed + this.symbol.length) * 0.001
    return Math.max(0.0001, this._bar.close * (1 + move))
  }

  _emitKline() {
    if (this._destroyed || !this._bar) return
    const price = this._nextPrice()
    this._bar.close = price
    this._bar.high = Math.max(this._bar.high, price)
    this._bar.low = Math.min(this._bar.low, price)
    this._bar.volume += 1 + Math.abs(seededNoise(this._marketStep)) * 8

    const closed = Date.now() >= this._time + 60_000
    this.onKline({ ...this._bar, closed })
    if (closed) {
      this._time += 60_000
      this._bar = {
        time: this._time,
        open: price,
        high: price,
        low: price,
        close: price,
        volume: 0,
      }
    }
    this._marketStep++
  }

  _emitTrade() {
    if (this._destroyed || !this._bar) return
    const price = this._nextPrice(this._marketStep + this._tradeStep / 10)
    this.onTrade({
      time: Date.now(),
      price,
      qty: 0.1 + Math.abs(seededNoise(this._tradeStep * 3)) * 1.5,
      isSell: this._tradeStep % 2 === 0,
    })
    this._tradeStep++
  }

  _emitDepth() {
    if (this._destroyed || !this._bar) return
    this.onDepth(makeDepth(this.symbol, this._bar.close, this._depthStep++))
  }
}

export async function fetchKlineHistory(symbol) {
  return makeHistory(symbol)
}

export async function fetchOpenInterest(symbol) {
  return {
    oi: 1_200_000 + Math.sin(Date.now() / 20_000) * 75_000,
    time: Date.now(),
  }
}

export async function fetchOiHistory(symbol) {
  return makeOiHistory(makeHistory(symbol))
}
