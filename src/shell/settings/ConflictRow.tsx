// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { Segmented } from '../../ui/Segmented'
import type { Choice } from '../../workspace/backup/import-plan'

// 一条同名项（#2925，冲突逐条定沿用 #2780）：左边是导入的那一条与本机那一条的说明，右边选「保留本机 / 用导入的 / 都留」。
// 只能有一份的（偏好的一组、保险箱里的一个名字）没有「都留」；不能换的写原因（悬停）。

export function ConflictRow({
  label,
  detail,
  existingDetail,
  choice,
  onChoice,
  single = false,
  replaceBlocked,
  replaceText,
}: {
  label: string
  detail: string
  existingDetail: string
  choice: Choice
  onChoice: (choice: Choice) => void
  single?: boolean
  replaceBlocked?: string
  /** 「用导入的」按这一类的意思改叫什么（台账是追加到本机账户）。 */
  replaceText?: string
}) {
  const { t } = useLingui()
  const note = [detail, existingDetail && existingDetail !== detail ? t`本机：${existingDetail}` : '']
    .filter(Boolean)
    .join(' · ')
  const options: [string, string][] = [
    ['keep', t`保留本机`],
    ['replace', replaceText ?? t`用导入的`],
  ]
  if (!single) options.push(['both', t`都留`])
  return (
    <div className="kc-bk-row is-conflict" data-choice={choice}>
      <span className="kc-bk-row-label">
        <span title={label}>{label}</span>
        {note && <small title={note}>{note}</small>}
      </span>
      <Segmented
        size="sm"
        label={t`「${label}」怎么处理`}
        value={choice}
        onValue={(value) => onChoice(value as Choice)}
        options={options}
        disabled={replaceBlocked ? { replace: replaceBlocked } : undefined}
      />
    </div>
  )
}
