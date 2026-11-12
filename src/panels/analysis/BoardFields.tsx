// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { useEffect, useMemo, useState } from 'react'
import { parseBoard } from '../../analysis/board'
import { formatDate, formatHourMinute } from '../../time/format'
import { useDisplayZone } from '../../time/use-display-zone'
import type { PanelContext } from '../kit/types'
import { useBoardUi } from './board-ui'
import { TRADE_DATE } from './trade-date'

// 看板的文头右半（#1801），放在面板工具条右组（用户 2026-11-12 把文头并进工具条那一行）。分两项，窄的时候先收单号（spec.tsx 的 fold）：
// - code：单号，就是内置看板的模板编号；
// - time：交易日与时刻。交易日是联动组选的那一天，没选时是各格取到的 A 股数据描述的那一天（数据集的 asOf，按上海时区折成日期：
//   A 股的交易日是上海的日子，BoardBody 汇总进 board-ui），都没有写「—」；时刻按全局显示时区（决策记录 0023）。

/** A 股的交易日按上海的日子算。 */
const MARKET_ZONE = 'Asia/Shanghai'

/** 时刻每 15 秒对一次：只写到分钟，不必每秒重画。 */
const CLOCK_MS = 15_000

export function BoardFields({ ctx, part }: { ctx: PanelContext; part: 'code' | 'time' }) {
  const { t } = useLingui()
  const zone = useDisplayZone()
  const { dataTime } = useBoardUi(ctx.instance.id)
  const raw = ctx.settings.board
  const preset = useMemo(() => parseBoard(raw)?.preset, [raw])
  const tradeDate = String(ctx.settings.tradeDate ?? '')
  // 不在渲染里取时间：挂上之后由 effect 写进 state，之后按间隔更新。单号那一项不用钟，不开定时器。
  const [now, setNow] = useState<number | null>(null)
  useEffect(() => {
    if (part !== 'time') return
    const tick = () => setNow(Date.now())
    tick()
    const timer = setInterval(tick, CLOCK_MS)
    return () => clearInterval(timer)
  }, [part])
  if (part === 'code')
    return preset ? (
      <dl className="kc-board-fields">
        <div>
          <dt>{t`单号`}</dt>
          <dd>{preset.toUpperCase()}</dd>
        </div>
      </dl>
    ) : null
  return (
    <dl className="kc-board-fields">
      <div>
        <dt>{t`交易日`}</dt>
        <dd>{TRADE_DATE.test(tradeDate) ? tradeDate : dataTime !== null ? formatDate(dataTime, MARKET_ZONE) : '—'}</dd>
      </div>
      <div>
        <dt>{t`时刻`}</dt>
        <dd>{now === null ? '—' : formatHourMinute(now, zone)}</dd>
      </div>
    </dl>
  )
}
