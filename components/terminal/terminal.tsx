'use client'

import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import {
  ALL_QUOTES,
  A_SHARE_LIVE_UNIVERSE,
  INITIAL_INDICES,
  INITIAL_NEWS,
  INITIAL_QUOTES,
  NEWS_POOL,
  tickIndex,
  tickQuote,
  universeFilter,
  type IndexQuote,
  type NewsItem,
  type Quote,
} from '@/lib/market-data'
import { startLivePoll, stopLivePoll } from '@/lib/live-source'
import {
  PREDICTION_MARKETS,
  tickPrediction,
  type PredictionMarket,
} from '@/lib/terminal-data'
import { setFeedLiveMode } from '@/lib/kd-feed'
import { applyTheme, type ThemeId } from '@/components/theme-selector'
import { CommandBar } from './command-bar'
import { TickerTape } from './ticker-tape'
import { WorkspaceTabs } from './workspace-tabs'
import { MarketCaseRibbon } from './market-case-ribbon'
import { LabSurface, type LabConfig } from './lab-surface'
import { cloneWorkspaceTemplate, type WorkspaceTemplate } from '@/lib/workspace-templates'
import {
  SAVED_VIEWS_STORAGE_KEY,
  createSavedView,
  parseSavedViews,
  removeSavedView,
  restoreSavedView,
  upsertSavedView,
  type SavedView,
} from '@/lib/saved-views'
import { resolveMarketCase } from '@/lib/market-case'
import {
  Dashboard,
  DEFAULT_CONTAINERS,
  DEFAULT_GROUP_QUOTES,
  DEFAULT_LAYOUT,
  DEFAULT_PANELS,
  parseGoCommand,
} from './dashboard'
import { COMMAND_PANELS, PANEL_META, type PanelType } from './panel-registry'
import type { Workspace as WorkspaceModel, PanelInstance as WorkspacePanel } from '@/lib/workspace-model'
import {
  addInstanceAsNewContainer,
  changePanelGroup,
  pinPanelSymbol,
  toggleSingletonPanel,
  updateActiveWorkspaceTheme,
  type TransitionableWorkspace,
} from './workspace-transitions'
import { defaultGroupQuotes, type GroupQuoteMap, type NonNullLinkGroup } from './link-groups'
import {
  isLegacyV1Shape,
  migrateWorkspacesV1ToV2,
  migrateFootprintPanels,
  normalizeStoredWorkspace,
  type LegacyWorkspaceV1,
} from './workspace-migration'
import { HotkeyRegistry } from '@/lib/hotkey-registry'
import { DEFAULT_HOTKEY_BINDINGS } from '@/lib/hotkey-defaults'
import { useHotkeys } from './use-hotkeys'
import { type OrderIntentKind, type OrderSide } from '@/lib/risk-gate'
import { createExecutionGateway } from '@/lib/execution-gateway'
import { removeWorkspaceLayouts } from '@katana/terminal'
import { getFeedStatus, subscribeFeedStatus, toggleReplayPlaying } from '@/lib/kd-feed'
import { ReplayControlBar } from './replay-control-bar'
import { HistoricalReplayBar } from './historical-replay-bar'
import { useAlternativeDataStore } from './alternative-data-context'

type Workspace = WorkspaceModel<PanelType>
type PanelInstance = WorkspacePanel<PanelType>
type Layout = Workspace['layout']

// 存档 schema v2（issue #6）：workspaces[].panels 含 containerId/group/config，
// 新增 workspaces[].containers（tab 栈）。key 版本号随之升级——v1 旧存档 key 不再直接读取，
// 改为显式迁移路径（见下方水合 effect），保证旧存档不会被新 schema 的读取逻辑误解析。
const LS_WORKSPACES = 'terminal-workspaces-v2'
// v1 存档 key（issue #6 之前），只在新 key 不存在时读取一次并做无损迁移
const LEGACY_LS_WORKSPACES_V1 = 'terminal-workspaces-v1'
// 更早的单工作区存档 key，只在首次迁移时读取一次
const LEGACY_LS_PANELS = 'terminal-panels-v2'
const LEGACY_LS_LAYOUT = 'terminal-layout-v2'
// 热键键位配置持久化（issue #20 验收标准"键位配置持久化"）：只存 { id: key } 的差异表，
// 不落盘整份 HotkeyRegistry（label/category/scope 等结构性字段随代码升级演进，不应该被旧存档锁死）。
const LS_HOTKEY_OVERRIDES = 'terminal-hotkey-overrides-v1'
// 旧足迹图面板 → 订单流图的一次性迁移标记。只跑一次：跑过之后用户自己再加回足迹图面板不会被改掉。
const LS_FOOTPRINT_MIGRATED = 'terminal-footprint-to-orderflowchart-migrated-v1'

type StoredWorkspace = Omit<Workspace, 'theme' | 'filters'> & {
  theme?: unknown
  filters?: unknown
}

