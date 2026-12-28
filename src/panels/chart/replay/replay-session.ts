// SPDX-License-Identifier: AGPL-3.0-only
import { t } from '@lingui/core/macro'
import { openSourceIds } from '../../../connections/connect/connection'
import {
  currentReplay,
  nextSession,
  playReplay,
  replaySpeed,
  replayStep,
  replayTime,
  setReplay,
  startReplay,
  stepReplay,
  type Replay,
  type ReplayPeer,
  type ReplaySave,
  type ReplayScope,
  type ReplayTemplate,
} from '../../../connections/sources/replay'
import { canReplaySource, sourceFor } from '../../../connections/sources/sources'
import { resolveSettings } from '../../kit/config'
import type { HostWorkspaces, PanelHost } from '../../kit/host'
import type { PanelContext, Settings } from '../../kit/types'
import { autoStep, autoStepAll, randomStart, replayBlocker, startAt, stepChoices } from './replay'
import {
  currentMode,
  DEFAULT_SPEED,
  enterReplayMode,
  patchMode,
  setMode,
  type ReplayMode,
} from '../../kit/replay/replay-mode'
import { currentInterval, intervalKey } from '../../kit/chart-interval'
import { intervalSettings, parseInterval, chooseInterval } from '../timeframe/timeframes'

// 回放的操作（#251）：进入、选起点、播放、前进一根、改速度与回放周期、跳回实时、退出与继续。界面（ReplayBar、工具条、快捷键）都调这里。
// 回放时钟（connections/replay.ts）是全局的，这里只是按图表的设置把它摆好；会话存进工作区走 ctx.dispatch 的 replaySession。

/** 这张图现在能不能进回放：没有品种、图型不支持、数据源不能回放时给原因。 */
export function replayProblem(ctx: PanelContext, connections: readonly string[]): string | null {
  const symbol = ctx.instance.symbol
  if (symbol === null) return t`没有图表数据`
  const source = sourceFor(symbol, connections)
  if (source === null) return t`数据源没连接`
  if (!source.replay && !canReplaySource(source)) return t`没有可回放的数据源`
  return replayBlocker(ctx.settings)
}

/** 全部图表时参与的图：同一个工作区里能回放的图表（含自己）的设置。 */
export function chartSettings(ctx: PanelContext, workspaces: HostWorkspaces): Settings[] {
  const workspace = workspaces.workspaces.find((item) => item.id === ctx.workspaceId)
  const others = (workspace?.layout.panes ?? [])
    .flatMap((pane) => pane.widgets)
    .filter((widget) => widget.kind === 'chart' && widget.id !== ctx.instance.id)
    .map((widget) => resolveSettings(ctx.spec, widget.config.settings))
    .filter((settings) => replayBlocker(settings) === null)
  return [ctx.settings, ...others]
}

/** 全部图表时参与回放的其他图表（同一个工作区里能回放的）现在的品种与周期。 */
export function replayPeers(ctx: PanelContext, workspaces: HostWorkspaces): ReplayPeer[] {
  const workspace = workspaces.workspaces.find((item) => item.id === ctx.workspaceId)
  return (workspace?.layout.panes ?? [])
    .flatMap((pane) => pane.widgets)
    .filter((widget) => widget.kind === 'chart' && widget.id !== ctx.instance.id && widget.symbol !== null)
    .flatMap((widget) => {
      const settings = resolveSettings(ctx.spec, widget.config.settings)
      if (replayBlocker(settings) !== null || widget.symbol === null) return []
      return [{ id: widget.id, symbol: widget.symbol, timeframe: intervalKey(currentInterval(settings)) }]
    })
}

/** 自动选择现在选哪个回放周期（单图用图表周期，全部图表用各图的最大公共周期）。 */
export const autoStepFor = (scope: ReplayScope, ctx: PanelContext, workspaces: HostWorkspaces): number =>
  scope === 'all' ? autoStepAll(chartSettings(ctx, workspaces)) : autoStep(ctx.settings)

/** 能选的回放周期：全部图表时是各图都能选的。 */
export const stepOptions = (scope: ReplayScope, ctx: PanelContext, workspaces: HostWorkspaces): number[] =>
  (scope === 'all' ? chartSettings(ctx, workspaces) : [ctx.settings])
    .map(stepChoices)
    .reduce((common, choices) => common.filter((step) => choices.includes(step)))

/** 模式里的回放周期换成毫秒。 */
export const stepFor = (mode: ReplayMode, ctx: PanelContext, host: PanelHost): number =>
  mode.step === 'auto' ? autoStepFor(mode.scope, ctx, host.store.get().workspace) : mode.step

/** 按下回放按钮：这张图进回放模式，先选起点。已经在回放模式里再按就是退出。 */
export function enterReplay(ctx: PanelContext): void {
  enterReplayMode(ctx.instance.id)
}

/** 退出回放要用到的那张图的几项：对话框里点「回到实时」时手里没有整个面板上下文。 */
export type ReplayOwner = Pick<PanelContext, 'instance' | 'settings' | 'dispatch'>

