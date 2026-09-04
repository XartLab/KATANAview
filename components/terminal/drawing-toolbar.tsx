'use client'

// Phase 4.1 绘图工具共享工具栏：orderflow-chart（ofc 引擎）与 price-chart（DrawingsPrimitive）
// 共用同一组按钮/图标/导入导出交互，避免两处重复。纯受控组件：工具状态与数据都归宿主面板管。
//
// 导入交互：隐藏 <input type="file"> 读 JSON 文本后交给宿主 parse（宿主用 lib/drawing-model 校验）。
// 导出交互：宿主把 serializeDrawings 后的 JSON 交给本组件的 downloadDrawingsJson() 触发下载。

import { useRef } from 'react'
import type { DrawingType } from '@/lib/drawing-model'

const TOOLS: Array<{ type: DrawingType; icon: string; label: string }> = [
  { type: 'marker', icon: 'push_pin', label: '标记' },
  { type: 'trendline', icon: 'trending_up', label: '趋势线' },
  { type: 'horizontal', icon: 'horizontal_rule', label: '水平线' },
  { type: 'executionArrow', icon: 'offline_bolt', label: '执行箭头' },
]

export type DrawingsToolbarProps = {
  activeTool: DrawingType | null
  onSelectTool: (tool: DrawingType | null) => void
  onClear: () => void
  onExport: () => void
  onImportText: (text: string) => void
  disabled?: boolean
}

export function DrawingsToolbar({
  activeTool,
  onSelectTool,
  onClear,
  onExport,
  onImportText,
  disabled,
}: DrawingsToolbarProps) {
  const fileRef = useRef<HTMLInputElement>(null)

  return (
    <div className="drawing-toolbar no-drag" role="toolbar" aria-label="绘图工具">
      {TOOLS.map(({ type, icon, label }) => (
        <button
          key={type}
          type="button"
          className={`drawing-toolbar-btn${activeTool === type ? ' is-active' : ''}`}
          aria-label={label}
          title={label}
          disabled={disabled}
          onClick={() => onSelectTool(activeTool === type ? null : type)}
        >
          <md-icon aria-hidden="true">{icon}</md-icon>
        </button>
      ))}
      <span className="drawing-toolbar-divider" aria-hidden="true" />
      <button
        type="button"
        className="drawing-toolbar-btn"
        aria-label="清除绘图"
        title="清除绘图"
        disabled={disabled}
        onClick={onClear}
      >
        <md-icon aria-hidden="true">delete</md-icon>
      </button>
      <button
        type="button"
        className="drawing-toolbar-btn"
        aria-label="导出 JSON"
        title="导出 JSON"
        disabled={disabled}
        onClick={onExport}
      >
        <md-icon aria-hidden="true">download</md-icon>
      </button>
      <button
        type="button"
        className="drawing-toolbar-btn"
        aria-label="导入 JSON"
        title="导入 JSON"
        disabled={disabled}
        onClick={() => fileRef.current?.click()}
      >
        <md-icon aria-hidden="true">upload</md-icon>
      </button>
      {activeTool && (
        <>
          <span className="drawing-toolbar-divider" aria-hidden="true" />
          <button
            type="button"
            className="drawing-toolbar-btn is-exit"
            aria-label="退出绘图"
            title="退出绘图 (Esc)"
            onClick={() => onSelectTool(null)}
          >
            <md-icon aria-hidden="true">close</md-icon>
          </button>
        </>
      )}
      <input
        ref={fileRef}
        type="file"
        accept="application/json,.json"
        aria-hidden="true"
        tabIndex={-1}
        style={{ display: 'none' }}
        onChange={(e) => {
          const file = e.target.files?.[0]
          e.target.value = '' // 允许重复导入同一文件
          if (!file) return
          void file.text().then(onImportText).catch(() => undefined)
        }}
      />
    </div>
  )
}

/** 触发浏览器下载一个 .json 文件（宿主把 serializeDrawings 的产物传进来）。 */
export function downloadDrawingsJson(json: string, symbol: string) {
  try {
    const blob = new Blob([json], { type: 'application/json' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `drawings-${symbol}.json`
    document.body.appendChild(a)
    a.click()
    a.remove()
    URL.revokeObjectURL(url)
  } catch {
    // 下载不可用（如测试环境）时静默忽略——不影响面板其他功能
  }
}
