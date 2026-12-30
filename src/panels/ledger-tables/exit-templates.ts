// SPDX-License-Identifier: AGPL-3.0-only

/**
 * Local persistence for reusable Exit Strategy (TP/SL) templates (ATAS #844).
 *
 * Pure storage helpers accept an injectable Storage-like interface so template
 * serialization, validation, and built-in fallbacks are deterministically
 * unit-tested without DOM globals.
 */
import { PROTECTION_WATCH_MODES, type ProtectionWatchMode } from '@katanaview/ledger'
import { isAutoRule, type AutoRule } from './auto-rule'

/** Offset unit used by an exit strategy template. */
export type ExitOffsetMode = 'ticks' | 'percent'

export type LevelPreset = { percent: string; takeProfit: string; stopLoss: string }

const isLevelPreset = (raw: unknown): raw is LevelPreset => {
  if (typeof raw !== 'object' || raw === null) return false
  const { percent, takeProfit, stopLoss } = raw as Record<string, unknown>
  return [percent, takeProfit, stopLoss].every((x) => typeof x === 'string')
}

/** Persisted take-profit / stop-loss preset for the order ticket. */
export interface ExitStrategyTemplate {
  readonly id: string
  readonly name: string
  readonly mode: ExitOffsetMode
  readonly takeProfit: string
  readonly stopLoss: string
  readonly autoStop?: AutoRule | undefined
  /** 多级：每档占仓位的百分比和离均价的距离（单位同 mode），空串是这档没有这一边。 */
  readonly levels?: readonly LevelPreset[] | undefined
  readonly watchMode: ProtectionWatchMode
  readonly autoCancel: boolean
  readonly builtIn?: boolean
}

/** Minimal storage surface required for reading/writing templates. */
export interface TemplateStorage {
  getItem(key: string): string | null
  setItem(key: string, value: string): void
}

/** LocalStorage key storing user-defined exit strategy templates. */
export const EXIT_TEMPLATES_STORAGE_KEY = 'katanaview.order-ticket.exit-templates.v1'

/** Built-in baseline presets always available before user customization. */
export const DEFAULT_EXIT_TEMPLATES: readonly ExitStrategyTemplate[] = [
  {
    id: 'builtin-scalp-10-5',
    name: 'Scalp +10/-5 ticks',
    mode: 'ticks',
    takeProfit: '10',
    stopLoss: '5',
    watchMode: 'last',
    autoCancel: true,
    builtIn: true,
  },
  {
    id: 'builtin-swing-2-1',
    name: 'Swing +2%/-1%',
    mode: 'percent',
    takeProfit: '2',
    stopLoss: '1',
    watchMode: 'mark',
    autoCancel: true,
    builtIn: true,
  },
]

function resolveStorage(explicit?: TemplateStorage | null): TemplateStorage | null {
  if (explicit !== undefined) return explicit
  try {
    return typeof globalThis.localStorage !== 'undefined' ? globalThis.localStorage : null
  } catch {
    // 存储读写不了（隐私模式、配额满、内容损坏）：退回内置模板，不挡下单。
    return null
  }
}

/** Runtime type guard validating a deserialized exit strategy template. */
export function isValidExitTemplate(raw: unknown): raw is ExitStrategyTemplate {
  if (typeof raw !== 'object' || raw === null) return false
  const candidate = raw as Record<string, unknown>
  return (
    typeof candidate.id === 'string' &&
    candidate.id.trim() !== '' &&
    typeof candidate.name === 'string' &&
    candidate.name.trim() !== '' &&
    (candidate.mode === 'ticks' || candidate.mode === 'percent') &&
    typeof candidate.takeProfit === 'string' &&
    typeof candidate.stopLoss === 'string' &&
    (candidate.autoStop === undefined || isAutoRule(candidate.autoStop)) &&
    (candidate.levels === undefined ||
      (Array.isArray(candidate.levels) && candidate.levels.length > 0 && candidate.levels.every(isLevelPreset))) &&
    typeof candidate.watchMode === 'string' &&
    PROTECTION_WATCH_MODES.includes(candidate.watchMode as ProtectionWatchMode) &&
    typeof candidate.autoCancel === 'boolean'
  )
}

/** Loads built-in presets merged with valid user-saved exit templates. */
export function loadExitTemplates(storage?: TemplateStorage | null): readonly ExitStrategyTemplate[] {
  const store = resolveStorage(storage)
  if (!store) return [...DEFAULT_EXIT_TEMPLATES]
  try {
    const raw = store.getItem(EXIT_TEMPLATES_STORAGE_KEY)
    if (!raw) return [...DEFAULT_EXIT_TEMPLATES]
    const parsed: unknown = JSON.parse(raw)
    if (!Array.isArray(parsed)) return [...DEFAULT_EXIT_TEMPLATES]
    const custom = parsed.filter(isValidExitTemplate).filter((item) => !item.builtIn)
    return [...DEFAULT_EXIT_TEMPLATES, ...custom]
  } catch {
    // 存储读写不了（隐私模式、配额满、内容损坏）：退回内置模板，不挡下单。
    return [...DEFAULT_EXIT_TEMPLATES]
  }
}

/** Persists a new or updated custom exit template and returns the merged list. */
export function saveExitTemplate(
  template: ExitStrategyTemplate,
  storage?: TemplateStorage | null,
): readonly ExitStrategyTemplate[] {
  const current = loadExitTemplates(storage).filter((item) => !item.builtIn && item.id !== template.id)
  const sanitized: ExitStrategyTemplate = {
    id: template.id.trim(),
    name: template.name.trim(),
    mode: template.mode,
    takeProfit: template.takeProfit.trim(),
    stopLoss: template.stopLoss.trim(),
    ...(template.autoStop ? { autoStop: template.autoStop } : {}),
    ...(template.levels ? { levels: template.levels } : {}),
    watchMode: template.watchMode,
    autoCancel: template.autoCancel,
  }
  const nextCustom = [...current, sanitized]
  const store = resolveStorage(storage)
  if (store) {
    try {
      store.setItem(EXIT_TEMPLATES_STORAGE_KEY, JSON.stringify(nextCustom))
    } catch {
      // 存储读写不了（隐私模式、配额满、内容损坏）：退回内置模板，不挡下单。
    }
  }
  return [...DEFAULT_EXIT_TEMPLATES, ...nextCustom]
}

/** Deletes a user-defined exit template by id (built-in templates are preserved). */
export function deleteExitTemplate(id: string, storage?: TemplateStorage | null): readonly ExitStrategyTemplate[] {
  const nextCustom = loadExitTemplates(storage).filter((item) => !item.builtIn && item.id !== id)
  const store = resolveStorage(storage)
  if (store) {
    try {
      store.setItem(EXIT_TEMPLATES_STORAGE_KEY, JSON.stringify(nextCustom))
    } catch {
      // 存储读写不了（隐私模式、配额满、内容损坏）：退回内置模板，不挡下单。
    }
  }
  return [...DEFAULT_EXIT_TEMPLATES, ...nextCustom]
}
