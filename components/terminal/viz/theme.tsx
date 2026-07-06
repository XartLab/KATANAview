'use client'

// 图表库共享主题工具：沿用 backtest.tsx 的 cssVar 读取模式。
// recharts 把颜色写进 SVG 属性，var(--x) 在属性里不生效，
// 所以这里在客户端解析成实际色值，并监听 terminal-theme-change 重取。

import { useEffect, useState } from 'react'
import type { CSSProperties } from 'react'

export type VizTheme = {
  /** CN 约定：红涨 */
  up: string
  /** CN 约定：绿跌 */
  down: string
  primary: string
  accent: string
  text: string
  grid: string
  surface: string
  border: string
  muted: string
  onSurface: string
}

// 兜底色对齐默认加载主题（globals.css :root = Bloomberg 惯例 涨绿跌红），
// 与 lib/terminal-theme.ts THEME_FALLBACK / engine.ts / *-adapter 的兜底方向统一，
// 避免 SSR/水合前闪一帧反向色。最终呈现色恒由 cssVar('--term-up'/'--term-down') 覆盖。
const FALLBACK: VizTheme = {
  up: '#26a69a',
  down: '#ef5350',
  primary: '#2962ff',
  accent: '#5b9cff',
  text: '#9598a1',
  grid: '#2a2e39',
  surface: '#1e222d',
  border: '#2a2e39',
  muted: '#9598a1',
  onSurface: '#d1d4dc',
}

function cssVar(name: string): string {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim()
}

export function readVizTheme(): VizTheme {
  return {
    up: cssVar('--term-up') || FALLBACK.up,
    down: cssVar('--term-down') || FALLBACK.down,
    primary: cssVar('--md-sys-color-primary') || FALLBACK.primary,
    accent: cssVar('--md-sys-color-tertiary') || FALLBACK.accent,
    text: cssVar('--term-chart-text') || FALLBACK.text,
    grid: cssVar('--term-chart-grid') || FALLBACK.grid,
    surface: cssVar('--md-sys-color-surface-container') || FALLBACK.surface,
    border: cssVar('--md-sys-color-outline-variant') || FALLBACK.border,
    muted: cssVar('--md-sys-color-on-surface-variant') || FALLBACK.muted,
    onSurface: cssVar('--md-sys-color-on-surface') || FALLBACK.onSurface,
  }
}

export function useVizTheme(): VizTheme {
  const [theme, setTheme] = useState<VizTheme>(FALLBACK)
  useEffect(() => {
    const update = () => setTheme(readVizTheme())
    update()
    window.addEventListener('terminal-theme-change', update)
    return () => window.removeEventListener('terminal-theme-change', update)
  }, [])
  return theme
}

/** #rrggbb → rgba()；非 hex 输入原样返回 */
export function withAlpha(hex: string, alpha: number): string {
  const m = /^#([0-9a-f]{6})$/i.exec(hex.trim())
  if (!m) return hex
  const n = parseInt(m[1], 16)
  const r = (n >> 16) & 255
  const g = (n >> 8) & 255
  const b = n & 255
  return `rgba(${r}, ${g}, ${b}, ${alpha})`
}

/* ---------- recharts Tooltip 深色样式（HTML 层，可直接用 var()） ---------- */

export const TOOLTIP_CONTENT_STYLE: CSSProperties = {
  background: 'var(--md-sys-color-surface-container)',
  border: '1px solid var(--md-sys-color-outline-variant)',
  borderRadius: 4,
  padding: '4px 8px',
  fontSize: 11,
  lineHeight: 1.6,
  color: 'var(--md-sys-color-on-surface)',
}

export const TOOLTIP_LABEL_STYLE: CSSProperties = {
  color: 'var(--md-sys-color-on-surface-variant)',
}

export const TOOLTIP_ITEM_STYLE: CSSProperties = {
  color: 'var(--md-sys-color-on-surface)',
  padding: 0,
}
