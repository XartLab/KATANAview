// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import type { EngineOrderRejectRecord } from '@katanaview/market/wire'
import { formatTime } from '../../time/format'
import { useDisplayZone } from '../../time/use-display-zone'
import { orderCheckName } from './run-center-model'

/** 最近被网关拒的引擎下单（#1490）：哪个实例、拦在哪一道检查、原因；服务给的，新的在前，没有就不画。 */
export function RejectedOrders({ rejects }: { rejects: EngineOrderRejectRecord[] }) {
  const { t } = useLingui()
  useDisplayZone()
  if (rejects.length === 0) return null
  return (
    <div aria-label={t`被拒的下单`}>
      <h4 className="kc-run-title">
        {t`被拒的下单`} <span>{t`最近 ${rejects.length} 条`}</span>
      </h4>
      <table className="kc-run-table">
        <thead>
          <tr>
            <th>{t`时间`}</th>
            <th>{t`实例`}</th>
            <th>{t`拦在`}</th>
            <th>{t`原因`}</th>
          </tr>
        </thead>
        <tbody>
          {rejects.map((reject) => (
            <tr key={`${reject.at}-${reject.clientOrderId}`}>
              <td>{formatTime(reject.at)}</td>
              <td>{reject.instance}</td>
              <td>{orderCheckName(reject.check)}</td>
              <td>{reject.reason}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}
