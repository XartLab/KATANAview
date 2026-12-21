// SPDX-License-Identifier: AGPL-3.0-only
import { openSourceIds } from '../../connections/connect/connection'
import { plural, t } from '@lingui/core/macro'
import { useLingui } from '@lingui/react'
import { conditionKind, type AlertBook, type AlertTrigger, type PriceAlert } from '@katanaview/alerts'
import { useSelector } from '@tanstack/react-store'
import { Download, Pause, Pencil, Play, Trash2, X } from 'lucide-react'
import { useState, type MouseEvent } from 'react'
import { alertsOffline } from '../../connections/service/alerts-mirror'
import { useAlertMirror } from '../../connections/service/use-alert-mirror'
import { useDirectory } from '../../connections/sources/data-sources'
import { Button } from '../../ui/Button'
import { IconButton } from '../../ui/IconButton'
import { Led } from '../../ui/Led'
import { Segmented } from '../../ui/Segmented'
import { Select } from '../../ui/Select'
import { Toggle } from '../../ui/Toggle'
import { useNow } from '../../ui/use-now'
import { textOptions } from '../../i18n/text'
import { alertPrecision, statusName } from '../kit/alerts/alerts'
import { downloadText } from '../kit/download'
import { usePanelHost } from '../kit/host'
import { PanelState } from '../kit/PanelState'
import type { ActionResult, PanelContext } from '../kit/types'
import {
  LOG_KINDS,
  LOG_RANGES,
  NO_FILTER,
  STATUS_LED,
  conditionText,
  expiryText,
  filterLog,
  formatLevel,
  hitText,
  logChoices,
  logCsv,
  logFileName,
  newAlert,
  repeatText,
  symbolCode,
  tapeAlertRows,
  timeText,
  unjudgedText,
  visibleAlerts,
  type LogFilter,
} from './alerts-view'
import { useDisplayZone } from '../../time/use-display-zone'

// 告警面板主体（照 TradingView 的告警管理，#40）：三页。告警（一行一条：状态、品种、条件、触发方式、到期、创建、最近触发，
// 行尾停止 / 恢复、编辑、删除）；磁带提醒（各智能磁带的提醒，每条一个开关，#36）；触发记录（时刻、品种、条件与命中时的读数、成交价；按条件类型、品种、时间筛，导出跟着筛选；能清空）。
// 点一行在联动的图上打开那个品种，双击编辑。价格告警的改动走 PanelHost.alertAction，磁带提醒的开关走 PanelHost.panelAction
// （跟在磁带里开关是同一个入口）；价格告警在本机服务里存、在那里判断（决策记录 0041），这里读的是它的镜像：
// 连不上本机服务时告警与触发记录两页写「现在连不上」，不显示旧的列表、改动的按钮置灰；磁带提醒是面板自己的，不受影响。

type Page = 'alerts' | 'tape' | 'log'

const EMPTY_BOOK: AlertBook = { alerts: [], log: [] }
/** 「最近 1 小时」多久往前挪一次：列里的时刻只写到分钟。 */
const NOW_STEP = 60_000

