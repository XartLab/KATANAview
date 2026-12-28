// SPDX-License-Identifier: AGPL-3.0-only
// 按配置接的数据源批量导出导入（#3015）的纯逻辑：凭据字段判定、导出前去掉凭据（保留注释、没凭据的逐字节不变）、清单、
// 读包的上限与单份坏不连累别的、撞名判定（已有、内置、包里重名、标识不合规）、导出再读回来内容一致（只少了凭据）。
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate'
import { describe, expect, it } from 'vite-plus/test'
import type { CustomSourceSummary, ImportPreview } from './custom-sources'
import {
  buildSourcesZip,
  cardStatuses,
  cleanUrl,
  credentialName,
  importTally,
  incomingText,
  MANIFEST_FILE,
  MAX_SOURCE_BYTES,
  MAX_SOURCES,
  MAX_ZIP_BYTES,
  portableSource,
  readSourcesFile,
  sourceFileName,
  SOURCES_FORMAT,
  type CardInput,
} from './custom-source-transfer'

/** A 股的行情源：查询串与固定参数里各带一项凭据，field_map 里有个叫 token 的上游字段（不是凭据，不能动）。 */
const QUOTES = `# 自建的 A 股行情接口
id: ashare-quotes
name: 自建 A 股行情
datasets:
  cn.indices:
    url: "https://quotes.example.invalid/api/{symbol}?apikey=abc123&fmt=json"   # 指数
    query: { access_token: xyz, region: cn }
    response_path: data
    field_map: { code: symbol, pct: changePercent, token: name }
    formats: { symbol: suffix, changePercent: percent }
`

/** 已经写了 bearer 鉴权、没有凭据字面量的源：导出逐字节不变。 */
const LIMITS = `id: ashare-limits
name: 涨跌停池
auth: { type: bearer }
datasets:
  cn.limit-pool:
    url: https://pool.example.invalid/limits
    response_path: rows
    field_map: { code: symbol }
`

const summary = (text: string, extra: Partial<CustomSourceSummary> = {}): CustomSourceSummary => {
  const id = /^id:\s*(\S+)/m.exec(text)?.[1] ?? 'x'
  const name = /^name:\s*(.+)$/m.exec(text)?.[1] ?? id
  return { id, name, text, datasets: ['cn.indices'], auth: 'none', tokenStored: false, ...extra }
}

const NOW = Date.UTC(2026, 11, 23, 8, 0, 0)

describe('凭据字段判定', () => {
  it('名字去掉大小写与分隔符后在名单里，或以凭据后缀结尾', () => {
    for (const name of ['apikey', 'api_key', 'X-Api-Key', 'apiKey', 'token', 'access_token', 'client-secret', 'sig'])
      expect(credentialName(name), name).toBe(true)
    for (const name of ['symbol', 'fmt', 'region', 'page', 'limit', 'tokens_count', 'keyword', ''])
      expect(credentialName(name), name).toBe(false)
  })

  it('URL：查询串里的凭据参数、auth 指名的参数、用户名密码去掉，{symbol} 模板与别的参数原样', () => {
    expect(cleanUrl('https://a.invalid/x/{symbol}?apikey=1&fmt=json#top', null)).toEqual({
      url: 'https://a.invalid/x/{symbol}?fmt=json#top',
      removed: [{ name: 'apikey', where: 'url' }],
    })
    expect(cleanUrl('https://u:p@a.invalid/x?ak=1', 'ak')).toEqual({
      url: 'https://a.invalid/x',
      removed: [
        { name: '', where: 'userinfo' },
        { name: 'ak', where: 'url' },
      ],
    })
    const plain = 'https://a.invalid/x?symbol={symbol}'
    expect(cleanUrl(plain, null)).toEqual({ url: plain, removed: [] })
  })
})

