// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import type { BotChat } from '../../connections/service/monitor'
import { formatMonthDayMinute } from '../../time/format'
import { useDisplayZone } from '../../time/use-display-zone'
import { Checkbox } from '../../ui/Checkbox'

// 智能机器人记下的会话（#3104）：一行一个，勾上的收提醒。单聊写对方的账号（userid），群写群编号（企业微信的回调里没有群名）；
// 右边是最近一次有动静的时刻，按最近在前。编号用等宽字，长编号在格里截断、悬停看全。

export function BotChats({
  chats,
  picked,
  onPick,
  disabled,
}: {
  chats: readonly BotChat[]
  picked: readonly string[]
  onPick: (next: string[]) => void
  disabled?: boolean
}) {
  const { t } = useLingui()
  useDisplayZone()
  const toggle = (id: string, on: boolean) =>
    onPick(on ? [...picked.filter((item) => item !== id), id] : picked.filter((item) => item !== id))
  return (
    <ul className="kc-bot-chats" aria-label={t`会话`}>
      {chats.map((chat) => {
        const name = chat.type === 'group' ? t`群 ${chat.id}` : t`单聊 ${chat.id}`
        return (
          <li key={chat.id} className="kc-bot-chat" data-picked={picked.includes(chat.id)}>
            <Checkbox
              checked={picked.includes(chat.id)}
              onChange={(on) => toggle(chat.id, on)}
              label={name}
              {...(disabled ? { disabled } : {})}
            />
            <span className="kc-bot-chat-kind">{chat.type === 'group' ? t`群` : t`单聊`}</span>
            <code className="kc-bot-chat-id" title={chat.id}>
              {chat.id}
            </code>
            <time className="kc-bot-chat-at">{t`最近 ${formatMonthDayMinute(chat.at)}`}</time>
          </li>
        )
      })}
    </ul>
  )
}
