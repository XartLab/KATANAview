// SPDX-License-Identifier: AGPL-3.0-only
import { PINE_CATALOG } from '@katanaview/chart'
import { afterAll, beforeAll, describe, expect, it } from 'vite-plus/test'
import { HOTKEYS } from '../hotkeys/hotkey-table'
import { CATALOG, CATALOG_ITEMS } from '../panels/catalog'
import { ALL_DRAWING_TOOLS, CURSOR_GROUP } from '../panels/chart/drawings/drawings'
import { INDICATORS, PRESETS } from '../panels/chart/indicators/indicators'
import { PINE_TITLES } from '../panels/chart/indicators/pine-titles'
import { activateLocale, catalogs } from './i18n'
import { INSPECT_LOCALE } from './locale'
import { otherNames } from './names'

// 指标、画图工具、面板、快捷键的名字（#1505，规格 #1460）：显式 id 进 .po，中文是源文，英文在 en.po。
// 每一类的 id 规则：study.<ref>.title、study.preset.<id>.title / .description、drawing.<id>.title、panel.<kind>.title
// （内置分析工具入口 panel.analysis-tool.<工具>.title，目录分组 panel.group.<组>.title）、hotkey.<动作 id>.name。
// 靠伪语言 x-ids 验：名字现读 i18n，x-ids 下每个名字显示成 ⟦它的 id⟧，代码里写的 id 跟规则对不上就红。

/** 英文还是空的名字条数的上限（只许减）。现在每一条都有英文名；其中没有可靠出处、照术语表拟的列在 PR 正文里等核对。 */
const EN_EMPTY_MAX = 0

type Named = { readonly id: string; readonly shown: () => string }

const groups = CATALOG.flatMap((entry) => (entry.type === 'group' ? [entry] : []))
const lists = {
  指标: INDICATORS.map((item): Named => ({ id: `study.${item.ref}.title`, shown: () => item.name })),
  指标预设标题: PRESETS.map((item): Named => ({ id: `study.preset.${item.id}.title`, shown: () => item.title })),
  指标预设介绍: PRESETS.map((item): Named => ({
    id: `study.preset.${item.id}.description`,
    shown: () => item.purpose,
  })),
  画图工具: [...CURSOR_GROUP.tools, ...ALL_DRAWING_TOOLS].map((tool): Named => ({
    id: `drawing.${tool.id}.title`,
    shown: () => tool.name,
  })),
  面板: CATALOG_ITEMS.map((item): Named => ({
    id: item.tool ? `panel.analysis-tool.${item.tool}.title` : `panel.${item.kind}.title`,
    shown: () => item.name,
  })),
  面板分组: groups.map((entry): Named => ({ id: `panel.group.${slug(entry.title())}.title`, shown: () => entry.name })),
  快捷键: HOTKEYS.map((def): Named => ({ id: `hotkey.${def.id}.name`, shown: () => def.name })),
}

// 分组的 id 里是英文短名，从英文名算出来（跟 en.po 里的写法对着）。
function slug(sourceName: string): string {
  const english: Record<string, string> = {
    表格: 'tables',
    工具: 'tools',
    面板: 'panels',
    终端: 'terminal',
    分析工具: 'analysis-tools',
    'A 股': 'ashare',
    组合: 'portfolio',
    研究: 'research',
    量化: 'quant',
    OpenAlice: 'openalice',
  }
  return english[sourceName] ?? sourceName
}

const all = Object.values(lists).flat()

beforeAll(() => catalogs.load('en'))
afterAll(() => activateLocale('zh-CN'))

describe('功能名字的文案 id', () => {
  it('每类至少有这么多条，没有哪一类被漏掉', () => {
    expect(lists.指标.length).toBeGreaterThan(200)
    expect(lists.画图工具.length).toBeGreaterThan(100)
    expect(lists.面板.length).toBeGreaterThan(40)
    expect(lists.快捷键.length).toBeGreaterThan(100)
    // 6：#2271 加了 A 股的「通达信常用」预设；「市场深度压力」里的指标都没有算法，跟着去掉了（#2560）。
    expect(lists.指标预设标题.length).toBe(6)
  })

  it('id 不重复', () => {
    const ids = all.map((item) => item.id)
    expect(new Set(ids).size).toBe(ids.length)
  })

  it('伪语言 x-ids 下每个名字显示成 ⟦id⟧，id 跟规则一致', async () => {
    await activateLocale(INSPECT_LOCALE)
    try {
      for (const item of all) expect(item.shown(), item.id).toBe(`⟦${item.id}⟧`)
    } finally {
      await activateLocale('zh-CN')
    }
  })

  it('每条在 zh-CN 里非空，中文界面显示的就是它', () => {
    for (const item of all) {
      const source = catalogs.textIn('zh-CN', item.id)
      expect(source, item.id).toBeTruthy()
      expect(item.shown(), item.id).toBe(source)
    }
  })

  it('en 为空的条数不超过上限', () => {
    // 直接读 en.po：空的 msgstr 经构建编译后会补上中文源文，从编译结果里看不出空。
    const po = Object.values(
      import.meta.glob<string>('../**/locales/en.po', { query: '?raw', import: 'default', eager: true }),
    ).join('\n')
    const emptyInPo = new Set([...po.matchAll(/^msgid "([^"]+)"\nmsgstr ""\n(?!")/gm)].map((match) => match[1]))
    const empty = all.filter((item) => emptyInPo.has(item.id)).map((item) => item.id)
    expect(empty.length, `英文还空着：${empty.join(' ')}`).toBeLessThanOrEqual(EN_EMPTY_MAX)
  })

  it('切到英文：指标、画图工具、面板、快捷键都显示英文名', async () => {
    await activateLocale('en')
    try {
      expect(INDICATORS.find((item) => item.ref === 'volume-profile-tpo')?.name).toBe('Volume profile & TPO')
      expect(ALL_DRAWING_TOOLS.find((tool) => tool.id === 'pitchfork')?.name).toBe('Pitchfork')
      expect(CATALOG_ITEMS.find((item) => item.kind === 'journal')?.name).toBe('Trading Journal')
      expect(HOTKEYS.find((def) => def.id === 'chart.goToDate')?.name).toBe('Go to date')
      expect(PRESETS.find((item) => item.id === 'absorption')?.purpose).toContain('absorbed')
      // 英文界面里没有中文名漏出来。
      for (const item of all) expect(item.shown(), item.id).not.toMatch(/[一-鿿]/)
    } finally {
      await activateLocale('zh-CN')
    }
  })
})

describe('图表包的 K 线形态与 TradingView 指标名', () => {
  it('图表包目录里的每一条在应用里都有名字，英文名跟包里的默认名一致', () => {
    for (const item of PINE_CATALOG) {
      const title = PINE_TITLES[item.id]
      expect(title, item.id).toBeDefined()
      expect(catalogs.textIn('en', `study.${item.id}.title`), item.id).toBe(item.title)
    }
    expect(Object.keys(PINE_TITLES).sort()).toEqual(PINE_CATALOG.map((item) => item.id).sort())
  })
})

describe('搜索别名', () => {
  it('中文界面下英文原名是别名，英文界面下中文源文是别名', async () => {
    expect(otherNames('study.volume-profile-tpo.title')).toEqual(['Volume profile & TPO'])
    await activateLocale('en')
    try {
      expect(otherNames('study.volume-profile-tpo.title')).toEqual(['成交量分布与 TPO'])
    } finally {
      await activateLocale('zh-CN')
    }
  })
})
