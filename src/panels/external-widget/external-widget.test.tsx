// SPDX-License-Identifier: AGPL-3.0-only
import { readFileSync } from 'node:fs'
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
  'advanced-chart': [
    'container_id',
    'symbol',
    'interval',
    'timezone',
    'theme',
    'style',
    'locale',
    'allow_symbol_change',
    'backgroundColor',
    'gridColor',
    'autosize',
    'width',
    'height',
    'hide_volume',
    'whitelabel',
    'range',
    'hide_top_toolbar',
    'hide_side_toolbar',
    'hide_legend',
    'save_image',
    'watchlist',
    'editablewatchlist',
    'studies',
    'extended_hours',
    'details',
    'hotlist',
    'hideideasbutton',
    'widgetbar_width',
    'withdateranges',
    'customer',
    'venue',
    'symbology',
    'show_popup_button',
    'popup_height',
    'popup_width',
    'studies_overrides',
    'overrides',
    'enabled_features',
    'disabled_features',
    'publish_source',
    'whotrades',
    'referral_id',
    'no_referral_id',
    'fundamental',
    'percentage',
    'padding',
    'greyText',
    'horztouchdrag',
    'verttouchdrag',
    'support_host',
    'compareSymbols',
    'chartAriaLabel',
  ],
  'symbol-overview': [
    'symbols',
    'dateRanges',
    'locale',
    'chartOnly',
    'colorTheme',
    'isTransparent',
    'showVolume',
    'showMA',
    'hideDateRanges',
    'hideMarketStatus',
    'hideSymbolLogo',
    'scalePosition',
    'scaleMode',
    'fontFamily',
    'noTimeScale',
    'height',
    'width',
    'backgroundColor',
    'gridLineColor',
    'fontColor',
    'fontSize',
    'widgetFontColor',
    'chartType',
    'color',
    'colorGrowing',
    'colorFalling',
    'lineColor',
    'lineColorGrowing',
    'lineColorFalling',
    'topColor',
    'bottomColor',
    'upColor',
    'downColor',
    'borderUpColor',
    'borderDownColor',
    'wickUpColor',
    'wickDownColor',
    'volumeUpColor',
    'volumeDownColor',
    'lineType',
    'lineWidth',
    'valuesTracking',
    'changeMode',
    'dateFormat',
    'timeHoursFormat',
    'maLineColor',
    'maLineWidth',
    'maLength',
    'compareSymbol',
    'headerFontSize',
    'chartAriaLabel',
  ],
  'market-overview': [
    'belowLineFillColorFalling',
    'belowLineFillColorGrowing',
    'belowLineFillColorFallingBottom',
    'belowLineFillColorGrowingBottom',
    'changeDownColor',
    'changeNeutralColor',
    'changeUpColor',
    'chartAriaLabel',
    'colorTheme',
    'customer',
    'disableLastFallingFlash',
    'disableLastGrowingFlash',
    'gridLineColor',
    'height',
    'hideAbsoluteChange',
    'indexNameBold',
    'dateRange',
    'dateRangeOptions',
    'isTransparent',
    'largeChartUrl',
    'lastColor',
    'lastFallingFlashColor',
    'lastGrowingFlashColor',
    'locale',
    'onlyDescription',
    'paintLastWithChangeColors',
    'plotLineColorFalling',
    'plotLineColorGrowing',
    'scaleFontColor',
    'showChart',
    'showSymbolLogo',
    'showFloatingTooltip',
    'symbolActiveColor',
    'symbolDescriptionColor',
    'symbolSeparatorColor',
    'symbolShortNameColor',
    'tabActiveColor',
    'tabInactiveColor',
    'tabs',
    'tabSliderColor',
    'tickerColorFalling',
    'tickerColorGrowing',
    'valueBold',
    'valueTitleMarked',
    'width',
  ],
  'market-quotes': [
    'colorTheme',
    'customer',
    'height',
    'isTransparent',
    'largeChartUrl',
    'locale',
    'showSymbolLogo',
    'symbolsGroups',
    'width',
    'backgroundColor',
    'symbolLinkCapturing',
  ],
  hotlists: [
    'belowLineFillColorFalling',
    'belowLineFillColorGrowing',
    'belowLineFillColorFallingBottom',
    'belowLineFillColorGrowingBottom',
    'colorTheme',
    'customer',
    'exchange',
    'gridLineColor',
    'height',
    'dateRange',
    'isTransparent',
    'largeChartUrl',
    'locale',
    'plotLineColorFalling',
    'plotLineColorGrowing',
    'scaleFontColor',
    'showChart',
    'showSymbolLogo',
    'showFloatingTooltip',
    'symbolActiveColor',
    'symbolDescriptionColor',
    'symbolSeparatorColor',
    'symbolShortNameColor',
    'tickerColorFalling',
    'tickerColorGrowing',
    'width',
  ],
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
  it('内置 18 种，每种的加载脚本都在 TradingView 的 external-embedding 下', () => {
    expect(WIDGET_IDS).toHaveLength(18)
    for (const id of WIDGET_IDS)
      expect(scriptUrl(id)).toMatch(/^https:\/\/s3\.tradingview\.com\/external-embedding\/embed-widget-[a-z-]+\.js$/)
  })

  it.each(WIDGET_IDS)('%s 只用 TradingView 认的参数，语言 zh_CN、深色主题', (id) => {
    const config = widgetConfig(input(id))
    const documented = DOCUMENTED[script(id)]
    expect(documented, `${script(id)} 没有登记参数`).toBeDefined()
    for (const key of Object.keys(config)) expect(documented, `${id} 的 ${key}`).toContain(key)
    // 高级图表的配色参数叫 theme。
    expect(config).toMatchObject({ locale: 'zh_CN', [id === 'advancedChart' ? 'theme' : 'colorTheme']: 'dark' })
  })

  it('品种类的六种带 TradingView 代码，其余不带；没填代码用 TradingView 的默认', () => {
    for (const id of WIDGET_IDS) {
      const config = widgetConfig(input(id))
      if (id === 'symbolOverview') expect(config.symbols).toEqual([['NYSE:IBM', 'NYSE:IBM|1D']])
      else if (needsSymbol(id)) expect(config.symbol).toBe('NYSE:IBM')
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

  it('高级图表带画线工具栏、能换品种', () => {
    expect(widgetConfig(input('advancedChart'))).toMatchObject({
      symbol: 'NYSE:IBM',
      hide_side_toolbar: false,
      allow_symbol_change: true,
      backgroundColor: '#141311',
    })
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

  // 应用页面声明了深色，写 normal 会跟着变深色，浏览器就给透明的小组件垫白底（2026-12-30 实测）。
  it('iframe 的 color-scheme 明确写 light，深色界面里不出白底', () => {
    const css = readFileSync(new URL('../../styles/external-widget.css', import.meta.url), 'utf8')
    expect(css.match(/\.kc-xwidget-host iframe \{[^}]*\}/)?.[0]).toMatch(/^ {2}color-scheme: light;$/m)
  })

  it('市场总览与行情表自己给品种名，不用 TradingView 默认那组（名字有俄文、韩文）', () => {
    const tabs = widgetConfig(input('marketOverview')).tabs
    const groups = widgetConfig(input('marketData')).symbolsGroups
    expect(tabs).toContainEqual(
      expect.objectContaining({ symbols: expect.arrayContaining([{ s: 'SSE:000001', d: '上证指数' }]) }),
    )
    expect(groups).toContainEqual(
      expect.objectContaining({ symbols: expect.arrayContaining([{ name: 'SSE:000001', displayName: '上证指数' }]) }),
    )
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
      expect(
        widgetConfig({ ...input(id), theme: 'graphite' })[id === 'advancedChart' ? 'theme' : 'colorTheme'],
        id,
      ).toBe(widgetTheme('graphite'))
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
    expect(sourceText()).toBe('TradingView 数据 · 只做参考，不含持仓和下单')
    const ok = render({ widget })
    expect(ok).toContain('TradingView 数据 · 只做参考')
    expect(ok).toContain(`data-widget="${widget}"`)
    const failed = render({ widget }, true)
    expect(failed).toContain('TradingView 数据 · 只做参考')
    expect(failed).toContain('连不上 TradingView')
  })
})
