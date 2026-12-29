// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { cnPopularity } from './ashare-tools'
import { cnMarketStrip } from './board-density-tools'
import { cnBoardMembers } from './history-tools'

// 每日复盘（#2423）整页换日：放进这个工作区的工具取数都要带上所选交易日。
describe('每日复盘的工具按所选日取数', () => {
  it.each([
    ['今日盘面的指数分时', cnMarketStrip, 'cn.intraday'],
    ['人气股', cnPopularity, 'cn.hotStocks'],
    ['板块成分', cnBoardMembers, 'cn.boardMembers'],
  ])('%s', (_name, tool, dataset) => {
    expect(JSON.stringify(tool())).toMatch(
      new RegExp(`"dataset":"${dataset.replace('.', '\\.')}","params":\\{[^}]*?"date":\\{"@path":"/tradeDate"\\}`),
    )
  })
})
