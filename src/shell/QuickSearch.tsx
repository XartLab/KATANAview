// SPDX-License-Identifier: AGPL-3.0-only
import { textOf } from '../i18n/text'
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@katana-ui/react'
import { msg } from '@lingui/core/macro'
import { useLingui } from '@lingui/react/macro'
import { useSelector } from '@tanstack/react-store'
import {
  ChartSpline,
  Clock,
  LayoutPanelLeft,
  Search,
  Settings2,
  SquareChevronRight,
  X,
  type LucideIcon,
} from 'lucide-react'
import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import { hotkeyKeys } from '../hotkeys/match'
import { sourceText } from '../i18n/names'
import { useLocaleLoaded } from '../i18n/use-locale-loaded'
import type { HotkeyId } from '../hotkeys/hotkey-table'
import { usePackTools } from '../analysis/pack-tools'
import { availableIn, CATALOG_ITEMS } from '../panels/catalog'
import { packToolItem } from '../panels/pack-catalog'
import { ALL_DRAWING_TOOLS, toolIcon } from '../panels/chart/drawings'
import { INDICATORS } from '../panels/chart/indicators'
import { SCALES } from '../panels/chart/shared'
import { timeframes } from '../panels/kit/timeframe-presets'
import type { ShellDialog } from '../panels/kit/types'
import { closeAutoFocus, useFinalFocus } from '../ui/focus-return'
import { Keys } from '../ui/Keys'
import type { ConsoleWorkspace } from '../workspace/model'
import { MAIN_ID, NARROW_WIDTH } from '../workspace/WorkspaceCanvas'
import type { ConsoleController } from '../workspace/store'
import {
  quickSearchChart,
  quickSearchDefault,
  quickSearchEntries,
  runQuickSearch,
  searchQuickSearch,
  type QuickSearchEntry,
  type QuickSearchHit,
  type QuickSearchKind,
} from './quick-search-model'
import { SETTINGS_PAGES } from './settings-pages'

// 命令搜索（#697）：Ctrl / ⌘ + K 打开（键在快捷键表里，动作 quickSearch.open）。功能照 TradingView 的 Quick Search，
// 外观沿用指标库的浮层搜索（照 OpenMarket：遮罩、58 高的搜索卡、圆角 16 的结果卡）；行是一行一条，行尾写类别与快捷键。
// 搜什么、怎么排、选了以后经哪个入口做都在 quick-search-model.ts；图表的改动只走 panelAction。
// ↑↓ 走行、回车做选中的那一条、Esc 关；做成了就关上并记进「最近」，没做成在底下写原因、窗口不关。

/** 行尾写的类别（说的是选了会做什么）。 */
const KIND_NAMES = {
  drawing: msg`画图工具`,
  indicator: msg`添加指标`,
  command: msg`命令`,
  timeframe: msg`切换周期`,
  setting: msg`设置`,
  panel: msg`新开面板`,
} as const

const KIND_ICONS: Record<QuickSearchKind, LucideIcon> = {
  drawing: ChartSpline,
  indicator: ChartSpline,
  command: SquareChevronRight,
  timeframe: Clock,
  setting: Settings2,
  panel: LayoutPanelLeft,
}

const iconOf = (entry: QuickSearchEntry): LucideIcon =>
  entry.kind === 'drawing' ? toolIcon(entry.id.slice('drawing:'.length)) : KIND_ICONS[entry.kind]

type Section = { title: string; hits: QuickSearchHit[] }

