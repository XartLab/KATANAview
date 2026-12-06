// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { useSelector } from '@tanstack/react-store'
import { useEffect, useState } from 'react'
import { archiveKey, existingFor, historyOf } from '../../analysis/brief/library'
import { stockDates } from '../../analysis/brief/stock'
import { sourceTableDefinition } from '../../analysis/cite-wiring'
import { now } from '../../connections/clock'
import { useServiceSources } from '../../connections/data-sources'
import { datasetName } from '../../connections/dataset-names'
import { knownDataset } from '../../connections/sources'
import { formatMonthDayMinute } from '../../time/format'
import { useDisplayZone } from '../../time/use-display-zone'
import { Button } from '../../ui/Button'
import { Led } from '../../ui/Led'
import { TextInput } from '../../ui/TextInput'
import { agentReady } from '../kit/ask-agent'
import { usePanelHost } from '../kit/host'
import { askStockReport, providedBy } from '../kit/report/ask-stock'
import { useFocusDraft } from '../kit/report/focus-draft'
import { RemovedNote } from '../kit/report/RemovedNote'
import { ReportList } from '../kit/report/ReportList'
import { stateName } from '../kit/report/report-text'
import type { PanelContext } from '../kit/types'

// 品种详情的「分析」（#2770，TSP K14、K15、R03）：A 股股票才有。人点「让 Agent 写」（可填一行「特别关注的方向」），请求放进对话输入框，
// Agent 交 ```katana-brief（module 写 stock），人在对话里点「放进报告库」才成草稿，在这里接受或退回。下面是这只票的历史稿，按交易日倒序。
// 同一只票同一个交易日已经有一份（草稿或已接受）时先问「看那份 / 再写一份」，写出那份是几点收的（TSP 只说「已有报告」，操作说明书.md 602 行）。

/** 每分钟重读一次时间：归到哪个交易日、带日期的数据集用哪天（收盘定稿 15:05）都是按分钟定的。 */
const MINUTE = 60_000

