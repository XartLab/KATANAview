'use client'

// 面板级主题取色单一来源：收敛原先散落在各面板组件里的 THEME_FALLBACK 副本。
//
// 铁律：涨/正向永远取 --term-up，跌/负向永远取 --term-down，红还是绿由主题决定
// （彭博主题 up=绿，TradingView/CN 主题 up=红），组件代码严禁硬编码红绿或反接。
//
// recharts 等图表库把颜色写进 SVG 属性，var(--x) 在属性里不生效，所以需要在
// 客户端解析成实际色值；theme-selector 切主题时派发 'terminal-theme-change'
// 自定义事件，useTermTheme 监听该事件即时重取（沿用 price-chart.tsx 既有约定）。

import { useEffect, useState } from 'react'

export type TermTheme = {
  /** 涨/正向 —— 永远来自 --term-up */
  up: string
  /** 跌/负向 —— 永远来自 --term-down */
  down: string
  /** 图表文字色 —— --term-chart-text */
  text: string
  /** 图表网格色 —— --term-chart-grid */
  grid: string
  /** 主色 —— --md-sys-color-primary */
  primary: string
  /** 数据系列强调色 —— --term-series-accent，缺失时回退到 primary */
  seriesAccent: string
}
// SSR / 水合首帧使用中性无蓝兜底；挂载后立即读取实际主题变量。
export const THEME_FALLBACK: TermTheme = {
  up: '#22ab94',
  down: '#f23645',
  text: '#8c8c8c',
  grid: '#2e2e2e',
  primary: '#dbdbdb',
  seriesAccent: '#b388ff',
}

/** 读取根元素 CSS 变量；无 DOM 环境（SSR / node 测试）返回空串，走兜底。 */
export function cssVar(name: string): string {
  if (typeof document === 'undefined') return ''
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim()
}

/** 立即读取当前主题色（缺失的变量落回 THEME_FALLBACK）。 */
export function readTermTheme(): TermTheme {
  const primary = cssVar('--md-sys-color-primary') || THEME_FALLBACK.primary
  const seriesAccent = cssVar('--term-series-accent')
  return {
    up: cssVar('--term-up') || THEME_FALLBACK.up,
    down: cssVar('--term-down') || THEME_FALLBACK.down,
    text: cssVar('--term-chart-text') || THEME_FALLBACK.text,
    grid: cssVar('--term-chart-grid') || THEME_FALLBACK.grid,
    primary,
    seriesAccent:
      seriesAccent || (typeof document === 'undefined' ? THEME_FALLBACK.seriesAccent : primary),
  }
}

/** 订阅主题切换事件；返回退订函数（useTermTheme 与测试共用）。 */
export function subscribeTermThemeChange(onChange: () => void): () => void {
  window.addEventListener('terminal-theme-change', onChange)
  return () => window.removeEventListener('terminal-theme-change', onChange)
}

/** 面板标准取色 hook：挂载即读真实值，切主题即时重取。 */
export function useTermTheme(): TermTheme {
  const [theme, setTheme] = useState<TermTheme>(THEME_FALLBACK)
  useEffect(() => {
    const update = () => setTheme(readTermTheme())
    update()
    return subscribeTermThemeChange(update)
  }, [])
  return theme
}
