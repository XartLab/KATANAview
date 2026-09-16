'use client'

// TradingView widget 明暗主题解析（CERE-357）。
// TradingView widget 只理解 light/dark 两态，且（iframe 形态下）不理解本终端的涨跌配色约定——
// 本终端 dark/tv 两个主题在这里都映射到 dark；'tv' 主题下 widget 内部涨跌配色仍是 TradingView
// 自己的红跌绿涨约定，iframe 隔离文档做不到覆盖，这是已记录的外部限制（见 receipt）。

import { useEffect, useState } from 'react'
import type { TvColorTheme } from './types'

export function resolveTvColorTheme(): TvColorTheme {
  if (typeof document === 'undefined') return 'dark'
  const c = document.documentElement.classList
  return c.contains('dark') || c.contains('tv') ? 'dark' : 'light'
}

/** 面板标准取色 hook：挂载即读真实值，切主题即时重取（复用 terminal-theme-change 事件约定）。 */
export function useTvColorTheme(): TvColorTheme {
  const [theme, setTheme] = useState<TvColorTheme>('dark')
  useEffect(() => {
    const update = () => setTheme(resolveTvColorTheme())
    update()
    window.addEventListener('terminal-theme-change', update)
    return () => window.removeEventListener('terminal-theme-change', update)
  }, [])
  return theme
}
