// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { textOf } from '../../i18n/text'
import { PRICE_PICKS, type BboMode, type PricePick } from './ticket-actions'

// 价格框下面一排快选（照 OKX 网页下单区的「最新 / 对手价 / 排队价」）：最新是把最新价填进框；对手价、排队价按下去以后两颗下单钮
// 各取自己那一边的盘口价（买看卖一、卖看买一），框里写模式名不写数，再按一次或在框里打字就退出。没有盘口（回放账户）只给「最新」。

export function PricePicks({
  active,
  book,
  midpoint,
  onPick,
}: {
  active: BboMode | null
  /** 有买一卖一才给对手价 / 排队价。 */
  book: boolean
  midpoint: string | null
  onPick: (pick: PricePick) => void
}) {
  const { t } = useLingui()
  return (
    <div className="kc-ot-picks" role="group" aria-label={t`价格快选`}>
      {PRICE_PICKS.filter(([id]) => id === 'last' || (book && (id !== 'mid' || midpoint !== null))).map(
        ([id, name]) => (
          <button
            key={id}
            type="button"
            className="kc-ot-pick"
            title={id === 'mid' ? t`按最小跳动取整，填入 ${midpoint}` : undefined}
            aria-pressed={id === 'last' || id === 'mid' ? undefined : active === id}
            onClick={() => onPick(id)}
          >
            {textOf(name)}
          </button>
        ),
      )}
    </div>
  )
}