describe('导出前去掉凭据', () => {
  it('url 与 query 里的凭据去掉并记下在哪；没有鉴权的改成按查询参数带 token；注释与 field_map 留着', () => {
    const out = portableSource(QUOTES)
    if (!out.ok) throw new Error('应该读得懂')
    expect(out.stripped).toEqual([
      { path: ['datasets', 'cn.indices', 'url'], name: 'apikey', where: 'url' },
      { path: ['datasets', 'cn.indices', 'query'], name: 'access_token', where: 'query' },
    ])
    expect(out.authParam).toBe('apikey')
    expect(out.text).not.toContain('abc123')
    expect(out.text).not.toContain('xyz')
    expect(out.text).toContain('# 自建的 A 股行情接口')
    expect(out.text).toContain('# 指数')
    expect(out.text).toContain('token: name')
    expect(out.text).toContain('{symbol}?fmt=json')
    expect(out.text).toContain('auth: { type: query, param: apikey }')
  })

  it('没有凭据的那份逐字节不变；已经有鉴权方式的不改 auth', () => {
    expect(portableSource(LIMITS)).toEqual({ ok: true, text: LIMITS, stripped: [], authParam: null })
    const withAuth = portableSource(`${LIMITS.replace('/limits', '/limits?token=t1')}`)
    if (!withAuth.ok) throw new Error('应该读得懂')
    expect(withAuth.authParam).toBeNull()
    expect(withAuth.text).toContain('auth: { type: bearer }')
    expect(withAuth.text).not.toContain('t1')
  })

  it('auth 是按查询参数带的：那个参数名不像凭据也去掉', () => {
    const text = `id: a-b\nname: A\nauth: { type: query, param: ak }\ndatasets:\n  cn.indices:\n    url: https://a.invalid/?ak=1\n    query: { ak: 2, fmt: json }\n    field_map: { code: symbol }\n`
    const out = portableSource(text)
    if (!out.ok) throw new Error('应该读得懂')
    expect(out.stripped.map((item) => item.name)).toEqual(['ak', 'ak'])
    expect(out.text).toContain('query: { fmt: json }')
  })

  it('记录型 schema 的 history.url 也查；YAML 读不懂的不导出', () => {
    const text = `id: rec\nname: R\nvenue: XSHG\nrecords:\n  bars:\n    history:\n      url: https://a.invalid/bars?secret=s\n`
    const out = portableSource(text)
    expect(out.ok && out.stripped[0]?.path).toEqual(['records', 'bars', 'history', 'url'])
    expect(portableSource('id: [unclosed')).toEqual({ ok: false, error: 'yaml' })
  })
})

describe('打包与清单', () => {
  it('每份一个 <id>.yaml 加 manifest.json：清单记 id、数据集、要不要 token、去掉了哪几项与 SHA-256', async () => {
    const result = await buildSourcesZip({
      createdAt: NOW,
      appVersion: '0.9.0',
      sources: [summary(QUOTES), summary(LIMITS, { auth: 'bearer', datasets: ['cn.limit-pool'] })],
    })
    if (!result.ok) throw new Error('应该打得出来')
    const files = unzipSync(result.zip)
    expect(Object.keys(files)).toEqual([MANIFEST_FILE, 'ashare-quotes.yaml', 'ashare-limits.yaml'])
    const manifest = JSON.parse(strFromU8(files[MANIFEST_FILE]))
    expect(manifest).toMatchObject({ format: SOURCES_FORMAT, version: 1, createdAt: '2026-12-23T08:00:00.000Z' })
    expect(manifest.sources[0]).toMatchObject({ id: 'ashare-quotes', auth: 'query', datasets: ['cn.indices'] })
    expect(manifest.sources[0].stripped).toHaveLength(2)
    expect(manifest.sources[0].sha256).toMatch(/^[0-9a-f]{64}$/)
    expect(manifest.sources[1]).toMatchObject({ id: 'ashare-limits', auth: 'bearer', stripped: [] })
    // 整个包里都没有凭据的字面量
    const all = Object.values(files)
      .map((bytes) => strFromU8(bytes))
      .join('\n')
    expect(all).not.toMatch(/abc123|xyz/)
    // 同样的输入打出同样的包
    const again = await buildSourcesZip({
      createdAt: NOW,
      appVersion: '0.9.0',
      sources: [summary(QUOTES), summary(LIMITS, { auth: 'bearer', datasets: ['cn.limit-pool'] })],
    })
    expect(again.ok && again.zip).toEqual(result.zip)
  })

  it('一份不选、超过 50 份、有读不懂的：不打包，说清是哪个', async () => {
    expect(await buildSourcesZip({ createdAt: NOW, appVersion: '', sources: [] })).toEqual({ ok: false, error: 'none' })
    const many = Array.from({ length: MAX_SOURCES + 1 }, (_, index) => summary(`id: s${index + 10}\nname: x\n`))
    expect(await buildSourcesZip({ createdAt: NOW, appVersion: '', sources: many })).toMatchObject({ error: 'tooMany' })
    const bad = summary('id: [broken', { id: 'broken' })
    expect(await buildSourcesZip({ createdAt: NOW, appVersion: '', sources: [bad] })).toEqual({
      ok: false,
      error: 'yaml',
      ids: ['broken'],
    })
  })

  it('Windows 保留名的 id 换个文件名，解到 Windows 上也打得开', () => {
    expect(sourceFileName('con')).toBe('_con.yaml')
    expect(sourceFileName('com1')).toBe('_com1.yaml')
    expect(sourceFileName('console')).toBe('console.yaml')
  })
})

