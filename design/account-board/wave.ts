// SPDX-License-Identifier: AGPL-3.0-only
import { WaveQuotes } from './WaveQuotes'
import { WaveSymbol } from './WaveSymbol'
import { WaveRisk } from './WaveRisk'
import { WaveMonitor } from './WaveMonitor'
import { WaveReport } from './WaveReport'

// 总览和分组挂载同一个用例。只改变画板尺寸和坐标，不缩放组件本身。
const examples = {
  ticker: ['跑马灯', WaveQuotes],
  detail: ['品种详情', WaveQuotes],
  sequence: ['切换品种', WaveSymbol],
  freshness: ['行情状态', WaveSymbol],
  note: ['品种笔记', WaveSymbol],
  risk: ['风险限额', WaveRisk],
  stats: ['交易日志统计', WaveRisk],
  calendar: ['盈亏日历', WaveRisk],
  alerts: ['价格与成交提醒', WaveMonitor],
  monitor: ['运行中心', WaveMonitor],
  report: ['策略回测报告', WaveReport],
  trace: ['AI 执行时间线', WaveReport],
} as const

export const waveExamples = new Map(Object.entries(examples).map(([key, [, render]]) => ['wave-' + key, render]))
const show = (key: keyof typeof examples, w: number, h: number, x: number, y: number) =>
  ['wave-' + key, examples[key][0] + ' · 示例', w, h, x, y] as const

export const waveOverview = '组件预览'
export const waveGroups: [string, ReturnType<typeof show>[]][] = [
  [
    waveOverview,
    [
      show('ticker', 1616, 104, 0, 0),
      show('detail', 744, 440, 0, 204),
      show('risk', 744, 164, 0, 744),
      show('stats', 744, 220, 0, 1008),
      show('calendar', 744, 344, 0, 1328),
      show('sequence', 380, 84, 800, 204),
      show('note', 380, 84, 1236, 204),
      show('freshness', 816, 76, 800, 388),
      show('alerts', 816, 380, 800, 564),
      show('trace', 816, 628, 800, 1044),
      show('monitor', 944, 820, 1672, 0),
      show('report', 944, 752, 1672, 920),
    ],
  ],
  ['行情展示', [show('ticker', 1260, 104, 0, 0), show('detail', 720, 440, 270, 188)]],
  ['品种操作', [show('sequence', 380, 96, 0, 0), show('note', 380, 96, 436, 0), show('freshness', 816, 96, 0, 180)]],
  ['风险与日志', [show('risk', 712, 180, 0, 0), show('stats', 712, 220, 0, 264), show('calendar', 680, 484, 768, 0)]],
  ['提醒与监控', [show('alerts', 760, 380, 0, 0), show('monitor', 944, 780, 816, 0)]],
  ['回测与追踪', [show('report', 976, 652, 0, 0), show('trace', 800, 652, 1032, 0)]],
]
