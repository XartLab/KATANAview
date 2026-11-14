// SPDX-License-Identifier: MIT
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vite-plus/test'
import { sparkPoints, sparkY } from '../katana/sparkline'
import { ConsensusBlock, countConsensus, FlowGauges, Meter, RegimeBand, RegimeStrip, SparkTile } from './index'
import { depthHeights, signedSpan } from './flow-gauges'
import { meterShare } from './meter'
import { regimeSpans } from './regime-strip'
import { sparkTileShape } from './spark-tile'

// 结构与纯函数；颜色读 token、data-updown 互换、阻止项有字，在浏览器里查（e2e/ui-gallery.spec.ts）。

describe('SparkTile', () => {
  it('sparkPoints 给了范围就按范围排：同一刻度下阈值线与折线对得上', () => {
    expect(sparkPoints([0, 10], 100, 24, [0, 20])).toBe(
      `0.00,${sparkY(0, 0, 20, 24).toFixed(2)} 100.00,${sparkY(10, 0, 20, 24).toFixed(2)}`,
    )
    expect(sparkPoints([1, 2], 100, 24)).toBe('0.00,22.00 100.00,2.00')
  })

  it('阈值也算进纵向的高低：阈值比数据都高时，折线落在下半', () => {
    const shape = sparkTileShape([1, 2, 3], 10)!
    expect(shape.thresholdY).toBeCloseTo(2)
    expect(shape.endY).toBeGreaterThan(shape.thresholdY!)
    expect(sparkTileShape([1], undefined)).toBeNull()
  })

  it('没有数据：数值写「—」、线的位置写「—」，不画折线；读屏名照调用方传的', () => {
    const html = renderToStaticMarkup(<SparkTile label="NET" value={null} series={[]} sparkLabel="no data" />)
    expect(html).toContain('is-empty')
    expect(html).not.toContain('<polyline')
    expect(html).toContain('aria-label="no data"')
  })

  it('变化是带符号的 ChangeText（箭头：方向不只靠颜色）；有阈值画虚线；状态写进 data-state；给 onClick 才是按钮', () => {
    const html = renderToStaticMarkup(
      <SparkTile
        label="X"
        value="1"
        series={[1, 2, 3]}
        sparkLabel="s"
        delta={1.5}
        threshold={2.5}
        state="near"
        note="near cap"
      />,
    )
    expect(html).toContain('+1.50%')
    expect(html).toContain('▲')
    expect(html).toContain('k-spark-tile-limit')
    expect(html).toContain('data-state="near"')
    expect(html).toContain('near cap')
    expect(html).not.toContain('<button')
    expect(
      renderToStaticMarkup(<SparkTile label="X" value="1" series={[]} sparkLabel="s" onClick={() => {}} />),
    ).toContain('<button')
  })
})

describe('Meter', () => {
  it('meterShare 越界贴边、非有限数按 0', () => {
    expect(meterShare(50)).toBe(0.5)
    expect(meterShare(150)).toBe(1)
    expect(meterShare(-3)).toBe(0)
    expect(meterShare(Number.NaN)).toBe(0)
    expect(meterShare(5, 0)).toBe(0)
  })

  it('bar：名字与数永远在，role=meter 带读数；默认写四舍五入的百分数；tone 写进 data-tone', () => {
    const html = renderToStaticMarkup(<Meter label="LOAD" value={72.4} tone="ok" />)
    expect(html).toContain('LOAD')
    expect(html).toContain('72%')
    expect(html).toContain('role="meter"')
    expect(html).toContain('aria-valuenow="72.4"')
    expect(html).toContain('data-tone="ok"')
    expect(html).toContain('width:72.4%')
  })

  it('sync：右侧大百分比与琥珀刻度；刻度的读屏名进 valuetext', () => {
    const html = renderToStaticMarkup(<Meter label="PAPER" value={40} display="sync" mark={60} markLabel="review" />)
    expect(html).toContain('k-meter-big')
    expect(html).toContain('k-meter-mark')
    expect(html).toContain('left:60%')
    expect(html).toContain('review 60%')
  })

  it('gauge：指针位置、0 到 100 的五个刻度', () => {
    const html = renderToStaticMarkup(<Meter label="RS" value={94} display="gauge" />)
    expect(html).toContain('k-meter-pin')
    expect(html.match(/<span>\d+<\/span>/g)).toHaveLength(5)
  })
})

