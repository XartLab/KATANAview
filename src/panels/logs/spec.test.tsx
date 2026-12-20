// SPDX-License-Identifier: AGPL-3.0-only
import { I18nProvider } from '@lingui/react'
import { renderToStaticMarkup as renderMarkup } from 'react-dom/server'
import type { ReactNode } from 'react'
import { createStore } from '@tanstack/react-store'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vite-plus/test'
import { activateLocale, i18n } from '../../i18n/i18n'
import { log } from '../../logging/log'
import { PanelHostContext, type PanelHost } from '../kit/host'
import { CATALOG_ITEMS, catalogItem } from '../catalog'
import { resolveSettings } from '../kit/config'
import type { MenuEntry, PanelAction, PanelContext } from '../kit/types'
import { isBuilt, specFor } from '../registry'
import { LogsBody } from './LogsBody'
import { logsSpec } from './spec'

/** 摘要读偏好里开着的数据源，宿主只要有这一块。 */
const host = () => ({ store: createStore({ prefs: { connections: [] } }) }) as unknown as PanelHost

const renderToStaticMarkup = (node: ReactNode) => renderMarkup(<I18nProvider i18n={i18n}>{node}</I18nProvider>)

function fakeCtx(settings: Record<string, string | boolean | string[]> = {}) {
  const actions: PanelAction[] = []
  const dialogs: string[] = []
  const ctx = {
    settings: resolveSettings(logsSpec, settings),
    dispatch: (action: PanelAction) => {
      actions.push(action)
      return { ok: true }
    },
    openPanelDialog: (name: string) => {
      dialogs.push(name)
    },
  } as unknown as PanelContext
  return { ctx, actions, dialogs }
}
const tool = (id: string) => logsSpec.tools!.find((item) => item.id === id)!
const entry = (menu: MenuEntry) => menu as Extract<MenuEntry, { type: 'item' }>

beforeEach(() => {
  log.clear()
  log.setLevel('app', null)
})

describe('日志面板的契约', () => {
  it('目录「工具」组里有「日志」，已实装', () => {
    expect(catalogItem('logs')).toMatchObject({
      name: '日志',
      source: 'ATAS X',
      reference: 'ATAS X Menu › Help › Logs',
    })
    expect(CATALOG_ITEMS.filter((item) => item.kind === 'logs')).toHaveLength(1)
    expect(isBuilt('logs')).toBe(true)
    expect(specFor('logs')).toBe(logsSpec)
  })

  it('默认四级都显示、自动滚动开着、不筛来源、不搜索', () => {
    expect(resolveSettings(logsSpec, {})).toEqual({
      levels: ['error', 'warn', 'info', 'debug'],
      autoScroll: true,
      source: 'all',
      query: '',
    })
  })

  it('工具条：四个级别开关、来源、搜索，右边自动滚动、导出、设置', () => {
    expect(logsSpec.tools!.map((item) => [item.id, item.side])).toEqual([
      ['level-error', 'left'],
      ['level-warn', 'left'],
      ['level-info', 'left'],
      ['level-debug', 'left'],
      ['source', 'left'],
      ['search', 'left'],
      ['autoScroll', 'right'],
      ['export', 'right'],
      ['settings', 'right'],
    ])
  })
})

describe('日志面板的工具', () => {
  it('级别开关：点一下关掉这一级，再点开回来；其余级别不动', () => {
    const { ctx, actions } = fakeCtx()
    entry(tool('level-warn').menu!(ctx)).onSelect()
    expect(actions).toEqual([{ type: 'set', key: 'levels', value: ['error', 'info', 'debug'] }])
    const off = fakeCtx({ levels: ['error', 'debug'] })
    entry(tool('level-info').menu!(off.ctx)).onSelect()
    expect(off.actions).toEqual([{ type: 'set', key: 'levels', value: ['error', 'info', 'debug'] }])
    expect(entry(tool('level-error').menu!(off.ctx)).checked).toBe(true)
    expect(entry(tool('level-warn').menu!(off.ctx)).checked).toBe(false)
  })

  it('来源下拉：选一个来源设 source，当前的打勾', () => {
    const { ctx, actions } = fakeCtx({ source: 'connections' })
    const menu = tool('source').menu!(ctx) as Extract<MenuEntry, { type: 'submenu' }>
    const items = menu.entries.map(entry)
    expect(items.find((item) => item.checked)?.label).toBe('　连接')
    items.find((item) => item.label === '　　数据源')!.onSelect()
    expect(actions).toEqual([{ type: 'set', key: 'source', value: 'connections.data' }])
  })

  it('搜索框：输入改 query；⋮ 菜单里的清空在没有搜索词时置灰', () => {
    const { ctx, actions } = fakeCtx({ query: '提醒' })
    expect(entry(tool('search').menu!(ctx)).disabled).toBe(false)
    entry(tool('search').menu!(ctx)).onSelect()
    expect(actions).toEqual([{ type: 'set', key: 'query', value: '' }])
    expect(entry(tool('search').menu!(fakeCtx().ctx)).disabled).toBe(true)
    const html = renderToStaticMarkup(<>{tool('search').render(ctx)}</>)
    expect(html).toContain('value="提醒"')
    expect(html).toContain('aria-label="搜索消息"')
  })

  it('自动滚动：切换 autoScroll', () => {
    const on = fakeCtx()
    entry(tool('autoScroll').menu!(on.ctx)).onSelect()
    expect(on.actions).toEqual([{ type: 'set', key: 'autoScroll', value: false }])
    const off = fakeCtx({ autoScroll: false })
    expect(entry(tool('autoScroll').menu!(off.ctx)).checked).toBe(false)
    entry(tool('autoScroll').menu!(off.ctx)).onSelect()
    expect(off.actions).toEqual([{ type: 'set', key: 'autoScroll', value: true }])
  })

  it('日志设置：打开面板自己的设置窗', () => {
    const { ctx, dialogs } = fakeCtx()
    entry(tool('settings').menu!(ctx)).onSelect()
    expect(dialogs).toEqual(['settings'])
    expect(logsSpec.dialogs).toHaveProperty('settings')
  })

  it('级别开关上标出这一级现有多少条', () => {
    log.error('panel', '炸了')
    log.error('panel', '又炸了')
    log.info('workspace', '新建')
    const { ctx } = fakeCtx()
    const html = renderToStaticMarkup(
      <>
        {tool('level-error').render(ctx)}
        {tool('level-warn').render(ctx)}
      </>,
    )
    expect(html).toContain('aria-label="错误：2 条"')
    expect(html).toContain('aria-label="警告：0 条"')
  })
})

