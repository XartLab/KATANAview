// SPDX-License-Identifier: AGPL-3.0-only
import { I18nProvider } from '@lingui/react'
import { renderToStaticMarkup as renderMarkup } from 'react-dom/server'
import type { ReactNode } from 'react'
import type { MessageDescriptor } from '@lingui/core'
import { describe, expect, it } from 'vite-plus/test'
import type { StoragePort } from '../../workspace/model'
import { createConsoleController } from '../../workspace/store'
import { activateLocale, i18n } from '../../i18n/i18n'
import { SETTINGS_PAGES, settingsPageGroups, settingsSearchable } from './settings-pages'
import { searchPages } from './settings-search'
import { UpdateStatus } from './AboutSettingsPage'
import type { UpdateCheck } from './update-check'

const text = (message: MessageDescriptor) => i18n._(message)

const renderToStaticMarkup = (node: ReactNode) => renderMarkup(<I18nProvider i18n={i18n}>{node}</I18nProvider>)

const memory = (): StoragePort => {
  const data = new Map<string, string>()
  return {
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => {
      data.set(key, value)
    },
  }
}

describe('设置窗口的页表', () => {
  it('页 id 与每页的设置项 id 都不重复，标题和说明都写了', () => {
    expect(new Set(SETTINGS_PAGES.map((page) => page.id)).size).toBe(SETTINGS_PAGES.length)
    for (const page of SETTINGS_PAGES) {
      expect(text(page.title)).not.toBe('')
      expect(new Set(page.items.map((item) => item.id)).size).toBe(page.items.length)
      for (const item of page.items) {
        expect(text(item.title)).not.toBe('')
        expect(text(item.description)).not.toBe('')
      }
    }
  })

  it('每一页按登记的设置项 id 画：全部显示时每项的标题都在，有几项的页只显示一项时比全部显示短', () => {
    const controller = createConsoleController(memory())
    for (const page of SETTINGS_PAGES) {
      const all = renderToStaticMarkup(<page.Page controller={controller} show={() => true} />)
      for (const item of page.items) expect(all).toContain(text(item.title))
      for (const item of page.items) {
        const one = renderToStaticMarkup(<page.Page controller={controller} show={(id) => id === item.id} />)
        expect(one).toContain(text(item.title))
        // 只有一项的页（时区）只显示这一项就是全部
        if (page.items.length > 1) expect(one.length).toBeLessThan(all.length)
      }
    }
  })

  it('外观页的界面语言一项切到英文就写英文，切回中文写回中文，不用重建页面', async () => {
    const controller = createConsoleController(memory())
    const page = SETTINGS_PAGES.find((item) => item.id === 'appearance')
    if (!page) throw new Error('外观页不在页表里')
    const render = () => renderToStaticMarkup(<page.Page controller={controller} show={(id) => id === 'language'} />)
    try {
      expect(render()).toContain('界面语言')
      await activateLocale('en')
      const english = render()
      expect(english).toContain('Language')
      expect(english).toContain('System')
      expect(english).toContain('English')
      // 除了语言的自称「简体中文」，没有一个汉字
      expect(english.replace('简体中文', '')).not.toMatch(/[\u4e00-\u9fff]/)
    } finally {
      await activateLocale('zh-CN')
    }
    expect(render()).toContain('跟随系统')
  })

  it('网络页：没连上本机服务时不画表单，写明原因（代理的设置在服务那边）', () => {
    const page = SETTINGS_PAGES.find((item) => item.id === 'network')!
    const html = renderToStaticMarkup(<page.Page controller={createConsoleController(memory())} show={() => true} />)
    expect(html).toContain('本机服务没连上')
    expect(html).not.toContain('<input')
    expect(html).not.toContain('跟随系统')
  })

  it('开放接口页：本机服务没连上时不画发令牌的表单，也不给接口文档的地址', () => {
    const page = SETTINGS_PAGES.find((item) => item.id === 'openApi')!
    const html = renderToStaticMarkup(<page.Page controller={createConsoleController(memory())} show={() => true} />)
    expect(html).toContain('本机服务没连上')
    expect(html).not.toContain('<input')
    expect(html).not.toContain('openapi.json')
  })

  it('行情刷新页：还没读到服务的设置时只写在读，不画开关与滑块，不拿默认值冒充读到的', () => {
    const page = SETTINGS_PAGES.find((item) => item.id === 'refresh')!
    const html = renderToStaticMarkup(<page.Page controller={createConsoleController(memory())} show={() => true} />)
    expect(html).toContain('正在读')
    expect(html).not.toContain('role="switch"')
    expect(html).not.toContain('role="slider"')
    expect(html).not.toContain('<output')
  })

  it('左栏分组：每页都有组，同一组的页挨着排，组名不重复出现', () => {
    const groups = settingsPageGroups(SETTINGS_PAGES)
    expect(new Set(groups.map((group) => group.id)).size).toBe(groups.length)
    expect(groups.flatMap((group) => group.pages.map((page) => page.id))).toEqual(SETTINGS_PAGES.map((page) => page.id))
    for (const group of groups) expect(text(group.name)).not.toBe('')
  })

  it('推送渠道页：没读到监控时只写在读或没连上，不画渠道表单', () => {
    const page = SETTINGS_PAGES.find((item) => item.id === 'channels')!
    const html = renderToStaticMarkup(<page.Page controller={createConsoleController(memory())} show={() => true} />)
    expect(html).toContain('正在读通知渠道')
    expect(html).not.toContain('<input')
    expect(html).not.toContain('保存并发测试消息')
  })

  it('回放页：没连上本机服务时不假装有数，写明原因，清空按钮不能点', () => {
    const page = SETTINGS_PAGES.find((item) => item.id === 'replay')!
    const html = renderToStaticMarkup(<page.Page controller={createConsoleController(memory())} show={() => true} />)
    expect(html).toContain('本机服务没连上')
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*>清空本地历史<\/button>/)
  })

  it('声音页的页名、设置项的标题与说明切到英文后写英文（搜索也按当前语言的字）', async () => {
    const sound = SETTINGS_PAGES.find((page) => page.id === 'sound')!
    try {
      await activateLocale('en')
      expect(text(sound.title)).toBe('Sound')
      expect(text(sound.items[0].title)).toBe('Alert sound')
      expect(text(sound.items[0].description)).toBe(
        'Master switch for sound on price alerts and Smart Tape alerts. When off, on-screen notices still show',
      )
      expect(text(sound.items[0].description)).not.toMatch(/[\u4e00-\u9fff]/)
    } finally {
      await activateLocale('zh-CN')
    }
    expect(text(sound.title)).toBe('声音')
  })

  it('英文界面里搜中文也能找到设置：标题、说明按英文，中文源文作别名照样命中', async () => {
    try {
      await activateLocale('en')
      const hits = searchPages(settingsSearchable(i18n), '提示音')
      expect(hits.get('sound')?.has('master')).toBe(true)
      expect([...(searchPages(settingsSearchable(i18n), 'alert sound').get('sound') ?? [])]).toContain('master')
    } finally {
      await activateLocale('zh-CN')
    }
  })

  it('回放页切到英文：没有一个汉字', async () => {
    const page = SETTINGS_PAGES.find((item) => item.id === 'replay')!
    try {
      await activateLocale('en')
      const html = renderToStaticMarkup(<page.Page controller={createConsoleController(memory())} show={() => true} />)
      expect(html).toContain('The local service is not connected')
      expect(html).toContain('Clear local history')
      expect(html).not.toMatch(/[\u4e00-\u9fff]/)
    } finally {
      await activateLocale('zh-CN')
    }
  })

  it('左栏分组：关于是「数据与扩展」组的最后一页', () => {
    const groups = settingsPageGroups(SETTINGS_PAGES)
    const last = groups.at(-1)!
    expect(text(last.name)).toBe('数据与扩展')
    expect(last.pages.at(-1)?.id).toBe('about')
    expect(SETTINGS_PAGES.at(-1)?.id).toBe('about')
  })

  it('关于页：版本、构建、本机服务、许可与第三方声明都画出来；没点过检查更新时不说已是最新', () => {
    const page = SETTINGS_PAGES.find((item) => item.id === 'about')!
    const html = renderToStaticMarkup(<page.Page controller={createConsoleController(memory())} show={() => true} />)
    expect(html).toContain('KATANA Console')
    expect(html).toMatch(/\d+\.\d+\.\d+ · 开发构建/)
    expect(html).toContain('AGPL-3.0-only')
    for (const label of ['复制版本信息', '检查更新', '许可全文', '第三方声明', '源码']) expect(html).toContain(label)
    expect(html).toMatch(/kc-about-service[^]*本机服务/)
    expect(html).not.toContain('已是最新')
    expect(html).not.toContain('role="dialog"')
  })

  it('关于页只显示一项时只画这一项，页头也收起', () => {
    const page = SETTINGS_PAGES.find((item) => item.id === 'about')!
    const controller = createConsoleController(memory())
    const one = renderToStaticMarkup(<page.Page controller={controller} show={(id) => id === 'license'} />)
    expect(one).toContain('许可全文')
    expect(one).not.toContain('检查更新')
    expect(one).not.toContain('kc-about-mark')
  })

  it('关于页切到英文：没有一个汉字', async () => {
    const page = SETTINGS_PAGES.find((item) => item.id === 'about')!
    try {
      await activateLocale('en')
      const html = renderToStaticMarkup(<page.Page controller={createConsoleController(memory())} show={() => true} />)
      expect(html).toContain('Check for updates')
      expect(html).toContain('AGPL-3.0-only')
      expect(html).not.toMatch(/[\u4e00-\u9fff]/)
    } finally {
      await activateLocale('zh-CN')
    }
  })

  it('搜索：许可、AGPL、更新、第三方各命中关于页对应的项，英文界面里也能搜', async () => {
    const hit = (query: string) => [...(searchPages(settingsSearchable(i18n), query).get('about') ?? [])]
    expect(hit('AGPL')).toEqual(['license'])
    expect(hit('检查更新')).toEqual(['update'])
    expect(hit('第三方')).toEqual(['notices'])
    expect(hit('版本')).toContain('version')
    try {
      await activateLocale('en')
      expect(hit('updates')).toContain('update')
      expect(hit('third-party')).toContain('notices')
      expect(hit('第三方')).toEqual(['notices'])
    } finally {
      await activateLocale('zh-CN')
    }
  })
})

