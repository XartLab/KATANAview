// SPDX-License-Identifier: AGPL-3.0-only
import { Trans, useLingui } from '@lingui/react/macro'
import { formatTime } from '../../time/format'
import { useDisplayZone } from '../../time/use-display-zone'

/**
 * 快照过期或连接断开时，运行页各处（实例状态、持仓、盈亏、回撤闸、计数）画的都是最后一帧。
 * 在常驻的页头写一次，不逐行打标。
 */
export function StaleSnapshot({ receivedAt }: { receivedAt: number | null }) {
  const { t } = useLingui()
  const zone = useDisplayZone()
  const at = receivedAt === null ? t`时间不明` : formatTime(receivedAt, false, zone)
  return (
    <p className="kc-run-stale" role="alert">
      <Trans>引擎数据过期或连接断了。下面的状态、持仓、盈亏和计数是最后一次读到的（{at}），现在是什么样不确定。</Trans>
    </p>
  )
}
