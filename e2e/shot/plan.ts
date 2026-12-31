// SPDX-License-Identifier: AGPL-3.0-only
// 可复现截图的计划解析与逐字节一致性校验（#3737 E2）。
// 无界面运行与虚拟时间截图设计参考 stencil-hq/tern（MIT License）。
// 本文件仅使用可擦除 TypeScript 语法（erasableSyntaxOnly），供 Node 22 直接导入与 Playwright 共用。
import { createHash } from 'node:crypto'

export const SHOT_STATES = ['normal', 'empty', 'one', 'long', 'disconnected'] as const
export type ShotState = (typeof SHOT_STATES)[number]

// 默认固定虚拟时间：与 e2e/support.ts 的 FIXED_TIME 一致（2026-10-08T03:00:00Z）。
export const DEFAULT_SHOT_TIME = Date.UTC(2026, 9, 8, 3)
// A 股夹具固定时间：与 e2e/sweep/panels.ts 的 EVENING 一致（2026-09-30T12:00:00Z）。
export const ASHARE_SHOT_TIME = Date.UTC(2026, 8, 30, 12)
export const DEFAULT_SHOT_SYMBOL = 'SIM1USDT-PERP.SIM'

export type ShotPlan = {
  panel: string
  kind: string
  tool: string | null
  state: ShotState
  time: number
  advanceMs: number
  width: number
  height: number
  dpr: number
  symbol: string | null
  settings: Record<string, unknown>
  toolbar: boolean
  fullPage: boolean
  repeat: number
  verifyIdentical: boolean
  outDir: string
}

export type ShotCapture = {
  run: number
  bytes: Uint8Array
  sha256: string
  byteLength: number
}

export type ShotMismatch = {
  run: number
  expectedSha256: string
  actualSha256: string
  expectedBytes: number
  actualBytes: number
  firstDiffOffset: number
}

export type IdenticalCheckResult = {
  ok: boolean
  sha256: string | null
  byteLength: number
  hashes: string[]
  mismatches: ShotMismatch[]
  message: string
}

export function sha256Hex(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex')
}

export function parseShotTime(raw: string): number {
  const trimmed = raw.trim()
  if (trimmed === 'default') return DEFAULT_SHOT_TIME
  if (trimmed === 'ashare') return ASHARE_SHOT_TIME
  if (/^-?\d+$/.test(trimmed)) {
    const ms = Number(trimmed)
    if (Number.isSafeInteger(ms)) return ms
  }
  const parsed = Date.parse(trimmed)
  if (!Number.isFinite(parsed)) {
    throw new Error(
      `无效的 --time 值：${raw}。[FIX] 请传入 ISO 时间（如 2026-10-08T03:00:00Z）、毫秒时间戳，或 default / ashare。`,
    )
  }
  return parsed
}

function parsePositiveInt(flag: string, raw: string): number {
  const value = Number(raw)
  if (!Number.isInteger(value) || value < 1) {
    throw new Error(`无效的 ${flag} 值：${raw}。[FIX] 请传入大于等于 1 的整数。`)
  }
  return value
}

function parsePositiveNumber(flag: string, raw: string): number {
  const value = Number(raw)
  if (!Number.isFinite(value) || value <= 0) {
    throw new Error(`无效的 ${flag} 值：${raw}。[FIX] 请传入大于 0 的数字（例如 1 或 2）。`)
  }
  return value
}

function parseNonNegativeInt(flag: string, raw: string): number {
  const value = Number(raw)
  if (!Number.isInteger(value) || value < 0) {
    throw new Error(`无效的 ${flag} 值：${raw}。[FIX] 请传入大于等于 0 的毫秒整数（例如 5000）。`)
  }
  return value
}

