// SPDX-License-Identifier: AGPL-3.0-only
import { strToU8, unzipSync, zipSync } from 'fflate'
import { isMap, isScalar, isSeq, parseDocument, type YAMLMap } from 'yaml'
import type { CustomSourceSummary, ImportPreview } from './custom-sources'

// 按配置接的数据源批量导出导入（#3015，TSP X17）的纯逻辑：凭据字段判定、导出前去掉凭据、ZIP 里的清单（manifest.json）、
// 读包与上限、导入时每份的状态（撞没撞、包里重没重、标识合不合规）。不碰 React、DOM 与本机服务；文案在界面那层（返回的都是代码）。
//
// 口径照 TSP 的单表配置分享（tick-stock-panel backend/app/services/ext_config_transfer.py，MIT，读取提交 2fcd397，2026-12-23）：
// 凭据字段按名字判（_credential_name）、URL 里的凭据参数与用户名密码去掉、去掉的若没有鉴权方式就改成按查询参数带 token、
// 运行状态不导出、导入只新建、读包设大小上限。代码按我们的架构用 TypeScript 重写，没有照搬。
// 跟 TSP 不同的地方：
// - 一次多份：一个 ZIP 里每份一个 <id>.yaml，加一份清单（每份的 id、名字、数据集、要不要 token、去掉了哪几项、SHA-256）；TSP 一次一份。
// - 配置是 YAML 原文（不是 JSON 对象）：只在真要去掉东西时才改写，改写用 yaml 的 Document（保留注释与写法）；没有凭据的那份逐字节不变。
// - 我们的配置里本来就没有 token（auth 只写怎么带，token 在本机服务的保险箱里，从不回给界面）；运行状态（准入结果、试取结果、tokenStored）
//   在服务的清单字段里而不在原文里，导出只拿原文，所以不用像 TSP 那样逐个删 last_run 之类的字段。
//   TSP 还会按本机已存的密钥值在全文里找字面量（_strip_literals）：界面拿不到 token 的值，这一步做不了，靠字段名判。

/** 清单的格式标记与版本：不写旧版迁移（仓库规矩），版本对不上整包不收。 */
export const SOURCES_FORMAT = 'katana-sources'
export const SOURCES_VERSION = 1
export const MANIFEST_FILE = 'manifest.json'

/**
 * 读包的上限。
 * - ZIP 本身 ≤ 4 MiB：照 TSP 的 MAX_UPLOAD（4 MiB）。我们的推导：一份配置通常几 KiB（e2e 与单测里的 A 股配置不到 1 KiB），
 *   本机服务收一份配置的请求体上限是 64 KiB（packages/service/src/exchanges/custom/admin.ts 的 MAX_CONFIG_BODY），
 *   50 份都顶到 64 KiB 才 3.2 MiB（YAML 文本压缩后更小），4 MiB 装得下最大的合法包。
 * - 单份 ≤ 1 MiB（解压后，按 ZIP 文件头里的原始大小判，解压前就挡）：照 TSP 的 MAX_JSON（1 MiB），防压缩炸弹；
 *   1 MiB 以内、但超过本机服务 64 KiB 的，那一份预览时服务回「请求体太大」，单独标在那张卡上，不连累别的。
 * - 最多 50 份：票 #3015 的实现决定。推导：解压总量最多 50 × 1 MiB = 50 MiB，跟备份包读包的上限（64 MiB，backup-format.ts）同一量级；
 *   导入时每份问一次本机服务的预览接口，逐份排队，50 张预览卡在连接窗里还翻得过来。更多的分几个包导。
 */
export const MAX_ZIP_BYTES = 4 * 1024 * 1024
export const MAX_SOURCE_BYTES = 1024 * 1024
export const MAX_SOURCES = 50

/** 数据源 id 的规则，跟本机服务的配置校验同一条（packages/service/src/exchanges/custom/config.ts 的 id：小写字母开头，字母、数字、短横线，2–32 位）。 */
export const SOURCE_ID = /^[a-z][a-z0-9-]{1,31}$/

/**
 * Windows 的保留设备名（CON、NUL、COM1……），带扩展名也不能当文件名（照 TSP 的 _RESERVED_IDS）。
 * 我们的 id 规则放得过 con、nul 这类小写名，所以只在给包里的文件起名时绕开（前面加下划线），不禁用这些 id。
 */
