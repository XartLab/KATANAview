// SPDX-License-Identifier: AGPL-3.0-only
import { EstimateBadge } from '@katana-ui/react/blocks'
import { useLingui } from '@lingui/react/macro'
import { useState } from 'react'
import { now as clockNow } from '../../connections/clock'
import { useNow } from '../../ui/use-now'
import { intradayMark } from './account-strip'
import { usePrices } from './use-ledger'

// A 股模拟盘的权益、浮动盈亏「估」还是「定版」（#3044，TSP P12）：盘中标「估」并写按哪一刻（北京时间）收到的价，悬停写停牌与缺价怎么算、
// 定版值去哪看；收盘定版（15:05）以后写「定版 MM-DD」。账户条（AccountStrip）与账户面板的权益读数下面都用它。
// 小标记是 KatanaUI 的 EstimateBadge（warn 描边），颜色只用 token。

export function IntradayMark({
  instruments,
  detail = false,
}: {
  instruments: readonly string[]
  /** 多写半句（账户面板的权益读数下面有地方）：「按 HH:MM:SS 的最新价，15:05 收盘定版」。 */
  detail?: boolean
}) {
  const { t, i18n } = useLingui()
  const prices = usePrices(instruments)
  // 每次价变记下这一刻：「按哪一刻的价」写的就是它
  const [priced, setPriced] = useState(() => ({ prices, at: clockNow() }))
  if (priced.prices !== prices) setPriced({ prices, at: clockNow() })
  // 估还是定版跟着时钟走（15:05 一过几秒内换）；价刚变的那一刻也算「现在」
  const now = useNow(5_000, clockNow)
  const mark = intradayMark(Math.max(now, priced.at))
  if (mark.kind === 'settled')
    return (
      <span
        className="kc-lt-estimate"
        title={t`收盘后按收盘价算，跟 ${mark.day} 15:05 的定版点同一个价；净值页里是定版值。`}
      >
        {detail ? t`${mark.day} 15:05 已定版，按收盘价` : t`定版 ${mark.day.slice(5)}`}
      </span>
    )
  const clock = new Intl.DateTimeFormat(i18n.locale, {
    timeZone: 'Asia/Shanghai',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  }).format(priced.at)
  const missing = instruments.filter((ref) => !prices.has(ref))
  return (
    <span
      className="kc-lt-estimate"
      title={[
        t`盘中估算：按 ${clock}（北京时间）收到的最新价算持仓市值与浮动盈亏；停牌的票没有新成交，最新价停在它最近一个交易日的收盘。`,
        missing.length > 0 ? t`没有最新价、没算进去的：${missing.join('、')}。` : '',
        t`每个交易日 15:05 收盘定版，定版值与估算的差见交易日志的净值页。`,
      ]
        .filter(Boolean)
        .join('')}
    >
      <EstimateBadge label={t`估`} />
      {detail ? t`按 ${clock} 的最新价，15:05 收盘定版` : clock}
    </span>
  )
}
