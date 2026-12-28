// SPDX-License-Identifier: AGPL-3.0-only
import { textOf } from '../i18n/text'
import { t } from '@lingui/core/macro'
import type { LocalServiceState } from '../connections/service/local-service'
import type { ServiceLinkState } from '../connections/service/service-link'
import type { LedState } from '../ui/Led'
import type { PondMood } from '../ui/koi-pond/KoiPond'
import { recentWorkspaces, type ConsoleWorkspace, type WorkspaceState } from '../workspace/model'

// 开屏页（#1350，规格 #1328）：本机服务状态 → 面板上写什么、有什么动作、锦鲤池演哪一出。纯函数，不碰 React 与 DOM，单测直接测。
// 状态取 useLocalService() 与行情链路，不另造；「浏览器没登记」靠连接层给的 unregistered 标记认，不靠解析 message 字符串。
// 参照（2026-10-27 读，规格里的表）：ATAS 授权窗口（选启动工作区）、Quantower 连接管理器（状态灯 + 延迟读数）。

export type GateKind = 'checking' | 'connected' | 'disconnected' | 'unregistered' | 'absent' | 'incompatible'

export type GateView = {
  kind: GateKind
  /** 锦鲤池演的状态：断开沉底聚拢；未登记、没有服务、版本不符都不是故障，平常游。 */
  mood: PondMood
  led: LedState
  /** 状态灯旁的一句话，也是灯的读屏文字。 */
  title: string
  /** 一两句补充：断开的原因、怎么修。 */
  detail: string | null
  /** 修复办法里要敲的话；没有就是 null。 */
  command: string | null
  /** 给不给「重试」。 */
  retry: boolean
  /** 连上了才有的两格读数：地址与延迟；没连上是 null（空态，不画假数据，决策记录 0005）。 */
  readout: { address: string; latencyMs: number | null } | null
}

/** 回车进入工作区在任何状态下都可以：没有本机服务时界面照样能进，只是没有数据源（决策记录 0005）。 */
export const ENTER_KEY = 'Enter'

