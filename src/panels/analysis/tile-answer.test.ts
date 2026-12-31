// SPDX-License-Identifier: AGPL-3.0-only
import { beforeAll, expect, it } from 'vite-plus/test'
import { activateLocale } from '../../i18n/i18n'
import { createTileAnswer, openAll } from './tile-answer'

beforeAll(() => activateLocale('zh-CN'))

it('那句话从这一格取到的表里算，表撤了就没有；没有登记的工具不写', async () => {
  const answer = createTileAnswer('cn-overseas')!
  const watch = answer.open('cn.overseas')
  watch.rows([{ changePercent: 1 }, { changePercent: -2 }, { changePercent: 0.1 }, { changePercent: null }])
  await Promise.resolve()
  expect(answer.text()).toBe('2 涨 1 跌')
  watch.close()
  await Promise.resolve()
  expect(answer.text()).toBeNull()
  expect(createTileAnswer('cn-news')).toBeNull()
})

it('封板盘口往日整块没存：这一格这天算没有；有一行有数就不算', async () => {
  const answer = createTileAnswer('cn-seal-book')!
  const watch = answer.open('cn.seals')
  const gone = { status: 'pending', reason: 'historical' }
  watch.rows([gone, gone])
  await Promise.resolve()
  expect(answer.blank()).toBe(true)
  watch.rows([gone, { status: 'real' }])
  await Promise.resolve()
  expect(answer.blank()).toBe(false)
  // 涨停池有那天的封单额就有得列，不算没有数。
  watch.rows([gone, { ...gone, poolSealAmount: 5e8 }])
  await Promise.resolve()
  expect(answer.blank()).toBe(false)
  watch.rows([])
  await Promise.resolve()
  expect(answer.blank()).toBe(false)
})

it('一次取数报给几处，没给的那处不算', () => {
  const seen: string[] = []
  const watch = (name: string) => () => ({
    rows: (rows: readonly unknown[]) => void seen.push(`${name}${rows.length}`),
    close: () => void seen.push(`${name}x`),
  })
  const both = openAll(watch('a'), undefined, watch('b'))!('cn.ladder')
  both.rows([{}])
  both.close()
  expect(seen).toEqual(['a1', 'b1', 'ax', 'bx'])
  expect(openAll(undefined)).toBeUndefined()
})
