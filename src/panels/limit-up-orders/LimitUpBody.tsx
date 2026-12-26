// SPDX-License-Identifier: AGPL-3.0-only
import '../../styles/limit-up-orders.css'
import { plural } from '@lingui/core/macro'
import { useLingui } from '@lingui/react/macro'
import { useSelector } from '@tanstack/react-store'
import type { LimitUpRule } from '@katanaview/market/wire/limit-up'
import { useEffect, useEffectEvent, useState } from 'react'
import type { ExecutionResult, LimitUpState } from '../../execution/client'
import { Button } from '../../ui/Button'
import { Toggle } from '../../ui/Toggle'
import { usePanelHost } from '../kit/host'
import { PanelState } from '../kit/PanelState'
import type { PanelContext } from '../kit/types'
import { LedgerFrame } from '../ledger-tables/LedgerFrame'
import { DraftList } from './DraftList'
import {
  blankForm,
  exampleForms,
  formOf,
  reasonText,
  ruleText,
  skipText,
  stampOf,
  type RuleForm,
} from './limit-up-model'
import { PlacedTable } from './PlacedTable'
import { RuleDialog } from './RuleDialog'
import { SettingsLine } from './SettingsLine'

// 打板面板（#2453）：从上到下就是一条线——设账户与总额 → 写规则 → 看选出来的票 → 看草稿、勾选、确认 → 看委托与次日溢价。
// 选票、算单、核对、下单都在本机服务里，这里只显示和发意图；下单只有确认框里那个按钮一条路。

export function LimitUpBody({ ctx }: { ctx: PanelContext }) {
  return (
    <LedgerFrame ctx={ctx}>
      <LimitUpContent ctx={ctx} />
    </LedgerFrame>
  )
}

/** 发一个命令；被拒的原因写在面板顶上。 */
export type Act = (run: Promise<ExecutionResult>) => Promise<void>

function LimitUpContent({ ctx }: { ctx: PanelContext }) {
  const { t } = useLingui()
  const host = usePanelHost()
  // 断线时留着断开前的样子：确认窗、填到一半的规则表单都在里面，不能跟着卸载。
  const [{ state, live }, setView] = useState<{ state: LimitUpState | null; live: boolean }>({
    state: null,
    live: false,
  })
  const locked = useSelector(host.execution.store, (store) => store.locked)
  const [message, setMessage] = useState<string | null>(null)
  const watch = useEffectEvent(() =>
    host.execution.limitUp.watch((next) =>
      setView((last) => (next === null ? { ...last, live: false } : { state: next, live: true })),
    ),
  )
  useEffect(() => watch(), [])
  if (state === null)
    return (
      <PanelState title={t`等本机服务`}>
        <p>{t`规则和草稿都在本机服务里，连上了才看得到。`}</p>
      </PanelState>
    )
  const act: Act = async (run) => {
    const result = await run
    setMessage(result.ok ? null : result.message)
  }
  return (
    <div className="kc-lu">
      <header className="kc-lu-line">
        <span>{t`只进本机 A 股模拟账户，不点确认不下单`}</span>
        <span className={`kc-lu-tag${state.open ? ' is-live' : ''}`}>
          {state.open ? t`连续竞价中，每 30 秒选一遍` : t`不在连续竞价时段，不写草稿`}
        </span>
      </header>
      {!live && (
        <p className="kc-lu-warn" role="alert">
          {t`连接断了：下面是断开前的样子，连上以后自动更新。`}
        </p>
      )}
      {state.error !== null && (
        <p className="kc-lu-warn" role="alert">
          {state.error}
        </p>
      )}
      {locked && <p className="kc-lu-warn" role="status">{t`交易锁着：草稿照写，确认会被拒。`}</p>}
      {message !== null && (
        <p className="kc-lu-warn" role="alert">
          {message}
        </p>
      )}
      <SettingsLine
        key={`${state.settings.account}|${state.settings.dayCash}`}
        settings={state.settings}
        usedToday={state.usedToday}
        act={act}
        ctx={ctx}
      />
      <Rules state={state} act={act} />
      <DraftList state={state} live={live} act={act} />
      <PlacedTable state={state} />
    </div>
  )
}

