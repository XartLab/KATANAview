// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { useId, type KeyboardEvent } from 'react'
import { countRows, type SettingsObject, type SettingsSegment } from './settings-model'
import type { Settings } from './types'

// 设置窗左边的竖排分类（照 TradingView 设置窗：全部可见，不折叠、不收进菜单）。分类按段排，每段一个小标题；分类前是两位序号，
// 后面是项数；当前项 bg-000 底、左边 2px 橙条带光（样子见 settings-window.css）。分类下面单列「图上的指标」，点了右边显示它的参数。
// 它们是一排竖向页签（WAI-ARIA tabs）：上下键换页并跟着选中，Home / End 到头尾。

export function SettingsNav({
  segments,
  layers,
  currentTab,
  currentLayer,
  settings,
  searching,
  onSelect,
}: {
  segments: readonly SettingsSegment[]
  layers: readonly SettingsObject[]
  currentTab: string | null
  currentLayer: string | null
  settings: Settings
  /** 搜索中：左边没有「当前页」，筛出来的行跨各页显示。 */
  searching: boolean
  onSelect: (id: string) => void
}) {
  const { t } = useLingui()
  const uid = useId()
  const ids = [...segments.flatMap((segment) => segment.tabs.map((tab) => tab.id)), ...layers.map((layer) => layer.id)]
  const current = currentLayer ?? currentTab
  // 只有一个分类能拿 Tab 焦点（roving）：当前这个；当前不在列表里（搜索中、没列出的分类）时是第一个。
  const entry = ids.includes(current ?? '') ? current : ids[0]

  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    const index = ids.indexOf(current ?? '')
    const next =
      event.key === 'ArrowDown'
        ? (index + 1) % ids.length
        : event.key === 'ArrowUp'
          ? (index - 1 + ids.length) % ids.length
          : event.key === 'Home'
            ? 0
            : event.key === 'End'
              ? ids.length - 1
              : -1
    if (next < 0 || ids.length === 0) return
    event.preventDefault()
    onSelect(ids[next])
    requestAnimationFrame(() => document.getElementById(`${uid}-${ids[next]}`)?.focus())
  }

  const numbered = ids.slice(0, ids.length - layers.length)
  return (
    <nav className="kc-setwin-nav" aria-label={t`设置分类`}>
      <div role="tablist" aria-orientation="vertical" aria-label={t`设置分类`} onKeyDown={onKeyDown}>
        {segments.map((segment, at) => (
          <div key={segment.name ?? `segment-${at}`} role="presentation" className="kc-setwin-seg">
            {segment.name !== null && (
              <span className="kc-setwin-seg-name" aria-hidden>
                {segment.name}
              </span>
            )}
            {segment.tabs.map((tab) => {
              const on = !searching && currentLayer === null && currentTab === tab.id
              const rows = tab.placeholder ? 0 : countRows(tab, settings)
              return (
                <button
                  key={tab.id}
                  id={`${uid}-${tab.id}`}
                  type="button"
                  role="tab"
                  aria-selected={on}
                  tabIndex={entry === tab.id ? 0 : -1}
                  className="kc-setwin-cat"
                  onClick={() => onSelect(tab.id)}
                >
                  <i aria-hidden>{String(numbered.indexOf(tab.id) + 1).padStart(2, '0')}</i>
                  <span>{tab.name}</span>
                  <em aria-hidden>{rows > 0 ? rows : ''}</em>
                </button>
              )
            })}
          </div>
        ))}
        {layers.length > 0 && (
          <div role="presentation" className="kc-setwin-seg">
            <span className="kc-setwin-seg-name" aria-hidden>
              {t`图上的指标`}
            </span>
            {layers.map((layer) => (
              <button
                key={layer.id}
                id={`${uid}-${layer.id}`}
                type="button"
                role="tab"
                aria-selected={currentLayer === layer.id}
                tabIndex={entry === layer.id ? 0 : -1}
                className="kc-setwin-cat"
                onClick={() => onSelect(layer.id)}
              >
                <i
                  aria-hidden
                  className={`kc-setwin-dot${layer.layer?.hidden ? ' is-hidden' : ''}`}
                  style={layer.color ? { background: layer.color } : undefined}
                />
                <span>{layer.name}</span>
              </button>
            ))}
          </div>
        )}
      </div>
    </nav>
  )
}
