// SPDX-License-Identifier: AGPL-3.0-only
import { afterAll, beforeAll, describe, expect, it } from 'vite-plus/test'
import { catalogs } from '../../i18n/i18n'
import type { PanelAction, PanelContext } from '../kit/types'
import {
  barRule,
  chartRule,
  chooseChartType,
  effectiveChartType,
  hideEntries,
  labelOf,
  BAR_TYPES,
  CHART_TYPES,
  FOOTPRINT_NAME,
  crosshairOptions,
  magnetRadius,
  footprintOptions,
  orderFlowOptions,
  orderFlowWindow,
  priceStep,
  tpoOptions,
  tradesFor,
} from './shared'

const layer = (ref: string) => ({ id: ref, ref, hidden: false })

describe('价格型柱（新价线图表、卡吉图、点数图）', () => {
  it('设置换成建柱规则：大小是线数 / 反转量 / 格子，点数图 的反转格数住在 pnfReversal', () => {
    expect(barRule({ barType: 'linebreak', barSize: 3, lineBreakMinutes: 15 })).toEqual({
      type: 'lineBreak',
      lines: 3,
      ms: 15 * 60_000,
    })
    // 分钟数没填用默认 5，超过一天夹回一天。
    expect(barRule({ barType: 'linebreak', barSize: 3 })).toMatchObject({ ms: 5 * 60_000 })
    expect(barRule({ barType: 'linebreak', barSize: 3, lineBreakMinutes: 99999 })).toMatchObject({ ms: 1440 * 60_000 })
    expect(barRule({ barType: 'kagi', barSize: 1000 })).toEqual({ type: 'kagi', ticks: 1000 })
    expect(barRule({ barType: 'pnf', barSize: 500, pnfReversal: 3, reversalValue: 99 })).toEqual({
      type: 'pointFigure',
      ticks: 500,
      reversal: 3,
    })
    // 反转格数没填用默认 3，不会是 0。
    expect(barRule({ barType: 'pnf', barSize: 500 })).toMatchObject({ reversal: 3 })
    expect(chartRule({ barType: 'kagi', barSize: 1000, chartType: 'candles' }, [])).toEqual({
      type: 'kagi',
      ticks: 1000,
    })
  })

  it('图型跟着柱类型走；Order Flow 一笔一根，不管柱类型', () => {
    expect(effectiveChartType({ barType: 'linebreak', chartType: 'candles' })).toBe('lineBreak')
    expect(effectiveChartType({ barType: 'kagi', chartType: 'candles' })).toBe('kagi')
    expect(effectiveChartType({ barType: 'pnf', chartType: 'footprint' })).toBe('pointFigure')
    expect(effectiveChartType({ barType: 'renko', chartType: 'hollow' })).toBe('hollow')
    expect(effectiveChartType({ barType: 'time', chartType: 'candles' })).toBe('candles')
    expect(effectiveChartType({ barType: 'kagi', chartType: 'orderFlow' })).toBe('orderFlow')
  })

  it('在图型菜单里选一个图型，就离开价格型柱、回到时间柱', () => {
    const actions: PanelAction[] = []
    const ctx = {
      settings: { barType: 'kagi', chartType: 'candles', timeframe: 'M5' },
      dispatch: (action: PanelAction) => (actions.push(action), { ok: true }),
    } as unknown as PanelContext
    chooseChartType(ctx, 'line')
    expect(actions).toEqual([
      { type: 'set', key: 'barType', value: 'time' },
      { type: 'set', key: 'chartType', value: 'line' },
    ])
    // 砖形图 这类自己不带图型的非时间柱不动。
    const renko: PanelAction[] = []
    chooseChartType(
      {
        settings: { barType: 'renko', chartType: 'candles' },
        dispatch: (action: PanelAction) => (renko.push(action), { ok: true }),
      } as unknown as PanelContext,
      'line',
    )
    expect(renko).toEqual([{ type: 'set', key: 'chartType', value: 'line' }])
  })
})

