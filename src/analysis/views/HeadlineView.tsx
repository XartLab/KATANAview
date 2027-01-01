// SPDX-License-Identifier: AGPL-3.0-only
import type { ReactNode } from 'react'
import { sentenceReasons, type HeadlineSegment } from '../headline'
import { useGroupReasons } from './reason-group'
import { ReasonLine, StaleLine } from './ReasonGroup'

/** 结论句：一句话放在工具最上面，比正文大一档；算出来的数用读数的字体，按正负或指定的语义色上色。cite：句末的来源角标。 */
/** 纯分隔符的文本片段（如「 / 」），多值并列缺数时保留「— / —」；带单位或句式的整句在全缺数时收成一个「—」，不留「— 板」半句话。 */
const SEPARATOR_ONLY = /^[\s/·\-–—|,:：]+$/

export function HeadlineView({ segments, cite }: { segments: readonly HeadlineSegment[]; cite?: ReactNode }) {
  // 句子里有数来自停住的表：句子下面写一行停在什么时候和原因（多个取第一个）。
  const stale = segments.find((segment) => segment.stale)?.stale
  // 有数取不到：数的位置是「—」，句子下面写一行原因，同一条只写一次（#2863）；在一排读数里交给这一排写（reason-group.ts）。
  const reasons = sentenceReasons(segments)
  const grouped = useGroupReasons(reasons)
  const values = segments.filter((segment) => segment.value)
  const allEmpty = values.length > 0 && values.every((segment) => segment.unavailable || segment.text === '—')
  const collapse = allEmpty && segments.some((segment) => !segment.value && !SEPARATOR_ONLY.test(segment.text))
  const anyUnavailable = values.some((segment) => segment.unavailable)
  return (
    <>
      <p className="kc-an-headline">
        {collapse ? (
          <span className={`kc-an-headline-value${anyUnavailable ? ' is-unavailable' : ''}`}>—</span>
        ) : (
          segments.map((segment, i) =>
            segment.value ? (
              <span
                key={i}
                className={`kc-an-headline-value${segment.tone ? ` is-${segment.tone}` : ''}${segment.unavailable ? ' is-unavailable' : ''}`}
              >
                {segment.text}
              </span>
            ) : (
              segment.text
            ),
          )
        )}
        {cite}
      </p>
      {!grouped && <ReasonLine reasons={reasons} />}
      <StaleLine stale={stale} />
    </>
  )
}
