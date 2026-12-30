// SPDX-License-Identifier: AGPL-3.0-only
import { DataGrid } from '@katana-ui/react/blocks'
import { openSourceIds } from '../../connections/connect/connection'
import { plural, t } from '@lingui/core/macro'
import { useLingui } from '@lingui/react'
import type { AlertBook, AlertTrigger, PriceAlert } from '@katanaview/alerts'
import { useSelector } from '@tanstack/react-store'
import { Download, Pause, Pencil, Play, Trash2 } from 'lucide-react'
import { useState, type MouseEvent } from 'react'
import { useSize } from '../../analysis/adapters/use-size'
import { alertsOffline } from '../../connections/service/alerts-mirror'
import { lotsAbsent } from '../../connections/service/lots-absent'
import { useAlertMirror } from '../../connections/service/use-alert-mirror'
import { useDirectory } from '../../connections/sources/data-sources'
import { Button } from '../../ui/Button'
import { IconButton } from '../../ui/IconButton'
import { Led } from '../../ui/Led'
import { Segmented } from '../../ui/Segmented'
import { Toggle } from '../../ui/Toggle'
import { alertPrecision, statusName } from '../kit/alerts/alerts'
import { downloadText } from '../kit/download'
import { usePanelHost } from '../kit/host'
import { PanelState } from '../kit/PanelState'
import type { ActionResult, PanelContext } from '../kit/types'
import {
  STATUS_LED,
  type TapeAlertRow,
  conditionText,
  expiryText,
  expiryTitle,
  formatLevel,
  logCsv,
  logFileName,
  lotCostText,
  lotEndText,
  lotLabel,
  lotRoleText,
  newAlert,
  detailText,
  missedText,
  noticeLogText,
  symbolCode,
  tapeAlertRows,
  timeText,
  visibleAlerts,
} from './alerts-view'
import { useDisplayZone } from '../../time/use-display-zone'
import '../../styles/lot-reminders.css'

// 告警面板主体（照 TradingView 的告警管理，#40）：三页。告警（一行一条：状态、品种、条件、触发方式、到期、创建、最近触发，
// 行尾停止 / 恢复、编辑、删除）；磁带提醒（各智能磁带的提醒，每条一个开关，#36）；触发记录（时刻、品种、条件、成交价，能导出 CSV、能清空）。
// 点一行看图（切到那个品种的图，没有就开一张），双击编辑。价格告警的改动走 PanelHost.alertAction，磁带提醒的开关走 PanelHost.panelAction
// （跟在磁带里开关是同一个入口）；价格告警在本机服务里存、在那里判断（决策记录 0041），这里读的是它的镜像：
// 连不上本机服务时告警与触发记录两页写「现在连不上」，不显示旧的列表、改动的按钮置灰；磁带提醒是面板自己的，不受影响。

type Page = 'alerts' | 'tape' | 'log'

const EMPTY_BOOK: AlertBook = { alerts: [], log: [] }

type GridLayout = { id: string; label: string; width: number; align?: 'end'; visible: boolean }[]

