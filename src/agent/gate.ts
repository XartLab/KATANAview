// SPDX-License-Identifier: AGPL-3.0-only
import {
  agentKey,
  checkIdentity,
  decide,
  type AgentIdentity,
  type Resource,
} from '../connections/agent/agent-permissions'
import { deniedMessage } from '../connections/agent/agent-protocol'
import { log } from '../logging/log'
import type { ActionResult } from '../panels/kit/types'
import type { ConsoleController } from '../workspace/store'
import { scriptRunRecord, type ScriptContext } from './script-ops'
import {
  describeEntry,
  OPS,
  type AgentLogEntry,
  type AgentLogTarget,
  type OpContext,
  type OwnSpec,
  type ReadSpec,
  type Spec,
  type SpecTree,
  type WriteSpec,
} from './ops'

// 唯一的关口（决策记录 0018）：Agent 对应用的每一次读写都经 guard。它做的事：
// 1. 现读这个 Agent 的授权（每次调用都读，收回、改范围从下一次调用起生效）；
// 2. 判权限：碰到的资源取最严的一档，超出上限压到上限，工作区不在范围里拒绝（connections/agent-permissions.ts 的 decide）；
// 3. 拒绝：读抛 AgentDenied，写返回 { ok: false, code: 'denied' }，都留一条警告日志；
//    「先问」：改当前工作区的面板先试穿（决策记录 0037：画出来、不进存档，人接受才存，还原回原样）；
//    别的进待确认队列（订单、台账补录用自己的待确认），人在界面里接受后才执行；允许：执行；
// 4. 执行和被拒、被排队都记一条来源 agent 的日志。
// 5. 读过外部内容（#713）：读到 trust 为 external 的（新闻等，ops.ts 的 ReadTrust）就记下来，这个 Agent 之后的改动（到刷新页面为止）不管权限设成什么，
//    一律按「先问」走（改面板试穿，别的进待确认），卡片和试穿条上写出读过哪些。拒绝照旧是拒绝。
// 控制器的写入口只出现在 ops.ts 的 run 里，只有这里调 run。

// 标记记多久（#713）：按 Agent（kind:name）记，刷新页面才清。不按对话轮次、不按 session：
// - KATANA 这边没有轮次。对话的轮次（OpenAlice 的「两句用户的话之间算一轮」，panels/alice-session/chat-items.ts）只在 Agent 那边，
//   经 window.katana 的调用不带它，也没有请求编号。
// - session 是 Agent 自报的：注入的文字只要让 Agent 换个 session 重连就能清掉标记，而授权档按 kind:name 原样还在，正好是要防的绕法。
//   换名字绕不过去：新名字的写权限默认全拒。
// - 按句柄（一次 connect）更不行：照文档在页面里跑脚本的 Agent 常常每段脚本都重新 connect。
// 所以宁可多问。标记只在内存里，跟着控制器走（同一页面里重连的句柄共用）。等 Agent 经本机服务的 MCP（#451）来、请求里带由 KATANA 认的轮次时再细分。
const readsOf = new WeakMap<ConsoleController, Map<string, Set<string>>>()

// 不淘汰：淘汰掉的 Agent 重连就回到直接写（Codex 在 #1268 指出）。只给登记成功的 Agent 建（登记有上限 MAX_AGENTS，
// 删掉登记要人在「连接」里点），所以条数受人控制。
function readsFor(controller: ConsoleController, agent: string): Set<string> {
  let agents = readsOf.get(controller)
  if (!agents) readsOf.set(controller, (agents = new Map()))
  let read = agents.get(agent)
  if (!read) agents.set(agent, (read = new Set()))
  return read
}

/** 追加在给 Agent 的回话里：为什么这次没有直接做。 */
// oxlint-disable-next-line katana-i18n/no-cjk-literal -- 给 Agent 的回话（协议文字），不随界面语言变
const FORCED = '（读过外部内容，刷新页面以前改动一律先问）'
// oxlint-disable-next-line katana-i18n/no-cjk-literal -- 同上：给 Agent 的回话（协议文字）
const UNATTENDED = '（无人值守的运行，改动一律先问）'

/** 读被拒。写被拒返回 Refused，读没有地方放这个结果，所以抛。 */
export class AgentDenied extends Error {
  readonly code = 'denied'
}

/** 写被拒，或排不进待确认队列。 */
export type Refused = { ok: false; code: 'denied' | 'queue-full'; message: string }
/** 「先问」：已经进了待确认，等人接受；之后用 pending() 看结果。 */
export type Queued = { ok: true; status: 'pending'; id: string; message: string }
/** 「先问」档下改面板：已经画在工作台上试穿，人接受才进存档（决策记录 0037）。 */
export type Tried = { ok: true; status: 'trial'; message: string; widgetId?: string; ids?: string[] }

