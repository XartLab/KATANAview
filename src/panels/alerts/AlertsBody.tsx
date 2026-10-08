import { useSelector } from '@tanstack/react-store'
import { Pause, Pencil, Play, Trash2 } from 'lucide-react'
import { useEffect, useState, type MouseEvent } from 'react'
import { useDirectory } from '../../connections/data-sources'
import { Button } from '../../ui/Button'
import { IconButton } from '../../ui/IconButton'
import { Led } from '../../ui/Led'
import { Segmented } from '../../ui/Segmented'
import { statusName, type PriceAlert } from '../kit/alerts'
import { usePanelHost } from '../kit/host'
import { PanelState } from '../kit/PanelState'
import type { ActionResult, PanelContext } from '../kit/types'
import { STATUS_LED, conditionText, expiryText, formatLevel, newAlert, symbolCode, timeText, visibleAlerts } from './alerts-view'

// 告警面板主体（照 TradingView 的告警管理，#40）：两页，告警（一行一条：状态、品种、条件、触发方式、到期、创建、最近触发，
// 行尾停止 / 恢复、编辑、删除）与触发记录（时刻、品种、条件、成交价，能清空）。点一行在联动的图上打开那个品种，双击编辑。
// 改动都走 PanelHost.alertAction；判定只在页面开着时做，最上面一行说明。

type Page = 'alerts' | 'log'

