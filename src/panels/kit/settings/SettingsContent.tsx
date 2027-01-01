// SPDX-License-Identifier: AGPL-3.0-only
import { textOf, textOptions, type Text } from '../../../i18n/text'
import { ArrowDown, ArrowUp, RotateCcw, Trash2 } from 'lucide-react'
import { useSelector } from '@tanstack/react-store'
import { Fragment, useState } from 'react'
import { useLingui } from '@lingui/react/macro'
import type { Account } from '@katanaview/ledger'
import { rulesFor } from '@katanaview/market/rules'
import { Button } from '../../../ui/Button'
import { Checkbox } from '../../../ui/Checkbox'
import { IconButton } from '../../../ui/IconButton'
import { NumberInput } from '../../../ui/NumberInput'
import { MultiSelect } from '../../../ui/MultiSelect'
import { Select } from '../../../ui/Select'
import { TextInput } from '../../../ui/TextInput'
import { Toggle } from '../../../ui/Toggle'
import { columnGroupOf } from '../table/column-groups'
import { orderedTools, resolveColumns, textMaxLength } from '../config'
import { usePanelHost } from '../host'
import { PanelState } from '../PanelState'
import { accountChoices } from '../order/position-accounts'
import { usePanelSource, useResolvedSymbol } from '../symbol/resolve-symbol'
import { PANEL_OBJECT, type SettingsGroup, type SettingsObject, type SettingsTab } from './settings-model'
import type { FieldSpec, LayerInput, LayerParams, PanelContext } from '../types'

// 设置栏的内容（#352）：一个图层的一页，或面板本体的一个页签。外壳（标题、对象菜单、页签、关闭）在 SettingsDock。
// 字段行照 OpenMarket 设置栏：名称加一行灰字说明在左，控件在右；改动即时生效，都走 ctx.dispatch，和 Agent 同一条通道。
// 模板不在这里：在工具条的「模板」菜单与模板管理窗。

/** 选项里带台账账户的下拉（持仓账户）：固定项在前，账户跟在后面；选着的账户后来归档了就还留着它的名字，不静默改成别的。 */
function AccountSelect({
  field,
  value,
  onValue,
}: {
  field: Extract<FieldSpec, { type: 'enum' }>
  value: string
  onValue: (value: string) => void
}) {
  const { t } = useLingui()
  const host = usePanelHost()
  useSelector(host.ledger.store, (state) => state.version)
  const accounts = accountChoices(
    host.ledger.queryAll({ kind: 'accounts' }) as Pick<Account, 'id' | 'name' | 'archivedAt' | 'source'>[],
    field.accounts ?? 'position-lines',
  )
  const options: (readonly [string, string])[] = [
    ...textOptions(field.options),
    ...accounts.map((account) => [account.id, account.name] as const),
  ]
  if (!options.some(([id]) => id === value)) options.push([value, t`已不存在的账户`])
  return <Select label={textOf(field.label)} value={value} options={options} onValue={onValue} />
}

export function SettingsContent({
  ctx,
  object,
  tab,
  onTarget,
}: {
  ctx: PanelContext
  object: SettingsObject
  tab: SettingsTab | null
  onTarget: (target: string) => void
}) {
  const { t } = useLingui()
  if (object.kind === 'layer') return <LayerPage ctx={ctx} object={object} onRemoved={() => onTarget(PANEL_OBJECT)} />
  if (!tab) return <PanelState tag={t`无设置`} title={t`这个面板没有可调的设置`} />
  const actions = tab.actions?.(ctx, tab.id)
  if (tab.kind === 'columns')
    return (
      <>
        {actions}
        <ColumnsSection ctx={ctx} />
      </>
    )
  if (tab.kind === 'toolbar') return <ToolbarSection ctx={ctx} />
  return (
    <>
      {actions}
      {tab.groups.map((group) => (
        <GroupBlock key={group.id} ctx={ctx} tab={tab} group={group} />
      ))}
    </>
  )
}

