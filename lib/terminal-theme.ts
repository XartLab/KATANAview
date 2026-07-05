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
}

// 兜底色仅在 SSR / CSS 变量缺失时生效，取收敛前多数副本的共识值
// （up=绿 down=红，与默认「彭博」主题同向）。
export const THEME_FALLBACK: TermTheme = {
  up: '#26a69a',
  down: '#ef5350',
  text: '#9598a1',
  grid: '#2a2e39',
  primary: '#8ab4f8',
}

/** 读取根元素 CSS 变量；无 DOM 环境（SSR / node 测试）返回空串，走兜底。 */
export function cssVar(name: string): string {
  if (typeof document === 'undefined') return ''
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim()
}

/** 立即读取当前主题色（缺失的变量落回 THEME_FALLBACK）。 */
export function readTermTheme(): TermTheme {
  return {
    up: cssVar('--term-up') || THEME_FALLBACK.up,
    down: cssVar('--term-down') || THEME_FALLBACK.down,
    text: cssVar('--term-chart-text') || THEME_FALLBACK.text,
    grid: cssVar('--term-chart-grid') || THEME_FALLBACK.grid,
    primary: cssVar('--md-sys-color-primary') || THEME_FALLBACK.primary,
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
