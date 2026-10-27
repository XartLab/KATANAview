// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import type { ReactNode, Ref } from 'react'
import { Button } from './Button'
import { Led } from './Led'
import type { LoadingPhase } from './loading-gate'
import { LoadingSkeleton } from './LoadingSkeleton'

/**
 * 「在等」这一块长什么样（#1234，states.md 加载态与错误态），按所处的一段画：
 * - loading / slow：顶部 caption，LED on（橙、不呼吸）+「加载 <内容> · <来源>」，2s 起改说「仍在加载 · <来源>」；
 * - timeout：琥珀条，LED warn +「点重试 · <来源> 10 秒无回应」+ 重试按钮，骨架留着、变淡；
 * - 没到 500ms（phase 为 null）：什么也不画（撑满时留一个空的行区给 LoadingWait 去量高度）。
 * 只管画，计时与量高度在 LoadingWait；错误文案每句不超过 12 字，先说怎么办。
 */
export function LoadingView({
  phase,
  label,
  what,
  source,
  rows,
  measured,
  fill,
  header,
  areaRef,
  onRetry,
}: {
  phase: LoadingPhase | null
  label?: string
  what?: string
  source?: string | null
  /** 骨架画几行。 */
  rows: number
  /** 行数是量出来的（撑满面板主体）：每行占一个表格行高。 */
  measured: boolean
  fill: boolean
  header?: ReactNode
  areaRef?: Ref<HTMLDivElement>
  onRetry?: () => void
}) {
  const { t } = useLingui()
  if (phase === null && !fill) return null
  const name = what ?? t`内容`
  return (
    <div className={`k-loading-wait${fill ? ' is-fill' : ''}${phase === 'timeout' ? ' is-timeout' : ''}`}>
      {phase === 'timeout' ? (
        <div className="k-loading-bar">
          <Led state="warn" label={t`没有回应`} />
          <span className="k-loading-text">{source ? t`点重试 · ${source} 10 秒无回应` : t`点重试 · 10 秒无回应`}</span>
          {onRetry && (
            <Button size="sm" onClick={onRetry}>
              {t`重试`}
            </Button>
          )}
        </div>
      ) : (
        phase !== null && (
          <div className="k-loading-caption">
            <Led small state="on" label={t`加载中`} />
            <span className="k-loading-text">
              {phase === 'slow'
                ? source
                  ? t`仍在加载 · ${source}`
                  : t`仍在加载`
                : source
                  ? t`加载 ${name} · ${source}`
                  : t`加载 ${name}`}
            </span>
          </div>
        )
      )}
      {phase !== null && header}
      <div className="k-loading-area" ref={areaRef}>
        {phase !== null && <LoadingSkeleton label={label} lines={rows} rows={measured} />}
      </div>
    </div>
  )
}
