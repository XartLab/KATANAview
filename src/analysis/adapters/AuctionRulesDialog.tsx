// SPDX-License-Identifier: AGPL-3.0-only
import {
  AUCTION_FACTORS,
  AUCTION_RULE_LIMITS,
  DEFAULT_AUCTION_RULES,
  parseAuctionRules,
  ruleExpression,
  sameAuctionRules,
  type AuctionFactor,
  type AuctionFlag,
  type AuctionRuleField,
  type AuctionRules,
} from '@katanaview/market/cn-auction-score'
import { useLingui } from '@lingui/react/macro'
import { useState, type ReactNode } from 'react'
import { Button } from '../../ui/Button'
import { ConsoleDialog } from '../../ui/ConsoleDialog'
import { NumberInput } from '../../ui/NumberInput'
import { TextInput } from '../../ui/TextInput'
import { Toggle } from '../../ui/Toggle'
import { SAVED_MAX, SAVED_NAME_MAX, type AuctionSavedRule } from '../auction-score-model'

// 竞价评分的规则编辑（#2762，规则包 #2370 的第一块）：权重、两条满分线、覆盖门槛、四档分界、两条规则徽记的开关与阈值。
// 改了立刻生效（格子里的分跟着变），另存为起名的规则、套用、删除、恢复默认。规则存在这个格子的参数里；跨格子共享、导入导出、自己加条件是规则包整体的事，这里不做。
// 比例在界面上写成百分数（0.05 写 5%），存的是小数，跟表达式里的口径一致。

/** 条件的值在界面上怎么写：百分数的乘 100。 */
const PERCENT_FIELDS: ReadonlySet<AuctionRuleField> = new Set(['changePercent', 'gapRel', 'lateShare'])
const toShown = (field: AuctionRuleField, value: number) =>
  PERCENT_FIELDS.has(field) ? Math.round(value * 10_000) / 100 : value
const fromShown = (field: AuctionRuleField, value: number) => (PERCENT_FIELDS.has(field) ? value / 100 : value)

function Field({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <label className="kc-as-rule-field">
      <span className="kc-as-rule-label">{label}</span>
      {children}
      {hint && <span className="kc-as-rule-hint">{hint}</span>}
    </label>
  )
}