const WINDOWS_RESERVED = new Set([
  'con',
  'prn',
  'aux',
  'nul',
  ...Array.from({ length: 9 }, (_, index) => `com${index + 1}`),
  ...Array.from({ length: 9 }, (_, index) => `lpt${index + 1}`),
])

/** 包里这一份的文件名：<id>.yaml；id 是 Windows 保留名时 _<id>.yaml，解到 Windows 上也打得开。 */
export const sourceFileName = (id: string) => (WINDOWS_RESERVED.has(id.toLowerCase()) ? `_${id}.yaml` : `${id}.yaml`)

/** 下载的文件名：katana-sources-<本机日期>.zip。 */
export const sourcesZipName = (date: string) => `katana-sources-${date}.zip`

// ---- 凭据字段判定（照 TSP 的 _CREDENTIAL_NAMES 与后缀表） ----

const CREDENTIAL_NAMES = new Set([
  'key',
  'apikey',
  'token',
  'accesstoken',
  'refreshtoken',
  'secret',
  'clientsecret',
  'password',
  'passwd',
  'authorization',
  'proxyauthorization',
  'cookie',
  'setcookie',
  'signature',
  'sig',
  'credential',
  'credentials',
  'session',
  'sessionid',
])
const CREDENTIAL_SUFFIXES = [
  'apikey',
  'token',
  'secret',
  'password',
  'accesskey',
  'secretkey',
  'credential',
  'signature',
] as const

/** 名字像凭据：去掉大小写与分隔符（api_key、X-Api-Key、apiKey 都算 apikey）后在名单里，或以名单里的后缀结尾。 */
export function credentialName(name: string): boolean {
  const flat = name.toLowerCase().replace(/[^a-z0-9]/g, '')
  return flat !== '' && (CREDENTIAL_NAMES.has(flat) || CREDENTIAL_SUFFIXES.some((suffix) => flat.endsWith(suffix)))
}

// ---- 导出前去掉凭据 ----

/** 去掉的一项：在配置的哪儿（YAML 的键路径）、什么名字、在 URL 的查询串里、固定参数（query）里，还是 URL 里的用户名密码。 */
export type StrippedField = { path: string[]; name: string; where: 'url' | 'query' | 'userinfo' }

export type Portable =
  | {
      ok: true
      /** 可以分享的配置原文：没去掉东西时就是原文本身。 */
      text: string
      stripped: StrippedField[]
      /** 原来没有鉴权方式、去掉的凭据参数改成了按查询参数带 token（参数名）；没改是 null。 */
      authParam: string | null
    }
  /** YAML 读不懂：不知道哪里有凭据，宁可不导出。 */
  | { ok: false; error: 'yaml' }

type UrlParts = { url: string; removed: { name: string; where: 'url' | 'userinfo' }[] }

/**
 * URL 里去掉凭据：查询串里名字像凭据的参数（或者就是 auth 里写的那个参数）、协议后面的「用户名:密码@」。
 * 不用 URL 对象重新拼：配置的 url 里有 {symbol} 这类模板，URL 会把花括号转义；这里只按字符切，别的部分原样留着。
 */