export function AlertsBody({ ctx }: { ctx: PanelContext }) {
  const { i18n } = useLingui()
  const zone = useDisplayZone()
  const host = usePanelHost()
  const mirror = useAlertMirror()
  const absent = useSelector(lotsAbsent, (state) => state.keys)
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
  const logCount = book.log.length

  const message = said && said.book === book && said.workspaces === workspaces && said.page === page ? said : null
  const run = (subject: string, result: ActionResult | Promise<ActionResult>) => {
    void Promise.resolve(result).then((done) => {
      if (done.ok) return setSaid(null)
      const reason = done.message
      setSaid({ book, workspaces, page, text: t`${subject}：${reason}`, bad: true })
    })
  }
  // 看图：切到看着这个品种的图（没有就开一张），停在触发的那一根；还没触发过的停在最新一根。
  // 看指标、画线的提醒先找建它的那张图，停在满足条件的那根 K 线（盘中响的那一刻可能已经是下一根）。
  const open = (symbol: string, at?: number | null, panel?: string) =>
    run(t`看图`, host.showAlertOnChart(symbol, at ?? Date.now(), panel))
  const openAlert = (alert: PriceAlert) =>
    open(alert.symbol, alert.watch?.firedBar ?? alert.triggeredAt, alert.watch?.panel)
  const openTrigger = (item: AlertTrigger) =>
    open(item.symbol, item.watch?.bar ?? item.at, book.alerts.find((alert) => alert.id === item.alert)?.watch?.panel)
  // 持仓提醒（#3067）一个批次的几条是一组，在仓位簿的「设持仓提醒…」里一起改，不在单条的编辑窗里改。
  const lotHint = t`持仓提醒在仓位簿那一行的铃（设持仓提醒…）里改`
  const edit = (alert: PriceAlert) =>
    alert.lot
      ? setSaid({ book, workspaces, page, text: lotHint, bad: false })
      : ctx.openDialog({ type: 'alert', id: alert.id })
  /** 行尾的按钮：双击只算一下（删掉一行后下一行正好移到指针底下，第二下会点中它）。 */
  const once = (action: () => void) => (event: MouseEvent) => {
    if (event.detail <= 1) action()
  }

  /** 表格的列放不下就换成一条两段：上面是哪条提醒，下面整句写原因，不横着滚。 */
  const [bodyRef, { width: bodyWidth }] = useSize<HTMLDivElement>()
  const narrow = (columns: readonly { width: number }[]) =>
    bodyWidth > 0 && bodyWidth < columns.reduce((sum, column) => sum + column.width, 0)
  const single = (label: string) => [{ id: 'card', label, width: 200, visible: true }]

  // KatanaUI 0.8.0 DataGrid（MIT，2026-12-23 核对），铺满面板、保留窄窗里的操作列。
  const grid = {
    density: 'comfortable',
    autoRowHeight: true,
    collapseColumns: false,
    stretch: true,
    timeZone: zone,
    locale: i18n.locale,
    rowState: {
      isOpened: ({ symbol }: { symbol: string | null }) => symbol !== null && symbol === ctx.instance.symbol,
    },
  } as const
  const logLayout: GridLayout = [
    { id: 'at', label: t`时刻`, width: 140, visible: true },
    { id: 'symbol', label: t`品种`, width: 190, visible: true },
    { id: 'condition', label: t({ message: '条件', context: '列头' }), width: 240, visible: true },
    { id: 'last', label: t`成交价`, width: 140, align: 'end', visible: true },
  ]
  const openTitle = (symbol: string) => t({ message: `点一下看图 ${symbol}`, context: 'tooltip' })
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
      ) : (
        <DataGrid<AlertTrigger>
          key="log"
          {...grid}
          onOpen={openTrigger}
          label={t`触发记录`}
          rows={book.log}
          rowId={(row) => row.id}
          rowProps={(row) => ({ title: openTitle(row.symbol) })}
          layout={narrow(logLayout) ? single(t`触发记录`) : logLayout}
          columns={[
            {
              id: 'card',
              type: 'custom',
              text: (item) => conditionText(item, precision(item.symbol)),
              cell: (item) => (
                <span className="kc-alerts-card">
                  <span>
                    <span className="kc-alerts-num">{timeText(item.at)}</span>
                    <OpenButton symbol={item.symbol} onOpen={() => openTrigger(item)} />
                    <span className="kc-alerts-num">{conditionText(item, precision(item.symbol))}</span>
                  </span>
                  <small>
                    {[
                      item.notice
                        ? noticeLogText(item.notice)
                        : t`成交价 ${formatLevel(item.last, precision(item.symbol))}`,
                      missedText(item),
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                  </small>
                </span>
              ),
            },
            { id: 'at', text: (item) => timeText(item.at) },
            {
              id: 'symbol',
              type: 'custom',
              text: (item) => symbolCode(item.symbol),
              cell: (item) => <OpenButton solo symbol={item.symbol} onOpen={() => openTrigger(item)} />,
            },
            {
              id: 'condition',
              text: (item) =>
                [conditionText(item, precision(item.symbol)), missedText(item)].filter(Boolean).join(' · '),
            },
            { id: 'last', text: (item) => formatLevel(item.last, precision(item.symbol)) },
          ]}
        />
      )
  } else if (page === 'tape') {
    content =
      tapeRows.length === 0 ? (
        <PanelState title={t`还没有 Smart Tape 提醒`}>
          <p>{t`在 Smart Tape 工具条的「提醒」里添加，这里统一开关。`}</p>
        </PanelState>
      ) : (
        <DataGrid<TapeAlertRow>
          key="tape"
          {...grid}
          onOpen={(row) => row.symbol && open(row.symbol)}
          label={t`Smart Tape 提醒`}
          rows={tapeRows}
          rowId={(row) => `${row.widgetId}:${row.layerId}`}
          rowProps={(row) => ({
            title: row.symbol ? openTitle(row.symbol) : undefined,
            className: row.on ? undefined : 'is-stopped',
          })}
          layout={[
            { id: 'on', label: t`开关`, width: 80, visible: true },
            { id: 'symbol', label: t`磁带`, width: 190, visible: true },
            { id: 'condition', label: t`提醒`, width: 180, visible: true },
            { id: 'tone', label: t`提示音`, width: 140, visible: true },
          ]}
          columns={[
            {
              id: 'on',
              type: 'custom',
              text: (row) => (row.on ? t`已启用` : t`已停用`),
              cell: (row) => {
                const code = row.symbol ? symbolCode(row.symbol) : t`未选品种`
                const { where, label: alertName } = row
                return (
                  <span onClick={(event) => event.stopPropagation()}>
                    <Toggle
                      checked={row.on}
                      label={t`启用：${where} ${code} ${alertName}`}
                      onChange={(on) =>
                        run(code, host.panelAction(row.widgetId, { type: 'layer', id: row.layerId, hidden: !on }))
                      }
                    />
                  </span>
                )
              },
            },
            {
              id: 'symbol',
              type: 'custom',
              text: (row) => `${row.symbol ? symbolCode(row.symbol) : t`未选品种`} ${row.where}`,
              title: (row) => row.where,
              cell: (row) => (
                <span className="kc-alerts-symbol">
                  {row.symbol ? <OpenButton symbol={row.symbol} onOpen={open} /> : <b>{t`未选品种`}</b>}
                  <small>{row.where}</small>
                </span>
              ),
            },
            {
              id: 'condition',
              type: 'custom',
              text: (row) => row.label,
              cell: ({ color, label, unit }) => (
                <span className="kc-alerts-condition">
                  <span>
                    <i className="kc-alerts-swatch" style={{ background: color }} aria-hidden="true" />
                    {label}
                  </span>
                  <small>{t`量按${unit}`}</small>
                </span>
              ),
            },
            { id: 'tone', text: (row) => row.tone ?? t`不响` },
          ]}
        />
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
    /** 生效着但服务现在没在看它：不能照常写「生效」。 */
    const unwatched = (alert: PriceAlert) => alert.status === 'active' && mirror.unjudged.includes(alert.id)
    const state = (alert: PriceAlert) => {
      if (!unwatched(alert)) return statusName(alert.status)
      const code = mirror.faults[alert.id]?.code
      if (code === 'changing') return t`正在换`
      if (code === 'settling') return t`等最后一次判定`
      return alert.watch?.timing === 'live' ? t`盘中没在看` : t`没在监控`
    }
    const why = (alert: PriceAlert) =>
      detailText(alert, mirror.faults[alert.id] ?? (unwatched(alert) ? { code: 'source' } : null))
    // 持仓提醒（#3067）写是哪一条、成本多少；都只提醒一次，不再写「触发一次」（窄格子里放不下一行），判断不了照样写。
    const detail = (alert: PriceAlert) =>
      alert.lot
        ? [
            lotRoleText(alert),
            alert.condition === 'date' ? t`北京时间` : null,
            lotCostText(alert, precision(alert.symbol)),
            unwatched(alert) || mirror.faults[alert.id] ? why(alert) : null,
            !alert.lot.ended && absent.has(`${alert.lot.account}\n${alert.lot.trade}`)
              ? t`这本台账里没有这笔买入，提醒照常在盯；不要了就删掉`
              : null,
          ]
            .filter(Boolean)
            .join(' · ')
        : why(alert)
    const lotTag = (alert: PriceAlert) => {
      const lot = lotLabel(alert)
      return (
        lot && (
          <small className={`kc-alerts-lot${alert.lot?.ended ? ' is-ended' : ''}`}>
            <b>{t({ message: '批次', context: '持仓提醒的标签' })}</b>
            {lot}
          </small>
        )
      )
    }
    const statusCell = (alert: PriceAlert) => (
      <span className="kc-alerts-status">
        <span aria-hidden="true">
          <Led state={unwatched(alert) ? 'warn' : STATUS_LED[alert.status]} label={state(alert)} />
        </span>
        <span>
          {state(alert)}
          {lotEndText(alert) && <small className="kc-alerts-ended">{lotEndText(alert)}</small>}
        </span>
      </span>
    )
    const actionsCell = (alert: PriceAlert) => {
      const active = alert.status === 'active'
      const code = symbolCode(alert.symbol)
      const condition = conditionText(alert, null)
      return (
        <span
          className="kc-alerts-actions"
          onClick={(event) => event.stopPropagation()}
          onDoubleClick={(event) => event.stopPropagation()}
        >
          {alert.lot?.ended ? null : active ? (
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
            title={alert.lot ? lotHint : t({ message: '编辑', context: 'tooltip' })}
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
      )
    }
    /** 窄栏里第二段：为什么没在看（或触发方式），加上表格里那几列有的时刻、备注。 */
    const more = (alert: PriceAlert) =>
      [
        detail(alert),
        alert.expiresAt === null ? '' : t`到期 ${expiryText(alert)}`,
        alert.triggeredAt === null ? '' : t`最近触发 ${timeText(alert.triggeredAt)}`,
        alert.note,
      ]
        .filter(Boolean)
        .join(' · ')
    const layout: GridLayout = [
      { id: 'status', label: t`状态`, width: 148, visible: true },
      { id: 'symbol', label: t`品种`, width: 152, visible: true },
      { id: 'condition', label: t({ message: '条件', context: '列头' }), width: 240, visible: true },
      { id: 'expiry', label: t`到期`, width: 140, visible: true },
      { id: 'created', label: t({ message: '创建', context: '列头' }), width: 140, visible: true },
      { id: 'triggered', label: t`最近触发`, width: 140, visible: true },
      { id: 'actions', label: t`操作`, width: 110, align: 'end', visible: true },
    ]
    content = (
      <DataGrid<PriceAlert>
        key="alerts"
        {...grid}
        onOpen={openAlert}
        label={t`价格提醒`}
        rows={shown}
        rowId={(alert) => alert.id}
        rowProps={(alert) => ({
          className: `is-${alert.status}`,
          title: alert.note || t({ message: `点一下看图 ${alert.symbol}，双击编辑`, context: 'tooltip' }),
        })}
        layout={narrow(layout) ? single(t`价格提醒`) : layout}
        columns={[
          {
            id: 'card',
            type: 'custom',
            text: (alert) => conditionText(alert, precision(alert.symbol)),
            cell: (alert) => (
              <span className="kc-alerts-card">
                <span>
                  {statusCell(alert)}
                  <OpenButton symbol={alert.symbol} onOpen={() => openAlert(alert)} />
                  {lotTag(alert)}
                  <span className="kc-alerts-num">{conditionText(alert, precision(alert.symbol))}</span>
                  {actionsCell(alert)}
                </span>
                <small>{more(alert)}</small>
              </span>
            ),
          },
          {
            id: 'status',
            type: 'custom',
            text: state,
            cell: statusCell,
          },
          {
            id: 'symbol',
            type: 'custom',
            text: (alert) => symbolCode(alert.symbol),
            title: (alert) => alert.note || alert.symbol,
            cell: (alert) => (
              <span className="kc-alerts-symbol">
                <OpenButton symbol={alert.symbol} onOpen={() => openAlert(alert)} />
                {lotTag(alert)}
                {alert.note && <small>{alert.note}</small>}
              </span>
            ),
          },
          {
            id: 'condition',
            type: 'custom',
            text: (alert) => conditionText(alert, precision(alert.symbol)),
            title: (alert) => `${conditionText(alert, precision(alert.symbol))}\n${detail(alert)}`,
            cell: (alert) => (
              <span className="kc-alerts-condition">
                <span className="kc-alerts-num">{conditionText(alert, precision(alert.symbol))}</span>
                <small>{detail(alert)}</small>
              </span>
            ),
          },
          { id: 'expiry', text: expiryText, title: expiryTitle },
          { id: 'created', text: (alert) => timeText(alert.createdAt) },
          { id: 'triggered', text: (alert) => timeText(alert.triggeredAt) },
          {
            id: 'actions',
            type: 'custom',
            text: () => '',
            cell: actionsCell,
          },
        ]}
      />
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
            ['log', mirror.link !== 'online' ? t`触发记录` : t`触发记录 ${logCount}`],
          ]}
          onValue={(next) => setPage(next as Page)}
        />
        {page === 'log' && !offline && book.log.length > 0 && (
          <span className="kc-alerts-bar-end">
            <Button size="sm" onClick={() => downloadText(logCsv(book.log), logFileName(Date.now()))}>
              <Download aria-hidden="true" />
              {t`导出 CSV`}
            </Button>
            <Button size="sm" onClick={() => run(t`清空记录`, host.alertAction({ type: 'clearLog' }))}>
              {t`清空记录`}
            </Button>
          </span>
        )}
      </div>
      <div
        className="kc-alerts-body"
        ref={bodyRef}
        onDoubleClick={(event) => {
          if (page !== 'alerts' || !(event.target instanceof Element)) return
          const id = event.target.closest<HTMLElement>('[data-row]')?.dataset.row
          const alert = shown.find((row) => row.id === id)
          if (alert) edit(alert)
        }}
      >
        {content}
      </div>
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

/** 品种：点了看图（键盘也能点）；名字只写代码，完整的品种代码在提示里。 */
/** solo：格子里只有这一个按钮（触发记录），垂直居中；告警页的格子下面还有备注，按钮顶对齐。 */
function OpenButton({
  symbol,
  onOpen,
  solo = false,
}: {
  symbol: string
  onOpen: (symbol: string) => void
  solo?: boolean
}) {
  return (
    <button
      type="button"
      className={solo ? 'kc-alerts-open is-solo' : 'kc-alerts-open'}
      title={t({ message: `看图 ${symbol}`, context: 'tooltip' })}
      onClick={(event) => {
        event.stopPropagation()
        onOpen(symbol)
      }}
    >
      {symbolCode(symbol)}
    </button>
  )
}
