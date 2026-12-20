// SPDX-License-Identifier: AGPL-3.0-only
import { afterEach, describe, expect, it } from 'vite-plus/test'
import type { PacksState } from '../../connections/service/packs'
import { packHelpDocs } from '../../panels/help/help-docs'
import { packPalettes, setPackPalettes } from '../../styles/appearance'
import { applyPacks, poEntries } from './follow-packs'

const state = (items: Record<string, { id: string; pack: string; data: unknown }[]>): PacksState => ({
  status: 'ready',
  view: { revision: 1, installable: true, packs: [], items },
})

afterEach(() => setPackPalettes([]))

describe('poEntries', () => {
  it('收有译文的条目，留空与待核对的不收', () => {
    const po = 'msgid ""\nmsgstr ""\n\nmsgid "pack.a.x"\nmsgstr "甲"\n\nmsgid "pack.a.y"\nmsgstr ""\n'
    expect(poEntries(po)).toEqual({ 'pack.a.x': '甲' })
  })
})

describe('applyPacks：配色与帮助并进现有目录，包没了就什么都不留', () => {
  it('登记配色与帮助；清单里没有了就撤掉', () => {
    const registered = new Set<string>()
    applyPacks(
      state({
        palettes: [
          {
            id: 'dusk',
            pack: 'demo',
            data: { id: 'dusk', name: '黄昏', mode: 'dark', tokens: { 'bg-000': '#101010' } },
          },
        ],
        help: [{ id: 'guide', pack: 'demo', data: { id: 'guide', title: '指南', markdown: '# 指南' } }],
      }),
      registered,
    )
    expect(packPalettes().map((palette) => palette.key)).toEqual(['demo/dusk'])
    expect(packHelpDocs().map((doc) => doc.pack)).toEqual(['demo'])
    applyPacks(state({}), registered)
    expect(packPalettes()).toEqual([])
    expect(packHelpDocs()).toEqual([])
  })
  it('取不到清单（服务断了）时保持原样，不撤', () => {
    const registered = new Set<string>()
    applyPacks(
      state({ palettes: [{ id: 'dusk', pack: 'demo', data: { id: 'dusk', name: '黄昏', mode: 'dark', tokens: {} } }] }),
      registered,
    )
    applyPacks({ status: 'unavailable', view: null }, registered)
    expect(packPalettes()).toHaveLength(1)
  })
})