export function Terminal() {
  const alternativeData = useAlternativeDataStore()
  // quotes 始终持有全部标的（含 crypto），各工作区按自身 universe 对其做视图过滤
  const [quotes, setQuotes] = useState<Quote[]>(ALL_QUOTES)
  const [indices, setIndices] = useState<IndexQuote[]>(INITIAL_INDICES)
  const [news, setNews] = useState<NewsItem[]>(INITIAL_NEWS)
  const [predictions, setPredictions] = useState<PredictionMarket[]>(PREDICTION_MARKETS)
  const [selected, setSelected] = useState<string>(INITIAL_QUOTES[0].symbol)
  // 实盘数据源（A股新浪快照）：liveSymbolsRef 里的标的由 live-source 轮询驱动真价，
  // 报价板跳动 interval 对它们跳过 fixture 抖动，避免真价被随机游走覆盖。
  // 数据源开关状态由 kd-feed status 单一持有；SourceStatus/MarketCase 会显示 quote-only PARTIAL，
  // 各面板通过 PanelSpec lane 标注自身的 LIVE/PARTIAL/SYNTHETIC FIXTURE。
  const liveSymbolsRef = useRef<Set<string>>(new Set())
  const [workspaces, setWorkspaces] = useState<Workspace[]>([
    {
      id: 'ws-1',
      name: 'Live Market',
      panels: DEFAULT_PANELS,
      containers: DEFAULT_CONTAINERS,
      layout: DEFAULT_LAYOUT,
      universe: 'all',
      groupQuotes: DEFAULT_GROUP_QUOTES,
      theme: 'dark',
      filters: {},
    },
  ])
  const [activeId, setActiveId] = useState('ws-1')
  const [savedViews, setSavedViews] = useState<SavedView[]>([])
  // 始终指向最新 activeId：react-grid-layout 内部在 props.layout 变化后异步（下一轮 effect）
  // 才回调 onLayoutChange，若该回调闭包捕获的是渲染时的 activeId，
  // 遇到"点击切换工作区"与"RGL 内部因新 layout 引用触发的自我 compaction 回写"两者交叠时，
  // 就可能把回调触发那一刻已经滞后的 activeId 当成目标，写坏/写回错的工作区，
  // 表现为切换到新 tab 后又"弹回"旧 tab 的画面。用 ref 保证回调总是打到当前真正激活的工作区。
  const activeIdRef = useRef(activeId)
  useEffect(() => {
    activeIdRef.current = activeId
  }, [activeId])
  const [hydrated, setHydrated] = useState(false)
  const [status, setStatus] = useState<string>(
    '就绪 — 拖动面板标题可移动、右下角可缩放 · 输入代码或功能命令（HELP 查看）',
  )
  const newsIdRef = useRef(0)

  // Desk/Lab 顶层 surface 切换（Task 3）：Lab 渲染 LabSurface 取代 Dashboard
  const [surface, setSurface] = useState<'desk' | 'lab'>('desk')
  const [labConfig, setLabConfig] = useState<LabConfig>({
    symbol: 'BTC-USDT',
    strategy: 'ma_cross',
    runId: 'demo-run-001',
  })

  // HotkeyRegistry（issue #20）：全局单一事实源，GO bar 命令与真实 keydown 派发都读同一份注册表。
  // 交易类 14 项键位默认值来自 lib/risk-gate.ts（不重复定义），非交易类默认值见 lib/hotkey-defaults.ts。
  const [hotkeyRegistry, setHotkeyRegistry] = useState<HotkeyRegistry>(() =>
    HotkeyRegistry.from(DEFAULT_HOTKEY_BINDINGS),
  )
  // 每个 Terminal 唯一的执行权威：DOM、Trade Ticket、TV 安全指示器和全局交易热键
  // 都观察同一份锁快照，任何面板实例都不得再创建私有交易锁。
  const [executionGateway] = useState(() => createExecutionGateway())
  const executionSnapshot = useSyncExternalStore(
    executionGateway.subscribe,
    executionGateway.getSnapshot,
    executionGateway.getSnapshot,
  )
  const executionLock = executionSnapshot.lock
  // 当前聚焦的面板类型（scope:'panel' 热键解析用）——v1 未接入真实的"面板聚焦"追踪机制，
  // 恒为 null（等价于"只有 global scope 热键生效"），面板级 scope 的接线留给后续 issue。
  const focusedPanelType = null as string | null

  // 回放态（issue #18）：单一事实源是 lib/kd-feed.ts 的 FeedStatus.replay，这里只镜像一份到
  // React state 供 useHotkeys 的 dispatchCtx.replay 消费——replay 期间 Trading 分类热键经
  // resolveDispatch 完全静默（should:false，见 lib/hotkey-registry.ts），不同于锁定态"响应但拦截"。
  const [isReplay, setIsReplay] = useState(() => getFeedStatus().replay)
  useEffect(() => {
    return subscribeFeedStatus((s) => setIsReplay(s.replay))
  }, [])

  // 键位配置持久化：只读一次覆盖表，与 DEFAULT_HOTKEY_BINDINGS 合并成初始 registry。
  useEffect(() => {
    queueMicrotask(() => {
      try {
        const raw = localStorage.getItem(LS_HOTKEY_OVERRIDES)
        if (!raw) return
        const overrides = JSON.parse(raw) as Record<string, string | null>
        setHotkeyRegistry((prev) => {
          let next = prev
          for (const [id, key] of Object.entries(overrides)) {
            if (!next.get(id)) continue
            const result = next.rebind(id, key)
            if (result.ok) next = result.registry
          }
          return next
        })
      } catch {
        /* ignore */
      }
    })
  }, [])

  const rebindHotkey = useCallback((id: string, newKey: string | null) => {
    setHotkeyRegistry((prev) => {
      const result = prev.rebind(id, newKey)
      if (!result.ok) {
        setStatus(`键位冲突：已被「${prev.get(result.conflictWith)?.label ?? result.conflictWith}」占用，未保存`)
        return prev
      }
      try {
        const raw = localStorage.getItem(LS_HOTKEY_OVERRIDES)
        const overrides = raw ? (JSON.parse(raw) as Record<string, string | null>) : {}
        overrides[id] = newKey
        localStorage.setItem(LS_HOTKEY_OVERRIDES, JSON.stringify(overrides))
      } catch {
        /* ignore */
      }
      setStatus(`已更新热键：${result.registry.get(id)?.label ?? id} → ${newKey ?? '<未绑定>'}`)
      return result.registry
    })
  }, [])

  // 载入已保存的工作区集合。存档格式优先级（新→旧，逐级尝试一次性无损迁移）：
  // v2（本 key，含 containers）→ v1（旧 key，面板缺 containerId）→ 更早的单工作区 panels/layout 拆分存档。
  // 每一级迁移成功后都清理对应旧 key，避免下次启动重复迁移或新旧 key 同时存在造成歧义。
  useEffect(() => {
    let active = true
    queueMicrotask(() => {
      if (!active) return
      // 一次性：把存档里的旧足迹图面板换成订单流图。DEFAULT_PANELS 只在无存档时生效，
      // 所以不在这里做，已经用过终端的浏览器永远留在旧渲染器上。
      const needFootprintMigration = localStorage.getItem(LS_FOOTPRINT_MIGRATED) === null
      let footprintConverted = 0
      const withFootprintMigration = <W extends { panels: PanelInstance[] }>(list: W[]): W[] => {
        if (!needFootprintMigration) return list
        return list.map((workspace) => {
          const result = migrateFootprintPanels(workspace)
          footprintConverted += result.converted
          return result.workspace
        })
      }
      try {
        const savedV2 = localStorage.getItem(LS_WORKSPACES)
        if (savedV2) {
          const parsed = JSON.parse(savedV2) as {
            workspaces: StoredWorkspace[]
            activeId: string
          }
          if (Array.isArray(parsed.workspaces) && parsed.workspaces.length) {
            const normalized = withFootprintMigration(
              parsed.workspaces.map((workspace) =>
                normalizeStoredWorkspace(workspace, INITIAL_QUOTES[0].symbol),
              ),
            )
            setWorkspaces(normalized)
            setActiveId(
              normalized.some((w) => w.id === parsed.activeId) ? parsed.activeId : normalized[0].id,
            )
            return
          }
        }

        const savedV1 = localStorage.getItem(LEGACY_LS_WORKSPACES_V1)
        if (savedV1) {
          const parsed = JSON.parse(savedV1) as { workspaces: LegacyWorkspaceV1[]; activeId: string }
          if (
            Array.isArray(parsed.workspaces) &&
            parsed.workspaces.length &&
            isLegacyV1Shape(parsed.workspaces)
          ) {
            const migrated = withFootprintMigration(
              migrateWorkspacesV1ToV2(parsed.workspaces).map((workspace) =>
                normalizeStoredWorkspace(workspace, INITIAL_QUOTES[0].symbol),
              ),
            )
            setWorkspaces(migrated)
            setActiveId(
              migrated.some((w) => w.id === parsed.activeId) ? parsed.activeId : migrated[0].id,
            )
            localStorage.removeItem(LEGACY_LS_WORKSPACES_V1)
            return
          }
        }

        const legacyPanelsRaw = localStorage.getItem(LEGACY_LS_PANELS)
        if (legacyPanelsRaw) {
          const legacyPanels = JSON.parse(legacyPanelsRaw) as LegacyWorkspaceV1['panels']
          const legacyLayoutRaw = localStorage.getItem(LEGACY_LS_LAYOUT)
          const legacyLayout = legacyLayoutRaw
            ? (JSON.parse(legacyLayoutRaw) as Layout)
            : DEFAULT_LAYOUT
          if (Array.isArray(legacyPanels) && legacyPanels.length) {
            const [migratedV2] = migrateWorkspacesV1ToV2([
              { id: 'ws-1', name: '工作区 1', panels: legacyPanels, layout: legacyLayout },
            ])
            const [migrated] = withFootprintMigration([
              normalizeStoredWorkspace(migratedV2, INITIAL_QUOTES[0].symbol),
            ])
            setWorkspaces([migrated])
            setActiveId(migrated.id)
            localStorage.removeItem(LEGACY_LS_PANELS)
            localStorage.removeItem(LEGACY_LS_LAYOUT)
          }
        }
      } catch {
        /* ignore */

      } finally {
        // 标记无条件落盘：即使这次没有存档、或存档里本来就没有足迹图，也算迁移已完成，
        // 否则用户之后手动加的足迹图面板会在下次启动被换掉。
        try {
          localStorage.setItem(LS_FOOTPRINT_MIGRATED, '1')
        } catch {
          /* ignore storage quota/private-mode errors */
        }
        if (footprintConverted > 0) {
          setStatus(`已把 ${footprintConverted} 个旧足迹图面板迁移为订单流图（布局与标签页位置保持不变）`)
        }
        setHydrated(true)
      }
    })
    return () => {
      active = false
    }
  }, [])
  useEffect(() => {
    queueMicrotask(() => {
      try {
        setSavedViews(parseSavedViews(localStorage.getItem(SAVED_VIEWS_STORAGE_KEY)))
      } catch {
        setSavedViews([])
      }
    })
  }, [])

  useEffect(() => {
    if (!hydrated) return
    try {
      localStorage.setItem(SAVED_VIEWS_STORAGE_KEY, JSON.stringify(savedViews))
    } catch {
      /* ignore storage quota/private-mode errors */
    }
  }, [savedViews, hydrated])

  // 持久化工作区集合（挂载水合完成后才开始写入，避免用默认值覆盖已保存数据）
  useEffect(() => {
    if (!hydrated) return
    try {
      localStorage.setItem(LS_WORKSPACES, JSON.stringify({ workspaces, activeId }))
    } catch {
      /* ignore */
    }
  }, [workspaces, activeId, hydrated])

  // 行情跳动：quotes 内含全部宇宙（us/hk/cn/crypto），无论当前工作区显示哪个子集都持续跳动
  useEffect(() => {
    const id = setInterval(() => {
      // 实盘标的跳过 fixture 抖动——真价由 live-source 的 onUpdate 覆盖，见 toggleLive
      setQuotes((prev) =>
        prev.map((q) => (liveSymbolsRef.current.has(q.symbol) ? q : tickQuote(q))),
      )
      setIndices((prev) => prev.map(tickIndex))
      setPredictions((prev) => prev.map(tickPrediction))
    }, 1500)
    return () => clearInterval(id)
  }, [])

  // 实盘轮询开关：开 = 订阅新浪快照真价并覆盖报价板对应标的；关 = 摘源回 fixture。
  const toggleLive = useCallback((on: boolean) => {
    if (on) {
      liveSymbolsRef.current = new Set(A_SHARE_LIVE_UNIVERSE)
      startLivePoll(A_SHARE_LIVE_UNIVERSE, {
        onUpdate: ({ quotes: live }) => {
          const bySym = new Map(live.map((q) => [q.symbol, q]))
          setQuotes((prev) =>
            prev.map((q) => {
              const lq = bySym.get(q.symbol)
              if (!lq) return q
              // 只覆盖行情数值字段，保留本地 name/market/universe 元信息
              return {
                ...q,
                price: lq.price,
                prevClose: lq.prevClose,
                open: lq.open || q.open,
                high: lq.high || q.high,
                low: lq.low || q.low,
                volume: lq.volume || q.volume,
                amount: lq.amount ?? q.amount,
              }
            }),
          )
        },
      })
      // 启动请求后再置为 STALE，等待第一批真实快照时不暴露 fixture。
      setFeedLiveMode(true, 'STALE')
    } else {
      stopLivePoll()
      liveSymbolsRef.current = new Set()
    }
  }, [])

  // 卸载时摘掉实盘源，避免轮询泄漏 + 数据源徽章残留
  useEffect(() => () => stopLivePoll(), [])

  // 新闻滚动推送
  useEffect(() => {
    const id = setInterval(() => {
      setNews((prev) => {
        const pool = NEWS_POOL[newsIdRef.current % NEWS_POOL.length]
        newsIdRef.current += 1
        const now = new Date()
        const time = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`
        const item: NewsItem = {
          ...pool,
          id: `live-${newsIdRef.current}`,
          time,
        }
        return [item, ...prev].slice(0, 18)
      })
    }, 9000)
    return () => clearInterval(id)
  }, [])

  // 当前激活工作区
  const activeWorkspace = workspaces.find((w) => w.id === activeId) ?? workspaces[0]
  const panels = activeWorkspace.panels
  const containers = activeWorkspace.containers
  const layout = activeWorkspace.layout
  // B/C/D 组品种表：随工作区持久化，旧存档缺字段时按当前选中标的补齐（见下方 groupQuotes 合成）——
  // A 组不在这里存一份独立状态，A 组的单一事实源就是 selected/selectedQuote 本身（见下方 groupQuotes 合成）。
  const workspaceGroupQuotes = activeWorkspace.groupQuotes

  // DOM 主题是当前工作区主题的投影；切换、读档、新建和关闭都统一走既有 applyTheme/event 路径。
  useEffect(() => {
    if (!hydrated) return
    applyTheme(activeWorkspace.theme)
  }, [activeWorkspace.id, activeWorkspace.theme, hydrated])

  // 按当前工作区的市场宇宙过滤可见标的：自选股面板 + 命令行代码搜索都只看到该子集
  const universeQuotes = useMemo(
    () => universeFilter(quotes, activeWorkspace.universe ?? 'all'),
    [quotes, activeWorkspace.universe],
  )

  // 切换工作区后，若当前选中标的不在新宇宙内，自动选中该宇宙第一只
  useEffect(() => {
    if (universeQuotes.length === 0) return
    if (universeQuotes.some((q) => q.symbol === selected)) return
    queueMicrotask(() => {
      if (!universeQuotes.some((q) => q.symbol === selected)) {
        setSelected(universeQuotes[0].symbol)
      }
    })
  }, [activeWorkspace.id, activeWorkspace.universe, selected, universeQuotes])

  // 只更新当前激活工作区的 panels/containers/layout 三元组，其余工作区不受影响。
  // 用 activeIdRef 而非闭包里的 activeId：调用方（Dashboard/RGL/PanelContainer 菜单操作）可能在
  // 下一轮 effect 才回调，此时若还用创建回调那一刻捕获的 activeId，切换工作区期间可能写错目标
  // （见上方 activeIdRef 注释）——本片（issue #6）把 setPanels 泛化为 setWorkspaceSlice，
  // race 防护模式本身不变，只是 updater 现在作用于 { panels, containers, layout } 而非单纯 panels 数组。
  const setWorkspaceSlice = useCallback(
    (updater: (prev: TransitionableWorkspace) => TransitionableWorkspace) => {
      const id = activeIdRef.current
      setWorkspaces((prev) =>
        prev.map((w) => {
          if (w.id !== id) return w
          const next = updater({ panels: w.panels, containers: w.containers, layout: w.layout })
          return { ...w, panels: next.panels, containers: next.containers, layout: next.layout }
        }),
      )
    },
    [],
  )

  const onLayoutChange = useCallback((nextLayout: Layout) => {
    const id = activeIdRef.current
    setWorkspaces((prev) => {
      const target = prev.find((w) => w.id === id)
      // 内容未变则不产生新 workspaces 引用：避免 RGL 自身因收到"新"layout 数组
      // 又触发一轮内部 compaction → onLayoutChange 的自反馈循环
      if (target && JSON.stringify(target.layout) === JSON.stringify(nextLayout)) return prev
      return prev.map((w) => (w.id === id ? { ...w, layout: nextLayout } : w))
    })
  }, [])

  // 新增面板：走纯函数状态层（workspace-transitions.ts）。multiInstance:true 的面板类型总落成新容器
  // （可开多实例）；multiInstance:false 沿用旧 addPanel 的"已存在→提示"语义（不新增/不去重创建）。
  const addPanel = useCallback((type: PanelType) => {
    setWorkspaceSlice((prev) => {
      const { workspace, created } = addInstanceAsNewContainer(prev, type)
      setStatus(created ? `已添加面板：${PANEL_META[type].label}` : `面板已存在：${PANEL_META[type].label}`)
      return workspace
    })
  }, [setWorkspaceSlice])

  // 单例面板显隐切换（自选股/新闻/日志等 multiInstance:false 面板）：已显示则整份关闭（含所在容器），
  // 未显示则新增为独立容器——语义与迁移前 togglePanel 一致，实现改走 toggleSingletonPanel。
  const togglePanel = useCallback((type: PanelType) => {
    setWorkspaceSlice((prev) => {
      const { workspace, nowVisible } = toggleSingletonPanel(prev, type)
      setStatus(nowVisible ? `已显示面板：${PANEL_META[type].label}` : `已隐藏面板：${PANEL_META[type].label}`)
      return workspace
    })
  }, [setWorkspaceSlice])

  const visibleTypes = useMemo(() => new Set(panels.map((p) => p.type)), [panels])

  // 只重置当前工作区（不影响其他工作区，也不再需要整页刷新）
  const resetLayout = useCallback(() => {
    setWorkspaces((prev) =>
      prev.map((w) =>
        w.id === activeId
          ? { ...w, panels: DEFAULT_PANELS, containers: DEFAULT_CONTAINERS, layout: DEFAULT_LAYOUT }
          : w,
      ),
    )
    setStatus('已重置当前工作区布局')
  }, [activeId])

  const switchWorkspace = useCallback((id: string) => {
    setActiveId(id)
  }, [])

  const changeWorkspaceTheme = useCallback((theme: ThemeId) => {
    const id = activeIdRef.current
    setWorkspaces((prev) => updateActiveWorkspaceTheme(prev, id, theme))
  }, [])

  // 从模板新建工作区：catalog 的 clone helper 深拷贝 panel.config / containers / layout / filters，
  // 避免模板与不同工作区之间共享任何可变嵌套对象。
  const addWorkspace = useCallback((template?: WorkspaceTemplate) => {
    const id = `ws-${Date.now()}`
    const clonedTemplate = template ? cloneWorkspaceTemplate(template) : undefined
    const isNamedTemplate = !!clonedTemplate && clonedTemplate.id !== 'blank'
    setWorkspaces((prev) => {
      // 空白工作区命名去重：扫描已有 "Untitled N" 取最大 N + 1
      let blankName = 'Untitled 1'
      if (!isNamedTemplate) {
        const used = new Set(
          prev
            .map((w) => /^Untitled (\d+)$/.exec(w.name)?.[1])
            .filter((n): n is string => !!n)
            .map(Number),
        )
        let n = 1
        while (used.has(n)) n += 1
        blankName = `Untitled ${n}`
      }

      const templatePanels = clonedTemplate?.panels ?? []
      let templateContainers = clonedTemplate?.containers
      if (!templateContainers) {
        // 兼容未显式声明 containers 的模板；同 containerId 的多个面板组成一个初始 tab 栈。
        const containersById = new Map<string, string[]>()
        for (const panel of templatePanels) {
          const members = containersById.get(panel.containerId) ?? []
          members.push(panel.id)
          containersById.set(panel.containerId, members)
        }
        templateContainers = Array.from(containersById.entries()).map(
          ([containerId, memberIds]) => ({
            id: containerId,
            memberIds,
            activeId: memberIds[0],
          }),
        )
      }

      return [
        ...prev,
        {
          id,
          name: isNamedTemplate ? (clonedTemplate?.name ?? blankName) : blankName,
          panels: templatePanels,
          containers: templateContainers,
          layout: clonedTemplate?.layout ?? [],
          templateId: clonedTemplate?.id,
          templateFamily: clonedTemplate?.family,
          theme: clonedTemplate?.theme ?? 'dark',
          filters: clonedTemplate?.filters ?? {},
          universe: clonedTemplate?.universe ?? 'all',
          caseId: clonedTemplate?.caseId,
        },
      ]
    })
    setActiveId(id)
    setStatus(
      isNamedTemplate ? `已新建工作区：${clonedTemplate?.name ?? '模板'}` : '已新建工作区',
    )
  }, [])

  const renameWorkspace = useCallback((id: string, name: string) => {
    setWorkspaces((prev) => prev.map((w) => (w.id === id ? { ...w, name } : w)))
  }, [])

  const closeWorkspace = useCallback(
    (id: string) => {
      if (workspaces.length <= 1) return
      const idx = workspaces.findIndex((w) => w.id === id)
      if (idx === -1) return
      const next = workspaces.filter((w) => w.id !== id)
      setWorkspaces(next)
      removeWorkspaceLayouts('katana', id) // TV 图表布局随工作区删除清理，不留孤儿键
      if (activeId === id) {
        const neighbor = next[Math.max(0, idx - 1)] ?? next[0]
        setActiveId(neighbor.id)
      }
      setStatus('已关闭工作区')
    },
    [workspaces, activeId],
  )
  const saveCurrentView = useCallback((name: string, viewId?: string) => {
    const current = workspaces.find((workspace) => workspace.id === activeIdRef.current)
    if (!current) return
    const existing = viewId ? savedViews.find((view) => view.id === viewId) : undefined
    const created = createSavedView(current, name)
    const next = existing
      ? { ...created, id: existing.id, createdAt: existing.createdAt }
      : created
    setSavedViews((views) => upsertSavedView(views, next))
    setStatus(`已保存视图：${next.name}`)
  }, [savedViews, workspaces])

  const loadSavedView = useCallback((view: SavedView) => {
    setWorkspaces((prev) =>
      prev.map((workspace) =>
        workspace.id === activeIdRef.current ? restoreSavedView(workspace, view) : workspace,
      ),
    )
    setStatus(`已载入视图：${view.name}`)
  }, [])

  const deleteSavedView = useCallback((id: string) => {
    setSavedViews((views) => removeSavedView(views, id))
    setStatus('已删除保存视图')
  }, [])

  const handleCommand = useCallback(
    (raw: string) => {
      const trimmed = raw.trim()
      if (!trimmed) return

      // 动词命令语法优先解析（bt / review run / news / risk / theme）——大小写不敏感，Enter 才执行，不自动触发
      const plan = parseGoCommand(trimmed)
      if (plan) {
        if (plan.kind === 'bt') {
          setLabConfig({ symbol: plan.symbol, strategy: plan.strategyId })
          setSurface('lab')
          setStatus(plan.summary)
          return
        }
        if (plan.kind === 'review') {
          setLabConfig((prev) => ({ ...prev, runId: plan.runId }))
          setSurface('lab')
          setStatus(plan.summary)
          return
        }
        if (plan.kind === 'news') {
          const match = universeQuotes.find((q) => q.symbol.toUpperCase() === plan.symbol)
          if (match) setSelected(match.symbol)
          addPanel('news')
          setStatus(plan.summary)
          return
        }
        if (plan.kind === 'risk') {
          addPanel('stresstest')
          setStatus(plan.summary)
          return
        }
        if (plan.kind === 'theme') {
          setStatus('主题切换：请使用右上角主题按钮（THEME 命令暂不可直接触发）')
          return
        }
      }

      const cmd = trimmed.toUpperCase().replace(/\s+(GO|EQUITY)$/g, '')
      if (cmd === 'HELP' || cmd === '?') {
        setStatus(
          '命令：<代码> 切换标的 · OB/DOM 盘口深度 · TAPE/TS 逐笔成交 · FP/FLOW 足迹图 · SCR 筛选器 · OPT 期权链 · AI 分析 · PM 预测市场 · TRADE 交易 · ALRT 告警 · HMAP 热力图 · NEWS 资讯 · HKEYS 热键中心 · BT <策略> <代码> 回测 · REVIEW RUN <id> 复核 · RISK 压力测试 · LIVE/实盘 开A股实盘 · FIXTURE 切回模拟',
        )
        return
      }
      if (cmd === 'LIVE' || cmd === 'ALIVE' || cmd === '实盘') {
        toggleLive(true)
        setStatus(
          `实盘数据源已开启（TDX → 新浪 A股快照）：${A_SHARE_LIVE_UNIVERSE.length} 只沪深北标的；TAPE/FOOTPRINT 读取 /api/atrade，DOM 读取真实五档，无数据显示 NO REAL DATA`,
        )
        return
      }
      if (cmd === 'FIXTURE' || cmd === 'SIM' || cmd === '模拟') {
        toggleLive(false)
        setStatus('已切回 FIXTURE 模拟数据源')
        return
      }
      if (COMMAND_PANELS[cmd]) {
        addPanel(COMMAND_PANELS[cmd])
        return
      }
      const match = universeQuotes.find(
        (q) =>
          q.symbol.toUpperCase() === cmd ||
          q.symbol.toUpperCase().startsWith(cmd + '.'),
      )
      if (match) {
        setSelected(match.symbol)
        setStatus(`${match.symbol} ${match.name} — 已加载行情`)
      } else {
        setStatus(`未找到代码 "${cmd}" — 可用代码见自选股列表，或输入 HELP`)
      }
    },
    [universeQuotes, addPanel, toggleLive],
  )

  const selectedQuote =
    universeQuotes.find((q) => q.symbol === selected) ??
    quotes.find((q) => q.symbol === selected) ??
    universeQuotes[0] ??
    quotes[0]

  // 四组品种表合成（issue #7）：A 组永远等于当前全局选中标的（selected/selectedQuote 单一事实源，
  // GO bar bare-symbol 与自选股点击本就是通过 setSelected 驱动它）；B/C/D 取自工作区持久化字段，
  // 旧存档（迁移前，无 groupQuotes 字段）时用 selected 兜底补齐——语义等价于"迁移前所有面板
  // 本就同看一个全局标的"，不会因为升级 schema 突然让 B/C/D 组面板显示出诡异的默认值。
  const groupQuotes: GroupQuoteMap = useMemo(
    () => ({
      ...(workspaceGroupQuotes ?? defaultGroupQuotes(selected)),
      A: selected,
    }),
    [workspaceGroupQuotes, selected],
  )

  // B/C/D 组换品种（面板头部点击触发）：只写目标组，不影响 A 组或其余组——A 组特殊处理，
  // 复用既有 setSelected（它已经是 A 组的单一事实源，没必要再写一份重复状态到 workspace.groupQuotes.A）。
  const setGroupQuote = useCallback(
    (group: NonNullLinkGroup, symbol: string) => {
      if (group === 'A') {
        setSelected(symbol)
        return
      }
      setWorkspaces((prev) =>
        prev.map((w) => {
          if (w.id !== activeIdRef.current) return w
          const current = w.groupQuotes ?? defaultGroupQuotes(selected)
          return { ...w, groupQuotes: { ...current, [group]: symbol } }
        }),
      )
    },
    [selected],
  )

  // 面板头部组色点点击换组：委托给纯函数层（workspace-transitions.ts changePanelGroup）
  const changeGroup = useCallback(
    (instanceId: string, nextGroup: PanelInstance['group']) => {
      setWorkspaceSlice((prev) => changePanelGroup(prev, instanceId, nextGroup, groupQuotes))
    },
    [groupQuotes, setWorkspaceSlice],
  )

  // 独立面板头部点击换品种：只写该面板自己的 config.symbol
  const pinSymbol = useCallback((instanceId: string, symbol: string) => {
    setWorkspaceSlice((prev) => {
      try {
        return pinPanelSymbol(prev, instanceId, symbol)
      } catch (error) {
        if (!(error instanceof Error) || error.name !== 'VerbPreconditionError') throw error
        setStatus(error.message)
        return prev
      }
    })
  }, [setWorkspaceSlice])

  // 案例上下文单一事实来源：显式绑定优先，否则按当前选中标的兜底推导（Task 2）
  const activeMarketCase = useMemo(
    () =>
      resolveMarketCase(
        activeWorkspace.caseId,
        undefined,
        selectedQuote.symbol,
        selectedQuote.name,
      ),
    [activeWorkspace.caseId, selectedQuote.symbol, selectedQuote.name],
  )

  const onSelect = useCallback(
    (sym: string) => {
      setSelected(sym)
      setQuotes((prev) => {
        const q = prev.find((x) => x.symbol === sym)
        if (q) setStatus(`${q.symbol} ${q.name} — 已加载行情`)
        return prev
      })
    },
    [],
  )

  // workspaces 顺序即 Tab/Shift 切换顺序，与 WorkspaceTabs 渲染顺序一致
  const switchWorkspaceRelative = useCallback(
    (dir: 1 | -1) => {
      setWorkspaces((prev) => {
        const idx = prev.findIndex((w) => w.id === activeIdRef.current)
        if (idx === -1 || prev.length <= 1) return prev
        const nextIdx = (idx + dir + prev.length) % prev.length
        setActiveId(prev[nextIdx].id)
        return prev
      })
    },
    [],
  )

  // 交易类热键动作 → OrderIntentKind 映射（对齐 components/terminal/panels/trade-ticket.tsx
  // 全局热键最终提交到与面板一致的 Execution Gateway，由 Gateway 调用 RiskGate policy。
  const TRADING_KIND_BY_ACTION = useMemo<Partial<Record<string, OrderIntentKind>>>(
    () => ({
      buyMarket: 'market',
      sellMarket: 'market',
      buyAsk: 'market',
      buyBid: 'market',
      sellAsk: 'market',
      sellBid: 'market',
      cancelAll: 'cancelAll',
      cancelLimitOrders: 'cancelLimitOrders',
      cancelStopOrders: 'cancelStopOrders',
    }),
    [],
  )

  // HotkeyRegistry → 真实 window keydown/keyup 派发（issue #20 唯一接线点，见 use-hotkeys.ts）。
  // replay:isReplay（issue #18 接线）——回放态下交易类热键经 resolveDispatch 完全静默，
  // 非交易类热键（含 replay.toggle 自身）不受影响，语义见 lib/hotkey-registry.ts DispatchContext 注释。
  useHotkeys(
    hotkeyRegistry,
    focusedPanelType,
    { tradingLocked: executionLock.locked, replay: isReplay },
    useCallback(
      (binding, phase) => {
        if (binding.category === 'trading') {
          // hold 语义（tempReduceOnly）：v1 全局热键层只做"响应链路可验证"的最小实现——
          // keyup 不产生额外副作用（面板内 TradeTicket 自己的 keydown/keyup 才驱动真实的模式位翻转），
          // 这里只在 keydown 时给出统一的锁定态视觉反馈，避免与面板内状态机重复维护两份 modeFlags。
          if (phase === 'up') return
          const kind = TRADING_KIND_BY_ACTION[binding.id]
          if (!kind) {
            // switchReduceOnly / switchPostOnly / tempReduceOnly：非下单类交易热键，只做状态位提示
            setStatus(`[热键] ${binding.label}（${executionLock.locked ? '演示模式：交易已锁定' : 'PAPER 模拟盘'}）`)
            return
          }
          const side: OrderSide | undefined = binding.id.toLowerCase().startsWith('sell') ? 'sell' : binding.id.toLowerCase().startsWith('buy') ? 'buy' : undefined
          const verdict = executionGateway.submit(
            'hotkey',
            { kind, symbol: selectedQuote.symbol, side, qty: 1 },
          )
          setStatus(`[热键 ${binding.label}] ${verdict.reason}`)
          return
        }

        if (phase === 'up') return
        switch (binding.id) {
          case 'goto.watchlist':
            addPanel('watchlist')
            break
          case 'goto.chart':
            addPanel('chart')
            break
          case 'goto.orderbook':
            addPanel('orderbook')
            break
          case 'workspace.next':
            switchWorkspaceRelative(1)
            break
          case 'workspace.prev':
            switchWorkspaceRelative(-1)
            break
          case 'commandBar.focus': {
            const field = document.querySelector<HTMLElement>('.command-field')
            field?.focus()
            break
          }
          case 'layout.reset':
            resetLayout()
            break
          case 'replay.toggle':
            // 只在已进入回放态时切换播放/暂停（toggleReplayPlaying 对非 replay 态是 no-op）——
            // 进入回放态本身走 ReplayControlBar 的显式"回放"按钮，不用热键触发，避免误按space
            // 意外把日常 fixture 直播切进回放模式。
            toggleReplayPlaying()
            setStatus(isReplay ? '回放控制：播放/暂停已切换' : '回放控制：未进入回放态，点击顶部「回放」按钮先进入')
            break
          case 'ui.dismiss':
            // 无模态/弹层可关时是 no-op；具体面板（如 panel-toggle-menu）自带各自的 Escape 处理，
            // 这里的全局绑定只保证 Escape 类在任何聚焦上下文（含输入框）都不会被吞掉。
            break
          case 'screenshot.copyImage':
          case 'screenshot.copyLink':
          case 'screenshot.downloadImage':
            setStatus(`[热键] ${binding.label}（v1 结构占位，未接入真实截图导出）`)
            break

          default:
            setStatus(`[热键] ${binding.label}`)
        }
      },
      [addPanel, executionGateway, executionLock.locked, isReplay, resetLayout, selectedQuote.symbol, switchWorkspaceRelative, TRADING_KIND_BY_ACTION],
    ),
  )

  return (
    <div className="terminal">
      <CommandBar
        onCommand={handleCommand}
        quotes={universeQuotes}
        visibleTypes={visibleTypes}
        onTogglePanel={togglePanel}
        onAddPanel={addPanel}
        onReset={resetLayout}
        surface={surface}
        onSetSurface={setSurface}
        deskName={activeWorkspace.name}
        caseId={activeMarketCase.id}
        symbol={selectedQuote.symbol}
        currentTheme={activeWorkspace.theme}
        onThemeChange={changeWorkspaceTheme}
      />
      <TickerTape indices={indices} />
      {/* design.md:37 — ReplayControlBar / HistoricalReplayBar / MarketCaseRibbon
          仍是各自的行为归属，但渲染为一条 24px truth ribbon，不删任何安全/溯源字段。 */}
      <div className="truth-ribbon" role="group" aria-label="运行态与溯源">
        <ReplayControlBar />
        <HistoricalReplayBar defaultSymbol={selectedQuote.symbol} />
        <MarketCaseRibbon marketCase={activeMarketCase} />
      </div>
      <WorkspaceTabs
        workspaces={workspaces}
        activeId={activeWorkspace.id}
        onSwitch={switchWorkspace}
        onAdd={addWorkspace}
        onClose={closeWorkspace}
        onRename={renameWorkspace}
        savedViews={savedViews}
        onSaveView={saveCurrentView}
        onLoadView={loadSavedView}
        onDeleteView={deleteSavedView}
      />
      <main className="terminal-main" aria-label="市场工作区">
        {!hydrated ? (
          <div className="dashboard-loading md-typescale-body-medium" aria-hidden="true">
            正在加载工作区…
          </div>
        ) : surface === 'lab' ? (
          <LabSurface labConfig={labConfig} onChangeConfig={setLabConfig} />
        ) : (
          <Dashboard
            key={activeWorkspace.id}
            ctx={{
              quotes: universeQuotes,
              indices,
              news,
              predictions,
              groupQuotes,
              alternativeData,
              onSelect,
              hotkeyRegistry,
              onRebindHotkey: rebindHotkey,
              executionGateway,
              workspaceId: activeWorkspace.id,
              // CERE-399 R2-B：市场级 TSP 面板的门控唯一依据。缺省会被 
              // marketUniverseIncludesAShares 当作「含 A 股」，那样加密/美股工作区会误调 TSP。
              universe: activeWorkspace.universe ?? 'all',
            }}
            panels={panels}
            containers={containers}
            setWorkspace={setWorkspaceSlice}
            layout={layout}
            onLayoutChange={onLayoutChange}
            onChangeGroup={changeGroup}
            onSetGroupQuote={setGroupQuote}
            onPinSymbol={pinSymbol}
          />
        )}
      </main>
      <footer className="status-bar md-typescale-label-medium">
        <span className="status-dot" aria-hidden="true" />
        <span className="status-message">{status}</span>
        <span className="status-right">
          实时模拟行情 · {panels.length} 个面板 · 延迟 0ms
        </span>
      </footer>
    </div>
  )
}
