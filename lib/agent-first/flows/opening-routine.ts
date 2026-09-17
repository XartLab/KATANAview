import { setTimeout as delay } from 'node:timers/promises'
import { assign, createActor, fromPromise, setup, toPromise } from 'xstate'
import { WORKSPACE_TEMPLATES } from '@/lib/workspace-template-catalog'
import { resolveInstrument } from '../verbs/state'
import { mutationOutput } from '../verbs/contracts'
import { l0StateSchema, type L0State } from '../l0-schema'
import {
  evidenceRefSchema, runEvidenceSchema, verifyFlowEvidence,
  type FlowStep, type RunEvidence,
} from './run-evidence'

export type FlowCall = (verb: string, input: Record<string, unknown>) => Promise<unknown>
export type OpeningRoutineInput = {
  call: FlowCall
  instrumentCode: string
  name: string
  initialRevision?: number
  laneTimeoutMs?: number
  pollMs?: number
  onStep?: (step: FlowStep) => void
}
type FlowContext = {
  workspaceId?: string
  containerId?: string
  panelIds: string[]
  revision: number
  steps: FlowStep[]
  evidence?: RunEvidence
  capturedSnapshot?: L0State
  error?: string
}
type StepResult = {
  step: FlowStep
  update: Partial<FlowContext>
  error?: string
}

const verbs = [
  'workspace.create', 'workspace.switch', 'group.setSymbol', 'panel.open', 'panel.open',
  'panel.setGroup', 'panel.setGroup', 'state.snapshot', 'evidence.capture',
] as const
const assertions = [
  'workspace.list contains new workspace; panel types = template',
  'activeWorkspaceId = workspaceId',
  'groupQuotes.A = canonical instrument; members share group source',
  'new orderbook appended to container and active',
  'new tape appended to container and active',
  'orderbook.linkGroup = A',
  'tape.linkGroup = A',
  'feedConnection.lanes.dom.status in LIVE,FIXTURE',
  'session-signed snapshot hash matches; runEvidence appended',
] as const
const workspaceListSchema = l0StateSchema.shape.workspaces.element.pick({ id: true, name: true, templateId: true }).array()

async function readSnapshot(call: FlowCall, workspaceId?: string): Promise<L0State> {
  return l0StateSchema.parse(await call('state.snapshot', workspaceId ? { workspaceId } : {}))
}

async function performStep(
  input: OpeningRoutineInput, context: FlowContext, index: number, signal: AbortSignal,
): Promise<StepResult> {
  const verb = verbs[index]
  let revision = context.revision
  try {
    // 每步重新读取权威状态；context 中的 id 仅寻址，不是状态副本。
    const before = await readSnapshot(input.call, context.workspaceId)
    const workspaceId = context.workspaceId ?? before.activeWorkspaceId
    const previous = before.workspaces.find((workspace) => workspace.id === workspaceId)!
    const update: Partial<FlowContext> = {}
    let passed = false

    if (index === 7) {
      const deadline = Date.now() + (input.laneTimeoutMs ?? 10_000)
      let snapshot = await readSnapshot(input.call, workspaceId)
      while (!['LIVE', 'FIXTURE'].includes(snapshot.feedConnection.lanes?.dom?.status ?? 'EMPTY')) {
        const remaining = deadline - Date.now()
        if (remaining <= 0) throw new Error('dom lane timeout: expected LIVE or FIXTURE')
        await delay(Math.min(input.pollMs ?? 100, remaining), undefined, { signal })
        if (Date.now() >= deadline) throw new Error('dom lane timeout: expected LIVE or FIXTURE')
        snapshot = await readSnapshot(input.call, workspaceId)
      }
      passed = true
    } else if (index === 8) {
      const evidence = runEvidenceSchema.parse(await input.call(verb, { workspaceId, kind: 'snapshot' }))
      const ref = evidenceRefSchema.parse(JSON.parse(evidence.ref ?? 'null'))
      revision = ref.revision
      const after = await readSnapshot(input.call, workspaceId)
      const priorEvidence = before.runEvidence ?? []
      passed = verifyFlowEvidence(evidence, before) &&
        JSON.stringify(after.runEvidence) === JSON.stringify([...priorEvidence, evidence])
      if (passed) {
        update.evidence = evidence
        update.capturedSnapshot = before
      }
    } else {
      let args: Record<string, unknown>
      const template = WORKSPACE_TEMPLATES.find((entry) => entry.family === 'orderflow' &&
        ['orderbook', 'tape'].every((type) => entry.panels.some((panel) => panel.type === type)))
      let listedBefore: Pick<L0State['workspaces'][number], 'id'>[] = []
      if (index === 0) {
        if (!template) throw new Error('No orderflow template with orderbook and tape')
        listedBefore = workspaceListSchema.parse(await input.call('workspace.list', {}))
        args = { name: input.name, templateId: template.id }
      } else if (index === 1) {
        args = { workspaceId }
      } else if (index === 2) {
        args = { workspaceId, linkGroup: 'A', instrumentCode: input.instrumentCode }
      } else if (index === 3 || index === 4) {
        args = { workspaceId, containerId: context.containerId, panelType: index === 3 ? 'orderbook' : 'tape' }
      } else {
        args = { instanceId: context.panelIds[index - 5], linkGroup: 'A' }
      }
      const result = mutationOutput.parse(await input.call(verb, args))
      revision = result.revision
      // create 激活新工作区；其余步骤显式读取目标，不消费返回的 diff 来判定成功。
      const after = await readSnapshot(input.call, index === 0 ? undefined : workspaceId)
      const workspace = after.workspaces.find((entry) => entry.id === (index === 0 ? after.activeWorkspaceId : workspaceId))!
      if (index === 0) {
        const listedAfter = workspaceListSchema.parse(await input.call('workspace.list', {}))
        passed = !listedBefore.some((entry) => entry.id === workspace.id) &&
          listedAfter.some((entry) => entry.id === workspace.id && entry.name === input.name) &&
          workspace.templateId === template!.id &&
          JSON.stringify(workspace.panelInstances.map((panel) => panel.panelType).sort()) ===
            JSON.stringify(template!.panels.map((panel) => panel.type).sort()) && workspace.containers.length > 0
        update.workspaceId = workspace.id
        update.containerId = workspace.containers[0]?.id
      } else if (index === 1) {
        passed = after.activeWorkspaceId === workspaceId
      } else if (index === 2) {
        const expected = resolveInstrument(input.instrumentCode, verb)
        passed = JSON.stringify(workspace.groupQuotes.A) === JSON.stringify(expected) &&
          workspace.panelInstances.filter((panel) => panel.linkGroup === 'A').every((panel) => panel.pinnedInstrument == null)
      } else if (index === 3 || index === 4) {
        const added = workspace.panelInstances.filter((panel) => !previous.panelInstances.some((old) => old.id === panel.id))
        const container = workspace.containers.find((entry) => entry.id === context.containerId)
        const oldContainer = previous.containers.find((entry) => entry.id === context.containerId)
        const panel = added[0]
        passed = added.length === 1 && panel.panelType === args.panelType && panel.containerId === context.containerId &&
          container?.activeId === panel.id &&
          JSON.stringify(container.memberIds) === JSON.stringify([...(oldContainer?.memberIds ?? []), panel.id])
        if (passed) update.panelIds = [...context.panelIds, panel.id]
      } else {
        passed = workspace.panelInstances.find((panel) => panel.id === context.panelIds[index - 5])?.linkGroup === 'A'
      }
    }
    return {
      step: { verb, revision, assertion: assertions[index], passed }, update,
      ...(passed ? {} : { error: `Postcondition failed: ${verb}: ${assertions[index]}` }),
    }
  } catch (error) {
    return {
      step: { verb, revision, assertion: assertions[index], passed: false }, update: {},
      error: error instanceof Error ? error.message : String(error),
    }
  }
}

