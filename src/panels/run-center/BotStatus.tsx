// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import type { BotState } from '../../connections/service/monitor'
import { Led } from '../../ui/Led'
import { useNow } from '../../ui/use-now'

// 企业微信智能机器人长连接的状态（#3104）：组件卡 StatusLED 加一句人话。灯只表达真实状态：已连上亮绿、连接中与重连中亮黄、
// 凭证不对与被挤下线亮红、停用不亮。重连中的「多少秒后」每秒走一格（useNow 只让这一小件重画）。

const TONE = {
  online: 'ok',
  connecting: 'warn',
  retrying: 'warn',
  auth: 'danger',
  kicked: 'danger',
  stopped: 'off',
} as const

/** short：渠道列表那一行里用的短说法（行窄，长句会挤成两行）；完整的一句在添加表单里。 */
export function BotStatus({ state, short = false }: { state: BotState; short?: boolean }) {
  const { t } = useLingui()
  const now = useNow(1000)
  const text = (() => {
    switch (state.kind) {
      case 'connecting':
        return t`连接中…`
      case 'online':
        return t`已连上`
      case 'auth':
        if (short) return t`凭证不对`
        return state.code === null
          ? t`凭证不对：BotID 或 Secret 有误`
          : t`凭证不对：BotID 或 Secret 有误（errcode ${state.code}）`
      case 'kicked':
        if (short) return t`被别处挤下线（不自动抢回）`
        return t`被别处的连接挤下线了：同一个机器人只能连一处，不会自动抢回`
      case 'retrying': {
        const seconds = Math.max(0, Math.ceil((state.next - now) / 1000))
        return short
          ? t`重连中（第 ${state.attempt} 次，${seconds} 秒后）`
          : t`连接断了，重连中（第 ${state.attempt} 次，${seconds} 秒后）`
      }
      case 'stopped':
        return t`已停用`
    }
  })()
  return (
    <span className="kc-bot-status" data-state={state.kind}>
      <Led small tone={TONE[state.kind]} label={text} />
      <span>{text}</span>
    </span>
  )
}
