import { z } from 'zod'
import { l0StateSchema, type L0State } from './l0-schema'
import type { WorkspaceStatePort } from './workspace-state-port'
import { workspaceVerbs } from './verbs/workspace'
import { panelVerbs } from './verbs/panel'
import { groupVerbs } from './verbs/group'
import { evidenceVerbs } from './verbs/evidence'

/** 身份只由调用端的可信服务上下文注入，不属于动词输入。 */
export type VerbContext = {
  readonly state: WorkspaceStatePort
  readonly sessionId: string
  readonly toolCallId: string
}

export type Verb = {
  readonly id: string
  readonly description: string
  readonly input: z.ZodType
  readonly output: z.ZodType
  readonly risk: 'read' | 'mutate' | 'trading'
  readonly humanOnly?: boolean
  readonly handler: (input: unknown, context: VerbContext) => Promise<unknown>
}

export function defineVerb<Input extends z.ZodType, Output extends z.ZodType>(
  definition: Omit<Verb, 'input' | 'output' | 'handler'> & {
    input: Input
    output: Output
    handler: (input: z.output<Input>, context: VerbContext) => z.input<Output> | Promise<z.input<Output>>
  },
) {
  return {
    ...definition,
    async handler(input: unknown, context: VerbContext): Promise<z.output<Output>> {
      return definition.output.parse(await definition.handler(definition.input.parse(input), context))
    },
  }
}

/** 筛选投影不改变真源中的 activeWorkspaceId，也不把读取当作工作区切换。 */
function workspaceSnapshot(state: WorkspaceStatePort, workspaceId?: string): L0State {
  const snapshot = state.snapshot()
  const id = workspaceId ?? snapshot.activeWorkspaceId
  const workspace = snapshot.workspaces.find((entry) => entry.id === id)
  if (!workspace) throw new Error(`Workspace not found: ${id}`)
  return { ...snapshot, workspaces: [workspace] }
}

const workspaceSummarySchema = l0StateSchema.shape.workspaces.element.pick({ id: true, name: true, templateId: true })

export const VERB_REGISTRY: readonly Verb[] = [
  ...workspaceVerbs,
  ...panelVerbs,
  ...groupVerbs,
  ...evidenceVerbs,
  defineVerb({
    id: 'state.snapshot',
    description: '读取指定工作区的完整 L0 快照；省略 workspaceId 时读取当前工作区，不切换活动工作区。',
    input: z.strictObject({ workspaceId: z.string().min(1).optional() }),
    output: l0StateSchema,
    risk: 'read',
    handler: ({ workspaceId }, { state }) => workspaceSnapshot(state, workspaceId),
  }),
  defineVerb({
    id: 'workspace.list',
    description: '列出全部工作区的 id、name 和可选 templateId。',
    input: z.strictObject({}),
    output: z.array(workspaceSummarySchema),
    risk: 'read',
    handler: (_, { state }) => state.snapshot().workspaces.map(({ id, name, templateId }) => ({
      id, name, ...(templateId === undefined ? {} : { templateId }),
    })),
  }),
  defineVerb({
    id: 'workspace.get',
    description: '读取一个已存在工作区的完整 L0 快照，不改变活动工作区。',
    input: z.strictObject({ workspaceId: z.string().min(1) }),
    output: l0StateSchema,
    risk: 'read',
    handler: ({ workspaceId }, { state }) => workspaceSnapshot(state, workspaceId),
  }),
]
