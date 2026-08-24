'use client'

// 图表库共享主题工具：沿用 backtest.tsx 的 cssVar 读取模式。
// recharts 把颜色写进 SVG 属性，var(--x) 在属性里不生效，
// 所以这里在客户端解析成实际色值，并监听 terminal-theme-change 重取。

import { useEffect, useState } from 'react'
import type { CSSProperties } from 'react'

export type VizTheme = {
  /** Rising / positive */
  up: string
  /** Falling / negative */
  down: string
  /** Primary data-series accent */
  primary: string
  /** Secondary data-series accent */
  accent: string
  text: string
  grid: string
  surface: string
  border: string
  muted: string
  onSurface: string
}

// SSR / 水合首帧使用中性无蓝兜底；挂载后读取实际主题与数据系列变量。
const FALLBACK: VizTheme = {
  up: '#22ab94',
  down: '#f23645',
  primary: '#b388ff',
  accent: '#ff9f43',
  text: '#8c8c8c',
  grid: '#2e2e2e',
  surface: '#1d1d1d',
  border: '#2e2e2e',
  muted: '#8c8c8c',
  onSurface: '#dbdbdb',
}

function cssVar(name: string): string {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim()
}

export function readVizTheme(): VizTheme {
  return {
    up: cssVar('--term-up') || FALLBACK.up,
    down: cssVar('--term-down') || FALLBACK.down,
    primary: cssVar('--term-series-accent') || cssVar('--md-sys-color-primary') || FALLBACK.primary,
    accent:
      cssVar('--term-series-secondary') || cssVar('--md-sys-color-tertiary') || FALLBACK.accent,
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
