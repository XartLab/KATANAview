// SPDX-License-Identifier: AGPL-3.0-only
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate'

// 备份包的格式（#2925，TSP Y07）：一个 ZIP，里面 manifest.json（格式、版本、创建时刻、应用版本、每类的文件、条数与 SHA-256、哪些类加密）加每类一个 JSON。
// 密钥一类的文件里是本机服务封好的口令信封（packages/service/src/backup/envelope.ts），清单的 encrypted 写信封的格式与版本；页面碰不到明文。
// 口径照 TSP 的配置备份（tick-stock-panel backend/app/services/config_backup.py，MIT，读取提交 ef7a9c9，2026-12-07）：
// 按类别打包、清单带格式与版本、密钥类默认不导出、读包时条目与大小设上限防炸弹。代码按我们的架构重写，没有照搬。
// 比 TSP 多的一步：清单里每类记 SHA-256，读包时逐类核对，坏了或被改过的那一类在预览里就指出来，其余类照常可导（TSP 只认清单的格式与版本）。
// 不写旧版迁移（仓库规矩）：版本对不上整包不收，说清是哪一版。
// ZIP 用 fflate（MIT，本机服务已在用同一版本，见 THIRD_PARTY_NOTICES.md）；哈希用平台的 Web Crypto（crypto.subtle.digest）。

export const BACKUP_FORMAT = 'katana-config-backup'
export const BACKUP_VERSION = 1
export const MANIFEST_FILE = 'manifest.json'

/** 类别的次序就是备份页上列的次序与包里清单的次序；密钥放最后（照 TSP 的 _CATEGORY_ORDER：敏感类别放末尾）。 */
export const CATEGORY_IDS = [
  'workspaces',
  'prefs',
  'watchlists',
  'alerts',
  'monitorRules',
  'tasks',
  'sources',
  'extensions',
  'ledger',
  'secrets',
] as const
export type CategoryId = (typeof CATEGORY_IDS)[number]

/** 密钥类：默认不勾；勾了要给口令，值由本机服务用口令加密后进包（照 TSP 的 SENSITIVE_CATEGORIES 默认不勾；加密照 Raycast、Home Assistant 的备份）。 */
export const SECRET_CATEGORIES: ReadonlySet<CategoryId> = new Set<CategoryId>(['secrets'])

/**
 * 读包的上限，照 TSP config_backup.py 的 MAX_MANIFEST_BYTES（64 KiB）与 MAX_TOTAL_BYTES（解压总量 64 MiB）：
 * 只解压清单里列着、名字认得的文件，解压前按文件头里的原始大小判，超了整包不收（防压缩炸弹）。
 */
export const MAX_MANIFEST_BYTES = 64 * 1024
export const MAX_TOTAL_BYTES = 64 * 1024 * 1024

export const isCategoryId = (value: unknown): value is CategoryId =>
  typeof value === 'string' && (CATEGORY_IDS as readonly string[]).includes(value)
export const categoryFile = (id: CategoryId) => `${id}.json`

export type ManifestEntry = { id: CategoryId; file: string; count: number; sha256: string }
export type Envelope = { format: string; version: number }
export type Manifest = {
  format: typeof BACKUP_FORMAT
  version: number
  /** ISO 8601，UTC。 */
  createdAt: string
  /** 生成这个包的应用版本（只给人看，读包不按它判）。 */
  appVersion: string
  categories: ManifestEntry[]
  /** 加了密的类：信封的格式与版本。 */
  encrypted: Partial<Record<CategoryId, Envelope>>
}

/** 下载的文件名：katana-config-<本机时刻>.zip。 */
export const backupFileName = (stamp: string) => `katana-config-${stamp}.zip`
/** 每类一个文件：{ category, items }；items 的形状由各类自己定（backup-entries.ts）。 */
export type CategoryFile = { category: CategoryId; items: readonly unknown[] }

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

export async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', bytes as Uint8Array<ArrayBuffer>)
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('')
}

