// SPDX-License-Identifier: AGPL-3.0-only
import type { ReactNode } from 'react'
import { StaleNote } from '../../ui/StaleNote'
import { sentenceReasons, type HeadlineSegment } from '../headline'
import { useGroupReasons } from './reason-group'
import { ReasonLine } from './ReasonGroup'

/** 结论句：一句话放在工具最上面，比正文大一档；算出来的数用读数的字体，按正负或指定的语义色上色。cite：句末的来源角标。 */
export function HeadlineView({ segments, cite }: { segments: readonly HeadlineSegment[]; cite?: ReactNode }) {
  // 句子里有数来自停住的表：句子下面写一行停在什么时候和原因（多个取第一个）。
  const stale = segments.find((segment) => segment.stale)?.stale
  // 有数取不到：数的位置是「—」，句子下面写一行原因，同一条只写一次（#2863）；在一排读数里交给这一排写（reason-group.ts）。
  const reasons = sentenceReasons(segments)
  const grouped = useGroupReasons(reasons)
  return (
    <>
      <p className="kc-an-headline">
        {segments.map((segment, i) =>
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
        )}
        {cite}
      </p>
      {!grouped && <ReasonLine reasons={reasons} />}
      {stale && <StaleNote className="is-inline" at={stale.at} reason={stale.reason} />}
    </>
  )
}
