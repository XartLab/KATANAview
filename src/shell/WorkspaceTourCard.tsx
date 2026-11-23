// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { Button } from '../ui/Button'
import { TOUR_STEPS } from './workspace-tour'

// 工作区教程（#2290）一步的卡片：第几步、标题、几句要点，底下「跳过」「上一步」「下一步」（最后一步是「完成」）。
// 位置、高亮与关闭由 WorkspaceTour 管；这里只画内容，键盘焦点初始落在「下一步」（WorkspaceTour 的 onOpenAutoFocus 找 .kc-tour-next）。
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
      <p className="kc-tour-count">{t`第 ${position} 步，共 ${count} 步`}</p>
      <h2 className="kc-tour-title">{i18n._(current.title)}</h2>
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
