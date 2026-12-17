// SPDX-License-Identifier: AGPL-3.0-only
import { useState, useSyncExternalStore, type ReactNode } from 'react'
import { createReasonSink, ReasonGroupContext } from './reason-group'

/** 一组读数：组里的件把取不到的原因交上来（reason-group.ts），这一组下面写一行，同一条只写一次。 */
export function ReasonGroup({ children }: { children: ReactNode }) {
  const [sink] = useState(createReasonSink)
  const reasons = useSyncExternalStore(sink.subscribe, sink.reasons, sink.reasons)
  return (
    <>
      <ReasonGroupContext value={sink}>{children}</ReasonGroupContext>
      <ReasonLine reasons={reasons} />
    </>
  )
}

/**
 * 取不到的原因那一行（结论句、读数卡、一组读数共用）：几条原因并排，窄了换行。title 是全文，
 * 看板报头里这一行只给一行高、超出用省略号，悬停看全文。
 */
export function ReasonLine({ reasons }: { reasons: readonly string[] }) {
  if (reasons.length === 0) return null
  return (
    // span（样式里是块级的 flex）：读数卡把它放进卡脚的 <span> 里，<p> 放不进去。
    <span className="kc-an-headline-reason" role="status" title={reasons.join('\n')}>
      {reasons.map((reason) => (
        <span key={reason}>{reason}</span>
      ))}
    </span>
  )
}