const zip = (files: Record<string, string | Uint8Array>) =>
  zipSync(
    Object.fromEntries(
      Object.entries(files).map(([name, body]) => [name, typeof body === 'string' ? strToU8(body) : body]),
    ),
  )

describe('读包', () => {
  it('往返：导出再读回来，每份的内容就是去掉凭据后的原文，跟清单对得上', async () => {
    const sources = [summary(QUOTES), summary(LIMITS)]
    const built = await buildSourcesZip({ createdAt: NOW, appVersion: '', sources })
    if (!built.ok) throw new Error('应该打得出来')
    const read = await readSourcesFile('katana-sources-2026-12-23.zip', built.zip)
    if (!read.ok) throw new Error('应该读得出来')
    expect(read.files.map((file) => file.status)).toEqual(['ok', 'ok'])
    const [quotes, limits] = read.files as Extract<(typeof read.files)[number], { status: 'ok' }>[]
    expect(limits.text).toBe(LIMITS)
    expect(quotes.text).toBe((portableSource(QUOTES) as { text: string }).text)
    expect(quotes.text).not.toContain('abc123')
    expect(quotes.listed?.stripped).toHaveLength(2)
    expect(read.files.every((file) => file.status === 'ok' && !file.changed)).toBe(true)
  })

  it('单份坏了（太大、不是文本、清单里有包里没有）只标那一份；被改过的照常读，标 changed', async () => {
    const built = await buildSourcesZip({ createdAt: NOW, appVersion: '', sources: [summary(QUOTES), summary(LIMITS)] })
    if (!built.ok) throw new Error('应该打得出来')
    const manifest = JSON.parse(strFromU8(built.files[MANIFEST_FILE] ?? strToU8(JSON.stringify(built.manifest))))
    manifest.sources.push({ ...manifest.sources[1], id: 'gone', file: 'gone.yaml' })
    manifest.sources.push({ ...manifest.sources[1], id: 'big', file: 'big.yaml' })
    manifest.sources.push({ ...manifest.sources[1], id: 'bin', file: 'bin.yaml' })
    const read = await readSourcesFile(
      'x.zip',
      zip({
        [MANIFEST_FILE]: JSON.stringify(manifest),
        'ashare-quotes.yaml': `${strFromU8(built.files['ashare-quotes.yaml'])}# 改过\n`,
        'ashare-limits.yaml': built.files['ashare-limits.yaml'],
        'big.yaml': 'a'.repeat(MAX_SOURCE_BYTES + 1),
        'bin.yaml': new Uint8Array([0xff, 0xfe, 0x00]),
      }),
    )
    if (!read.ok) throw new Error('应该读得出来')
    expect(read.files.map((file) => [file.file, file.status])).toEqual([
      ['ashare-quotes.yaml', 'ok'],
      ['ashare-limits.yaml', 'ok'],
      ['gone.yaml', 'missing'],
      ['big.yaml', 'tooLarge'],
      ['bin.yaml', 'notText'],
    ])
    expect(read.files[0]).toMatchObject({ changed: true })
    expect(read.files[1]).toMatchObject({ changed: false })
  })

  it('整包的毛病整包不收：空文件、不是 ZIP、超 4 MiB、超 50 份、是备份包、版本不对、空包', async () => {
    expect(await readSourcesFile('a.zip', new Uint8Array())).toEqual({ ok: false, reason: 'empty' })
    expect(await readSourcesFile('a.txt', strToU8('hello'))).toEqual({ ok: false, reason: 'notZip' })
    const huge = new Uint8Array(MAX_ZIP_BYTES + 1)
    huge.set([0x50, 0x4b, 0x03, 0x04])
    expect(await readSourcesFile('a.zip', huge)).toEqual({ ok: false, reason: 'tooLarge' })
    const many = Object.fromEntries(
      Array.from({ length: MAX_SOURCES + 1 }, (_, index) => [`s${index}.yaml`, `id: s${index}`]),
    )
    expect(await readSourcesFile('a.zip', zip(many))).toEqual({ ok: false, reason: 'tooMany', count: MAX_SOURCES + 1 })
    expect(
      await readSourcesFile(
        'a.zip',
        zip({ [MANIFEST_FILE]: JSON.stringify({ format: 'katana-config-backup', version: 1 }) }),
      ),
    ).toEqual({ ok: false, reason: 'backup' })
    expect(
      await readSourcesFile(
        'a.zip',
        zip({ [MANIFEST_FILE]: JSON.stringify({ format: SOURCES_FORMAT, version: 9, sources: [] }) }),
      ),
    ).toEqual({ ok: false, reason: 'version', version: 9 })
    expect(await readSourcesFile('a.zip', zip({ 'readme.txt': 'hi' }))).toEqual({ ok: false, reason: 'noSources' })
  })

  it('导入的那份也去掉凭据：手打的包里带着字面密钥不原样存；读不懂的原样交给服务', () => {
    const incoming = incomingText(QUOTES)
    expect(incoming.text).not.toContain('abc123')
    expect(incoming.stripped.map((item) => item.name)).toEqual(['apikey', 'access_token'])
    expect(incomingText(LIMITS)).toEqual({ text: LIMITS, stripped: [] })
    expect(incomingText('id: [')).toEqual({ text: 'id: [', stripped: [] })
  })

  it('没有清单（自己用压缩软件打的）按包里的 .yaml 读，macOS 的资源叉不算；单个 .yaml 是一份', async () => {
    const read = await readSourcesFile(
      'mine.zip',
      zip({ 'a.yaml': LIMITS, 'dir/b.yml': QUOTES, '__MACOSX/._a.yaml': 'junk', 'notes.md': '#' }),
    )
    expect(read.ok && read.files.map((file) => file.file)).toEqual(['a.yaml', 'dir/b.yml'])
    const single = await readSourcesFile('limits.yaml', strToU8(LIMITS))
    expect(single).toEqual({
      ok: true,
      manifest: null,
      files: [{ file: 'limits.yaml', status: 'ok', text: LIMITS, listed: null, changed: false }],
    })
  })
})

