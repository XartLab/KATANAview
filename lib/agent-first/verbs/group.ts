import { workspaceInput, setSymbolInput, groupOutput, mutationOutput } from './contracts'
import { defineVerb, type Verb } from '../verb-registry'
import { commitMutation, workspaceFor } from './state'
import { applyGroupSetSymbol } from './group-state'

export const groupVerbs: readonly Verb[] = [
  defineVerb({
    id: 'group.setSymbol', description: '切换指定联动组的规范交易品种，同组行情面板同步。', risk: 'mutate',
    input: setSymbolInput, output: mutationOutput,
    handler: (input, { state }) => commitMutation(state, input, applyGroupSetSymbol),
  }),
  defineVerb({
    id: 'group.get', description: '读取指定工作区四个联动组的当前交易品种。', risk: 'read',
    input: workspaceInput, output: groupOutput,
    handler: ({ workspaceId }, { state }) => workspaceFor(state.snapshot(), workspaceId, 'group.get').groupQuotes,
  }),
]
