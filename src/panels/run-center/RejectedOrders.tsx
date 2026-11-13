// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import type { EngineOrderRejectRecord } from '@katanaview/market/wire'
import { ListTable } from '../kit/ListTable'
import { orderCheckName } from './run-center-model'

/** 最近被网关拒的引擎下单（#1490）：哪个实例、拦在哪一道检查、原因；服务给的，新的在前，没有就不画。 */
export function RejectedOrders({ rejects }: { rejects: EngineOrderRejectRecord[] }) {
  const { t } = useLingui()
  if (rejects.length === 0) return null
  return (
    <div aria-label={t`被拒的下单`}>
      <h4 className="kc-run-title">
        {t`被拒的下单`} <span>{t`最近 ${rejects.length} 条`}</span>
      </h4>
      <ListTable
        label={t`被拒的下单`}
        rows={rejects}
        rowId={(reject) => `${reject.at}-${reject.clientOrderId}`}
        columns={[
          {
            id: 'at',
            label: t`时间`,
            width: 90,
            type: 'time',
            value: (reject) => reject.at,
            format: { timeStyle: 'time' },
          },
          { id: 'instance', label: t`实例`, width: 140, text: (reject) => reject.instance },
          { id: 'check', label: t`拦在`, width: 140, text: (reject) => orderCheckName(reject.check) },
          { id: 'reason', label: t`原因`, width: 320, text: (reject) => reject.reason },
        ]}
      />
    </div>
  )
}
