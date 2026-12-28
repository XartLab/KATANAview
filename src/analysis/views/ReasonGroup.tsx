// SPDX-License-Identifier: AGPL-3.0-only
import { Fragment, useState, useSyncExternalStore, type ReactNode } from 'react'
import { StaleNote } from '../../ui/StaleNote'
import type { Stale } from '../format'
import { createReasonSink, ReasonGroupContext, StaleGroupContext, useGroupStale } from './reason-group'

/** 一组读数：组里的件把取不到的原因、停住的说明交上来（reason-group.ts），这一组下面各写一行，同一条只写一次。 */
export function ReasonGroup({ children }: { children: ReactNode }) {
  const [sink] = useState(createReasonSink)
  const [staleSink] = useState(createReasonSink)
  const reasons = useSyncExternalStore(sink.subscribe, sink.reasons, sink.reasons)
  const stales = useSyncExternalStore(staleSink.subscribe, staleSink.reasons, staleSink.reasons)
  return (
    <>
      <ReasonGroupContext value={sink}>
        <StaleGroupContext value={staleSink}>{children}</StaleGroupContext>
      </ReasonGroupContext>
      <ReasonLine reasons={reasons} />
      {stales.length > 0 && (
        // 一排里几条停住的说明放在一个块里：看板报头只有一行的地方接成一行（board.css）。
        <div className="kc-an-stale-group">
          {stales.map((key) => {
            const stale = JSON.parse(key) as Stale
            return <StaleNote key={key} className="is-inline" at={stale.at} reason={stale.reason} />
          })}
        </div>
      )}
    </>
  )
}

/** 一个件的停住说明：在一组读数里交给组写，单放时自己写在数下面。 */
export function StaleLine({ stale }: { stale: Stale | undefined }) {
  const grouped = useGroupStale(stale)
  if (!stale || grouped) return null
  return <StaleNote className="is-inline" at={stale.at} reason={stale.reason} />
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
        <span key={reason}>
          <ReasonPhrase text={reason} />
        </span>
      ))}
    </span>
  )
}

/**
 * 一段不超过这么宽的整段换行（#2869），按半角字计：中文、全角标点算 2，其余算 1。28 个半角是 14 个汉字，
 * 读数字号 12px 下约 168px，放得进最窄的 210px 格子（去掉格子内边距和续行缩进一个字，约 180px）；
 * 更长的一段照常在字间折，不然它前后各空出半行。
 */
const KEEP_WHOLE = 28
const width = (text: string) => text.length + (text.match(/[\u2e80-\uffef]/g)?.length ?? 0)

/**
 * 一条原因的字，按标点切成几段（标点留在段尾）：短的一段（表名、「上游超时，」「60 秒后重试」）整段换到下一行，
 * 不在字间拆开（中文默认任意两字之间都能折，窄格子里会折成「…60 秒后重」/「试」，#2869）；长的一段照常折。
 * 英文的冒号、逗号后面要跟空格才算分段，「14:32」这样的时刻不拆。
 */
export function ReasonPhrase({ text }: { text: string }) {
  return text.split(/(?<=[，：；、]|[,:;](?=\s))/).map((piece, index) => {
    const [, space, clause] = /^(\s*)([\s\S]*)$/.exec(piece)!
    return (
      <Fragment key={index}>
        {space}
        {width(clause) <= KEEP_WHOLE ? <span className="kc-an-reason-clause">{clause}</span> : clause}
      </Fragment>
    )
  })
}
