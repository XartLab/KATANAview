// SPDX-License-Identifier: AGPL-3.0-only
import { t } from '@lingui/core/macro'
import { Trans, useLingui } from '@lingui/react/macro'
import { type EngineDrawdownGateInput, type EngineSnapshot, gateReasonKind } from '@katanaview/market/wire/engine'
import { useRef, useState } from 'react'
import type { EngineStore } from '../../connections/service/engine'
import { Button } from '../../ui/Button'
import { Checkbox } from '../../ui/Checkbox'
import { ConsoleDialog } from '../../ui/ConsoleDialog'
import { TextInput } from '../../ui/TextInput'

type Gate = NonNullable<EngineSnapshot['engine']['drawdownGate']>
type Draft = { enabled: boolean; warn: string; stop: string }

/** 快照里读回来的是不是刚写的那一版；线的写法可能不同（10 / 10.0），按数比。 */
export const gateReadBack = (gate: Gate, sent: Draft & { since: number | null }) =>
  gate.since !== sent.since &&
  gate.enabled === sent.enabled &&
  (!sent.enabled || (Number(gate.warnPct) === Number(sent.warn) && Number(gate.stopPct) === Number(sent.stop)))

function loosenText(field: string, gate: Gate, draft: Draft): string {
  const { warn, stop } = draft
  const oldWarn = gate.warnPct ?? '—'
  const oldStop = gate.stopPct ?? '—'
  if (field === 'warn_pct') return t`提醒线：${oldWarn}% → ${warn}%`
  if (field === 'stop_pct') return t`停止线：${oldStop}% → ${stop}%`
  if (field === 'enabled')
    return draft.enabled ? t`开关：原来的配置读不出（程序不加仓），改成 ${warn}% / ${stop}%` : t`开关：开 → 关`
  return field
}

/** 这次运行的执行模式没有实时回撤闸（沙盒）：写下的线要换到有闸的模式才起作用。 */
const noLiveGate = (gate: Gate) => gate.missing.some((reason) => gateReasonKind(reason) === 'mode')

/** 表单里「保存之后什么时候生效」那一段。 */
export function SaveEffect({ gate }: { gate: Gate }) {
  return (
    <p className="kc-run-note-inline">
      {noLiveGate(gate) ? (
        <Trans>
          点保存才写入引擎工作区的
          katana.toml。沙盒没有实时回撤闸，用同一个工作区跑模拟盘或实盘时生效。放宽要再确认一次，且不解除已经开着的停止单。
        </Trans>
      ) : (
        <Trans>
          点保存才写入引擎工作区，下一次账户快照起生效，不用重启。放宽要再确认一次，且不解除已经开着的停止单。
        </Trans>
      )}
    </p>
  )
}

/** 保存回执后面接的话。引擎原话是「下一次账户快照起生效」，沙盒里不是这样，换成面板自己的说明。 */
export function ReplyNote({ gate, message }: { gate: Gate; message?: string }) {
  return noLiveGate(gate) ? <Trans>沙盒没有实时回撤闸，用同一个工作区跑模拟盘或实盘时生效。</Trans> : message
}