export function AuctionRulesDialog({
  open,
  onOpenChange,
  rules,
  saved,
  onRules,
  onSaved,
  onRemove,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  rules: AuctionRules
  saved: readonly AuctionSavedRule[]
  onRules: (rules: AuctionRules | null) => void
  /** 另存为：按名字存现在这套。 */
  onSaved: (name: string) => void
  /** 删掉一条另存的规则。 */
  onRemove: (name: string) => void
}) {
  const { t } = useLingui()
  const [name, setName] = useState('')
  const factorName: Record<AuctionFactor, string> = { gap: t`高开`, ratio: t`额比`, late: t`抢筹`, relay: t`接力` }
  const fieldName: Record<AuctionRuleField, string> = {
    changePercent: t`竞价涨幅`,
    gapRel: t`高开占涨跌幅`,
    amountRatio: t`额比`,
    lateShare: t`抢筹占比`,
    prevStreak: t`昨日连板`,
    score: t`分数`,
  }
  const unitOf = (field: AuctionRuleField) =>
    PERCENT_FIELDS.has(field) ? '%' : field === 'amountRatio' ? t`倍` : field === 'prevStreak' ? t`板` : t`分`
  const flagName: Record<AuctionFlag, string> = { highOpen: t`高开波动`, surge: t`放量高开` }
  const total = AUCTION_FACTORS.reduce((sum, factor) => sum + rules.weights[factor], 0)
  const edited = !sameAuctionRules(rules, DEFAULT_AUCTION_RULES)
  const set = (next: Partial<AuctionRules>) => onRules(parseAuctionRules({ ...rules, ...next }))
  const setFlag = (flag: AuctionFlag, change: (rule: AuctionRules['flags'][AuctionFlag]) => void) => {
    const flags = structuredClone(rules.flags)
    change(flags[flag])
    set({ flags })
  }
  const matched = saved.find((item) => sameAuctionRules(parseAuctionRules(item.rules), rules))
  return (
    <ConsoleDialog
      open={open}
      onOpenChange={onOpenChange}
      title={t`竞价评分规则`}
      meta={<span className="kc-as-basis">{t`规则评分 · 未历史校准`}</span>}
      description={t`改了立刻按新规则重算；数都有默认值和依据（#2762），校准见测量票 #2763`}
      width={620}
      footer={
        <>
          <Button size="sm" onClick={() => onRules(null)} disabled={!edited}>
            {t`恢复默认`}
          </Button>
          <span className="kc-as-rule-spacer" />
          <Button size="sm" variant="primary" onClick={() => onOpenChange(false)}>
            {t`完成`}
          </Button>
        </>
      }
    >
      <div className="k-dlg-body kc-as-rules">
        <section className="kc-as-rule-section" aria-label={t`权重`}>
          <h3>{t`权重`}</h3>
          <p className="kc-as-rule-hint">
            {total > 0 ? t`四项合计 ${total}，按占比算（不必凑 100）` : t`四项都是 0：没有分，全部算「数据不足」`}
          </p>
          <div className="kc-as-rule-grid">
            {AUCTION_FACTORS.map((factor) => (
              <Field key={factor} label={factorName[factor]}>
                <NumberInput
                  size="sm"
                  width={72}
                  label={t`${factorName[factor]}的权重`}
                  value={rules.weights[factor]}
                  min={AUCTION_RULE_LIMITS.weight.min}
                  max={AUCTION_RULE_LIMITS.weight.max}
                  step={5}
                  onValueChange={(value) => set({ weights: { ...rules.weights, [factor]: value } })}
                />
              </Field>
            ))}
          </div>
        </section>
        <section className="kc-as-rule-section" aria-label={t`归一与分档`}>
          <h3>{t`归一与分档`}</h3>
          <div className="kc-as-rule-grid">
            <Field label={t`高开满分线`} hint={t`高开到涨跌幅的这一比例记满分`}>
              <NumberInput
                size="sm"
                width={72}
                unit="%"
                label={t`高开满分线（占涨跌幅）`}
                value={Math.round(rules.gapFull * 100)}
                min={AUCTION_RULE_LIMITS.gapFull.min * 100}
                max={AUCTION_RULE_LIMITS.gapFull.max * 100}
                step={5}
                onValueChange={(value) => set({ gapFull: value / 100 })}
              />
            </Field>
            <Field label={t`额比满分线`} hint={t`TSP 竞价扫描的量比阈值是 10`}>
              <NumberInput
                size="sm"
                width={72}
                unit={t`倍`}
                label={t`额比满分线`}
                value={rules.ratioFull}
                min={AUCTION_RULE_LIMITS.ratioFull.min}
                max={AUCTION_RULE_LIMITS.ratioFull.max}
                step={0.5}
                onValueChange={(value) => set({ ratioFull: value })}
              />
            </Field>
            <Field label={t`覆盖门槛`} hint={t`有数的项占权重低于它不分档`}>
              <NumberInput
                size="sm"
                width={72}
                unit="%"
                label={t`覆盖门槛`}
                value={Math.round(rules.minCoverage * 100)}
                min={0}
                max={100}
                step={5}
                onValueChange={(value) => set({ minCoverage: value / 100 })}
              />
            </Field>
          </div>
          <div className="kc-as-rule-grid">
            {(
              [
                ['strong', t`强信号 ≥`],
                ['firm', t`较强信号 ≥`],
                ['watch', t`一般关注 ≥`],
              ] as const
            ).map(([tier, label]) => (
              <Field key={tier} label={label}>
                <NumberInput
                  size="sm"
                  width={72}
                  unit={t`分`}
                  label={label}
                  value={rules.tiers[tier]}
                  min={AUCTION_RULE_LIMITS.tier.min}
                  max={AUCTION_RULE_LIMITS.tier.max}
                  step={1}
                  onValueChange={(value) => set({ tiers: { ...rules.tiers, [tier]: value } })}
                />
              </Field>
            ))}
          </div>
        </section>
        <section className="kc-as-rule-section" aria-label={t`规则徽记`}>
          <h3>{t`规则徽记`}</h3>
          {(['highOpen', 'surge'] as const).map((flag) => (
            <div key={flag} className="kc-as-rule-flag" data-flag={flag}>
              <div className="kc-as-rule-flag-head">
                <Toggle
                  checked={rules.flags[flag].enabled}
                  label={t`显示「${flagName[flag]}」`}
                  onChange={(enabled) => setFlag(flag, (rule) => (rule.enabled = enabled))}
                />
                <span className="kc-as-rule-flag-name">{flagName[flag]}</span>
                <code>{ruleExpression(rules.flags[flag])}</code>
              </div>
              <div className="kc-as-rule-grid">
                {rules.flags[flag].conditions.map((condition, index) => (
                  <Field key={`${condition.field}-${index}`} label={`${fieldName[condition.field]} ${condition.op}`}>
                    <NumberInput
                      size="sm"
                      width={80}
                      unit={unitOf(condition.field)}
                      label={t`「${flagName[flag]}」的${fieldName[condition.field]}门槛`}
                      value={toShown(condition.field, condition.value)}
                      step={PERCENT_FIELDS.has(condition.field) ? 0.5 : 1}
                      onValueChange={(value) =>
                        setFlag(flag, (rule) => {
                          rule.conditions[index] = { ...condition, value: fromShown(condition.field, value) }
                        })
                      }
                    />
                  </Field>
                ))}
              </div>
            </div>
          ))}
          <p className="kc-as-rule-hint">
            {t`默认阈值来自 TSP（高开波动：它历史样本统计用的高开 5%；放量高开：它竞价扫描的高开 5% 且量比 10，我们用额代量）。它的统计结论没有内置。`}
          </p>
        </section>
        <section className="kc-as-rule-section" aria-label={t`另存的规则`}>
          <h3>{t`另存的规则`}</h3>
          <form
            className="kc-as-rule-save"
            onSubmit={(event) => {
              event.preventDefault()
              if (name.trim() === '') return
              onSaved(name)
              setName('')
            }}
          >
            <TextInput
              size="sm"
              value={name}
              maxLength={SAVED_NAME_MAX}
              placeholder={t`给现在这套规则起个名字`}
              aria-label={t`规则名`}
              onChange={(event) => setName(event.target.value)}
            />
            <Button size="sm" type="submit" disabled={name.trim() === ''}>
              {t`另存为`}
            </Button>
          </form>
          {saved.length === 0 ? (
            <p className="kc-as-rule-hint">{t`还没有另存的规则；最多存 ${SAVED_MAX} 套，存满后最早的那套被挤掉`}</p>
          ) : (
            <ul className="kc-as-rule-saved">
              {saved.map((item) => (
                <li key={item.name} aria-current={item === matched || undefined}>
                  <span className="kc-as-rule-saved-name">{item.name}</span>
                  {item === matched && <span className="kc-as-rule-hint">{t`正在用`}</span>}
                  <Button size="sm" onClick={() => onRules(parseAuctionRules(item.rules))} disabled={item === matched}>
                    {t`套用`}
                  </Button>
                  <Button
                    size="sm"
                    variant="link"
                    onClick={() => onRemove(item.name)}
                    aria-label={t`删掉「${item.name}」`}
                  >
                    {t`删除`}
                  </Button>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </ConsoleDialog>
  )
}
