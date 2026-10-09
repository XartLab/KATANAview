import { Dialog } from '@base-ui/react/dialog'
import { X } from 'lucide-react'
import type { ReactNode } from 'react'
import { Led, type LedState } from './Led'

// 组件卡 Overlays · Dialog：32px 标题栏左侧状态 LED · 正文 · 底部按钮栏（主按钮在右）。Esc 只关最上一层。

export function ConsoleDialog({
  open,
  onOpenChange,
  title,
  meta,
  led = 'off',
  description,
  footer,
  width,
  height,
  className,
  children,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  title: string
  meta?: ReactNode
  led?: LedState
  description: string
  footer?: ReactNode
  width?: number
  height?: number
  className?: string
  children: ReactNode
}) {
  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Backdrop className="k-dlg-backdrop" />
        <Dialog.Popup
          className={`k-dlg${className ? ` ${className}` : ''}`}
          style={{
            ...(width ? { width: `min(${width}px, calc(100vw - 24px))` } : {}),
            ...(height ? { height: `min(${height}px, calc(100dvh - 24px))` } : {}),
          }}
        >
          <header className="k-dlg-head">
            <Led state={led} label={led === 'off' ? '状态：无' : `状态：${led}`} />
            <Dialog.Title>{title}</Dialog.Title>
            {meta && <span className="k-dlg-meta">{meta}</span>}
            <Dialog.Close className="k-icon-btn" aria-label={`关闭${title}`}>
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
