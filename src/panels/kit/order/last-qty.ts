// SPDX-License-Identifier: AGPL-3.0-only
import { createContext } from 'react'

// 每个品种上次下单用的数量：下次打开下单面板默认填它。存在浏览器本地（只是个便利，丢了回到「最小下单量」）。
const KEY = 'katana.orderTicket.lastQty'
const MAX_ENTRIES = 200

function read(): Record<string, string> {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(KEY) ?? '{}')
    return typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)
      ? (parsed as Record<string, string>)
      : {}
  } catch {
    return {}
  }
}

export function rememberedQty(instrument: string): string | null {
  const value = read()[instrument]
  return typeof value === 'string' && value !== '' ? value : null
}

export function rememberQty(instrument: string, qty: string): void {
  const text = qty.trim()
  if (text === '') return
  try {
    const all = read()
    delete all[instrument]
    const next = { ...all, [instrument]: text }
    const keys = Object.keys(next)
    for (const key of keys.slice(0, Math.max(0, keys.length - MAX_ENTRIES))) delete next[key]
    localStorage.setItem(KEY, JSON.stringify(next))
  } catch {
    // 存不了（隐私模式、配额）就不记
  }
}

// 独立模拟会话可以提供自己的数量记忆，避免和同源的日常工作台互相带入上次下单量。
export const PaperQuantityContext = createContext({ rememberedQty, rememberQty })
