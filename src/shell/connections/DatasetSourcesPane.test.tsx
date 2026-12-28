// SPDX-License-Identifier: AGPL-3.0-only
// 「数据集来源」一节（#450）：只列有得选的数据集；自动时写现在用的是谁；选定的来源没连上时写取不到，不显示成别的来源。
// 设置 › 数据源（#3021）：不折叠、列全部可展开、最近一次取表、没有数据集时写一行字。
import { I18nProvider } from '@lingui/react'
import { CAPABILITY_IDS, type SourceInfo } from '@katanaview/market/wire/protocol'
import { CN_FINANCIALS } from '@katanaview/market/wire/cn/financials'
import { CN_INDICES } from '@katanaview/market/wire/cn/market'
import { describeDataset, type DatasetDefinition } from '@katanaview/market/wire/dataset'
import type { ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vite-plus/test'
import { serviceSources } from '../../connections/sources/service-sources'
import { datasetProvider } from '../../connections/sources/sources'
import { activateLocale, i18n } from '../../i18n/i18n'
import type { StoragePort } from '../../workspace/model'
import { createConsoleController } from '../../workspace/store'
import { DatasetSourcesPane } from './DatasetSourcesPane'

beforeAll(() => activateLocale('zh-CN'))
afterEach(() => {
  vi.restoreAllMocks()
  serviceSources.set([])
})
const signal = new AbortController().signal

const render = (node: ReactNode) => renderToStaticMarkup(<I18nProvider i18n={i18n}>{node}</I18nProvider>)
const memory = (): StoragePort => {
  const data = new Map<string, string>()
  return { getItem: (key) => data.get(key) ?? null, setItem: (key, value) => void data.set(key, value) }
}

function info(
  id: string,
  name: string,
  bars: boolean,
  datasets: readonly DatasetDefinition[] = [CN_INDICES],
): SourceInfo {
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

  it('两个都能取：自动时写现在用的是服务顺序里第一个', () => {
    serviceSources.set([info('ashare', 'A-share public data', true), info('mine', 'My indices', false)])
    const out = render(
      <DatasetSourcesPane controller={createConsoleController(memory())} connections={['service:ashare']} />,
    )
    expect(out).toContain('A 股主要指数')
    // 不露内部编号，折叠在「高级：数据来源优先级」里。
    expect(out).not.toContain('<small>cn.indices</small>')
    expect(out).toContain('高级：数据来源优先级')
    expect(out).not.toContain('A-share major indices')
    expect(out).toContain('自动 · 现在用 A-share public data')
    expect(out).toContain('还没取过')
  })

  it('只有一个来源现在能取（另一个没连上）：没得选，不列', () => {
    serviceSources.set([info('ashare', 'A-share public data', true), info('mine', 'My indices', false)])
    expect(render(<DatasetSourcesPane controller={createConsoleController(memory())} connections={[]} />)).toBe('')
  })

  it('选定的来源没连上：写取不到，不显示成别的来源', () => {
    serviceSources.set([info('ashare', 'A-share public data', true), info('mine', 'My indices', false)])
    const controller = createConsoleController(memory())
    controller.setDatasetSource('cn.indices', 'service:ashare')
    const out = render(<DatasetSourcesPane controller={controller} connections={[]} />)
    expect(out).toContain('选定的 A-share public data 没连上，取不到')
    expect(out).not.toContain('现在用')
  })
})

describe('设置 › 数据源里（standalone）', () => {
  it('不折叠、写数据集编号；只有一个来源的先不列，按钮写另有几个', () => {
    serviceSources.set([
      info('ashare', 'A-share public data', true, [CN_INDICES, CN_FINANCIALS]),
      info('mine', 'My indices', false),
    ])
    const out = render(
      <DatasetSourcesPane controller={createConsoleController(memory())} connections={['service:ashare']} standalone />,
    )
    expect(out).not.toContain('高级：数据来源优先级')
    expect(out).toContain('<small>cn.indices</small>')
    expect(out).not.toContain('cn.financials')
    expect(out).toContain('显示全部（另有 1 个只有一个来源）')
  })

  it('最近一次取表：成功的写实际给数的那一家；换了上游以后重取，写新的那一家', async () => {
    serviceSources.set([info('ashare', 'A-share public data', true), info('mine', 'My indices', false)])
    const controller = createConsoleController(memory())
    const page = () =>
      render(<DatasetSourcesPane controller={controller} connections={['service:ashare']} standalone />)
    const fetchFrom = async (provider: string) => {
      vi.spyOn(serviceSources, 'query').mockReturnValue(
        async () => ({ source: { provider, fallback: false } }) as never,
      )
      await datasetProvider('cn.indices', ['service:ashare'], {})!.query('cn.indices', {}, signal)
    }
    await fetchFrom('eastmoney')
    expect(page()).toContain('data-last="ok"')
    expect(page()).toContain('给数的是东方财富')
    await fetchFrom('sim')
    expect(page()).toContain('给数的是模拟行情')
    expect(page()).not.toContain('给数的是东方财富')
  })

  it('最近一次取表没成：写原因原文，不写给数的那一家', async () => {
    serviceSources.set([info('ashare', 'A-share public data', true), info('mine', 'My indices', false)])
    const controller = createConsoleController(memory())
    vi.spyOn(serviceSources, 'query').mockReturnValue(async () => {
      throw new Error('upstream 503')
    })
    const provider = datasetProvider('cn.indices', ['service:ashare'], {})!
    await expect(provider.query('cn.indices', {}, signal)).rejects.toThrow('upstream 503')
    const out = render(<DatasetSourcesPane controller={controller} connections={['service:ashare']} standalone />)
    expect(out).toContain('data-last="failed"')
    expect(out).toContain('upstream 503')
    expect(out).not.toContain('给数的是')
  })

  it('一个数据集都没有：写一行字，不是空白', () => {
    const out = render(
      <DatasetSourcesPane controller={createConsoleController(memory())} connections={[]} standalone />,
    )
    expect(out).toContain('本机服务没连上')
  })
})