export type AgentHandle<T extends SpecTree = typeof OPS> = {
  [K in keyof T]: T[K] extends ReadSpec<infer A extends unknown[], infer R>
    ? (...args: A) => R
    : T[K] extends OwnSpec<infer A extends unknown[], infer R>
      ? (...args: A) => R
      : T[K] extends WriteSpec<infer A extends unknown[], infer R>
        ? (...args: A) => R | Refused | Queued | (T[K] extends { resource: 'panels' } ? Tried : never)
        : T[K] extends SpecTree
          ? AgentHandle<T[K]>
          : never
}

export type ConnectedAgent = AgentHandle & {
  /** 谁在用这个句柄（授权用 key）。 */
  readonly identity: Readonly<AgentIdentity & { key: string }>
}

const isSpec = (value: Spec | SpecTree): value is Spec => typeof (value as Spec).kind === 'string'

const outcome = (result: { ok: boolean; message?: string; id?: string }): ActionResult =>
  result.ok
    ? { ok: true, ...(result.message ? { message: result.message } : {}), ...(result.id ? { id: result.id } : {}) }
    : { ok: false, message: result.message ?? '' }

export function createGate(controller: ConsoleController) {
  /** unattended：无人值守的运行（#1915 第五刀）：「允许」压成「先问」，运行结束前什么都不生效，人在待确认里接受才生效；只会更严，不会放宽。 */
  function connect(raw: unknown, options: { unattended?: boolean } = {}): ConnectedAgent {
    const checked = checkIdentity(raw)
    if (typeof checked === 'string') throw new TypeError(checked)
    const identity: AgentIdentity = checked
    const key = agentKey(identity)
    const since = log.lastId()
    if (!controller.registerAgent(identity)) throw new Error('已登记的 Agent 太多了，先在「连接」里删掉不用的')
    // 这个 Agent 读过的外部来源：同一个 kind:name 的句柄共用一份，换 session 不清。
    const externalRead = readsFor(controller, key)

    const record = (target: AgentLogTarget, result: ActionResult, extra: { approved?: true; trial?: true } = {}) => {
      const entry = {
        at: new Date().toISOString(),
        source: 'agent',
        agent: key,
        ...(identity.session ? { session: identity.session } : {}),
        ...extra,
        ...target,
        result,
      } as AgentLogEntry
      const level = 'queued' in entry ? 'info' : result.ok ? 'info' : 'warn'
      log.write(level, 'agent', describeEntry(entry, identity.name), entry)
    }

    function guard(name: string, spec: Spec, args: unknown[]): unknown {
      // 每次现读：别的标签页、设置里刚改的也算数；没登记（被删了）按默认档。
      const grant = controller.agentGrant(key)
      const ctx: ScriptContext = {
        controller,
        agent: key,
        since,
        visible: (workspaceId) => !grant || grant.scope === 'all' || grant.scope.includes(workspaceId),
      }
      if (spec === OPS.scripts.run)
        ctx.recordScriptRun = async (note) => (await guard(name, scriptRunRecord, [note])) as ActionResult
      const run = spec.run as (ctx: OpContext, ...args: unknown[]) => unknown
      if (spec.kind === 'own') return run(ctx, ...args)

      const writeSpec = spec.kind === 'write' ? (spec as WriteSpec<unknown[], unknown>) : null
      const target = writeSpec?.target?.(controller, ...args) ?? {}
      const resource: Resource = spec.resource
      const decision = decide(grant, { resources: [resource, ...(writeSpec?.requires ?? [])], ...target })
      if (decision.level === 'deny') {
        const message = deniedMessage(decision, identity.name)
        record(
          {
            denied: true,
            op: name,
            action: { type: name },
            resource: decision.resource,
            reason: decision.reason || 'resource',
          },
          { ok: false, message },
        )
        if (!writeSpec) throw new AgentDenied(message)
        return { ok: false, code: 'denied', message } satisfies Refused
      }
      if (!writeSpec) {
        const readSpec = spec as ReadSpec<unknown[], unknown>
        const trust = typeof readSpec.trust === 'function' ? readSpec.trust(ctx, ...args) : readSpec.trust
        // 调用就记，不等取到：结果可能是异步的，取没取到都不让它再直接改。
        if (trust.trust === 'external') {
          for (const source of trust.sources) externalRead.add(source)
        }
        return run(ctx, ...args)
      }
      const external = externalRead.size > 0 ? [...externalRead] : undefined
      const level = (external || options.unattended) && decision.level === 'allow' ? 'ask' : decision.level
      const why = `${external ? FORCED : ''}${options.unattended ? UNATTENDED : ''}`

      // 执行时同步抛错也当成没执行成交回去，下面每条路（试穿、待确认、直接执行）都照常记日志，异常不漏给 Agent（PR #2298 审查）。
      const execute = (): { ok: boolean; message?: string; id?: string } => {
        try {
          return run(ctx, ...args) as { ok: boolean; message?: string; id?: string }
        } catch (error) {
          return { ok: false, message: error instanceof Error ? error.message : String(error) }
        }
      }
      if (level === 'ask') {
        const only = target.workspaces?.length === 1 && !target.crossWorkspace ? target.workspaces[0] : null
        if (resource === 'panels' && only) {
          const tried = controller.tryOn(
            { agent: key, agentName: identity.name, workspaceId: only, ...(external ? { external } : {}) },
            () => execute() as ActionResult & { widgetId?: string; ids?: string[] },
            writeSpec.mark?.(...args),
          )
          if (tried) {
            record(writeSpec.entry(...args), outcome(tried), { trial: true })
            if (!tried.ok) return tried
            return {
              ...tried,
              ok: true,
              status: 'trial',
              // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 给 Agent 的回话（协议文字），不随界面语言变
              message: `已经画在工作台上试穿，人点「接受」才存进工作区，点「还原」就回到原样${why}`,
            } satisfies Tried
          }
        }
        const queued = writeSpec.queue?.(controller, ...args) ?? null
        if (queued) {
          const submitted = controller.proposals.submit({
            agent: key,
            ...(identity.session ? { session: identity.session } : {}),
            resource,
            op: name,
            summary: queued.summary,
            detail: args,
            note: queued.note,
            ...(external ? { external } : {}),
            run: () => {
              const result = execute()
              const settle = (settled: { ok: boolean; message?: string; id?: string }) => {
                record(writeSpec.entry(...args), outcome(settled), { approved: true })
                return outcome(settled)
              }
              // 切工作区要先拿到锁，run 返回 Promise；结果到了再记日志（同下面直接执行的那条路）。
              // 执行出错（Promise 被拒）也记一条「接受了、没执行成」，再把原因交回待确认（PR #2298 审查）。
              return result instanceof Promise
                ? result.then(settle, (error: unknown) =>
                    settle({ ok: false, message: error instanceof Error ? error.message : String(error) }),
                  )
                : settle(result)
            },
          })
          if (!submitted.ok) {
            record(
              { denied: true, op: name, action: { type: name }, resource, reason: 'queue-full' },
              { ok: false, message: submitted.message },
            )
            return { ok: false, code: 'queue-full', message: submitted.message } satisfies Refused
          }
          ctx.proposalId = submitted.id
          writeSpec.onQueued?.(ctx, submitted.id)
          record({ queued: true, op: name, id: submitted.id, action: { type: name } }, { ok: true })
          return {
            ok: true,
            status: 'pending',
            id: submitted.id,
            // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 给 Agent 的回话（协议文字），不随界面语言变
            message: `已提交，等人在界面里确认后才会执行；用 pending() 看结果${why}`,
          } satisfies Queued
        }
      }
      const result = execute()
      // 下单提交是发给本机服务的命令（决策记录 0029），run 返回 Promise；回执到了再记日志。
      // 执行出错（Promise 被拒）跟先问那条一样：记一条没执行成，回给 Agent 一个结果，不把拒绝漏出去。
      if (result instanceof Promise) {
        const settle = (settled: { ok: boolean; message?: string; id?: string }) => {
          record(writeSpec.entry(...args), outcome(settled))
          return settled
        }
        return result.then(settle, (error: unknown) =>
          settle({ ok: false, message: error instanceof Error ? error.message : String(error) }),
        )
      }
      record(writeSpec.entry(...args), outcome(result))
      return result
    }

    function build(tree: SpecTree, path: string[]): Record<string, unknown> {
      const out: Record<string, unknown> = {}
      for (const [name, node] of Object.entries(tree)) {
        out[name] = isSpec(node)
          ? (...args: unknown[]) => guard([...path, name].join('.'), node, args)
          : build(node, [...path, name])
      }
      return out
    }

    return Object.assign(build(OPS, []), { identity: Object.freeze({ ...identity, key }) }) as ConnectedAgent
  }

  return { connect }
}
