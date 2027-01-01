// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { useSelector } from '@tanstack/react-store'
import { useContext, useEffect, useState } from 'react'
import type { BriefModule } from '../../analysis/brief/doc'
import { cleanFocus, dayFocus } from '../../analysis/brief/focus'
import { briefHistory, nextDayHistory } from '../../analysis/brief/history'
import { sourceTableDefinition } from '../../analysis/cite-wiring'
import { briefToolName } from '../../analysis/tools'
import { now } from '../../connections/clock'
import { openSourceIds } from '../../connections/connect/connection'
import { useServiceSources } from '../../connections/sources/data-sources'
import { datasetName } from '../../connections/sources/dataset-names'
import { datasetProvider, knownDataset } from '../../connections/sources/sources'
import { PageGateContext } from '../kit/analysis-body/page-gate'
import { Button } from '../../ui/Button'
import { agentReady, askAgent } from '../kit/ask-agent'
import { usePanelHost } from '../kit/host'
import { PanelState } from '../kit/PanelState'
import type { PanelContext } from '../kit/types'
import { BriefBody } from './BriefBody'
import { BriefHistory } from './BriefHistory'
import { briefDate, briefRequest } from './brief-request'
import { FocusField } from './FocusField'
import { NextDayBody } from './NextDayBody'
import { newsOverflow } from './news-overflow'
import { rememberFocus } from './recent-focus'
import { RecapPeriodsStrip } from './RecapPeriodsStrip'
import { auctionLines, loadAuction } from './auction-context'
import { AuctionRecapStrip } from './AuctionRecapStrip'
// 稿件格画的是分析组件的样式（kc-an-*）。那份样式按需加载，平常由同一块看板里的 A2UI 格（AnalysisSurface）带进来；
// 看板里只有稿件格时没人带，字号、间距全掉回浏览器默认（#2755 截图发现），所以这里自己引一次（同一份 CSS 只进一次）。
import '../../styles/analysis.css'

// A 股看板的稿件格（规格 #1802）：早报、复盘总结、明日验证。不走 A2UI：稿的状态（草稿、已接受、等 Agent 写）与接受、改、退回要交互，
// 画法用分析组件已有的件与样式（结论句的分段、来源角标、读数字体、状态灯），不另加样式（已定：先用现有的看板组件）。
// 没连 A 股数据源时照实说，不写稿、不判；没连 Agent 时照样显示已经接受过的稿。

/** 每分钟重读一次时间：默认看哪一天、复盘能不能写、明日验证到没到判的时点，都是按分钟定的（15:05、09:15）。 */
const MINUTE = 60_000

// 关注方向与历史（#3014）：「让 Agent 写」前可以填一行「特别关注」，随请求发出、收稿时记到稿上；格头的「历史」开关（BoardTile）
// 把正文换成按交易日的历史列表，点一天只读看那天的稿，「回到今天」换回来。

