// SPDX-License-Identifier: AGPL-3.0-only
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vite-plus/test'
import { APP_ORIGIN, APP_URL, isAppPage, resolveAppFile } from './app-protocol.ts'

const ROOT = resolve('/app/dist/web')

describe('katana://app 的文件解析', () => {
  it('根路径给 index.html，路径落在 web 目录里', () => {
    expect(resolveAppFile(ROOT, APP_URL)).toBe(join(ROOT, 'index.html'))
    expect(resolveAppFile(ROOT, 'katana://app/')).toBe(join(ROOT, 'index.html'))
    expect(resolveAppFile(ROOT, 'katana://app')).toBe(join(ROOT, 'index.html'))
    expect(resolveAppFile(ROOT, 'katana://app/assets/index-abc.js')).toBe(join(ROOT, 'assets', 'index-abc.js'))
    expect(resolveAppFile(ROOT, 'katana://app/assets/a.js?x=1#top')).toBe(join(ROOT, 'assets', 'a.js'))
    expect(resolveAppFile(ROOT, 'katana://app/a%20b.svg')).toBe(join(ROOT, 'a b.svg'))
  })

  it('网址里的 ../ 由 URL 解析先收敛，结果一定还在 web 目录里', () => {
    expect(resolveAppFile(ROOT, 'katana://app/../secret')).toBe(join(ROOT, 'secret'))
    expect(resolveAppFile(ROOT, 'katana://app/assets/../../secret')).toBe(join(ROOT, 'secret'))
    expect(resolveAppFile(ROOT, 'katana://app/%2e%2e/secret')).toBe(join(ROOT, 'secret'))
  })

  it('想跳出 web 目录的一律拒绝：编码过的斜杠再解出 ../、反斜杠、空字节、坏的编码', () => {
    for (const url of [
      'katana://app/%2e%2e%2fsecret',
      'katana://app/assets/%2e%2e%2f%2e%2e%2fsecret',
      'katana://app/..%5Csecret',
      'katana://app/a%00b',
      'katana://app/%E0%A4%A',
    ])
      expect(resolveAppFile(ROOT, url), url).toBeNull()
  })

  it('不是这个协议或这个主机的网址不认', () => {
    for (const url of ['http://app/index.html', 'katana://other/index.html', 'file:///etc/passwd', 'not a url', ''])
      expect(resolveAppFile(ROOT, url), url).toBeNull()
  })

  it('界面页面的判断：只认界面自己的来源', () => {
    expect(isAppPage('katana://app/index.html#/w/x', APP_ORIGIN)).toBe(true)
    expect(isAppPage('katana://app', APP_ORIGIN)).toBe(true)
    expect(isAppPage('katana://other/', APP_ORIGIN)).toBe(false)
    expect(isAppPage('https://evil.example/', APP_ORIGIN)).toBe(false)
    expect(isAppPage('http://127.0.0.1:5173/', 'http://127.0.0.1:5173')).toBe(true)
    expect(isAppPage('http://127.0.0.1:5174/', 'http://127.0.0.1:5173')).toBe(false)
    expect(isAppPage(undefined, APP_ORIGIN)).toBe(false)
    expect(isAppPage('garbage', APP_ORIGIN)).toBe(false)
  })
})
