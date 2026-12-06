// SPDX-License-Identifier: AGPL-3.0-only
import { datasetName, fieldName } from '../../connections/dataset-names'
import { i18n } from '../../i18n/i18n'
import { openSourceIds } from '../../connections/connection'
import { useSelector } from '@tanstack/react-store'
import { useLingui } from '@lingui/react/macro'
import { lazy, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { FetchSummary } from '../../analysis/fetching'
import type { AnalysisEnv } from '../../analysis/functions'
import { sourceTableDefinition } from '../../analysis/cite-wiring'
import { marketWords } from '../../analysis/market-words'
import { usePackTools } from '../../analysis/pack-tools'
import { activeTool } from '../../analysis/tools'
import { setSignalFocus, setSignalMarks } from '../../analysis/minute-signal-marks'
import { createListScope } from '../../analysis/minute-signal-replay'
import { applyView, parseSaved, parseViews } from '../../analysis/view-switch'
import { anyConnected, useReplay, useServiceSources } from '../../connections/data-sources'
import { datasetCandidates, datasetProvider, knownDataset, sourceFor } from '../../connections/sources'
import { Button } from '../../ui/Button'
import { LoadingBoundary } from '../../ui/LoadingBoundary'
import { usePanelHost } from '../kit/host'
import { PanelState } from '../kit/PanelState'
import { searchMarket } from '../kit/search-market'
import type { PanelContext } from '../kit/types'
import { resolveWatchlist, watchlistSymbols } from '../kit/watchlists'
import { TileLack } from './TileLack'
import { useViewSource } from './view-source'
import { TRADE_DATE } from './trade-date'
import { renderProblem } from '../../i18n/problem'
import { watchlistName } from '../kit/watchlist-name'

// 分析组件面板的主体（决策记录 0011）：一份内置工具或 Agent 给的工具，按面板的联动组品种、板块、交易日、自选列表、周期与根数现算。
// 渲染 A2UI 的那一摊（约 78 KB gzip）按需加载：打开这个面板时才进来，不进首屏。
// 工具要的数据没有时停在空态，不画样本数据（决策记录 0005）：要品种或自选列表的看有没有行情连接，
// 取数据集的（query）看有没有连接提供那个数据集（#442），缺哪个写哪个。

const AnalysisSurface = lazy(() =>
  import('../../analysis/AnalysisSurface').then((module) => ({ default: module.AnalysisSurface })),
)

export function AnalysisBody({
  ctx,
  onFetch,
  compact,
}: {
  ctx: PanelContext
  /** 在看板的格子里：缺数据源时只写一行原因，不给按钮（看板顶上的横幅给入口）。 */
  compact?: boolean
  /** 取数状况变了报一声（看板的格子用，#1801）；retry 跟加载超时的「重试」是同一个：整块重建、重新取。 */
  onFetch?: (summary: FetchSummary | null, retry: () => void) => void
}) {
  const host = usePanelHost()
  const connections = useSelector(host.store, (state) => openSourceIds(state.prefs.connections))
  const choices = useSelector(host.store, (state) => state.prefs.datasetSources)
  const lists = useSelector(host.store, (state) => state.prefs.watchlists)
  const mine = useSelector(host.store, (state) => state.prefs.myTools)
  // 加载超过 10 秒点「重试」：attempt 加一，surface 换 key 整块重建，所有函数重新求值、query 重新发出，旧请求随卸载中止（照全部价格、图表的重试写法）。
  const [attempt, setAttempt] = useState(0)
  const replay = useReplay()
  const service = useServiceSources()
  // 界面语言切了：工具名、描述（内置的与我的工具的副本名）按新语言重算，定义也跟着按新语言取（见下面的 memo 依赖）。
  const { i18n: lingui, t } = useLingui()
  // 扩展登记的工具变了（装、卸载、热重载）：重算当前工具，卸载了的格子改写「扩展已卸载」。
  const extensionTools = usePackTools()
  const tool = useMemo(
    () => activeTool(ctx.settings.tool, ctx.settings.definition, mine),
    // activeTool 里的名字与描述是调用时按当前语言取的（t`…`），语言变了要重算；规则看不见这层依赖，所以声明它。
    // oxlint-disable-next-line react-hooks/exhaustive-deps
    [ctx.settings.tool, ctx.settings.definition, mine, lingui.locale, extensionTools],
  )
  const keys = tool.keys
  // 输入控件的值：存在设置里的 JSON，建工具时读一次（AnalysisSurface 里和定义的默认值合并）；用户改了写回设置。
  const saved = useMemo(() => parseSaved(ctx.settings.params), [ctx.settings.params])
  // 换了画法（issue #2225，analysis/view-switch.ts）：按设置里存的 views 把工具里那个数据组件换掉；Agent 给的定义没有工具编号，不换。
  // 选的画法不在候选里（换了工具、数据集没了）applyView 原样返回同一个定义对象，面板不重建。
  const viewSource = useViewSource()
  const view = tool.custom ? undefined : parseViews(ctx.settings.views)[String(ctx.settings.tool)]
  const shown = useMemo(
    () =>
      tool.definition && view
        ? applyView(tool.definition, view, viewSource, { label: (field) => fieldName(lingui, field.name, field.label) })
        : tool.definition,
    // 字段名按当前语言取，语言变了重算。
    // oxlint-disable-next-line react-hooks/exhaustive-deps
    [tool.definition, view, viewSource, lingui.locale],
  )
  // A 股的品种（没有品种时看工作区选的市场）上「24 小时涨跌」写「今日涨跌」（analysis/market-words.ts）。
  const market = searchMarket(ctx.instance.symbol, ctx.market)
  const worded = useMemo(
    () => (shown ? marketWords(shown, market === 'cn' ? 'cn' : 'general') : shown),
    // 换词按当前语言取，语言变了重算。
    // oxlint-disable-next-line react-hooks/exhaustive-deps
    [shown, market, lingui.locale],
  )
  const list = resolveWatchlist(lists, ctx.settings.list)
  const symbols = useMemo(() => watchlistSymbols(list), [list])

  // 联动用最新的 dispatch（ctx 每次渲染都是新的）；在提交之后记下，不在渲染里写 ref。
  const dispatch = useRef(ctx.dispatch)
  const openDialog = useRef(ctx.openDialog)
  const instanceSymbol = useRef(ctx.instance.symbol)
  useLayoutEffect(() => {
    dispatch.current = ctx.dispatch
    openDialog.current = ctx.openDialog
    instanceSymbol.current = ctx.instance.symbol
  })
  const listId = list.id
  const listName = watchlistName(list)
  const group = ctx.instance.group
  // 自选列表给自己选范围的工具（盘中信号回放）：放在一个小仓库里随列表更新，不放进 env 的依赖（列表一变整块重建、所有函数重取）。
  const [listScope] = useState(() => createListScope({ name: listName, symbols }))
  useLayoutEffect(() => listScope.set({ name: listName, symbols }), [listScope, listName, symbols])
  // env 只跟着连接变：变了 surface 才重建、函数重新订阅。回放换了、本机服务的数据源列表到了也要重建
  // （sourceFor 按当前回放与服务的数据源取数），用 env 的依赖与下面 AnalysisSurface 的 key 表达。
  const env = useMemo<AnalysisEnv>(
    () => ({
      source: (symbol) => sourceFor(symbol, connections),
      // 品种是面板实例上的；板块、交易日是带同步的设置（spec.tsx），都走 dispatch：照常存档、进 Agent 日志；跟周期一样不进撤销（同组会分叉）。
      link: (channel, value) => {
        // 交易日只认 YYYY-MM-DD：别的写法（2026/10/29、带时刻的）写进去，工具条认不出、取数也会失败，不写。
        if (channel === 'tradeDate' && !TRADE_DATE.test(value)) return
        dispatch.current(
          channel === 'symbol' ? { type: 'symbol', symbol: value } : { type: 'set', key: channel, value },
        )
      },
      dataset: (id) => datasetProvider(id, connections, choices),
      // 行菜单的加自选与新建提醒（#2486）：都走宿主的唯一入口（自选的 watchlistAction、提醒对话框），不另开旁路。
      rowActions: {
        addToWatchlist: {
          list: listName,
          run: (symbol) => void host.watchlistAction({ type: 'add', list: listId, symbols: [symbol] }),
        },
        newAlert: (symbol) => openDialog.current({ type: 'alert', symbol }),
      },
      retry: () => setAttempt((value) => value + 1),
      watchlist: listScope,
      // 盘中信号回放（#2760）：标记按联动组登给同组的图（minute-signal-marks.ts）；「在图上看」先换联动组的品种，再把同组的图摆到那一刻前后
      // （showRange，同日志的「在图上看」），并登记看的是哪一次。没进联动组没有对象：标记不登，「在图上看」回原因。
      minuteSignals: {
        mark: (next) => {
          if (group !== null) setSignalMarks(group, next)
        },
        show: (symbol, time) => {
          if (group === null)
            return { ok: false, message: t`先联动：给这个面板和图表选同一个联动组（面板左上角的圆点），才能在图上看。` }
          if (instanceSymbol.current !== symbol) {
            const changed = dispatch.current({ type: 'symbol', symbol })
            if (!changed.ok) return changed
          }
          setSignalFocus(group, { symbol, time })
          const shown = dispatch.current({ type: 'showRange', symbol, from: time, to: time + 60_000 })
          return shown.ok ? { ok: true } : shown
        },
      },
      // 来源角标的「打开原表」（#1069）：在这个面板旁边开一个只含这张表的分析组件面板，定义由我们生成、不经 Agent。
      openTable: (dataset, params) =>
        host.placePanel(ctx.instance.id, 'analysis', {
          definition: JSON.stringify(
            sourceTableDefinition(knownDataset(dataset)?.spec.name ?? dataset, dataset, params),
          ),
        }),
    }),
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- service 不在 env 里读，只用来在服务的数据源列表到达时重建 env
    [connections, choices, service, host, ctx.instance.id, listId, listName, group, listScope],
  )
  const saveParams = (params: Record<string, unknown>) => {
    dispatch.current({ type: 'set', key: 'params', value: JSON.stringify(params) })
  }
  const data = useMemo(
    () => ({
      symbol: ctx.instance.symbol,
      watchlist: symbols,
      interval: String(ctx.settings.interval),
      count: Number(ctx.settings.count),
      sector: String(ctx.settings.sector),
      // 没选交易日写 null：query 的参数里丢掉它，数据集按默认（最近一个交易日）取。
      tradeDate: ctx.settings.tradeDate ? String(ctx.settings.tradeDate) : null,
    }),
    [
      ctx.instance.symbol,
      symbols,
      ctx.settings.interval,
      ctx.settings.count,
      ctx.settings.sector,
      ctx.settings.tradeDate,
    ],
  )

  if (!tool.definition) {
    return (
      <PanelState title={tool.name}>
        <ul>
          {tool.problems.map((problem) => {
            const text = renderProblem(problem, i18n)
            return <li key={text}>{text}</li>
          })}
        </ul>
      </PanelState>
    )
  }
  const missing = [...tool.datasets].find((id) => !datasetProvider(id, connections, choices))
  const chosen = missing ? choices[missing] : undefined
  if (missing && chosen) {
    // 选定了来源、它现在取不到：照实说，不换成别的来源（#450）。
    const known = knownDataset(missing)
    const name =
      datasetCandidates(missing, connections).find((item) => item.source === chosen)?.name ??
      chosen.slice('service:'.length)
    if (compact)
      return <TileLack tag={t`未连接`} text={t`选定的来源取不到「${datasetName(i18n, missing, known?.spec.name)}」`} />
    return (
      <PanelState
        title={t`选定的来源取不到「${datasetName(i18n, missing, known?.spec.name)}」`}
        actions={<Button onClick={() => ctx.openDialog({ type: 'connections' })}>{t`连接…`}</Button>}
      >
        <p>{t`数据集 ${missing} 选定由「${name}」提供，它现在没连上或不再提供这个数据集。在连接窗里连上它，或在「数据集来源」里改回自动。`}</p>
      </PanelState>
    )
  }
  if (missing) {
    const known = knownDataset(missing)
    if (compact)
      return (
        <TileLack
          tag={t`未连接`}
          text={t`这一格要「${datasetName(i18n, missing, known?.spec.name)}」，没有数据源提供`}
        />
      )
    return (
      <PanelState
        title={
          known ? t`没有连接提供「${datasetName(i18n, missing, known.spec.name)}」` : t`没有连接提供数据集 ${missing}`
        }
        actions={<Button onClick={() => ctx.openDialog({ type: 'connections' })}>{t`连接…`}</Button>}
      >
        <p>
          {known
            ? t`这份工具要的数据集 ${missing} 由「${known.source}」提供，在连接窗里打开它。`
            : t`本机服务的连接里没有这个数据集。`}
        </p>
      </PanelState>
    )
  }
  const needsFeed = keys.has('symbol') || keys.has('watchlist') || tool.feed
  if (needsFeed && !anyConnected(connections)) {
    return (
      <PanelState
        title={t`没有行情`}
        actions={<Button onClick={() => ctx.openDialog({ type: 'connections' })}>{t`连接…`}</Button>}
      >
        <p>{t`分析组件的数都由行情现算，没连接时不显示任何数字。`}</p>
      </PanelState>
    )
  }
  if (keys.has('symbol') && ctx.instance.symbol === null) {
    return (
      <PanelState
        title={t`选择一个品种看「${tool.name}」`}
        actions={<Button onClick={() => ctx.openDialog({ type: 'instruments' })}>{t`选择品种`}</Button>}
      >
        <p>{t`${tool.description}。`}</p>
      </PanelState>
    )
  }
  if (keys.has('watchlist') && symbols.length === 0) {
    return (
      <PanelState title={t`自选列表「${watchlistName(list)}」里还没有品种`}>
        <p>{t`在自选面板里往这个列表加品种，这里就按它们现算。`}</p>
      </PanelState>
    )
  }
  return (
    <LoadingBoundary
      key={attempt}
      label={t`正在载入分析组件`}
      what={t`分析组件`}
      fill
      onRetry={() => setAttempt((value) => value + 1)}
    >
      <AnalysisSurface
        key={replay?.session ?? ''}
        definition={worded ?? tool.definition}
        env={env}
        data={data}
        params={saved}
        onParams={saveParams}
        mode={ctx.settings.show === 'raw' ? 'raw' : 'view'}
        onFetch={onFetch ? (summary) => onFetch(summary, () => setAttempt((value) => value + 1)) : undefined}
      />
    </LoadingBoundary>
  )
}