export function StockReportSection({ ctx, symbol, name }: { ctx: PanelContext; symbol: string; name: string }) {
  const { t, i18n } = useLingui()
  const zone = useDisplayZone()
  const host = usePanelHost()
  // 服务的数据集清单到了要重画（有没有连接提供 A 股数据集）；连接、Agent 变了也重画。
  useServiceSources()
  useSelector(host.store, (state) => state.prefs.connections)
  useSelector(host.store, (state) => state.prefs.datasetSources)
  const agent = useSelector(host.store, (state) => state.prefs.agent.connected)
  const entries = useSelector(host.briefs.store, (state) => state.entries)
  const loaded = useSelector(host.briefs.store, (state) => state.ready)
  const [time, setTime] = useState(() => now())
  useEffect(() => {
    const timer = setInterval(() => setTime(now()), MINUTE)
    return () => clearInterval(timer)
  }, [])
  const { tradeDate } = stockDates(time)
  const waitingAt = useSelector(
    host.briefs.store,
    (state) => state.waiting[archiveKey({ module: 'stock', tradeDate, symbol })] ?? null,
  )
  // 关注方向的草稿不随挂载丢：切页签（对话面板与品种详情常在同一格）再回来还在。
  const [focus, setFocus] = useFocusDraft(`stock:${symbol}`)
  const [confirm, setConfirm] = useState<string | null>(null)
  const [open, setOpen] = useState<string | null>(null)
  if (!loaded) return null

  const heading = <h4>{t`分析`}</h4>
  if (!providedBy(host)('cn.snapshot'))
    return (
      <section className="kc-sd-section kc-rp-section" aria-label={t`分析`}>
        {heading}
        <p className="kc-sd-empty">
          <span className="kc-sd-tag">{t`未连接`}</span>
          {t`个股分析稿的数都从 A 股数据集里取：连上 A 股数据源再让 Agent 写`}
          <Button size="sm" onClick={() => ctx.openDialog({ type: 'connections' })}>
            {t`连接…`}
          </Button>
        </p>
      </section>
    )

  const ready = agent !== null && agentReady(host)
  const history = historyOf(entries, symbol)
  const existing = existingFor(entries, { module: 'stock', tradeDate, symbol })
  const asked = confirm === null ? null : (history.find((entry) => entry.id === confirm) ?? null)
  const send = (text: string | null) => {
    setConfirm(null)
    askStockReport(host, ctx.openDialog, { symbol, name, focus: text })
  }
  const write = () => {
    if (existing && confirm === null) setConfirm(existing.id)
    else send(focus)
  }
  const look = (id: string) => {
    setConfirm(null)
    setOpen(id)
    requestAnimationFrame(() =>
      document.querySelector(`.kc-rp-list [data-entry="${id}"]`)?.scrollIntoView({ block: 'nearest' }),
    )
  }
  const openTable = (dataset: string, params: Readonly<Record<string, unknown>>) =>
    host.placePanel(ctx.instance.id, 'analysis', {
      definition: JSON.stringify(
        sourceTableDefinition(datasetName(i18n, dataset, knownDataset(dataset)?.spec.name), dataset, params),
      ),
    })

  return (
    <section className="kc-sd-section kc-rp-section" aria-label={t`分析`} data-testid="sd-analysis">
      {heading}
      <div className="kc-rp-ask">
        <TextInput
          size="sm"
          aria-label={t`特别关注的方向`}
          placeholder={t`特别关注的方向（选填，一行）`}
          value={focus}
          onChange={(event) => setFocus(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter' && ready && waitingAt === null) write()
          }}
        />
        {ready ? (
          <Button size="sm" variant="primary" disabled={waitingAt !== null} onClick={write}>
            {t`让 Agent 写`}
          </Button>
        ) : (
          <Button size="sm" onClick={() => ctx.openDialog({ type: 'connections', page: 'agent' })}>
            {t`连接 Agent`}
          </Button>
        )}
      </div>
      {asked && (
        <div className="kc-rp-confirm" role="alertdialog" aria-label={t`今天已有一份`}>
          <p>
            {t`${tradeDate} 已有一份（${formatMonthDayMinute(asked.receivedAt, zone)} 收稿，${stateName(asked.state)}）。`}
          </p>
          <Button size="sm" variant="primary" onClick={() => look(asked.id)}>
            {t`看那份`}
          </Button>
          <Button size="sm" onClick={() => send(focus)}>
            {t`再写一份`}
          </Button>
          <Button size="sm" onClick={() => setConfirm(null)}>
            {t`取消`}
          </Button>
        </div>
      )}
      {waitingAt !== null && (
        <p className="kc-rp-waiting" role="status">
          <Led state="on" label={t`等 Agent`} />
          <span>
            {t`请求放进了对话输入框 · ${formatMonthDayMinute(waitingAt, zone)}；在对话里发出，等稿回来点「放进报告库」`}
          </span>
          <Button
            size="sm"
            onClick={() => host.briefs.act({ type: 'unwait', module: 'stock', date: tradeDate, symbol })}
          >
            {t`取消`}
          </Button>
        </p>
      )}
      <p className="kc-rp-hint">
        {t`稿分技术面、基本面、财务、消息面四节，每句带来源、数由平台取；只写状态与条件，不给买卖指令，要你接受才生效。`}
      </p>
      <RemovedNote scope={(entry) => entry.symbol === symbol} />
      {history.length === 0 ? (
        <p className="kc-sd-empty">{t`这只票还没有分析稿`}</p>
      ) : (
        <>
          <h5 className="kc-rp-subhead">{t`历史稿 · ${history.length} 份`}</h5>
          <ReportList
            entries={history}
            open={open}
            onOpen={setOpen}
            label={t`这只票的分析稿`}
            openTable={openTable}
            onRewrite={(_, text) => send(text)}
          />
        </>
      )}
    </section>
  )
}
