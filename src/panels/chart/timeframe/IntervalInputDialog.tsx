// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import type { FocusEvent } from 'react'
import { ConsoleDialog } from '../../../ui/ConsoleDialog'
import { TextInput } from '../../../ui/TextInput'
import { parseIntervalInput } from './interval-input'

// 「改周期」小框（#225 PR 4，对齐表 TradingView 6.12）：图上第一个键是数字或逗号时打开，数字预填在框里、光标在末尾，
// 接着敲；合法才能回车，不合法就地写原因；回车切过去并关，Esc 关而不改。
// 外观：TradingView 的 Change Interval 小框具体长相与位置没有实测记录（待用户对照核对），这里先做成居中的一个输入框加一行说明。
// 说明那一行的写法「回车切到 7 分钟」是我们自己定的（TradingView 的文案没读到）。

export function IntervalInputDialog({
  text,
  onText,
  onSubmit,
  opener,
  open,
  onClose,
}: {
  /** 框里的字：打开时是敲的第一个键（逗号开的是空框），由 useIntervalInput 管。 */
  text: string
  onText: (text: string) => void
  /** 回车：合法就切过去并关，不合法什么也不做。 */
  onSubmit: () => void
  /** 敲键的那个元素（图）；关上以后焦点还给它，Alt+数字、方向键接着管用。 */
  opener: HTMLElement | null
  open: boolean
  onClose: () => void
}) {
  const { t } = useLingui()
  const parsed = parseIntervalInput(text)
  const empty = text.trim() === ''

  return (
    <ConsoleDialog
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose()
      }}
      title={t`改周期`}
      description={t({
        message: '输入周期后回车切过去：数字是分钟，可以加单位 s 秒、m 分、h 时、d 日、w 周、M 月；Esc 取消。',
        context: 'tooltip',
      })}
      width={320}
      finalFocus={() => opener}
    >
      <form
        className="k-dlg-body kc-tf-form"
        onSubmit={(event) => {
          event.preventDefault()
          onSubmit()
        }}
      >
        <TextInput
          aria-label={t`周期`}
          aria-invalid={!empty && !parsed.ok}
          autoFocus
          autoComplete="off"
          spellCheck={false}
          value={text}
          onChange={(event) => onText(event.target.value)}
          onFocus={putCaretAtEnd}
        />
        <p className={`kc-tf-form-message${!empty && !parsed.ok ? ' is-bad' : ''}`} role="status">
          {parsed.ok ? t`回车切到 ${parsed.label}` : parsed.reason}
        </p>
      </form>
    </ConsoleDialog>
  )
}

/**
 * 预填的字不要被选中，也不要让光标落在开头：接着敲就是接在后面。
 * 打开对话框的焦点逻辑会在 focus 事件之后再把框里的字全选（实测 sel 0-1），所以等它做完再放一次；
 * 不放的话 `15` 里的 `5` 会顶掉预填的 `1`。
 */
const putCaretAtEnd = (event: FocusEvent<HTMLInputElement>) => {
  const input = event.currentTarget
  const place = () => input.setSelectionRange(input.value.length, input.value.length)
  place()
  queueMicrotask(place)
}
