// SPDX-License-Identifier: AGPL-3.0-only
// 股票的公司徽标：`pnpm logos:sync [目录，默认 public/logos] [cn|us]`。
//   1. 名单与官网：A 股、美股的代码、名称和公司网址（东方财富的公司资料；美股在市名单用纳斯达克公布的）。
//   2. 官网图标：交给组件库的 `katana-logos sync`，图放 `<目录>/.web/`，下次只补没有的。
//   3. 每只一张 `代码.MIC.svg`：有官网图标的包进圆底；没有的用我们自己的 `@xartlab/company-marks` 按行业画一枚，同一只每次都一样。
// 加密币不用下，图标随组件库带。徽标是各公司的商标，不进仓库；也不取别的平台的徽标文件（见 docs/contributing/setup.md）。
import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { extname, join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { companyMark } from '@xartlab/company-marks'

const HEADERS = { 'user-agent': 'Mozilla/5.0' }
// 一页公司资料实测 0.4–0.8 秒，一份美股名单 1.5–2.6 秒（2026-12-31，各取十来次）；等待放到十倍以上，只防一直不回。
const PROFILE_TIMEOUT_MS = 25_000
const LISTED_TIMEOUT_MS = 30_000
/** 一页都不能少，偶尔会回「服务器繁忙」；四次还不行就报错，不拿残缺名单往下走。 */
const PROFILE_TRIES = 4
/** 同时开的网站数。抽两批 A 股各 390 家：开 100 个要 50 秒以上，400 个 38 秒，都取到 197 张（2026-12-31）。 */
const CONCURRENCY = '400'
const PROFILES = 'https://datacenter.eastmoney.com/securities/api/data/v1/get'
const LISTED = 'https://www.nasdaqtrader.com/dynamic/SymDir'
const CN_VENUES = { SH: 'XSHG', SZ: 'XSHE', BJ: 'BJSE' }
const US_VENUES = { N: 'XNYS', A: 'XASE', P: 'ARCX', Z: 'BATS' }

/** 公司资料里的网址写法很乱（带 http、路径、全角符号、几个网址连写）：取第一个域名，认不出给空。 */
export function domainOf(site) {
  const plain = (site ?? '')
    .toLowerCase()
    .replaceAll('。', '.')
    .replace(/https?:?\/*/g, '')
  return /[a-z0-9-]+(?:\.[a-z0-9-]+)+/.exec(plain)?.[0] ?? ''
}

/** 地址带 `#live` 时像硬币一样翻面，跟自己画的那些同一个开关。 */
const FLIP =
  '<style>@keyframes f{0%,100%{transform:none}50%{transform:scaleX(-1)}}#live:target g{transform-origin:32px 32px;animation:f 1.6s ease-in-out infinite}</style>'
const circle = (inner) =>
  `<svg xmlns="http://www.w3.org/2000/svg" id="live" viewBox="0 0 64 64">${FLIP}<clipPath id="c"><circle cx="32" cy="32" r="32"/></clipPath><g clip-path="url(#c)">${inner}</g></svg>\n`

/** 建站工具和框架自带的图标（WordPress、Vue、React、Webflow、阿里云、空白文件……）：公司没换掉默认图，不算它的徽标。按文件 sha1 前 12 位认。 */
const STOCK_ICONS = new Set(
  '1120538c77ad 0209760c8e31 027f41ebf680 0686d0c35f2f 116425cfc132 1c0c85678ae9 1c3671510d60 27608d84e28f 2a62bdd689a8 384023452346 55263cd7da57 5a55b83e73be 5f0926ba6bec 60039efa3dc2 7f4f2d68782a 8f20cc5b884b 9731f9b9fd5e 9bdf72a290af 9ecfcc8f0ead a97daa53750e abbe5f24dae7 ad0186b2ab69 be24ecf5ff3f c0605efed936 c2cd244001ee c3532d39f298 cab5cc2527a6 e5c92646c68b ee4c109d5bee f1f1489abece'.split(
    ' ',
  ),
)
/** 再大就是没压缩过的原图，列表里几十张会拖慢页面。2026-12-31 全市场 7869 张：中位 4KB，99% 在 134KB 以内，超过 400KB 的 13 张、最大 2.4MB。 */
const MAX_BYTES = 400_000

/** .ico 里常有十来个尺寸：只留 64 像素以上最小的一个，都不到就留最大的。 */
export function slimIco(bytes) {
  if (bytes.length < 22 || bytes.readUInt32LE(0) !== 0x10000) return bytes
  const images = Array.from({ length: bytes.readUInt16LE(4) }, (_, i) => bytes.subarray(6 + i * 16, 22 + i * 16))
    .filter((entry) => entry.length === 16)
    .map((entry) => ({ entry, width: entry[0] || 256, size: entry.readUInt32LE(8), at: entry.readUInt32LE(12) }))
    .filter(({ at, size }) => at + size <= bytes.length)
    .toSorted((a, b) => a.width - b.width || b.size - a.size)
  const best = images.find(({ width }) => width >= 64) ?? images.at(-1)
  if (!best) return bytes
  const head = Buffer.from([0, 0, 1, 0, 1, 0, ...best.entry])
  head.writeUInt32LE(22, 18)
  return Buffer.concat([head, bytes.subarray(best.at, best.at + best.size)])
}

/** 能用就给字节，默认图标、过大的给空。 */
export function usableIcon(file) {
  const raw = readFileSync(file)
  if (STOCK_ICONS.has(createHash('sha1').update(raw).digest('hex').slice(0, 12))) return undefined
  const bytes = file.endsWith('.ico') ? slimIco(raw) : raw
  return bytes.length > MAX_BYTES ? undefined : bytes
}

const MIME = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.ico': 'image/x-icon',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.svg': 'image/svg+xml',
}

/** 官网图标包进白底圆里：留一点边，方图的四角不会被切掉太多；描一圈淡影，白色的图标也看得见。 */
export const wrapIcon = (bytes, ext) =>
  circle(
    `<rect width="64" height="64" fill="#fff"/><filter id="s"><feDropShadow dx="0" dy="0" stdDeviation="1" flood-color="#000" flood-opacity=".55"/></filter><image filter="url(#s)" x="7" y="7" width="50" height="50" href="data:${MIME[ext] ?? 'image/png'};base64,${bytes.toString('base64')}"/>`,
  )

async function profiles(report, source, industry) {
  const page = async (number) => {
    const query = new URLSearchParams({
      reportName: report,
      columns: `SECUCODE,SECURITY_NAME_ABBR,ORG_WEB,${industry}`,
      pageNumber: String(number),
      pageSize: '1000',
      source,
      client: 'PC',
    })
    for (let attempt = 1; ; attempt++) {
      try {
        const body = await (
          await fetch(`${PROFILES}?${query}`, { headers: HEADERS, signal: AbortSignal.timeout(PROFILE_TIMEOUT_MS) })
        ).json()
        if (body.result) return body.result
        throw new Error(body.message)
      } catch (error) {
        if (attempt === PROFILE_TRIES) throw new Error(`公司资料第 ${number} 页没取到`, { cause: error })
      }
    }
  }
  const first = await page(1)
  const rows = [...first.data]
  for (let number = 2; number <= first.pages; number += 4) {
    const batch = Array.from({ length: Math.min(4, first.pages - number + 1) }, (_, i) => page(number + i))
    for (const result of await Promise.all(batch)) rows.push(...result.data)
  }
  return rows.map((row) => ({
    code: row.SECUCODE,
    name: row.SECURITY_NAME_ABBR ?? '',
    domain: domainOf(row.ORG_WEB),
    industry: row[industry] ?? '',
  }))
}

async function cnMarket() {
  const rows = await profiles('RPT_HSF9_BASIC_ORGINFO', 'HSF10', 'INDUSTRYCSRC1')
  return rows.flatMap(({ code, name, domain, industry }) => {
    const [symbol, suffix] = code.split('.')
    const venue = CN_VENUES[suffix]
    return venue && /^(?:60|68|00|30|92|8|4)/.test(symbol) ? [{ symbol, venue, name, domain, industry }] : []
  })
}

/** 纳斯达克公布的名单 → 在市股票：去掉表头、ETF、测试代码，和最后一行的文件生成时间。 */
export function listedStocks(text, file) {
  const [etf, test] = file === 'nasdaqlisted' ? [6, 3] : [4, 6]
  return text
    .split(/\r?\n/)
    .slice(1)
    .flatMap((line) => {
      const cells = line.split('|')
      const venue = file === 'nasdaqlisted' ? 'XNAS' : US_VENUES[cells[2]]
      const stock = cells.length >= 7 && /^[A-Z.$]+$/.test(cells[0]) && cells[etf] !== 'Y' && cells[test] !== 'Y'
      return stock && venue ? [{ symbol: cells[0], venue, name: cells[1] }] : []
    })
}

async function usMarket() {
  const known = new Map(
    (await profiles('RPT_USF10_INFO_ORGPROFILE', 'SECURITIES', 'BELONG_INDUSTRY')).map((row) => [
      row.code.replace(/\.[A-Z]$/, '').replaceAll('_', '.'),
      row,
    ]),
  )
  const out = []
  for (const file of ['nasdaqlisted', 'otherlisted']) {
    const response = await fetch(`${LISTED}/${file}.txt`, {
      headers: HEADERS,
      signal: AbortSignal.timeout(LISTED_TIMEOUT_MS),
    })
    for (const { symbol, venue, name } of listedStocks(await response.text(), file)) {
      const profile = known.get(symbol)
      out.push({
        symbol,
        venue,
        name: profile?.name ?? name,
        domain: profile?.domain ?? '',
        industry: profile?.industry ?? '',
      })
    }
  }
  return out
}

const csvCell = (value) => `"${String(value).replaceAll('"', '""')}"`

function writeList(web, rows) {
  const file = join(web, 'market.csv')
  const lines = rows.map((row) => [row.symbol, row.venue, row.name, row.domain].map(csvCell).join(','))
  writeFileSync(file, `symbol,venue,name,domain\n${lines.join('\n')}\n`)
  return file
}

/** 组件库的下载工具；没取到的品种不算失败。 */
function fetchIcons(list, out, extra = []) {
  // 小公司的网站常打不开：不重试，也不查 Wikidata（A 股几乎没有），全市场八分钟左右；默认设置要几个小时。
  const config = join(out, 'config.json')
  writeFileSync(config, JSON.stringify({ retries: 0, sources: [{ type: 'website' }], wikidata: { domains: false } }))
  const bin = resolve('node_modules/@katana-ui/logos/bin/katana-logos.mjs')
  return new Promise((done, fail) => {
    const child = spawn(
      process.execPath,
      [bin, 'sync', '--list', list, '--out', out, '--config', config, '--concurrency', CONCURRENCY, ...extra],
      {
        stdio: ['ignore', 'ignore', 'inherit'],
        // 域名解析默认只有 4 个线程，几百个网站会全堵在那一步。
        env: { ...process.env, UV_THREADPOOL_SIZE: '256' },
      },
    )
    child.on('error', fail)
    child.on('close', (code) => (code === 0 ? done() : fail(new Error(`katana-logos 退出码 ${code}`))))
  })
}

async function main(target, only) {
  if (target.startsWith('--') || ![undefined, 'cn', 'us'].includes(only))
    throw new Error('用法：pnpm logos:sync [目录] [cn|us]，名单自动取，不再要 --list')
  const out = resolve(target)
  const web = join(out, '.web')
  mkdirSync(web, { recursive: true })
  const market = [...(only === 'us' ? [] : await cnMarket()), ...(only === 'cn' ? [] : await usMarket())]
  console.log(`名单 ${market.length} 只，${market.filter((row) => row.domain).length} 只有官网`)
  const known = market.filter((row) => row.domain)
  await fetchIcons(writeList(web, known), web)
  // 不少老网站只开 http：没取到的再按 http 试一轮。
  const got = downloaded(web)
  const missing = known.filter((row) => !got.has(`${row.symbol}.${row.venue}`))
  await fetchIcons(
    writeList(
      web,
      missing.map((row) => ({ ...row, domain: `http://${row.domain}` })),
    ),
    web,
    ['--refresh', '0'],
  )
  finish(out, web, market)
}

/** 下载工具的清单 → 「代码.MIC」对应的文件名，只要真下到的。 */
export const iconFiles = (manifest) =>
  new Map(
    Object.values(manifest.entries ?? {}).flatMap((entry) =>
      entry.status === 'ok' && entry.file ? [[entry.key, entry.file]] : [],
    ),
  )

function downloaded(web) {
  const file = join(web, 'manifest.json')
  return existsSync(file) ? iconFiles(JSON.parse(readFileSync(file, 'utf8'))) : new Map()
}

/** 每只写一张 SVG，再写页面认的 manifest.json（`entries`）。 */
export function finish(out, web, market) {
  const icons = downloaded(web)
  const entries = market.map(({ symbol, venue, name, industry }) => {
    const id = `${symbol}.${venue}`
    const file = icons.get(id)
    const icon = file !== undefined && existsSync(join(web, file)) ? usableIcon(join(web, file)) : undefined
    writeFileSync(
      join(out, `${id}.svg`),
      icon
        ? wrapIcon(icon, extname(file).toLowerCase())
        : companyMark({ code: symbol, venue, name, industry }, { animated: 'live' }),
    )
    return { symbol: id, source: icon ? 'website' : 'generated' }
  })
  writeFileSync(join(out, 'manifest.json'), JSON.stringify({ entries }))
  console.log(
    `写好 ${entries.length} 张，官网图标 ${entries.filter((entry) => entry.source === 'website').length} 张，其余是自己画的`,
  )
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  await main(process.argv[2] ?? 'public/logos', process.argv[3])
