// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { useSelector } from '@tanstack/react-store'
import { useEffect, useMemo, useState } from 'react'
import type { BriefModule } from '../../analysis/brief/doc'
import { sourceTableDefinition } from '../../analysis/cite-wiring'
import { briefToolName } from '../../analysis/tools'
import { now } from '../../connections/clock'
import { openSourceIds } from '../../connections/connection'
import { useServiceSources } from '../../connections/data-sources'
import { datasetName } from '../../connections/dataset-names'
import { datasetProvider, knownDataset } from '../../connections/sources'
import { Button } from '../../ui/Button'
import { agentReady, askAgent } from '../kit/ask-agent'
import { usePanelHost } from '../kit/host'
import { PanelState } from '../kit/PanelState'
import type { PanelContext } from '../kit/types'
import { BriefBody } from './BriefBody'
import { briefDate, briefRequest } from './brief-request'
import { NextDayBody } from './NextDayBody'
import { AnalysisBody } from './AnalysisBody'

// A 股看板的稿件格（规格 #1802）：早报、复盘总结、明日验证。不走 A2UI：稿的状态（草稿、已接受、等 Agent 写）与接受、改、退回要交互，
// 画法用分析组件已有的件与样式（结论句的分段、来源角标、读数字体、状态灯），不另加样式（已定：先用现有的看板组件）。
// 没连 A 股数据源时照实说，不写稿、不判；没连 Agent 时照样显示已经接受过的稿。
// 复盘总结（#2704）：上半是规则算的四个时段与一句话总结（内置工具「复盘四时段」，同一天的数，不依赖 Agent）；
// 下半是 Agent 的稿，标「建议」：它是在规则结论之上的加注，接受了才生效。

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
  // 四个时段那一块：同一格的面板上下文，换成内置工具「复盘四时段」，交易日固定成这格看的那一天（不是「最近一天」）。
  const sessions = useMemo<PanelContext>(
    () => ({
      ...ctx,
      settings: {
        ...ctx.settings,
        tool: 'cn-recap-sessions',
        definition: '',
        params: '',
        show: '',
        views: '',
        tradeDate: date,
      },
      dispatch: (action) => (action.type === 'set' && action.key === 'params' ? { ok: true } : ctx.dispatch(action)),
    }),
    [ctx, date],
  )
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
  const ask = (note?: string) => {
    const request = briefRequest(module, date, briefToolName(module), provided)
    const text = note
      ? `${request}
${note}`
      : request
    const result = askAgent(host, ctx.openDialog, text)
    if (ready && result.ok) host.briefs.act({ type: 'wait', module, date })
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
            <section className="kc-an-brief-rules" aria-label={t`四个时段`}>
              <AnalysisBody ctx={sessions} compact />
            </section>
          )}
          {module === 'recap' && (
            <h3 className="kc-an-brief-advice">
              <span className="kc-an-brief-advice-tag">{t`建议`}</span>
              {t`Agent 加注 · 接受了才生效`}
            </h3>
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
