// SPDX-License-Identifier: AGPL-3.0-only
import { Dialog } from '@base-ui/react/dialog'
import { useLingui } from '@lingui/react/macro'
import { X } from 'lucide-react'
import type { ComponentProps, ReactNode } from 'react'
import { useFinalFocus } from './focus-return'
import { iconButtonClass } from './IconButton'
import { Led, type LedState } from './Led'

// 组件卡 Overlays · Dialog：32px 标题栏左侧状态 LED · 正文 · 底部按钮栏（主按钮在右）。Esc 只关最上一层。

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
  /** 关上以后焦点回到哪；不给就回到宿主记下的打开它的控件（FocusReturnContext），宿主没记时是 Base UI 的默认（没有触发器时落到页面上）。 */
  finalFocus?: ComponentProps<typeof Dialog.Popup>['finalFocus']
  children: ReactNode
}) {
  const { t } = useLingui()
  const returnFocus = useFinalFocus()
  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Backdrop className="k-dlg-backdrop" />
        <Dialog.Popup
          className={`k-dlg${className ? ` ${className}` : ''}`}
          finalFocus={finalFocus ?? returnFocus}
          style={{
            ...(width ? { width: `min(${width}px, calc(100vw - 24px))` } : {}),
            ...(height ? { height: `min(${height}px, calc(100dvh - 24px))` } : {}),
          }}
        >
          <header className="k-dlg-head">
            {!plain && <Led state={led} label={led === 'off' ? t`状态：无` : t`状态：${led}`} />}
            <Dialog.Title>{title}</Dialog.Title>
            {meta && <span className="k-dlg-meta">{meta}</span>}
            <Dialog.Close className={iconButtonClass()} aria-label={t`关闭${title}`}>
              <X />
            </Dialog.Close>
          </header>
          <Dialog.Description className="kc-visually-hidden">{description}</Dialog.Description>
          {children}
          {footer && <footer className="k-dlg-foot">{footer}</footer>}
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  )
}