/** 两格缩进、结尾换行：人能读，同样的内容写出来逐字节相同（哈希可复算）。 */
const encodeJson = (value: unknown) => strToU8(`${JSON.stringify(value, null, 2)}\n`)

/** 包里的全部文件（文件名 → 字节）与清单。拆出来是为了金样例能直接比文本，不比 ZIP 的字节。 */
export type BackupInput = {
  createdAt: number
  appVersion: string
  /** count 不给就是 items 的条数；密钥类只有一条（信封），条数是信封里的密钥数。 */
  categories: readonly { id: CategoryId; items: readonly unknown[]; count?: number; envelope?: Envelope }[]
}

export async function buildBackupFiles(
  input: BackupInput,
): Promise<{ manifest: Manifest; files: Record<string, Uint8Array> }> {
  const files: Record<string, Uint8Array> = {}
  const entries: ManifestEntry[] = []
  const encrypted: Manifest['encrypted'] = {}
  for (const id of CATEGORY_IDS) {
    const category = input.categories.find((item) => item.id === id)
    if (!category) continue
    const file = categoryFile(id)
    const bytes = encodeJson({ category: id, items: category.items } satisfies CategoryFile)
    files[file] = bytes
    entries.push({ id, file, count: category.count ?? category.items.length, sha256: await sha256Hex(bytes) })
    if (category.envelope) encrypted[id] = category.envelope
  }
  const manifest: Manifest = {
    format: BACKUP_FORMAT,
    version: BACKUP_VERSION,
    createdAt: new Date(input.createdAt).toISOString(),
    appVersion: input.appVersion,
    categories: entries,
    encrypted,
  }
  files[MANIFEST_FILE] = encodeJson(manifest)
  return { manifest, files }
}

/** 打成 ZIP：清单放第一个；每个文件的修改时刻写备份的创建时刻（同一份输入打出同一个包）。 */
export function zipFiles(files: Record<string, Uint8Array>, createdAt: number): Uint8Array {
  const mtime = new Date(createdAt)
  const ordered = [MANIFEST_FILE, ...Object.keys(files).filter((name) => name !== MANIFEST_FILE)]
  return zipSync(Object.fromEntries(ordered.map((name) => [name, [files[name], { mtime }]])))
}

export async function buildBackup(input: BackupInput): Promise<{ manifest: Manifest; zip: Uint8Array }> {
  const { manifest, files } = await buildBackupFiles(input)
  return { manifest, zip: zipFiles(files, input.createdAt) }
}

/** 一类读出来的样子：ok 才能导；其余是预览里要指出来的毛病。 */
export type CategoryRead =
  | { id: CategoryId; status: 'ok'; items: unknown[]; count: number }
  /** 清单里有、包里没有这个文件。 */
  | { id: CategoryId; status: 'missing'; count: number }
  /** 文件的 SHA-256 跟清单记的不一样：包坏了或被改过。 */
  | { id: CategoryId; status: 'hashMismatch'; count: number; expected: string; actual: string }
  /** 哈希对得上，但内容不是这一类的 JSON，或条数跟清单不一样。 */
  | { id: CategoryId; status: 'invalid'; count: number }

export type BackupReadFailure = 'notZip' | 'noManifest' | 'notBackup' | 'version' | 'tooLarge'
export type BackupRead =
  | { ok: true; manifest: Manifest; categories: CategoryRead[] }
  | { ok: false; reason: BackupReadFailure; version?: number }

export const ZIP_MAGIC = [0x50, 0x4b, 0x03, 0x04] as const
export const looksLikeZip = (bytes: Uint8Array) => ZIP_MAGIC.every((byte, index) => bytes[index] === byte)

type ParsedManifest = { kind: 'ok'; manifest: Manifest } | { kind: 'notBackup' } | { kind: 'version'; version: number }

