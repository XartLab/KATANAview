// SPDX-License-Identifier: AGPL-3.0-only
import { useEffect, useEffectEvent, useState } from 'react'
import { useLingui } from '@lingui/react/macro'
import { A2uiSurface, type ReactCatalogComponent } from '@a2ui/react/v0_9'
import { MessageProcessor } from '@a2ui/web_core/processing'
import { katanaCatalog, KATANA_CATALOG_ID } from '@katana-ui/react/a2ui'
import { createLinkHub, LinkGroupProvider } from '@katana-ui/react/blocks'
import { useInsightLabels } from '../../../ui/use-insight-labels'
import type { PricedFill } from './execution-cost'
import { fillData } from './fill-data'
import { fillKey, instanceKey } from './selection'
import type { StrategyInstance, StrategyView } from './types'

export function ExecutionFillLinks({
  instance,
  view,
  rows,
}: {
  instance: StrategyInstance
  view: StrategyView
  rows: PricedFill[]
}) {
  const { t, i18n } = useLingui()
  const data = fillData(instance, rows)
  // 图表和成交表共用同一批成交。目录的节点和图例都有上限，不能各自静默截断。
  if (!data.points.length) return <span role="status">{t`缺少成交时间、回报或合约规格，无法联动`}</span>
  if (data.nodes.length > 1000 || data.categories.length > 63)
    return <span role="status">{t`请先选择场所或缩短成交时段`}</span>
  return (
    <div className="kc-fill-links">
      {data.points.length < rows.length && (
        <span>
          {t`已匹配成交`} {data.points.length}/{rows.length}
        </span>
      )}
      {data.handoffs.length < data.points.length && (
        <span>
          {t`可核对委托耗时`} {data.handoffs.length}/{data.points.length}
        </span>
      )}
      <LinkedCharts
        key={JSON.stringify([instanceKey(instance), rows[0].currency, i18n.locale, data.categories])}
        model={data}
        currency={rows[0].currency}
        view={view}
      />
    </div>
  )
}

function LinkedCharts({
  model,
  currency,
  view,
}: {
  model: ReturnType<typeof fillData>
  currency: string
  view: StrategyView
}) {
  const { t } = useLingui()
  const labels = useInsightLabels()
  const [links] = useState(() => ({ hub: createLinkHub(), dataLink: 'fills' }))
  const [processor] = useState(() => {
    const processor = new MessageProcessor<ReactCatalogComponent>([katanaCatalog], undefined, { version: '1.0' })
    const amount = t`单笔成交额` + ' · ' + currency
    const empty = t`暂无成交`
    const agents = [{ id: 'submit', name: t`委托` }, ...model.categories.map((c) => ({ id: c.key, name: c.label }))]
    const chart = (component: string, label: string, options: Record<string, unknown>, paths: string[]) => {
      const bindings = Object.fromEntries(paths.map((name) => [name, { '@path': '/' + name }]))
      processor.processMessages([
        {
          version: '1.0',
          createSurface: {
            surfaceId: component,
            catalogId: KATANA_CATALOG_ID,
            components: [{ id: 'root', component, label, ...options, ...bindings }],
            dataModel: Object.fromEntries(paths.map((name) => [name, []])),
          },
        },
      ])
    }
    chart('KatanaBranchGraph', t`委托与成交`, { empty }, ['nodes'])
    chart(
      'KatanaBeeswarm',
      t`分场所成交分布`,
      { categories: model.categories, metric: 'amount', metricLabel: amount, empty },
      ['data'],
    )
    chart(
      'KatanaAgentHandoffs',
      t`委托到成交耗时`,
      {
        agents,
        labels: {
          play: t`播放`,
          pause: t`暂停`,
          replay: t`重播`,
          seek: t`定位成交`,
          empty: t`缺少委托或成交时间`,
        },
      },
      ['handoffs'],
    )
    chart(
      'KatanaAiInsightCard',
      amount,
      { series: amount, labels, summary: t`按成交时刻排列，选择一笔查看原始回报`, source: t`成交台账` },
      ['points', 'drivers'],
    )
    chart(
      'KatanaDataGrid',
      t`联动成交明细`,
      {
        columns: [
          { id: 'label', title: t`委托与成交`, type: 'text', width: 196 },
          { id: 'amount', title: amount, type: 'number', digits: 2, width: 124 },
          { id: 'seconds', title: t`成交耗时（秒）`, type: 'number', digits: 3, width: 112 },
        ],
        selectable: true,
        selectLabels: { rowActions: t`成交操作`, selectedRows: t`已选成交` + ' {count}' },
        maxHeight: 208,
      },
      ['rows'],
    )
    return processor
  })
  const { hub, dataLink } = links
  const selected = view.fill && fillKey(view.fill)
  const pick = useEffectEvent(() => {
    const id = hub.get(dataLink).fill
    if (!id || id === selected || !model.points.some((p) => p.id === id)) return
    const fill = view.selected?.fills.find((f) => fillKey(f) === id)
    if (fill) view.pickFill(fill)
  })
  useEffect(
    () =>
      hub.subscribe(dataLink, (fields) => {
        if (fields.includes('fill')) pick()
      }),
    [hub, dataLink],
  )
  // 和分析面板一样，刷新写进各自的模型，不销毁交互状态，切实例则整组替换。
  useEffect(() => {
    for (const surface of processor.model.surfacesMap.values()) {
      for (const [name, rows] of Object.entries(model)) {
        if (surface.dataModel.get('/' + name) != null) surface.dataModel.set('/' + name, rows, true)
      }
    }
    const link = model.points.find((p) => p.id === selected)?.link
    hub.set(dataLink, {
      account: link?.account,
      strategy: link?.strategy,
      venue: link?.venue,
      symbol: link?.symbol,
      order: link?.order,
      fill: link?.fill,
    })
  }, [model, selected, processor, hub, dataLink])
  return (
    <LinkGroupProvider {...links}>
      {[...processor.model.surfacesMap.values()].map((s) => (
        <A2uiSurface key={s.id} surface={s} />
      ))}
    </LinkGroupProvider>
  )
}
