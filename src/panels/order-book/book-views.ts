// SPDX-License-Identifier: AGPL-3.0-only
import { BOOK_COLORS } from '../kit/market/book-defaults'
import { msg } from '@lingui/core/macro'
import { resolveColumns } from '../kit/config'
import { withColumnGroup } from '../kit/table/column-groups'
import type { FieldSpec, PanelConfig, PanelContext, PanelSpec, Settings } from '../kit/types'

// 一个工作区面板，三个数据视图。分组、数量单位、品种共用；DOM 的行高、列序等可单独调。
// 复用订单流包已登记的画家与交易入口，不另起交易通道。
export type BookViews = { delta: PanelSpec; dom: PanelSpec }
const shared = (key: string) => key === 'units' || key === 'grouping'
const domKey = (key: string) => (shared(key) ? key : 'dom_' + key)

const domStyle = (settings: Settings = {}) =>
  Object.fromEntries(
    Object.entries(settings)
      .filter(([key]) => key !== 'tradeBar')
      .map(([key, value]) => [domKey(key), value]),
  )

export function combineViews(book: Omit<PanelSpec, 'Body'>, { dom, delta }: BookViews) {
  const open = dom.presets?.find((p) => p.name === 'OpenMarket DOM')
  const full = dom.presets?.find((p) => p.name === 'KATANA DOM')
  const visible = open?.columns ?? ['bids', 'price', 'asks']
  const fields: FieldSpec[] = [
    {
      key: 'view',
      label: msg`订单簿视图`,
      type: 'enum',
      default: 'book',
      tab: 'display',
      options: [
        ['book', msg`订单簿`],
        ['delta', 'Delta'],
        ['dom', 'DOM'],
      ],
    },
    ...book.fields,
    ...delta.fields.filter((f) => !shared(f.key)).map((f) => ({ ...f, tab: 'delta' })),
    ...dom.fields
      .filter((f) => !shared(f.key))
      .map((f) => {
        const value = f.key === 'tradeBar' ? false : (open?.settings[f.key] ?? f.default)
        return { ...f, tab: 'dom', key: domKey(f.key), default: value } as FieldSpec
      }),
  ]
  return {
    fields,
    tabs: [...book.tabs, ['delta', 'Delta'], ['dom', 'DOM']] as const,
    columnInView: (id: string, config: PanelConfig) =>
      config.settings.view !== 'delta' && id.startsWith('dom_') === (config.settings.view === 'dom'),
    columns: [
      ...withColumnGroup(msg`订单簿`, book.columns ?? []),
      ...withColumnGroup(
        'DOM',
        (dom.columns ?? []).map((c) => ({ ...c, id: domKey(c.id), visible: visible.includes(c.id) })),
      ),
    ],
    presets: book.presets?.map((p) => {
      const classic = p.name !== 'OpenMarket'
      const layout = classic ? full : open
      return {
        ...p,
        settings: {
          ...p.settings,
          ...domStyle(layout?.settings),
          deltaUpColor: classic ? '' : BOOK_COLORS.bid,
          deltaDownColor: classic ? '' : BOOK_COLORS.ask,
        },
        columns: [...(p.columns ?? []), ...(layout?.columns ?? visible).map(domKey)],
      }
    }),
    dialogs: dom.dialogs,
    attention: dom.attention,
  }
}

export function domContext(ctx: PanelContext, spec: PanelSpec): PanelContext {
  const settings = Object.fromEntries(spec.fields.map((f) => [f.key, ctx.settings[domKey(f.key)] ?? f.default]))
  const columns = resolveColumns(ctx.spec.columns, ctx.instance.config.columns)
    .filter((c) => c.id.startsWith('dom_'))
    .map((c) => ({ ...c, id: c.id.slice(4) }))
  return {
    ...ctx,
    spec,
    settings,
    instance: { ...ctx.instance, config: { ...ctx.instance.config, columns } },
    dispatch: (action) => ctx.dispatch(action.type === 'set' ? { ...action, key: domKey(action.key) } : action),
  }
}
