// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { useState } from 'react'
import { PaintSurface } from '../kit/paint/PaintSurface'
import { PanelState } from '../kit/PanelState'
import { useResolvedSymbol } from '../kit/symbol/resolve-symbol'
import { SymbolState } from '../kit/symbol/SymbolState'
import { readStatsPalette } from '../kit/table/stats-chart'
import { StatsHeader } from '../kit/table/StatsHeader'
import { formatDayMinute } from '../../time/format'
import type { PanelContext } from '../kit/types'
import { VOLUME_STATS_PAINTER, type VolumeStatsStatus, type VolumeStatsView } from './volume-stats-painter'
import { useDisplayZone } from '../../time/use-display-zone'

// 成交量统计主体（主线程这一半）：头部的读数是 DOM，图交给画图 Worker 画，K 线也在 Worker 里收（volume-stats-painter.ts）。

export function VolumeStatsBody({ ctx }: { ctx: PanelContext }) {
  const { t } = useLingui()
  const resolved = useResolvedSymbol(ctx.instance.symbol)
  if (resolved.state !== 'ready')
    return (
      <SymbolState
        ctx={ctx}
        resolved={resolved}
        idle={t`选择一个品种看它 24 小时的成交`}
        offline={t`成交量统计不显示任何数字`}
      />
    )
  return <VolumeStats key={resolved.symbol} source={resolved.source.id} symbol={resolved.symbol} />
}

function VolumeStats({ source, symbol }: { source: string; symbol: string }) {
  useDisplayZone()
  const { t } = useLingui()
  const [status, setStatus] = useState<VolumeStatsStatus>({ type: 'status', state: 'loading', readout: null })
  const view = (element: HTMLElement): VolumeStatsView => ({ palette: readStatsPalette(element) })
  const { readout } = status

  let overlay = null
  if (status.state === 'loading') overlay = <PanelState tag={t`加载中`} title={t`正在取 K 线`} />
  else if (status.state === 'empty') overlay = <PanelState tag={t`没有成交`} title={t`最近 24 小时没有成交`} />
  else if (status.state === 'no-split')
    overlay = (
      <PanelState tag={t`不支持`} title={t`这个数据源的 K 线没有主动买量`}>
        <p>{t`分不出主动买、主动卖，成交量统计画不出两条线。`}</p>
      </PanelState>
    )
  else if (status.state === 'error')
    overlay = (
      <PanelState tag={t`出错`} title={t`没取到 K 线，过一会儿再取`}>
        <p>{status.message}</p>
      </PanelState>
    )

  return (
    <div className="kc-stats">
      <StatsHeader
        label={readout?.time ? formatDayMinute(readout.time) : t`24 小时成交额`}
        hint={t({
          message:
            '最近 24 小时的成交额，按每 30 分钟的典型价折成美元。指着图看某 30 分钟：百分比跟前 30 分钟比；不指着：跟前一个 24 小时比。',
          context: 'tooltip',
        })}
        value={readout?.total ?? null}
        change={readout?.change ?? null}
        sides={[
          { label: t`主动买`, value: readout?.buy ?? null, tone: 'up' },
          { label: t`主动卖`, value: readout?.sell ?? null, tone: 'down' },
        ]}
      />
      <PaintSurface
        kind={VOLUME_STATS_PAINTER}
        source={source}
        symbol={symbol}
        view={view}
        pointer
        onStatus={(next) => setStatus(next as VolumeStatsStatus)}
        className="kc-stats-plot"
        canvasClassName="kc-stats-canvas"
        label={t`${symbol} 成交量统计：最近 24 小时每 30 分钟的主动买、主动卖成交额，指着图看某 30 分钟`}
      >
        {overlay}
      </PaintSurface>
    </div>
  )
}
