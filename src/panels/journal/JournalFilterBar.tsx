// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { Popover, PopoverContent, PopoverTrigger } from '@katana-ui/react'
import { ListFilter } from 'lucide-react'
import {
  NO_PLAYBOOK,
  PERIODS,
  rangeLabel,
  SOURCE_NAMES,
  type JournalFilter,
  ACCOUNT_SOURCES,
  type Account,
  type Playbook,
} from '@katanaview/ledger'
import { translateMessage } from '../../i18n/translate-message'
import { zonedClock } from '../../time/clock'
import { useDisplayZone } from '../../time/use-display-zone'
import { Button } from '../../ui/Button'
import { Select } from '../../ui/Select'
import { DateTimeInput } from '../../ui/DateTimeInput'
import type { PanelContext } from '../kit/types'
import { instrumentCode } from '../ledger-tables/ledger-view'
import { FILLS_OPTIONS } from '../ledger-tables/journal-view'
import { textOptions } from '../../i18n/text'
import { playbookLabel } from '../ledger-tables/PlaybookCell'

// 交易日志顶上那一行过滤（照 ATAS X Trading Journal，#232 实测）：时段、起止日期、账户、来源（手工 / 导入 / 模拟 / 回放 / 实盘，#253）、品种、剧本。
// 改的都是面板自己的设置，经 ctx.dispatch。时段不是「自定义」时，起止日期显示这个时段对应的日子；
// 手动改日期就切到「自定义」，从当前显示的这两天起。
// 矮面板（容器高不到 20rem，样式在 journal.css）里这一排收成页签行右边的一个「筛选」按钮，点开是弹层，里面放同样的控件；
// 有筛选生效时按钮上写着几项，弹层里一键清掉。高面板里按钮不画（display:none），还是摊开的一排。
// 成交精度（真实成交 / 按 K 线估算 / 两种都算，决策记录 0032）只在台账里有按 K 线估算的回放账户、或者已经选了别的时才出现。

// 下拉的选项 id 不用空串（Base UI 里空串容易跟「没选」混），「全部」在下拉里是 ALL，存进设置时还是空串。
const ALL = '__all'

