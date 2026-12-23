// SPDX-License-Identifier: AGPL-3.0-only
// 按配置接的数据源的编辑器（#450 第 4 步）：配置原文进文本框、token 是空的密码框、挑数据集后出它的参数框。组件渲染成字符串测结构，点击流程在浏览器里验。
import { I18nProvider } from '@lingui/react'
import type { ReactNode } from 'react'
import { renderToStaticMarkup as renderMarkup } from 'react-dom/server'
import { beforeAll, describe, expect, it } from 'vite-plus/test'
import type { CustomSourcesClient, ImportPreview as Incoming } from '../../connections/sources/custom-sources'
import { activateLocale, i18n } from '../../i18n/i18n'
import { CustomSourceEditor } from './CustomSourceEditor'
import { ImportPreview } from './ImportPreview'

beforeAll(() => activateLocale('zh-CN'))

const render = (node: ReactNode) => renderMarkup(<I18nProvider i18n={i18n}>{node}</I18nProvider>)

const unused = () => Promise.reject(new Error('not called'))
const client: CustomSourcesClient = {
  list: () => new Promise(() => {}),
  create: unused,
  update: unused,
  remove: unused,
  preview: unused,
  saveToken: unused,
  clearToken: unused,
  importPreview: unused,
  venues: () => new Promise(() => {}),
  saveVenue: unused,
  removeVenue: unused,
}
const SAVED = {
  id: 'my-adjust',
  name: 'Mine',
  text: 'id: my-adjust\nname: Mine\ndatasets:\n  cn.adjustFactors:\n    url: https://a.example',
  datasets: ['cn.adjustFactors'],
  auth: 'bearer' as const,
  tokenStored: true,
}

const RECORDS_ONLY = {
  id: 'files-demo',
  name: 'Local files',
  text: 'id: files-demo\nname: Local files\nvenue: XFILES\nrecords:\n  trades:\n    file: { format: dbn }',
  datasets: [],
  auth: 'none' as const,
  tokenStored: false,
  venue: 'XFILES',
  schemas: [
    { schema: 'trades', history: true, file: 'dbn', poll: null },
    { schema: 'ohlcv-1m', history: true, file: null, poll: 5 },
  ],
  admission: {
    ok: true,
    at: 1,
    schemas: [
      { schema: 'trades', mode: 'history' as const, ok: true },
      { schema: 'ohlcv-1m', mode: 'history' as const, ok: true },
      { schema: 'ohlcv-1m', mode: 'live' as const, ok: false },
    ],
    failures: [],
    notes: ['trades 实时：订阅后没有新的记录'],
  },
}

describe('按配置接的数据源 v2（记录型 schema）', () => {
  it('只有 records、没有 datasets 的源：没有「试取」也没有试取的数据集；有场所登记；列出每个 schema 的来源、轮询间隔与检查结果', () => {
    const out = render(
      <CustomSourceEditor client={client} editing={RECORDS_ONLY} onSaved={() => {}} onCancel={() => {}} />,
    )
    expect(out).not.toContain('试取一次')
    expect(out).not.toContain('试取的数据集')
    expect(out).toContain('登记场所')
    expect(out).toContain('aria-label="能力与一致性检查"')
    expect(out).toContain('本地文件（dbn）')
    expect(out).toContain('轮询，间隔 5 秒')
    expect(out).toContain('trades 实时：订阅后没有新的记录')
    expect(out).toContain('不合格')
    expect(out).toContain('保存')
  })
})

describe('按配置接的数据源', () => {
  it('新加：空的配置框，token 是空的密码框；试取与保存在没写配置时是灰的', () => {
    const out = render(<CustomSourceEditor client={client} editing={null} onSaved={() => {}} onCancel={() => {}} />)
    expect(out).toContain('aria-label="添加自定义数据源"')
    expect(out).toMatch(/<textarea[^>]*id="custom-source-config"[^>]*><\/textarea>/)
    expect(out).toMatch(
      /<input[^>]*type="password"[^>]*id="custom-source-token"|<input[^>]*id="custom-source-token"[^>]*type="password"/,
    )
    expect(out).not.toMatch(/id="custom-source-token"[^>]*value="[^"]/)
    expect(out).toMatch(/<button[^>]*disabled=""[^>]*>试取一次/)
    expect(out).toMatch(/<button[^>]*disabled=""[^>]*>保存/)
  })

  it('改：配置原文在框里，试取的是配置里写的数据集，出那个数据集的参数框；存过 token 的只说存过', () => {
    const out = render(<CustomSourceEditor client={client} editing={SAVED} onSaved={() => {}} onCancel={() => {}} />)
    expect(out).toContain('aria-label="改数据源 Mine"')
    expect(out).toContain('id: my-adjust\nname: Mine\ndatasets:')
    expect(out).toContain('cn.adjustFactors · A-share adjustment factors')
    expect(out).toContain('id="custom-source-param-symbol"')
    expect(out).not.toContain('id="custom-source-param-date"')
    expect(out).toContain('已保存一份（不再显示），填了就换掉')
    // 原来列表下那块的「导出」「清 token」搬进了这里（#1658）。
    expect(out).toContain('导出配置')
    expect(out).toContain('清 token')
  })
})

describe('导入预览（#2377）', () => {
  const preview: Incoming = {
    text: 'id: mine',
    id: 'mine',
    name: 'Mine',
    idState: 'free',
    suggestedId: null,
    auth: 'bearer',
    tables: [],
    datasets: ['cn.indices'],
    schemas: [{ schema: 'trades', source: 'file', poll: null }],
  }
  const show = (over: Partial<Incoming>) =>
    render(
      <ImportPreview
        preview={{ ...preview, ...over }}
        busy={false}
        onRename={() => {}}
        onLoad={() => {}}
        onDismiss={() => {}}
      />,
    )

  it('写出会登记什么与要不要 token；id 没被用时没有换标识的输入', () => {
    const html = show({})
    expect(html).toContain('cn.indices')
    expect(html).toContain('trades')
    expect(html).toContain('要 token')
    expect(html).not.toContain('custom-import-rename')
  })

  it('id 撞了已有的：有换标识的输入，建议的标识预填；撞了内置的不能载入', () => {
    const exists = show({ idState: 'exists', suggestedId: 'mine-2' })
    expect(exists).toContain('custom-import-rename')
    expect(exists).toContain('value="mine-2"')
    expect(exists).toContain('不会覆盖')
    expect(show({ idState: 'reserved' })).toMatch(/<button[^>]*disabled=""[^>]*>载入到配置框/)
  })
})
