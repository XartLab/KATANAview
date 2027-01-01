// SPDX-License-Identifier: AGPL-3.0-only
import { datasetName, fieldName } from '../../../connections/sources/dataset-names'
import { i18n } from '../../../i18n/i18n'
import { openSourceIds } from '../../../connections/connect/connection'
import { useSelector } from '@tanstack/react-store'
import { useLingui } from '@lingui/react/macro'
import { lazy, useContext, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { replayFollows } from '../../../connections/sources/replay'
import type { FetchSummary } from '../../../analysis/fetching'
import type { AnalysisEnv } from '../../../analysis/functions'
import { sourceTableDefinition } from '../../../analysis/cite-wiring'
import { marketWords } from '../../../analysis/market-words'
import { usePackTools } from '../../../analysis/pack-tools'
import { activeTool } from '../../../analysis/tools'
import { callInputKeys, needsSymbol } from '../../../analysis/definition'
import { applyView, parseSaved, parseViews } from '../../../analysis/view-switch'
import { anyConnected, useReplay, useServiceSources } from '../../../connections/sources/data-sources'
import { datasetCandidates, knownDataset, type DatasetChoices } from '../../../connections/sources/sources'
import { Button } from '../../../ui/Button'
import { OrbitLoadingBoundary } from '../../../ui/OrbitLoadingBoundary'
import { usePanelHost } from '../host'
import { PanelState } from '../PanelState'
import { searchMarket } from '../symbol/search-market'
import type { PanelContext } from '../types'
import { resolveWatchlist, watchlistSymbols } from '../symbol/watchlists'
import { TileLack } from './TileLack'
import { usePanelWiring } from './panel-wiring'
import { PageGateContext } from './page-gate'
import { TRADE_DATE } from './trade-date'
import { renderProblem } from '../../../i18n/problem'
import { watchlistName } from '../symbol/watchlist-name'
import { RowSequenceContext } from '../../../analysis/adapters/row-sequence'
import { PREVIEW_TOOLS, useTableSequence } from './table-sequence'

// 分析组件面板的主体（决策记录 0011）：一份内置工具或 Agent 给的工具，按面板的联动组品种、板块、交易日、自选列表、周期与根数现算。
// 渲染 A2UI 的那一摊（约 78 KB gzip）按需加载：打开这个面板时才进来，不进首屏。
// 工具要的数据没有时停在空态，不画样本数据（决策记录 0005）：要品种或自选列表的看有没有行情连接，
// 取数据集的（query）看有没有连接提供那个数据集（#442），缺哪个写哪个。

/** 两份「数据集用哪个来源」的选择是不是一样（键与值都一样）。 */
const sameChoices = (a: DatasetChoices, b: DatasetChoices): boolean => {
  const keys = Object.keys(a)
  return keys.length === Object.keys(b).length && keys.every((key) => a[key] === b[key])
}

const AnalysisSurface = lazy(() =>
  import('../../../analysis/AnalysisSurface').then((module) => ({ default: module.AnalysisSurface })),
)

export function AnalysisBody({
  ctx,
  onFetch,
  compact,
  watchRows,
  pastDay = null,
}: {
  ctx: PanelContext
  /** 在看板的格子里：缺数据源时只写一行原因，不给按钮（看板顶上的横幅给入口）。 */
  compact?: boolean
  /** 取数状况变了报一声（看板的格子用，#1801）；retry 跟加载超时的「重试」是同一个：整块重建、重新取。 */
  onFetch?: (summary: FetchSummary | null, retry: () => void) => void
  /** 看板数一格里几只票跟选中的题材有关（#3124，analysis/theme-link.ts）；要稳定，换了整块重建。 */
  watchRows?: AnalysisEnv['watchRows']
  /** 看板看的是哪个往日（analysis/off-day.ts）；看最近一天是 null。 */
  pastDay?: string | null
}) {
  const host = usePanelHost()
  const connections = useSelector(host.store, (state) => openSourceIds(state.prefs.connections))
  // 按内容比：改任何个人偏好（换品种会记「最近的品种」）都从存储里现读一整份（store.ts 的 freshPrefs），这一项每次都是新对象；
  // 按引用比的话 env 跟着变，看板每一格的 surface 整块重建、重新取数（#2843 里量到：点一行，四格各重建一次）。
  const choices = useSelector(host.store, (state) => state.prefs.datasetSources, { compare: sameChoices })
  const lists = useSelector(host.store, (state) => state.prefs.watchlists)
  const mine = useSelector(host.store, (state) => state.prefs.myTools)
  // 加载超过 10 秒点「重试」：attempt 加一，surface 换 key 整块重建，所有函数重新求值、query 重新发出，旧请求随卸载中止（照全部价格、图表的重试写法）。
  const [attempt, setAttempt] = useState(0)
  const gate = useContext(PageGateContext)
  const replay = useReplay()
  const session = replayFollows(replay) ? replay.session : ''
  // 空态要跟着清单重画（「没有行情」、来源的名字）；要不要重建只看下面的接线。
  useServiceSources()
  // 这个面板问过的数据集与品种换了来源，version 才变（#3728）。
  const { wiring, version } = usePanelWiring(connections, choices, session)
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
  const viewSource = useMemo(
    () => (dataset: string) => wiring.dataset(dataset)?.spec ?? null,
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- version 不在函数里读，只用来在数据集换了来源时重算
    [wiring, version],
  )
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
  // 表报给品种详情的上一只 / 下一只（#2843）：名字写工具名，跟格子标题一致。放在所有提前返回之前（hook 的次序不变）。
  // 个股预览（#2985）：接了的工具（PREVIEW_TOOLS，初版是行情明细）把宿主的预览浮层交给表。
  const sequence = useTableSequence(
    ctx.instance.id,
    ctx.instance.group,
    tool.name,
    ctx.instance.symbol,
    PREVIEW_TOOLS.has(String(ctx.settings.tool)) ? host.stockPreview : undefined,
  )
  const list = resolveWatchlist(lists, ctx.settings.list)
  const symbols = useMemo(() => watchlistSymbols(list), [list])
  // /mine：自选与持仓的品种（重点资讯判「涉及自选、持仓」）。持仓是台账里数量不为 0 的仓位；只有绑了 /mine 的工具才读台账。
  const wantsMine = keys.has('mine')
  const ledgerVersion = useSelector(host.ledger.store, (state) => state.version)
  const holdings = useMemo(() => {
    if (!wantsMine) return []
    const rows = host.ledger.query({ kind: 'positions' }) as { instrument: string; qty: string }[]
    return [...new Set(rows.filter((row) => Number(row.qty) !== 0).map((row) => row.instrument))]
    // 台账是可变对象，版本号变了才重读。
    // oxlint-disable-next-line react-hooks/exhaustive-deps
  }, [host.ledger, ledgerVersion, wantsMine])
  const mineSymbols = useMemo(() => ({ watchlist: symbols, holdings }), [symbols, holdings])

  // 联动用最新的 dispatch（ctx 每次渲染都是新的）；在提交之后记下，不在渲染里写 ref。
  const dispatch = useRef(ctx.dispatch)
  const openDialog = useRef(ctx.openDialog)
  const symbolNow = useRef(ctx.instance.symbol)
  useLayoutEffect(() => {
    dispatch.current = ctx.dispatch
    openDialog.current = ctx.openDialog
    symbolNow.current = ctx.instance.symbol
  })
  const listId = list.id
  const listName = watchlistName(list)
  // env 变了 surface 才重建、函数重新订阅：换了连接，或面板用到的数据集、品种换了来源（panel-wiring.ts）。回放换了用下面 AnalysisSurface 的 key 表达。
  const env = useMemo<AnalysisEnv>(
    () => ({
      source: wiring.symbol,
      // 品种是面板实例上的；板块、交易日是带同步的设置（spec.tsx），都走 dispatch：照常存档、进 Agent 日志；跟周期一样不进撤销（同组会分叉）。
      link: (channel, value) => {
        // 交易日只认 YYYY-MM-DD：别的写法（2026/10/29、带时刻的）写进去，工具条认不出、取数也会失败，不写。
        // 空串是「回到最近交易日」（同工具条上的清除，选股公式的「回到最近」用，#2733），照写。
        if (channel === 'tradeDate' && value !== '' && !TRADE_DATE.test(value)) return
        dispatch.current(
          channel === 'symbol' ? { type: 'symbol', symbol: value } : { type: 'set', key: channel, value },
        )
      },
      dataset: (id) => {
        const provider = wiring.dataset(id)
        return provider && gate ? gate.pass(provider) : provider
      },
      watchRows,
      pastDay,
      // 行菜单的加自选与新建提醒（#2486）：都走宿主的唯一入口（自选的 watchlistAction、提醒对话框），不另开旁路。
      rowActions: {
        addToWatchlist: {
          list: listName,
          run: (symbol) => void host.watchlistAction({ type: 'add', list: listId, symbols: [symbol] }),
        },
        newAlert: (symbol) => openDialog.current({ type: 'alert', symbol }),
      },
      retry: () => setAttempt((value) => value + 1),
      // 在图上看某一段（#3043）：先换品种再 showRange，同「数据」面板的「在图上看」（data-status/show-on-chart.ts）；没进联动组时 showRange 回原因。
      showRange: (symbol, from, to) => {
        if (symbolNow.current !== symbol) {
          const changed = dispatch.current({ type: 'symbol', symbol })
          if (!changed.ok) return changed
        }
        const shown = dispatch.current({ type: 'showRange', symbol, from, to })
        return shown.ok ? { ok: true } : shown
      },
      // 来源角标的「打开原表」（#1069）：在这个面板旁边开一个只含这张表的分析组件面板，定义由我们生成、不经 Agent。
      openTable: (dataset, params) =>
        host.placePanel(ctx.instance.id, 'analysis', {
          definition: JSON.stringify(
            sourceTableDefinition(knownDataset(dataset)?.spec.name ?? dataset, dataset, params),
          ),
        }),
    }),
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- version 不在 env 里读，只用来在用到的来源换了时重建 env
    [wiring, version, host, ctx.instance.id, listId, listName, watchRows, pastDay, gate],
  )
  const saveParams = (params: Record<string, unknown>) => {
    dispatch.current({ type: 'set', key: 'params', value: JSON.stringify(params) })
  }
  const data = useMemo(
    () => ({
      symbol: ctx.instance.symbol,
      watchlist: symbols,
      mine: mineSymbols,
      interval: String(ctx.settings.interval),
      count: Number(ctx.settings.count),
      sector: String(ctx.settings.sector),
      // 没选交易日写 null：query 的参数里丢掉它，数据集按默认（最近一个交易日）取。
      tradeDate: ctx.settings.tradeDate ? String(ctx.settings.tradeDate) : null,
    }),
    [
      ctx.instance.symbol,
      symbols,
      mineSymbols,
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
  const missing = [...tool.datasets].find((id) => !wiring.dataset(id))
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
        <p>{t`数据集 ${missing} 由「${name}」提供，但它没连上或不再提供，在连接窗里连上它，或在数据集来源里改回自动`}</p>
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
  // 全部图表的回放开着、这张表的来源不能回放：它只有实时的数，拿来当回放时刻的数就是看到了未来，所以回放期间不显示（产品盘点「时间光标」）。
  const live = [...tool.datasets].find((id) => wiring.dataset(id)?.clock === 'liveDuringReplay')
  if (live) {
    const name = datasetName(i18n, live, knownDataset(live)?.spec.name)
    if (compact) return <TileLack tag={t`回放中`} text={t`「${name}」的来源不能回放`} />
    return (
      <PanelState title={t`回放中：「${name}」的来源不能回放`}>
        <p>{t`表的来源只有实时数据，回放时看不到当时的样子，所以不显示，退出回放就恢复`}</p>
      </PanelState>
    )
  }
  const symbolic = tool.definition ? needsSymbol(tool.definition) : keys.has('symbol')
  const needsFeed = symbolic || keys.has('watchlist') || tool.feed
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
  if (symbolic && ctx.instance.symbol === null) {
    return (
      <PanelState
        title={t`选择一个品种看「${tool.name}」`}
        actions={<Button onClick={() => ctx.openDialog({ type: 'instruments' })}>{t`选择品种`}</Button>}
      >
        <p>{t`${tool.description}。`}</p>
      </PanelState>
    )
  }
  // 自选只拿来置顶、排序（不喂给取数）时，空自选不拦。
  if (
    keys.has('watchlist') &&
    symbols.length === 0 &&
    tool.definition &&
    callInputKeys(tool.definition).has('watchlist')
  ) {
    return (
      <PanelState title={t`自选列表「${watchlistName(list)}」里还没有品种`}>
        <p>{t`在自选面板里往这个列表加品种，这里就按它们现算。`}</p>
      </PanelState>
    )
  }
  return (
    <OrbitLoadingBoundary
      key={attempt}
      label={t`正在载入分析组件`}
      what={t`分析组件`}
      fill
      onRetry={() => setAttempt((value) => value + 1)}
    >
      <RowSequenceContext value={sequence}>
        <AnalysisSurface
          // 全部图表的回放换了一段（开始、换起点、退出）：整块重建，表按新的时刻重取。单图回放只管那张图，看板不跟。
          key={session}
          definition={worded ?? tool.definition}
          env={env}
          data={data}
          params={saved}
          onParams={saveParams}
          mode={ctx.settings.show === 'raw' ? 'raw' : 'view'}
          onFetch={onFetch ? (summary) => onFetch(summary, () => setAttempt((value) => value + 1)) : undefined}
        />
      </RowSequenceContext>
    </OrbitLoadingBoundary>
  )
}
