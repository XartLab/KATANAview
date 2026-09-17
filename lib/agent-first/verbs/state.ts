import type { MutationResult } from './contracts'
import { PANEL_SPECS } from '@/lib/panel-meta'
import { InstrumentParseError, parseInstrument } from '@/lib/instrument-id'
import type { L0State } from '../l0-schema'
import type { WorkspaceStatePort } from '../workspace-state-port'
import { precondition } from './precondition'

export type L0Workspace = L0State['workspaces'][number]
export type L0Panel = L0Workspace['panelInstances'][number]
export type Instrument = L0Workspace['groupQuotes']['A']

const specsByType: Record<string, typeof PANEL_SPECS[number]> = Object.fromEntries(PANEL_SPECS.map((spec) => [spec.type, spec]))

export function workspaceFor(state: L0State, id: string, verb: string): L0Workspace {
  const workspace = state.workspaces.find((item) => item.id === id)
  precondition(workspace, verb, `Workspace not found: ${id}`)
  return workspace
}

export function panelFor(state: L0State, id: string, verb: string) {
  let found: { workspace: L0Workspace; panel: L0Panel } | undefined
  for (const workspace of state.workspaces) {
    for (const panel of workspace.panelInstances) {
      if (panel.id !== id) continue
      precondition(!found, verb, `Ambiguous instanceId: ${id}`)
      found = { workspace, panel }
    }
  }
  precondition(found, verb, `Panel not found: ${id}`)
  return found
}

export function panelSpec(type: string, verb: string) {
  const spec = Object.hasOwn(specsByType, type) ? specsByType[type] : undefined
  precondition(spec, verb, `Unknown panel type: ${type}`)
  return spec
}

export function replaceWorkspace(state: L0State, workspace: L0Workspace): L0State {
  return { ...state, workspaces: state.workspaces.map((item) => item.id === workspace.id ? workspace : item) }
}

export function replacePanel(state: L0State, workspace: L0Workspace, panel: L0Panel): L0State {
  return replaceWorkspace(state, { ...workspace, panelInstances: workspace.panelInstances.map((item) => item.id === panel.id ? panel : item) })
}

/** 状态派生 id：纯转换不读时钟、不依赖随机数；跨工作区保持可寻址。 */
export function occupiedIds(state: L0State): Set<string> {
  return new Set(state.workspaces.flatMap((workspace) => [workspace.id,
    ...workspace.panelInstances.map((panel) => panel.id), ...workspace.containers.map((container) => container.id)]))
}

export function allocateId(occupied: Set<string>, prefix: string): string {
  let index = 1
  while (occupied.has(`${prefix}-${index}`)) index += 1
  const id = `${prefix}-${index}`
  occupied.add(id)
  return id
}

const legacyAshareSuffix: Record<string, string> = { SSE: '.SS', SZSE: '.SZ', BSE: '.BJ' }

const toLegacyInstrument = (rawCode: string, parsed: ReturnType<typeof parseInstrument>): Instrument => {
  const code = rawCode.trim()
  if (parsed.market === 'cn-a' && !code.includes(':')) {
    return { code: `${parsed.code}${legacyAshareSuffix[parsed.venue] ?? ''}`, venue: parsed.venue }
  }
  if (parsed.market === 'crypto') {
    const compactCode = parsed.code.toUpperCase()
    return { code: compactCode.endsWith('USDT') ? `${compactCode.slice(0, -4)}-USDT` : parsed.code, venue: parsed.venue }
  }
  return { code: parsed.code, venue: parsed.venue }
}

type LegacyParseResult = { instrument: Instrument; error?: InstrumentParseError }

const parseLegacyInstrument = (rawCode: string): LegacyParseResult => {
  const code = rawCode.trim()
  let firstParseError: InstrumentParseError | undefined
  for (const options of [undefined, { market: 'cn-a' as const }, { market: 'crypto' as const }]) {
    try {
      return { instrument: toLegacyInstrument(code, parseInstrument(code, options)) }
    } catch (error) {
      if (!(error instanceof InstrumentParseError)) throw error
      firstParseError ??= error
    }
  }
  return { instrument: { code, venue: 'unknown' }, error: firstParseError }
}

export const instrumentFromCode = (code: string): Instrument => parseLegacyInstrument(code).instrument

export function resolveInstrument(code: string, verb: string): Instrument {
  const result = parseLegacyInstrument(code)
  precondition(result.instrument.venue !== 'unknown', verb, result.error?.reason ?? 'missing-venue')
  return result.instrument
}


export function commitMutation<Input>(
  port: WorkspaceStatePort, input: Input, apply: (state: L0State, input: Input) => L0State,
): MutationResult {
  // 先读 revision：跨连接在两次读取间提交时，replace 必须冲突，不能认领新 revision 覆盖旧状态。
  const expectedRevision = port.revision()
  const previous = port.snapshot()
  const next = apply(previous, input)
  const diff: MutationResult['diff'] = {}
  if (next.activeWorkspaceId !== previous.activeWorkspaceId) diff.activeWorkspaceId = next.activeWorkspaceId
  if (next.workspaces !== previous.workspaces) diff.workspaces = next.workspaces
  const { revision } = port.replace(next, expectedRevision)
  return { revision, diff }
}
