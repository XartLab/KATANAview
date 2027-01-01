// SPDX-License-Identifier: AGPL-3.0-only
import { Dialog, DialogClose, DialogContent, DialogTitle } from '@katana-ui/react'
import { useLingui } from '@lingui/react/macro'
import { X } from 'lucide-react'
import type { ReactNode } from 'react'
import { iconButtonClass } from '../../ui/IconButton'

// 盖在连接列表上的窄窗：填 Key、改设置都用它。长相照 OKX 给 TradingView 的授权页
// （大标志居中、标题、内容、一个整宽按钮，2026-12-30 看）。
export function ConnectWindow({
  open = true,
  title,
  logo,
  wide = false,
  onClose,
  children,
}: {
  /** 单独开的窗（开模拟账户）传进来，关窗时照常收起；盖在列表上的窄窗挂着就是开的。 */
  open?: boolean
  title: string
  logo?: ReactNode
  /** 放代码和表格的（自定义 API）要宽一些。 */
  wide?: boolean
  onClose: () => void
  children: ReactNode
}) {
  const { t } = useLingui()
  return (
    <Dialog open={open} onOpenChange={(next) => !next && onClose()}>
      <DialogContent
        className="kc-conn-window"
        overlayClassName="kc-conn-veil"
        style={{ width: `min(${wide ? 680 : 420}px, calc(100vw - 24px))` }}
        aria-describedby={undefined}
        // 打开就能打字：焦点落在第一个输入框，不在右上角的关闭上。
        onOpenAutoFocus={(event) => {
          event.preventDefault()
          ;(
            document.querySelector<HTMLElement>('.kc-conn-window input.k-in') ??
            document.querySelector<HTMLElement>('.kc-conn-window')
          )?.focus()
        }}
      >
        <div className="kc-conn-window-bar">
          <DialogClose className={iconButtonClass()} aria-label={t`关闭`}>
            <X />
          </DialogClose>
        </div>
        <div className="kc-conn-window-body">
          {logo}
          <DialogTitle bare className="kc-conn-window-title">
            {title}
          </DialogTitle>
          {children}
        </div>
      </DialogContent>
    </Dialog>
  )
}
