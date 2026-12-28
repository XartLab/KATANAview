// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'

// 新旧对比的增删标记（#3009）：新出现的写「新」，消失的写「消失」。颜色用发散色（--div-pos-safe / --div-neg-safe，同 DefinitionDiff 的增删），
// 不用涨跌色：这里说的是有没有，不是涨跌。通用件，应搬到 KatanaUI，这一单来不及发版，先放这里。

export function DiffMark({ kind }: { kind: 'added' | 'removed' }) {
  const { t } = useLingui()
  return (
    <span
      className={`k-diffmark is-${kind}`}
      title={kind === 'added' ? t`旧的那份里没有这一条` : t`新的那份里没有这一条`}
    >
      {kind === 'added' ? t`新` : t`消失`}
    </span>
  )
}
