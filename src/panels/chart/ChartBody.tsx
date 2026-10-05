import { Menu } from '@base-ui/react/menu'
import { ArrowDownRight, ArrowUpRight, Brush, ChartNoAxesGantt, ListTree, Magnet, Ruler, Shapes, Spline, TrendingUp, Type, Waves } from 'lucide-react'
import { useState, type ComponentType } from 'react'
import { PanelState } from '../kit/PanelState'
import type { PanelContext } from '../kit/types'

// 图表主体：左侧绘图栏（ATAS X 左轨，每组带 ▾ 展开变体）+ 绘图区 + 价格轴 / 时间轴。
// 没有行情连接就只有空的坐标区和状态说明（不画网格、不画样本 K 线），空态文案照 ATAS X。
// ATAS 中文版把 instrument 译成「乐器」，这里用「品种」，与它图表头的品种按钮一致。

type DrawingGroup = { id: string; label: string; icon: ComponentType; tools: readonly string[] }

const DRAWING_GROUPS: readonly DrawingGroup[] = [
  { id: 'lines', label: '线条', icon: TrendingUp, tools: ['趋势线', '射线', '延长线', '水平线', '水平射线', '垂直线', '平行通道'] },
  { id: 'fib', label: '斐波那契', icon: ChartNoAxesGantt, tools: ['斐波那契回撤', '斐波那契扩展', '斐波那契时间区间', '斐波那契扇形', '斐波那契弧线'] },
  { id: 'patterns', label: '形态', icon: Waves, tools: ['XABCD 形态', '头肩形态', '三角形态', '艾略特波浪'] },
  { id: 'curves', label: '曲线与箭头', icon: Spline, tools: ['曲线', '弧线', '箭头'] },
  { id: 'measure', label: '测量', icon: Ruler, tools: ['价格区间', '日期区间', '价格与日期区间'] },
  { id: 'shapes', label: '形状', icon: Shapes, tools: ['矩形', '椭圆', '三角形', '折线'] },
  { id: 'text', label: '文本', icon: Type, tools: ['文本', '标注', '价格标签', '注释'] },
  { id: 'long', label: '多头仓位', icon: ArrowUpRight, tools: ['多头仓位'] },
  { id: 'short', label: '空头仓位', icon: ArrowDownRight, tools: ['空头仓位'] },
  { id: 'brush', label: '画笔', icon: Brush, tools: ['画笔', '高亮笔'] },
]

function DrawingRail({ ctx }: { ctx: PanelContext }) {
  const [active, setActive] = useState<{ group: string; tool: string } | null>(null)
  const [magnet, setMagnet] = useState(false)
  return <nav className="kc-drawing-rail" aria-label="绘制对象">
    {DRAWING_GROUPS.map((group) => {
      const Icon = group.icon
      const current = active?.group === group.id ? active.tool : group.tools[0]
      return <div className={`kc-rail-group${active?.group === group.id ? ' is-on' : ''}`} key={group.id}>
        <button type="button" className="kc-rail-tool" aria-label={current} title={current} aria-pressed={active?.group === group.id}
          onClick={() => setActive(active?.group === group.id ? null : { group: group.id, tool: current })}><Icon /></button>
        {group.tools.length > 1 && <Menu.Root modal={false}>
          <Menu.Trigger className="kc-rail-caret" aria-label={`${group.label}：更多`}>▾</Menu.Trigger>
          <Menu.Portal><Menu.Positioner className="kc-menu-positioner" side="right" align="start" sideOffset={2}>
            <Menu.Popup className="console-mode kc-action-popup" aria-label={group.label}>
              {group.tools.map((tool) => <Menu.Item key={tool} className="kc-action-item" onClick={() => setActive({ group: group.id, tool })}>{tool}</Menu.Item>)}
            </Menu.Popup>
          </Menu.Positioner></Menu.Portal>
        </Menu.Root>}
      </div>
    })}
    <span className="kc-rail-spacer" />
    <button type="button" className="kc-rail-tool" aria-label="磁吸" title="磁吸" aria-pressed={magnet} onClick={() => setMagnet(!magnet)}><Magnet /></button>
    <button type="button" className="kc-rail-tool" aria-label="对象列表" title="对象列表" onClick={() => ctx.openDialog({ type: 'unbuilt', name: '对象列表', reference: 'ATAS 绘制对象列表 · OpenMarket Objects' })}><ListTree /></button>
  </nav>
}

export function ChartBody({ ctx }: { ctx: PanelContext }) {
  const { settings, instance } = ctx
  const timeframe = settings.barType === 'time' ? String(settings.timeframe) : `${settings.barType} ${settings.barSize}`
  return <div className="kc-chart">
    {settings.showDrawingRail === true && <DrawingRail ctx={ctx} />}
    <div className="kc-chart-main">
      <div className="kc-chart-plot" data-cursor={String(settings.cursor)}>
        {instance.symbol && <div className="kc-chart-legend">{instance.symbol} · {timeframe}</div>}
        {instance.symbol === null
          ? <PanelState title="选择一个期货合约、加密货币对或股票以激活"
              actions={<button type="button" className="kc-button" onClick={() => ctx.openDialog({ type: 'instruments' })}>选择品种</button>} />
          : <PanelState title={`${instance.symbol} · 没有行情`} tone="muted"
              actions={<button type="button" className="kc-button" onClick={() => ctx.openDialog({ type: 'connections' })}>连接</button>}>
              <p>尚未连接行情数据源，图表不显示任何价格。</p>
            </PanelState>}
        {settings.showTradingPanel === true && <div className="kc-chart-account" role="status">
          <span>连接您的交易账户以进行交易</span>
          <button type="button" className="kc-button" onClick={() => ctx.openDialog({ type: 'connections' })}>连接</button>
        </div>}
      </div>
      <div className="kc-chart-price-axis" aria-hidden="true" />
      <div className="kc-chart-time-axis" aria-hidden="true" />
      <div className="kc-chart-corner" aria-hidden="true" />
    </div>
  </div>
}