describe('图表什么时候从逐笔建柱', () => {
  it('足迹图型、或图上有集群统计（隐藏了也算）时，时间柱也从逐笔建，只到日线', () => {
    const time = { barType: 'time', timeframe: 'M5', chartType: 'candles' }
    expect(tradesFor(time, [])).toBeNull()
    expect(chartRule(time, [layer('rsi')])).toBeNull()
    expect(tradesFor({ ...time, chartType: 'footprint' }, [])).toBe('足迹')
    expect(tradesFor(time, [{ ...layer('cluster-statistics'), hidden: true }])).toBe('簇统计')
    expect(chartRule(time, [layer('cluster-statistics')])).toEqual({ type: 'time', ms: 5 * 60_000 })
    expect(chartRule({ ...time, timeframe: 'W' }, [layer('cluster-statistics')])).toBeNull()
  })

  it('要不要逐笔随参数变的指标按图层参数判：K 线量过滤按成交量不用逐笔，按 Delta 要', () => {
    const time = { chartType: 'candles', timeframe: '5' }
    expect(tradesFor(time, [layer('bars-volume-filter')])).toBeNull()
    expect(chartRule(time, [layer('bars-volume-filter')])).toBeNull()
    expect(tradesFor(time, [{ ...layer('bars-volume-filter'), params: { type: 'delta' } }])).toBe('K 线量过滤')
  })

  it('K 线形态只开 OHLC 的条件（方向、高度、成交量）不切逐笔建柱；开了 Delta 才切（#1156）', () => {
    const time = { chartType: 'candles', timeframe: '5' }
    const ohlc = { ...layer('bars-pattern'), params: { direction: 'bull', minHeightOn: true, minVolumeOn: true } }
    expect(tradesFor(time, [ohlc])).toBeNull()
    expect(chartRule(time, [ohlc])).toBeNull()
    expect(tradesFor(time, [layer('bars-pattern')])).toBeNull()
    expect(tradesFor(time, [{ ...ohlc, params: { ...ohlc.params, minDeltaOn: true } }])).not.toBeNull()
  })
})

describe('价格步长（价位合并）', () => {
  it('品种的最小价位乘价位合并；品种信息还不知道时没有', () => {
    const tenth = { venue: 'SIM', precision: 1, tickSize: 0.1 }
    expect(priceStep({}, tenth)).toBe(0.1)
    expect(priceStep({ priceMerge: '10' }, tenth)).toBe(1)
    expect(priceStep({ priceMerge: '25' }, tenth)).toBe(2.5)
    expect(priceStep({ priceMerge: '5' }, { venue: 'SIM', precision: 2, tickSize: 0.01 })).toBe(0.05)
    expect(priceStep({ priceMerge: '10' }, null)).toBeNull()
    expect(footprintOptions({ priceMerge: '10' }, tenth).tickSize).toBe(1)
  })

  it('最小价位不是精度的最后一位时按最小价位算（精度 2、最小价位 0.25；精度 2、最小价位 0.1）', () => {
    const quarter = { venue: 'SIM', precision: 2, tickSize: 0.25 }
    expect(priceStep({}, quarter)).toBe(0.25)
    expect(priceStep({ priceMerge: '2' }, quarter)).toBe(0.5)
    expect(priceStep({ priceMerge: '5' }, quarter)).toBe(1.25)
    expect(footprintOptions({}, quarter).tickSize).toBe(0.25)
    expect(priceStep({}, { venue: 'SIM', precision: 2, tickSize: 0.1 })).toBe(0.1)
  })
})

describe('TPO 的设置', () => {
  it('默认照 TradingView：1 天、价值区 70%、初始平衡 2 块、字母、合并、自动行高', () => {
    expect(tpoOptions({})).toEqual({
      period: 'day',
      sessionStart: 0,
      rows: null,
      valueArea: 0.7,
      initialBalance: 2,
      display: 'letters',
      split: false,
    })
  })

  it('改了的照设置；超出范围的夹住', () => {
    expect(
      tpoOptions({
        tpoPeriod: 'week',
        tpoSessionStart: 30,
        tpoAutoRows: false,
        tpoRows: 5,
        tpoValueArea: 0,
        tpoInitialBalance: 0,
        tpoDisplay: 'blocks',
        tpoSplit: true,
      }),
    ).toEqual({
      period: 'week',
      sessionStart: 23,
      rows: 5,
      valueArea: 0.01,
      initialBalance: 0,
      display: 'blocks',
      split: true,
    })
  })
})

