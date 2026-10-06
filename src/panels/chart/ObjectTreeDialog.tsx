import { Eye, EyeOff, X } from 'lucide-react'
import { PanelState } from '../kit/PanelState'
import type { PanelContext } from '../kit/types'
import { Button } from '../../ui/Button'
import { IconButton } from '../../ui/IconButton'
import { ConsoleDialog } from '../../ui/ConsoleDialog'
import { Led } from '../../ui/Led'
import { indicatorDef } from './indicators'
import { timeframeLabel } from './shared'

// 对象树照 TradingView Object Tree / OpenMarket Objects：数据源 · 指标 · 绘图，各带显隐与移除。

export function ObjectTreeDialog({ ctx, open, onClose }: { ctx: PanelContext; open: boolean; onClose: () => void }) {
  const { instance } = ctx
  return <ConsoleDialog open={open} onOpenChange={(next) => { if (!next) onClose() }} title="对象树" meta={`${instance.config.layers.length + 1} 项`}
    description="这张图上的数据源、指标和绘图。" width={440} height={520} footer={<Button onClick={onClose}>完成</Button>}>
    <div className="k-dlg-body kc-objects">
      <div className="k-label">数据源</div>
      <div className="kc-object-row">
        <Led label={instance.symbol ? '未连接' : '未选品种'} />
        <span>{instance.symbol ?? '未选品种'} · {timeframeLabel(ctx)}</span>
        <small>{instance.symbol ? '未连接' : '—'}</small>
      </div>
      <div className="k-label">指标 · {instance.config.layers.length}</div>
      {instance.config.layers.length === 0 && <p className="kc-muted">图上没有指标。</p>}
      {instance.config.layers.map((layer) => <div key={layer.id} className={`kc-object-row${layer.hidden ? ' is-hidden' : ''}`}>
        <Led label="没有数据" />
        <span>{indicatorDef(layer.ref)?.name ?? layer.ref}</span>
        <small>{indicatorDef(layer.ref)?.placement}</small>
        <IconButton label={layer.hidden ? '显示' : '隐藏'} onClick={() => ctx.dispatch({ type: 'layer', id: layer.id, hidden: !layer.hidden })}>{layer.hidden ? <EyeOff /> : <Eye />}</IconButton>
        <IconButton label="移除" onClick={() => ctx.dispatch({ type: 'layer', id: layer.id, remove: true })}><X /></IconButton>
      </div>)}
      <div className="k-label">绘图 · 0</div>
      <PanelState tag="空" title="没有绘图"><p>有图表数据后，画在图上的对象会列在这里（周期掩码 · 全局 · 锁定 · 隐藏）。</p></PanelState>
    </div>
  </ConsoleDialog>
}
