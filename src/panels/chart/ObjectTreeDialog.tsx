// SPDX-License-Identifier: AGPL-3.0-only
import { Eye, EyeOff, X } from 'lucide-react'
import { PanelState } from '../kit/PanelState'
import type { Layer, PanelContext } from '../kit/types'
import { Button } from '../../ui/Button'
import { IconButton } from '../../ui/IconButton'
import { ConsoleDialog } from '../../ui/ConsoleDialog'
import { Led } from '../../ui/Led'
import { indicatorDef } from './indicators'
import { isCompare } from './compare'
import { timeframeLabel } from './shared'

// 对象树照 TradingView Object Tree / OpenMarket Objects：数据源 · 比较的品种 · 指标 · 绘图，各带显隐与移除。

export function ObjectTreeDialog({ ctx, open, onClose }: { ctx: PanelContext; open: boolean; onClose: () => void }) {
  const { instance } = ctx
  const compares = instance.config.layers.filter(isCompare)
  const indicators = instance.config.layers.filter((layer) => !isCompare(layer))
  return (
    <ConsoleDialog
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose()
      }}
      title="对象树"
      meta={`${instance.config.layers.length + 1} 项`}
      description="这张图上的数据源、指标和绘图。"
      width={440}
      height={520}
      footer={<Button onClick={onClose}>完成</Button>}
    >
      <div className="k-dlg-body kc-objects">
        <div className="k-label">数据源</div>
        <div className="kc-object-row">
          <Led bare label={instance.symbol ? '未连接' : '未选品种'} />
          <span>
            {instance.symbol ?? '未选品种'} · {timeframeLabel(ctx)}
          </span>
          <small>{instance.symbol ? '未连接' : '—'}</small>
        </div>
        {compares.length > 0 && (
          <>
            <div className="k-label">比较的品种 · {compares.length}</div>
            {compares.map((layer) => (
              <ObjectRow
                key={layer.id}
                ctx={ctx}
                layer={layer}
                name={String(layer.params?.symbol ?? '')}
                note={layer.params?.axis === 'new' ? '新价格坐标轴' : '主图价格轴'}
              />
            ))}
          </>
        )}
        <div className="k-label">指标 · {indicators.length}</div>
        {indicators.length === 0 && <p className="kc-muted">图上没有指标。</p>}
        {indicators.map((layer) => (
          <ObjectRow
            key={layer.id}
            ctx={ctx}
            layer={layer}
            name={indicatorDef(layer.ref)?.name ?? layer.ref}
            note={indicatorDef(layer.ref)?.placement}
          />
        ))}
        <div className="k-label">绘图 · 0</div>
        <PanelState title="没有绘图">
          <p>有图表数据后，画在图上的对象会列在这里（周期掩码 · 全局 · 锁定 · 隐藏）。</p>
        </PanelState>
      </div>
    </ConsoleDialog>
  )
}

function ObjectRow({
  ctx,
  layer,
  name,
  note,
}: {
  ctx: PanelContext
  layer: Layer
  name: string
  note: string | undefined
}) {
  return (
    <div className={`kc-object-row${layer.hidden ? ' is-hidden' : ''}`}>
      <Led bare label="没有数据" />
      <span>{name}</span>
      <small>{note}</small>
      <IconButton
        label={layer.hidden ? '显示' : '隐藏'}
        onClick={() => ctx.dispatch({ type: 'layer', id: layer.id, hidden: !layer.hidden })}
      >
        {layer.hidden ? <EyeOff /> : <Eye />}
      </IconButton>
      <IconButton label="移除" onClick={() => ctx.dispatch({ type: 'layer', id: layer.id, remove: true })}>
        <X />
      </IconButton>
    </div>
  )
}
