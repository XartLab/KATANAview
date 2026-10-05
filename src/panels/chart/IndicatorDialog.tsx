import { useSelector } from '@tanstack/react-store'
import { Search, Star } from 'lucide-react'
import { useMemo, useState } from 'react'
import type { PanelContext } from '../kit/types'
import { PanelState } from '../kit/PanelState'
import { Button, TextInput } from '../../ui/controls'
import { ConsoleDialog } from '../../ui/overlays'
import { Led } from '../../ui/status'
import { useController } from '../../workspace/controller-context'
import { INDICATOR_CATEGORIES, INDICATORS, indicatorDef, type IndicatorCategory } from './indicators'
import { timeframeLabel } from './shared'

// 指标库照 IndicatorPanel 卡（= ATAS Indicator Manager 三栏），加 OpenMarket 的单一搜索、收藏、最近使用。
// 只有目录与实例：没有算法、没有数据；预览区如实留空。

type View = 'favorites' | 'recents' | 'all' | IndicatorCategory

export function IndicatorDialog({ ctx, open, onClose }: { ctx: PanelContext; open: boolean; onClose: () => void }) {
  const controller = useController()
  const prefs = useSelector(controller.store, (state) => state.prefs)
  const [view, setView] = useState<View>('all')
  const [query, setQuery] = useState('')
  const [selected, setSelected] = useState<string | null>(null)
  const [message, setMessage] = useState('')

  const views: (readonly [View, string, number])[] = [
    ['favorites', '★ 收藏', prefs.indicatorFavorites.length],
    ['recents', '最近使用', prefs.indicatorRecents.length],
    ['all', '全部', INDICATORS.length],
    ...INDICATOR_CATEGORIES.map(([id, name]) => [id, name, INDICATORS.filter((item) => item.category === id).length] as const),
  ]
  const list = useMemo(() => {
    const needle = query.trim().toLowerCase()
    const base = view === 'favorites' ? prefs.indicatorFavorites.flatMap((ref) => INDICATORS.filter((item) => item.ref === ref))
      : view === 'recents' ? prefs.indicatorRecents.flatMap((ref) => INDICATORS.filter((item) => item.ref === ref))
      : view === 'all' ? INDICATORS : INDICATORS.filter((item) => item.category === view)
    return needle ? INDICATORS.filter((item) => item.name.toLowerCase().includes(needle) || item.ref.includes(needle)) : base
  }, [view, query, prefs])
  const current = selected ? indicatorDef(selected) : undefined
  const add = (ref: string) => {
    const result = ctx.dispatch({ type: 'addLayer', ref })
    setMessage(result.ok ? `已添加 ${indicatorDef(ref)?.name}` : result.message)
  }

  return <ConsoleDialog open={open} onOpenChange={(next) => { if (!next) onClose() }} title={`指标 · ${ctx.instance.symbol ?? '未选品种'} ${timeframeLabel(ctx)}`}
    meta={`实例 ${ctx.instance.config.layers.length} / ∞`} description="按分类或搜索找到指标，添加到当前图表。" width={940} height={580} className="kc-indicators"
    footer={<>{message && <span className="kc-manager-message" role="status">{message}</span>}<span className="k-spacer" /><Button onClick={onClose}>完成</Button></>}>
    <div className="kc-ind-body">
      <nav className="kc-ind-cats" aria-label="分类">
        {views.map(([id, name, count]) => <button type="button" key={id} aria-pressed={view === id} onClick={() => { setView(id); setQuery('') }}>
          <span>{name}</span><small>{count}</small>
        </button>)}
      </nav>
      <section className="kc-ind-list" aria-label="指标列表">
        <label className="kc-ind-search"><Search /><TextInput aria-label="搜索指标" placeholder="搜索指标（名称或缩写）" value={query} onChange={(event) => setQuery(event.target.value)} autoFocus /></label>
        <div className="kc-ind-rows" role="listbox" aria-label="指标">
          {list.length === 0 && <PanelState tag="空" title={view === 'favorites' ? '还没有收藏' : view === 'recents' ? '还没有用过指标' : '没有匹配的指标'}>
            {view === 'favorites' && <p>点指标右侧的星加入收藏。</p>}
          </PanelState>}
          {list.map((item) => {
            const starred = prefs.indicatorFavorites.includes(item.ref)
            return <div key={item.ref} role="option" tabIndex={0} aria-selected={selected === item.ref} className="kc-ind-row"
              onClick={() => setSelected(item.ref)} onDoubleClick={() => add(item.ref)} onKeyDown={(event) => { if (event.key === 'Enter') add(item.ref) }}>
              <span className="kc-ind-name">{item.external && <Led label={`需要${item.external}数据，未连接`} />}{item.name}</span>
              <small>{item.placement}</small>
              <button type="button" className={`k-icon-btn${starred ? ' is-on' : ''}`} aria-label={starred ? '取消收藏' : '收藏'} aria-pressed={starred}
                onClick={(event) => { event.stopPropagation(); controller.toggleIndicatorFavorite(item.ref) }}><Star /></button>
            </div>
          })}
        </div>
      </section>
      <section className="kc-ind-detail" aria-label="预览与参数">
        {current ? <>
          <div className="k-label">{current.name}</div>
          <div className="kc-ind-preview"><span className="k-help">预览用当前图的真实数据；当前没有数据，预览为空</span></div>
          <dl className="kc-facts">
            <dt>落点</dt><dd>{current.placement}</dd>
            <dt>来源</dt><dd>{current.source}</dd>
            <dt>数据</dt><dd>{current.external ? `需要${current.external}数据 · 未连接` : '逐笔 + L2 · 未连接'}</dd>
            <dt>参数</dt><dd>接入计算后按指标定义生成</dd>
          </dl>
          <div className="kc-ind-actions">
            <Button variant="primary" onClick={() => add(current.ref)}>添加到图</Button>
            <Button onClick={() => controller.toggleIndicatorFavorite(current.ref)}>{prefs.indicatorFavorites.includes(current.ref) ? '取消收藏' : '★ 收藏'}</Button>
          </div>
        </> : <PanelState tag="预览" title="选择一个指标"><p>双击或回车直接添加到图。</p></PanelState>}
      </section>
    </div>
  </ConsoleDialog>
}
