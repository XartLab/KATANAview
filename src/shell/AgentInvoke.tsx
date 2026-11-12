// SPDX-License-Identifier: AGPL-3.0-only
import { Popover } from '@base-ui/react/popover'
import { useLingui } from '@lingui/react/macro'
import { ArrowUp, Sparkles } from 'lucide-react'
import { useRef, useState } from 'react'
import { hotkeyKeys, keysText } from '../hotkeys/match'
import { agentReady, askAgent } from '../panels/kit/ask-agent'
import type { ShellDialog } from '../panels/kit/types'
import type { ConsoleController } from '../workspace/store'

// 全局唤起 Agent 的入口（#1762，动效第一层）：顶栏里一颗只有图标的小圆钮（用户 2026-11-12「太占排版」：名字与键位收进提示），点它或按快捷键，从胶囊处展开成一个输入框；写一句、回车，
// 对话面板打开（没有就加到焦点窗格）、新开一个会话并把这句话发出去。空着回车只打开对话面板。没连 Agent 时去「连接」里的 Agent 一栏。
// 两步走（先一颗轻的胶囊，确认要问了再展开）出自枯白啃设计的「两步式意图触发」（2026-11-11 读自用户转贴的整理稿）；
// 输入框的样子照 Claude Code 桌面版与 Codex App 的输入框（用户 2026-11-11：IDE 类的组件跟这两个对齐）：一块圆角的框，字在上，
// 右下一颗实心圆钮发送，左下一行灰字写键位。两个产品的尺寸没有实测记录，待核对；这里沿用对话面板输入框（.kc-chat-composer）已有的尺寸。
// 跟「问 Agent」（Ctrl+I，#786）的分工：那个是把面板里选中的东西带进对话、不自动发；这个是人自己打的一句话，回车就发。

export function AgentInvoke({
  controller,
  openDialog,
  open,
  onOpenChange,
}: {
  controller: ConsoleController
  openDialog: (dialog: ShellDialog) => void
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  const { t } = useLingui()
  const [text, setText] = useState('')
  const input = useRef<HTMLTextAreaElement>(null)
  const keys = hotkeyKeys('agent.invoke')
  const shortcut = keys ? keysText(keys) : ''
  const submit = () => {
    const words = text.trim()
    // 没连 Agent 时 askAgent 只打开连接窗，这句话没有交给谁：留在输入框里，连上以后再点胶囊还在，不用重打（审查意见，#1773）。
    const delivered = agentReady(controller)
    const result = askAgent(controller, openDialog, words === '' ? null : words, true)
    if (!result.ok) return
    if (delivered) setText('')
    onOpenChange(false)
  }
  return (
    <Popover.Root open={open} onOpenChange={onOpenChange}>
      <Popover.Trigger
        className="kc-invoke-capsule"
        aria-label={t`唤起 Agent`}
        title={
          shortcut
            ? t({ message: `写一句话交给 Agent（${shortcut}）`, context: 'tooltip' })
            : t({ message: '写一句话交给 Agent', context: 'tooltip' })
        }
      >
        <Sparkles aria-hidden="true" />
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Positioner className="kc-menu-positioner" side="bottom" align="end" sideOffset={6}>
          <Popover.Popup className="kc-invoke" aria-label={t`给 Agent 的一句话`} initialFocus={input}>
            <form
              className="kc-chat-composer kc-invoke-box"
              onSubmit={(event) => {
                event.preventDefault()
                submit()
              }}
            >
              <textarea
                ref={input}
                className="kc-chat-input"
                rows={1}
                value={text}
                placeholder={t`让 Agent 做点什么…`}
                aria-label={t`给 Agent 的一句话`}
                onChange={(event) => setText(event.target.value)}
                onKeyDown={(event) => {
                  // 回车发送、Shift+回车换行；输入法选字时的回车不算（跟对话面板的输入框一样）。
                  if (event.key !== 'Enter' || event.shiftKey || event.nativeEvent.isComposing) return
                  event.preventDefault()
                  submit()
                }}
              />
              <div className="kc-chat-composer-row">
                <span className="kc-chat-hint">{t`回车发送 · Shift+回车换行 · Esc 收起`}</span>
                <button type="submit" className="kc-chat-send" aria-label={t`发送`}>
                  <ArrowUp aria-hidden="true" />
                </button>
              </div>
            </form>
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  )
}
