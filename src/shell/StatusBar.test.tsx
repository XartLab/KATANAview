// SPDX-License-Identifier: AGPL-3.0-only
import { I18nProvider } from '@lingui/react'
import type { ReactNode } from 'react'
import { renderToStaticMarkup as renderMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vite-plus/test'
import type { ConnectionSummary } from '../connections/connection-summary'
import type { LocalServiceMonitor } from '../connections/local-service'
import { startReplay } from '../connections/replay'
import { i18n } from '../i18n/i18n'
import { StatusBar } from './StatusBar'

const render = (node: ReactNode) => renderMarkup(<I18nProvider i18n={i18n}>{node}</I18nProvider>)

const monitor: LocalServiceMonitor = {
  get: () => ({ status: 'connected', version: '0.1.0', latencyMs: 7 }),
  endpoint: () => null,
  subscribe: () => () => {},
  refresh: () => {},
}
const summary: ConnectionSummary = {
  tone: 'ok',
  label: '2 个连接 · 全部已连接',
  hint: '2 个连接 · 全部已连接',
  rows: [],
  counts: { error: 0, connecting: 0, connected: 2, off: 1 },
}
const bar = (replay = false) =>
  render(
    <StatusBar
      summary={summary}
      replay={
        replay
          ? startReplay(
              { session: 1, scope: 'all', owner: 'p', start: 0, step: 60_000, speed: 5, playing: true },
              1_000,
            )
          : null
      }
      monitor={monitor}
      onSearch={() => {}}
      onOpenConnections={() => {}}
    />,
  )

describe('底栏（#1097）', () => {
  it('有 GO Bar 按钮、SERVICE 与 FEEDS 段和时钟；FEEDS 读数是已连接 / 总数，无障碍名是连接汇总的话', () => {
    const html = bar()
    expect(html).toContain('kc-gobar')
    expect(html).toContain('搜索命令')
    expect(html).toContain('SERVICE')
    expect(html).toContain('>7ms<')
    expect(html).toContain('>2/3<')
    expect(html).toContain('aria-label="2 个连接 · 全部已连接"')
    expect(html).toContain('kc-status-clock')
  })

  it('REPLAY 段只在回放中渲染', () => {
    expect(bar(false)).not.toContain('REPLAY')
    const html = bar(true)
    expect(html).toContain('REPLAY')
    expect(html).toContain('播放 5 步/秒')
  })

  it('整条栏亮灯不超过 2 盏（时钟不算）：回放中也只有 SERVICE 与 FEEDS 两盏灯', () => {
    expect(bar(true).match(/class="k-led ok"/g)).toHaveLength(2)
  })
})