function GroupBlock({ ctx, tab, group }: { ctx: PanelContext; tab: SettingsTab; group: SettingsGroup }) {
  const { t } = useLingui()
  const source = usePanelSource(ctx.instance.symbol, ctx.instance.id)
  const fields = group.fields.filter((field) => field.needs !== 'adjust' || source?.adjust === true)
  const overridden = group.fields.some((field) => field.key in ctx.instance.config.settings)
  const reset = () => {
    if (group.resetsTab) {
      ctx.dispatch({ type: 'resetTab', tab: tab.id })
      return
    }
    for (const field of group.fields) ctx.dispatch({ type: 'set', key: field.key, value: field.default })
  }
  // 页签只有一组时组名就是页签名，不重复写；分了几组的页签才写组名。
  const named = tab.groups.length > 1
  return (
    <div className="kc-settings-section" data-section={group.id}>
      {/* 没有名字的小节不画标题行，内容跟左侧第一个页签齐平（#2556）。 */}
      {/* 只有一组的页签，「重置」就是底栏的「恢复默认」（#1832），不在页里再放一个；分了几组的才按组重置。 */}
      {named && (
        <div className="kc-settings-section-head">
          <span className="k-label">{group.name}</span>
          <Button variant="ghost" size="sm" className="kc-section-reset" disabled={!overridden} onClick={reset}>
            <RotateCcw />
            {t`重置`}
          </Button>
        </div>
      )}
      {fields.map((field) => (
        <FieldRow key={field.key} ctx={ctx} field={field} />
      ))}
    </div>
  )
}

/** 图层（图上的一个指标）：显示开关、参数（按指标定义生成，只存与默认不同的项）、从图上移除。 */
function LayerPage({ ctx, object, onRemoved }: { ctx: PanelContext; object: SettingsObject; onRemoved: () => void }) {
  const { t } = useLingui()
  const layer = object.layer!
  const inputs = ctx.spec.layerInputs?.(layer) ?? t`这个图层没有参数`
  const copy = ctx.spec.layerCopy ?? { show: t`在图上显示`, remove: t`从图上移除` }
  const params = layer.params ?? {}
  const setParam = (input: LayerInput, value: LayerParams[string]) => {
    const next = { ...params }
    if (value === input.default) delete next[input.key]
    else next[input.key] = value
    ctx.dispatch({ type: 'layer', id: layer.id, params: next })
  }
  return (
    <>
      <div className="kc-settings-section">
        <div className="kc-settings-section-head">
          <span className="k-label">{t`显示`}</span>
        </div>
        <div className="kc-field">
          <span className="kc-field-label">
            <span className="kc-field-name">{copy.show}</span>
          </span>
          <span className="kc-field-control">
            <Toggle
              checked={!layer.hidden}
              label={copy.show}
              onChange={(checked) => ctx.dispatch({ type: 'layer', id: layer.id, hidden: !checked })}
            />
          </span>
        </div>
      </div>
      <div className="kc-settings-section">
        <div className="kc-settings-section-head">
          {/* 参数的重置就是底栏的「恢复默认」（settings-model 的 pageReset，#1832），不在页里再放一个。 */}
          <span className="k-label">{t`参数`}</span>
        </div>
        {typeof inputs === 'string' ? (
          <PanelState tag={t`无参数`} title={inputs} />
        ) : inputs.length === 0 ? (
          <p className="kc-muted">{t`这个指标没有可调参数。`}</p>
        ) : (
          inputs.map((input) => (
            <LayerInputRow
              key={input.key}
              input={input}
              value={params[input.key] ?? input.default}
              overridden={input.key in params}
              onValue={(value) => setParam(input, value)}
            />
          ))
        )}
      </div>
      <div className="kc-settings-section kc-settings-danger">
        <Button
          variant="danger"
          size="sm"
          onClick={() => {
            ctx.dispatch({ type: 'layer', id: layer.id, remove: true })
            onRemoved()
          }}
        >
          <Trash2 />
          {copy.remove}
        </Button>
      </div>
    </>
  )
}

