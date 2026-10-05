import { PanelState } from '../panels/kit/PanelState'
import type { ShellDialog } from '../panels/kit/types'
import { Button } from '../ui/controls'
import { ConsoleDialog } from '../ui/overlays'
import { SymbolSearch } from './SymbolSearch'

// 外壳级对话框。现在没有任何数据源与账户连接，所以每个对话框都如实显示空态，不放样本数据。

export function ShellDialogs({ dialog, onClose, onOpen }: { dialog: ShellDialog | null; onClose: () => void; onOpen: (dialog: ShellDialog) => void }) {
  const close = (open: boolean) => { if (!open) onClose() }
  return <>
    <ConnectionsDialog open={dialog?.type === 'connections'} onOpenChange={close} />
    <SymbolSearch dialog={dialog?.type === 'instruments' ? dialog : null} onOpenChange={close} onConnect={() => onOpen({ type: 'connections' })}
      onFormula={() => onOpen({ type: 'unbuilt', name: '公式品种', reference: 'OpenMarket 公式（÷ − + × 组合品种）· TradingView 价差图' })} />
    <ConsoleDialog open={dialog?.type === 'unbuilt'} onOpenChange={close} title={dialog?.type === 'unbuilt' ? dialog.name : ''} description="这个功能的入口已就位，尚未实装。" width={420}>
      {dialog?.type === 'unbuilt' && <div className="k-dlg-body"><PanelState tag="未实装" title={dialog.name}>
        <p>入口已经就位，功能还没做。</p>
        <dl className="kc-facts"><dt>参照</dt><dd>{dialog.reference}</dd></dl>
      </PanelState></div>}
    </ConsoleDialog>
  </>
}

/** 照 ATAS X「菜单 › 连接」：连接列表 + 添加 / 编辑 / 删除 / 连接 / 断开。现在没有任何连接。 */
function ConnectionsDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  return <ConsoleDialog open={open} onOpenChange={onOpenChange} title="连接" meta="0 个" description="管理行情数据源与交易账户连接。" width={640}
    footer={<>
      <Button disabled title="接入数据源在后续批次">添加</Button>
      <Button disabled>编辑</Button>
      <Button disabled>删除</Button>
      <span className="k-spacer" />
      <Button disabled>连接</Button>
      <Button disabled>断开</Button>
    </>}>
    <div className="k-dlg-body">
      <div className="kc-table" role="table" aria-label="连接">
        <div role="row" className="kc-table-row is-head"><span role="columnheader">状态</span><span role="columnheader">名称</span><span role="columnheader">类型</span><span role="columnheader">账户 / 数据</span></div>
        <PanelState tag="空" title="尚未配置任何连接">
          <p>行情与交易账户都未连接，所有面板只显示空态。</p>
        </PanelState>
      </div>
    </div>
  </ConsoleDialog>
}
