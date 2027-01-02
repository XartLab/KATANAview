// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { createElement, type KeyboardEvent } from 'react'
import { scheduleAnimationFrame } from '../../../time/ui-clock'
import type { SettingsTab } from './settings-model'
import { tabIcon } from './tab-icons'

// 设置栏左边的竖排页签栏（#1832）：一页一行，当前页 bg-000 + 左 2px 橙，悬停 bg-400（皮肤在 panel.css 的 .k-rail-item，
// 应用设置窗的左栏用同一组类名）。键盘：↑↓ 换页签（跟着选中，WAI-ARIA 的自动激活），Home / End 到头尾。

function TabIcon({ id }: { id: string }) {
  return createElement(tabIcon(id), { 'aria-hidden': true })
}

export function SettingsRail({
  uid,
  tabs,
  current,
  onSelect,
}: {
  uid: string
  tabs: readonly SettingsTab[]
  current: string | null
  onSelect: (id: string) => void
}) {
  const { t } = useLingui()
  const currentIndex = tabs.findIndex((item) => item.id === current)
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const next =
      event.key === 'ArrowDown'
        ? (currentIndex + 1) % tabs.length
        : event.key === 'ArrowUp'
          ? (currentIndex - 1 + tabs.length) % tabs.length
          : event.key === 'Home'
            ? 0
            : event.key === 'End'
              ? tabs.length - 1
              : -1
    if (next < 0) return
    event.preventDefault()
    onSelect(tabs[next].id)
    scheduleAnimationFrame(() => document.getElementById(`${uid}-tab-${tabs[next].id}`)?.focus())
  }
  return (
    <div role="tablist" aria-orientation="vertical" aria-label={t`设置页签`} className="k-rail" onKeyDown={onKeyDown}>
      {tabs.map((item) => (
        <button
          key={item.id}
          id={`${uid}-tab-${item.id}`}
          type="button"
          role="tab"
          aria-selected={item.id === current}
          aria-controls={`${uid}-panel`}
          tabIndex={item.id === current ? 0 : -1}
          className="k-rail-item"
          onClick={() => onSelect(item.id)}
        >
          <TabIcon id={item.id} />
          <span>{item.name}</span>
        </button>
      ))}
    </div>
  )
}
