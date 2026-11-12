// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { useEffect, useState } from 'react'
import { BOARD_GROUPS, BUILT_IN_BOARDS } from '../../analysis/board'
import { formatDate, formatHourMinute } from '../../time/format'
import { useDisplayZone } from '../../time/use-display-zone'
import { TRADE_DATE } from './trade-date'

// 看板的文头（#1801，工业文档的终端方言，docs/design/board-visual-language.md）：左边是发文机构「KATANA 交易台」、
// 这张单属于哪一组（盘前准备、盘中盯盘……）、反白的单名；右边是单号（内置看板的编号）、交易日与时刻。
// 每一项都是真的：单号就是模板编号；交易日是联动组选的那一天，没选时是各格取到的 A 股数据描述的那一天（数据集的 asOf，
// 按上海时区折成日期：A 股的交易日是上海的日子），都没有写「—」；时刻按全局显示时区（决策记录 0023）。

/** A 股的交易日按上海的日子算。 */
const MARKET_ZONE = 'Asia/Shanghai'

/** 时刻每 15 秒对一次：文头只写到分钟，不必每秒重画。 */
const CLOCK_MS = 15_000

export function BoardHead({
  preset,
  tradeDate,
  dataTime,
}: {
  preset?: string
  tradeDate: string
  /** 各格取到的 A 股数据描述的最晚时刻（毫秒）；没有是 null。 */
  dataTime: number | null
}) {
  const { t } = useLingui()
  const zone = useDisplayZone()
  // 不在渲染里取时间：挂上之后由 effect 写进 state，之后按间隔更新。
  const [now, setNow] = useState<number | null>(null)
  useEffect(() => {
    const tick = () => setNow(Date.now())
    tick()
    const timer = setInterval(tick, CLOCK_MS)
    return () => clearInterval(timer)
  }, [])
  const built = BUILT_IN_BOARDS.find((item) => item.id === preset)
  const group = built ? BOARD_GROUPS.find((item) => item.id === built.group)?.name() : undefined
  return (
    <header className="kc-board-head">
      <span className="kc-board-mark" aria-hidden="true" />
      <b className="kc-board-org">{t`KATANA 交易台`}</b>
      {group ? <span className="kc-board-dept">{group}</span> : null}
      {built ? <span className="kc-board-title">{built.name}</span> : null}
      <dl className="kc-board-fields">
        {preset ? (
          <div className="kc-board-field-code">
            <dt>{t`单号`}</dt>
            <dd>{preset.toUpperCase()}</dd>
          </div>
        ) : null}
        <div>
          <dt>{t`交易日`}</dt>
          <dd>
            {TRADE_DATE.test(tradeDate) ? tradeDate : dataTime !== null ? formatDate(dataTime, MARKET_ZONE) : '—'}
          </dd>
        </div>
        <div>
          <dt>{t`时刻`}</dt>
          <dd>{now === null ? '—' : formatHourMinute(now, zone)}</dd>
        </div>
      </dl>
    </header>
  )
}