/** http://127.0.0.1:7731 → 127.0.0.1:7731。 */
export const addressOf = (url: string): string => url.replace(/^https?:\/\//, '').replace(/\/+$/, '')

export function describeGate(service: LocalServiceState, link: ServiceLinkState, endpointUrl: string | null): GateView {
  const none = { command: null, retry: false, readout: null, detail: null } as const
  switch (service.status) {
    case 'checking':
      return { ...none, kind: 'checking', mood: 'checking', led: 'on', title: t`正在找本机服务` }
    case 'absent':
      return {
        ...none,
        kind: 'absent',
        mood: 'absent',
        led: 'off',
        title: t`没有本机服务`,
        detail: t`下载并启动 KATANA 本机服务后，这里会自动连上。没有它也能进工作台，只是没有行情。`,
      }
    case 'disconnected':
      if (service.unregistered)
        return {
          ...none,
          kind: 'unregistered',
          mood: 'unregistered',
          led: 'warn',
          title: t`这个浏览器还没登记`,
          detail: t`再运行一次 KATANA 程序，它会打开一个新的登录链接（终端里也打印了），用那个链接再开一次。`,
          command: 'katana-console',
        }
      return {
        ...none,
        kind: 'disconnected',
        mood: 'disconnected',
        led: service.wasConnected ? 'danger' : 'warn',
        title: service.wasConnected ? t`本机服务断了` : t`连不上本机服务`,
        detail: textOf(service.message),
        command: 'katana-console',
        retry: true,
      }
    case 'connected': {
      const readout = {
        address: endpointUrl === null ? '' : addressOf(endpointUrl),
        latencyMs: service.latencyMs,
      }
      // 本机服务连上了，但行情通道说版本对不上：界面和服务要更新到同一版，不是故障，鱼照常游。
      if (link.status === 'incompatible')
        return {
          ...none,
          kind: 'incompatible',
          mood: 'absent',
          led: 'danger',
          title: t`服务和界面的版本对不上`,
          detail: textOf(link.message),
          readout,
        }
      return { ...none, kind: 'connected', mood: 'connected', led: 'ok', title: t`已连接本机服务`, readout }
    }
  }
}

/** 开屏页工作区列表的一行（#1351）：taken 是被别的窗口占着（窗口锁，决策记录 0028）。 */
export type GateWorkspace = { workspace: ConsoleWorkspace; taken: boolean }

/**
 * 开屏页列哪些工作区、什么顺序（#1351）：全部列出，最近用过的在最上，跟「直接打开该进哪个」（freeWorkspaceId）同一个口径
 * （model.ts 的 recentWorkspaces）。被别的窗口占着的照样列、标出来，选它回车照旧走「已在另一个窗口打开」。
 */
export const gateWorkspaces = (
  state: Pick<WorkspaceState, 'activeWorkspaceId' | 'workspaces'>,
  taken: ReadonlySet<string>,
): GateWorkspace[] => recentWorkspaces(state).map((workspace) => ({ workspace, taken: taken.has(workspace.id) }))

/** 默认选中哪个：最近一个没被占着的；全被占着是 null（回车照旧走 freeWorkspaceId，新建一个）。 */
export const defaultGateWorkspace = (rows: readonly GateWorkspace[]): string | null =>
  rows.find((row) => !row.taken)?.workspace.id ?? null

/**
 * 眼下选中的：用户用方向键或鼠标挑过、而且还在列表里的那个；没挑过（或挑的那个没了）就是默认的。
 * 挑过的被别的窗口占了也照旧选着，回车时由工作区页说「已在另一个窗口打开」。
 */
export const selectedGateWorkspace = (rows: readonly GateWorkspace[], picked: string | null): string | null =>
  picked !== null && rows.some((row) => row.workspace.id === picked) ? picked : defaultGateWorkspace(rows)

/** 方向键移一行：step 是 1（下）或 -1（上），到头停住不绕回；什么都没选时下键选第一行、上键选最后一行。 */
export function moveGateSelection(rows: readonly GateWorkspace[], current: string | null, step: 1 | -1): string | null {
  if (rows.length === 0) return null
  const index = rows.findIndex((row) => row.workspace.id === current)
  if (index === -1) return rows[step === 1 ? 0 : rows.length - 1].workspace.id
  return rows[Math.min(rows.length - 1, Math.max(0, index + step))].workspace.id
}

/**
 * 开屏页的去向（#2353，规格 #2351 M-A；审查 #2359 补了「读不回来不等于没事」与「进不去要退回来」）：
 * - wait：还在问（服务没答，或服务答了、交班要用的数还没读回来也没超预算）；只显示一小块「正在……」，不给回车，免得没看清就进了。
 * - enter：服务正常、三类数都读到了、而且都是空的，不拦人，直接进上次的工作区。
 * - handover：服务正常，有事、或者有一类没读到（读不到不能当没事），正中面板换成交班清单；进工作区失败也退回这里，露出按钮。
 * - diagnose：服务没连上 / 没有 / 没登记 / 版本不对，保持原来的连接诊断。
 * ready：交班要用的数读回来了、或等够了（handover-model.ts 的 HANDOVER_BUDGET_MS）；allKnown：三类都读到了；enterFailed：自动进工作区没成。
 */
export type GateStage = 'wait' | 'enter' | 'handover' | 'diagnose'

export function gateStage(input: {
  kind: GateKind
  ready: boolean
  hasNews: boolean
  allKnown: boolean
  enterFailed: boolean
}): GateStage {
  const { kind, ready, hasNews, allKnown, enterFailed } = input
  if (kind === 'checking') return 'wait'
  if (kind !== 'connected') return 'diagnose'
  if (enterFailed) return 'handover'
  if (!ready) return 'wait'
  return hasNews || !allKnown ? 'handover' : 'enter'
}

export type EnterOutcome = { ok: true } | { ok: false; message: string }

/**
 * 进工作区的闸（审查 #2359）：同一时刻只让一次进入在路上；真的开始了才调 start（点清单里的「待确认」要请顶栏开对话框，
 * 因 busy 没开始的那次不该留下请求）。进入抛错（路由、挑工作区失败）不往外抛，回结果，由页面退回交班或诊断并露出按钮。
 * 没开始（正忙）回 null。
 */
export function createEnterGuard() {
  let busy = false
  return async (enter: () => void | Promise<void>, start?: () => void): Promise<EnterOutcome | null> => {
    if (busy) return null
    busy = true
    try {
      start?.()
      await enter()
      return { ok: true }
    } catch (error) {
      return { ok: false, message: error instanceof Error ? error.message : String(error) }
    } finally {
      busy = false
    }
  }
}
