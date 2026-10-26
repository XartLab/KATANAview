// SPDX-License-Identifier: AGPL-3.0-only
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vite-plus/test'
import type { PanelContext, Settings } from '../kit/types'
import { effectiveAdjust, toggledAdjust } from './adjust-mode'
import { RangeBar } from './RangeBar'

// 底栏的 ADJ（复权开关，#460）：数据源声明能复权才出；开着时 aria-pressed；点它在不复权与前复权之间切。
// 点击后真的重新取了复权的柱，在 e2e/chart-adjust.spec.ts 里测。

function render(settings: Settings, adjustable: boolean) {
  const ctx = {
    settings: { barType: 'time', chartType: 'candles', adjust: 'none', ...settings },
    instance: { config: { layers: [] } },
  } as unknown as PanelContext
  return renderToStaticMarkup(<RangeBar ctx={ctx} adjustable={adjustable} />)
}

const adjButton = (html: string) => /<button[^>]*aria-label="复权"[^>]*>ADJ<\/button>/.exec(html)?.[0] ?? null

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

  it('非时间柱从逐笔建，开关灰掉', () => {
    expect(adjButton(render({ barType: 'range' }, true))).toContain('disabled')
    expect(adjButton(render({ chartType: 'orderFlow' }, true))).toContain('disabled')
    expect(adjButton(render({}, true))).not.toContain('disabled')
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
    expect(effectiveAdjust({ ...time, adjust: 'forward' }, { adjust: true })).toBe('forward')
    expect(effectiveAdjust({ ...time, adjust: 'backward' }, { adjust: true })).toBe('backward')
    expect(effectiveAdjust({ ...time, adjust: 'forward' }, { adjust: false })).toBe('none')
    expect(effectiveAdjust({ ...time, adjust: 'forward' }, {})).toBe('none')
    expect(effectiveAdjust({ ...time, adjust: 'forward' }, null)).toBe('none')
    expect(effectiveAdjust({ barType: 'range', adjust: 'forward' }, { adjust: true })).toBe('none')
    expect(effectiveAdjust({ ...time, adjust: 'sideways' }, { adjust: true })).toBe('none')
  })
})
