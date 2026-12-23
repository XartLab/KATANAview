// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { FOCUS_MAX } from '../../analysis/brief/focus'
import { RecentInput } from '../../ui/RecentInput'
import { forgetFocus, useRecentFocus } from './recent-focus'

// 稿件格「让 Agent 写」前的「特别关注的方向」（#3014）：一行、可选、可清除，下面一排最近用过的（三格共用，存在浏览器本地）。
// 发出请求时由格子把这次的方向记进「最近」（BriefTile 的 ask），这里只管填与删。

export function FocusField({ value, onChange }: { value: string; onChange: (value: string) => void }) {
  const { t } = useLingui()
  const recent = useRecentFocus()
  return (
    <RecentInput
      className="kc-brief-focus-field"
      value={value}
      onChange={onChange}
      recent={recent}
      onForget={forgetFocus}
      maxLength={FOCUS_MAX}
      placeholder={t`可不填，如「半导体能否持续」「量能是否放大」`}
      labels={{
        label: t`特别关注`,
        clear: t`清除关注方向`,
        recent: t`最近`,
        forget: (item) => t`从最近里去掉「${item}」`,
        use: (item) => t`用「${item}」`,
      }}
    />
  )
}
