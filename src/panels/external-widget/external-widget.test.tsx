// SPDX-License-Identifier: AGPL-3.0-only
import { I18nProvider } from '@lingui/react'
import { renderToString } from 'react-dom/server'
import { describe, expect, it } from 'vite-plus/test'
import { i18n } from '../../i18n/i18n'
import { catalogItem } from '../catalog'
import { resolveSettings } from '../kit/config'
import type { PanelContext } from '../kit/types'
import { isBuilt, specFor } from '../registry'
import { ExternalWidgetBody } from './ExternalWidgetBody'
import {
  WIDGET_IDS,
  needsSymbol,
  screenerMarket,
  scriptUrl,
  sourceText,
  widgetConfig,
  widgetLocale,
  widgetTheme,
  type WidgetId,
} from './external-widget-model'
import { externalWidgetSpec } from './spec'

// 外部小组件（#727）：每种小组件的配置只用 TradingView 认的参数，面板头不论连没连上都带来源文字。

/**
 * TradingView 认的参数（2026-10-26 读）：每个加载脚本 embed-widget-<名>.js 的 propertiesToWorkWith，
 * 加上脚本另外放进地址的 locale（propertiesToAddToGetParams）。头条新闻（timeline）再加 widget-docs 的
 * tutorials/iframe/build-page/widget-integration 完整代码里的 feedMode、locale。
 */
const DOCUMENTED: Record<string, readonly string[]> = {
  'stock-heatmap': [
    'dataSource',
    'exchanges',
    'grouping',
    'blockSize',
    'blockColor',
    'activeGroup',
    'displaySettings',
    'hasTopBar',
    'isDataSetEnabled',
    'isZoomEnabled',
    'hasSymbolTooltip',
    'isMonoSize',
    'autosize',
    'width',
    'height',
    'symbolUrl',
    'colorTheme',
    'locale',
    'customer',
  ],
  'crypto-coins-heatmap': [
    'dataSource',
    'blockSize',
    'blockColor',
    'displaySettings',
    'hasTopBar',
    'isDataSetEnabled',
    'isZoomEnabled',
    'hasSymbolTooltip',
    'isMonoSize',
    'autosize',
    'width',
    'height',
    'symbolUrl',
    'colorTheme',
    'locale',
    'customer',
  ],
  'etf-heatmap': [
    'dataSource',
    'blockSize',
    'blockColor',
    'grouping',
    'displaySettings',
    'hasTopBar',
    'isDataSetEnabled',
    'isZoomEnabled',
    'hasSymbolTooltip',
    'isMonoSize',
    'autosize',
    'width',
    'height',
    'symbolUrl',
    'colorTheme',
    'locale',
    'customer',
  ],
  'forex-cross-rates': [
    'colorTheme',
    'currencies',
    'customer',
    'disableCrossClickHref',
    'height',
    'largeChartUrl',
    'locale',
    'width',
    'backgroundColor',
  ],
  'forex-heat-map': [
    'colorTheme',
    'currencies',
    'customer',
    'disableCrossClickHref',
    'frameElementId',
    'height',
    'isTransparent',
    'largeChartUrl',
    'locale',
    'width',
    'backgroundColor',
  ],
  screener: [
    'colorTheme',
    'customer',
    'defaultColumn',
    'defaultScreen',
    'displayCurrency',
    'height',
    'largeChartUrl',
    'locale',
    'market',
    'screener_type',
    'showToolbar',
    'isTransparent',
    'width',
  ],
  events: [
    'countryFilter',
    'currencyFilter',
    'height',
    'importanceFilter',
    'locale',
    'width',
    'colorTheme',
    'isTransparent',
    'customer',
  ],
  timeline: [
    'width',
    'height',
    'market',
    'symbol',
    'colorTheme',
    'isTransparent',
    'displayMode',
    'largeChartUrl',
    'customer',
    'feedMode',
    'locale',
  ],
  'symbol-info': [
    'symbol',
    'width',
    'height',
    'locale',
    'colorTheme',
    'isTransparent',
    'autosize',
    'largeChartUrl',
    'customer',
  ],
  'symbol-profile': ['width', 'height', 'symbol', 'colorTheme', 'isTransparent', 'locale', 'largeChartUrl', 'customer'],
  financials: [
    'width',
    'height',
    'autosize',
    'symbol',
    'locale',
    'colorTheme',
    'isTransparent',
    'displayMode',
    'largeChartUrl',
    'customer',
    'columns',
    'fieldGroups',
  ],
  'technical-analysis': [
    'height',
    'interval',
    'locale',
    'symbol',
    'isTransparent',
    'colorTheme',
    'width',
    'largeChartUrl',
    'showIntervalTabs',
    'displayMode',
    'customer',
  ],
}

const script = (id: WidgetId) => /embed-widget-(.+)\.js$/.exec(scriptUrl(id))![1]!
const input = (widget: WidgetId) =>
  ({
    widget,
    symbol: 'NYSE:IBM',
    market: 'all',
    palette: { background: '#141311' },
    locale: 'zh-CN',
    theme: 'console',
  }) as const

function ctx(settings: Record<string, string> = {}): PanelContext {
  return { settings: resolveSettings(externalWidgetSpec, settings), market: 'all' } as unknown as PanelContext
}
const render = (settings: Record<string, string>, failed?: boolean) =>
  renderToString(
    <I18nProvider i18n={i18n}>
      <ExternalWidgetBody ctx={ctx(settings)} {...(failed === undefined ? {} : { failed })} />
    </I18nProvider>,
  )