export function AlertsBody({ ctx }: { ctx: PanelContext }) {
  const host = usePanelHost()
  const book = useSelector(host.store, (state) => state.prefs.alerts)
  const connections = useSelector(host.store, (state) => state.prefs.connections)
  const directory = useDirectory(connections)
  const [page, setPage] = useState<Page>('alerts')
  const [message, setMessage] = useState<{ text: string; bad: boolean } | null>(null)
  const precision = (ref: string) => directory?.byRef.get(ref)?.precision ?? null
  const filter = String(ctx.settings.status ?? 'all')
  const shown = visibleAlerts(book.alerts, filter)

  // 告警变了（别处改过、编辑窗存过）或换页时，上一句提示就过时了。
  useEffect(() => { setMessage(null) }, [book, page])
  const run = (alert: PriceAlert, result: ActionResult) => setMessage(result.ok ? null : { text: `${symbolCode(alert.symbol)}：${result.message}`, bad: true })
  const open = (symbol: string) => { if (symbol !== ctx.instance.symbol) ctx.dispatch({ type: 'symbol', symbol }) }
  const edit = (alert: PriceAlert) => ctx.openDialog({ type: 'alert', id: alert.id })
  /** 行尾的按钮：双击只算一下（删掉一行后下一行正好移到指针底下，第二下会点中它）。 */
  const once = (action: () => void) => (event: MouseEvent) => { if (event.detail <= 1) action() }

  let content
  if (page === 'log') {
    content = book.log.length === 0
      ? <PanelState tag="空" title="还没有触发记录"><p>告警触发时记在这里，留最近 200 条。</p></PanelState>
      : <div className="kc-alerts-table is-log" role="table" aria-label="触发记录">
        <div role="row" className="kc-alerts-head">
          <span role="columnheader">时刻</span><span role="columnheader">品种</span><span role="columnheader">条件</span><span role="columnheader" className="kc-alerts-end">成交价</span>
        </div>
        {book.log.map((item) => <div role="row" key={item.id} className="kc-alerts-row" onClick={() => open(item.symbol)} title={`点一下在联动的图上打开 ${item.symbol}`}>
          <span role="cell" className="kc-alerts-time">{timeText(item.at)}</span>
          <span role="cell" className="kc-alerts-symbol"><OpenButton symbol={item.symbol} onOpen={open} /></span>
          <span role="cell">{conditionText(item, precision(item.symbol))}</span>
          <span role="cell" className="kc-alerts-end kc-alerts-num">{formatLevel(item.last, precision(item.symbol))}</span>
        </div>)}
      </div>
  } else if (book.alerts.length === 0) {
    content = <PanelState tag="空" title="还没有告警" actions={<Button onClick={() => newAlert(ctx)}>新建告警…</Button>}>
      <p>也可以在图上右键某个价位、按 Alt+A，或者在自选的行菜单里「添加告警…」。</p>
    </PanelState>
  } else if (shown.length === 0) {
    content = <PanelState tag="空" title={`没有「${statusName(filter as PriceAlert['status'])}」的告警`} actions={<Button onClick={() => ctx.dispatch({ type: 'set', key: 'status', value: 'all' })}>看全部</Button>}>
      <p>一共 {book.alerts.length} 条告警，都被状态筛选挡住了。</p>
    </PanelState>
  } else {
    content = <div className="kc-alerts-table" role="table" aria-label="价格告警">
      <div role="row" className="kc-alerts-head">
        <span role="columnheader">状态</span><span role="columnheader">品种</span><span role="columnheader">条件</span>
        <span role="columnheader">到期</span><span role="columnheader">创建</span><span role="columnheader">最近触发</span><span role="columnheader" className="kc-alerts-end">操作</span>
      </div>
      {shown.map((alert) => {
        const active = alert.status === 'active'
        return <div role="row" key={alert.id} className={`kc-alerts-row is-${alert.status}${alert.symbol === ctx.instance.symbol ? ' is-opened' : ''}`}
          onClick={() => open(alert.symbol)} onDoubleClick={() => edit(alert)} title={alert.note || `点一下在联动的图上打开 ${alert.symbol}，双击编辑`}>
          <span role="cell" className="kc-alerts-status"><span aria-hidden="true"><Led state={STATUS_LED[alert.status]} label={statusName(alert.status)} /></span>{statusName(alert.status)}</span>
          <span role="cell" className="kc-alerts-symbol"><OpenButton symbol={alert.symbol} onOpen={open} />{alert.note && <small>{alert.note}</small>}</span>
          <span role="cell" className="kc-alerts-condition"><span className="kc-alerts-num">{conditionText(alert, precision(alert.symbol))}</span><small>{alert.repeat === 'once' ? '触发一次' : '每次都触发'}</small></span>
          <span role="cell" className="kc-alerts-time">{expiryText(alert)}</span>
          <span role="cell" className="kc-alerts-time">{timeText(alert.createdAt)}</span>
          <span role="cell" className="kc-alerts-time">{timeText(alert.triggeredAt)}</span>
          <span role="cell" className="kc-alerts-actions" onClick={(event) => event.stopPropagation()} onDoubleClick={(event) => event.stopPropagation()}>
            {active
              ? <IconButton label={`停止：${symbolCode(alert.symbol)} ${conditionText(alert, null)}`} title="停止" onClick={once(() => run(alert, host.alertAction({ type: 'stop', id: alert.id })))}><Pause /></IconButton>
              : <IconButton label={`恢复：${symbolCode(alert.symbol)} ${conditionText(alert, null)}`} title="恢复" onClick={once(() => run(alert, host.alertAction({ type: 'resume', id: alert.id })))}><Play /></IconButton>}
            <IconButton label={`编辑：${symbolCode(alert.symbol)} ${conditionText(alert, null)}`} title="编辑" onClick={once(() => edit(alert))}><Pencil /></IconButton>
            <IconButton label={`删除：${symbolCode(alert.symbol)} ${conditionText(alert, null)}`} title="删除" onClick={once(() => run(alert, host.alertAction({ type: 'delete', id: alert.id })))}><Trash2 /></IconButton>
          </span>
        </div>
      })}
    </div>
  }

  return <div className="kc-alerts">
    <div className="kc-alerts-bar">
      <Segmented size="sm" label="告警面板" value={page} options={[['alerts', filter === 'all' ? `告警 ${book.alerts.length}` : `告警 ${shown.length} / ${book.alerts.length}`], ['log', `触发记录 ${book.log.length}`]]} onValue={(next) => setPage(next as Page)} />
      {page === 'log' && book.log.length > 0 && <Button size="sm" onClick={() => host.alertAction({ type: 'clearLog' })}>清空记录</Button>}
    </div>
    <div className="kc-alerts-body">{content}</div>
    <p className={`kc-alerts-message${message?.bad ? ' is-bad' : ''}`} role="status">{message?.text ?? ''}</p>
    <p className="kc-alerts-note">
      只在页面开着时判断；关了页面不触发。{ctx.instance.group === null && ' 没联动：给告警面板和图表选同一个联动组，点一行就在那张图上打开。'}
    </p>
  </div>
}

/** 品种：点了在联动的图上打开（键盘也能点）；名字只写代码，完整的品种代码在提示里。 */
function OpenButton({ symbol, onOpen }: { symbol: string; onOpen: (symbol: string) => void }) {
  return <button type="button" className="kc-alerts-open" title={`在联动的图上打开 ${symbol}`} onClick={(event) => { event.stopPropagation(); onOpen(symbol) }}>{symbolCode(symbol)}</button>
}