function splitPanelSpec(raw: string): { panel: string; kind: string; tool: string | null } {
  const trimmed = raw.trim()
  if (!trimmed) {
    throw new Error(
      '缺少目标面板。[FIX] 请传入 --panel=<面板种类>（例如 --panel=accounts 或 --panel=analysis:cn-auction）。',
    )
  }
  const colon = trimmed.indexOf(':')
  if (colon === -1) return { panel: trimmed, kind: trimmed, tool: null }
  const kind = trimmed.slice(0, colon).trim()
  const tool = trimmed.slice(colon + 1).trim()
  if (!kind || !tool) {
    throw new Error(
      `无效的 --panel 写法：${raw}。[FIX] 带工具编号时请写 --panel=<种类>:<工具编号>（如 analysis:cn-auction）。`,
    )
  }
  return { panel: `${kind}:${tool}`, kind, tool }
}

export function parseShotArgs(argv: readonly string[]): ShotPlan {
  let rawPanel = ''
  let state: ShotState = 'normal'
  let time = DEFAULT_SHOT_TIME
  let advanceMs = 0
  let width = 520
  let height = 360
  let dpr = 1
  let symbol: string | null = DEFAULT_SHOT_SYMBOL
  let settings: Record<string, unknown> = {}
  let toolbar = false
  let fullPage = false
  let repeat: number | null = null
  let verifyIdentical = false
  let outDir = 'test-results/shot'

  const takeValue = (flag: string, inline: string | null, index: number): { value: string; nextIndex: number } => {
    if (inline !== null) return { value: inline, nextIndex: index }
    const next = argv[index + 1]
    if (next === undefined || next.startsWith('--')) {
      throw new Error(`参数 ${flag} 缺少取值。[FIX] 请按 ${flag}=<值> 或 ${flag} <值> 传入。`)
    }
    return { value: next, nextIndex: index + 1 }
  }

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]
    if (!arg) continue
    if (!arg.startsWith('--')) {
      if (!rawPanel) {
        rawPanel = arg
        continue
      }
      throw new Error(`多余的位置参数：${arg}。[FIX] 只支持一个面板名位置参数，其余请使用 --key=value 选项。`)
    }
    const eq = arg.indexOf('=')
    const flag = eq === -1 ? arg : arg.slice(0, eq)
    const inline = eq === -1 ? null : arg.slice(eq + 1)

    if (flag === '--toolbar') {
      toolbar = true
      continue
    }
    if (flag === '--full-page') {
      fullPage = true
      continue
    }
    if (flag === '--verify-identical') {
      verifyIdentical = true
      continue
    }

    const { value, nextIndex } = takeValue(flag, inline, i)
    i = nextIndex

    if (flag === '--panel') {
      rawPanel = value
    } else if (flag === '--state') {
      if (!SHOT_STATES.includes(value as ShotState)) {
        throw new Error(`未知的 --state 值：${value}。[FIX] 可选状态为：${SHOT_STATES.join('、')}。`)
      }
      state = value as ShotState
    } else if (flag === '--time') {
      time = parseShotTime(value)
    } else if (flag === '--advance-ms') {
      advanceMs = parseNonNegativeInt('--advance-ms', value)
    } else if (flag === '--width') {
      width = parsePositiveInt('--width', value)
    } else if (flag === '--height') {
      height = parsePositiveInt('--height', value)
    } else if (flag === '--dpr') {
      dpr = parsePositiveNumber('--dpr', value)
    } else if (flag === '--symbol') {
      symbol = value === 'none' || value === '' ? null : value
    } else if (flag === '--settings') {
      let parsed: unknown
      try {
        parsed = JSON.parse(value)
      } catch {
        throw new Error(
          `--settings 不是合法 JSON：${value}。[FIX] 请传入 JSON 对象（例如 --settings='{"tab":"orders"}'）。`,
        )
      }
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        throw new Error('--settings 必须是 JSON 对象。[FIX] 请传入键值对对象（例如 {"tab":"orders"}）。')
      }
      settings = parsed as Record<string, unknown>
    } else if (flag === '--repeat') {
      repeat = parsePositiveInt('--repeat', value)
    } else if (flag === '--out') {
      outDir = value
    } else {
      throw new Error(`未知参数：${flag}。[FIX] 运行 pnpm shot --help 查看支持的参数列表。`)
    }
  }

  const { panel, kind, tool } = splitPanelSpec(rawPanel)
  const finalRepeat = repeat ?? (verifyIdentical ? 3 : 1)
  if (verifyIdentical && finalRepeat < 2) {
    throw new Error(
      '开启 --verify-identical 时 --repeat 不能小于 2。[FIX] 请设置 --repeat=3 或省略 --repeat（默认 3 次）。',
    )
  }
  const mergedSettings = tool ? { tool, ...settings } : settings

  return {
    panel,
    kind,
    tool,
    state,
    time,
    advanceMs,
    width,
    height,
    dpr,
    symbol,
    settings: mergedSettings,
    toolbar,
    fullPage,
    repeat: finalRepeat,
    verifyIdentical,
    outDir,
  }
}

