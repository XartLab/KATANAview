import { describe, expect, it } from 'vite-plus/test'
import { ChartModel } from './chart-model'
import { COLLAPSED_HEIGHT } from './panes'
import { DEFAULT_OPTIONS, mergeOptions, PRICE_VOLUME, type Bar } from './types'

/** 第 index 根在价位 100 + index 有一笔主动买。 */
const bars: Bar[] = Array.from({ length: 50 }, (_, index) => {
  const price = 100 + index
  const levels = new Float64Array(PRICE_VOLUME.stride)
  levels.set([price, 1, 1, 1, 0])
  return { time: index * 60_000, open: price, high: price, low: price, close: price, volume: 1, priceVolumes: levels }
})

describe('按可见范围算的指标', () => {
  it('可见范围变了（平移）才重算，别的指标不跟着重算', () => {
    const model = new ChartModel({ footprint: { tickSize: 1 }, timeScale: { barSpacing: 10, rightOffset: 0 } })
    model.time.setWidth(100)
    model.setData(bars)
    model.setStudies([
      { id: 'vp', type: 'volume-profile-visible', inputs: { layout: 'ticks', rows: 1 } },
      { id: 'sma', type: 'sma' },
    ])
    model.ensureStudies()
    const [vp, sma] = model.studies
    const prices = () => vp.output!.marks!.profiles![0].rows.map((row) => row.price)
    const { from, to } = model.time.visibleRange()
    expect(prices()).toEqual(bars.slice(from, to + 1).map((bar) => bar.close))
    const before = sma.output
    model.time.scrollBars(-20)
    model.ensureStudies()
    const moved = model.time.visibleRange()
    expect(moved.from).toBeLessThan(from)
    expect(prices()).toEqual(bars.slice(moved.from, moved.to + 1).map((bar) => bar.close))
    expect(sma.output).toBe(before)
  })
})

describe('副图窗格的顺序、折叠与最大化', () => {
  function modelWithPanes() {
    const model = new ChartModel({ timeScale: { barSpacing: 10, rightOffset: 0 } })
    model.time.setWidth(100)
    model.setData(bars)
    model.setStudies([
      { id: 'rsi', type: 'rsi' },
      { id: 'sma', type: 'sma' },
      { id: 'macd', type: 'macd' },
      { id: 'cci', type: 'cci' },
    ])
    model.layoutPanes(401)
    return model
  }
  const ids = (model: ChartModel) => model.panes.map((pane) => pane.id)

  it('副图在指标的先后里排，叠加指标不占窗格', () => {
    expect(ids(modelWithPanes())).toEqual(['main', 'rsi', 'macd', 'cci'])
  })

  it('上移 / 下移：跟相邻的副图换位，返回换位的那一格；在头 / 尾、不认识的返回 null；叠加指标的先后不变', () => {
    const model = modelWithPanes()
    expect(model.movePane('macd', -1)).toBe('rsi')
    expect(ids(model)).toEqual(['main', 'macd', 'rsi', 'cci'])
    expect(model.studies.map((state) => state.spec.id)).toEqual(['macd', 'sma', 'rsi', 'cci'])
    expect(model.movePane('macd', -1)).toBeNull()
    expect(model.movePane('cci', 1)).toBeNull()
    expect(model.movePane('nope', 1)).toBeNull()
    expect(model.movePane('rsi', 1)).toBe('cci')
    expect(ids(model)).toEqual(['main', 'macd', 'cci', 'rsi'])
    // 格顶对着新的先后重排了。
    const tops = model.panes.map((pane) => pane.box.top)
    expect(tops).toEqual([...tops].sort((a, b) => a - b))
  })

  it('换位后各格带着自己的高度（拖过的伸缩系数）与价格轴走', () => {
    const model = modelWithPanes()
    // main、rsi、macd、cci
    model.setStretches([3, 2, 1, 4])
    const scale = model.paneById('cci')!.price
    model.movePane('cci', -1)
    expect(model.panes.map((pane) => pane.id)).toEqual(['main', 'rsi', 'cci', 'macd'])
    expect(model.panes.map((pane) => pane.stretch)).toEqual([3, 2, 4, 1])
    expect(model.paneById('cci')!.price).toBe(scale)
  })

  it('折叠：这一格收成细条，别的格分走空出来的高度，展开后高度回来', () => {
    const model = modelWithPanes()
    const before = model.panes.map((pane) => pane.box.height)
    model.setPaneLayout({ collapsed: ['macd'], maximized: null })
    expect(model.paneById('macd')!.collapsed).toBe(true)
    expect(model.paneById('macd')!.box.height).toBe(COLLAPSED_HEIGHT)
    expect(model.paneById('rsi')!.collapsed).toBe(false)
    expect(model.paneById('rsi')!.box.height).toBeGreaterThan(before[1])
    const last = model.panes[model.panes.length - 1]
    expect(last.box.top + last.box.height).toBe(401)
    model.setPaneLayout({ collapsed: [], maximized: null })
    expect(model.panes.map((pane) => pane.box.height)).toEqual(before)
  })

  it('最大化：其余格（含主图）都收成细条，这一格占满；还原后恢复，各格自己的折叠还在', () => {
    const model = modelWithPanes()
    model.setPaneLayout({ collapsed: ['cci'], maximized: 'macd' })
    expect(model.panes.map((pane) => pane.collapsed)).toEqual([true, true, false, true])
    expect(model.paneById('macd')!.box.height).toBe(401 - 3 - 3 * COLLAPSED_HEIGHT)
    expect(model.paneInfo(0).map((pane) => pane.maximized)).toEqual([false, false, true, false])
    model.setPaneLayout({ collapsed: ['cci'], maximized: null })
    expect(model.panes.map((pane) => pane.collapsed)).toEqual([false, false, false, true])
  })

  it('主图自己不能折叠；id 不认识的（指标已删、还没建出来）不起作用，建出来就生效', () => {
    const model = modelWithPanes()
    model.setPaneLayout({ collapsed: ['main', 'later'], maximized: 'gone' })
    expect(model.panes.map((pane) => pane.collapsed)).toEqual([false, false, false, false])
    expect(model.paneLayout().maximized).toBeNull()
    model.setStudies([
      { id: 'rsi', type: 'rsi' },
      { id: 'later', type: 'macd' },
    ])
    expect(model.paneById('later')!.collapsed).toBe(true)
  })

  it('指标换了：留下的格保留折叠与高度；最大化的指标删了，其余格回来', () => {
    const model = modelWithPanes()
    model.setPaneLayout({ collapsed: [], maximized: 'macd' })
    model.setStudies([
      { id: 'rsi', type: 'rsi' },
      { id: 'cci', type: 'cci' },
    ])
    expect(model.panes.map((pane) => pane.collapsed)).toEqual([false, false, false])
  })
})

describe('图上的按钮', () => {
  it('默认都是悬停时显示；改一个不动另一个', () => {
    expect(DEFAULT_OPTIONS.buttons).toEqual({ navigation: 'hover', pane: 'hover' })
    const merged = mergeOptions(DEFAULT_OPTIONS, { buttons: { pane: 'hidden' } })
    expect(merged.buttons).toEqual({ navigation: 'hover', pane: 'hidden' })
  })
})