export function cleanUrl(url: string, authParam: string | null): UrlParts {
  const match = /^([a-z][a-z0-9+.-]*:\/\/)([^/?#]*@)?([^?#]*)(\?[^#]*)?(#.*)?$/i.exec(url)
  if (!match) return { url, removed: [] }
  const [, scheme, userinfo, rest, query, hash] = match
  const removed: UrlParts['removed'] = []
  // 用户名密码不记原文（用户名也可能是凭据的一半），界面只说「URL 里的用户名和密码」。
  if (userinfo) removed.push({ name: '', where: 'userinfo' })
  let kept = query ?? ''
  if (query) {
    const pairs = query.slice(1).split('&')
    const left = pairs.filter((pair) => {
      if (pair === '') return false
      const raw = pair.split('=', 1)[0]
      let name = raw
      try {
        name = decodeURIComponent(raw.replace(/\+/g, ' '))
      } catch {
        // 转义写坏了：按原样判
      }
      const drop = credentialName(name) || (authParam !== null && name === authParam)
      if (drop) removed.push({ name, where: 'url' })
      return !drop
    })
    kept = left.length > 0 ? `?${left.join('&')}` : ''
  }
  if (removed.length === 0) return { url, removed }
  return { url: `${scheme}${rest}${kept}${hash ?? ''}`, removed }
}

const keyOf = (key: unknown) => (isScalar(key) ? String(key.value) : String(key))

/**
 * 一份配置原文 → 可以分享的原文：URL 与固定参数（query）里的凭据去掉，记下去掉了什么。
 * 只看真会随请求发出去的值（url、query）；field_map、params 里写的是上游的字段名与参数名，不是值，名字像 token 也不动。
 */
export function portableSource(text: string): Portable {
  const doc = parseDocument(text)
  if (doc.errors.length > 0) return { ok: false, error: 'yaml' }
  const authType = doc.getIn(['auth', 'type'])
  const declared = doc.getIn(['auth', 'param'])
  const authParam = authType === 'query' && typeof declared === 'string' ? declared : null
  const stripped: StrippedField[] = []
  walk(doc.contents, [], (map, path) => {
    for (const pair of map.items) {
      const key = keyOf(pair.key)
      const value = pair.value
      if (key === 'url' && isScalar(value) && typeof value.value === 'string') {
        const cleaned = cleanUrl(value.value, authParam)
        if (cleaned.removed.length > 0) {
          value.value = cleaned.url
          stripped.push(...cleaned.removed.map((item) => ({ path: [...path, key], ...item })))
        }
      }
      if (key === 'query' && isMap(value))
        value.items = value.items.filter((item) => {
          const name = keyOf(item.key)
          const drop = credentialName(name) || (authParam !== null && name === authParam)
          if (drop) stripped.push({ path: [...path, key], name, where: 'query' })
          return !drop
        })
    }
  })
  if (stripped.length === 0) return { ok: true, text, stripped, authParam: null }
  // 原来没有鉴权方式（或写的是 none）、又去掉了查询参数里的凭据：改成按这个参数带 token（照 TSP 的 _clean_url），
  // 导入的人在预览里就看到「要 token」，填进保险箱后服务照原样带上。用户名密码不算：没法按查询参数带。
  let added: string | null = null
  if (authType === undefined || authType === 'none') {
    const first = stripped.find((item) => item.where !== 'userinfo')
    if (first) {
      added = first.name
      doc.set('auth', doc.createNode({ type: 'query', param: first.name }, { flow: true }))
    }
  }
  return { ok: true, text: doc.toString({ lineWidth: 0 }), stripped, authParam: added }
}

function walk(node: unknown, path: string[], visit: (map: YAMLMap, path: string[]) => void) {
  if (isMap(node)) {
    visit(node, path)
    for (const pair of node.items) walk(pair.value, [...path, keyOf(pair.key)], visit)
  } else if (isSeq(node)) node.items.forEach((item, index) => walk(item, [...path, String(index)], visit))
}

/**
 * 要导入的那份也过一遍剥离（照 TSP：导入时同样去掉凭据，inspect_config 与 import_config 都走 _portable_config）：
 * 别人用压缩软件自己打的包、手写的 .yaml 里可能带着字面密钥，不该原样存进本机。读不懂的原样交给服务，由服务说哪里写错了。
 */
export function incomingText(text: string): { text: string; stripped: StrippedField[] } {
  const portable = portableSource(text)
  return portable.ok ? { text: portable.text, stripped: portable.stripped } : { text, stripped: [] }
}

// ---- 清单 ----

export type ManifestSource = {
  id: string
  name: string
  /** 包里的文件名。 */
  file: string
  /** 表格数据集与记录型 schema 的名字（只给人看，导入时以服务对原文的预览为准）。 */
  datasets: string[]
  schemas: string[]
  auth: CustomSourceSummary['auth']
  stripped: StrippedField[]
  /** 文件内容的 SHA-256：导入时对得上就是导出时那份，对不上就是后来改过（照样能导，卡上写明）。 */
  sha256: string
}

export type SourcesManifest = {
  format: typeof SOURCES_FORMAT
  version: number
  /** ISO 8601，UTC。 */
  createdAt: string
  appVersion: string
  sources: ManifestSource[]
}

export async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', bytes as Uint8Array<ArrayBuffer>)
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('')
}

/** 导出前看一眼：每份会去掉哪几项（勾选列表上逐行列出、底部合计）。读不懂的那份是 null，不能导出。 */
export function exportPlan(sources: readonly CustomSourceSummary[]): Map<string, Portable> {
  return new Map(sources.map((source) => [source.id, portableSource(source.text)]))
}

export type ExportFailure = 'none' | 'tooMany' | 'yaml'
export type ExportResult =
  | { ok: true; manifest: SourcesManifest; files: Record<string, Uint8Array>; zip: Uint8Array }
  | { ok: false; error: ExportFailure; ids?: string[] }

/** 选中的几份打成一个 ZIP：清单放第一个，文件的修改时刻写导出时刻（同样的输入打出同样的包）。 */
export async function buildSourcesZip(input: {
  createdAt: number
  appVersion: string
  sources: readonly CustomSourceSummary[]
}): Promise<ExportResult> {
  if (input.sources.length === 0) return { ok: false, error: 'none' }
  if (input.sources.length > MAX_SOURCES) return { ok: false, error: 'tooMany' }
  const plan = exportPlan(input.sources)
  const unreadable = input.sources.filter((source) => !plan.get(source.id)?.ok).map((source) => source.id)
  if (unreadable.length > 0) return { ok: false, error: 'yaml', ids: unreadable }
  const files: Record<string, Uint8Array> = {}
  const entries: ManifestSource[] = []
  for (const source of input.sources) {
    const portable = plan.get(source.id) as Extract<Portable, { ok: true }>
    const file = sourceFileName(source.id)
    const bytes = strToU8(portable.text)
    files[file] = bytes
    entries.push({
      id: source.id,
      name: source.name,
      file,
      datasets: [...source.datasets],
      schemas: (source.schemas ?? []).map((item) => item.schema),
      // 去掉的凭据改成了按查询参数带：导入的人要填 token。
      auth: portable.authParam !== null ? 'query' : source.auth,
      stripped: portable.stripped,
      sha256: await sha256Hex(bytes),
    })
  }
  const manifest: SourcesManifest = {
    format: SOURCES_FORMAT,
    version: SOURCES_VERSION,
    createdAt: new Date(input.createdAt).toISOString(),
    appVersion: input.appVersion,
    sources: entries,
  }
  const mtime = new Date(input.createdAt)
  const named: Record<string, Uint8Array> = {
    [MANIFEST_FILE]: strToU8(`${JSON.stringify(manifest, null, 2)}\n`),
    ...files,
  }
  const zip = zipSync(Object.fromEntries(Object.entries(named).map(([name, bytes]) => [name, [bytes, { mtime }]])))
  return { ok: true, manifest, files, zip }
}

// ---- 读包 ----

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const AUTH_TYPES = ['none', 'bearer', 'header', 'query'] as const

function parseStripped(value: unknown): StrippedField[] {
  if (!Array.isArray(value)) return []
  return value.flatMap((item) =>
    isRecord(item) &&
    Array.isArray(item.path) &&
    typeof item.name === 'string' &&
    (item.where === 'url' || item.where === 'query' || item.where === 'userinfo')
      ? [{ path: item.path.map(String), name: item.name, where: item.where }]
      : [],
  )
}

type ParsedManifest =
  | { kind: 'ok'; manifest: SourcesManifest }
  | { kind: 'backup' }
  | { kind: 'other' }
  | { kind: 'version'; version: number }

/** 认清单：是我们的数据源包、是整包备份（该去设置里导）、别的什么，还是版本对不上。 */
export function parseSourcesManifest(value: unknown): ParsedManifest {
  if (!isRecord(value)) return { kind: 'other' }
  // 整包备份的格式标记（workspace/backup/backup-format.ts 的 BACKUP_FORMAT）：这一层在它下面，引不到，照抄字面量。
  if (value.format === 'katana-config-backup') return { kind: 'backup' }
  if (value.format !== SOURCES_FORMAT || typeof value.version !== 'number') return { kind: 'other' }
  if (value.version !== SOURCES_VERSION) return { kind: 'version', version: value.version }
  if (!Array.isArray(value.sources)) return { kind: 'other' }
  const sources: ManifestSource[] = []
  for (const item of value.sources) {
    if (!isRecord(item) || typeof item.id !== 'string' || typeof item.file !== 'string') continue
    sources.push({
      id: item.id,
      name: typeof item.name === 'string' ? item.name : item.id,
      file: item.file,
      datasets: Array.isArray(item.datasets) ? item.datasets.map(String) : [],
      schemas: Array.isArray(item.schemas) ? item.schemas.map(String) : [],
      auth: (AUTH_TYPES as readonly unknown[]).includes(item.auth) ? (item.auth as ManifestSource['auth']) : 'none',
      stripped: parseStripped(item.stripped),
      sha256: typeof item.sha256 === 'string' ? item.sha256 : '',
    })
  }
  return {
    kind: 'ok',
    manifest: {
      format: SOURCES_FORMAT,
      version: SOURCES_VERSION,
      createdAt: typeof value.createdAt === 'string' ? value.createdAt : '',
      appVersion: typeof value.appVersion === 'string' ? value.appVersion : '',
      sources,
    },
  }
}

/** 包里的一份：读出来了（changed：跟清单记的 SHA-256 不一样），或这一份读不了的原因。别的份照常。 */
export type IncomingFile =
  | { file: string; status: 'ok'; text: string; listed: ManifestSource | null; changed: boolean }
  | { file: string; status: 'tooLarge' | 'missing' | 'notText'; listed: ManifestSource | null }

export type ReadFailure = 'empty' | 'tooLarge' | 'notZip' | 'backup' | 'other' | 'version' | 'tooMany' | 'noSources'
export type SourcesRead =
  | { ok: true; manifest: SourcesManifest | null; files: IncomingFile[] }
  | { ok: false; reason: ReadFailure; version?: number; count?: number }

const ZIP_MAGIC = [0x50, 0x4b, 0x03, 0x04] as const
const looksLikeZip = (bytes: Uint8Array) => ZIP_MAGIC.every((byte, index) => bytes[index] === byte)
const isYamlName = (name: string) => /\.ya?ml$/i.test(name)
/** 打包工具顺手带进来的（macOS 的 __MACOSX/、._ 开头的资源叉）不当配置。 */
const isJunk = (name: string) => name.startsWith('__MACOSX/') || /(^|\/)\._/.test(name)

function decodeText(bytes: Uint8Array): string | null {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  } catch {
    return null
  }
}

