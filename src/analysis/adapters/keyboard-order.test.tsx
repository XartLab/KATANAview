// SPDX-License-Identifier: AGPL-3.0-only
import { querySimCnPremarket } from '@katanaview/market/sim'
import { I18nProvider } from '@lingui/react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeAll, describe, expect, it, vi } from 'vite-plus/test'
import { activateLocale, i18n } from '../../i18n/i18n'
import { fractionRows, itemsOf } from '../auction-model'
import { LABEL_H, orderReadingOrder, type QuadBoard } from '../board-quadrant-model'
import { PICK, type NextStock } from '../next-seal-model'

vi.mock('./use-size', () => ({
  useSize: () => [() => {}, { width: 480, height: 280 }] as const,
  useContentWidth: () => 480,
}))

import { AuctionDeskView } from './AuctionDeskView'
import { BoardQuadrantView } from './BoardQuadrantView'
import { NextSealView } from './NextSealView'

beforeAll(() => activateLocale('zh-CN'))

type Box = { left: number; top: number; right: number; bottom: number; height: number }

function sameRow(a: Box, b: Box): boolean {
  const overlap = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top)
  return overlap >= Math.max(4, Math.min(a.height, b.height) / 2)
}

function readsBefore(prev: Box, next: Box): boolean {
  const nextColumn = next.left >= prev.right
  if (!sameRow(prev, next)) return !nextColumn && next.top + next.bottom < prev.top + prev.bottom
  return next.left < prev.left - 4
}

