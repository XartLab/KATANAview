// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { reminderKindSteps } from './premarket-tools'
import { runTransform } from './vega/run-transform'

describe('今日重要提醒的归类（#2474）', () => {
  it('按标题关键字归一类；「不停牌」「无需停牌」不算停牌；都对不上是 null', async () => {
    const titles = [
      '关于股票交易异常波动的公告',
      '关于筹划重大事项停牌的公告',
      '关于股票交易异常波动暨停牌核查的公告',
      '关于股票复牌的提示性公告',
      '关于控股股东减持计划的公告',
      '关于筹划重大资产重组不停牌的公告',
      '关于本次交易无需停牌的说明',
      '关于回购股份的进展公告',
    ]
    const out = await runTransform(
      titles.map((title) => ({ title })),
      reminderKindSteps(),
    )
    expect(out.rows.map((row) => row.kind)).toEqual([
      'regulatory',
      'suspend',
      'regulatory',
      'resume',
      'holdings',
      null,
      null,
      null,
    ])
  })
})
