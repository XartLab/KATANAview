// SPDX-License-Identifier: AGPL-3.0-only
import { I18nProvider } from '@lingui/react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeAll, describe, expect, it } from 'vite-plus/test'
import { activateLocale, i18n } from '../../../i18n/i18n'
import type { PanelContext, Settings } from '../../kit/types'
import { adjustBlocked, effectiveAdjust, rescaledHint, toggledAdjust } from '../appearance/adjust-mode'
import { TimeframeRangeBar } from './TimeframeRangeBar'

// 底栏的 ADJ（复权开关，#460）：数据源声明能复权才出；开着时 aria-pressed；点它在不复权与前复权之间切。
// 点击后真的重新取了复权的柱，在 e2e/chart-adjust.spec.ts 里测。

const layer = (ref: string) => ({ id: ref, ref, hidden: false })

function render(settings: Settings, adjustable: boolean, layers: unknown[] = []) {
  const ctx = {
    settings: { barType: 'time', chartType: 'candles', timeframe: 'D', adjust: 'none', ...settings },
    instance: { config: { layers } },
  } as unknown as PanelContext
  return renderToStaticMarkup(
    <I18nProvider i18n={i18n}>
      <TimeframeRangeBar ctx={ctx} adjustable={adjustable} />
    </I18nProvider>,
  )
}

const adjButton = (html: string) => /<button[^>]*aria-label="复权"[^>]*>ADJ<\/button>/.exec(html)?.[0] ?? null

beforeAll(() => activateLocale('zh-CN'))

describe('底栏的 ADJ 开关', () => {
  it('数据源不支持复权：没有 ADJ 开关（存着前复权也一样）', () => {
    expect(adjButton(render({}, false))).toBeNull()
    expect(adjButton(render({ adjust: 'forward' }, false))).toBeNull()
    expect(render({ adjust: 'forward' }, false)).not.toContain('ADJ')
  })

  it('数据源支持复权：有开关，关着 aria-pressed=false，前、后复权时为 true', () => {
    expect(adjButton(render({}, true))).toContain('aria-pressed="false"')
    expect(adjButton(render({ adjust: 'forward' }, true))).toContain('aria-pressed="true"')
    expect(adjButton(render({ adjust: 'backward' }, true))).toContain('aria-pressed="true"')
  })

  it('柱从逐笔建（非时间柱、Order Flow、日内足迹、要逐笔的指标）：开关灰掉、不算开着，写原因', () => {
    const blocked = (html: string | null) =>
      html?.includes('disabled') === true &&
      html.includes('aria-pressed="false"') &&
      html.includes('title="这张图的柱从逐笔建，没有复权"')
    expect(blocked(adjButton(render({ barType: 'range', adjust: 'forward' }, true)))).toBe(true)
    expect(blocked(adjButton(render({ chartType: 'orderFlow', adjust: 'forward' }, true)))).toBe(true)
    expect(blocked(adjButton(render({ chartType: 'footprint', timeframe: 'M5', adjust: 'forward' }, true)))).toBe(true)
    expect(
      blocked(adjButton(render({ timeframe: 'M5', adjust: 'forward' }, true, [layer('cluster-statistics')]))),
    ).toBe(true)
    expect(adjButton(render({}, true))).not.toContain('disabled')
    // 日线以上的足迹走数据源的 K 线（chartRule 是 null），能复权
    expect(adjButton(render({ chartType: 'footprint', timeframe: 'W', adjust: 'forward' }, true))).toContain(
      'aria-pressed="true"',
    )
  })
})

describe('复权标注', () => {
  const note = (html: string) => /data-testid="chart-adjust-note"[^>]*>([^<]*)</.exec(html)?.[1] ?? null
  it('开着时 ADJ 左边写方式与因子日期；没有数据源可取因子时写「因子日期未知」，不猜；关着、灰着时不写', () => {
    expect(note(render({ adjust: 'forward' }, true))).toBe('前复权 · 因子日期未知')
    expect(note(render({ adjust: 'backward' }, true))).toBe('后复权 · 因子日期未知')
    expect(adjButton(render({ adjust: 'forward' }, true))).toContain(
      'title="复权：前复权。点一下关（前复权 · 因子日期未知）"',
    )
    expect(note(render({}, true))).toBeNull()
    expect(note(render({ barType: 'range', adjust: 'forward' }, true))).toBeNull()
  })
})

describe('复权方式', () => {
  it('开关：关着点开成前复权，开着（前或后复权）点一下关', () => {
    expect(toggledAdjust('none')).toBe('forward')
    expect(toggledAdjust('forward')).toBe('none')
    expect(toggledAdjust('backward')).toBe('none')
  })

  it('带给数据源的：数据源不支持、非时间柱、存的值认不得都是不复权', () => {
    const time = { barType: 'time' }
    expect(effectiveAdjust({ ...time, adjust: 'forward' }, { adjust: true }, [])).toBe('forward')
    expect(effectiveAdjust({ ...time, adjust: 'backward' }, { adjust: true }, [])).toBe('backward')
    expect(effectiveAdjust({ ...time, adjust: 'forward' }, { adjust: false }, [])).toBe('none')
    expect(effectiveAdjust({ ...time, adjust: 'forward' }, {}, [])).toBe('none')
    expect(effectiveAdjust({ ...time, adjust: 'forward' }, null, [])).toBe('none')
    expect(effectiveAdjust({ barType: 'range', adjust: 'forward' }, { adjust: true }, [])).toBe('none')
    expect(effectiveAdjust({ ...time, adjust: 'sideways' }, { adjust: true }, [])).toBe('none')
    // 跟 ChartBody 选取数路径用同一个判断（shared.ts 的 chartRule）：走逐笔的都不复权
    const intraday = { ...time, timeframe: 'M5', chartType: 'candles' }
    expect(effectiveAdjust({ ...intraday, adjust: 'forward' }, { adjust: true }, [])).toBe('forward')
    expect(effectiveAdjust({ ...intraday, chartType: 'footprint', adjust: 'forward' }, { adjust: true }, [])).toBe(
      'none',
    )
    expect(effectiveAdjust({ ...intraday, adjust: 'backward' }, { adjust: true }, [layer('cluster-statistics')])).toBe(
      'none',
    )
    expect(adjustBlocked(intraday, [])).toBeNull()
    expect(adjustBlocked({ ...intraday, chartType: 'orderFlow' }, [])).toBe('这张图的柱从逐笔建，没有复权')
  })
})

describe('复权的原因文案切到英文', () => {
  it('逐笔建柱与后复权的两句都有英文', async () => {
    await activateLocale('en')
    try {
      expect(adjustBlocked({ barType: 'range' }, [])).toBe(
        "This chart builds bars from trades, so adjustment doesn't apply",
      )
      expect(rescaledHint()).toMatch(/^Back-adjusted chart prices/)
    } finally {
      await activateLocale('zh-CN')
    }
  })
})
