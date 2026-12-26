// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { EXAMPLE_SCRIPTS } from '../../analysis/script/examples'
import type { BacktestResult } from '../../connections/sources/research'
import { paramChanges, runFigures, sourceText } from './before-model'

const MA = EXAMPLE_SCRIPTS.find((item) => item.id === 'ma-cross')!.script
const trade = (exitBar: number | null) => ({ exitBar }) as BacktestResult['trades'][number]

describe('跟上一次比', () => {
  it('净盈亏含浮动，回撤从本金起算，只数平了仓的', () => {
    expect(runFigures({ equity: [990, 1100, 1040, 1060], trades: [trade(1), trade(null)] }, 1000)).toEqual({
      net: 60,
      drawdown: -60,
      trades: 1,
    })
    expect(runFigures({ equity: [990, 1005], trades: [] }, 1000)).toEqual({ net: 5, drawdown: -10, trades: 0 })
  })

  it('参数按默认值补齐了再比：没写的和写成默认值的一样', () => {
    const layer = (params: Record<string, number>) => ({ ref: 'script', script: MA, params })
    const [fast] = paramChanges(layer({ fast: 3 }), { script: MA })
    expect(fast).toMatchObject({ key: 'fast', after: '3' })
    expect(paramChanges(layer({ fast: Number(fast!.before) }), { script: MA })).toEqual([])
  })

  it('脚本改掉的参数写成去掉了', () => {
    const { inputs, ...rest } = JSON.parse(MA) as { inputs: { key: string }[] }
    const less = JSON.stringify({ ...rest, inputs: inputs.filter((item) => item.key !== 'slow') })
    // 去掉声明、源码还在用的脚本不合规，读不出参数：旧的全列为去掉了。
    expect(
      paramChanges({ ref: 'script', script: less }, { script: MA }).map((item) => [item.key, item.after]),
    ).toContainEqual(['slow', null])
  })

  it('自研脚本展开成多行，声明里改一个数只差一行', () => {
    const { source, ...rest } = JSON.parse(MA) as { source: string; strategy: object }
    const changed = JSON.stringify({ ...rest, strategy: { ...rest.strategy, initial_capital: 777 }, source })
    const [before, after] = [sourceText('script', MA).split('\n'), sourceText('script', changed).split('\n')]
    expect(after.filter((line, at) => line !== before[at])).toEqual([expect.stringContaining('777')])
    expect(sourceText('pine', 'plot(close)')).toBe('plot(close)')
  })
})
