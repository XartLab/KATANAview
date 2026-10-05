import { Dialog } from '@base-ui/react/dialog'
import { useState, type ReactNode } from 'react'
import { PanelState } from '../panels/kit/PanelState'
import type { ShellDialog } from '../panels/kit/types'

// 外壳级对话框。现在没有任何数据源与账户连接，所以每个对话框都如实显示空态，不放样本数据。

function ShellDialogFrame({ open, onClose, title, description, className, children }: {
  open: boolean
  onClose: () => void
  title: string
  description: string
  className?: string
  children: ReactNode
}) {
  return <Dialog.Root open={open} onOpenChange={(next) => { if (!next) onClose() }}>
    <Dialog.Portal>
      <Dialog.Backdrop className="console-mode kc-dialog-backdrop" />
      <Dialog.Popup className={`console-mode kc-dialog${className ? ` ${className}` : ''}`}>
        <header className="kc-dialog-head"><Dialog.Title>{title}</Dialog.Title><Dialog.Close className="kc-icon-button" aria-label={`关闭${title}`}>×</Dialog.Close></header>
        <Dialog.Description className="kc-visually-hidden">{description}</Dialog.Description>
        {children}
      </Dialog.Popup>
    </Dialog.Portal>
  </Dialog.Root>
}

export function ShellDialogs({ dialog, onClose, onOpen }: { dialog: ShellDialog | null; onClose: () => void; onOpen: (dialog: ShellDialog) => void }) {
  return <>
    <ConnectionsDialog open={dialog?.type === 'connections'} onClose={onClose} />
    <InstrumentsDialog open={dialog?.type === 'instruments'} onClose={onClose} onConnect={() => onOpen({ type: 'connections' })} />
    <ShellDialogFrame open={dialog?.type === 'unbuilt'} onClose={onClose} title={dialog?.type === 'unbuilt' ? dialog.name : ''} description="这个功能的入口已就位，尚未实装。" className="kc-dialog-narrow">
      {dialog?.type === 'unbuilt' && <PanelState title={`${dialog.name} · 未实装`}>
        <p>入口已经就位，功能还没做。</p>
        <dl className="kc-facts"><dt>参照</dt><dd>{dialog.reference}</dd></dl>
      </PanelState>}
    </ShellDialogFrame>
  </>
}

/** 照 ATAS X「菜单 › 连接」：连接列表 + 添加 / 编辑 / 删除 / 连接 / 断开。现在没有任何连接。 */
function ConnectionsDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  return <ShellDialogFrame open={open} onClose={onClose} title="连接" description="管理行情数据源与交易账户连接。" className="kc-connections">
    <div className="kc-connection-table" role="table" aria-label="连接">
      <div role="row" className="kc-connection-row is-head"><span role="columnheader">名称</span><span role="columnheader">类型</span><span role="columnheader">状态</span></div>
      <div role="row" className="kc-connection-empty"><span role="cell">尚未配置任何连接。行情与账户都未连接，所有面板只显示空态。</span></div>
    </div>
    <footer className="kc-dialog-actions">
      <button type="button" className="kc-button" disabled title="接入数据源在后续批次（参照 ATAS X 连接管理）">添加</button>
      <button type="button" className="kc-button" disabled>编辑</button>
      <button type="button" className="kc-button" disabled>删除</button>
      <span className="kc-spacer" />
      <button type="button" className="kc-button" disabled>连接</button>
      <button type="button" className="kc-button" disabled>断开</button>
    </footer>
  </ShellDialogFrame>
}

const INSTRUMENT_TABS = ['全部', '期货', '加密', '股票', 'A 股', '外汇', '指数'] as const

/** 照 ATAS 的品种选择：左侧分类、右侧结果、顶部搜索。品种列表来自已连接的数据源，现在为空。 */
function InstrumentsDialog({ open, onClose, onConnect }: { open: boolean; onClose: () => void; onConnect: () => void }) {
  const [tab, setTab] = useState<(typeof INSTRUMENT_TABS)[number]>('全部')
  const [query, setQuery] = useState('')
  return <ShellDialogFrame open={open} onClose={onClose} title="选择品种" description="从已连接的数据源中选择品种。" className="kc-instruments">
    <input className="kc-instrument-search" type="search" placeholder="搜索代码或名称" aria-label="搜索品种" value={query} onChange={(event) => setQuery(event.target.value)} />
    <div className="kc-instrument-browser">
      <nav aria-label="品种分类">{INSTRUMENT_TABS.map((item) => <button type="button" key={item} className={item === tab ? 'active' : ''} aria-pressed={item === tab} onClick={() => setTab(item)}>{item}</button>)}</nav>
      <div className="kc-instrument-results">
        <PanelState title="没有可用的品种" actions={<button type="button" className="kc-button" onClick={onConnect}>连接…</button>}>
          <p>品种列表来自已连接的数据源；当前没有连接。</p>
        </PanelState>
      </div>
    </div>
  </ShellDialogFrame>
}
