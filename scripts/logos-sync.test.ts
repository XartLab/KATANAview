// SPDX-License-Identifier: AGPL-3.0-only
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vite-plus/test'
// @ts-expect-error 脚本是 .mjs，没有类型
import { domainOf, finish } from './logos-sync.mjs'

const dirs: string[] = []
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

describe('股票徽标下载', () => {
  it('公司资料里写得乱的网址都能取出域名，没有的给空', () => {
    expect(domainOf('www.vanke.com')).toBe('www.vanke.com')
    expect(domainOf('HTTP://WWW.Example.com.cn/index.html')).toBe('www.example.com.cn')
    expect(domainOf('www。example。cn；www.other.cn')).toBe('www.example.cn')
    expect(domainOf(null)).toBe('')
  })

  it('每只都有图：下到官网图标的用图标，没下到的生成；清单是页面认的 entries 数组', () => {
    const out = mkdtempSync(join(tmpdir(), 'logos-'))
    dirs.push(out)
    const web = join(out, '.web')
    mkdirSync(web)
    writeFileSync(join(web, '600519.XSHG.png'), 'png')
    writeFileSync(
      join(web, 'manifest.json'),
      JSON.stringify({ entries: { a: { key: '600519.XSHG', status: 'ok', file: '600519.XSHG.png' } } }),
    )
    finish(out, web, [
      { symbol: '600519', venue: 'XSHG', name: '贵州茅台', industry: '酒、饮料和精制茶制造业' },
      { symbol: '000002', venue: 'XSHE', name: '万科A', industry: '房地产业' },
    ])
    expect(readFileSync(join(out, '600519.XSHG.svg'), 'utf8')).toContain('data:image/png;base64,')
    expect(readFileSync(join(out, '000002.XSHE.svg'), 'utf8')).toContain('class="ktc"')
    expect(JSON.parse(readFileSync(join(out, 'manifest.json'), 'utf8')).entries).toEqual([
      { symbol: '600519.XSHG', source: 'website' },
      { symbol: '000002.XSHE', source: 'generated' },
    ])
  })
})
