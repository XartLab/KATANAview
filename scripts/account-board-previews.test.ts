// SPDX-License-Identifier: AGPL-3.0-only
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vite-plus/test'
import { previewExamples, previewGroups, previewPieces } from '../design/account-board/workspace-previews'

describe('工作台预览白板', () => {
  it('RPS 与多股分时各有一张画板，分组和总览复用同一批用例', () => {
    const ids = [...previewExamples.keys()].sort()
    expect(ids).toHaveLength(6)
    expect(previewPieces.map(([id]) => id).sort()).toEqual(ids)
    expect(
      [...previewGroups.values()]
        .flat()
        .map(([id]) => id)
        .sort(),
    ).toEqual(ids)
  })

  it.each([
    ['next-rps', 'k-spark', 'data-grid-body', '最新日缺档'],
    ['next-minute', 'k-quote-card', 'k-spark', '11:30'],
    ['next-replay', 'data-slot="replay-transport"', '09:31:40', '按笔跳过'],
    ['next-shortcut', 'k-rec-field', '全部恢复默认'],
    ['next-secret', 'data-slot="password-input"', 'type="password"', '模拟保存并测试'],
    ['next-ai', 'ai-tool-call-name', 'datasets_lookup', 'k-json', 'ema.ts'],
  ])('%s 使用库组件和对应的工作区内容', (id, ...markers) => {
    const html = renderToStaticMarkup(createElement(previewExamples.get(id)!, { id }))
    for (const marker of markers) expect(html.includes(marker), marker).toBe(true)
  })
})
