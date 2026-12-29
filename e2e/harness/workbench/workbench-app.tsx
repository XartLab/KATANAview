// SPDX-License-Identifier: AGPL-3.0-only
import { useEffect, useState, type ComponentType } from 'react'
import { ChartTradeBarStory } from './chart-trade-bar-story'
import { DrawingRailStory } from './drawing-rail-story'
import { IndicatorLegendStory } from './indicator-legend-story'
import { OrderLayerStory } from './order-layer-story'
import { RightDockStory } from './right-dock-story'

// 复用面板测试台和询价训练组件。这里不建立服务连接，也不装配账户。
function RfqStory() {
  return (
    <iframe
      title="现货多方询价"
      width="100%"
      height="780"
      src="./panel.html?kind=extensionWidget&story=rfq&connect=off&width=1140&height=740"
    />
  )
}

const STORIES: Record<string, { title: string; component: ComponentType }> = {
  'drawing-rail': { title: '左边 · 绘图栏', component: DrawingRailStory },
  'indicator-legend': { title: '指标 · 图例行', component: IndicatorLegendStory },
  'chart-trade-bar': { title: '图表下单条', component: ChartTradeBarStory },
  'order-layer': { title: '图上订单', component: OrderLayerStory },
  rfq: { title: '现货多方询价', component: RfqStory },
  'right-dock': { title: '右边 · 交易面板', component: RightDockStory },
}

const current = () => new URLSearchParams(location.search).get('c') ?? 'drawing-rail'

export function Workbench() {
  const [id, setId] = useState(current)
  useEffect(() => {
    const back = () => setId(current())
    addEventListener('popstate', back)
    return () => removeEventListener('popstate', back)
  }, [])
  const story = STORIES[id] ?? STORIES['drawing-rail']
  const Story = story.component
  return (
    <div className="kc-app">
      <div className="kc-wb">
        <nav className="kc-wb-nav" aria-label="组件">
          {Object.entries(STORIES).map(([key, item]) => (
            <a
              key={key}
              href={`?c=${key}`}
              aria-current={key === id ? 'page' : undefined}
              onClick={(event) => {
                event.preventDefault()
                history.pushState(null, '', `?c=${key}`)
                setId(key)
              }}
            >
              {item.title}
            </a>
          ))}
        </nav>
        <main className="kc-wb-stage" aria-label={story.title}>
          <Story />
        </main>
      </div>
    </div>
  )
}