function firstDiffByte(a: Uint8Array, b: Uint8Array): number {
  const minLen = Math.min(a.length, b.length)
  for (let i = 0; i < minLen; i += 1) {
    if (a[i] !== b[i]) return i
  }
  return a.length === b.length ? -1 : minLen
}

export function verifyIdenticalCaptures(captures: readonly ShotCapture[]): IdenticalCheckResult {
  if (captures.length < 2) {
    return {
      ok: false,
      sha256: captures[0]?.sha256 ?? null,
      byteLength: captures[0]?.byteLength ?? 0,
      hashes: captures.map((item) => item.sha256),
      mismatches: [],
      message: '至少需要连续截取 2 次才能校验像素可复现性。[FIX] 请设置 --repeat=3 并重新运行。',
    }
  }

  for (const item of captures) {
    if (item.bytes.length === 0) {
      return {
        ok: false,
        sha256: null,
        byteLength: 0,
        hashes: captures.map((entry) => entry.sha256),
        mismatches: [],
        message: `第 ${item.run} 次截图为空（0 字节）。[FIX] 请检查目标面板是否正确挂载且 #pane 尺寸大于 0。`,
      }
    }
  }

  const normalized = captures.map((item) => {
    const digest = sha256Hex(item.bytes)
    return { ...item, sha256: digest, byteLength: item.bytes.length }
  })
  const baseline = normalized[0]!
  const mismatches: ShotMismatch[] = []

  for (let i = 1; i < normalized.length; i += 1) {
    const current = normalized[i]!
    const diffOffset = firstDiffByte(baseline.bytes, current.bytes)
    if (diffOffset !== -1 || current.sha256 !== baseline.sha256) {
      mismatches.push({
        run: current.run,
        expectedSha256: baseline.sha256,
        actualSha256: current.sha256,
        expectedBytes: baseline.byteLength,
        actualBytes: current.byteLength,
        firstDiffOffset: diffOffset,
      })
    }
  }

  if (mismatches.length > 0) {
    const summary = mismatches
      .map(
        (m) =>
          `第 ${m.run} 次与第 1 次不一致（偏移 ${m.firstDiffOffset} 字节，长度 ${m.actualBytes} vs ${m.expectedBytes}，SHA-256 ${m.actualSha256.slice(0, 12)} vs ${m.expectedSha256.slice(0, 12)}）`,
      )
      .join('；')
    return {
      ok: false,
      sha256: baseline.sha256,
      byteLength: baseline.byteLength,
      hashes: normalized.map((item) => item.sha256),
      mismatches,
      message:
        `连续 ${normalized.length} 次截图未达到逐像素完全一致：${summary}。` +
        '[FIX] 请排查面板内直接读取系统时间（Date.now / performance.now）、未冻结的动画/定时器、随机 ID 或异步字体竞态。',
    }
  }

  return {
    ok: true,
    sha256: baseline.sha256,
    byteLength: baseline.byteLength,
    hashes: normalized.map((item) => item.sha256),
    mismatches: [],
    message: `连续 ${normalized.length} 次截图逐像素完全一致（${baseline.byteLength} 字节，SHA-256 ${baseline.sha256}）。`,
  }
}

export function shotSlug(plan: Pick<ShotPlan, 'panel' | 'state'>): string {
  return `${plan.panel}-${plan.state}`.replaceAll(/[^a-zA-Z0-9_-]+/g, '_')
}
