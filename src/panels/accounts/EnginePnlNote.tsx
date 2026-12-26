// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { formatTimeOrDateTime } from '../../time/format'
import { useDisplayZone } from '../../time/use-display-zone'
import { instrumentCode } from '../ledger-tables/ledger-view'
import type { EngineMarks } from './engine-pnl'

/** 引擎账户仓位表上面那一行：浮盈从哪来、是什么时候的价。 */
export function EnginePnlNote({ marks }: { marks: EngineMarks }) {
  const { t } = useLingui()
  const zone = useDisplayZone()
  if (!marks.current) return <p className="kc-lt-note is-warn">{t`引擎数据过期或连接断了，浮动盈亏现在不知道`}</p>
  const at = marks.priceTs === null ? null : formatTimeOrDateTime(marks.priceTs, marks.now, zone)
  const symbols = marks.shared.map(instrumentCode).join(t({ message: '、', context: '清单分隔符' }))
  return (
    <>
      <p className="kc-lt-note">{at === null ? t`浮动盈亏用引擎报的值` : t`浮动盈亏用引擎报的值，价取自 ${at}`}</p>
      {symbols && <p className="kc-lt-note is-warn">{t`${symbols}：多个实例持有，见运行页`}</p>}
    </>
  )
}
