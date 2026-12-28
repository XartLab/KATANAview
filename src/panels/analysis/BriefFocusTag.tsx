// SPDX-License-Identifier: AGPL-3.0-only
import { Tag } from '@katana-ui/react'
import { useLingui } from '@lingui/react/macro'

// 稿头的关注方向（#3014）：一行，「关注」两个小字 + 一枚标签；很长时标签截断，悬停看全文（title 写全文）。

export function BriefFocusTag({ focus }: { focus: string }) {
  const { t } = useLingui()
  return (
    <p className="kc-brief-focus" aria-label={t`关注方向：${focus}`}>
      <span className="kc-brief-focus-label" aria-hidden="true">
        {t`关注`}
      </span>
      <Tag className="kc-brief-focus-tag" title={focus} aria-hidden="true">
        {focus}
      </Tag>
    </p>
  )
}
