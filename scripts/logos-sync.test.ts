// SPDX-License-Identifier: AGPL-3.0-only
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { inflateSync } from 'node:zlib'
import { afterEach, describe, expect, it } from 'vite-plus/test'
// @ts-expect-error 脚本是 .mjs，没有类型
import { domainOf, finish, listedStocks, slimIco, usableIcon } from './logos-sync.mjs'

/** 名单里那张全白的占位图标（压缩过）。 */
const STOCK_SAMPLE = inflateSync(
  Buffer.from('eNrtybENgDAQQ9FPT40oKK7MGIyWcbIlGEXMQMF/J7vwwZKrIr0zVtiAlmTiZO6Pnl8dM69LkiRJ0m/wsRvTDfdw', 'base64'),
)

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

  it('美股名单只留在市股票：ETF、测试代码和末尾的文件时间都不算', () => {
    const nasdaq = [
      'Symbol|Security Name|Market Category|Test Issue|Financial Status|Round Lot Size|ETF|NextShares',
      'AAPL|Apple Inc.|Q|N|N|100|N|N',
      'QQQ|Invesco QQQ|G|N|N|100|Y|N',
      'ZZZTT|Test Stock|Q|Y|N|100|N|N',
      'File Creation Time: 1230202621:31|||||||',
      '',
    ].join('\r\n')
    const other = [
      'ACT Symbol|Security Name|Exchange|CQS Symbol|ETF|Round Lot Size|Test Issue|NASDAQ Symbol',
      'BRK.B|Berkshire|N|BRK.B|N|100|N|BRK.B',
      'ZTEST|Test|N|ZTEST|N|100|Y|ZTEST',
      'File Creation Time: 1230202621:31||||||',
    ].join('\r\n')
    expect(listedStocks(nasdaq, 'nasdaqlisted')).toEqual([{ symbol: 'AAPL', venue: 'XNAS', name: 'Apple Inc.' }])
    expect(listedStocks(other, 'otherlisted')).toEqual([{ symbol: 'BRK.B', venue: 'XNYS', name: 'Berkshire' }])
  })

  it('多尺寸的 .ico 只留 64 像素以上最小的那个', () => {
    const ico = Buffer.alloc(6 + 3 * 16 + 9)
    ico.writeUInt16LE(1, 2)
    ico.writeUInt16LE(3, 4)
    for (const [i, [width, size, at]] of [
      [32, 2, 54],
      [64, 3, 56],
      [0, 4, 59],
    ].entries()) {
      ico[6 + i * 16] = width!
      ico.writeUInt32LE(size!, 14 + i * 16)
      ico.writeUInt32LE(at!, 18 + i * 16)
    }
    ico.fill(7, 56, 59)
    const slim: Buffer = slimIco(ico)
    expect(slim.length).toBe(25)
    expect([slim.readUInt16LE(4), slim[6], slim.readUInt32LE(18)]).toEqual([1, 64, 22])
    expect([...slim.subarray(22)]).toEqual([7, 7, 7])
  })

  it('建站工具的默认图标和超过 400KB 的图不用，正好 400KB 的用', () => {
    const dir = mkdtempSync(join(tmpdir(), 'logos-'))
    dirs.push(dir)
    const file = join(dir, 'a.png')
    writeFileSync(file, Buffer.alloc(400_000))
    expect(usableIcon(file)).toHaveLength(400_000)
    writeFileSync(file, Buffer.alloc(400_001))
    expect(usableIcon(file)).toBeUndefined()
    writeFileSync(file, STOCK_SAMPLE)
    expect(usableIcon(file)).toBeUndefined()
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
    expect(readFileSync(join(out, '600519.XSHG.svg'), 'utf8')).toMatch(/id="live".*data:image\/png;base64,/)
    expect(readFileSync(join(out, '000002.XSHE.svg'), 'utf8')).toMatch(/id="live".*class="ktc"/)
    expect(JSON.parse(readFileSync(join(out, 'manifest.json'), 'utf8')).entries).toEqual([
      { symbol: '600519.XSHG', source: 'website' },
      { symbol: '000002.XSHE', source: 'generated' },
    ])
  })
})
