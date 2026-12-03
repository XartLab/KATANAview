// SPDX-License-Identifier: AGPL-3.0-only
const symbols: Record<string, string> = {
  'BTCUSDT-PERP.OKX': 'BTC-USDT-SWAP',
  'ETHUSDT-PERP.OKX': 'ETH-USDT-SWAP',
}
const scales: Record<string, string> = {
  M1: '1m',
  M3: '3m',
  M5: '5m',
  M15: '15m',
  H1: '1h',
  H4: '4h',
  H12: '12h',
  D: '1d',
  D3: '3d',
}

export function forecastTarget(symbol: string, timeframe: string, barType: string, replay: boolean) {
  const instrument = Object.hasOwn(symbols, symbol) ? symbols[symbol] : undefined
  const scale = Object.hasOwn(scales, timeframe) ? scales[timeframe] : undefined
  return !replay && barType === 'time' && instrument && scale ? { symbol: instrument, scale } : null
}
