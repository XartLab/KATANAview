// SPDX-License-Identifier: AGPL-3.0-only
import { I18nProvider } from '@lingui/react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeAll, describe, expect, it } from 'vite-plus/test'
import { activateLocale, i18n } from '../../i18n/i18n'
import type { Line } from '../board-rotation-model'
import { BoardRotationView, type BoardRotationProps } from './BoardRotationView'

beforeAll(() => activateLocale('zh-CN'))

const line = (code: string, group: Line['group'], change: number): Line => ({
  code,
  name: code,
  group,
  pinned: false,
  points: [0, 1, 2].map((m) => ({ m, time: m, clock: '', change: change * m, flow: change * m * 1e8, rank: null })),
})

const props: BoardRotationProps = {
  lines: [line('a', 'top', 0.01), line('b', 'bottom', -0.01)],
  rotation: [],
  rank: [],
  index: [],
  asOf: Date.parse('2026-10-22T09:32:00+08:00'),
  metric: 'flow',
  view: 'lines',
  side: 'all',
  boardType: 'industry',
  indexSymbol: '000001.XSHG',
  indexOptions: [['000001.XSHG', '上证指数']],
}

describe('板块盘中轮动件', () => {
  it('同一页里两个实例：裁剪路径 id 各不相同，各自只引用自己的（#2677 Codex P2）', () => {
    const html = renderToStaticMarkup(
      <I18nProvider i18n={i18n}>
        <div data-instance="1">
          <BoardRotationView {...props} />
        </div>
        <div data-instance="2">
          <BoardRotationView {...props} />
        </div>
      </I18nProvider>,
    )
    const [first, second] = html.split('data-instance="2"')
    const idOf = (part: string) => [...part.matchAll(/<clipPath id="([^"]+)"/g)].map((match) => match[1])
    const refsOf = (part: string) => [
      ...new Set([...part.matchAll(/clip-path="url\(#([^)]+)\)"/g)].map((match) => match[1])),
    ]
    const [a, b] = [idOf(first!), idOf(second!)]
    expect(a).toHaveLength(1)
    expect(b).toHaveLength(1)
    expect(a[0]).not.toBe(b[0])
    expect(a[0]).toMatch(/^[\w-]+$/)
    expect(refsOf(first!)).toEqual(a)
    expect(refsOf(second!)).toEqual(b)
  })
})
