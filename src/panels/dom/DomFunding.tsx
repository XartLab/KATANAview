// SPDX-License-Identifier: AGPL-3.0-only
import { t } from '@lingui/core/macro'
import { useLingui } from '@lingui/react'
import { CRYPTO_FUNDING } from '@katanaview/market/wire/crypto'
import { useEffect, useState } from 'react'
import { serviceSources } from '../../connections/sources/service-sources'
import { countdownText, fundingText, upcomingFunding, type Funding } from './dom-funding'

// 盘口梯旁的资金费率与下次结算倒计时（#1995 M5）。只有永续有；数据源取不到（现货、没连、上游报错）就整条不出现，不写假数字。
// 费率每 10 秒问一次（数据集声明的刷新间隔，两家交易所当前这一期每几秒才变一次），倒计时每秒走一格，用数据源的时钟（测试车道拨的时间也走它）。

/** 向数据集取这一期的间隔：同 crypto.funding 在能力声明里写的刷新间隔（10 秒）。 */
export const FUNDING_POLL_MS = 10_000

export function DomFunding({ source, symbol, now }: { source: string; symbol: string; now: () => number }) {
  useLingui()
  const [funding, setFunding] = useState<Funding | null>(null)
  const [at, setAt] = useState(now)
  useEffect(() => {
    const query = serviceSources.query(source)
    if (!query || !symbol.includes('-PERP.')) return
    const abort = new AbortController()
    let live = true
    const poll = () =>
      query(CRYPTO_FUNDING.id, { symbol, upcomingOnly: true }, abort.signal).then(
        (table) => live && setFunding(upcomingFunding(table)),
        // 取不到：保留上一次的会过时，清掉；下一轮再试。
        () => live && setFunding(null),
      )
    void poll()
    const timer = setInterval(() => void poll(), FUNDING_POLL_MS)
    return () => {
      live = false
      abort.abort()
      clearInterval(timer)
    }
  }, [source, symbol])
  useEffect(() => {
    const timer = setInterval(() => setAt(now()), 1000)
    return () => clearInterval(timer)
  }, [now])
  if (!funding) return null
  const left = countdownText(funding.next, at)
  return (
    <div
      className="kc-dom-funding"
      title={t({ message: '永续当前这一期的资金费率，和距下次结算的时间', context: 'tooltip' })}
    >
      <span className="kc-dom-funding-label">{t`资金费率`}</span>
      <span className={`kc-dom-funding-rate${funding.rate < 0 ? ' is-negative' : ''}`}>
        {fundingText(funding.rate)}
      </span>
      <span className="kc-dom-funding-next">{left === null ? t`结算中` : t`距结算 ${left}`}</span>
    </div>
  )
}
