// SPDX-License-Identifier: AGPL-3.0-only
// 「分钟信号」的定义（#3046 评审）：回放的设置（条件、标的、区间）存在 /params/replay，面板重开时 mergeParams 只认定义里声明过的键，
// 所以默认参数里要有 replay，不然刷新后回放设置丢了。
import { describe, expect, it } from 'vite-plus/test'
import { mergeParams } from './AnalysisSurface'
import { cnMinuteSignals } from './minute-signals-tool'

describe('分钟信号的默认参数', () => {
  it('存下的回放设置在重开时还在（默认参数里声明了 replay）', () => {
    const defaults = cnMinuteSignals().dataModel?.params as Record<string, unknown>
    const replay = { feature: 'pctVsPrevClose', op: 'crossUp', threshold: 2, universe: 'manual', codes: '600519' }
    expect(mergeParams(defaults, { page: 'replay', replay })).toEqual({ page: 'replay', replay })
  })
})
