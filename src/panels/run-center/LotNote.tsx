// SPDX-License-Identifier: AGPL-3.0-only
// A 股启动表单：启动前说清最少买多少、要多少钱。
import { t } from '@lingui/core/macro'
import { money } from '../kit/number-text'
import type { BoardLot } from './ashare-launch'

export const shortfallText = (lot: BoardLot, price: number, cost: string): string => {
  const { min } = lot
  const each = money(price)
  const least = money(Number(cost))
  return t`这个金额买不起一手：现价 ${each}，${min} 股至少要 ${least} CNY。`
}

export function LotNote({
  lot,
  price,
  cost,
  filled,
}: {
  lot: BoardLot
  price: number | null
  cost: string | null
  /** 金额是表单按这只票代填的。 */
  filled: boolean
}) {
  const { min, step } = lot
  const each = price === null ? '' : money(price)
  const least = cost === null ? '' : money(Number(cost))
  return (
    <div className="kc-run-note-inline">
      <p>{t`最少买 ${min} 股，超过的部分每次加 ${step} 股。`}</p>
      <p>{cost === null ? t`还没有现价，算不出买这些要多少钱。` : t`按现价 ${each}，至少 ${least} CNY。`}</p>
      {filled && <p>{t`每期金额按涨停价上的最少股数代填，总投入照引擎默认的比例，可改。`}</p>}
    </div>
  )
}
