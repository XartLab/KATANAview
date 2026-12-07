// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { ArrowRight } from 'lucide-react'
import { Segmented } from '../ui/Segmented'
import type { Choice } from '../workspace/backup/import-plan'

// 一条同名冲突（#2777）：左边是导入的那一条，右边是本机现有的那一条，最右三选一「保留现有 / 换成导入的 / 两个都留」。
// 通用的视觉件（逐条冲突选择行），这一轮先放应用内，之后搬到 KatanaUI（PR 正文「应搬到 KatanaUI 的件」）。

export function ConflictRow({
  label,
  detail,
  existingLabel,
  existingDetail,
  choice,
  onChoice,
  replaceBlocked,
  replaceText,
}: {
  label: string
  detail: string
  existingLabel: string
  existingDetail: string
  choice: Choice
  onChoice: (choice: Choice) => void
  /** 不能「换成导入的」时写为什么（悬停显示）。 */
  replaceBlocked?: string
  /** 「换成导入的」按这一类的意思改叫什么（台账是追加到现有账户）。 */
  replaceText?: string
}) {
  const { t } = useLingui()
  return (
    <li className="kc-bk-conflict" data-choice={choice}>
      <span className="kc-bk-side is-incoming">
        <small>{t`导入的`}</small>
        <b title={label}>{label}</b>
        <span title={detail}>{detail}</span>
      </span>
      <ArrowRight aria-hidden size={14} className="kc-bk-arrow" />
      <span className="kc-bk-side is-local">
        <small>{t`本机的`}</small>
        <b title={existingLabel}>{existingLabel}</b>
        <span title={existingDetail}>{existingDetail}</span>
      </span>
      <Segmented
        size="sm"
        label={t`「${label}」怎么处理`}
        value={choice}
        onValue={(value) => onChoice(value as Choice)}
        options={[
          ['keep', t`保留现有`],
          ['replace', replaceText ?? t`换成导入的`],
          ['both', t`两个都留`],
        ]}
        disabled={replaceBlocked ? { replace: replaceBlocked } : undefined}
      />
    </li>
  )
}
