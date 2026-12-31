// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import type { EngineOrderRejectRecord } from '@katanaview/market/wire/engine-orders'
import { useContext, useEffect } from 'react'
import { formatTime } from '../../time/format'
import { useDisplayZone } from '../../time/use-display-zone'
import { PanelHostContext } from '../kit/host'
import { orderCheckName } from './run-center-model'
import { rejectPoint } from './watch-model'
import { hoverProps } from '../../ui/hover-props'

/**
 * 最近被网关拒的引擎下单（#1490）：哪个实例、拦在哪一道检查、原因；服务给的，新的在前，没有就不画。
 * 悬停或键盘走到一条，同组的图把十字线摆到那一刻的 K 线和那个价位（照 QuantConnect 订单事件：悬停事件行，图上亮出对应位置）。
 * linkId 是跟图联动的频道；没进联动组的运行中心是 null，只列表不联动。
 */
export function RejectedOrders({ rejects, linkId }: { rejects: EngineOrderRejectRecord[]; linkId: string | null }) {
  const { t } = useLingui()
  const zone = useDisplayZone()
  const link = useContext(PanelHostContext)?.link
  const point = (reject: EngineOrderRejectRecord | null) => {
    if (link && linkId) link.publish(linkId, { type: 'crosshair', at: reject && rejectPoint(reject) })
  }
  // 离开列表（卸载、列表变空）时收起图上的十字线
  useEffect(() => {
    if (!link || !linkId) return
    return () => link.publish(linkId, { type: 'crosshair', at: null })
  }, [link, linkId])
  if (rejects.length === 0) return null
  return (
    <div>
      <h4 className="kc-run-title">
        {t`被拒的下单`} <span>{t`最近 ${rejects.length} 条`}</span>
      </h4>
      {!linkId && (
        <p className="kc-run-note-inline">{t`把运行中心和一张图表联动、打开十字线同步后，悬停一条就能在图上看到那一刻。`}</p>
      )}
      <ul className="kc-run-rejects" aria-label={t`被拒的下单`}>
        {rejects.map((reject) => {
          const place = reject.instrumentId
          const where =
            reject.price !== undefined ? t`价位 ${reject.price}` : place ? t`市价单，没有价位` : t`引擎没记品种和价位`
          return (
            <li
              key={`${reject.at}-${reject.clientOrderId}`}
              tabIndex={0}
              className="kc-run-reject"
              {...hoverProps(
                () => point(reject),
                () => point(null),
              )}
              onFocus={() => point(reject)}
              onBlur={() => point(null)}
              onKeyDown={(event) => event.key === 'Escape' && point(null)}
            >
              <span className="kc-run-reject-head">
                <time dateTime={new Date(reject.at).toISOString()}>{formatTime(reject.at, false, zone)}</time>
                <strong>{reject.instance}</strong>
                <span>{t`拦在${orderCheckName(reject.check)}`}</span>
              </span>
              <span className="kc-run-reject-reason">{reject.reason}</span>
              <span className="kc-run-reject-where">
                {place ? `${place} · ` : ''}
                {where}
              </span>
            </li>
          )
        })}
      </ul>
    </div>
  )
}
