// SPDX-License-Identifier: AGPL-3.0-only
import { textOf } from '../../../i18n/text'
import { msg } from '@lingui/core/macro'
import { Trans, useLingui } from '@lingui/react/macro'
import { useSelector } from '@tanstack/react-store'
import { Bookmark, CalendarDays, Dices, FastForward, Pause, Play, Scissors, SkipForward, X } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { useReplay } from '../../../connections/sources/data-sources'
import { caughtUp, replayFollows, replayStep, replayTime, setReplay } from '../../../connections/sources/replay'
import { hotkeyText } from '../../../hotkeys/match'
import { Button } from '../../../ui/Button'
import { IconButton } from '../../../ui/IconButton'
import { Lcd } from '../../../ui/Lcd'
import { Led } from '../../../ui/Led'
import { Segmented } from '../../../ui/Segmented'
import { Select } from '../../../ui/Select'
import { useRovingToolbar } from '@katana-ui/react/blocks'
import { EstimateBadge } from '../../kit/EstimateBadge'
import { usePanelHost } from '../../kit/host'
import type { PanelContext } from '../../kit/types'
import { zoneShort } from '../../../time/zone'
import { useChartZone } from '../../kit/drawing/chart-zone'
import { clockText, fitSpeed, speedChoices, speedText, stepLabel } from './replay'
import { patchMode, useReplayMode, type ReplayMode } from '../../kit/replay/replay-mode'
import {
  autoStepFor,
  replayPeers,
  cancelPick,
  chooseScope,
  chooseSpeed,
  chooseStep,
  continueReplay,
  exitReplay,
  jumpToRealtime,
  pickAgain,
  startRandom,
  stepForward,
  stepOptions,
  togglePlay,
} from './replay-session'
import { REPLAY_SPEEDS } from '../../../connections/sources/replay'

// 回放控制条（#251，照 TradingView 图表底部的回放控制条，2026-10-11 读自帮助中心 support/solutions/43000712747）：
// 选起点（点一根 K 线、选日期、随机 K 线）；回放中有播放 / 暂停、前进一根、速度、回放周期、跳回实时、关闭。
// 另有 TradingView 在多图布局里的「单图 / 全部图表」范围选择。只在发起回放的那张图上出现。
// 「模板」存下这段回放、或从存过的模板从头开始（ReplayTemplatesDialog）。
// 这一段的回放交易按 K 线估算时，回放时刻旁标「按 K 线估算」（#394，决策记录 0032）。

const SCOPES = [
  ['single', msg`单图`],
  ['all', msg`全部图表`],
] as const

export function ReplayBar({ ctx }: { ctx: PanelContext }) {
  const mode = useReplayMode()
  return mode && mode.owner === ctx.instance.id ? <Bar ctx={ctx} mode={mode} /> : null
}