export function BriefTile({
  ctx,
  module,
  history = false,
  onHistory,
  onPast,
}: {
  ctx: PanelContext
  module: BriefModule
  /** 格头的「历史」开着。 */
  history?: boolean
  onHistory?: (open: boolean) => void
  /** 这一格存过别的交易日的稿（不止格子现在看的这天）：格头的「历史」按钮常显（BoardTile）。 */
  onPast?: (past: boolean) => void
}) {
  const { t, i18n } = useLingui()
  const host = usePanelHost()
  const connections = useSelector(host.store, (state) => openSourceIds(state.prefs.connections))
  const choices = useSelector(host.store, (state) => state.prefs.datasetSources)
  const agent = useSelector(host.store, (state) => state.prefs.agent)
  // 服务的数据集清单到了要重画（有没有连接提供 A 股数据集）。
  useServiceSources()
  const gate = useContext(PageGateContext)
  const gated = (dataset: string) => {
    const provider = datasetProvider(dataset, connections, choices)
    return provider && gate ? gate.pass(provider) : provider
  }
  const [time, setTime] = useState(() => now())
  useEffect(() => {
    const timer = setInterval(() => setTime(now()), MINUTE)
    return () => clearInterval(timer)
  }, [])
  const chosen = ctx.settings.tradeDate ? String(ctx.settings.tradeDate) : null
  const date = briefDate(module, chosen, time)
  // 存过别的交易日的稿：告诉格头让「历史」按钮常显（没存过时照旧只在指到格子上才出）。
  const past = useSelector(host.briefs.store, (state) =>
    (module === 'nextDay' ? nextDayHistory(state.entries, state.checks) : briefHistory(state.entries, module)).some(
      (item) => item.date !== date,
    ),
  )
  useEffect(() => onPast?.(past), [past, onPast])
  // 历史里打开的那一天（只读）；关了历史就回到今天。格头的开关在 BoardTile，关掉时这里也清掉所选的日子，
  // 再开历史回到列表，不直接跳回先前那天（#3014 评审；渲染时对上开关，不靠 effect 晚一拍）。
  const [day, setDay] = useState<string | null>(null)
  const [wasOpen, setWasOpen] = useState(history)
  if (wasOpen !== history) {
    setWasOpen(history)
    if (!history) setDay(null)
  }
  // 输入框里的方向按「模块 + 交易日」走（#3014 评审）：人在框里改过就用改的（只认改的那一天），没改过就用这一天记下的或稿上的
  // （dayFocus，跟着稿件库变：异步读完后填回，换了交易日就换成那天的，不带着上一天的方向）。
  const slot = `${module}:${date}`
  const stored = useSelector(host.briefs.store, (state) => dayFocus(state, module, date))
  const [typed, setTyped] = useState<{ slot: string; text: string } | null>(null)
  const focus = typed?.slot === slot ? typed.text : stored
  const setFocus = (text: string) => setTyped({ slot, text })
  const provided = (dataset: string) => datasetProvider(dataset, connections, choices) !== null
  if (!provided('cn.sentiment'))
    return (
      <PanelState
        title={t`未连接 A 股数据源`}
        actions={<Button onClick={() => ctx.openDialog({ type: 'connections' })}>{t`连接…`}</Button>}
      >
        <p>{t`稿里的每个数都要从 A 股数据集里取；没连上时不写稿，也不判明日验证`}</p>
      </PanelState>
    )
  const ready = agent.connected !== null && agent.connected !== 'mcp' && agentReady(host)
  // 复盘的四段条（#2977）：指数分时由哪个连接提供（没有就由四段条自己写一句缺什么）。
  const intraday = module === 'recap' ? gated('cn.intraday') : null
  const auctionProvider = module === 'recap' ? gated('cn.auction') : null
  const ask = (note?: string) => {
    void (async () => {
      // 新闻一天可能不止一次给的行数：先问一共几条，多出来的写进请求（取不到也照实写）。
      const feed = module !== 'nextDay' ? datasetProvider('news.feed', connections, choices) : null
      const days = feed ? datasetProvider('news.days', connections, choices) : null
      const overflow = feed
        ? await newsOverflow(
            days && ((dataset, params, signal) => days.query(dataset, params, signal)),
            date,
            new AbortController().signal,
          )
        : 0
      // 复盘带竞价对照（#2666，TSP R08）：同格子顶上那张卡的数，连同来源与时点写进请求；取不到写原因。
      const auction =
        module === 'recap' && auctionProvider
          ? auctionLines(
              await loadAuction(
                (dataset, params, signal) => auctionProvider.query(dataset, params, signal),
                date,
                new AbortController().signal,
              ),
            )
          : []
      const direction = cleanFocus(focus)
      const request = briefRequest(module, date, briefToolName(module), provided, overflow, direction, auction)
      const text = note
        ? `${request}
${note}`
        : request
      if (host.store.get().prefs.agent.connected === 'mcp') return connectAgent()
      const result = askAgent(host, ctx.openDialog, text)
      if (ready && result.ok) {
        host.briefs.act({ type: 'wait', module, date, focus: direction })
        if (direction) rememberFocus(direction)
        // 框里换成实际发出去的样子（去了首尾空白、并了换行、截到 80 字）。
        setFocus(direction ?? '')
      }
    })()
  }
  const connectAgent = () => ctx.openDialog({ type: 'connections', page: 'agent' })
  // 来源角标的「打开原表」：在这块看板旁边开一个只含那张表的分析组件面板，用写稿时的参数（#1069 的做法）。
  const openTable = (dataset: string, params: Readonly<Record<string, unknown>>) =>
    host.placePanel(ctx.instance.id, 'analysis', {
      definition: JSON.stringify(
        sourceTableDefinition(datasetName(i18n, dataset, knownDataset(dataset)?.spec.name), dataset, params),
      ),
    })
  const back = () => {
    setDay(null)
    onHistory?.(false)
  }
  if (history && day === null)
    return (
      <div className="kc-an kc-an-brief">
        <BriefHistory module={module} today={date} onOpen={setDay} onBack={back} />
      </div>
    )
  // 只读看历史里的一天：不能写、不能改，只能看、复制、下载。
  const readOnly = history && day !== null
  const shownDate = readOnly ? day : date
  // 关注方向的框：连着 Agent 才有；空态里放在「让 Agent 写」上面，有稿时点「重写」才展开（BriefBody）。历史里只读，不给。
  const field = ready && !readOnly ? <FocusField value={focus} onChange={setFocus} /> : null
  const body =
    module === 'nextDay' ? (
      <NextDayBody
        // 按日期（与是不是只读）重新挂载：换了日子，改到一半、退回到一半的状态不带过去。
        key={`${readOnly ? 'day' : 'today'}:${shownDate}`}
        date={shownDate}
        time={time}
        ready={ready}
        readOnly={readOnly}
        focusField={field}
        onAsk={ask}
        onConnect={connectAgent}
        openTable={openTable}
      />
    ) : (
      <>
        {module === 'recap' && !readOnly && (
          <>
            <RecapPeriodsStrip
              date={shownDate}
              time={time}
              query={intraday && ((dataset, params, signal) => intraday.query(dataset, params, signal))}
              source={intraday?.source ?? null}
              seconds={intraday?.spec.refresh.kind === 'interval' ? intraday.spec.refresh.seconds : null}
            />
            <AuctionRecapStrip
              date={shownDate}
              time={time}
              query={auctionProvider && ((dataset, params, signal) => auctionProvider.query(dataset, params, signal))}
              source={auctionProvider?.source ?? null}
              seconds={auctionProvider?.spec.refresh.kind === 'interval' ? auctionProvider.spec.refresh.seconds : null}
              onLink={(symbol) => ctx.dispatch({ type: 'symbol', symbol })}
            />
          </>
        )}
        <BriefBody
          key={`${readOnly ? 'day' : 'today'}:${shownDate}`}
          module={module}
          date={shownDate}
          time={time}
          ready={ready}
          readOnly={readOnly}
          focusField={field}
          onAsk={ask}
          onConnect={connectAgent}
          openTable={openTable}
        />
      </>
    )
  return (
    <div className="kc-an kc-an-brief">
      {readOnly && (
        <div className="kc-brief-bar" role="status" aria-label={t`在看历史`}>
          <span className="kc-an-text is-note">{t`${day} · 历史稿，只读`}</span>
          <span className="kc-brief-bar-actions">
            <Button size="sm" onClick={() => setDay(null)}>
              {t`历史`}
            </Button>
            <Button size="sm" variant="primary" onClick={back}>
              {t`回到今天`}
            </Button>
          </span>
        </div>
      )}
      {body}
    </div>
  )
}
