import { useSelector } from '@tanstack/react-store'
import { useState } from 'react'
import { sourceFor } from '../../connections/sources'
import { Button } from '../../ui/Button'
import { usePanelHost } from '../kit/host'
import { PaintSurface } from '../kit/PaintSurface'
import { PanelState } from '../kit/PanelState'
import { readStatsPalette } from '../kit/stats-chart'
import { StatsHeader } from '../kit/StatsHeader'
import { formatDayMinute } from '../kit/time-format'
import type { PanelContext } from '../kit/types'
import { VOLUME_STATS_PAINTER, type VolumeStatsStatus, type VolumeStatsView } from './volume-stats-painter'

// 成交量统计主体（主线程这一半）：头部的读数是 DOM，图交给画图 Worker 画，K 线也在 Worker 里收（volume-stats-painter.ts）。

const HINT = '最近 24 小时的成交额，按每 30 分钟的典型价折成美元。指着图看某 30 分钟：百分比跟前 30 分钟比；不指着：跟前一个 24 小时比。'

export function VolumeStatsBody({ ctx }: { ctx: PanelContext }) {
  const host = usePanelHost()
  const connections = useSelector(host.store, (state) => state.prefs.connections)
  const symbol = ctx.instance.symbol
  const source = symbol ? sourceFor(symbol, connections) : null
  if (symbol === null) {
    return <PanelState tag="未激活" title="选择一个品种看它 24 小时的成交" actions={<Button onClick={() => ctx.openDialog({ type: 'instruments' })}>选择品种</Button>} />
  }
  if (source === null || source.feed() === null) {
    return <PanelState tag="未连接" title={`${symbol} · 没有行情`} actions={<Button onClick={() => ctx.openDialog({ type: 'connections' })}>连接…</Button>}>
      <p>这个品种的数据源还没连接，成交量统计不显示任何数字。</p>
    </PanelState>
  }
  return <VolumeStats key={symbol} source={source.id} symbol={symbol} />
}

function VolumeStats({ source, symbol }: { source: string; symbol: string }) {
  const [status, setStatus] = useState<VolumeStatsStatus>({ type: 'status', state: 'loading', readout: null })
  const view = (element: HTMLElement): VolumeStatsView => ({ palette: readStatsPalette(element) })
  const { readout } = status

  let overlay = null
  if (status.state === 'loading') overlay = <PanelState tag="加载中" title="正在取 K 线" />
  else if (status.state === 'empty') overlay = <PanelState tag="没有成交" title="最近 24 小时没有成交" />
  else if (status.state === 'no-split') overlay = <PanelState tag="不支持" title="这个数据源的 K 线没有主动买量"><p>分不出主动买、主动卖，成交量统计画不出两条线。</p></PanelState>
  else if (status.state === 'error') overlay = <PanelState tag="出错" title="没取到 K 线，过一会儿再取"><p>{status.message}</p></PanelState>

  return <div className="kc-stats">
    <StatsHeader
      label={readout?.time ? formatDayMinute(readout.time) : '24 小时成交额'} hint={HINT}
      value={readout?.total ?? null} change={readout?.change ?? null}
      sides={[{ label: '主动买', value: readout?.buy ?? null, tone: 'up' }, { label: '主动卖', value: readout?.sell ?? null, tone: 'down' }]}
    />
    <PaintSurface
      kind={VOLUME_STATS_PAINTER} source={source} symbol={symbol} view={view} pointer
      onStatus={(next) => setStatus(next as VolumeStatsStatus)}
      className="kc-stats-plot" canvasClassName="kc-stats-canvas"
      label={`${symbol} 成交量统计：最近 24 小时每 30 分钟的主动买、主动卖成交额，指着图看某 30 分钟`}
    >
      {overlay}
    </PaintSurface>
  </div>
}