const preview = (id: string, idState: ImportPreview['idState'] = 'free'): ImportPreview => ({
  text: `id: ${id}`,
  id,
  name: id,
  idState,
  suggestedId: idState === 'free' ? null : `${id}-2`,
  auth: 'none',
  datasets: ['cn.indices'],
  schemas: [],
})
const card = (key: string, id: string, state?: ImportPreview['idState'] | null): CardInput => ({
  key,
  unreadable: null,
  id,
  preview: state === undefined ? undefined : state === null ? null : preview(id, state),
})

describe('撞名判定', () => {
  it('已有、内置、标识不合规、预览失败、还在问、读不了：各是各的；只有能新建的算可导', () => {
    const cards = [
      card('a', 'fresh', 'free'),
      card('b', 'mine', 'exists'),
      card('c', 'ashare', 'reserved'),
      card('d', 'Bad Id', 'free'),
      card('e', 'oops', null),
      card('f', 'waiting'),
      { ...card('g', 'big', 'free'), unreadable: 'tooLarge' as const },
    ]
    const statuses = cardStatuses(cards, new Set(['a']))
    expect(Object.fromEntries(statuses)).toEqual({
      a: 'new',
      b: 'exists',
      c: 'reserved',
      d: 'badId',
      e: 'invalid',
      f: 'checking',
      g: 'unreadable',
    })
  })

  it('改了标识、服务的预览还停在旧标识：算在问；回来了按新标识判', () => {
    const renamed = { ...card('b', 'mine-2'), preview: preview('mine', 'exists') }
    expect(cardStatuses([renamed], new Set()).get('b')).toBe('checking')
    expect(cardStatuses([{ ...renamed, preview: preview('mine-2') }], new Set()).get('b')).toBe('new')
  })

  it('包里两份同一个标识：勾着的占住，另一份算撞；都没勾时排在前面的占住', () => {
    const cards = [card('a', 'same', 'free'), card('b', 'same', 'free')]
    expect(Object.fromEntries(cardStatuses(cards, new Set(['b'])))).toEqual({ a: 'duplicate', b: 'new' })
    expect(Object.fromEntries(cardStatuses(cards, new Set()))).toEqual({ a: 'new', b: 'duplicate' })
  })

  it('合计：勾着能导的几份、坏的几份、撞的几份；坏的不连累别的', () => {
    const cards = [
      card('a', 'one', 'free'),
      card('b', 'two', 'free'),
      card('c', 'x', null),
      card('d', 'mine', 'exists'),
    ]
    const tally = importTally(cards, new Set(['a', 'b', 'c', 'd']))
    expect({ ready: tally.ready, broken: tally.broken, clashing: tally.clashing }).toEqual({
      ready: 2,
      broken: 1,
      clashing: 1,
    })
  })
})