export function JournalFilterBar({
  ctx,
  filter,
  now,
  accounts,
  instruments,
  playbooks,
  hasEstimated,
}: {
  ctx: PanelContext
  filter: JournalFilter
  now: number
  accounts: readonly Account[]
  instruments: readonly string[]
  playbooks: readonly Playbook[]
  hasEstimated: boolean
}) {
  const { t } = useLingui()
  const set = (key: string, value: string) => ctx.dispatch({ type: 'set', key, value })
  const shown = rangeLabel(filter, now, zonedClock(useDisplayZone()))
  const dateValue = (side: 'from' | 'to') => (filter.period === 'custom' ? filter[side] : (shown[side] ?? ''))
  const editDate = (side: 'from' | 'to', value: string) => {
    if (filter.period !== 'custom') {
      set('from', shown.from ?? '')
      set('to', shown.to ?? '')
      set('period', 'custom')
    }
    set(side, value)
  }
  // 选项里已经不存在的账户 / 品种 / 剧本（设置里还留着）：加一项占位，免得下拉里选中的东西凭空消失
  const withCurrent = (list: (readonly [string, string])[], current: string, unknown: string) =>
    current !== '' && !list.some(([id]) => id === current) ? [...list, [current, unknown] as const] : list
  const accountOptions = withCurrent(
    [[ALL, t`全部账户`], ...accounts.map((a) => [a.id, a.name] as const)],
    filter.account,
    t`（已删除的账户）`,
  )
  const sourceOptions: (readonly [string, string])[] = [
    [ALL, t`全部来源`],
    ...ACCOUNT_SOURCES.map((source) => [source, translateMessage(SOURCE_NAMES[source])] as const),
  ]
  const instrumentOptions = withCurrent(
    [[ALL, t`全部品种`], ...instruments.map((ref) => [ref, instrumentCode(ref)] as const)],
    filter.instrument,
    ctx.instance.kind === 'accounts' ? '—' : filter.instrument,
  )
  const playbookOptions = withCurrent(
    [[ALL, t`全部剧本`], [NO_PLAYBOOK, t`没有剧本`], ...playbooks.map((p) => [p.id, playbookLabel(p)] as const)],
    filter.playbook,
    t`（已删除的剧本）`,
  )
  const embedded = ctx.instance.kind === 'accounts'
  const showFills = hasEstimated || filter.fills !== 'real'
  // 生效的项：账户（账户面板里固定在这个账户）与来源（账户面板里不出现）不算
  const active = [
    filter.period !== 'all',
    !embedded && filter.account !== '',
    !embedded && filter.source !== '',
    filter.instrument !== '',
    filter.playbook !== '',
    showFills && filter.fills !== 'real',
  ].filter(Boolean).length
  const clear = () => {
    set('period', 'all')
    set('from', '')
    set('to', '')
    if (!embedded) {
      set('account', '')
      set('source', '')
    }
    set('instrument', '')
    set('playbook', '')
    set('fills', 'real')
  }
  const fields = (
    <>
      <Select
        label={t`时段`}
        width={104}
        value={filter.period}
        options={PERIODS.map(([id, name]) => [id, translateMessage(name)] as const)}
        onValue={(value) => set('period', value)}
      />
      <DateTimeInput label={t`起始`} size="sm" date={dateValue('from')} onDate={(value) => editDate('from', value)} />
      <span className="kc-jr-dash" aria-hidden="true">
        –
      </span>
      <DateTimeInput label={t`截止`} size="sm" date={dateValue('to')} onDate={(value) => editDate('to', value)} />
      {ctx.instance.kind !== 'accounts' && (
        <Select
          label={t`账户`}
          width={136}
          value={filter.account || ALL}
          options={accountOptions}
          onValue={(value) => set('account', value === ALL ? '' : value)}
        />
      )}
      {ctx.instance.kind !== 'accounts' && (
        <Select
          label={t`来源`}
          width={104}
          value={filter.source || ALL}
          options={sourceOptions}
          onValue={(value) => set('source', value === ALL ? '' : value)}
        />
      )}
      {showFills && (
        <Select
          label={t`成交精度`}
          width={120}
          value={filter.fills || 'all'}
          options={textOptions(FILLS_OPTIONS)}
          onValue={(value) => set('fills', value)}
        />
      )}
      <Select
        label={t`品种`}
        width={148}
        value={filter.instrument || ALL}
        options={instrumentOptions}
        onValue={(value) => set('instrument', value === ALL ? '' : value)}
      />
      <Select
        label={t`剧本`}
        width={136}
        value={filter.playbook || ALL}
        options={playbookOptions}
        onValue={(value) => set('playbook', value === ALL ? '' : value)}
      />
    </>
  )
  return (
    <>
      <div className="kc-jr-filters" role="group" aria-label={t`过滤`}>
        {fields}
      </div>
      <Popover>
        <PopoverTrigger asChild>
          <Button size="sm" className="kc-jr-filter-btn" data-active={active > 0 ? '' : undefined}>
            <ListFilter aria-hidden="true" />
            {t`筛选`}
            {active > 0 && <b className="kc-jr-filter-count">{active}</b>}
          </Button>
        </PopoverTrigger>
        <PopoverContent align="end" side="bottom" aria-label={t`筛选`} className="kc-jr-filter-pop">
          <div className="kc-jr-filter-fields" role="group" aria-label={t`过滤`}>
            {fields}
          </div>
          <Button size="sm" variant="link" disabled={active === 0} onClick={clear}>
            {t`清除筛选`}
          </Button>
        </PopoverContent>
      </Popover>
    </>
  )
}
