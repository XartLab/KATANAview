// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { MarkCounter } from '../../ui/MarkCounter'

// 回答底下的一行（#2793，TSP H08）：这一轮里有几处像买卖指令的措辞（ReplyText 在原文上标的），点它依次定位到每一处。0 处什么都不画。
// 只是提醒人：原文不改写、不隐藏，Agent 的话照旧只是带来源的建议（产品底线）。

export function TurnAdviceNote() {
  const { t } = useLingui()
  return (
    <MarkCounter
      scope=".kc-chat-turn"
      className="kc-chat-advice"
      summary={(count) => t`这条回答里有 ${count} 处像买卖指令的措辞`}
    />
  )
}
