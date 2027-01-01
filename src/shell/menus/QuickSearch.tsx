// SPDX-License-Identifier: AGPL-3.0-only
import { textOf } from '../../i18n/text'
import { Dialog, DialogContent, DialogDescription, DialogTitle, Input, Button } from '@katana-ui/react'
import { msg } from '@lingui/core/macro'
import { useLingui } from '@lingui/react/macro'
import { useSelector } from '@tanstack/react-store'
import {
  AppWindow,
  ChartSpline,
  Clock,
  LayoutGrid,
  LayoutPanelLeft,
  Search,
  Settings2,
  SquareChevronRight,
  X,
  type LucideIcon,
} from 'lucide-react'
import { useEffect, useId, useMemo, useRef, useState, useSyncExternalStore, type KeyboardEvent } from 'react'
import { useWorkspaceName } from '../../panels/kit/use-workspace-name'
import { hotkeyKeys } from '../../hotkeys/match'
import { sourceText } from '../../i18n/names'
import { useLocaleLoaded } from '../../i18n/use-locale-loaded'
import type { HotkeyId } from '../../hotkeys/hotkey-table'
import { usePackTools } from '../../analysis/pack-tools'
import { availableIn, CATALOG_ITEMS } from '../../panels/catalog'
import { catalogKey, openPanels } from '../../panels/catalog-view'
import { packToolItem } from '../../panels/pack-catalog'
import { ALL_DRAWING_TOOLS, toolIcon } from '../../panels/chart/drawings/drawings'
import { INDICATORS } from '../../panels/chart/indicators/indicators'
import { SCALES } from '../../panels/chart/shared'
import { timeframes } from '../../panels/kit/timeframe-presets'
import type { ActionResult, ShellDialog } from '../../panels/kit/types'
import { closeAutoFocus, useFinalFocus } from '../../ui/focus-return'
import { Keys } from '../../ui/Keys'
import type { ConsoleWorkspace } from '../../workspace/model'
import { LAYOUT_PRESETS } from '../../workspace/pane/split-tree'
import { MAIN_ID, NARROW_WIDTH } from '../../workspace/pane/WorkspaceCanvas'
import type { ConsoleController } from '../../workspace/store'
import { PRESET_NAMES } from '../workspace/layout-preset-names'
import { openPanel } from '../workspace/pane-full-notice'
import {
  quickSearchChart,
  quickSearchDefault,
  quickSearchEntries,
  quickSearchLayout,
  runQuickSearch,
  searchQuickSearch,
  type LayoutCommand,
  type QuickSearchEntry,
  type QuickSearchHit,
  type QuickSearchKind,
} from './quick-search-model'
import { SETTINGS_PAGES } from '../settings/settings-pages'

// 命令搜索（#697）：Ctrl / ⌘ + K 打开（键在快捷键表里，动作 quickSearch.open）。功能照 TradingView 的 Quick Search，
// 外观沿用指标库的浮层搜索（照 OpenMarket：遮罩、58 高的搜索卡、圆角 16 的结果卡）；行是一行一条，行尾写类别与快捷键。
// 搜什么、怎么排、选了以后经哪个入口做都在 quick-search-model.ts；图表的改动只走 panelAction，布局命令经控制器（跟格子菜单同一个入口）。
// ↑↓ 走行、回车做选中的那一条、Esc 关；做成了就关上并记进「最近」，没做成在底下写原因、窗口不关。

// 按产品稿「流畅」的 200 ms 交互预算，留一半给查锁和渲染，其余是等到下一次检查的时间。
const LOCK_REFRESH_MS = 100

/** 行尾写的类别（说的是选了会做什么）。 */
const KIND_NAMES = {
  drawing: msg`画图工具`,
  indicator: msg`添加指标`,
  command: msg`命令`,
  layout: msg`布局`,
  workspace: msg`切换工作区`,
  timeframe: msg`切换周期`,
  setting: msg`设置`,
  panel: msg`新开面板`,
} as const