/** 回放当下的样子存成会话（退出时存进工作区）。 */
function saveOf(ctx: ReplayOwner, replay: Replay, mode: ReplayMode): ReplaySave | null {
  const symbol = ctx.instance.symbol
  if (symbol === null) return null
  return {
    scope: replay.scope,
    symbol,
    timeframe: intervalKey(currentInterval(ctx.settings)),
    start: replay.start,
    time: replayTime(replay, Date.now()),
    step: mode.step === 'auto' ? null : mode.step,
    speed: replay.speed,
    peers: replay.scope === 'all' ? mode.peers : [],
  }
}

/** 退出回放（控制条的 X，或再按一次回放按钮）：保存会话，之后可以继续；图回到实时。 */
export function exitReplay(ctx: ReplayOwner): void {
  const replay = currentReplay()
  const mode = currentMode()
  if (replay && mode && replay.owner === ctx.instance.id) {
    const session = saveOf(ctx, replay, mode)
    if (session) ctx.dispatch({ type: 'replaySession', session })
  }
  setReplay(null)
  setMode(null)
}

/**
 * 跳回实时：结束这段回放、图回到最新，不留会话（已经回到现在了，没有可继续的）。
 * 绑着回放账户的话先结束这次回放交易（挂单全撤、记下结束时刻、有过交易就弹出结果），再停回放；退出（exitReplay）只是暂停，之后能继续。
 */
export function jumpToRealtime(ctx: PanelContext, host: PanelHost): void {
  const account = host.execution.replayAccount()
  if (account) void host.execution.finishReplayAccount(account.id)
  if (currentReplay()?.owner === ctx.instance.id) ctx.dispatch({ type: 'replaySession', session: null })
  setReplay(null)
  setMode(null)
}

/** 从 start 开始一段新回放（选好起点后）：暂停着，自己按播放。 */
export function beginReplay(ctx: PanelContext, host: PanelHost, start: number): void {
  const mode = currentMode()
  if (!mode || mode.owner !== ctx.instance.id) return
  setReplay(
    startReplay(
      {
        session: nextSession(),
        scope: mode.scope,
        owner: mode.owner,
        start,
        step: stepFor(mode, ctx, host),
        speed: mode.speed,
      },
      Date.now(),
    ),
  )
  patchMode({ pick: false })
  // 新开了一段，旧的会话作废。
  ctx.dispatch({ type: 'replaySession', session: null })
}

/** 控制条上「重选起点」：回到点 K 线选起点的样子（回放留着，选好了换一段新的）。 */
export const pickAgain = (): void => patchMode({ pick: true })

/** 取消选起点（回放还在时回到回放的样子；没有回放就退出模式）。 */
export function cancelPick(): void {
  if (currentReplay()) patchMode({ pick: false })
  else setMode(null)
}

/** 日期（含第一个可用日）→ 起点；失败给原因。 */
export function startFromDate(ctx: PanelContext, host: PanelHost, time: number, now = Date.now()): string | null {
  const symbol = ctx.instance.symbol
  const source = symbol ? sourceFor(symbol, openSourceIds(host.store.get().prefs.connections), ctx.instance.id) : null
  if (!source) return t`数据源没连接`
  const start = startAt(ctx.settings, time, source.firstTime, now)
  if (start === null) return t`要早于最新一根 K 线`
  beginReplay(ctx, host, start)
  return null
}

/** 随机 K 线：最早有数据的时刻到最新一根之间随机一根（random 方便测试固定）。 */
export function startRandom(ctx: PanelContext, host: PanelHost, random = Math.random(), now = Date.now()): void {
  const symbol = ctx.instance.symbol
  const source = symbol ? sourceFor(symbol, openSourceIds(host.store.get().prefs.connections), ctx.instance.id) : null
  if (!source) return
  const start = randomStart(ctx.settings, source.firstTime, now, random)
  if (start !== null) beginReplay(ctx, host, start)
}

/** 播放 / 暂停。 */
export function togglePlay(): void {
  const replay = currentReplay()
  if (replay) setReplay(playReplay(replay, !replay.playing, Date.now()))
}

/** 前进一根（一个回放周期）。 */
export function stepForward(): void {
  const replay = currentReplay()
  if (replay) setReplay(stepReplay(replay, Date.now()))
}

export function chooseSpeed(speed: number): void {
  patchMode({ speed })
  const replay = currentReplay()
  if (replay) setReplay(replaySpeed(replay, speed, Date.now()))
}

/** 选回放周期（'auto' 是自动选择）。 */
export function chooseStep(choice: 'auto' | number, ctx: PanelContext, host: PanelHost): void {
  const mode = currentMode()
  if (!mode) return
  patchMode({ step: choice })
  const replay = currentReplay()
  if (replay) setReplay(replayStep(replay, stepFor({ ...mode, step: choice }, ctx, host), Date.now()))
}

/** 单图 / 全部图表。换范围时回放照旧（同一段），别的图跟不跟随之变。自动选择的回放周期按新范围重算。 */
export function chooseScope(scope: ReplayScope, ctx: PanelContext, host: PanelHost): void {
  const mode = currentMode()
  if (!mode || mode.scope === scope) return
  patchMode({ scope })
  const replay = currentReplay()
  if (replay) {
    const step = stepFor({ ...mode, scope }, ctx, host)
    setReplay({ ...replayStep(replay, step, Date.now()), scope })
  }
}

