// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { useEffect, useState } from 'react'
import {
  callerName,
  count,
  periodName,
  usd,
  type Billing,
  type ModelRow,
  type Period,
  type Price,
  type StatementRow,
} from '../connections/billing'
import { billingClient } from '../connections/billing-client'
import { Button } from '../ui/Button'
import { Segmented } from '../ui/Segmented'
import { Select } from '../ui/Select'
import { TextInput } from '../ui/TextInput'
import { useLocalService } from './LocalServiceStatus'
import type { SettingsPageProps } from './settings-types'

// 「设置 › AI 用量」（#2820，决策记录 0062）：本机服务发起的大模型调用（自带对话、任务运行）的预算、本期已用与在途、价目表、账单。
// 账在本机服务里（先占后结：调用前按价目表占住费用上界，调完按实际用量结算）；这里只读写设置。金额照服务给的整数微美元收发，界面按美元写。
// 预算按调用方（界面、每个 MCP 令牌）或「所有人合计」，周期日或月；超了就不调模型，对话里写哪个预算差多少。
// 价目表：内置的是核对过官方价格页的（出处在 packages/service/src/billing/prices.ts），本机模型记 0；没定价的模型调用会被拒，这里标出来、能填。
// 结构照「设置 › 网络」：服务没连上时写原因；表格照连接详情的能力表（kc-custom-caps 的皮）。设置项的 id 在 settings-pages.ts 的登记表里。

/** 美元的输入框：空是没填（null），填了要是非负的数。 */
const dollarsOf = (text: string): number | null | undefined => {
  if (text.trim() === '') return null
  const value = Number(text)
  return Number.isFinite(value) && value >= 0 ? Math.round(value * 1_000_000) : undefined
}
const dollarText = (micro: number | null) => (micro === null ? '' : String(micro / 1_000_000))

type Group = 'day' | 'caller' | 'model'

export function AiUsageSettingsPage({ show }: SettingsPageProps) {
  const { t } = useLingui()
  const service = useLocalService()
  const connected = service.status === 'connected'
  const [billing, setBilling] = useState<Billing | null | 'failed'>(null)

  useEffect(() => {
    if (!connected) return
    let live = true
    const load = () => void billingClient.get().then((next) => live && setBilling(next ?? 'failed'))
    load()
    // 在途与已用随对话、任务在变：回到窗口时重读一次，不另开定时轮询（同「MCP 令牌」）。
    window.addEventListener('focus', load)
    return () => {
      live = false
      window.removeEventListener('focus', load)
    }
  }, [connected])

  const note = !connected
    ? t`本机服务没连上：连上以后才能看和改 AI 用量。`
    : billing === null
      ? t`正在读…`
      : billing === 'failed'
        ? t`读不到 AI 用量（本机服务不是这一版，或没有答复）。`
        : !billing.available
          ? t`AI 用量的账本读不回来，计量停了，模型调用一律不发。看本机服务的日志。`
          : null
  if (note !== null || billing === null || billing === 'failed') {
    const titles = { budgets: t`预算`, prices: t`价目表`, statement: t`账单` }
    return (
      <div className="kc-settings-rows">
        {(['budgets', 'prices', 'statement'] as const).filter(show).map((id) => (
          <div className="kc-alert-row" key={id}>
            <span className="kc-alert-label">
              {titles[id]}
              <small role="status">{note}</small>
            </span>
          </div>
        ))}
      </div>
    )
  }
  const update = (next: Billing | null) => setBilling(next ?? 'failed')
  return (
    <div className="kc-settings-rows kc-billing">
      {!billing.persistent && <p className="k-help">{t`本机服务没有数据目录：账与设置只在这次运行里有效。`}</p>}
      {show('budgets') && <Budgets billing={billing} onSaved={update} />}
      {show('prices') && <Prices billing={billing} onSaved={update} />}
      {show('statement') && <Statement rows={billing.statement} />}
    </div>
  )
}

