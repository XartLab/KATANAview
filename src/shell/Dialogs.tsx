import { useEffect, useState } from 'react'
import { PanelState } from '../panels/kit/PanelState'
import type { ShellDialog } from '../panels/kit/types'
import { Button, Segmented, TextInput } from '../ui/controls'
import { ConsoleDialog } from '../ui/overlays'
import { Led } from '../ui/status'

// 外壳级对话框。现在没有任何数据源与账户连接，所以每个对话框都如实显示空态，不放样本数据。

export function ShellDialogs({ dialog, onClose, onOpen }: { dialog: ShellDialog | null; onClose: () => void; onOpen: (dialog: ShellDialog) => void }) {
  const close = (open: boolean) => { if (!open) onClose() }
  return <>
    <ConnectionsDialog open={dialog?.type === 'connections'} onOpenChange={close} />
    <SymbolSearch dialog={dialog?.type === 'instruments' ? dialog : null} onOpenChange={close} onConnect={() => onOpen({ type: 'connections' })} />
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

const MARKET_TABS = [['all', '全部'], ['crypto', '加密'], ['stocks', '股票'], ['cn', 'A 股'], ['futures', '期货'], ['forex', '外汇'], ['commodity', '商品'], ['index', '指数'], ['options', '期权']] as const
const PRODUCTS = [['any', '全部'], ['spot', '现货'], ['perp', '永续'], ['future', '期货']] as const
const COMPARE = [['none', '不叠加'], ['percent', '同一百分比刻度'], ['scale', '新价格刻度'], ['pane', '新窗格']] as const

/** 品种搜索照 OpenMarket：搜索框认比值（A/B）· 市场页签 · 左侧筛选 · 结果 · 右侧同一资产的全部交易所。列表来自已连接的数据源，现在为空。 */
function SymbolSearch({ dialog, onOpenChange, onConnect }: { dialog: Extract<ShellDialog, { type: 'instruments' }> | null; onOpenChange: (open: boolean) => void; onConnect: () => void }) {
  const [query, setQuery] = useState('')
  const [market, setMarket] = useState('all')
  const [product, setProduct] = useState('any')
  const [compare, setCompare] = useState('none')
  useEffect(() => {
    if (dialog) { setQuery(dialog.query ?? ''); setCompare(dialog.mode === 'compare' ? 'percent' : 'none') }
  }, [dialog])
  const isRatio = query.includes('/')
  return <ConsoleDialog open={dialog !== null} onOpenChange={onOpenChange} title={dialog?.mode === 'compare' ? '叠加品种' : '品种搜索'} description="从已连接的数据源中搜索品种，或输入比值。"
    width={860} height={560} className="kc-symbol-search"
    footer={<span className="k-help">↑↓ 选择 · ↵ 打开 · Esc 关闭</span>}>
    <div className="kc-search-bar">
      <TextInput autoFocus aria-label="搜索品种" placeholder="代码或名称，或输入比值如 BTCUSDT/ETHUSDT" value={query} onChange={(event) => setQuery(event.target.value)} />
      {isRatio && <span className="k-help">比值品种：按 A/B 计算</span>}
    </div>
    <nav className="kc-search-tabs"><Segmented label="市场" value={market} options={MARKET_TABS} onValue={setMarket} size="sm" /></nav>
    <div className="kc-search-body">
      <aside className="kc-search-filters">
        <div className="k-label">产品</div>
        <Segmented label="产品" value={product} options={PRODUCTS} onValue={setProduct} size="sm" />
        <div className="k-label">叠加到图</div>
        <div className="kc-compare-list" role="radiogroup" aria-label="叠加到图">
          {COMPARE.map(([id, label]) => <button type="button" role="radio" key={id} aria-checked={compare === id} onClick={() => setCompare(id)}>{label}</button>)}
        </div>
      </aside>
      <section className="kc-search-results" aria-label="搜索结果">
        <PanelState tag="空" title="没有可用的品种" actions={<Button onClick={onConnect}>连接…</Button>}>
          <p>品种列表来自已连接的数据源；当前没有连接。</p>
        </PanelState>
      </section>
      <aside className="kc-search-venues" aria-label="交易所">
        <div className="k-label">交易所 · 0</div>
        <p className="kc-muted"><Led label="未连接" /> 选中品种后列出同一资产的全部交易所</p>
      </aside>
    </div>
  </ConsoleDialog>
}
