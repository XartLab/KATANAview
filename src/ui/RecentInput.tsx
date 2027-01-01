// SPDX-License-Identifier: AGPL-3.0-only
import { Input, Pill, Button } from '@katana-ui/react'
import { X } from 'lucide-react'
import type { KeyboardEvent } from 'react'

// 一行文本框 + 框内的清除钮 + 下面一排「最近用过」的芯片（#3014 稿件格的关注方向先用；通用件，应搬到 KatanaUI）。
// 清除钮常驻在框内右边（框留出它的位置，有字才显示），出现、消失都不挤动旁边的东西；芯片是 KatanaUI 的 Pill：
// 点本体把它填进框里，× 把它从「最近」里拿掉（Backspace / Delete 同样，Pill 自带）。字全由调用方给（这里不带文案）。

export type RecentInputLabels = {
  /** 框的读屏名与框前的小字。 */
  label: string
  /** 清除钮的读屏名与提示。 */
  clear: string
  /** 「最近用过」那一组的读屏名与前面的小字。 */
  recent: string
  /** 芯片 × 的读屏名（「从最近里去掉 X」）。 */
  forget: (item: string) => string
  /** 芯片本体的读屏名（「用 X」）。 */
  use: (item: string) => string
}

export function RecentInput({
  value,
  onChange,
  recent,
  onForget,
  placeholder,
  maxLength,
  labels,
  className,
}: {
  value: string
  onChange: (value: string) => void
  recent: readonly string[]
  onForget: (item: string) => void
  placeholder?: string
  maxLength?: number
  labels: RecentInputLabels
  className?: string
}) {
  const keyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    // Esc 清掉框里的字（有字时；没字时照常往外传，关弹层之类）。
    if (event.key === 'Escape' && value !== '') {
      event.stopPropagation()
      onChange('')
    }
  }
  return (
    <div className={`k-recent-input${className ? ` ${className}` : ''}`}>
      <span className="k-recent-input-box">
        {/* 框前的小字用 Input 的 caption（成为真正的 label）；k-in 是 TextInput 留的钩子类，样子跟别的文本框一致。 */}
        <Input
          size="sm"
          caption={labels.label}
          className="k-in sm k-recent-input-field"
          value={value}
          placeholder={placeholder}
          maxLength={maxLength}
          onChange={(event) => onChange(event.target.value)}
          onKeyDown={keyDown}
        />
        {value !== '' && (
          <Button
            variant="icon"
            size="icon"
            className="k-recent-input-clear"
            aria-label={labels.clear}
            title={labels.clear}
            onClick={() => onChange('')}
          >
            <X size={12} aria-hidden />
          </Button>
        )}
      </span>
      {recent.length > 0 && (
        <div className="k-recent-input-chips" role="group" aria-label={labels.recent}>
          <span className="k-recent-input-kicker" aria-hidden="true">
            {labels.recent}
          </span>
          {recent.map((item) => (
            <Pill
              key={item}
              size="sm"
              aria-label={labels.use(item)}
              onClick={() => onChange(item)}
              onDismiss={() => onForget(item)}
              dismissLabel={labels.forget(item)}
            >
              {item}
            </Pill>
          ))}
        </div>
      )}
    </div>
  )
}