function LayerInputRow({
  input,
  value,
  overridden,
  onValue,
}: {
  input: LayerInput
  value: LayerParams[string]
  overridden: boolean
  onValue: (value: LayerParams[string]) => void
}) {
  const label = textOf(input.label)
  let control
  let stacked = false
  if (input.type === 'number') {
    const fit = (next: number) =>
      Number((Math.round(Math.min(input.max, Math.max(input.min, next)) / input.step) * input.step).toFixed(10))
    control = (
      <NumberInput
        label={label}
        value={Number(value)}
        min={input.min}
        max={input.max}
        step={input.step}
        width={FIELD_NUMBER_WIDTH}
        onValue={(next) => onValue(fit(next))}
      />
    )
  } else if (input.type === 'enum') {
    // 存的不在选项里（选项改过、Agent 塞了别的）就按默认显示，跟面板读参数时一样。
    const known = input.options.some(([id]) => id === value) ? String(value) : String(input.default)
    stacked = isWide(input.options)
    control = (
      <Select
        label={label}
        value={known}
        options={textOptions(input.options)}
        onValue={onValue}
        width={stacked ? undefined : FIELD_SELECT_WIDTH}
      />
    )
  } else if (input.type === 'color') {
    // 只认 #rrggbb；存的不是（Agent、导入的模板塞了别的）就按默认显示。
    const color = /^#[0-9a-f]{6}$/i.test(String(value)) ? String(value) : input.default
    control = (
      <span className="kc-field-color">
        <span className="k-help">{color}</span>
        <input type="color" aria-label={label} value={color} onChange={(event) => onValue(event.target.value)} />
      </span>
    )
  } else control = <Toggle checked={value === true} onChange={onValue} label={label} />
  return (
    <div className={`kc-field${stacked ? ' is-stacked' : ''}`}>
      <span className="kc-field-label">
        <span className="kc-field-name">{label}</span>
        {overridden && <ResetItem onClick={() => onValue(input.default)} />}
      </span>
      <span className="kc-field-control">{control}</span>
    </div>
  )
}

/** 数字框与下拉在设置栏里的宽度（栏默认 280px，去掉两侧 16px 的边距还剩 248px，名称占一半左右）。 */
// 132 = 下拉的宽：数字框与下拉同宽，左右两边都对齐（#2556；原来 96，左边缘比下拉靠右 36px）。开关与色块照旧靠右，名称那一侧才放得下长名字。
const FIELD_NUMBER_WIDTH = 132
const FIELD_SELECT_WIDTH = 132
/** 选项名长的下拉（半数以上字放不进 132px 的触发器）改成名称在上、下拉占满一行。 */
const isWide = (options: readonly (readonly [string, Text])[]) => options.some(([, text]) => textOf(text).length > 9)

/** 改过的项名称后面的小图标：把这一项改回默认。 */
function ResetItem({ onClick }: { onClick: () => void }) {
  const { t } = useLingui()
  return (
    <IconButton label={t`恢复默认`} className="kc-field-reset" onClick={onClick}>
      <RotateCcw />
    </IconButton>
  )
}

/** 全局设置的文本框：值在个人偏好里，所有带这个字段的面板共用。 */
function PrefText({ pref, label, placeholder }: { pref: 'confirmAbove'; label: string; placeholder?: string }) {
  const host = usePanelHost()
  const value = useSelector(host.store, (state) => state.prefs[pref])
  return (
    <TextInput
      aria-label={label}
      value={value}
      maxLength={24}
      placeholder={placeholder}
      inputMode="decimal"
      onChange={(event) => host.setConfirmAbove(event.target.value)}
    />
  )
}

/** 全局设置的开关：值在个人偏好里。 */
function PrefToggle({ label }: { label: string }) {
  const host = usePanelHost()
  const value = useSelector(host.store, (state) => state.prefs.nativeBracketAttach)
  return <Toggle checked={value} onChange={host.setNativeBracketAttach} label={label} />
}

/** 字段有显示条件（FieldBase.requires）时才查品种：品种目录没到、认不得品种都当不满足。没条件的字段不挂这个钩子（不碰品种目录）。 */
function ConditionalFieldRow(props: { ctx: PanelContext; field: FieldSpec }) {
  const resolved = useResolvedSymbol(props.ctx.instance.symbol)
  // 规则随日期变（新股前几天不设涨跌幅、风险警示换幅度）：打开设置时取一次就够。
  const [openedAt] = useState(() => Date.now())
  if (resolved.state !== 'ready') return null
  const rules = rulesFor(resolved.instrument, openedAt)
  return rules !== null && rules.priceLimitPercent !== null ? <FieldRowBody {...props} /> : null
}

function FieldRow(props: { ctx: PanelContext; field: FieldSpec }) {
  return props.field.requires ? <ConditionalFieldRow {...props} /> : <FieldRowBody {...props} />
}

