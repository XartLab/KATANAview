// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { X } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import { parseBoard } from '../../analysis/board'
import { formatDate, formatHourMinute } from '../../time/format'
import { useDisplayZone } from '../../time/use-display-zone'
import { DateTimeInput } from '../../ui/DateTimeInput'
import type { PanelContext } from '../kit/types'
import { useBoardUi } from './board-ui'
import { TRADE_DATE } from './trade-date'

// 看板的文头右半（#1801），放在面板工具条右组（用户 2026-11-12 把文头并进工具条那一行）。分两项，窄的时候先收单号（spec.tsx 的 fold）：
// - code：单号，就是内置看板的模板编号；
// - time：交易日与时刻。交易日写真的日子：联动组选了哪天就是哪天，没选时是各格取到的 A 股数据描述的那一天（数据集的 asOf，
//   按上海时区折成日期：A 股的交易日是上海的日子，BoardBody 汇总进 board-ui），都没有时框里是「年-月-日」。
//   它本身就是交易日的输入框（带日历），改了走 ctx.dispatch，同组的分析组件跟着换；选了日子后旁边一个 × 回到最近交易日。
//   原先工具条左边另有一个交易日框（TradeDateTool），跟这里的交易日写了两遍，用户同日划掉，看板上不再出（spec.tsx）。
//   时刻按全局显示时区（决策记录 0023）。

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
  const chosen = TRADE_DATE.test(String(ctx.settings.tradeDate ?? '')) ? String(ctx.settings.tradeDate) : ''
  const shown = chosen || (dataTime !== null ? formatDate(dataTime, MARKET_ZONE) : '')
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
        <dd className="kc-board-date">
          <DateTimeInput
            label={t`交易日`}
            size="sm"
            date={shown}
            onDate={(date) => {
              // 没填完的不写：只在清空或填成一个完整日期时换。没选过日子时又选回最近那一天，照旧跟着最近交易日走，不钉住。
              if (date !== '' && !TRADE_DATE.test(date)) return
              const next = !chosen && date === shown ? '' : date
              if (next !== chosen) ctx.dispatch({ type: 'set', key: 'tradeDate', value: next })
            }}
          />
          {chosen ? (
            <button
              type="button"
              className="kc-board-date-clear"
              aria-label={t`交易日回到最近一个`}
              title={t({ message: '回到最近交易日', context: 'tooltip' })}
              onClick={() => ctx.dispatch({ type: 'set', key: 'tradeDate', value: '' })}
            >
              <X size={12} aria-hidden />
            </button>
          ) : null}
        </dd>
      </div>
      <div>
        <dt>{t`时刻`}</dt>
        <dd>{now === null ? '—' : formatHourMinute(now, zone)}</dd>
      </div>
    </dl>
  )
}