function Budgets({ billing, onSaved }: { billing: Billing; onSaved: (next: Billing | null) => void }) {
  const { t } = useLingui()
  const [caller, setCaller] = useState('*')
  const [period, setPeriod] = useState<Period>('day')
  const [limit, setLimit] = useState('')
  const [problem, setProblem] = useState<string | null>(null)
  const amount = dollarsOf(limit)
  const save = async (budgets: Billing['budgets']) => {
    const next = await billingClient.setBudgets(budgets.map(({ caller, period, limit }) => ({ caller, period, limit })))
    setProblem(next ? null : t`没有存上：本机服务没有答复，或金额不对。`)
    if (next) onSaved(next)
  }
  const callers = ['*', ...billing.callers]
  return (
    <section className="kc-billing-section" aria-label={t`预算`}>
      <h4 className="k-label">{t`预算`}</h4>
      <p className="k-help">
        {t({
          message:
            '每次调模型前按价目表占住这次最多会花的钱，「已用 + 在途 + 这次」超过哪一个预算就不调。在途是还没结算的占用，调完按实际用量结算、多占的还回来。',
          context: 'tooltip',
        })}
      </p>
      {billing.budgets.length === 0 ? (
        <p className="k-help">{t`还没有设预算：调用不受限制，照样记账。`}</p>
      ) : (
        billing.budgets.map((budget, index) => {
          const who = callerName(budget.caller)
          const when = periodName(budget.period)
          const used = usd(budget.settled)
          const flying = usd(budget.inFlight)
          const cap = usd(budget.limit)
          return (
            <div className="kc-alert-row" key={`${budget.caller}-${budget.period}-${index}`}>
              <span className="kc-alert-label">
                {t`${who} · ${when} ${cap}`}
                <small>{t`本期已用 ${used} · 在途 ${flying}`}</small>
              </span>
              <Button size="sm" onClick={() => void save(billing.budgets.filter((_, at) => at !== index))}>
                {t`删除`}
              </Button>
            </div>
          )
        })
      )}
      <form
        className="kc-alert-row kc-billing-add"
        aria-label={t`加一条预算`}
        onSubmit={(event) => {
          event.preventDefault()
          if (typeof amount !== 'number') return
          void save([...billing.budgets, { caller, period, limit: amount, settled: 0, inFlight: 0 }]).then(() =>
            setLimit(''),
          )
        }}
      >
        <Select
          label={t`调用方`}
          value={caller}
          width={160}
          options={callers.map((id) => [id, callerName(id)] as const)}
          onValue={setCaller}
        />
        <Segmented
          size="sm"
          label={t`周期`}
          value={period}
          options={[
            ['day', periodName('day')],
            ['month', periodName('month')],
          ]}
          onValue={(value) => setPeriod(value as Period)}
        />
        <TextInput
          size="sm"
          aria-label={t`上限（美元）`}
          placeholder={t`上限（美元）`}
          inputMode="decimal"
          value={limit}
          onChange={(event) => setLimit(event.target.value)}
        />
        <Button size="sm" type="submit" disabled={typeof amount !== 'number'}>
          {t`添加`}
        </Button>
      </form>
      {problem && (
        <p className="k-help" role="alert">
          {problem}
        </p>
      )}
      <p className="k-help">{t`现在所有在途的占用合计 ${usd(billing.inFlight)}。`}</p>
    </section>
  )
}

const PRICE_FIELDS = ['input', 'output', 'cacheRead', 'cacheWrite', 'cacheWrite1h'] as const