describe('日志面板的主体', () => {
  const body = (settings: Record<string, string | boolean | string[]> = {}) => {
    const { ctx } = fakeCtx(settings)
    const Body = LogsBody
    return renderToStaticMarkup(
      <PanelHostContext value={host()}>
        <Body ctx={ctx} />
      </PanelHostContext>,
    )
  }

  it('没有日志：空态，不画假数据', () => {
    const html = body()
    expect(html).toContain('还没有日志')
    expect(html).not.toContain('role="row"')
  })

  it('三列、最新的在前、按级别着色，整行 title 是完整消息', () => {
    log.info('workspace', '新建工作区：Tab 2')
    log.error('connections.data', '品种目录拉取失败：后端 502')
    const html = body()
    expect(html).toContain('>时间<')
    expect(html).toContain('>来源<')
    expect(html).toContain('>消息<')
    expect(html.indexOf('品种目录拉取失败')).toBeLessThan(html.indexOf('新建工作区'))
    expect(html).toContain('kc-logs-row is-error')
    expect(html).toContain('kc-logs-row is-info')
    expect(html).toContain('title="品种目录拉取失败：后端 502"')
    expect(html).toContain('>数据源<')
    // 颜色之外带级别的字。
    expect(html).toContain('错误：')
  })

  it('筛掉了全部：说一共几条，并给「清除筛选」', () => {
    log.info('workspace', '新建')
    const html = body({ levels: ['error'] })
    expect(html).toContain('没有符合条件的日志')
    expect(html).toContain('一共 1 条')
    expect(html).toContain('清除筛选')
  })

  it('顶上有「行情源」摘要：没开任何数据源时说清为什么空，不画假的行；摘要在表格之上', () => {
    log.info('workspace', '新建')
    const html = body()
    expect(html).toContain('role="group" aria-label="行情源"')
    expect(html).toContain('kc-logs-feeds-empty')
    expect(html).not.toContain('kc-logs-feed ')
    expect(html.indexOf('行情源')).toBeLessThan(html.indexOf('role="row"'))
  })

  it('行多时只画一小段，滚动区的高度仍是全部行', () => {
    for (let index = 0; index < 500; index++) log.info('app', `第 ${index} 条`)
    const html = body()
    expect(html.match(/role="row"/g)!.length).toBeLessThan(30)
    expect(html).toContain('aria-rowcount="501"')
    expect(html).toContain('height:11000px')
  })
})

describe('日志面板切到英文', () => {
  beforeAll(() => activateLocale('en'))
  afterAll(() => activateLocale('zh-CN'))

  it('空态、级别开关的读屏名与工具名都是英文；日志行本身不翻', () => {
    const { ctx } = fakeCtx()
    const Body = LogsBody
    const empty = renderToStaticMarkup(
      <PanelHostContext value={host()}>
        <Body ctx={ctx} />
      </PanelHostContext>,
    )
    expect(empty).toContain('No logs yet')
    expect(empty).not.toContain('还没有日志')

    log.error('panel', '炸了')
    log.error('panel', '又炸了')
    const toggle = renderToStaticMarkup(<>{tool('level-error').render(ctx)}</>)
    expect(toggle).toContain('aria-label="Error: 2 entries"')
    expect(toggle).toContain('title="Hide Error"')
    expect(tool('level-error').label).toBe('Show Error')
    const rows = renderToStaticMarkup(
      <PanelHostContext value={host()}>
        <Body ctx={ctx} />
      </PanelHostContext>,
    )
    expect(rows).toContain('Time')
    expect(rows).toContain('Message')
    expect(rows).toContain('炸了')
  })
})
