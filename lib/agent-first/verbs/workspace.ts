import { workspaceInput, createInput, templateInput, mutationOutput } from './contracts'
import { defineVerb, type Verb } from '../verb-registry'
import { commitMutation } from './state'
import { applyWorkspaceSwitch, applyWorkspaceCreate, applyWorkspaceTemplate, applyWorkspaceClose } from './workspace-state'

export const workspaceVerbs: readonly Verb[] = [
  defineVerb({
    id: 'workspace.switch', description: '切换到已存在的工作区。', risk: 'mutate', input: workspaceInput, output: mutationOutput,
    handler: (input, { state }) => commitMutation(state, input, applyWorkspaceSwitch),
  }),
  defineVerb({
    id: 'workspace.create', description: '创建并激活工作区，可从已存在模板初始化。', risk: 'mutate', input: createInput, output: mutationOutput,
    handler: (input, { state }) => commitMutation(state, input, applyWorkspaceCreate),
  }),
  defineVerb({
    id: 'workspace.applyTemplate', description: '按模板重排工作区实例、容器与布局。', risk: 'mutate', input: templateInput, output: mutationOutput,
    handler: (input, { state }) => commitMutation(state, input, applyWorkspaceTemplate),
  }),
  defineVerb({
    id: 'workspace.close', description: '关闭非唯一工作区；关闭活动项时选择相邻工作区。', risk: 'mutate', input: workspaceInput, output: mutationOutput,
    handler: (input, { state }) => commitMutation(state, input, applyWorkspaceClose),
  }),
]
