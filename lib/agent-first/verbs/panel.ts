import { instanceInput, openInput, activateInput, moveInput, configureInput, groupInput, pinInput, mutationOutput } from './contracts'
import { defineVerb, type Verb } from '../verb-registry'
import { commitMutation } from './state'
import {
  applyPanelOpen, applyPanelClose, applyPanelActivate, applyPanelMove,
  applyPanelSplit, applyPanelConfigure, applyPanelSetGroup, applyPanelPinSymbol,
} from './panel-state'

export const panelVerbs: readonly Verb[] = [
  defineVerb({
    id: 'panel.open', description: '在已有容器末尾打开新面板实例并激活，拒绝重复单例。', risk: 'mutate', input: openInput, output: mutationOutput,
    handler: (input, { state }) => commitMutation(state, input, applyPanelOpen),
  }),
  defineVerb({
    id: 'panel.close', description: '关闭面板实例；空容器及其布局同时删除。', risk: 'mutate', input: instanceInput, output: mutationOutput,
    handler: (input, { state }) => commitMutation(state, input, applyPanelClose),
  }),
  defineVerb({
    id: 'panel.activate', description: '激活容器中的一个面板实例。', risk: 'mutate', input: activateInput, output: mutationOutput,
    handler: (input, { state }) => commitMutation(state, input, applyPanelActivate),
  }),
  defineVerb({
    id: 'panel.move', description: '把实例移动到同工作区另一容器末尾并激活。', risk: 'mutate', input: moveInput, output: mutationOutput,
    handler: (input, { state }) => commitMutation(state, input, applyPanelMove),
  }),
  defineVerb({
    id: 'panel.split', description: '把多成员容器中的实例拆到新容器，按默认尺寸追加布局。', risk: 'mutate', input: instanceInput, output: mutationOutput,
    handler: (input, { state }) => commitMutation(state, input, applyPanelSplit),
  }),
  defineVerb({
    id: 'panel.configure', description: '浅合并面板设置；字段级校验待 settings 抽到 lib。', risk: 'mutate', input: configureInput, output: mutationOutput,
    handler: (input, { state }) => commitMutation(state, input, applyPanelConfigure),
  }),
  defineVerb({
    id: 'panel.setGroup', description: '设置行情面板联动组；脱离组时冻结当前交易品种。', risk: 'mutate', input: groupInput, output: mutationOutput,
    handler: (input, { state }) => commitMutation(state, input, applyPanelSetGroup),
  }),
  defineVerb({
    id: 'panel.pinSymbol', description: '为独立面板钉住可解析的交易品种。', risk: 'mutate', input: pinInput, output: mutationOutput,
    handler: (input, { state }) => commitMutation(state, input, applyPanelPinSymbol),
  }),
]
