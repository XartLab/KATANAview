// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { wholeBottom, type Block } from './whole-rows'

const row = (top: number, height: number, children: Block[] = []): Block => ({
  top,
  bottom: top + height,
  children: () => children,
})
const rows = (height: number, count: number, from = 0) =>
  Array.from({ length: count }, (_, index) => row(from + index * height, height))

describe('停在最上面时底边不切半行', () => {
  it('露一半的那行整行不画', () => {
    expect(wholeBottom([row(0, 400, rows(20, 20))], 190, 190)).toBe(180)
  })
  it('正好整行时不动', () => {
    expect(wholeBottom([row(0, 400, rows(20, 20))], 200, 200)).toBe(200)
  })
  it('两列行高不一样，两列都不切', () => {
    expect(wholeBottom([row(0, 400, rows(20, 20)), row(0, 390, rows(30, 13))], 205, 205)).toBe(180)
  })
  it('一排卡片很高：不整排收掉，不空出一大块', () => {
    expect(wholeBottom([row(0, 110), row(110, 110)], 200, 200)).toBe(200)
  })
  it('一整块比格子还高、里面没有行时不收，不留一片空', () => {
    expect(wholeBottom([row(0, 400)], 190, 190)).toBe(190)
  })
})
