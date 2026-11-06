// SPDX-License-Identifier: AGPL-3.0-only
// 「数据集来源」一节（#450）：只列有得选的数据集；自动时写现在用的是谁；选定的来源没连上时写取不到，不显示成别的来源。
import { I18nProvider } from '@lingui/react'
import { CAPABILITY_IDS, CN_INDICES, describeDataset, type SourceInfo } from '@katanaview/market/wire'
import type { ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, beforeAll, describe, expect, it } from 'vite-plus/test'
import { serviceSources } from '../connections/service-sources'
import { activateLocale, i18n } from '../i18n/i18n'
import type { StoragePort } from '../workspace/model'
import { createConsoleController } from '../workspace/store'
import { DatasetSourcesPane } from './DatasetSourcesPane'

beforeAll(() => activateLocale('zh-CN'))
afterEach(() => serviceSources.set([]))

const render = (node: ReactNode) => renderToStaticMarkup(<I18nProvider i18n={i18n}>{node}</I18nProvider>)
const memory = (): StoragePort => {
  const data = new Map<string, string>()
  return { getItem: (key) => data.get(key) ?? null, setItem: (key, value) => void data.set(key, value) }
}

function info(id: string, name: string, bars: boolean, datasets = [CN_INDICES]): SourceInfo {
  const capabilities: SourceInfo['capabilities'] = {}
  for (const capability of CAPABILITY_IDS)
    capabilities[capability] =
      bars || capability === 'query' ? { ok: true } : { ok: false, reason: { code: 'source_unsupported', text: '-' } }
  return {
    id,
    venues: ['XSHG'],
    name,
    scope: '',
    note: '',
    firstTime: 0,
    state: 'ready',
    capabilities,
    datasets: datasets.map((definition) =>
      describeDataset(definition, {
        refresh: { kind: 'interval', seconds: 60 },
        origin: { provider: id, official: false, note: '' },
      }),
    ),
  }
}

describe('数据集来源', () => {
  it('只有一个来源的数据集不列，一个都没有就不显示', () => {
    serviceSources.set([info('ashare', 'A-share public data', true)])
    expect(render(<DatasetSourcesPane controller={createConsoleController(memory())} connections={[]} />)).toBe('')
  })

  it('两个来源：自动时写现在用的是能取的那个；没连上的来源标出来', () => {
    serviceSources.set([info('ashare', 'A-share public data', true), info('mine', 'My indices', false)])
    const out = render(<DatasetSourcesPane controller={createConsoleController(memory())} connections={[]} />)
    expect(out).toContain('A 股主要指数')
    expect(out).not.toContain('A-share major indices')
    expect(out).toContain('现在用：My indices')
  })

  it('选定的来源没连上：写取不到，不显示成别的来源', () => {
    serviceSources.set([info('ashare', 'A-share public data', true), info('mine', 'My indices', false)])
    const controller = createConsoleController(memory())
    controller.setDatasetSource('cn.indices', 'service:ashare')
    const out = render(<DatasetSourcesPane controller={controller} connections={[]} />)
    expect(out).toContain('选定的来源取不到')
    expect(out).not.toContain('现在用：')
  })
})