function Rules({ state, act }: { state: LimitUpState; act: Act }) {
  const { t } = useLingui()
  const [form, setForm] = useState<RuleForm | null>(null)
  return (
    <section className="kc-lu-block" aria-label={t`选票规则`}>
      <h3>
        {t`选票规则`}
        <span className="kc-lu-grow" />
        <Button size="sm" onClick={() => setForm(blankForm())}>{t`写一条规则`}</Button>
      </h3>
      {state.rules.length === 0 && (
        <div className="kc-lu-line">
          <span className="kc-lu-dim">{t`还没有规则。可以从示例改起，示例里的数没有依据，要自己定。`}</span>
          {exampleForms().map((example) => (
            <Button key={example.name} size="sm" onClick={() => setForm(example)}>
              {example.name}
            </Button>
          ))}
        </div>
      )}
      {state.rules.map((rule) => (
        <RuleRow key={rule.id} rule={rule} state={state} act={act} onEdit={() => setForm(formOf(rule))} />
      ))}
      {form && <RuleDialog key={form.id} initial={form} onClose={() => setForm(null)} />}
    </section>
  )
}

function RuleRow({
  rule,
  state,
  act,
  onEdit,
}: {
  rule: LimitUpRule
  state: LimitUpState
  act: Act
  onEdit: () => void
}) {
  const { t } = useLingui()
  const { limitUp } = usePanelHost().execution
  const [busy, setBusy] = useState(false)
  const { name } = rule
  const scan = state.scans.find((item) => item.rule === rule.id)
  const asOf = scan ? stampOf(scan.asOf) : ''
  const found = scan?.candidates.length ?? 0
  const missing = scan?.missing ?? 0
  const look = async () => {
    setBusy(true)
    await act(limitUp.scan(rule.id))
    setBusy(false)
  }
  return (
    <article className="kc-lu-rule" aria-label={name}>
      <div className="kc-lu-line">
        <Toggle
          checked={rule.enabled}
          label={t`开着「${name}」`}
          onChange={(enabled) => void act(limitUp.saveRule({ ...rule, enabled }))}
        />
        <strong>{name}</strong>
        <span className="kc-lu-grow" />
        <Button size="sm" pending={busy} onClick={() => void look()}>{t`现在选一遍`}</Button>
        <Button size="sm" onClick={onEdit}>{t`改`}</Button>
        <Button size="sm" onClick={() => void act(limitUp.removeRule(rule.id))}>{t`删`}</Button>
      </div>
      <p className="kc-lu-dim">{ruleText(rule).join(' · ')}</p>
      {scan?.error && (
        <p className="kc-lu-warn" role="status">
          {scan.error}
        </p>
      )}
      {scan && scan.error === null && (
        <p>
          {t`按 ${asOf} 的表选出 ${plural(found, { other: '# 只' })}`}
          {missing > 0 && t`，另有 ${plural(missing, { other: '# 只' })}缺数没有判`}
        </p>
      )}
      {found > 0 && (
        <ul className="kc-lu-candidates">
          {scan!.candidates.map((candidate) => (
            <li key={candidate.symbol}>
              <span>
                {candidate.name} <span className="kc-lu-num">{candidate.symbol}</span>
              </span>
              <span className="kc-lu-dim">{candidate.reasons.map(reasonText).join(' · ')}</span>
              <span className={candidate.skip === null ? undefined : 'kc-lu-dim'}>
                {candidate.skip === null ? t`写了草稿` : skipText(candidate.skip)}
              </span>
            </li>
          ))}
        </ul>
      )}
    </article>
  )
}