/** 账户回撤线的设置（k-atana#4097）。引擎不报 enabled 就改不了，这里什么都不画。算和判放宽都是引擎的事。 */
export function DrawdownGateSettings({
  gate,
  realMoney,
  current,
  store,
}: {
  gate: EngineSnapshot['engine']['drawdownGate']
  realMoney: boolean | undefined
  current: boolean
  store: EngineStore
}) {
  const { t } = useLingui()
  const cancel = useRef<HTMLButtonElement>(null)
  const [draft, setDraft] = useState<Draft | null>(null)
  const [busy, setBusy] = useState(false)
  const [refused, setRefused] = useState<string | null>(null)
  // 引擎回了 ok 之后等快照读回；读回了才说保存了。
  const [sent, setSent] = useState<(Draft & { since: number | null; message?: string; unanswered?: boolean }) | null>(
    null,
  )
  const [saved, setSaved] = useState<{ message?: string } | null>(null)
  const [confirming, setConfirming] = useState<{ draft: Draft; loosens: string[] } | null>(null)

  if (!gate || gate.enabled === undefined) return null
  if (sent && gateReadBack(gate, sent)) {
    setSaved(sent.unanswered ? {} : sent)
    setSent(null)
    setDraft(null)
  }

  const clear = () => {
    setRefused(null)
    setSent(null)
    setSaved(null)
  }
  const send = async (next: Draft, confirmed: boolean) => {
    setBusy(true)
    clear()
    const since = gate.since ?? null
    const input: EngineDrawdownGateInput = {
      enabled: next.enabled,
      ...(next.enabled ? { warnPct: next.warn.trim(), stopPct: next.stop.trim() } : {}),
      confirmed,
    }
    const result = await store.setDrawdownGate(input)
    setBusy(false)
    // 没等到回执也可能已经改了：同样等快照读回，读回一致就算保存了。
    if (result.ok || result.error === 'unanswered')
      return setSent({ ...next, since, message: result.message, unanswered: !result.ok })
    if (result.loosens && !confirmed) return setConfirming({ draft: next, loosens: result.loosens })
    setRefused(result.message ?? t`引擎没有说原因`)
  }

  return (
    <div className="kc-run-note-inline kc-run-gate-settings">
      {draft === null ? (
        <Button
          size="sm"
          disabled={!current}
          onClick={() => {
            clear()
            setDraft({ enabled: true, warn: gate.warnPct ?? '10', stop: gate.stopPct ?? '15' })
          }}
        >
          {t`设置账户回撤线`}
        </Button>
      ) : (
        <form
          className="kc-run-params"
          aria-label={t`账户回撤线`}
          onSubmit={(event) => {
            event.preventDefault()
            if (!busy && current) void send(draft, false)
          }}
        >
          <Checkbox
            checked={draft.enabled}
            disabled={realMoney === true && draft.enabled}
            onChange={(enabled) => {
              clear()
              setDraft({ ...draft, enabled })
            }}
          >
            {t`开账户回撤闸`}
          </Checkbox>
          {realMoney === true && (
            <p className="kc-run-note-inline">
              <Trans>实盘必须有回撤线，不能关；可以改线。</Trans>
            </p>
          )}
          <div className="kc-run-fields">
            {(
              [
                ['warn', t`提醒线（%）`],
                ['stop', t`停止线（%）`],
              ] as const
            ).map(([field, label]) => (
              <div key={field} className="kc-run-field">
                <label>{label}</label>
                <TextInput
                  size="sm"
                  inputMode="decimal"
                  aria-label={label}
                  disabled={!draft.enabled}
                  value={draft[field]}
                  onChange={(event) => {
                    clear()
                    setDraft({ ...draft, [field]: event.target.value })
                  }}
                />
              </div>
            ))}
          </div>
          <SaveEffect gate={gate} />
          <div className="kc-run-params-foot">
            <Button type="submit" variant="primary" size="sm" disabled={busy || !current}>
              {busy ? t`正在保存…` : t`保存回撤线`}
            </Button>
            <Button size="sm" onClick={() => setDraft(null)}>{t`取消`}</Button>
          </div>
        </form>
      )}
      {refused !== null && (
        <p className="kc-run-note-inline is-warn" role="alert">
          {refused}
        </p>
      )}
      {sent && (
        <p className="kc-run-note-inline is-warn" role="status">
          <ReplyNote gate={gate} message={sent.message} /> <Trans>还没从引擎快照读回，先别当作已经改好。</Trans>
        </p>
      )}
      {saved && (
        <p className="kc-run-note-inline" role="status">
          <Trans>已保存，引擎快照读回一致。</Trans> <ReplyNote gate={gate} message={saved.message} />
        </p>
      )}
      <ConsoleDialog
        open={confirming !== null}
        onOpenChange={(open) => !open && setConfirming(null)}
        title={t`放宽账户回撤闸`}
        description={t`确认放宽账户回撤闸`}
        initialFocus={cancel}
        led="warn"
        width={420}
        footer={
          <>
            <Button ref={cancel} onClick={() => setConfirming(null)}>{t`取消`}</Button>
            <Button
              variant="danger"
              disabled={!current}
              onClick={() => {
                const next = confirming
                setConfirming(null)
                if (next) void send(next.draft, true)
              }}
            >
              {t`确认放宽`}
            </Button>
          </>
        }
      >
        <div className="kc-run-confirm">
          <p>
            <Trans>这次改动是放宽。放宽不解除已经开着的停止单，那张单要人处理。</Trans>
          </p>
          <ul>
            {confirming?.loosens.map((field) => (
              <li key={field}>{loosenText(field, gate, confirming.draft)}</li>
            ))}
          </ul>
        </div>
      </ConsoleDialog>
    </div>
  )
}
