// SPDX-License-Identifier: AGPL-3.0-only
import { useRef } from 'react'
import {
  cn,
  Select as SelectRoot,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  selectTriggerVariants,
} from '@katana-ui/react'
import { DialogOverlay, raiseInDialog, useDialogOverlay } from './DialogOverlay'

// 组件卡 Controls · 下拉。里面是 @katana-ui/react 的 Select（Radix 底座，#1796）；外观照 OpenMarket combo-box，在包里。
// 原来是 Base UI 的 Select 加 ui.css 里的 .k-sel* 皮肤。.k-sel / .k-sel-pop / .k-sel-opt 留作钩子（面板里有按它们调的规则，深色主题按它们改圆角）。

export function Select({
  value,
  options,
  onValue,
  label,
  width,
  swatches,
  placeholder,
  disabled,
  disabledOptions,
}: {
  /** null：还没选，触发器里显示 placeholder。 */
  value: string | null
  options: readonly (readonly [string, string])[]
  onValue: (value: string) => void
  label?: string
  width?: number
  /** 选项 id → CSS 背景：选项前面画一条色带（例：热力图的色板）。 */
  swatches?: Readonly<Record<string, string>>
  placeholder?: string
  /** 灰着、打不开（原因由调用方写在旁边）。 */
  disabled?: boolean
  /** 这些选项灰着、选不了（原因由调用方写在选项名里）。 */
  disabledOptions?: ReadonlySet<string>
}) {
  // 打开时的值：选中的就是它才补报。鼠标选新项时 Radix 在 pointerup 上已经上报，随后的 click 落在项上，此时 value 已是新值，不能拿 value 比（会报两次）。
  const openedWith = useRef<string | null>(null)
  const { trigger, dialog, locate } = useDialogOverlay()
  return (
    // 再选当前这一项也上报（改前的 Base UI 如此，区间条靠它「再点一次回到那一段」）：Radix 只在值变了才触发 onValueChange，所以选项上补一份。
    // Radix 的「没选」是空串（value 给 undefined 会变成非受控）。
    <SelectRoot
      value={value ?? ''}
      disabled={disabled}
      onValueChange={onValue}
      onOpenChange={(open) => {
        if (open) openedWith.current = value
        locate(open)
      }}
    >
      <SelectTrigger
        ref={trigger}
        className="k-sel"
        aria-label={label}
        // 名字太长时触发器里以省略号截断，全名放悬停
        title={options.find(([id]) => id === value)?.[1]}
        style={width ? { width } : undefined}
      >
        {/* 触发器上的字直接写：Radix 靠选项挂载后搬过来，服务端渲染和选项还没挂上时是空的。 */}
        <SelectValue placeholder={placeholder}>{options.find(([id]) => id === value)?.[1]}</SelectValue>
      </SelectTrigger>
      <DialogOverlay dialog={dialog}>
        {/* 弹窗套弹窗时，里层比外层高出的那截会被当成「触发器滚没了」而藏掉列表：弹窗里不藏，列表开着时滚动本来就锁着。 */}
        <SelectContent ref={raiseInDialog} className="k-sel-pop" hideWhenDetached={dialog === null}>
          {options.map(([id, text]) => (
            <SelectItem
              key={id}
              value={id}
              className="k-sel-opt"
              disabled={disabledOptions?.has(id)}
              onClick={() => id === openedWith.current && onValue(id)}
              onKeyDown={(event) =>
                (event.key === 'Enter' || event.key === ' ') && id === openedWith.current && onValue(id)
              }
              leading={
                swatches?.[id] ? (
                  <span
                    className="h-[10px] w-14 flex-none rounded-[2px] shadow-[inset_0_0_0_1px_var(--alpha-white-7)]"
                    style={{ background: swatches[id] }}
                    aria-hidden="true"
                  />
                ) : undefined
              }
            >
              {text}
            </SelectItem>
          ))}
        </SelectContent>
      </DialogOverlay>
    </SelectRoot>
  )
}

/** 下拉触发器的类名：自己做的触发按钮（线宽、线型的弹层）要画成下拉时用。 */
export function selectClass(className?: string) {
  return cn(selectTriggerVariants(), 'k-sel', className)
}
