// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { useState } from 'react'
import { Button } from '../../ui/Button'
import { Checkbox } from '../../ui/Checkbox'
import { ConsoleDialog } from '../../ui/ConsoleDialog'
import { Segmented } from '../../ui/Segmented'
import { TextInput } from '../../ui/TextInput'
import { usePanelHost } from '../kit/host'
import { FormMessage } from '../ledger-tables/FormMessage'
import { FormRow } from '../ledger-tables/FormRow'
import { ruleOf, type RuleForm } from './limit-up-model'

type TextKey = 'name' | Exclude<keyof RuleForm, 'id' | 'enabled' | 'mode' | 'excludeSt' | 'excludeWide'>

/** 写一条规则：条件都可以不填，空着就是不限；新写的存下来是关着的。 */
export function RuleDialog({ initial, onClose }: { initial: RuleForm; onClose: () => void }) {
  const { t } = useLingui()
  const host = usePanelHost()
  const [form, setForm] = useState(initial)
  const [wrong, setWrong] = useState<readonly string[]>([])
  const [message, setMessage] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const set = (patch: Partial<RuleForm>) => setForm((current) => ({ ...current, ...patch }))
  const queue = form.mode === 'queue'

  const field = (key: TextKey, label: string, options: { width?: number; placeholder?: string } = {}) => (
    <TextInput
      aria-label={label}
      aria-invalid={wrong.includes(key) || undefined}
      value={form[key]}
      placeholder={options.placeholder ?? t`不限`}
      style={{ width: options.width ?? 90 }}
      onChange={(event) => set({ [key]: event.currentTarget.value })}
    />
  )

  const save = async () => {
    const result = ruleOf(form)
    if ('wrong' in result) {
      setWrong(result.wrong)
      setMessage(t`标红的几项填得不对：必填的没填、不是数，或者前后颠倒了。`)
      return
    }
    setWrong([])
    setBusy(true)
    const saved = await host.execution.limitUp.saveRule(result.rule)
    setBusy(false)
    if (saved.ok) onClose()
    else setMessage(saved.message)
  }

  return (
    <ConsoleDialog
      open
      plain
      width={600}
      title={t`打板规则`}
      description={t`按条件选票并写成草稿单。条件空着就是不限。`}
      className="kc-lt-dialog kc-lu-rule-dialog"
      onOpenChange={(next) => {
        if (!next) onClose()
      }}
    >
      <div className="kc-lt-form">
        <FormRow label={t`名字`}>{field('name', t`名字`, { width: 260, placeholder: t`必填` })}</FormRow>
        <FormRow
          label={t`怎么下`}
          hint={queue ? t`票已经封着，按涨停价挂单排队` : t`票还没封，按最新价加一点出价，最高到涨停价`}
        >
          <Segmented
            label={t`怎么下`}
            value={form.mode}
            options={[
              ['queue', t`排板`],
              ['sweep', t`扫板`],
            ]}
            onValue={(mode) => set({ mode: mode as RuleForm['mode'] })}
          />
        </FormRow>
        <FormRow label={t`几板`} hint={queue ? t`今天封住算第几板` : t`今天封住的话是第几板`}>
          {field('streakMin', t`最少几板`)}
          <span aria-hidden="true">–</span>
          {field('streakMax', t`最多几板`)}
        </FormRow>
        {queue ? (
          <>
            <FormRow label={t`封单占流通（%）`} hint={t`封单额 ÷ 流通市值，不低于`}>
              {field('sealRatioMin', t`封单占流通至少（%）`)}
            </FormRow>
            <FormRow label={t`首封时刻`} hint={t`北京时间，写成 09:45`}>
              {field('sealedFrom', t`首封不早于`)}
              <span aria-hidden="true">–</span>
              {field('sealedTo', t`首封不晚于`)}
            </FormRow>
            <FormRow label={t`炸板次数`} hint={t`不超过`}>
              {field('breaksMax', t`炸板最多几次`)}
            </FormRow>
          </>
        ) : (
          <>
            <FormRow label={t`离涨停（%）`} hint={t`不超过；当天到过离涨停 3% 以内的票才有数`}>
              {field('gapMax', t`离涨停最多（%）`)}
            </FormRow>
            <FormRow label={t`加价（%）`} hint={t`按最新价往上加，成交价不会高于它`}>
              {field('addPercent', t`加价（%）`, { placeholder: t`必填` })}
            </FormRow>
          </>
        )}
        <FormRow label={t`题材`} hint={t`按涨停原因认，几个用空格隔开，有一个就算`}>
          {field('themes', t`题材`, { width: 260 })}
        </FormRow>
        <FormRow label={t`剔除`}>
          <Checkbox checked={form.excludeSt} onChange={(excludeSt) => set({ excludeSt })}>
            ST
          </Checkbox>
          <Checkbox checked={form.excludeWide} onChange={(excludeWide) => set({ excludeWide })}>
            {t`20cm 与 30cm`}
          </Checkbox>
        </FormRow>
        <FormRow label={t`单票金额（元）`} hint={t`含费用，往下取整到手`}>
          {field('ticketCash', t`单票金额（元）`, { width: 130, placeholder: t`必填` })}
        </FormRow>
        <FormRow label={t`一天最多写几张`}>{field('maxDrafts', t`一天最多写几张`, { placeholder: t`必填` })}</FormRow>
        <FormMessage text={message} bad />
      </div>
      <div className="k-dlg-foot">
        <Button onClick={onClose}>{t`取消`}</Button>
        <Button variant="primary" pending={busy} onClick={() => void save()}>
          {t`存规则`}
        </Button>
      </div>
    </ConsoleDialog>
  )
}
