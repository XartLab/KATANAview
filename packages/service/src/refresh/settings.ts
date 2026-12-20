// SPDX-License-Identifier: AGPL-3.0-only
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import type { Message } from '@katanaview/market/wire/message'
import { z } from 'zod'

// 行情刷新的设置（#2926）：A 股行情与分钟线多久取一次、实时行情开不开、面板自动刷新的总开关与逐个开关、分时与日 K 的传输压缩。
// 轮询在本机服务里跑，所以设置也存在服务这边（数据目录的 refresh-settings.json，没有数据目录只在内存里），页面经 /refresh/settings 读写同一份；
// 偏好不放浏览器里。照 TSP 设置页「实时监控」「网络设置」的思路（shy3130/tick-stock-panel，MIT，2026-12-20 读 Monitoring.tsx、JobTimeoutCard.tsx，只看思路）。
// 默认值与改之前的写死值一致：行情 5 秒（ashare/quotes.ts）、分钟线 10 秒（ashare/bars.ts）、开关全开。

/** 间隔下限与上限（秒）：3–60 取自 TSP 的轮询滑块与分时刷新滑块；没有实测，待定。 */
export const SECONDS_MIN = 3
export const SECONDS_MAX = 60

const seconds = z.number().int().min(SECONDS_MIN).max(SECONDS_MAX)

const panelsSchema = z
  .object({
    all: z.boolean(),
    screener: z.boolean(),
    hot: z.boolean(),
    news: z.boolean(),
    details: z.boolean(),
    columns: z.boolean(),
  })
  .strict()
const compressSchema = z.object({ intraday: z.boolean(), daily: z.boolean() }).strict()

const settingsSchema = z
  .object({
    realtime: z.boolean(),
    quoteSeconds: seconds,
    barSeconds: seconds,
    panels: panelsSchema,
    compress: compressSchema,
  })
  .strict()
const patchSchema = z
  .object({
    realtime: z.boolean(),
    quoteSeconds: seconds,
    barSeconds: seconds,
    panels: panelsSchema.partial().strict(),
    compress: compressSchema.partial().strict(),
  })
  .partial()
  .strict()

export type RefreshSettings = z.infer<typeof settingsSchema>
/** 一次修改：只写要改的项。 */
export type RefreshPatch = z.infer<typeof patchSchema>

export const DEFAULT_REFRESH: RefreshSettings = {
  realtime: true,
  quoteSeconds: 5,
  barSeconds: 10,
  panels: { all: true, screener: true, hot: true, news: true, details: true, columns: true },
  compress: { intraday: true, daily: true },
}

const INVALID: Message = /*i18n*/ {
  id: 'service.refresh.invalid',
  message: '行情刷新设置不对：间隔是 3 到 60 之间的整数秒，开关是开或关',
}
const WRITE_FAILED: Message = /*i18n*/ { id: 'service.refresh.writeFailed', message: '行情刷新设置没能写到本机' }

export class RefreshError extends Error {
  readonly text: Message
  constructor(text: Message) {
    // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 异常消息，不翻
    super('行情刷新设置没存上')
    this.text = text
  }
}

export function parseRefreshPatch(body: unknown): { ok: true; patch: RefreshPatch } | { ok: false; message: Message } {
  const parsed = patchSchema.safeParse(body)
  return parsed.success ? { ok: true, patch: parsed.data } : { ok: false, message: INVALID }
}

export function applyPatch(settings: RefreshSettings, patch: RefreshPatch): RefreshSettings {
  return {
    ...settings,
    ...(patch.realtime === undefined ? {} : { realtime: patch.realtime }),
    ...(patch.quoteSeconds === undefined ? {} : { quoteSeconds: patch.quoteSeconds }),
    ...(patch.barSeconds === undefined ? {} : { barSeconds: patch.barSeconds }),
    panels: { ...settings.panels, ...patch.panels },
    compress: { ...settings.compress, ...patch.compress },
  }
}

export type RefreshState = { settings: RefreshSettings; persistent: boolean }

export type RefreshStore = {
  get(): RefreshSettings
  state(): RefreshState
  /** 存并生效，回改完的设置；写不下去抛 RefreshError，什么也不改。 */
  update(patch: RefreshPatch): RefreshSettings
  /** 设置变了（值真的不同了）时调用；返回取消函数。 */
  onChange(listener: () => void): () => void
}

export function createRefreshStore(
  options: { file?: string; log?: (text: string, error?: unknown) => void } = {},
): RefreshStore {
  const { file, log } = options
  const listeners = new Set<() => void>()

  const load = (): RefreshSettings => {
    if (!file) return DEFAULT_REFRESH
    let text: string
    try {
      text = readFileSync(file, 'utf8')
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') log?.('refresh settings could not be read', error)
      return DEFAULT_REFRESH
    }
    try {
      const parsed = parseRefreshPatch(JSON.parse(text))
      if (parsed.ok) return applyPatch(DEFAULT_REFRESH, parsed.patch)
    } catch {
      // 落到下面的「不认」
    }
    log?.('refresh settings file is not valid, using defaults')
    return DEFAULT_REFRESH
  }

  let current = load()

  const write = (next: RefreshSettings) => {
    if (!file) return
    const temporary = `${file}.tmp`
    try {
      mkdirSync(dirname(file), { recursive: true })
      writeFileSync(temporary, JSON.stringify(next), { mode: 0o600 })
      renameSync(temporary, file)
    } catch (error) {
      try {
        rmSync(temporary, { force: true })
      } catch {
        // 临时文件清不掉不影响报错
      }
      log?.('refresh settings could not be written', error)
      throw new RefreshError(WRITE_FAILED)
    }
  }

  return {
    get: () => current,
    state: () => ({ settings: current, persistent: file !== undefined }),
    update(patch) {
      const next = applyPatch(current, patch)
      if (JSON.stringify(next) === JSON.stringify(current)) return current
      write(next)
      current = next
      for (const listener of listeners) listener()
      return current
    },
    onChange(listener) {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
  }
}

/** 轮询的人每轮现读：间隔按毫秒给，实时行情关了就不再排下一轮。 */
export type PollingSettings = {
  quoteMs(): number
  barMs(): number
  enabled(): boolean
  onChange(listener: () => void): () => void
}

export const pollingOf = (store: RefreshStore): PollingSettings => ({
  quoteMs: () => store.get().quoteSeconds * 1000,
  barMs: () => store.get().barSeconds * 1000,
  enabled: () => store.get().realtime,
  onChange: (listener) => store.onChange(listener),
})
