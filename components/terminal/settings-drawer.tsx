'use client'

// SettingsDrawer：通用设置抽屉——按 FieldSpec[] schema 渲染 boolean/select/number 三种字段
// （issue #8 契约，issue #19 是第一个真正消费方：K线面板的指标参数）。改动即时回调 onChange，
// 不设"保存"按钮——调用方决定何时写回 PanelInstance.config（价格图走 setWorkspace，随工作区持久化）。
// 视觉复用 panel-container.tsx 的 AnchoredPopover 定位模式：portal 到 document.body，
// 按锚点按钮的 getBoundingClientRect 定位，逃离 .grid-panel 的 overflow:hidden 裁切。

import { useEffect, useLayoutEffect, useRef, useState, type ChangeEvent, type ReactNode, type RefObject } from 'react'
import { createPortal } from 'react-dom'
import type { FieldSpec } from '@/lib/panel-spec'

export function SettingsPopover({
  anchorRef,
  onRequestClose,
  children,
}: {
  anchorRef: RefObject<HTMLElement | null>
  onRequestClose: () => void
  children: ReactNode
}) {
  const [pos, setPos] = useState<{ top: number; right: number } | null>(null)
  const popoverRef = useRef<HTMLDivElement>(null)

  useLayoutEffect(() => {
    const anchor = anchorRef.current
    if (!anchor) return
    const rect = anchor.getBoundingClientRect()
    setPos({ top: rect.bottom + 2, right: Math.max(8, window.innerWidth - rect.right) })
  }, [anchorRef])

  useEffect(() => {
    function onDocClick(e: MouseEvent) {
      const target = e.target as Node
      if (popoverRef.current?.contains(target)) return
      if (anchorRef.current?.contains(target)) return
      onRequestClose()
    }
    // 延后一 tick：避免捕获到"打开抽屉"这次点击自身冒泡（同 panel-container.tsx AnchoredPopover 套路）
    const timer = setTimeout(() => document.addEventListener('mousedown', onDocClick), 0)
    return () => {
      clearTimeout(timer)
      document.removeEventListener('mousedown', onDocClick)
    }
  }, [anchorRef, onRequestClose])

  if (!pos) return null
  return createPortal(
    <div
      ref={popoverRef}
      className="settings-drawer no-drag"
      style={{ position: 'fixed', top: pos.top, right: pos.right }}
      role="dialog"
      aria-label="面板设置"
    >
      {children}
    </div>,
    document.body,
  )
}

/** 单字段渲染器（boolean / select / number）——FieldSpecForm 与 CERE-340 的分 tab 设置对话框共用，控件皮肤同 .settings-field */
export function FieldRow({
  field,
  value,
  onChange,
}: {
  field: FieldSpec
  value: boolean | string | number
  onChange: (next: boolean | string | number) => void
}) {
  if (field.kind === 'boolean') {
    return (
      <label className="settings-field settings-field-flag">
        <input
          type="checkbox"
          checked={Boolean(value)}
          onChange={(e: ChangeEvent<HTMLInputElement>) => onChange(e.currentTarget.checked)}
        />
        <span className="md-typescale-body-small">{field.label}</span>
      </label>
    )
  }

  if (field.kind === 'select') {
    return (
      <label className="settings-field">
        <span className="md-typescale-body-small">{field.label}</span>
        <select
          value={String(value)}
          onChange={(e: ChangeEvent<HTMLSelectElement>) => onChange(e.currentTarget.value)}
        >
          {(field.options ?? []).map((opt) => (
            <option key={opt.value} value={opt.value}>
              {opt.label}
            </option>
          ))}
        </select>
      </label>
    )
  }

  // number
  return (
    <label className="settings-field">
      <span className="md-typescale-body-small">{field.label}</span>
      <input
        type="number"
        step="any"
        value={String(value)}
        onChange={(e: ChangeEvent<HTMLInputElement>) => {
          const n = Number(e.currentTarget.value)
          onChange(Number.isFinite(n) ? n : 0)
        }}
      />
    </label>
  )
}

/**
 * FieldSpec 通用渲染器：给定 schema + 当前值，逐字段渲染表单控件，任意一项改动即调用 onChange
 * 传回"整份合并后的新值对象"（调用方不需要自己 merge）。未出现在 values 里的 key 落回 schema 的 default。
 */
export function FieldSpecForm({
  schema,
  values,
  onChange,
}: {
  schema: FieldSpec[]
  values: Record<string, boolean | string | number>
  onChange: (next: Record<string, boolean | string | number>) => void
}) {
  return (
    <div className="settings-field-list">
      {schema.map((field) => (
        <FieldRow
          key={field.key}
          field={field}
          value={values[field.key] ?? field.default}
          onChange={(next) => onChange({ ...values, [field.key]: next })}
        />
      ))}
    </div>
  )
}
