// SPDX-License-Identifier: AGPL-3.0-only
import {
  Button,
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@katana-ui/react'
import { useLingui } from '@lingui/react/macro'
import { X } from 'lucide-react'
import { useRef, type ReactNode, type RefObject } from 'react'
import { closeAutoFocus, useFinalFocus, type FinalFocus } from './focus-return'
import { Led, type LedState } from './Led'

// 组件卡 Overlays · Dialog：32px 标题栏左侧状态 LED · 正文 · 底部按钮栏（主按钮在右）。Esc 只关最上一层。
// 外壳是 @katana-ui/react 的 Dialog（0.8.0 沿用 Radix 的焦点接口）：宽 560、圆角 14、标题栏 50 高（照 OpenMarket 高级设置）、升起的入场都在包里；
// 这里加的是 KATANA 自有的：标题前的状态 LED、标题后的 meta、关闭钮的名字、关闭后焦点回到打开它的控件。

const TEXT_FIELD =
  'input:not([type=hidden],[type=checkbox],[type=radio],[type=button],[type=submit],[type=file],[type=range],[type=color],:disabled,[readonly]),textarea:not(:disabled,[readonly])'

export function ConsoleDialog({
  open,
  onOpenChange,
  title,
  meta,
  led = 'off',
  plain,
  description,
  footer,
  width,
  height,
  className,
  initialFocus,
  finalFocus,
  children,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  title: string
  meta?: ReactNode
  led?: LedState
  /** 不画标题前的状态灯（确认框这类没有状态可说的对话框）。 */
  plain?: boolean
  description: string
  footer?: ReactNode
  width?: number
  height?: number
  className?: string
  /** 打开时焦点落在哪；确认框一律给「取消」，回车和空格不会误确认。 */
  initialFocus?: RefObject<HTMLElement | null>
  /** 关上以后焦点回到哪；不给就回到宿主记下的打开它的控件（FocusReturnContext），宿主没记时是组件库的默认（回到打开前拿着焦点的元素）。 */
  finalFocus?: FinalFocus
  children: ReactNode
}) {
  const { t } = useLingui()
  const returnFocus = useFinalFocus()
  const contentRef = useRef<HTMLDivElement>(null)
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        ref={contentRef}
        className={className}
        onOpenAutoFocus={(event) => {
          if (initialFocus) {
            if (!initialFocus.current) return
            event.preventDefault()
            initialFocus.current.focus()
            return
          }
          // 正文里有输入框就落到它上面：组件库默认落到第一个能聚焦的元素，也就是标题栏的关闭钮，
          // 快打的字进不了框，回车还会把框关掉。没有输入框的对话框照旧。
          const field = contentRef.current?.querySelector<HTMLElement>(TEXT_FIELD)
          if (field) {
            event.preventDefault()
            field.focus()
          }
        }}
        onCloseAutoFocus={closeAutoFocus(finalFocus ?? returnFocus)}
        style={{
          ...(width ? { width: `min(${width}px, calc(100vw - 24px))` } : {}),
          ...(height ? { height: `min(${height}px, calc(100dvh - 24px))` } : {}),
        }}
      >
        <DialogHeader className="pr-3">
          {!plain && <Led state={led} label={led === 'off' ? t`状态：无` : t`状态：${led}`} />}
          <DialogTitle>{title}</DialogTitle>
          {meta && <span className="k-dlg-meta">{meta}</span>}
          <DialogClose asChild>
            <Button variant="icon" size="icon" className="k-icon-btn" aria-label={t`关闭${title}`}>
              <X />
            </Button>
          </DialogClose>
        </DialogHeader>
        <DialogDescription className="kc-visually-hidden">{description}</DialogDescription>
        {children}
        {footer && <footer className="k-dlg-foot">{footer}</footer>}
      </DialogContent>
    </Dialog>
  )
}