describe('外部小组件的配置', () => {
  it('内置 13 种，每种的加载脚本都在 TradingView 的 external-embedding 下', () => {
    expect(WIDGET_IDS).toHaveLength(13)
    for (const id of WIDGET_IDS)
      expect(scriptUrl(id)).toMatch(/^https:\/\/s3\.tradingview\.com\/external-embedding\/embed-widget-[a-z-]+\.js$/)
  })

  it.each(WIDGET_IDS)('%s 只用 TradingView 认的参数，语言 zh_CN、深色主题', (id) => {
    const config = widgetConfig(input(id))
    const documented = DOCUMENTED[script(id)]
    expect(documented, `${script(id)} 没有登记参数`).toBeDefined()
    for (const key of Object.keys(config)) expect(documented, `${id} 的 ${key}`).toContain(key)
    expect(config).toMatchObject({ locale: 'zh_CN', colorTheme: 'dark' })
  })

  it('品种类的四种带 TradingView 代码，其余不带；没填代码用 TradingView 的默认', () => {
    for (const id of WIDGET_IDS) {
      const config = widgetConfig(input(id))
      if (needsSymbol(id)) expect(config.symbol).toBe('NYSE:IBM')
      else expect(config).not.toHaveProperty('symbol')
    }
    expect(widgetConfig({ ...input('technicalAnalysis'), symbol: '  ' }).symbol).toBe('NASDAQ:AAPL')
  })

  it('各自的默认：热力图的数据源，加密筛选器的类型，技术分析的周期', () => {
    expect(widgetConfig(input('stockHeatmap'))).toMatchObject({
      dataSource: 'SPX500',
      grouping: 'sector',
      autosize: true,
    })
    expect(widgetConfig(input('cryptoHeatmap'))).toMatchObject({ dataSource: 'Crypto', blockSize: 'market_cap_calc' })
    expect(widgetConfig(input('etfHeatmap'))).toMatchObject({ dataSource: 'AllUSEtf', grouping: 'asset_class' })
    expect(widgetConfig(input('cryptoScreener'))).toMatchObject({ screener_type: 'crypto_mkt', market: 'crypto' })
    expect(widgetConfig(input('topStories'))).toMatchObject({ feedMode: 'all_symbols' })
    expect(widgetConfig(input('technicalAnalysis'))).toMatchObject({ interval: '15m', showIntervalTabs: true })
  })

  it('颜色取 token：外汇两种用面板底色，其余透明', () => {
    expect(widgetConfig(input('forexCrossRates')).backgroundColor).toBe('#141311')
    expect(widgetConfig(input('forexHeatmap')).backgroundColor).toBe('#141311')
    expect(widgetConfig({ ...input('forexHeatmap'), palette: { background: '' } })).not.toHaveProperty(
      'backgroundColor',
    )
    for (const id of ['screener', 'economicCalendar', 'topStories', 'symbolInfo', 'companyProfile'] as const)
      expect(widgetConfig(input(id)).isTransparent).toBe(true)
  })

  // 「功能不在就会失败」：把 widgetLocale 写死回 zh_CN，下面头一条立刻红。
  it('语言跟界面（#1298）：英文界面 en，中文 zh_CN，不认识的语言 en', () => {
    expect(widgetConfig({ ...input('economicCalendar'), locale: 'en' }).locale).toBe('en')
    expect(widgetConfig({ ...input('economicCalendar'), locale: 'zh-CN' }).locale).toBe('zh_CN')
    expect(widgetConfig({ ...input('economicCalendar'), locale: 'ja' }).locale).toBe('en')
    expect(widgetLocale('en-US')).toBe('en')
    expect(widgetLocale('zh')).toBe('zh_CN')
    expect(widgetLocale('x-ids')).toBe('en')
    for (const id of WIDGET_IDS) expect(widgetConfig({ ...input(id), locale: 'en' }).locale, id).toBe('en')
  })

  it('配色由主题给出（#1298）：现在两个主题都是暗色，不认识的按默认主题', () => {
    expect(widgetTheme('console')).toBe('dark')
    expect(widgetTheme('graphite')).toBe('dark')
    expect(widgetTheme(undefined)).toBe('dark')
    expect(widgetTheme('no-such-theme')).toBe('dark')
    for (const id of WIDGET_IDS)
      expect(widgetConfig({ ...input(id), theme: 'graphite' }).colorTheme, id).toBe(widgetTheme('graphite'))
  })

  it('筛选器的市场跟着工作区', () => {
    expect(widgetConfig({ ...input('screener'), market: 'crypto' }).market).toBe('crypto')
    expect(screenerMarket('forex')).toBe('forex')
    expect(screenerMarket('cn')).toBe('china')
    expect(screenerMarket('all')).toBe('america')
  })
})

describe('外部小组件面板', () => {
  it('目录里「网页」那一格叫外部小组件，已实装，没有联动组工具', () => {
    expect(catalogItem('web')?.name).toBe('外部小组件')
    expect(isBuilt('web')).toBe(true)
    expect(specFor('web')).toBe(externalWidgetSpec)
    expect(externalWidgetSpec.tools!.map((tool) => tool.id)).toEqual(['settings'])
    expect(resolveSettings(externalWidgetSpec, {})).toEqual({ widget: 'stockHeatmap', tvSymbol: 'NASDAQ:AAPL' })
  })

  it.each(WIDGET_IDS)('%s：面板头一定带来源文字，连得上连不上都在', (widget) => {
    expect(sourceText()).toBe('TradingView 数据 · 只做参考')
    const ok = render({ widget })
    expect(ok).toContain('TradingView 数据 · 只做参考')
    expect(ok).toContain(`data-widget="${widget}"`)
    const failed = render({ widget }, true)
    expect(failed).toContain('TradingView 数据 · 只做参考')
    expect(failed).toContain('连不上 TradingView')
  })
})
