import type { SetSymbolInput } from './contracts'
import type { L0State } from '../l0-schema'
import { replaceWorkspace, resolveInstrument, workspaceFor } from './state'

export function applyGroupSetSymbol(state: L0State, input: SetSymbolInput): L0State {
  const workspace = workspaceFor(state, input.workspaceId, 'group.setSymbol')
  const instrument = resolveInstrument(input.instrumentCode, 'group.setSymbol')
  // 与 GUI 一样，共享组表是唯一品种源；成员按 linkGroup 解析，不写重复的 panel.settings.symbol。
  return replaceWorkspace(state, { ...workspace, groupQuotes: { ...workspace.groupQuotes, [input.linkGroup]: instrument } })
}
