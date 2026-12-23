// SPDX-License-Identifier: AGPL-3.0-only
import { WaveAi } from './WaveAi'
import { WaveReplay } from './WaveReplay'
import { WaveSecret } from './WaveSecret'
import { WaveShortcut } from './WaveShortcut'
import { WaveSpark } from './WaveSpark'

export const previewGroup = '工作台预览'
const items = [
  ['next-rps', 'RPS 在池家数', WaveSpark, 604, 350, 0, 0, 'RPS 与分时'],
  ['next-minute', '多股分时', WaveSpark, 554, 350, 632, 0, 'RPS 与分时'],
  ['next-replay', '图表回放', WaveReplay, 680, 350, 1214, 0, '图表回放'],
  ['next-shortcut', '快捷键设置', WaveShortcut, 604, 350, 0, 416, '快捷键与通知'],
  ['next-secret', '通知渠道', WaveSecret, 554, 350, 632, 416, '快捷键与通知'],
  ['next-ai', 'AI 工具调用与脚本', WaveAi, 680, 350, 1214, 416, 'AI 输出'],
] as const

export const previewExamples = new Map<string, typeof WaveSpark>(items.map(([id, , component]) => [id, component]))
type Piece = readonly [string, string, number, number, number, number]
export const previewPieces: Piece[] = []
export const previewGroups = new Map<string, Piece[]>()
for (const [id, name, , w, h, x, y, group] of items) {
  const piece = [id, name + ' · 示例', w, h, x, y] as const
  previewPieces.push(piece)
  const groupPieces = previewGroups.get(group) ?? []
  groupPieces.push(piece)
  previewGroups.set(group, groupPieces)
}
