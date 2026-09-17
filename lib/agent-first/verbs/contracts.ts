import { z } from 'zod'
import { l0StateSchema, linkGroupSchema } from '../l0-schema'

export const workspaceInput = z.strictObject({ workspaceId: z.string() })
export const createInput = z.strictObject({ name: z.string(), templateId: z.string().optional() })
export const templateInput = z.strictObject({ workspaceId: z.string(), templateId: z.string() })
export const instanceInput = z.strictObject({ instanceId: z.string() })
export const openInput = z.strictObject({ workspaceId: z.string(), containerId: z.string(), panelType: z.string() })
export const activateInput = z.strictObject({ containerId: z.string(), instanceId: z.string() })
export const moveInput = z.strictObject({ instanceId: z.string(), targetContainerId: z.string() })
export const configureInput = z.strictObject({ instanceId: z.string(), config: z.unknown() })
export const groupInput = z.strictObject({ instanceId: z.string(), linkGroup: linkGroupSchema })
export const pinInput = z.strictObject({ instanceId: z.string(), instrumentCode: z.string() })
export const setSymbolInput = z.strictObject({ workspaceId: z.string(), linkGroup: z.enum(['A', 'B', 'C', 'D']), instrumentCode: z.string() })
export const groupOutput = l0StateSchema.shape.workspaces.element.shape.groupQuotes

// diff 是 L0 顶层的替换补丁；省略的字段不变，数组整体替换，可直接 {...before, ...diff} 重建。
export const mutationOutput = z.strictObject({
  revision: z.number().int().positive(),
  diff: l0StateSchema.pick({ activeWorkspaceId: true, workspaces: true }).partial(),
})

export type WorkspaceInput = z.infer<typeof workspaceInput>
export type CreateInput = z.infer<typeof createInput>
export type TemplateInput = z.infer<typeof templateInput>
export type InstanceInput = z.infer<typeof instanceInput>
export type OpenInput = z.infer<typeof openInput>
export type ActivateInput = z.infer<typeof activateInput>
export type MoveInput = z.infer<typeof moveInput>
export type ConfigureInput = z.infer<typeof configureInput>
export type GroupInput = z.infer<typeof groupInput>
export type PinInput = z.infer<typeof pinInput>
export type SetSymbolInput = z.infer<typeof setSymbolInput>
export type MutationResult = z.infer<typeof mutationOutput>
