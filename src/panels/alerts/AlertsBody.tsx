// SPDX-License-Identifier: AGPL-3.0-only
import { openSourceIds } from '../../connections/connection'
import { plural, t } from '@lingui/core/macro'
import { useLingui } from '@lingui/react'
import { conditionKind, type PriceAlert } from '@katanaview/alerts'
import { useSelector } from '@tanstack/react-store'
import { Download, Pause, Pencil, Play, Trash2 } from 'lucide-react'
import { useState, type MouseEvent } from 'react'
import { useDirectory } from '../../connections/data-sources'
import { Button } from '../../ui/Button'
import { IconButton } from '../../ui/IconButton'
import { Led } from '../../ui/Led'
import { Segmented } from '../../ui/Segmented'
import { Select } from '../../ui/Select'
import { Toggle } from '../../ui/Toggle'
import { textOf, textOptions } from '../../i18n/text'
import { averageReadinessText, statusName } from '../kit/alerts'
import { useAverageReadiness } from '../../connections/average-readiness'
import { downloadText } from '../kit/download'
import { usePanelHost } from '../kit/host'
import { PanelState } from '../kit/PanelState'
import type { ActionResult, PanelContext } from '../kit/types'
import {
  LOG_KINDS,
  LOG_RECENT,
  STATUS_LED,
  conditionText,
  expiryText,
  filterLog,
  formatLevel,
  logChoices,
  logCsv,
  logRangeLabel,
  logRangeValue,
  logFileName,
  newAlert,
  repeatText,
  symbolCode,
  tapeAlertRows,
  timeText,
  visibleAlerts,
} from './alerts-view'
import { useDisplayZone } from '../../time/use-display-zone'

// 告警面板主体（照 TradingView 的告警管理，#40）：三页。告警（一行一条：状态、品种、条件、触发方式、到期、创建、最近触发，
// 行尾停止 / 恢复、编辑、删除）；磁带提醒（各智能磁带的提醒，每条一个开关，#36）；触发记录（时刻、品种、条件、成交价，能导出 CSV、能清空；
// 能按条件类型、品种、时间范围筛，#2719，筛了以后计数写「筛出 / 全部」，导出的是筛出的那些）。
// 点一行在联动的图上打开那个品种，双击编辑。价格告警的改动走 PanelHost.alertAction，磁带提醒的开关走 PanelHost.panelAction
// （跟在磁带里开关是同一个入口）；判定只在页面开着时做，最下面一行说明。

type Page = 'alerts' | 'tape' | 'log'