/**
 * 读一个要导入的文件：单个 .yaml 是一份；ZIP 先认清单，按清单（没有清单就按包里的 .yaml 文件）逐份读。
 * 整包的毛病（不是 ZIP、太大、份数超限、是备份包、空包）整包不收；单份的毛病（太大、缺文件、不是文本）只标那一份。
 */
export async function readSourcesFile(name: string, bytes: Uint8Array): Promise<SourcesRead> {
  if (bytes.length === 0) return { ok: false, reason: 'empty' }
  if (!looksLikeZip(bytes)) {
    if (!isYamlName(name)) return { ok: false, reason: 'notZip' }
    if (bytes.length > MAX_SOURCE_BYTES) return { ok: false, reason: 'tooLarge' }
    const text = decodeText(bytes)
    return {
      ok: true,
      manifest: null,
      files: [
        text === null
          ? { file: name, status: 'notText', listed: null }
          : { file: name, status: 'ok', text, listed: null, changed: false },
      ],
    }
  }
  if (bytes.length > MAX_ZIP_BYTES) return { ok: false, reason: 'tooLarge' }
  // 先看一遍目录（不解压），再定解哪些。
  const sizes = new Map<string, number>()
  let head: Record<string, Uint8Array>
  try {
    head = unzipSync(bytes, {
      filter: (file) => {
        sizes.set(file.name, file.originalSize)
        return file.name === MANIFEST_FILE && file.originalSize <= MAX_SOURCE_BYTES
      },
    })
  } catch {
    return { ok: false, reason: 'notZip' }
  }
  let manifest: SourcesManifest | null = null
  if (sizes.has(MANIFEST_FILE)) {
    const raw = head[MANIFEST_FILE]
    let value: unknown = null
    try {
      value = raw ? JSON.parse(decodeText(raw) ?? '') : null
    } catch {
      value = null
    }
    const parsed = parseSourcesManifest(value)
    if (parsed.kind === 'backup') return { ok: false, reason: 'backup' }
    if (parsed.kind === 'other') return { ok: false, reason: 'other' }
    if (parsed.kind === 'version') return { ok: false, reason: 'version', version: parsed.version }
    manifest = parsed.manifest
  }
  // 有清单按清单里的文件（清单外夹带的不读）；没有清单（自己用压缩软件打的几份 .yaml）按包里的 .yaml。
  const wanted = manifest
    ? manifest.sources.map((item) => item.file)
    : [...sizes.keys()].filter((file) => isYamlName(file) && !isJunk(file) && !file.endsWith('/'))
  if (wanted.length === 0) return { ok: false, reason: 'noSources' }
  if (wanted.length > MAX_SOURCES) return { ok: false, reason: 'tooMany', count: wanted.length }
  const want = new Set(wanted)
  let body: Record<string, Uint8Array>
  try {
    // 单份超了的不解（按文件头里的原始大小，解压前就判），那一份标「太大」。
    body = unzipSync(bytes, { filter: (file) => want.has(file.name) && file.originalSize <= MAX_SOURCE_BYTES })
  } catch {
    return { ok: false, reason: 'notZip' }
  }
  const files: IncomingFile[] = []
  for (const file of wanted) {
    const listed = manifest?.sources.find((item) => item.file === file) ?? null
    const size = sizes.get(file)
    if (size === undefined) {
      files.push({ file, status: 'missing', listed })
      continue
    }
    if (size > MAX_SOURCE_BYTES) {
      files.push({ file, status: 'tooLarge', listed })
      continue
    }
    const raw = body[file] ?? new Uint8Array()
    const text = decodeText(raw)
    if (text === null) {
      files.push({ file, status: 'notText', listed })
      continue
    }
    const changed = listed !== null && listed.sha256 !== '' && (await sha256Hex(raw)) !== listed.sha256
    files.push({ file, status: 'ok', text, listed, changed })
  }
  return { ok: true, manifest, files }
}

