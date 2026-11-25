// SPDX-License-Identifier: AGPL-3.0-only
// 用户登记的场所（#2258 第 4 步，决策记录 0044 的「用户源」一节、0047）：品种仍是「代码.场所」，内置的场所表（wire/standard/venue.ts）不动，
// 用户另外登记自己的（自定义码，可带 MIC 与时区），按配置接的源的 venue 可以写它们。存服务数据目录下的 venues.json，没有数据目录只在内存里。
// - 码的形状同内置：大写字母开头，大写字母与数字，3 到 16 位；不许和内置的场所同名（同名就是把别人的品种 id 挂到自己的源上）。
// - mic、timezone 现在只登记与显示，解析不用它们：每个源在配置里自己声明时间的写法；用到它们的功能（交易日历）再接。
// - 品种目录写在源的 instruments 里，这里不放品种目录的网址（要的话是源的事，不是场所的事）。
// - 删场所：还有源用着它就不删（那些源会因 unknown_venue 起不来），回哪些源在用。

import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { isKnownVenue, venueCodeSchema } from '@katanaview/market/wire/standard/venue'
import { z } from 'zod'

const validTimeZone = (zone: string) => {
  try {
    new Intl.DateTimeFormat('en', { timeZone: zone })
    return true
  } catch {
    return false
  }
}

const venueSchema = z
  .object({
    code: venueCodeSchema,
    name: z.string().trim().min(1).max(64),
    /** ISO 10383 的 MIC：4 个大写字母。 */
    mic: z
      .string()
      .regex(/^[A-Z]{4}$/)
      .optional(),
    /** IANA 时区名（Asia/Shanghai）。 */
    timezone: z.string().max(64).refine(validTimeZone, { message: 'unknown time zone' }).optional(),
  })
  .strict()
export type UserVenue = z.infer<typeof venueSchema>

export type VenueProblem = {
  path: Array<string | number>
  code: 'invalid' | 'builtin'
  detail?: string
}

export type VenueResult = { ok: true; venue: UserVenue } | { ok: false; problems: VenueProblem[] }

export type VenueRegistry = {
  /** 读数据目录里的登记（启动时调一次，要在读数据源配置之前）。 */
  load(): Promise<void>
  list(): UserVenue[]
  codes(): string[]
  has(code: string): boolean
  /** 登记或改一个场所（按 code 覆盖）。 */
  save(value: unknown): Promise<VenueResult>
  /** 删；有源在用就不删，回源的 id；没有这个场所回 null。 */
  remove(code: string): Promise<{ removed: true } | { removed: false; usedBy: string[] } | null>
}

export type VenueRegistryOptions = {
  dataDir?: string
  /** 现在有哪些源用着这个场所。 */
  usedBy?: (code: string) => string[]
  log?: (message: string, error?: unknown) => void
}

export function createVenueRegistry(options: VenueRegistryOptions = {}): VenueRegistry {
  const file = options.dataDir ? join(options.dataDir, 'venues.json') : null
  const venues = new Map<string, UserVenue>()

  async function persist() {
    if (!file) return
    await mkdir(options.dataDir!, { recursive: true })
    await writeFile(`${file}.tmp`, JSON.stringify([...venues.values()], null, 2))
    await rename(`${file}.tmp`, file)
  }

  function parse(value: unknown): VenueResult {
    const parsed = venueSchema.safeParse(value)
    if (!parsed.success)
      return {
        ok: false,
        problems: parsed.error.issues.map((issue) => ({
          path: issue.path.map((part) => (typeof part === 'symbol' ? String(part) : part)),
          code: 'invalid' as const,
          detail: issue.message,
        })),
      }
    if (isKnownVenue(parsed.data.code))
      return { ok: false, problems: [{ path: ['code'], code: 'builtin', detail: parsed.data.code }] }
    return { ok: true, venue: parsed.data }
  }

  return {
    async load() {
      if (!file) return
      let items: unknown
      try {
        items = JSON.parse(await readFile(file, 'utf8'))
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') return
        options.log?.('venues.json could not be read', error)
        return
      }
      for (const item of Array.isArray(items) ? items : []) {
        const result = parse(item)
        if (result.ok) venues.set(result.venue.code, result.venue)
        else options.log?.('a venue in venues.json skipped', result.problems)
      }
    },
    list: () => [...venues.values()].sort((a, b) => a.code.localeCompare(b.code)),
    codes: () => [...venues.keys()],
    has: (code) => venues.has(code),
    async save(value) {
      const result = parse(value)
      if (!result.ok) return result
      venues.set(result.venue.code, result.venue)
      await persist()
      return result
    },
    async remove(code) {
      if (!venues.has(code)) return null
      const usedBy = options.usedBy?.(code) ?? []
      if (usedBy.length > 0) return { removed: false, usedBy }
      venues.delete(code)
      await persist()
      return { removed: true }
    },
  }
}