describe('关于页的检查更新结果', () => {
  const release = {
    version: '0.3.0',
    url: 'https://github.com/XartLab/KATANAview/releases/tag/v0.3.0',
    notes: '',
    prerelease: true,
    publishedAt: Date.UTC(2026, 11, 20),
  }
  const show = (update: 'checking' | UpdateCheck | null) => renderToStaticMarkup(<UpdateStatus update={update} />)

  it('每种结果都是一句人话；没点过什么也不写', () => {
    expect(show(null)).toBe('')
    expect(show('checking')).toContain('正在检查')
    expect(show({ kind: 'latest', release })).toContain('已是最新版本 0.3.0')
    expect(show({ kind: 'ahead', release })).toContain('还新')
    expect(show({ kind: 'none' })).toContain('还没有发布过版本')
    const newer = show({ kind: 'newer', release })
    expect(newer).toContain('有新版 0.3.0')
    expect(newer).toContain('预发布')
    expect(newer).toContain('发布于 2026-12-20')
  })

  it('失败各写原因，没有英文栈和状态码以外的数字', async () => {
    const failures: UpdateCheck[] = [
      { kind: 'failed', reason: 'offline' },
      { kind: 'failed', reason: 'unreachable' },
      { kind: 'failed', reason: 'timeout' },
      { kind: 'failed', reason: 'limited' },
      { kind: 'failed', reason: 'missing' },
      { kind: 'failed', reason: 'status', status: 502 },
      { kind: 'failed', reason: 'unreadable' },
    ]
    const zh = failures.map((failure) => show(failure))
    expect(new Set(zh).size).toBe(failures.length)
    expect(zh[0]).toContain('没有联网')
    expect(zh[5]).toContain('502')
    for (const html of zh) expect(html).toMatch(/[\u4e00-\u9fff]/)
    try {
      await activateLocale('en')
      for (const failure of failures) {
        const html = show(failure)
        expect(html).not.toMatch(/[\u4e00-\u9fff]/)
        expect(html).not.toMatch(/TypeError|Error:|Failed to fetch|undefined/)
      }
    } finally {
      await activateLocale('zh-CN')
    }
  })
})