// ---- 导入时每份的状态 ----

/** 一张卡此刻的样子：要导入的标识、服务对它的预览（或预览失败的原因）。 */
export type CardInput = {
  key: string
  /** 读不了的那份（太大、缺文件、不是文本）：原因代码。 */
  unreadable: Extract<IncomingFile, { status: 'tooLarge' | 'missing' | 'notText' }>['status'] | null
  /** 用户要用的标识（没改过就是配置里的）。 */
  id: string
  /** 服务对这个标识的预览；还在问是 undefined；问了失败是 null（原因在 failure 里）。 */
  preview: ImportPreview | null | undefined
}

export type CardStatus =
  /** 读不了这份文件。 */
  | 'unreadable'
  /** 配置有问题（服务校验不过、请求体太大等）。 */
  | 'invalid'
  /** 正在问服务。 */
  | 'checking'
  /** 标识不合规（本地就能判，不用等服务）。 */
  | 'badId'
  /** 跟已有的撞了。 */
  | 'exists'
  /** 是内置数据源的标识。 */
  | 'reserved'
  /** 跟包里另一份（排在前面的、要导入的）撞了。 */
  | 'duplicate'
  /** 可以新建。 */
  | 'new'

/**
 * 每张卡的状态。包里重名的：排在前面且勾着的那份占住这个标识，后面的算撞（同一个包里两份同 id，服务各自看都是「没被用」，一起导就撞）。
 * 本地判得了的（标识不合规）不等服务。
 */
