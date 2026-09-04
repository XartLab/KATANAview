'use client'

import { useCallback, useEffect, useRef, useState } from 'react'

export type ThemeId = 'light' | 'dark' | 'tv'

const THEMES: { id: ThemeId; label: string; icon: string }[] = [
  { id: 'dark', label: '彭博 · 深色', icon: 'dark_mode' },
  { id: 'light', label: '彭博 · 浅色', icon: 'light_mode' },
  { id: 'tv', label: 'TradingView', icon: 'candlestick_chart' },
]

export function applyTheme(id: ThemeId) {
  const c = document.documentElement.classList
  c.remove('dark', 'tv')
  if (id === 'dark') c.add('dark')
  else if (id === 'tv') c.add('tv')
  try {
    localStorage.setItem('terminal-theme', id)
  } catch {}
  // 通知图表等需要读取 CSS 变量的组件重新取色
  window.dispatchEvent(new CustomEvent('terminal-theme-change', { detail: id }))
}

export function ThemeSelector({
  value,
  onChange,
}: {
  value?: ThemeId
  onChange?: (theme: ThemeId) => void
} = {}) {
  const [internalCurrent, setInternalCurrent] = useState<ThemeId>('dark')
  const [open, setOpen] = useState(false)
  const menuRef = useRef<HTMLElement & { open: boolean }>(null)
  const current = value ?? internalCurrent

  useEffect(() => {
    if (value !== undefined) return
    let active = true
    queueMicrotask(() => {
      if (!active) return
      const c = document.documentElement.classList
      setInternalCurrent(c.contains('tv') ? 'tv' : c.contains('dark') ? 'dark' : 'light')
    })
    return () => {
      active = false
    }
  }, [value])

  // 同步 md-menu 关闭事件（点击外部 / Esc）
  useEffect(() => {
    const el = menuRef.current
    if (!el) return
    const onClosed = () => setOpen(false)
    el.addEventListener('closed', onClosed)
    return () => el.removeEventListener('closed', onClosed)
  }, [])

  const select = useCallback(
    (id: ThemeId) => {
      if (value === undefined) {
        applyTheme(id)
        setInternalCurrent(id)
      }
      onChange?.(id)
      setOpen(false)
    },
    [onChange, value],
  )

  const active = THEMES.find((t) => t.id === current) ?? THEMES[0]

  return (
    <span className="theme-selector">
      <md-icon-button
        id="theme-anchor"
        aria-label="切换主题"
        onClick={() => setOpen((v: boolean) => !v)}
      >
        <md-icon>{active.icon}</md-icon>
      </md-icon-button>
      <md-menu
        ref={menuRef as never}
        anchor="theme-anchor"
        positioning="popover"
        open={open || undefined}
        anchor-corner="end-start"
        menu-corner="start-start"
      >
        {THEMES.map((t) => (
          <md-menu-item
            key={t.id}
            selected={t.id === current || undefined}
            onClick={() => select(t.id)}
          >
            <md-icon slot="start">{t.icon}</md-icon>
            <div slot="headline">{t.label}</div>
          </md-menu-item>
        ))}
      </md-menu>
    </span>
  )
}
