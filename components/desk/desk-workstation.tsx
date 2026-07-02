'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { DockviewApi } from 'dockview-react'
import { KdFeedProvider, useKdFeed } from '@/lib/kd-feed/provider'
import { resolveSymbol } from '@/lib/kd-feed/fixtures'
import { registerDeskPanels } from '@/lib/panel-sdk/register-panels'
import { PanelRegistry } from '@/lib/panel-sdk/registry'
import { CommandRegistry, type CommandContext } from '@/lib/commands/command-registry'
import { DESK_PRESETS } from '@/lib/desk/presets'
import { ThemeSelector } from '@/components/theme-selector'
import { DeskDockSurface } from './desk-dock-surface'
import { GoBar } from './go-bar'
import { StatusBar } from './status-bar'

// 客户端登记面板与命令（幂等）
registerDeskPanels()

type Toast = { text: string; kind: 'info' | 'error' | 'ok'; id: number } | null

function Workstation() {
  const { source, activeSymbol, setActiveSymbol } = useKdFeed()
  const apiRef = useRef<DockviewApi | null>(null)
  const [deskId, setDeskId] = useState('live')
  const [toast, setToast] = useState<Toast>(null)
  const [addOpen, setAddOpen] = useState(false)
  const addMenuRef = useRef<HTMLElement & { open: boolean }>(null)
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null)

  const emit = useCallback((text: string, kind: 'info' | 'error' | 'ok' = 'info') => {
    setToast({ text, kind, id: Date.now() })
    if (toastTimer.current) clearTimeout(toastTimer.current)
    toastTimer.current = setTimeout(() => setToast(null), 3200)
  }, [])

  // 打开面板：若已存在同类型面板则聚焦，否则新增到活动组
  const openPanel = useCallback(
    (type: string, params?: Record<string, unknown>) => {
      const api = apiRef.current
      if (!api) return
      const def = PanelRegistry.get(type)
      const existing = api.panels.find((p) => p.params?.panelType === type)
      if (existing && !params?.symbol) {
        existing.api.setActive()
        return
      }
      const id = `${type}-${Date.now()}`
      api.addPanel({
        id,
        component: 'default',
        title: def?.title ?? type,
        params: { panelType: type, ...(params ?? {}) },
      })
    },
    [],
  )

  const loadDesk = useCallback((preset: string) => {
    setDeskId(preset)
  }, [])

  // 构造命令上下文
  const ctx = useMemo<CommandContext>(
    () => ({
      setActiveSymbol: (raw: string) => setActiveSymbol(raw),
      activeSymbol,
      openPanel,
      loadDesk,
      setSpeed: (m) => source.setSpeed(m),
      setQuality: (q) => source.setQuality(q),
      resolveSymbol: (raw) => resolveSymbol(raw),
      emit,
    }),
    [activeSymbol, setActiveSymbol, openPanel, loadDesk, source, emit],
  )

  const runCommand = useCallback(
    (line: string) => CommandRegistry.execute(line, ctx),
    [ctx],
  )

  // 重置当前 desk 布局
  const resetDesk = useCallback(() => {
    try {
      localStorage.removeItem(`kd-desk-layout:${deskId}`)
    } catch {
      /* ignore */
    }
    // 触发重建：切走再切回
    const cur = deskId
    setDeskId('__reset__')
    requestAnimationFrame(() => setDeskId(cur))
    emit('已重置当前工作台布局', 'ok')
  }, [deskId, emit])

  // 同步 add-menu 关闭
  useEffect(() => {
    const el = addMenuRef.current
    if (!el) return
    const onClosed = () => setAddOpen(false)
    el.addEventListener('closed', onClosed)
    return () => el.removeEventListener('closed', onClosed)
  }, [])

  const categories = useMemo(() => PanelRegistry.byCategory(), [])

  return (
    <div className="desk">
      <header className="desk-header">
        <div className="desk-brand">
          <md-icon aria-hidden="true" class="desk-logo">hub</md-icon>
          <span className="desk-title">KD 终端</span>
        </div>

        <nav className="desk-tabs" aria-label="工作台">
          {DESK_PRESETS.map((d) => (
            <button
              key={d.id}
              className={`desk-tab ${deskId === d.id ? 'is-active' : ''}`}
              onClick={() => setDeskId(d.id)}
              title={d.description}
            >
              <md-icon aria-hidden="true">{d.icon}</md-icon>
              {d.name}
            </button>
          ))}
        </nav>

        <div className="desk-go">
          <GoBar onExecute={runCommand} />
        </div>

        <div className="desk-actions">
          <span className="desk-active-sym mono" title="当前标的">
            {activeSymbol}
          </span>

          <md-icon-button
            id="add-panel-anchor"
            aria-label="添加面板"
            onClick={() => setAddOpen((v) => !v)}
          >
            <md-icon>add</md-icon>
          </md-icon-button>
          <md-menu
            ref={addMenuRef as never}
            anchor="add-panel-anchor"
            positioning="popover"
            open={addOpen || undefined}
            anchor-corner="end-start"
            menu-corner="start-start"
          >
            {Object.entries(categories).map(([cat, defs]) => [
              <md-menu-item key={`h-${cat}`} disabled>
                <div slot="headline" className="desk-menu-cat">
                  {CATEGORY_LABEL[cat] ?? cat}
                </div>
              </md-menu-item>,
              ...defs.map((d) => (
                <md-menu-item
                  key={d.type}
                  onClick={() => {
                    openPanel(d.type)
                    setAddOpen(false)
                  }}
                >
                  <md-icon slot="start">{d.icon}</md-icon>
                  <div slot="headline">{d.title}</div>
                  <div slot="supporting-text">{d.description}</div>
                </md-menu-item>
              )),
            ])}
          </md-menu>

          <md-icon-button aria-label="重置布局" onClick={resetDesk}>
            <md-icon>restart_alt</md-icon>
          </md-icon-button>

          <ThemeSelector />
        </div>
      </header>

      <main className="desk-surface" aria-label="停靠工作区">
        {deskId !== '__reset__' && (
          <DeskDockSurface
            deskId={deskId}
            onApiReady={(api) => {
              apiRef.current = api
            }}
          />
        )}
      </main>

      <StatusBar />

      {toast && (
        <div className={`desk-toast desk-toast-${toast.kind}`} role="status">
          {toast.text}
        </div>
      )}
    </div>
  )
}

const CATEGORY_LABEL: Record<string, string> = {
  market: '行情',
  depth: '深度盘口',
  chart: '图表',
  research: '研究',
  risk: '风控',
  ops: '运行/审计',
  news: '资讯',
}

export function DeskWorkstation() {
  return (
    <KdFeedProvider>
      <Workstation />
    </KdFeedProvider>
  )
}
