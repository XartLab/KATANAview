// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { useSelector } from '@tanstack/react-store'
import { useEffect, useState } from 'react'
import type { BriefModule } from '../../analysis/brief/doc'
import { sourceTableDefinition } from '../../analysis/cite-wiring'
import { briefToolName } from '../../analysis/tools'
import { now } from '../../connections/clock'
import { openSourceIds } from '../../connections/connect/connection'
import { useServiceSources } from '../../connections/sources/data-sources'
import { datasetName } from '../../connections/sources/dataset-names'
import { datasetProvider, knownDataset } from '../../connections/sources/sources'
import { Button } from '../../ui/Button'
import { agentReady, askAgent } from '../kit/ask-agent'
import { usePanelHost } from '../kit/host'
import { PanelState } from '../kit/PanelState'
import type { PanelContext } from '../kit/types'
import { BriefBody } from './BriefBody'
import { briefDate, briefRequest } from './brief-request'
import { NextDayBody } from './NextDayBody'
import { newsOverflow } from './news-overflow'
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

export function BriefTile({ ctx, module }: { ctx: PanelContext; module: BriefModule }) {
  const { t, i18n } = useLingui()
  const host = usePanelHost()
  const connections = useSelector(host.store, (state) => openSourceIds(state.prefs.connections))
  const choices = useSelector(host.store, (state) => state.prefs.datasetSources)
  const agent = useSelector(host.store, (state) => state.prefs.agent)
  // 服务的数据集清单到了要重画（有没有连接提供 A 股数据集）。
  useServiceSources()
  const [time, setTime] = useState(() => now())
  useEffect(() => {
    const timer = setInterval(() => setTime(now()), MINUTE)
    return () => clearInterval(timer)
  }, [])
  const chosen = ctx.settings.tradeDate ? String(ctx.settings.tradeDate) : null
  const date = briefDate(module, chosen, time)
  const provided = (dataset: string) => datasetProvider(dataset, connections, choices) !== null
  if (!provided('cn.sentiment'))
    return (
      <PanelState
        title={t`未连接 A 股数据源`}
        actions={<Button onClick={() => ctx.openDialog({ type: 'connections' })}>{t`连接…`}</Button>}
      >
        <p>{t`稿里的每个数都要从 A 股数据集里取；没连上时不写稿，也不判明日验证。`}</p>
      </PanelState>
    )
  const ready = agent.connected !== null && agentReady(host)
  // 复盘的四段条（#2977）：指数分时由哪个连接提供（没有就由四段条自己写一句缺什么）。
  const intraday = module === 'recap' ? datasetProvider('cn.intraday', connections, choices) : null
  const auctionProvider = module === 'recap' ? datasetProvider('cn.auction', connections, choices) : null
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
      const request = briefRequest(module, date, briefToolName(module), provided, overflow, auction)
      const text = note
        ? `${request}
${note}`
        : request
      const result = askAgent(host, ctx.openDialog, text)
      if (ready && result.ok) host.briefs.act({ type: 'wait', module, date })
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
  return (
    <div className="kc-an kc-an-brief">
      {module === 'nextDay' ? (
        <NextDayBody date={date} time={time} ready={ready} onAsk={ask} onConnect={connectAgent} openTable={openTable} />
      ) : (
        <>
          {module === 'recap' && (
            <>
              <RecapPeriodsStrip
                date={date}
                time={time}
                query={intraday && ((dataset, params, signal) => intraday.query(dataset, params, signal))}
                source={intraday?.source ?? null}
                seconds={intraday?.spec.refresh.kind === 'interval' ? intraday.spec.refresh.seconds : null}
              />
              <AuctionRecapStrip
                date={date}
                time={time}
                query={auctionProvider && ((dataset, params, signal) => auctionProvider.query(dataset, params, signal))}
                source={auctionProvider?.source ?? null}
                seconds={
                  auctionProvider?.spec.refresh.kind === 'interval' ? auctionProvider.spec.refresh.seconds : null
                }
                onLink={(symbol) => ctx.dispatch({ type: 'symbol', symbol })}
              />
            </>
          )}
          <BriefBody
            module={module}
            date={date}
            time={time}
            ready={ready}
            onAsk={ask}
            onConnect={connectAgent}
            openTable={openTable}
          />
        </>
      )}
    </div>
  )
}
