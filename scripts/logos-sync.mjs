// SPDX-License-Identifier: AGPL-3.0-only
// 股票的公司徽标：`pnpm logos:sync [目录，默认 public/logos] [cn|us]`。
//   1. 名单与官网：A 股、美股的代码、名称和公司网址（东方财富的公司资料；美股在市名单用纳斯达克公布的）。
//   2. 官网图标：交给组件库的 `katana-logos sync`，图放 `<目录>/.web/`，下次只补没有的。
//   3. 每只一张 `代码.MIC.svg`：有官网图标的包进圆底；没有的用我们自己的 `@katana-icons/company` 按行业画一枚，同一只每次都一样。
// 加密币不用下，图标随组件库带。徽标是各公司的商标，不进仓库；也不取别的平台的徽标文件（见 docs/contributing/setup.md）。
import { spawn } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { extname, join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { companyMark } from '@katana-icons/company'

const HEADERS = { 'user-agent': 'Mozilla/5.0' }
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

const circle = (inner) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><clipPath id="c"><circle cx="32" cy="32" r="32"/></clipPath><g clip-path="url(#c)">${inner}</g></svg>\n`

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
          await fetch(`${PROFILES}?${query}`, { headers: HEADERS, signal: AbortSignal.timeout(25_000) })
        ).json()
        if (body.result) return body.result
        throw new Error(body.message)
      } catch (error) {
        if (attempt === 4) throw new Error(`公司资料第 ${number} 页没取到`, { cause: error })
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

async function usMarket() {
  const known = new Map(
    (await profiles('RPT_USF10_INFO_ORGPROFILE', 'SECURITIES', 'BELONG_INDUSTRY')).map((row) => [
      row.code.replace(/\.[A-Z]$/, '').replaceAll('_', '.'),
      row,
    ]),
  )
  const out = []
  for (const [file, etfColumn] of [
    ['nasdaqlisted', 6],
    ['otherlisted', 4],
  ]) {
    const text = await (
      await fetch(`${LISTED}/${file}.txt`, { headers: HEADERS, signal: AbortSignal.timeout(30_000) })
    ).text()
    for (const line of text.split(/\r?\n/).slice(1)) {
      const cells = line.split('|')
      const venue = file === 'nasdaqlisted' ? 'XNAS' : US_VENUES[cells[2]]
      if (cells.length < 7 || !venue || cells[etfColumn] === 'Y') continue
      const profile = known.get(cells[0])
      out.push({
        symbol: cells[0],
        venue,
        name: profile?.name ?? cells[1],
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
      [bin, 'sync', '--list', list, '--out', out, '--config', config, '--concurrency', '400', ...extra],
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

async function main(out, only) {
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
    const real = file !== undefined && existsSync(join(web, file))
    writeFileSync(
      join(out, `${id}.svg`),
      real
        ? wrapIcon(readFileSync(join(web, file)), extname(file).toLowerCase())
        : companyMark({ code: symbol, venue, name, industry }),
    )
    return { symbol: id, source: real ? 'website' : 'generated' }
  })
  writeFileSync(join(out, 'manifest.json'), JSON.stringify({ entries }))
  console.log(
    `写好 ${entries.length} 张，官网图标 ${entries.filter((entry) => entry.source === 'website').length} 张，其余是自己画的`,
  )
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  await main(resolve(process.argv[2] ?? 'public/logos'), process.argv[3])