export function createOpeningRoutineMachine(input: OpeningRoutineInput) {
  if (!Number.isFinite(input.laneTimeoutMs ?? 10_000) || (input.laneTimeoutMs ?? 10_000) <= 0 ||
    !Number.isFinite(input.pollMs ?? 100) || (input.pollMs ?? 100) <= 0) {
    throw new Error('laneTimeoutMs and pollMs must be positive finite numbers')
  }
  const machine = setup({
    types: { context: {} as FlowContext },
    delays: { laneTimeout: input.laneTimeoutMs ?? 10_000 },
    actors: {
      step: fromPromise<StepResult, { context: FlowContext; index: number }>(
        ({ input: actorInput, signal }) => performStep(input, actorInput.context, actorInput.index, signal),
      ),
    },
  })
  const state = (index: number, target: string) => machine.createStateConfig({
    invoke: {
      src: 'step',
      input: ({ context }) => ({ context, index }),
      onDone: [
        {
          guard: ({ event }) => event.output.step.passed,
          target,
          actions: assign(({ context, event }) => {
            input.onStep?.(event.output.step)
            return { ...event.output.update, revision: event.output.step.revision, steps: [...context.steps, event.output.step] }
          }),
        },
        {
          target: 'failed',
          actions: assign(({ context, event }) => {
            input.onStep?.(event.output.step)
            return { error: event.output.error, steps: [...context.steps, event.output.step] }
          }),
        },
      ],
    },
  })
  return machine.createMachine({
    id: 'opening-routine',
    initial: 'creating',
    context: { panelIds: [], revision: input.initialRevision ?? 0, steps: [] },
    states: {
      creating: state(0, 'switching'),
      switching: state(1, 'settingSymbol'),
      settingSymbol: state(2, 'openingBook'),
      openingBook: state(3, 'openingTape'),
      openingTape: state(4, 'groupingBook'),
      groupingBook: state(5, 'groupingTape'),
      groupingTape: state(6, 'waitingLane'),
      waitingLane: {
        ...state(7, 'capturing'),
        after: {
          laneTimeout: {
            target: 'failed',
            actions: assign(({ context }) => {
              const step = { verb: verbs[7], revision: context.revision, assertion: assertions[7], passed: false }
              input.onStep?.(step)
              return { error: 'dom lane timeout: expected LIVE or FIXTURE', steps: [...context.steps, step] }
            }),
          },
        },
      },
      capturing: state(8, 'done'),
      done: { type: 'final' },
      failed: { type: 'final' },
    },
    output: ({ context }) => context,
  })
}

export async function runOpeningRoutine(input: OpeningRoutineInput) {
  const actor = createActor(createOpeningRoutineMachine(input))
  const finished = toPromise(actor)
  actor.start()
  try {
    await finished
    const snapshot = actor.getSnapshot()
    return { ...snapshot.context, status: snapshot.value === 'done' ? 'done' as const : 'failed' as const }
  } finally {
    actor.stop()
  }
}