function FieldRowBody({ ctx, field }: { ctx: PanelContext; field: FieldSpec }) {
  const { t } = useLingui()
  const label = textOf(field.label)
  const value = ctx.settings[field.key]
  const overridden = field.key in ctx.instance.config.settings
  const set = (next: unknown) => ctx.dispatch({ type: 'set', key: field.key, value: next as never })
  const blocked = ctx.spec.fieldBlocked?.(field.key, ctx) ?? null
  let control
  // 名称在上、控件占满下一行：控件宽（多选勾一排、文本框、选项名长的下拉）放不进右边那一列的。
  let stacked = false
  switch (field.type) {
    case 'bool':
      control = field.pref ? (
        <PrefToggle label={label} />
      ) : (
        <Toggle checked={value === true} onChange={set} label={label} disabled={field.disabledWhen?.(ctx.settings)} />
      )
      break
    case 'number':
      control = (
        <NumberInput
          label={label}
          value={Number(value)}
          onValue={set}
          unit={field.unit && textOf(field.unit)}
          min={field.min}
          max={field.max}
          step={field.step}
          width={FIELD_NUMBER_WIDTH}
          disabled={field.disabledWhen?.(ctx.settings)}
          autoValue={field.auto}
          // 英文「Auto」：TradingView 设置里「自动」一律写 Auto（待核对：ATAS 的 Smart DOM 设置页没读到同类项）
          autoText={field.auto === undefined ? undefined : t`自动`}
        />
      )
      break
    case 'enum':
      stacked = field.accounts !== undefined || isWide(field.options)
      control = field.accounts ? (
        <AccountSelect field={field} value={String(value)} onValue={set} />
      ) : (
        <Select
          label={label}
          value={String(value)}
          options={textOptions(
            field.accepts && !field.options.some(([option]) => option === value)
              ? [...field.options, [String(value), String(value)]]
              : field.options,
          )}
          swatches={field.swatches}
          onValue={set}
          disabled={blocked !== null || field.disabledWhen?.(ctx.settings) === true}
          width={stacked ? undefined : FIELD_SELECT_WIDTH}
        />
      )
      break
    case 'multi': {
      const list = Array.isArray(value) ? value : []
      stacked = true
      if (field.dropdown) {
        control = (
          <MultiSelect
            label={label}
            values={list}
            options={textOptions(field.options)}
            onValues={set}
            empty={textOf(field.dropdown.empty)}
          />
        )
        break
      }
      control = (
        <span className="kc-field-multi" role="group" aria-label={label}>
          {field.options.map(([option, text]) => (
            <Checkbox
              key={option}
              checked={list.includes(option)}
              onChange={(checked) => set(checked ? [...list, option] : list.filter((item) => item !== option))}
            >
              {textOf(text)}
            </Checkbox>
          ))}
        </span>
      )
      break
    }
    case 'text':
      stacked = true
      control =
        field.pref === 'confirmAbove' ? (
          <PrefText
            pref={field.pref}
            label={label}
            placeholder={field.placeholder === undefined ? undefined : textOf(field.placeholder)}
          />
        ) : (
          <TextInput
            aria-label={label}
            value={String(value)}
            maxLength={textMaxLength(field.maxLength)}
            placeholder={field.placeholder === undefined ? undefined : textOf(field.placeholder)}
            onChange={(event) => set(event.target.value)}
          />
        )
      break
    case 'color':
      control = (
        <span className="kc-field-color">
          <span className="k-help">{value ? String(value) : t`主题色`}</span>
          <input
            type="color"
            aria-label={label}
            value={value ? String(value) : '#808080'}
            onChange={(event) => set(event.target.value)}
          />
        </span>
      )
      break
  }
  return (
    <div
      className={`kc-field${stacked ? ' is-stacked' : ''}`}
      title={field.tip === undefined ? undefined : textOf(field.tip)}
    >
      <span className="kc-field-label">
        <span className="kc-field-name">
          {label}
          {field.sync === 'interval' && (
            <small title={t({ message: `同一联动组的图表一起改（工作区同步开关里的「周期」）`, context: 'tooltip' })}>
              {t({ message: `联动组同步`, context: 'tooltip' })}
            </small>
          )}
        </span>
        {overridden && (
          <ResetItem onClick={() => ctx.dispatch({ type: 'set', key: field.key, value: field.default })} />
        )}
        {(blocked ?? field.hint) && (
          <span className="kc-field-hint">
            {blocked ?? (field.hint === undefined ? undefined : textOf(field.hint))}
          </span>
        )}
      </span>
      <span className="kc-field-control">{control}</span>
    </div>
  )
}

function MoveButtons({
  index,
  count,
  onMove,
  label,
}: {
  index: number
  count: number
  onMove: (to: number) => void
  label: string
}) {
  const { t } = useLingui()
  return (
    <span className="kc-move">
      <IconButton label={t`${label}上移`} disabled={index === 0} onClick={() => onMove(index - 1)}>
        <ArrowUp />
      </IconButton>
      <IconButton label={t`${label}下移`} disabled={index === count - 1} onClick={() => onMove(index + 1)}>
        <ArrowDown />
      </IconButton>
    </span>
  )
}