function parseManifest(value: unknown): ParsedManifest {
  const notBackup = { kind: 'notBackup' } as const
  if (!isRecord(value) || value.format !== BACKUP_FORMAT) return notBackup
  if (typeof value.version !== 'number') return notBackup
  if (value.version !== BACKUP_VERSION) return { kind: 'version', version: value.version }
  if (typeof value.createdAt !== 'string' || !Array.isArray(value.categories)) return notBackup
  const encrypted: Manifest['encrypted'] = {}
  if (isRecord(value.encrypted))
    for (const [id, envelope] of Object.entries(value.encrypted))
      if (
        isCategoryId(id) &&
        isRecord(envelope) &&
        typeof envelope.format === 'string' &&
        typeof envelope.version === 'number'
      )
        encrypted[id] = { format: envelope.format, version: envelope.version }
  const categories: ManifestEntry[] = []
  for (const entry of value.categories) {
    // 清单里认不得的类别（新版本加的）跳过，不整包拒收：读得懂的照常导。
    if (!isRecord(entry) || !isCategoryId(entry.id)) continue
    if (typeof entry.count !== 'number' || typeof entry.sha256 !== 'string') return notBackup
    if (categories.some((item) => item.id === entry.id)) return notBackup
    categories.push({ id: entry.id, file: categoryFile(entry.id), count: entry.count, sha256: entry.sha256 })
  }
  return {
    kind: 'ok',
    manifest: {
      format: BACKUP_FORMAT,
      version: BACKUP_VERSION,
      createdAt: value.createdAt,
      appVersion: typeof value.appVersion === 'string' ? value.appVersion : '',
      categories,
      encrypted,
    },
  }
}

const readJson = (bytes: Uint8Array): unknown => {
  try {
    return JSON.parse(strFromU8(bytes)) as unknown
  } catch {
    return undefined
  }
}

/** 读一个 ZIP：先只解清单，认出是我们的备份再按清单解各类文件，逐类核对哈希与条数。不写任何东西。 */
export async function readBackup(bytes: Uint8Array): Promise<BackupRead> {
  if (!looksLikeZip(bytes)) return { ok: false, reason: 'notZip' }
  let head: Record<string, Uint8Array>
  try {
    head = unzipSync(bytes, { filter: (file) => file.name === MANIFEST_FILE })
  } catch {
    return { ok: false, reason: 'notZip' }
  }
  const raw = head[MANIFEST_FILE]
  if (!raw) return { ok: false, reason: 'noManifest' }
  if (raw.length > MAX_MANIFEST_BYTES) return { ok: false, reason: 'tooLarge' }
  const parsed = parseManifest(readJson(raw))
  if (parsed.kind === 'notBackup') return { ok: false, reason: 'notBackup' }
  if (parsed.kind === 'version') return { ok: false, reason: 'version', version: parsed.version }
  const { manifest } = parsed
  const wanted = new Set(manifest.categories.map((entry) => entry.file))
  let total = 0
  let over = false
  let body: Record<string, Uint8Array>
  try {
    body = unzipSync(bytes, {
      filter: (file) => {
        if (!wanted.has(file.name)) return false
        total += file.originalSize
        // 超了的那个文件不解（解压前就按文件头判），整包随后不收。
        if (total > MAX_TOTAL_BYTES) over = true
        return !over
      },
    })
  } catch {
    return { ok: false, reason: 'notZip' }
  }
  if (over) return { ok: false, reason: 'tooLarge' }
  const categories: CategoryRead[] = []
  for (const entry of manifest.categories) {
    const file = body[entry.file]
    if (!file) {
      categories.push({ id: entry.id, status: 'missing', count: entry.count })
      continue
    }
    const actual = await sha256Hex(file)
    if (actual !== entry.sha256) {
      categories.push({ id: entry.id, status: 'hashMismatch', count: entry.count, expected: entry.sha256, actual })
      continue
    }
    const content = readJson(file)
    if (
      !isRecord(content) ||
      content.category !== entry.id ||
      !Array.isArray(content.items) ||
      content.items.length !== (SECRET_CATEGORIES.has(entry.id) ? 1 : entry.count)
    ) {
      categories.push({ id: entry.id, status: 'invalid', count: entry.count })
      continue
    }
    categories.push({ id: entry.id, status: 'ok', items: content.items as unknown[], count: entry.count })
  }
  return { ok: true, manifest, categories }
}