describe('Order Flow 的设置', () => {
  it('一笔一根（默认合并同一毫秒同方向的），不管柱类型与周期；要逐笔；只加载最近 15 分钟', () => {
    const settings = { chartType: 'orderFlow', barType: 'tick', barSize: 500, timeframe: 'D' }
    expect(chartRule(settings, [])).toEqual({ type: 'trades', merge: true })
    expect(chartRule({ ...settings, orderFlowTrades: 'separated' }, [])).toEqual({ type: 'trades', merge: false })
    expect(tradesFor(settings, [])).toBe('Order Flow')
    expect([
      orderFlowWindow(settings),
      orderFlowWindow({ ...settings, orderFlowMinutes: '60' }),
      orderFlowWindow({ chartType: 'footprint' }),
    ]).toEqual([900_000, 3_600_000, null])
  })

  it('默认照 ATAS 的 Order Flow Indicator：圆、大小 10、小单画点、连线；大单门槛 0 是自动', () => {
    expect(orderFlowOptions({})).toEqual({ shape: 'circles', minVolume: 0, size: 10, small: true, line: true })
    expect(
      orderFlowOptions({
        orderFlowShape: 'rectangles',
        orderFlowMinVolume: 2.5,
        orderFlowSize: 500,
        orderFlowSmall: false,
        orderFlowLine: false,
      }),
    ).toEqual({ shape: 'rectangles', minVolume: 2.5, size: 200, small: false, line: false })
  })
})

describe('光标与磁吸 → 十字线选项', () => {
  it('默认是不吸附的十字线', () => {
    expect(crosshairOptions({})).toEqual({ mode: 'normal', snap: 'off' })
    expect(crosshairOptions({ cursor: 'crosshair', magnet: 'off' })).toEqual({ mode: 'normal', snap: 'off' })
  })

  it('圆点是 dot，箭头是 hidden，橡皮擦是 eraser（都不画线）；不认识的光标按十字线', () => {
    expect(crosshairOptions({ cursor: 'dot' }).mode).toBe('dot')
    expect(crosshairOptions({ cursor: 'arrow' }).mode).toBe('hidden')
    expect(crosshairOptions({ cursor: 'eraser' }).mode).toBe('eraser')
    expect(crosshairOptions({ cursor: 'demonstration' }).mode).toBe('normal')
  })

  it('磁吸的弱、强原样传给引擎，别的值当关', () => {
    expect(crosshairOptions({ magnet: 'weak' }).snap).toBe('weak')
    expect(crosshairOptions({ magnet: 'strong' }).snap).toBe('strong')
    expect(crosshairOptions({ magnet: 'always' }).snap).toBe('off')
    expect(crosshairOptions({ magnet: true }).snap).toBe('off')
  })

  it('磁吸范围越界夹进 10–100，不是数回到默认 50；十字线选项不带它', () => {
    expect(crosshairOptions({ magnet: 'weak', magnetRadius: 20 })).not.toHaveProperty('snapRadius')
    expect(magnetRadius({ magnetRadius: 60 })).toBe(60)
    expect(magnetRadius({ magnetRadius: 3 })).toBe(10)
    expect(magnetRadius({ magnetRadius: 500 })).toBe(100)
    expect(magnetRadius({ magnetRadius: 'wide' })).toBe(50)
    expect(magnetRadius({})).toBe(50)
  })
})

describe('图表常量与菜单切到英文', () => {
  beforeAll(() => catalogs.activate('en'))
  afterAll(() => catalogs.activate('zh-CN'))

  it('柱类型、图型、隐藏菜单显示英文', () => {
    expect(labelOf(BAR_TYPES, 'range')).toBe('Range')
    expect(labelOf(BAR_TYPES, 'pnf')).toBe('Point & Figure')
    expect(labelOf(CHART_TYPES, 'hollow')).toBe('Hollow candles')
    expect(labelOf([['footprint', FOOTPRINT_NAME]], 'footprint')).toBe('Footprint')
    const ctx = { settings: {}, dispatch: () => {} } as unknown as PanelContext
    expect(hideEntries(ctx).map((entry) => (entry.type === 'item' ? entry.label : ''))).toEqual([
      'Hide drawings',
      'Hide indicators',
      'Hide all',
    ])
  })
})