function ColumnsSection({ ctx }: { ctx: PanelContext }) {
  const { t } = useLingui()
  const specs = ctx.spec.columns ?? []
  const allColumns = resolveColumns(specs, ctx.instance.config.columns)
  const columns = allColumns.filter((c) => ctx.spec.columnInView?.(c.id, ctx.instance.config) ?? true)
  return (
    <div className="kc-list-editor" data-view-columns={ctx.spec.columnInView ? true : undefined}>
      <div className="kc-list-head">
        <span>{t`显示`}</span>
        <span>{t`列`}</span>
        <span>{t`宽`}</span>
        <span>{t`顺序`}</span>
      </div>
      {columns.map((column, index) => {
        const spec = specs.find((item) => item.id === column.id)!
        // 分组：一组列前面一行组名，能整组勾；列被挪散了的，每段前面各一行。
        const group = columnGroupOf(spec)
        const previous = index > 0 ? columnGroupOf(specs.find((item) => item.id === columns[index - 1].id)) : undefined
        const members = group
          ? columns.filter((item) => columnGroupOf(specs.find((s) => s.id === item.id)) === group)
          : []
        const allShown = members.every((item) => item.visible)
        return (
          <Fragment key={column.id}>
            {group && group !== previous && (
              <div className="kc-list-row is-group" data-testid="column-group">
                <Checkbox
                  checked={allShown}
                  label={t`整组显示：${textOf(group)}`}
                  onChange={(checked) => {
                    for (const item of members)
                      if (item.visible !== checked && !specs.find((s) => s.id === item.id)?.fixed)
                        ctx.dispatch({ type: 'column', id: item.id, visible: checked })
                  }}
                />
                <span>
                  {textOf(group)}
                  <small>{t`${members.filter((item) => item.visible).length} / ${members.length}`}</small>
                </span>
              </div>
            )}
            <div className="kc-list-row">
              <Checkbox
                checked={column.visible}
                label={t`${textOf(spec.label)}显示`}
                disabled={spec.fixed}
                onChange={(checked) => ctx.dispatch({ type: 'column', id: column.id, visible: checked })}
              />
              <span>
                {textOf(spec.label)}
                {spec.fixed && <small>{t`固定`}</small>}
              </span>
              <NumberInput
                label={t`${textOf(spec.label)}宽度`}
                value={column.width}
                min={24}
                max={480}
                onValue={(width) => ctx.dispatch({ type: 'column', id: column.id, width })}
                width={64}
                unit="px"
              />
              <MoveButtons
                index={index}
                count={columns.length}
                onMove={(to) =>
                  ctx.dispatch({ type: 'moveColumn', id: column.id, to: allColumns.indexOf(columns[to]!) })
                }
                label={textOf(spec.label)}
              />
            </div>
          </Fragment>
        )
      })}
    </div>
  )
}

function ToolbarSection({ ctx }: { ctx: PanelContext }) {
  const { t } = useLingui()
  const entries = orderedTools(ctx.spec.tools ?? [], ctx.instance.config.toolbar)
  return (
    <div className="kc-list-editor">
      <div className="kc-list-head">
        <span>{t`显示`}</span>
        <span>{t`工具`}</span>
        <span>{t({ message: '位置', context: 'side' })}</span>
        <span>{t`顺序`}</span>
      </div>
      {entries.map(({ tool, hidden }, index) => (
        <div className="kc-list-row" key={tool.id}>
          <Checkbox
            checked={!hidden}
            label={t`${textOf(tool.label)}显示`}
            disabled={tool.keep}
            onChange={(checked) => ctx.dispatch({ type: 'tool', id: tool.id, hidden: !checked })}
          />
          <span>
            {textOf(tool.label)}
            {tool.keep && <small>{t`常驻`}</small>}
          </span>
          <span className="kc-muted">{tool.side === 'left' ? t`左组` : t`右组`}</span>
          <MoveButtons
            index={index}
            count={entries.length}
            onMove={(to) => ctx.dispatch({ type: 'moveTool', id: tool.id, to })}
            label={textOf(tool.label)}
          />
        </div>
      ))}
      <footer className="kc-list-foot">
        <Button size="sm" onClick={() => ctx.dispatch({ type: 'showAllTools' })}>
          {t`全部显示`}
        </Button>
      </footer>
    </div>
  )
}