export function AlertsBody({ ctx }: { ctx: PanelContext }) {
  useLingui()
  useDisplayZone()
  const host = usePanelHost()
  const mirror = useAlertMirror()
  const offline = mirror.link === 'offline'
  const pending = mirror.link === 'pending'
  const book = mirror.link === 'online' ? mirror.book : EMPTY_BOOK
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
  const precision = (ref: string) => alertPrecision(directory?.byRef.get(ref))
  const filter = String(ctx.settings.status ?? 'all')
  const shown = visibleAlerts(book.alerts, filter)
  const tapeRows = tapeAlertRows(workspaces)
  const total = book.alerts.length
  const shownCount = shown.length
  const tapeCount = tapeRows.length
  const now = useNow(NOW_STEP)
  const logFilter = {
    kind: String(ctx.settings.logKind ?? 'all'),
    symbol: String(ctx.settings.logSymbol ?? 'all'),
    range: String(ctx.settings.logRange ?? 'all'),
  }
  const filtered = Object.values(logFilter).some((value) => value !== 'all')
  const log = filterLog(book.log, logFilter, now)
  const logCount = book.log.length
  const logShown = log.length
  const setLogFilter = ({ kind, symbol, range }: typeof logFilter) => {
    for (const [key, value] of [
      ['logKind', kind],
      ['logSymbol', symbol],
      ['logRange', range],
    ] as const)
      if (ctx.settings[key] !== value) ctx.dispatch({ type: 'set', key, value })
  }

  const message = said && said.book === book && said.workspaces === workspaces && said.page === page ? said : null
  const run = (subject: string, result: ActionResult | Promise<ActionResult>) => {
    void Promise.resolve(result).then((done) => {
      if (done.ok) return setSaid(null)
      const reason = done.message
      setSaid({ book, workspaces, page, text: t`${subject}：${reason}`, bad: true })
    })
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
  if ((page === 'log' || page === 'alerts') && (offline || pending)) {
    content = offline ? (
      <PanelState title={alertsOffline()}>
        <p>{t`连上以后这里自己恢复；服务没开时提醒不会触发。`}</p>
      </PanelState>
    ) : (
      <PanelState title={t`正在读取提醒…`} />
    )
  } else if (page === 'log') {
    content =
      book.log.length === 0 ? (
        <PanelState title={t`还没有触发记录`}>
          <p>{t`提醒触发时记在这里，留最近 200 条。`}</p>
        </PanelState>
      ) : log.length === 0 ? (
        <PanelState
          title={t`没有符合的触发记录`}
          actions={<Button onClick={() => setLogFilter(NO_FILTER)}>{t`清除筛选`}</Button>}
        >
          <p>{t`一共 ${plural(logCount, { other: '# 条' })}，都不符合现在的筛选。`}</p>
        </PanelState>
      ) : (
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
                <small className="kc-alerts-when">{timeText(item.at)}</small>
              </span>
              <span role="cell" className="kc-alerts-condition">
                <span className="kc-alerts-num">{conditionText(item, precision(item.symbol))}</span>
                <HitReading item={item} precision={precision(item.symbol)} />
              </span>
              <span role="cell" className="kc-alerts-end kc-alerts-num">
                {formatLevel(item.last, precision(item.symbol))}
              </span>
            </div>
          ))}
        </div>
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
          <span role="columnheader" className="kc-alerts-expiry">{t`到期`}</span>
          <span role="columnheader" className="kc-alerts-created">
            {t({ message: '创建', context: '列头' })}
          </span>
          <span role="columnheader" className="kc-alerts-fired">{t`最近触发`}</span>
          <span role="columnheader" className="kc-alerts-end">
            {t`操作`}
          </span>
        </div>
        {shown.map((alert) => {
          const active = alert.status === 'active'
          const code = symbolCode(alert.symbol)
          const condition = conditionText(alert, null)
          const blocked = mirror.unjudged[alert.id]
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
                <small>{active && blocked ? unjudgedText(blocked) : repeatText(alert)}</small>
              </span>
              <span role="cell" className="kc-alerts-time kc-alerts-expiry">
                {expiryText(alert)}
              </span>
              <span role="cell" className="kc-alerts-time kc-alerts-created">
                {timeText(alert.createdAt)}
              </span>
              <span role="cell" className="kc-alerts-time kc-alerts-fired">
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
            [
              'alerts',
              mirror.link !== 'online'
                ? t`提醒`
                : filter === 'all'
                  ? t`提醒 ${total}`
                  : t`提醒 ${shownCount} / ${total}`,
            ],
            ['tape', t`Smart Tape 提醒 ${tapeCount}`],
            [
              'log',
              mirror.link !== 'online'
                ? t`触发记录`
                : filtered
                  ? t`触发记录 ${logShown} / ${logCount}`
                  : t`触发记录 ${logCount}`,
            ],
          ]}
          onValue={(next) => setPage(next as Page)}
        />
        {page === 'log' && !offline && book.log.length > 0 && (
          <span className="kc-alerts-bar-end">
            <Button
              size="sm"
              disabled={logShown === 0}
              onClick={() => downloadText(logCsv(log), logFileName(Date.now()))}
            >
              <Download aria-hidden="true" />
              {filtered && logShown > 0 ? t`导出 ${logShown} 条` : t`导出 CSV`}
            </Button>
            <Button size="sm" onClick={() => run(t`清空记录`, host.alertAction({ type: 'clearLog' }))}>
              {t`清空记录`}
            </Button>
          </span>
        )}
      </div>
      {page === 'log' && !offline && book.log.length > 0 && (
        <LogFilters log={book.log} filter={logFilter} filtered={filtered} onFilter={setLogFilter} />
      )}
      <div className="kc-alerts-body">{content}</div>
      <p className={`kc-alerts-message${message?.bad ? ' is-bad' : ''}`} role="status">
        {message?.text ?? ''}
      </p>
      <p className="kc-alerts-note">
        {page === 'tape'
          ? t`Smart Tape 提醒在它的磁带面板开着时才看；量、颜色、提示音在磁带的设置里改。`
          : t`由本机服务判断，页面关着也触发。`}
        {ctx.instance.group === null && t`没联动：给提醒面板和图表选同一个联动组，点一行就在那张图上打开。`}
      </p>
    </div>
  )
}

/** 触发记录的筛选：条件类型、品种、时间三个下拉，筛着的时候多一个清除。 */
function LogFilters({
  log,
  filter,
  filtered,
  onFilter,
}: {
  log: readonly AlertTrigger[]
  filter: LogFilter
  filtered: boolean
  onFilter: (filter: LogFilter) => void
}) {
  const { symbols, days } = logChoices(log, filter)
  return (
    <div className="kc-alerts-filters" role="group" aria-label={t`筛选触发记录`}>
      <Select
        label={t`条件类型`}
        value={filter.kind}
        options={textOptions(LOG_KINDS)}
        onValue={(kind) => onFilter({ ...filter, kind })}
      />
      <Select
        label={t`品种`}
        value={filter.symbol}
        options={[['all', t`全部品种`], ...symbols.map((symbol) => [symbol, symbolCode(symbol)] as const)]}
        onValue={(symbol) => onFilter({ ...filter, symbol })}
      />
      <Select
        label={t`时间`}
        value={filter.range}
        options={[...textOptions(LOG_RANGES), ...days.map((day) => [day, day] as const)]}
        onValue={(range) => onFilter({ ...filter, range })}
      />
      {filtered && (
        <IconButton label={t`清除筛选`} onClick={() => onFilter(NO_FILTER)}>
          <X />
        </IconButton>
      )}
    </div>
  )
}

/** 命中时的涨跌幅（按涨跌色）或均价；价位类没有这一行。 */
function HitReading({ item, precision }: { item: AlertTrigger; precision: number | null }) {
  const text = hitText(item, precision)
  if (text === null) return null
  const change = conditionKind(item.condition) === 'change' ? item.reading! : 0
  return <small className={change > 0 ? 'is-up' : change < 0 ? 'is-down' : undefined}>{text}</small>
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