function Prices({ billing, onSaved }: { billing: Billing; onSaved: (next: Billing | null) => void }) {
  const { t } = useLingui()
  const [editing, setEditing] = useState<string | null>(null)
  const sourceName = (row: ModelRow) =>
    row.source === 'builtin'
      ? t`内置`
      : row.source === 'custom'
        ? t`自己填的`
        : row.source === 'local'
          ? t`本机模型`
          : t`没定价`
  const perM = (value: number | null | undefined) => (value === null || value === undefined ? '—' : usd(value))
  const labels: Record<(typeof PRICE_FIELDS)[number], string> = {
    input: t`输入`,
    output: t`输出`,
    cacheRead: t`缓存读`,
    cacheWrite: t`缓存写（5 分钟）`,
    cacheWrite1h: t`缓存写（1 小时）`,
  }
  const target = billing.models.find((row) => row.key === editing)
  return (
    <section className="kc-billing-section" aria-label={t`价目表`}>
      <h4 className="k-label">{t`价目表`}</h4>
      <p className="k-help">
        {t({
          message:
            '每百万 token 多少美元。内置的是官方价格页上的价；没定价的模型调用会被拒（不知道会花多少），填上价才能用。缓存价空着时按各家都不会超过的上界算。',
          context: 'tooltip',
        })}
      </p>
      <div className="kc-custom-caps">
        <table aria-label={t`价目表`}>
          <thead>
            <tr>
              <th scope="col">{t`模型`}</th>
              {PRICE_FIELDS.map((field) => (
                <th scope="col" key={field}>
                  {labels[field]}
                </th>
              ))}
              <th scope="col">{t`来源`}</th>
              <th scope="col" aria-label={t`操作`} />
            </tr>
          </thead>
          <tbody>
            {billing.models.map((row) => (
              <tr key={row.key} data-unpriced={row.priced ? undefined : 'true'}>
                <th scope="row">
                  {row.key}
                  {row.inUse && <small className="kc-billing-tag">{t`在用`}</small>}
                </th>
                {PRICE_FIELDS.map((field) => (
                  <td key={field}>{perM(row.price?.[field])}</td>
                ))}
                <td className={row.priced ? undefined : 'kc-billing-unpriced'}>
                  {row.priced ? sourceName(row) : t`没定价，调用会被拒`}
                </td>
                <td>
                  <Button size="sm" onClick={() => setEditing(row.key)}>
                    {t`改价`}
                  </Button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {target && (
        <PriceForm
          key={target.key}
          row={target}
          labels={labels}
          onDone={(next) => {
            if (next) onSaved(next)
            setEditing(null)
          }}
        />
      )}
    </section>
  )
}

function PriceForm({
  row,
  labels,
  onDone,
}: {
  row: ModelRow
  labels: Record<(typeof PRICE_FIELDS)[number], string>
  onDone: (next: Billing | null) => void
}) {
  const { t } = useLingui()
  const [draft, setDraft] = useState(() =>
    Object.fromEntries(PRICE_FIELDS.map((field) => [field, dollarText(row.price?.[field] ?? null)])),
  )
  const [maxOutput, setMaxOutput] = useState(String(row.price?.maxOutput ?? 64_000))
  const [problem, setProblem] = useState<string | null>(null)
  const parsed = PRICE_FIELDS.map((field) => dollarsOf(draft[field] ?? ''))
  const max = Number(maxOutput)
  const valid = !parsed.includes(undefined) && Number.isSafeInteger(max) && max > 0
  const save = async () => {
    if (!valid) return
    const [input, output, cacheRead, cacheWrite, cacheWrite1h] = parsed as (number | null)[]
    const price: Price = {
      input: input ?? null,
      output: output ?? null,
      cacheRead: cacheRead ?? null,
      cacheWrite: cacheWrite ?? null,
      cacheWrite1h: cacheWrite1h ?? null,
      maxOutput: max,
    }
    const next = await billingClient.setPrice(row.key, price)
    if (next) onDone(next)
    else setProblem(t`没有存上：本机服务没有答复，或价不对。`)
  }
  return (
    <form
      className="kc-billing-price"
      aria-label={t`改 ${row.key} 的价`}
      onSubmit={(event) => {
        event.preventDefault()
        void save()
      }}
    >
      <p className="k-help">{t`${row.key}：每百万 token 多少美元，空着是没给。输入、输出两项都要填才能调。`}</p>
      {PRICE_FIELDS.map((field) => (
        <label className="kc-alert-row kc-net-field" key={field}>
          <span className="kc-alert-label">{labels[field]}</span>
          <TextInput
            size="sm"
            inputMode="decimal"
            value={draft[field] ?? ''}
            aria-invalid={dollarsOf(draft[field] ?? '') === undefined}
            onChange={(event) => setDraft((current) => ({ ...current, [field]: event.target.value }))}
          />
        </label>
      ))}
      <label className="kc-alert-row kc-net-field">
        <span className="kc-alert-label">
          {t`最大输出`}
          <small>{t`一次最多输出多少 token，占用按它算`}</small>
        </span>
        <TextInput
          size="sm"
          inputMode="numeric"
          value={maxOutput}
          onChange={(event) => setMaxOutput(event.target.value)}
        />
      </label>
      {problem && (
        <p className="k-help" role="alert">
          {problem}
        </p>
      )}
      <div className="kc-alert-actions">
        {row.source === 'custom' && (
          <Button size="sm" onClick={() => void billingClient.resetPrice(row.key).then(onDone)}>
            {t`还原内置`}
          </Button>
        )}
        <Button size="sm" onClick={() => onDone(null)}>
          {t`取消`}
        </Button>
        <Button size="sm" type="submit" disabled={!valid}>
          {t`保存`}
        </Button>
      </div>
    </form>
  )
}

/** 账单按日、调用方或模型合计（服务给的是「日 × 调用方 × 模型」一行）。 */
function groupStatement(rows: readonly StatementRow[], by: Group): (StatementRow & { key: string })[] {
  const out = new Map<string, StatementRow & { key: string }>()
  for (const row of rows) {
    const key = by === 'day' ? row.day : by === 'caller' ? row.caller : row.model
    const sum = out.get(key)
    if (!sum) out.set(key, { ...row, key })
    else
      for (const field of [
        'calls',
        'unknown',
        'rejected',
        'input',
        'output',
        'cacheRead',
        'cacheWrite',
        'cost',
      ] as const)
        sum[field] += row[field]
  }
  return [...out.values()]
}

function Statement({ rows }: { rows: readonly StatementRow[] }) {
  const { t } = useLingui()
  const [by, setBy] = useState<Group>('day')
  const grouped = groupStatement(rows, by)
  const head = by === 'day' ? t`日期` : by === 'caller' ? t`调用方` : t`模型`
  return (
    <section className="kc-billing-section" aria-label={t`账单`}>
      <div className="kc-billing-head">
        <h4 className="k-label">{t`账单`}</h4>
        <Segmented
          size="sm"
          label={t`按什么合计`}
          value={by}
          options={[
            ['day', t`按日`],
            ['caller', t`按调用方`],
            ['model', t`按模型`],
          ]}
          onValue={(value) => setBy(value as Group)}
        />
      </div>
      <p className="k-help">
        {t({
          message:
            '最近 62 天、按本机时区的日子切。超时没结算的调用按占用记成已花费，标「未知用量」；被拒的调用没花钱，只记次数。',
          context: 'tooltip',
        })}
      </p>
      {grouped.length === 0 ? (
        <p className="k-help">{t`还没有调用记录。`}</p>
      ) : (
        <div className="kc-custom-caps">
          <table aria-label={t`账单`}>
            <thead>
              <tr>
                <th scope="col">{head}</th>
                <th scope="col">{t`调用`}</th>
                <th scope="col">{t`被拒`}</th>
                <th scope="col">{t`输入`}</th>
                <th scope="col">{t`输出`}</th>
                <th scope="col">{t`缓存读`}</th>
                <th scope="col">{t`缓存写`}</th>
                <th scope="col">{t`花费`}</th>
              </tr>
            </thead>
            <tbody>
              {grouped.map((row) => (
                <tr key={row.key}>
                  <th scope="row">{by === 'caller' ? callerName(row.key) : row.key}</th>
                  <td>
                    {count(row.calls)}
                    {row.unknown > 0 && <small className="kc-billing-tag">{t`${row.unknown} 次未知用量`}</small>}
                  </td>
                  <td>{count(row.rejected)}</td>
                  <td>{count(row.input)}</td>
                  <td>{count(row.output)}</td>
                  <td>{count(row.cacheRead)}</td>
                  <td>{count(row.cacheWrite)}</td>
                  <td>{usd(row.cost)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  )
}
