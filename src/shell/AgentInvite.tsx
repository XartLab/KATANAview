// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { Check, Copy, LoaderCircle } from 'lucide-react'
import { useEffect, useState } from 'react'
import { agentInvite } from '../connections/connection-view'
import { IconButton } from '../ui/IconButton'

// 「连接你的 Agent」：一句可复制的话 + 等待状态。照 OpenMarket 的「连接智能体」弹窗（用户给的截图，2026-10-18 读）：
// 说明一行、一个带复制钮的指令框、「正在等待你的智能体」。复制出去的只有一句指路的话，怎么连写在应用提供的 /llms.txt 里（public/llms.txt）。
// fresh 是这扇窗开着期间新连上来的 Agent（有就把等待换成「已连上」）。

type Copied = 'idle' | 'done' | 'failed'

const pageAddress = (): string => (window.location.origin === 'null' ? window.location.href : window.location.origin)

export function AgentInvite({ fresh, address }: { fresh: string | null; address?: string }) {
  const { t } = useLingui()
  const text = agentInvite(address ?? pageAddress())
  const [copied, setCopied] = useState<Copied>('idle')
  useEffect(() => {
    if (copied === 'idle') return
    const timer = setTimeout(() => setCopied('idle'), 2400)
    return () => clearTimeout(timer)
  }, [copied])
  const copy = () => {
    // 不在安全上下文里（或浏览器不让写剪贴板）时没有 navigator.clipboard：如实说没复制上，文字本身点一下全选，能手动复制。
    const write = navigator.clipboard?.writeText(text)
    if (!write) return setCopied('failed')
    write.then(
      () => setCopied('done'),
      () => setCopied('failed'),
    )
  }
  return (
    <section className="kc-invite" aria-label={t`连接你的 Agent`}>
      <p className="kc-invite-lead">
        {t({
          message: '把这句话发给你的 Agent（它得能在浏览器里运行脚本，比如 Claude Code、Codex、Cursor）。',
          context: 'tooltip',
        })}
      </p>
      <div className="kc-invite-box">
        <p className="kc-invite-text">{text}</p>
        <IconButton label={copied === 'done' ? t`已复制` : t`复制这句话`} onClick={copy}>
          {copied === 'done' ? <Check aria-hidden="true" /> : <Copy aria-hidden="true" />}
        </IconButton>
      </div>
      <p className="kc-invite-wait" role="status">
        {fresh !== null ? (
          <>
            <Check aria-hidden="true" />
            {t`${fresh} 已连上，在下面设置它的权限`}
          </>
        ) : (
          <>
            <LoaderCircle className="kc-spin" aria-hidden="true" />
            {t`正在等待你的 Agent`}
          </>
        )}
        {copied === 'failed' && (
          <span className="kc-invite-warn">
            {t({ message: '没复制上，点一下上面的文字全选后手动复制', context: 'tooltip' })}
          </span>
        )}
      </p>
      <p className="k-help">
        {t({ message: 'Agent 只能给建议，或提交等你确认的操作，不能自己下单。', context: 'tooltip' })}
      </p>
    </section>
  )
}
