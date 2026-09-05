'use client'

// settings-tab-dialog.tsx —— 分 tab 设置对话框的通用壳（CERE-341 从 CERE-340 的 Footprint Settings 对话框抽出，两处共用）。
// 对标 TapeDelta settings-01 版式：左侧 tab 列（图标 + 名，ArrowUp / ArrowDown 切换），右侧 tabpanel 由调用方渲染，
// 底部 Reset / Save（Save 只关窗）；Esc（document 捕获期拦截，开窗期间引擎 / 其它面板快捷键不响应）/ 背景点击 / 右上 × 也关窗；
// 打开时焦点进当前 tab 按钮，关闭后还给触发它的齿轮按钮。portal 到 body 逃离面板 overflow:hidden。
// 壳不持有任何设置状态——tab 由调用方受控（initialTab / 切换回调），字段渲染与 Reset 语义都在调用方。
// 样式只用 --md-sys-color-* 主题变量（settings-tab-dialog.module.css），不新增 npm 依赖。

import { useEffect, useId, useRef, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import styles from './settings-tab-dialog.module.css'

export type SettingsTabMeta = { label: string; icon: string; hint: string }

export function SettingsTabDialog<T extends string>({
  title,
  kicker = '改动即时生效 · Save 只是关窗',
  tabs,
  tabMeta,
  tab,
  onTabChange,
  onReset,
  onClose,
  resetTitle = '所有 tab 的设置项恢复出厂默认（立即生效）',
  closeLabel = '关闭设置',
  tablistLabel = '设置分类',
  children,
}: {
  title: string
  kicker?: string
  tabs: readonly T[]
  tabMeta: Record<T, SettingsTabMeta>
  tab: T
  onTabChange: (tab: T) => void
  onReset: () => void
  onClose: () => void
  resetTitle?: string
  /** 右上 × 的 aria-label（两个对话框各自不同，便于测试 / 读屏区分） */
  closeLabel?: string
  tablistLabel?: string
  /** 当前 tab 的内容（调用方按 tab 渲染） */
  children: ReactNode
}) {
  const dialogRef = useRef<HTMLDivElement>(null)
  const baseId = useId()
  // 回调经 ref 读最新闭包：挂载期 effect 只跑一次，宿主传内联箭头也不会反复重挂 / 抢焦点
  const onCloseRef = useRef(onClose)
  useEffect(() => {
    onCloseRef.current = onClose
  })

  useEffect(() => {
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null
    dialogRef.current?.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]')?.focus()
    function onKeyDown(e: KeyboardEvent) {
      if (e.key !== 'Escape') return
      e.preventDefault()
      e.stopPropagation()
      onCloseRef.current()
    }
    document.addEventListener('keydown', onKeyDown, true)
    return () => {
      document.removeEventListener('keydown', onKeyDown, true)
      previous?.focus()
    }
  }, [])

  function onTabKeyDown(e: ReactKeyboardEvent<HTMLButtonElement>) {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return
    e.preventDefault()
    const i = tabs.indexOf(tab)
    const next = tabs[(i + (e.key === 'ArrowDown' ? 1 : tabs.length - 1)) % tabs.length]
    onTabChange(next)
    // useId 的 id 含 ":" / "«"，走 getElementById 而不是选择器（jsdom 也没有 CSS.escape）
    document.getElementById(`${baseId}-tab-${next}`)?.focus()
  }

  const dialog = (
    <div
      className={`${styles.backdrop} no-drag`}
      role="presentation"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onCloseRef.current()
      }}
    >
      <div ref={dialogRef} className={styles.dialog} role="dialog" aria-modal="true" aria-labelledby={`${baseId}-title`}>
        <header className={styles.header}>
          <span id={`${baseId}-title`} className={`${styles.title} md-typescale-title-small`}>
            {title}
          </span>
          <span className={`${styles.kicker} md-typescale-label-small`}>{kicker}</span>
          <button type="button" className={styles.close} aria-label={closeLabel} onClick={onClose}>
            <md-icon aria-hidden="true">close</md-icon>
          </button>
        </header>
        <div className={styles.body}>
          <nav className={styles.tabs} role="tablist" aria-orientation="vertical" aria-label={tablistLabel}>
            {tabs.map((t) => {
              const meta = tabMeta[t]
              const active = t === tab
              return (
                <button
                  key={t}
                  id={`${baseId}-tab-${t}`}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  aria-controls={`${baseId}-panel-${t}`}
                  tabIndex={active ? 0 : -1}
                  title={meta.hint}
                  className={`${styles.tab}${active ? ` ${styles.tabActive}` : ''}`}
                  onClick={() => onTabChange(t)}
                  onKeyDown={onTabKeyDown}
                >
                  <md-icon aria-hidden="true">{meta.icon}</md-icon>
                  <span>{meta.label}</span>
                </button>
              )
            })}
          </nav>
          <div id={`${baseId}-panel-${tab}`} className={styles.content} role="tabpanel" aria-labelledby={`${baseId}-tab-${tab}`}>
            {children}
          </div>
        </div>
        <footer className={styles.footer}>
          <button type="button" className={styles.btnQuiet} title={resetTitle} onClick={onReset}>
            Reset
          </button>
          <button type="button" className={styles.btnPrimary} title="关闭对话框（改动已即时生效）" onClick={onClose}>
            Save
          </button>
        </footer>
      </div>
    </div>
  )
  return createPortal(dialog, document.body)
}