export function cardStatuses(cards: readonly CardInput[], chosen: ReadonlySet<string>): Map<string, CardStatus> {
  const out = new Map<string, CardStatus>()
  const taken = new Set<string>()
  // 先让勾着的占位，再轮到没勾的：没勾的不挡勾着的。
  const order = [...cards.filter((card) => chosen.has(card.key)), ...cards.filter((card) => !chosen.has(card.key))]
  for (const card of order) {
    const status = ownStatus(card)
    if (status === 'new' && taken.has(card.id)) out.set(card.key, 'duplicate')
    else out.set(card.key, status)
    if (status === 'new' && !taken.has(card.id)) taken.add(card.id)
  }
  return out
}

function ownStatus(card: CardInput): CardStatus {
  if (card.unreadable !== null) return 'unreadable'
  if (!SOURCE_ID.test(card.id)) return card.preview === null ? 'invalid' : 'badId'
  if (card.preview === undefined) return 'checking'
  if (card.preview === null) return 'invalid'
  // 服务的预览还停在上一个标识（用户刚改、新的还没回来）：算在问。
  if (card.preview.id !== card.id) return 'checking'
  if (card.preview.idState === 'exists') return 'exists'
  if (card.preview.idState === 'reserved') return 'reserved'
  return 'new'
}

/** 能不能勾：只有能新建的才能勾（撞了的改了标识、变成能新建的才能勾）。 */
export const importable = (status: CardStatus | undefined) => status === 'new'

/** 底部的合计：勾了几份能导、几份不能导（读不了、配置有问题、标识不合规）。 */
export function importTally(cards: readonly CardInput[], chosen: ReadonlySet<string>) {
  const statuses = cardStatuses(cards, chosen)
  let ready = 0
  let broken = 0
  let clashing = 0
  for (const card of cards) {
    const status = statuses.get(card.key)
    if (status === 'new' && chosen.has(card.key)) ready++
    if (status === 'unreadable' || status === 'invalid' || status === 'badId') broken++
    if (status === 'exists' || status === 'reserved' || status === 'duplicate') clashing++
  }
  return { ready, broken, clashing, statuses }
}