export function QuickSearch({
  open,
  onClose,
  controller,
  workspace,
  openDialog,
}: {
  open: boolean
  onClose: () => void
  controller: ConsoleController
  workspace: ConsoleWorkspace
  openDialog: (dialog: ShellDialog) => void
}) {
  const { i18n, t } = useLingui()
  // 指标的英文原名是搜索别名，英文目录加载好以后重算条目。
  const enReady = useLocaleLoaded('en')
  const returnFocus = useFinalFocus()
  const recents = useSelector(controller.store, (state) => state.prefs.quickSearchRecents)
  const [query, setQuery] = useState('')
  const [active, setActive] = useState(0)
  const [message, setMessage] = useState<string | null>(null)
  // 选的是「打开某个窗口」时，关上命令搜索不把焦点还给原来的入口（不然会从刚打开的窗口里抢走焦点）。
  const keepFocus = useRef(false)
  const listId = useId()

  // 主区窄到只显示聚焦的格子时只对那一格（跟 WorkspaceCanvas 同一个宽度界）。打开时量一次就够：开着命令搜索不会改主区宽度。
  const main = typeof document === 'undefined' ? null : document.getElementById(MAIN_ID)
  const chartId = quickSearchChart(workspace, main !== null && main.clientWidth < NARROW_WIDTH)
  const packTools = usePackTools()
  const entries = useMemo(
    () =>
      quickSearchEntries({
        chart: chartId !== null,
        drawingTools: ALL_DRAWING_TOOLS.map((tool) => {
          const keys = hotkeyKeys(`chart.draw.${tool.id}` as HotkeyId)
          return { id: tool.id, name: tool.name, aliases: tool.aliases, ...(keys ? { keys } : {}) }
        }),
        indicators: INDICATORS,
        panels: [...CATALOG_ITEMS, ...packTools.filter((tool) => tool.definition !== null).map(packToolItem)].filter(
          (item) => availableIn(item, workspace.market),
        ),
        timeframes: timeframes(),
        settingsPages: SETTINGS_PAGES.map((page) => ({
          id: page.id,
          title: i18n._(page.title),
          aliases: [sourceText(page.title)],
          items: page.items.map((item) => ({
            id: item.id,
            title: i18n._(item.title),
            aliases: [sourceText(item.title)],
          })),
        })),
        priceScales: SCALES.map(([id, label]) => [id, textOf(label)] as const),
      }),
    // 条目的名字按当时的界面语言取，换语言要重算。
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- i18n.locale 不在函数体里读，但名字随它变
    [chartId, workspace.market, i18n.locale, enReady, packTools],
  )
  const sections = useMemo((): Section[] => {
    if (query.trim()) return [{ title: t`结果`, hits: searchQuickSearch(entries, query) }]
    const fallback = quickSearchDefault(entries, recents)
    return [
      { title: t`最近`, hits: fallback.recents.map((entry) => ({ entry })) },
      { title: t`命令`, hits: fallback.commands.map((entry) => ({ entry })) },
    ].filter((section) => section.hits.length > 0)
  }, [entries, query, recents, t])
  const flat = sections.flatMap((section) => section.hits)
  const current = Math.min(active, flat.length - 1)

  useEffect(() => {
    if (current >= 0) document.getElementById(`${listId}-${current}`)?.scrollIntoView({ block: 'nearest' })
  }, [current, listId])

  const reset = () => {
    setQuery('')
    setActive(0)
    setMessage(null)
  }
  const choose = (entry: QuickSearchEntry) => {
    const opensDialog = entry.run.type === 'dialog' || entry.run.type === 'symbolSearch'
    keepFocus.current = opensDialog
    // 先关上自己再做：要打开的窗口拿到焦点以后，命令搜索不再动它。
    if (opensDialog) onClose()
    const result = runQuickSearch(entry.run, {
      chartId,
      panelAction: controller.panelAction,
      addPanel: (kind, settings) => controller.addWidget(workspace.id, workspace.layout.focusedPaneId, kind, settings),
      openDialog,
    })
    if (!result.ok) {
      keepFocus.current = false
      setMessage(result.message)
      return
    }
    controller.rememberQuickSearch(entry.id)
    if (!opensDialog) onClose()
  }

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault()
      if (flat.length === 0) return
      const step = event.key === 'ArrowDown' ? 1 : -1
      setActive((Math.max(0, current) + step + flat.length) % flat.length)
    } else if (event.key === 'Enter' && !event.nativeEvent.isComposing) {
      event.preventDefault()
      const hit = flat[current]
      if (hit) choose(hit.entry)
    }
  }

  let index = -1
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose()
      }}
    >
      <DialogContent
        bare
        overlayClassName="kc-ib-backdrop"
        className="kc-ib kc-qs"
        // 关了以后才把输入清空（Radix 在退场动画放完、内容拆掉后才调这里，原来是 Base UI 的 onOpenChangeComplete）。
        onCloseAutoFocus={(event) => {
          closeAutoFocus(() => (keepFocus.current ? false : returnFocus()))(event)
          reset()
          keepFocus.current = false
        }}
      >
        <DialogTitle bare className="kc-visually-hidden">
          {t`命令搜索`}
        </DialogTitle>
        <DialogDescription bare className="kc-visually-hidden">
          {t`查画图工具、指标、命令、周期、设置和面板，回车执行。`}
        </DialogDescription>
        <label className="kc-ib-search">
          <Search />
          <input
            autoFocus
            role="combobox"
            aria-label={t`命令搜索`}
            aria-expanded={flat.length > 0}
            aria-controls={listId}
            aria-autocomplete="list"
            aria-activedescendant={current >= 0 ? `${listId}-${current}` : undefined}
            placeholder={t`搜画图工具、指标、命令、设置…`}
            value={query}
            onChange={(event) => {
              setQuery(event.target.value)
              setActive(0)
              setMessage(null)
            }}
            onKeyDown={onKeyDown}
          />
          {query && (
            <button type="button" className="kc-ib-clear" aria-label={t`清空搜索`} onClick={reset}>
              <X />
            </button>
          )}
        </label>
        <section className="kc-ib-card" aria-label={t`搜索结果`}>
          <div className="kc-ib-scroll" id={listId} role="listbox" aria-label={t`命令`}>
            {flat.length === 0 && (
              <p className="kc-ib-empty">{query.trim() ? t`没有匹配的项` : t`打字搜画图工具、指标、命令、设置`}</p>
            )}
            {sections.map((section) => (
              <div role="group" aria-label={section.title} key={section.title}>
                <div className="k-label kc-ib-head" aria-hidden="true">
                  {section.title}
                </div>
                {section.hits.map(({ entry, alias }) => {
                  index += 1
                  const at = index
                  const Icon = iconOf(entry)
                  return (
                    <div
                      key={entry.id}
                      id={`${listId}-${at}`}
                      role="option"
                      aria-selected={at === current}
                      className="kc-qs-row"
                      onMouseMove={() => {
                        if (at !== current) setActive(at)
                      }}
                      onClick={() => choose(entry)}
                    >
                      <Icon aria-hidden="true" />
                      <span className="kc-qs-main">
                        <b>{entry.title}</b>
                        {alias ? <small>{t`匹配 ${alias}`}</small> : entry.detail && <small>{entry.detail}</small>}
                      </span>
                      {entry.keys && <Keys combo={entry.keys} />}
                      <span className="kc-qs-kind">{i18n._(KIND_NAMES[entry.kind])}</span>
                    </div>
                  )
                })}
              </div>
            ))}
          </div>
        </section>
        {message && (
          <p role="status" className="kc-ib-status is-bad">
            {message}
          </p>
        )}
      </DialogContent>
    </Dialog>
  )
}