const KIND_ICONS: Record<QuickSearchKind, LucideIcon> = {
  drawing: ChartSpline,
  indicator: ChartSpline,
  command: SquareChevronRight,
  layout: LayoutGrid,
  workspace: AppWindow,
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
  onClosed,
  controller,
  workspace,
  openDialog,
  onResetLayout,
  onCompare,
}: {
  open: boolean
  onClose: () => void
  onClosed: () => void
  controller: ConsoleController
  workspace: ConsoleWorkspace
  openDialog: (dialog: ShellDialog) => void
  /** 弹出「恢复默认布局」的确认框（框由外壳挂着，跟工作区菜单是同一个）。 */
  onResetLayout: (workspaceId: string) => void
  /** 弹出「多股对比」的输入框（#3005，框由外壳挂着）。 */
  onCompare: () => void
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
  const narrow = main !== null && main.clientWidth < NARROW_WIDTH
  const chartId = quickSearchChart(workspace, narrow)
  const packTools = usePackTools()
  const nameOf = useWorkspaceName()
  const workspaces = useSelector(controller.store, (state) => state.workspace.workspaces)
  // 在另一个窗口里开着的工作区切不过去，不列（跟「.」快捷菜单一样，打开时重新问一遍谁占着哪些）。
  const elsewhere = useSyncExternalStore(controller.locks.subscribe, controller.locks.elsewhere)
  // 开一次、关一次各算一轮（session）：等结果的那次执行（切工作区要先拿锁）记下它是哪一轮发起的（PR #2298 审查）。
  const session = useRef(0)
  const waitingIn = useRef<number | null>(null)
  useEffect(() => {
    session.current += 1
    if (open) void controller.locks.refresh()
  }, [open, controller])
  // 关窗自动放锁没有广播，打开搜索时那次查询也可能早于放锁（#2631）。
  // 只在搜索还开着且有工作区被占用时补查。占用变化不能重置正在执行的搜索会话。
  const hasOccupied = elsewhere.size > 0
  useEffect(() => {
    if (!open || !hasOccupied) return
    const timer = setInterval(() => {
      if (!document.hidden) void controller.locks.refresh()
    }, LOCK_REFRESH_MS)
    return () => clearInterval(timer)
  }, [open, hasOccupied, controller])

  const layout = quickSearchLayout(workspace, narrow)
  const layoutKey = JSON.stringify(layout)
  // 一个工作区只放一份的面板（下单面板、账户）已经有了就不列「新开」，跟「+」目录里置灰同一个判据（#2348）。
  const opened = openPanels(workspace.layout.panes)
  const openSingles = CATALOG_ITEMS.filter((item) => item.singleton && opened.has(catalogKey(item)))
    .map(catalogKey)
    .join(',')
  const maximizeKeys = hotkeyKeys('workspace.maximizePane')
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
          (item) =>
            availableIn(item, workspace.market) &&
            !(item.singleton && openSingles.split(',').includes(catalogKey(item))),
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
        layout: { ...layout, ...(maximizeKeys ? { maximizeKeys } : {}) },
        presets: LAYOUT_PRESETS.map((preset) => ({ ...preset, name: i18n._(PRESET_NAMES[preset.id]) })),
        workspaces: workspaces.flatMap((item, index) => {
          if (item.id === workspace.id || elsewhere.has(item.id)) return []
          const keys = index < 9 ? hotkeyKeys(`workspace.switch.${index + 1}` as HotkeyId) : undefined
          return [{ id: item.id, name: nameOf(item), ...(keys ? { keys } : {}) }]
        }),
      }),
    // 条目的名字按当时的界面语言取，换语言要重算；布局条目按聚焦的格子能做什么取（layout 每次渲染新算，按它的内容比）。
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- i18n.locale 不在函数体里读，但名字随它变
    [
      chartId,
      workspace.market,
      workspace.id,
      i18n.locale,
      enReady,
      packTools,
      layoutKey,
      openSingles,
      workspaces,
      nameOf,
      elsewhere,
    ],
  )
  // 搜索每次按键都算一遍全部条目，记忆化省掉别的状态变时的重算。
  // oxlint-disable-next-line react/preserve-manual-memoization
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
  /** 布局命令对聚焦的格子做，经控制器（跟格子菜单、顶栏「布局」同一个入口）。 */
  const runLayout = (command: LayoutCommand): boolean => {
    const pane = workspace.layout.focusedPaneId
    switch (command.op) {
      case 'maximize':
        return controller.maximizePane(workspace.id, pane)
      case 'split':
        return controller.splitPane(workspace.id, pane, command.side)
      case 'merge':
        return controller.mergePane(workspace.id, pane, command.direction)
      case 'move':
        return controller.movePane(workspace.id, pane, command.direction)
      case 'preset':
        return controller.applyLayoutPreset(workspace.id, command.preset)
    }
  }
  const choose = (entry: QuickSearchEntry) => {
    // 这一轮里有一条还在等结果：不接第二条（连按回车不会切两次）。
    if (waitingIn.current === session.current) return
    const opensDialog =
      entry.run.type === 'dialog' ||
      entry.run.type === 'symbolSearch' ||
      entry.run.type === 'compare' ||
      (entry.run.type === 'resetLayout' && controller.resetLayoutBlocker(workspace.id) === null)
    keepFocus.current = opensDialog
    // 先关上自己再做：要打开的窗口拿到焦点以后，命令搜索不再动它。
    if (opensDialog) onClose()
    // 格子满了时 openPanel 弹出带出路的提示（#1668）：提示在对话框外面，要关上命令搜索它才点得到。
    let offered = false
    const result = runQuickSearch(entry.run, {
      chartId,
      panelAction: controller.panelAction,
      addPanel: (kind, settings) => {
        const opened = openPanel(controller, workspace.id, workspace.layout.focusedPaneId, kind, settings)
        offered = opened.offered
        return opened.id
      },
      openDialog,
      resetLayout: () => {
        const blocker = controller.resetLayoutBlocker(workspace.id)
        if (blocker !== null) return { ok: false, message: blocker }
        onResetLayout(workspace.id)
        return { ok: true }
      },
      layout: (command) =>
        runLayout(command) ? { ok: true } : { ok: false, message: t`没有改成：格子或标签满了，或那一边没有格子` },
      openWorkspace: (id) => controller.requestWorkspace(id),
      compare: onCompare,
    })
    const settle = (done: ActionResult) => {
      if (!done.ok) {
        keepFocus.current = false
        if (offered) onClose()
        else setMessage(done.message)
        return
      }
      controller.rememberQuickSearch(entry.id)
      if (!opensDialog) onClose()
    }
    // 切工作区要先拿到它的锁，结果是 Promise：拿到了才关上，拿不到在底下写原因、窗口不关。
    // 结果到的时候窗口已经关过（或关了又开）：不再关窗口、不写原因，成了照样记进「最近」。
    if (result instanceof Promise) {
      const started = session.current
      waitingIn.current = started
      void result.then((done) => {
        if (waitingIn.current === started) waitingIn.current = null
        if (started === session.current) settle(done)
        else if (done.ok) controller.rememberQuickSearch(entry.id)
      })
    } else settle(result)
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
          onClosed()
        }}
      >
        <DialogTitle bare className="kc-visually-hidden">
          {t`命令搜索`}
        </DialogTitle>
        <DialogDescription bare className="kc-visually-hidden">
          {t`查画图工具、指标、命令、布局、工作区、周期、设置和面板，回车执行`}
        </DialogDescription>
        <label className="kc-ib-search">
          <Search />
          <Input
            className="h-auto flex-1 border-0 bg-transparent px-0 shadow-none focus-visible:outline-none"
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
            <Button variant="icon" size="icon" className="kc-ib-clear" aria-label={t`清空搜索`} onClick={reset}>
              <X />
            </Button>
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