function Bar({ ctx, mode }: { ctx: PanelContext; mode: ReplayMode }) {
  const { t } = useLingui()
  const host = usePanelHost()
  const replay = useReplay()
  const mine = replayFollows(replay, ctx.instance.id) ? replay : null
  // 读数的时区照这张图时间轴实际用的那个（跟随全局 / 交易所 / UTC / 本地），回放交易面板里的时刻也是（replay-trading/replay-zone.ts）
  const zone = useChartZone(ctx)
  // 回放时刻每秒走好几步，读数每 250ms 刷一次。
  const [now, setNow] = useState(() => Date.now())
  const barRef = useRef<HTMLDivElement>(null)
  const roving = useRovingToolbar(barRef)
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 250)
    return () => clearInterval(timer)
  }, [])
  const saved = useSelector(
    host.store,
    (state) => state.workspace.workspaces.find((item) => item.id === ctx.workspaceId)?.replay ?? null,
  )
  // 自动选择的回放周期（单图用图表周期，全部图表用各图的最大公共周期）与能选的周期，跟着图表的周期、别的图的变化走。
  const auto = useSelector(host.store, (state) => autoStepFor(mode.scope, ctx, state.workspace))
  const choices = useSelector(host.store, (state) => stepOptions(mode.scope, ctx, state.workspace).join(','))
  // 其他参与图表的品种与周期（退出存会话时用）：全部图表时才记。
  const peersKey = useSelector(host.store, (state) =>
    mode.scope === 'all' ? JSON.stringify(replayPeers(ctx, state.workspace)) : '[]',
  )
  useEffect(() => {
    patchMode({ peers: JSON.parse(peersKey) })
  }, [peersKey])
  const choiceList = choices === '' ? [] : choices.split(',').map(Number)
  const explicit = mode.step === 'auto' ? null : mode.step
  const invalid = explicit !== null && !choiceList.includes(explicit)
  // 图表周期变了：自动选择的回放周期跟着变；手选的周期不再合法（大于新的图表周期）时退回自动选择。
  useEffect(() => {
    if (invalid) chooseStep('auto', ctx, host)
    else if (replay && mode.step === 'auto' && replay.step !== auto) setReplay(replayStep(replay, auto, Date.now()))
  }, [invalid, replay, mode.step, auto, ctx, host])

  // ×100 以上只给秒级的回放周期：周期换大了，速度退到还能选的最快一档（replay.ts 的 speedChoices）。
  const fitted = mine ? fitSpeed(mine.speed, mine.step, REPLAY_SPEEDS) : null
  useEffect(() => {
    if (mine && fitted !== null && fitted !== mine.speed) chooseSpeed(fitted)
  }, [mine, fitted])
  const speeds = (mine ? speedChoices(mine.step, REPLAY_SPEEDS) : []).map(
    (speed) => [String(speed), speedText(speed)] as const,
  )
  const time = mine ? replayTime(mine, now) : null
  const done = mine ? caughtUp(mine, now) : false
  const state = !mine
    ? t`选择起点`
    : done
      ? t`已追上现在`
      : mine.playing
        ? t`回放中 ${speedText(mine.speed)}`
        : t`已暂停`
  const stepValue = mode.step === 'auto' ? 'auto' : String(mode.step)
  const stepOptionsList: (readonly [string, string])[] = [
    ['auto', t`自动选择（${stepLabel(auto)}）`],
    ...choiceList.map((step) => [String(step), stepLabel(step)] as const),
  ]
  const picking = mode.pick
  // 这一段回放的成交口径（决策记录 0032）：开了回放账户看账户定下的；还没开看这张图的品种在回放到的这一刻有没有逐笔。
  // 读数每 250ms 重画一次，回放走进有逐笔的区间后标记跟着消失（还没开账户时）。
  const account = mine ? host.execution.replayAccount() : undefined
  const symbol = ctx.instance.symbol
  const estimate = !mine
    ? false
    : account
      ? account.replay?.fidelity === 'bar'
      : symbol !== null && host.execution.replayFidelity(symbol) === 'bar'

  const pickDate = (
    <Button size="sm" onClick={() => ctx.openPanelDialog('replayDate')}>
      <CalendarDays />
      <Trans>选择日期…</Trans>
    </Button>
  )

  return (
    <div ref={barRef} className="kc-replay-bar" role="toolbar" aria-label={t`回放`} onKeyDown={roving.onKeyDown}>
      <span className="kc-replay-state">
        <Led state={!mine ? 'off' : done ? 'ok' : mine.playing ? 'warn' : 'off'} label={state} />
        <span role="status">{state}</span>
      </span>
      {mine && (
        <>
          <IconButton
            label={picking ? t`取消选起点` : t`重选起点`}
            title={picking ? t`取消选起点` : t`重选起点：点图上一根 K 线`}
            aria-pressed={picking}
            className={picking ? 'is-on' : ''}
            onClick={() => (picking ? cancelPick() : pickAgain())}
          >
            <Scissors />
          </IconButton>
          {/* 回放到的地方没有 K 线时图上没得点，重选起点只能靠选日期 */}
          {picking && pickDate}
          <IconButton
            label={mine.playing ? t`暂停` : t`播放`}
            title={`${mine.playing ? t({ message: '暂停', context: 'tooltip' }) : t({ message: '播放', context: 'tooltip' })} ${hotkeyText('chart.replayPlay')}`}
            disabled={done}
            onClick={togglePlay}
          >
            {mine.playing ? <Pause /> : <Play />}
          </IconButton>
          <IconButton
            label={t`前进一根`}
            title={t`前进一根（一个回放周期：${stepLabel(mine.step)}） ${hotkeyText('chart.replayStep')}`}
            disabled={done}
            onClick={stepForward}
          >
            <SkipForward />
          </IconButton>
          <Select
            label={t`回放速度`}
            value={String(mine.speed)}
            options={speeds}
            onValue={(value) => chooseSpeed(Number(value))}
            width={76}
          />
          <Select
            label={t`回放周期`}
            value={stepValue}
            options={stepOptionsList}
            onValue={(value) => chooseStep(value === 'auto' ? 'auto' : Number(value), ctx, host)}
            width={150}
          />
          <Lcd label={t`回放时刻（${zoneShort(zone)}）`} value={time === null ? null : clockText(time, zone)} inline />
          <IconButton
            label={t`回放模板`}
            title={t({ message: '回放模板：把这段回放存下来，或从存过的模板从头开始', context: 'tooltip' })}
            onClick={() => ctx.openPanelDialog('replayTemplates')}
          >
            <Bookmark />
          </IconButton>
          {estimate && (
            <EstimateBadge
              prefix={account ? undefined : t`这一刻没有能用来撮合的逐笔：现在开回放交易会按 K 线估算。`}
            />
          )}
        </>
      )}
      {!mine && (
        <>
          <span className="kc-replay-hint">
            <Trans>点图上一根 K 线作为起点</Trans>
          </span>
          {pickDate}
          <Button size="sm" onClick={() => startRandom(ctx, host)}>
            <Dices />
            <Trans>随机 K 线</Trans>
          </Button>
          <Button size="sm" onClick={() => ctx.openPanelDialog('replayTemplates')}>
            <Bookmark />
            <Trans>模板…</Trans>
          </Button>
          {saved && (
            <Button size="sm" variant="primary" onClick={() => continueReplay(ctx, host, saved)}>
              <FastForward />
              <Trans>继续（{clockText(saved.time, zone)}）</Trans>
            </Button>
          )}
        </>
      )}
      <Segmented
        size="sm"
        label={t`回放范围`}
        value={mode.scope}
        options={SCOPES.map(([id, label]) => [id, textOf(label)] as const)}
        onValue={(value) => chooseScope(value as ReplayMode['scope'], ctx, host)}
      />
      {mine && (
        <Button
          size="sm"
          onClick={() => jumpToRealtime(ctx, host)}
          title={t({ message: '结束回放，图回到最新；开了回放交易的话一并结束', context: 'tooltip' })}
        >
          <Trans>跳回实时</Trans>
        </Button>
      )}
      <IconButton
        label={t`退出回放`}
        title={t({ message: '退出回放（保存会话，之后可以继续）', context: 'tooltip' })}
        onClick={() => exitReplay(ctx)}
      >
        <X />
      </IconButton>
    </div>
  )
}