describe('键盘焦点阅读顺序（RC-08）', () => {
  it('BoardQuadrantView：四角与散点标签 DOM 顺序严格符合从上到下、从左到右', () => {
    const days = 16
    const dates = Array.from({ length: days }, (_, day) => `2026-12-${String(day + 1).padStart(2, '0')}`)
    const mk = (name: string, fn: (day: number) => number): QuadBoard => ({
      name,
      signals: [],
      days: Array.from({ length: days }, (_, day) => fn(day)),
      ranks: [],
    })
    const boards = [
      mk('领涨甲', (d) => 0.002 * d),
      mk('领涨乙', (d) => 0.0015 * d + 0.005),
      mk('落后丙', (d) => -0.002 * d),
      mk('转强丁', (d) => (d < 11 ? -0.025 : 0.025)),
      mk('走弱戊', (d) => (d < 11 ? 0.025 : -0.025)),
      mk('中位己', (d) => (d % 2 === 0 ? 0.004 : -0.002)),
    ]
    const html = renderToStaticMarkup(
      <I18nProvider i18n={i18n}>
        <BoardQuadrantView
          boards={boards}
          dates={dates}
          empty="无数据"
          kind="concept"
          look={10}
          hidden={0}
          labels={false}
          picked=""
          members={[]}
          total={0}
        />
      </I18nProvider>,
    )
    expect(html).toContain('<svg width="480" height="280">')
    const chartMatch = html.match(/<div class="kc-bq-chart"[\s\S]*?<\/svg>([\s\S]*?)<\/div>/)
    expect(chartMatch).not.toBeNull()
    const inner = chartMatch![1]!
    const buttons = [...inner.matchAll(/<button[^>]*class="(kc-bq-name|kc-bq-corner)"[^>]*>/g)]
    expect(buttons.filter((m) => m[1] === 'kc-bq-corner')).toHaveLength(4)
    expect(buttons.filter((m) => m[1] === 'kc-bq-name').length).toBeGreaterThanOrEqual(4)
    expect(buttons.length).toBeGreaterThanOrEqual(6)

    const boxes: Box[] = buttons.map((m) => {
      const tag = m[0]
      if (m[1] === 'kc-bq-name') {
        const left = Number(tag.match(/left:([\d.]+)px/)![1])
        const top = Number(tag.match(/top:([\d.]+)px/)![1])
        return { left, top, right: left + 36, bottom: top + LABEL_H, height: LABEL_H }
      }
      const quad = tag.match(/data-quad="(lead|turn|fade|lag)"/)![1]!
      const left = quad === 'lead' || quad === 'fade' ? 430 : 4
      const top = quad === 'lead' || quad === 'turn' ? 2 : 280 - 18
      return { left, top, right: left + 46, bottom: top + LABEL_H, height: LABEL_H }
    })
    for (let i = 1; i < boxes.length; i++) {
      expect(readsBefore(boxes[i - 1]!, boxes[i]!)).toBe(false)
    }

    // 交错行（top 差在半行高内）也不能出现相邻逆跳。
    const staggered = orderReadingOrder([
      { left: 200, top: 40 },
      { left: 50, top: 44 },
      { left: 20, top: 48 },
      { left: 190, top: 53 },
    ])
    const sBoxes: Box[] = staggered.map((p) => ({
      left: p.left,
      top: p.top,
      right: p.left + 32,
      bottom: p.top + LABEL_H,
      height: LABEL_H,
    }))
    for (let i = 1; i < sBoxes.length; i++) {
      expect(readsBefore(sBoxes[i - 1]!, sBoxes[i]!)).toBe(false)
    }

    // 刚好卡在半行高（8px）临界上的两项，在浏览器 ±0.4px 亚像素取整下也不应逆跳。
    const borderline = orderReadingOrder([
      { left: 200, top: 40 },
      { left: 20, top: 48.2 },
    ])
    const boxOf = (item: { left: number; top: number }, dy: number): Box => ({
      left: item.left,
      top: item.top + dy,
      right: item.left + 36,
      bottom: item.top + dy + LABEL_H,
      height: LABEL_H,
    })
    expect(readsBefore(boxOf(borderline[0]!, 0.3), boxOf(borderline[1]!, -0.3))).toBe(false)
    expect(readsBefore(boxOf(borderline[0]!, -0.3), boxOf(borderline[1]!, 0.3))).toBe(false)
  })

  it('NextSealView：横线滑块（left=0）排在竖线滑块（left=corner.x）前面，不逆跳', () => {
    const stocks: NextStock[] = [
      {
        code: '000001.XSHE',
        name: '甲',
        tier: 1,
        minute: 580,
        ratio: 0.02,
        wide: false,
        topics: [],
        chance: 0.31,
        again: null,
      },
    ]
    const html = renderToStaticMarkup(
      <I18nProvider i18n={i18n}>
        <NextSealView
          stocks={stocks}
          empty="无数据"
          day="2026-12-24"
          before="2026-12-23"
          known={false}
          open={false}
          pick={PICK}
        />
      </I18nProvider>,
    )
    expect(html).toContain('<svg width="480" height="280">')
    expect(html).toContain('class="kc-ns-plot"')
    const sliders = [...html.matchAll(/class="kc-ns-grip" data-axis="(x|y)" role="slider"/g)].map((m) => m[1])
    expect(sliders).toEqual(['y', 'x'])
    // 横线滑块右边缘须停在竖线滑块左边缘（corner.x - 6）之前，避免 6px 纵向交叠亚像素取整后判为逆跳。
    const yStyle = html.match(/data-axis="y"[^>]*style="([^"]+)"/)![1]!
    const xStyle = html.match(/data-axis="x"[^>]*style="([^"]+)"/)![1]!
    const yTop = Number(yStyle.match(/top:([\d.]+)px/)![1])
    const yWidth = Number(yStyle.match(/width:([\d.]+)px/)![1])
    const xLeft = Number(xStyle.match(/left:([\d.]+)px/)![1]) - 6
    const xHeight = Number(xStyle.match(/height:([\d.]+)px/)![1])
    expect(yWidth).toBeLessThan(xLeft)
    const yBox: Box = { left: 0, right: yWidth, top: yTop - 6 + 0.5, bottom: yTop + 6 + 0.5, height: 12 }
    const xBox: Box = { left: xLeft, right: xLeft + 12, top: 0, bottom: xHeight, height: xHeight }
    expect(readsBefore(yBox, xBox)).toBe(false)
  })

  it('AuctionDeskView：自选置顶开关位于独立 meta 行，不再与横向溢出的筛选条同行导致焦点左跳', async () => {
    const at = { now: () => Date.parse('2026-12-22T20:00:00+08:00') }
    const raw = (await querySimCnPremarket(at, 'cn.auction', { date: '2026-12-18' })).rows
    const items = itemsOf(fractionRows(raw), new Set())
    const html = renderToStaticMarkup(
      <I18nProvider i18n={i18n}>
        <AuctionDeskView
          items={items}
          date="2026-12-18"
          requested=""
          asOf={Date.parse('2026-12-18T09:25:00+08:00')}
          now={at.now()}
          reason={null}
          stale={null}
          filters={{ tiers: [], sides: [], boards: [] }}
          onFilters={() => {}}
          pin
          onPin={() => {}}
          onLink={() => {}}
        />
      </I18nProvider>,
    )
    const barEnd = html.indexOf('<div class="kc-auc-meta">')
    const pinIdx = html.indexOf('class="kc-auc-pin"')
    expect(barEnd).toBeGreaterThan(-1)
    expect(pinIdx).toBeGreaterThan(barEnd)
  })
})
