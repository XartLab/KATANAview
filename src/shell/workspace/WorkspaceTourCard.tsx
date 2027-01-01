// SPDX-License-Identifier: AGPL-3.0-only
import { SignalMotion } from '@katana-ui/react'
import { useLingui } from '@lingui/react/macro'
import { Button } from '../../ui/Button'
import { TOUR_STEPS } from './workspace-tour'

// 工作区教程（#2290）一步的卡片：第几步、标题、几句要点，底下「跳过」「上一步」「下一步」（最后一步是「完成」）。
// 位置、高亮、焦点与关闭由 WorkspaceTour 管；这里只画内容。焦点进卡片时落在「下一步」（WorkspaceTour 找 .kc-tour-next）。
export function WorkspaceTourCard({
  step,
  onBack,
  onNext,
  onSkip,
}: {
  /** 第几步，从 0 起。 */
  step: number
  onBack: () => void
  /** 最后一步上是「完成」。 */
  onNext: () => void
  onSkip: () => void
}) {
  const { i18n, t } = useLingui()
  const current = TOUR_STEPS[step]
  if (!current) return null
  const last = step === TOUR_STEPS.length - 1
  const count = TOUR_STEPS.length
  const position = step + 1
  return (
    <div className="kc-tour">
      {/* 换步时读屏念出第几步与标题：焦点一直在「下一步」上，按钮名字不变，不通告就听不出换了（WAI-ARIA live region，polite 不打断）。 */}
      <div className="kc-tour-heading">
        <div aria-live="polite" aria-atomic="true">
          <p className="kc-tour-count">{t`第 ${position} 步，共 ${count} 步`}</p>
          <h2 className="kc-tour-title">{i18n._(current.title)}</h2>
        </div>
        <SignalMotion variant={current.signal} />
      </div>
      <ul className="kc-tour-points">
        {current.points.map((point) => (
          <li key={point.id}>{i18n._(point)}</li>
        ))}
      </ul>
      <div className="kc-tour-actions">
        {!last && (
          <Button variant="link" size="sm" onClick={onSkip}>
            {t`跳过`}
          </Button>
        )}
        <Button size="sm" onClick={onBack} disabled={step === 0}>
          {t`上一步`}
        </Button>
        <Button variant="primary" size="sm" className="kc-tour-next" onClick={onNext}>
          {last ? t`完成` : t`下一步`}
        </Button>
      </div>
    </div>
  )
}