describe('FlowGauges', () => {
  it('signedSpan：正数从中线往右、负数往左；越界贴边；null 不画', () => {
    expect(signedSpan(62)).toEqual({ left: 50, width: 31 })
    expect(signedSpan(-18)).toEqual({ left: 41, width: 9 })
    expect(signedSpan(250)).toEqual({ left: 50, width: 50 })
    expect(signedSpan(null)).toBeNull()
  })

  it('depthHeights：按两边最大的一档排；全空是 null（N/A）', () => {
    expect(depthHeights([10, 5], [20])).toEqual({ bids: [50, 25], asks: [100] })
    expect(depthHeights([], [])).toBeNull()
    expect(depthHeights([0], [0])).toBeNull()
  })

  it('窗口不足写 N/A、不画条、不填零；估算的写估算字并带 data-estimated', () => {
    const html = renderToStaticMarkup(
      <FlowGauges
        label="flow"
        gauges={[
          { kind: 'pressure', id: 'p', title: 'MP', value: null, valueText: '0' },
          { kind: 'priceChange', id: 'c', title: 'PC', value: 20, valueText: '+20', estimated: true },
          { kind: 'divergence', id: 'd', title: 'DD', rows: [{ window: '20m', cells: null, summary: 'no data' }] },
        ]}
      />,
    )
    expect(html).toContain('N/A')
    expect(html).not.toMatch(/>0</)
    expect(html).toContain('est.')
    expect(html).toContain('data-estimated="true"')
    expect(html).toContain('aria-label="20m: no data"')
  })
})

describe('RegimeStrip', () => {
  const segments = [
    { from: 0, to: 50, state: 'a' },
    { from: 50, to: 100, state: 'b', estimated: true },
  ]
  const states = [
    { id: 'a', name: 'Trend', color: 1 as const },
    { id: 'b', name: 'Range', color: 2 as const },
  ]

  it('regimeSpans：默认在最早与最晚之间线性排，无缝；自定义 scale；倒过来或带外的段不画', () => {
    expect(regimeSpans(segments).map((s) => s && [s.left, s.width])).toEqual([
      [0, 0.5],
      [0.5, 0.5],
    ])
    expect(regimeSpans(segments, (t) => t / 200).map((s) => s?.width)).toEqual([0.25, 0.25])
    expect(regimeSpans([{ from: 5, to: 5, state: 'a' }], () => 0.3)).toEqual([null])
  })

  it('色只读 series token；估算的段带标记；图例每个状态写名字', () => {
    const html = renderToStaticMarkup(
      <RegimeStrip segments={segments} states={states} label="regimes" current="b" currentText="now" />,
    )
    expect(html).toContain('var(--series-1)')
    expect(html).toContain('var(--series-2)')
    expect(html).not.toMatch(/signal-|pnl-|#[0-9a-f]{3,6}/i)
    expect(html).toContain('data-estimated="true"')
    expect(html).toContain('Trend')
    expect(html).toContain('now')
    expect(html).toContain('est.')
  })

  it('RegimeBand 只画带；activeState 让别的段变淡；给 onPickState 图例才是按钮', () => {
    const band = renderToStaticMarkup(<RegimeBand segments={segments} states={states} label="r" activeState="a" />)
    expect(band).not.toContain('<ul')
    expect(band.match(/data-dim/g)).toHaveLength(1)
    const strip = renderToStaticMarkup(
      <RegimeStrip segments={segments} states={states} label="r" onPickState={() => {}} activeState="a" />,
    )
    expect(strip).toContain('aria-pressed="true"')
    expect(strip).toContain('aria-pressed="false"')
  })
})

describe('ConsensusBlock', () => {
  const parties = [
    { key: 'g', label: 'GATEWAY', state: 'pass' as const, message: 'ok' },
    { key: 'a', label: 'ACCOUNT', state: 'blocked' as const, message: 'over cap', detail: 'limit 60' },
    { key: 'r', label: 'RULES', state: 'stale' as const, message: 'recheck' },
  ]

  it('countConsensus：未返回、超时、失效、评估中都不算通过', () => {
    expect(countConsensus(parties)).toEqual({ pass: 1, warn: 0, blocked: 1, open: 1 })
  })

  it('每一格有状态字（不只靠颜色）、一句话；阻止项的文字在标记里', () => {
    const html = renderToStaticMarkup(
      <ConsensusBlock label="c" parties={parties} verdict="blocked" verdictText="Blocked" hash={null} />,
    )
    expect(html).toContain('Blocked')
    expect(html).toContain('Re-check')
    expect(html).toContain('over cap')
    expect(html).toContain('data-verdict="blocked"')
    expect(html).toContain('—')
  })

  it('stateLabels 换字；有 detail 的格是按钮（aria-expanded），没有的不是', () => {
    const html = renderToStaticMarkup(
      <ConsensusBlock label="c" parties={parties} verdict="blocked" verdictText="x" stateLabels={{ blocked: 'NO' }} />,
    )
    expect(html).toContain('NO')
    expect(html.match(/<button/g)).toHaveLength(1)
    expect(html).toContain('aria-expanded="false"')
  })

  it('不画 detail，点开才画（初始不在）；点 hash 要给回调才是按钮', () => {
    const html = renderToStaticMarkup(
      <ConsensusBlock label="c" parties={parties} verdict="ok" verdictText="ok" hash="7f3a" onHashClick={() => {}} />,
    )
    expect(html).not.toContain('limit 60')
    expect(html).toContain('<button type="button" class="k-consensus-hash">7f3a')
  })
})
