// SPDX-License-Identifier: AGPL-3.0-only
// 按配置接的数据源的编辑器与那一节（#450 第 4 步）：配置原文进文本框、token 是空的密码框、挑数据集后出它的参数框；
// 没连上本机服务那一节不显示。组件渲染成字符串测结构，点击流程在浏览器里验。
import { I18nProvider } from '@lingui/react'
import type { ReactNode } from 'react'
import { renderToStaticMarkup as renderMarkup } from 'react-dom/server'
import { beforeAll, describe, expect, it } from 'vite-plus/test'
import type { CustomSourcesClient } from '../connections/custom-sources'
import type { LocalServiceMonitor, LocalServiceState } from '../connections/local-service'
import { activateLocale, i18n } from '../i18n/i18n'
import { CustomSourceEditor } from './CustomSourceEditor'
import { CustomSourcesPane } from './CustomSourcesPane'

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
}
const monitor = (state: LocalServiceState): LocalServiceMonitor => ({
  get: () => state,
  endpoint: () => null,
  subscribe: () => () => {},
  refresh: () => {},
})

const SAVED = {
  id: 'my-adjust',
  name: 'Mine',
  text: 'id: my-adjust\nname: Mine\ndatasets:\n  cn.adjustFactors:\n    url: https://a.example',
  datasets: ['cn.adjustFactors'],
  auth: 'bearer' as const,
  tokenStored: true,
}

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
  })

  it('那一节：连上本机服务才显示，带「添加自定义数据源」', () => {
    expect(render(<CustomSourcesPane monitor={monitor({ status: 'absent' })} client={client} />)).toBe('')
    const out = render(
      <CustomSourcesPane monitor={monitor({ status: 'connected', version: '1', latencyMs: 5 })} client={client} />,
    )
    expect(out).toContain('aria-label="按配置接的数据源"')
    expect(out).toContain('添加自定义数据源')
  })
})
