// SPDX-License-Identifier: AGPL-3.0-only
import { BOOK_COLORS, BOOK_SWATCHES } from '../kit/market/book-defaults'
import { msg } from '@lingui/core/macro'
import { resolveColumns } from '../kit/config'
import { withColumnGroup } from '../kit/table/column-groups'
import type { SettingsLayout } from '../kit/settings/settings-model'
import type { FieldSpec, PanelConfig, PanelContext, PanelSpec, Settings } from '../kit/types'

// 一个工作区面板，三个数据视图。分组、数量单位、品种共用；DOM 的行高、列序等可单独调。
// 复用订单流包已登记的画家与交易入口，不另起交易通道。
export type BookViews = { delta: PanelSpec; dom: PanelSpec }
const shared = (key: string) => key === 'linkPriceAxis' || key === 'units' || key === 'grouping'
const domKey = (key: string) => (shared(key) ? key : 'dom_' + key)

const domStyle = (settings: Settings = {}) =>
  Object.fromEntries(
    Object.entries(settings)
      .filter(([key]) => key !== 'tradeBar')
      .map(([key, value]) => [domKey(key), value]),
  )

// OpenMarket DOM 的四组列组合（OrderbookDOM-CnOIR4S9.js，2026-12-22）。
// 信号单独给一组常用列，交易动作、阈值与用户模板不随列组合改变。
export const columnSets = {
  classic: ['bids', 'buys', 'price', 'sells', 'asks', 'total', 'delta'],
  compact: ['bids', 'price', 'asks', 'total'],
  l3Focus: ['price', 'orderCount', 'signals', 'mbo', 'total'],
  full: [
    'bidChanges',
    'bids',
    'buys',
    'price',
    'sells',
    'asks',
    'askChanges',
    'recent',
    'session',
    'total',
    'delta',
    'signals',
    'orderCount',
    'mbo',
  ],
  signals: ['bidChanges', 'bids', 'price', 'asks', 'askChanges', 'recent', 'session', 'signals'],
}
const domGroups = (f: FieldSpec) => {
  if (f.tab === 'signals' || f.tab === 'internal') return { tab: f.tab }
  if (['theme', 'sensitivity'].includes(f.key)) return { tab: 'domColors', group: msg`热力图` }
  if (['bidBarColor', 'askBarColor', 'barOpacity'].includes(f.key)) return { tab: 'domColors', group: msg`深度条` }
  if (['bidFill', 'askFill', 'fillOpacity'].includes(f.key)) return { tab: 'domColors', group: msg`列底色` }
  if (f.type === 'color' && f.key !== 'centerLineColor') return { tab: 'domColors', group: msg`元素配色` }
  if (f.tab === 'trades') return { tab: 'trades' }
  return { tab: 'dom' }
}
const pages: SettingsLayout['pages'] = (config) => {
  if (config.settings.view === 'dom') return ['dom', 'columns', 'domColors', 'signals', 'l3', 'trades']
  if (config.settings.view === 'delta') return ['delta']
  return ['display', 'columns', 'colors', 'flow']
}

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
    ...book.fields.map((f) =>
      shared(f.key) ? { ...f, tab: 'shared' } : f.key === 'heatTheme' ? { ...f, swatches: BOOK_SWATCHES } : f,
    ),
    ...delta.fields.filter((f) => !shared(f.key)).map((f) => ({ ...f, tab: 'delta' })),
    ...dom.fields
      .filter((f) => !shared(f.key))
      .map((f) => {
        const value = f.key === 'tradeBar' ? false : (open?.settings[f.key] ?? f.default)
        return {
          ...f,
          ...domGroups(f),
          key: domKey(f.key),
          default: value,
          ...(f.key === 'theme'
            ? { swatches: { ...BOOK_SWATCHES, marine: BOOK_SWATCHES.ocean, ocean: BOOK_SWATCHES.default } }
            : {}),
        } as FieldSpec
      }),
  ]
  return {
    fields,
    tabs: [
      ...book.tabs,
      ['delta', 'Delta'],
      ['dom', msg`显示`],
      ['domColors', msg`配色`],
      ['signals', msg`信号`],
      ['l3', 'L3'],
      ['trades', msg`成交与交易`],
    ] as const,
    objectTabs: ['domColors', 'signals'],
    pages,
    columnInView: (id: string, config: PanelConfig) =>
      config.settings.view !== 'delta' && id.startsWith('dom_') === (config.settings.view === 'dom'),
    columns: [
      ...withColumnGroup(msg`订单簿`, book.columns ?? []),
      ...withColumnGroup(
        'DOM',
        (dom.columns ?? []).map((c) => ({ ...c, id: domKey(c.id), visible: visible.includes(c.id) })),
      ),
    ],
    presets: [
      ...(book.presets ?? []).map((p) => {
        const classic = p.name !== 'OpenMarket'
        const layout = classic ? full : open
        return {
          ...p,
          settings: {
            ...p.settings,
            ...domStyle(layout?.settings),
            deltaScope: classic ? 'range' : 'shared',
            deltaUpColor: classic ? '' : BOOK_COLORS.bid,
            deltaDownColor: classic ? '' : BOOK_COLORS.ask,
          },
          columns: [...(p.columns ?? []), ...(layout?.columns ?? visible).map(domKey)],
        }
      }),
      ...Object.entries(columnSets).map(([id, ids]) => ({
        name: 'DOM / ' + id,
        columns: ids.map(domKey),
        columnScope: (dom.columns ?? []).map((c) => domKey(c.id)),
        settings: {
          dom_depthLayout: 'split',
          dom_flowLayout: 'split',
          ...(id === 'signals' ? { dom_pullStack: true, dom_sessionVap: true, dom_recentTraded: true } : {}),
        },
      })),
    ],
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