/** 继续存下的会话：品种与周期换回当时的，回放时刻回到当时看到的最后一根，暂停着；接上上次的回放交易。 */
export function continueReplay(ctx: PanelContext, host: PanelHost, save: ReplaySave): void {
  restoreReplay(ctx, host, save)
  resumeTrading(host, save)
}

/** 现在这段回放存成模板（名字由用户起）：记范围、品种、周期、起点、回放周期与速度，不记看到哪一根。 */
export function templateOf(ctx: PanelContext, name: string): ReplayTemplate | null {
  const replay = currentReplay()
  const mode = currentMode()
  if (!replay || !mode || replay.owner !== ctx.instance.id) return null
  const save = saveOf(ctx, replay, mode)
  if (!save) return null
  return {
    name,
    scope: save.scope,
    symbol: save.symbol,
    timeframe: save.timeframe,
    start: save.start,
    step: save.step,
    speed: save.speed,
    peers: save.peers,
  }
}

/**
 * 图上一根柱存成模板（右键「存成回放模板…」，照 ATAS 的 Add replay template）：单图、这张图的品种与周期、自动选择的回放周期、
 * 速度 ×1，起点是那根柱（早于最早数据的从第一根开始）。起点不早于最新一根、数据源没连接时回 null。
 */
export function templateAt(
  ctx: PanelContext,
  host: PanelHost,
  name: string,
  time: number,
  now = Date.now(),
): ReplayTemplate | null {
  const symbol = ctx.instance.symbol
  const source = symbol ? sourceFor(symbol, openSourceIds(host.store.get().prefs.connections), ctx.instance.id) : null
  if (!symbol || !source) return null
  const start = startAt(ctx.settings, time, source.firstTime, now)
  if (start === null) return null
  return {
    name,
    scope: 'single',
    symbol,
    timeframe: intervalKey(currentInterval(ctx.settings)),
    start,
    step: null,
    speed: DEFAULT_SPEED,
    peers: [],
  }
}

/**
 * 从模板开一段新回放：品种、周期、范围、回放周期与速度换成模板的，从起点开始，暂停着。
 * 不接旧的回放交易（是新的一段）；正在回放时开模板，原来那段的回放账户照「重选起点」一样变成暂停着的。
 */
export const startTemplate = (ctx: PanelContext, host: PanelHost, template: ReplayTemplate): void =>
  restoreReplay(ctx, host, { ...template, time: template.start })

function restoreReplay(ctx: PanelContext, host: PanelHost, save: ReplaySave): void {
  if (ctx.instance.symbol !== save.symbol) ctx.dispatch({ type: 'symbol', symbol: save.symbol })
  const interval = parseInterval(save.timeframe)
  if (interval && intervalKey(currentInterval(ctx.settings)) !== save.timeframe) chooseInterval(ctx, interval)
  const mode: ReplayMode = {
    owner: ctx.instance.id,
    scope: save.scope,
    step: save.step ?? 'auto',
    speed: save.speed,
    pick: false,
    peers: save.peers,
  }
  // 全部图表时每张参与的图都回到当时的品种与周期（图已经不在了就跳过），先于算自动选择的回放周期。
  const workspace = host.store.get().workspace.workspaces.find((item) => item.id === ctx.workspaceId)
  const widgets = (workspace?.layout.panes ?? []).flatMap((pane) => pane.widgets)
  for (const peer of save.peers) {
    const widget = widgets.find((item) => item.id === peer.id && item.kind === 'chart')
    if (!widget || peer.id === ctx.instance.id) continue
    if (widget.symbol !== peer.symbol) host.panelAction(peer.id, { type: 'symbol', symbol: peer.symbol })
    const interval = parseInterval(peer.timeframe)
    if (interval)
      for (const [key, value] of intervalSettings(interval)) host.panelAction(peer.id, { type: 'set', key, value })
  }
  setMode(mode)
  setReplay(
    startReplay(
      {
        session: nextSession(),
        scope: mode.scope,
        owner: mode.owner,
        start: save.start,
        time: save.time,
        step: stepFor(mode, ctx, host),
        speed: mode.speed,
      },
      Date.now(),
    ),
  )
  ctx.dispatch({ type: 'replaySession', session: null })
}

/**
 * 继续回放时顺带接上上次的回放交易：同一个品种、同一个起点、记到的最后一刻不晚于现在的暂停账户，接上账户与挂单。
 * 对不上（起点不同、已经走过头）就不接，用户在回放交易面板里自己选（那里列着全部暂停的账户）。
 */
function resumeTrading(host: PanelHost, save: ReplaySave): void {
  const match = host.execution
    .pausedReplayAccounts()
    .find(
      (account) =>
        account.replay?.instrument === save.symbol &&
        account.replay.start === save.start &&
        account.replay.lastTime <= save.time,
    )
  if (match) void host.execution.resumeReplayAccount(match.id)
}
