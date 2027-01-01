// SPDX-License-Identifier: AGPL-3.0-only
import { useEffect, useState } from 'react'
import { scheduleAnimationFrame } from '../../time/ui-clock'

/** 模拟账户的起始权益，从 0 滚上去。 */
export function Equity({ amount }: { amount: number }) {
  const [value, setValue] = useState(0)
  useEffect(() => {
    let cancel = () => {}
    let start = 0
    const tick = (now: number) => {
      start ||= now
      const t = Math.min((now - start) / 700, 1)
      setValue(Math.round(amount * (1 - (1 - t) ** 3)))
      if (t < 1) cancel = scheduleAnimationFrame(tick)
    }
    cancel = scheduleAnimationFrame(tick)
    return () => cancel()
  }, [amount])
  return <small className="kc-onb-equity">{value.toLocaleString('en-US')} USDT</small>
}