export function AlertsBody({ ctx }: { ctx: PanelContext }) {
  useLingui()
  useDisplayZone()
  const host = usePanelHost()
  const book = useSelector(host.store, (state) => state.prefs.alerts)
  const connections = useSelector(host.store, (state) => openSourceIds(state.prefs.connections))
  const workspaces = useSelector(host.store, (state) => state.workspace)
  const directory = useDirectory(connections)
  const [page, setPage] = useState<Page>('alerts')
  // 提示记着说它时的告警、工作区与页：告警变了（别处改过、编辑窗存过）或换了页，上一句就过时了，不再显示。
  const [said, setSaid] = useState<{
    book: typeof book
    workspaces: typeof workspaces
    page: Page
    text: string
    bad: boolean
  } | null>(null)
  const precision = (ref: string) => directory?.byRef.get(ref)?.precision ?? null
  const filter = String(ctx.settings.status ?? 'all')
  const shown = visibleAlerts(book.alerts, filter)
  const tapeRows = tapeAlertRows(workspaces)
  const total = book.alerts.length
  const shownCount = shown.length
  const tapeCount = tapeRows.length
  const logFilter = {
    kind: String(ctx.settings.logKind ?? 'all'),
    symbol: String(ctx.settings.logSymbol ?? 'all'),
    range: String(ctx.settings.logRange ?? 'all'),
  }
  const filtered = logFilter.kind !== 'all' || logFilter.symbol !== 'all' || logFilter.range !== 'all'
  const log = filtered ? filterLog(book.log, logFilter) : book.log
  const logCount = book.log.length
  const logShown = log.length

  const message = said && said.book === book && said.workspaces === workspaces && said.page === page ? said : null
  const run = (subject: string, result: ActionResult) => {
    if (result.ok) return setSaid(null)
    const reason = result.message
    setSaid({ book, workspaces, page, text: t`${subject}：${reason}`, bad: true })
  }
  const open = (symbol: string) => {
    if (symbol !== ctx.instance.symbol) ctx.dispatch({ type: 'symbol', symbol })
  }
  const edit = (alert: PriceAlert) => ctx.openDialog({ type: 'alert', id: alert.id })
  /** 行尾的按钮：双击只算一下（删掉一行后下一行正好移到指针底下，第二下会点中它）。 */
  const once = (action: () => void) => (event: MouseEvent) => {
    if (event.detail <= 1) action()
  }

  let content
  let filters = null
  if (page === 'log') {
    const choices = logChoices(book.log)
    const setLog = (key: string, value: string) => ctx.dispatch({ type: 'set', key, value })
    const symbolOptions: [string, string][] = [
      ['all', t`全部品种`],
      ...[...new Set([...choices.symbols, ...(logFilter.symbol === 'all' ? [] : [logFilter.symbol])])].map(
        (symbol): [string, string] => [symbol, symbolCode(symbol)],
      ),
    ]
    const rangeOptions: [string, string][] = [
      ['all', t`全部时间`],
      ...LOG_RECENT.map(([id, , label]): [string, string] => [id, textOf(label)]),
      ...(logFilter.range.startsWith('since:')
        ? [[logFilter.range, logRangeLabel(logFilter.range)] as [string, string]]
        : []),
      ...[
        ...new Set([
          ...choices.days.map((day) => `day:${day}`),
          ...(logFilter.range.startsWith('day:') ? [logFilter.range] : []),
        ]),
      ].map((day): [string, string] => [day, logRangeLabel(day)]),
    ]
    filters = book.log.length > 0 && (
      <div className="kc-alerts-filters" role="group" aria-label={t`筛选触发记录`}>
        <Select
          label={t`条件类型`}
          value={logFilter.kind}
          options={textOptions(LOG_KINDS)}
          width={120}
          onValue={(value) => setLog('logKind', value)}
        />
        <Select
          label={t`品种`}
          value={logFilter.symbol}
          options={symbolOptions}
          width={120}
          onValue={(value) => setLog('logSymbol', value)}
        />
        <Select
          label={t`时间`}
          value={logFilter.range}
          options={rangeOptions}
          width={160}
          // 「最近 …」在选的这一刻换成起点（事件里取时间）。
          onValue={(value) => setLog('logRange', logRangeValue(value, Date.now()))}
        />
        {filtered && (
          <Button
            size="sm"
            onClick={() => {
              setLog('logKind', 'all')
              setLog('logSymbol', 'all')
              setLog('logRange', 'all')
            }}
          >
            {t`清除筛选`}
          </Button>
        )}
      </div>
    )
    content =
      book.log.length === 0 ? (
        <PanelState title={t`还没有触发记录`}>
          <p>{t`提醒触发时记在这里，留最近 200 条。`}</p>
        </PanelState>
      ) : log.length === 0 ? (
        <PanelState title={t`没有符合筛选的触发记录`}>
          <p>{t`共 ${logCount} 条，换个条件类型、品种或时间范围看看。`}</p>
        </PanelState>
      ) : (
        <>
          <div className="kc-alerts-table is-log" role="table" aria-label={t`触发记录`}>
            <div role="row" className="kc-alerts-head">
              <span role="columnheader">{t`时刻`}</span>
              <span role="columnheader">{t`品种`}</span>
              <span role="columnheader">{t({ message: '条件', context: '列头' })}</span>
              <span role="columnheader" className="kc-alerts-end">
                {t`成交价`}
              </span>
            </div>
            {log.map((item) => (
              <div
                role="row"
                key={item.id}
                className="kc-alerts-row"
                onClick={() => open(item.symbol)}
                title={t({ message: `点一下在联动的图上打开 ${item.symbol}`, context: 'tooltip' })}
              >
                <span role="cell" className="kc-alerts-time">
                  {timeText(item.at)}
                </span>
                <span role="cell" className="kc-alerts-symbol">
                  <OpenButton symbol={item.symbol} onOpen={open} />
                </span>
                <span role="cell">{conditionText(item, precision(item.symbol))}</span>
                <span role="cell" className="kc-alerts-end kc-alerts-num">
                  {formatLevel(item.last, precision(item.symbol))}
                </span>
              </div>
            ))}
          </div>
        </>
      )
  } else if (page === 'tape') {
    content =
      tapeRows.length === 0 ? (
        <PanelState title={t`还没有 Smart Tape 提醒`}>
          <p>{t`在 Smart Tape 工具条的「提醒」里添加，这里统一开关。`}</p>
        </PanelState>
      ) : (
        <div className="kc-alerts-table is-tape" role="table" aria-label={t`Smart Tape 提醒`}>
          <div role="row" className="kc-alerts-head">
            <span role="columnheader">{t`开关`}</span>
            <span role="columnheader">{t`磁带`}</span>
            <span role="columnheader">{t`提醒`}</span>
            <span role="columnheader">{t`提示音`}</span>
          </div>
          {tapeRows.map((row) => {
            const code = row.symbol ? symbolCode(row.symbol) : t`未选品种`
            const where = row.where
            const alertName = row.label
            const unit = row.unit
            return (
              <div
                role="row"
                key={`${row.widgetId}:${row.layerId}`}
                className={`kc-alerts-row${row.on ? '' : ' is-stopped'}${row.symbol !== null && row.symbol === ctx.instance.symbol ? ' is-opened' : ''}`}
                onClick={() => {
                  if (row.symbol) open(row.symbol)
                }}
                title={
                  row.symbol ? t({ message: `点一下在联动的图上打开 ${row.symbol}`, context: 'tooltip' }) : undefined
                }
              >
                <span role="cell" onClick={(event) => event.stopPropagation()}>
                  <Toggle
                    checked={row.on}
                    label={t`启用：${where} ${code} ${alertName}`}
                    onChange={(on) =>
                      run(code, host.panelAction(row.widgetId, { type: 'layer', id: row.layerId, hidden: !on }))
                    }
                  />
                </span>
                <span role="cell" className="kc-alerts-symbol">
                  {row.symbol ? <OpenButton symbol={row.symbol} onOpen={open} /> : <b>{code}</b>}
                  <small>{row.where}</small>
                </span>
                <span role="cell" className="kc-alerts-condition">
                  <span>
                    <i className="kc-alerts-swatch" style={{ background: row.color }} aria-hidden="true" />
                    {row.label}
                  </span>
                  <small>{t`量按${unit}`}</small>
                </span>
                <span role="cell">{row.tone ?? t`不响`}</span>
              </div>
            )
          })}
        </div>
      )
  } else if (book.alerts.length === 0) {
    content = (
      <PanelState title={t`还没有提醒`} actions={<Button onClick={() => newAlert(ctx)}>{t`新建提醒…`}</Button>}>
        <p>{t`也可以在图上右键价位、按 Alt+A，或从自选的行菜单添加。`}</p>
      </PanelState>
    )
  } else if (shown.length === 0) {
    const filterName = statusName(filter as PriceAlert['status'])
    content = (
      <PanelState
        title={t`没有「${filterName}」的提醒`}
        actions={
          <Button onClick={() => ctx.dispatch({ type: 'set', key: 'status', value: 'all' })}>{t`看全部`}</Button>
        }
      >
        <p>{t`一共 ${plural(total, { other: '# 条提醒' })}，都被状态筛选挡住了。`}</p>
      </PanelState>
    )
  } else {
    content = (
      <div className="kc-alerts-table" role="table" aria-label={t`价格提醒`}>
        <div role="row" className="kc-alerts-head">
          <span role="columnheader">{t`状态`}</span>
          <span role="columnheader">{t`品种`}</span>
          <span role="columnheader">{t({ message: '条件', context: '列头' })}</span>
          <span role="columnheader">{t`到期`}</span>
          <span role="columnheader">{t({ message: '创建', context: '列头' })}</span>
          <span role="columnheader">{t`最近触发`}</span>
          <span role="columnheader" className="kc-alerts-end">
            {t`操作`}
          </span>
        </div>
        {shown.map((alert) => {
          const active = alert.status === 'active'
          const code = symbolCode(alert.symbol)
          const condition = conditionText(alert, null)
          return (
            <div
              role="row"
              key={alert.id}
              className={`kc-alerts-row is-${alert.status}${alert.symbol === ctx.instance.symbol ? ' is-opened' : ''}`}
              onClick={() => open(alert.symbol)}
              onDoubleClick={() => edit(alert)}
              title={
                alert.note || t({ message: `点一下在联动的图上打开 ${alert.symbol}，双击编辑`, context: 'tooltip' })
              }
            >
              <span role="cell" className="kc-alerts-status">
                <span aria-hidden="true">
                  <Led state={STATUS_LED[alert.status]} label={statusName(alert.status)} />
                </span>
                {statusName(alert.status)}
              </span>
              <span role="cell" className="kc-alerts-symbol">
                <OpenButton symbol={alert.symbol} onOpen={open} />
                {alert.note && <small>{alert.note}</small>}
              </span>
              <span role="cell" className="kc-alerts-condition">
                <span className="kc-alerts-num">{conditionText(alert, precision(alert.symbol))}</span>
                <small>{repeatText(alert)}</small>
                {active && conditionKind(alert.condition) === 'average' && <AverageNotice symbol={alert.symbol} />}
              </span>
              <span role="cell" className="kc-alerts-time">
                {expiryText(alert)}
              </span>
              <span role="cell" className="kc-alerts-time">
                {timeText(alert.createdAt)}
              </span>
              <span role="cell" className="kc-alerts-time">
                {timeText(alert.triggeredAt)}
              </span>
              <span
                role="cell"
                className="kc-alerts-actions"
                onClick={(event) => event.stopPropagation()}
                onDoubleClick={(event) => event.stopPropagation()}
              >
                {active ? (
                  <IconButton
                    label={t`停止：${code} ${condition}`}
                    title={t({ message: '停止', context: 'tooltip' })}
                    onClick={once(() => run(code, host.alertAction({ type: 'stop', id: alert.id })))}
                  >
                    <Pause />
                  </IconButton>
                ) : (
                  <IconButton
                    label={t`恢复：${code} ${condition}`}
                    title={t({ message: '恢复', context: 'tooltip' })}
                    onClick={once(() => run(code, host.alertAction({ type: 'resume', id: alert.id })))}
                  >
                    <Play />
                  </IconButton>
                )}
                <IconButton
                  label={t`编辑：${code} ${condition}`}
                  title={t({ message: '编辑', context: 'tooltip' })}
                  onClick={once(() => edit(alert))}
                >
                  <Pencil />
                </IconButton>
                <IconButton
                  label={t`删除：${code} ${condition}`}
                  title={t({ message: '删除', context: 'tooltip' })}
                  onClick={once(() => run(code, host.alertAction({ type: 'delete', id: alert.id })))}
                >
                  <Trash2 />
                </IconButton>
              </span>
            </div>
          )
        })}
      </div>
    )
  }

  return (
    <div className="kc-alerts">
      <div className="kc-alerts-bar">
        <Segmented
          size="sm"
          label={t`提醒面板`}
          value={page}
          options={[
            ['alerts', filter === 'all' ? t`提醒 ${total}` : t`提醒 ${shownCount} / ${total}`],
            ['tape', t`Smart Tape 提醒 ${tapeCount}`],
            ['log', filtered ? t`触发记录 ${logShown} / ${logCount}` : t`触发记录 ${logCount}`],
          ]}
          onValue={(next) => setPage(next as Page)}
        />
        {page === 'log' && book.log.length > 0 && (
          <span className="kc-alerts-bar-end">
            <Button
              size="sm"
              disabled={log.length === 0}
              onClick={() => downloadText(logCsv(log), logFileName(Date.now()))}
            >
              <Download aria-hidden="true" />
              {filtered ? t`导出筛出的 ${logShown} 条` : t`导出 CSV`}
            </Button>
            <Button size="sm" onClick={() => host.alertAction({ type: 'clearLog' })}>
              {t`清空记录`}
            </Button>
          </span>
        )}
      </div>
      {filters}
      <div className="kc-alerts-body">{content}</div>
      <p className={`kc-alerts-message${message?.bad ? ' is-bad' : ''}`} role="status">
        {message?.text ?? ''}
      </p>
      <p className="kc-alerts-note">
        {page === 'tape'
          ? t`Smart Tape 提醒在它的磁带面板开着时才看；量、颜色、提示音在磁带的设置里改。`
          : t`只在页面开着时判断；关了页面不触发。`}
        {ctx.instance.group === null && t`没联动：给提醒面板和图表选同一个联动组，点一行就在那张图上打开。`}
      </p>
    </div>
  )
}

/** 分时均价类告警现在为什么不判（#2725 评审）：当天的逐笔补齐以前写原因，能判时不写。 */
function AverageNotice({ symbol }: { symbol: string }) {
  const text = averageReadinessText(useAverageReadiness(symbol))
  return text ? <small className="kc-alerts-notice">{text}</small> : null
}

/** 品种：点了在联动的图上打开（键盘也能点）；名字只写代码，完整的品种代码在提示里。 */
function OpenButton({ symbol, onOpen }: { symbol: string; onOpen: (symbol: string) => void }) {
  return (
    <button
      type="button"
      className="kc-alerts-open"
      title={t({ message: `在联动的图上打开 ${symbol}`, context: 'tooltip' })}
      onClick={(event) => {
        event.stopPropagation()
        onOpen(symbol)
      }}
    >
      {symbolCode(symbol)}
    </button>
  )
}
