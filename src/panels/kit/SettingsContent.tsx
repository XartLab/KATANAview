// SPDX-License-Identifier: AGPL-3.0-only
import { textOf, textOptions, type Text } from '../../i18n/text'
import { ArrowDown, ArrowUp, RotateCcw, Trash2 } from 'lucide-react'
import { useSelector } from '@tanstack/react-store'
import { useContext, useState } from 'react'
import { useLingui } from '@lingui/react/macro'
import type { Account } from '@katanaview/ledger'
import { rulesFor } from '@katanaview/market'
import { Button } from '../../ui/Button'
import { Checkbox } from '../../ui/Checkbox'
import { IconButton } from '../../ui/IconButton'
import { NumberInput } from '../../ui/NumberInput'
import { MultiSelect } from '../../ui/MultiSelect'
import { Select } from '../../ui/Select'
import { TextInput } from '../../ui/TextInput'
import { Toggle } from '../../ui/Toggle'
import { orderedTools, resolveColumns, toolbarOf } from './config'
import { usePanelHost } from './host'
import { PanelState } from './PanelState'
import { PREF_FIELDS } from './pref-fields'
import { SettingsHoverContext } from './settings-hover'
import { accountChoices } from './position-accounts'
import { usePanelSource, useResolvedSymbol } from './resolve-symbol'
import {
  PANEL_OBJECT,
  fieldRows,
  resetLayerParams,
  rowMatches,
  visibleFields,
  type FieldRow,
  type SettingsGroup,
  type SettingsObject,
  type SettingsTab,
} from './settings-model'
import type { FieldSpec, LayerInput, LayerParams, PanelContext } from './types'

// 设置窗的内容（#1745）：一个图层的一页，或面板本体的一个分类。外壳（标题、左边分类、搜索、底栏）在 SettingsWindow。
// 字段行照 TradingView 设置窗：名称在左、控件在右，行里不放说明（说明在窗底的说明区，悬停或聚焦那一行时显示）；
// 改动即时生效，都走 ctx.dispatch，和 Agent 同一条通道。模板在窗的左下角。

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
  return <Select label={textOf(field.label)} value={value} options={options} onValue={onValue} width={220} />
}

export function SettingsContent({
  ctx,
  object,
  tab,
  onTarget,
  query = '',
}: {
  ctx: PanelContext
  object: SettingsObject
  tab: SettingsTab | null
  onTarget: (target: string) => void
  /** 搜索词：只画名称里有它的行，一组里一行也没有就连组名一起收起；没有设置项的页（列、工具条、未实装）不画。 */
  query?: string
}) {
  const { t } = useLingui()
  if (object.kind === 'layer') return <LayerPage ctx={ctx} object={object} onRemoved={() => onTarget(PANEL_OBJECT)} />
  if (!tab) return <PanelState tag={t`无设置`} title={t`这个面板没有可调的设置`} />
  if (query.trim() !== '' && (tab.kind !== 'fields' || tab.placeholder)) return null
  if (tab.placeholder) return <PanelState tag={t`未实装`} title={t`这一页的设置还没有做`} />
  if (tab.kind === 'columns') return <ColumnsSection ctx={ctx} />
  if (tab.kind === 'toolbar') return <ToolbarSection ctx={ctx} />
  return (
    <>
      {tab.groups.map((group) => (
        <GroupBlock key={group.id} ctx={ctx} tab={tab} group={group} query={query} />
      ))}
    </>
  )
}

function GroupBlock({
  ctx,
  tab,
  group,
  query,
}: {
  ctx: PanelContext
  tab: SettingsTab
  group: SettingsGroup
  query: string
}) {
  const { t } = useLingui()
  const source = usePanelSource(ctx.instance.symbol, ctx.instance.id)
  const shown = visibleFields(group.fields, ctx.settings).filter(
    (field) => field.needs !== 'adjust' || source?.adjust === true,
  )
  const rows = fieldRows(shown).filter((row) => rowMatches(row, query))
  if (rows.length === 0) return null
  const resettable = group.fields.filter((field) => !field.pref)
  const overridden = resettable.some((field) => field.key in ctx.instance.config.settings)
  const reset = () => {
    if (group.resetsTab) {
      ctx.dispatch({ type: 'resetTab', tab: tab.id })
      return
    }
    for (const field of resettable) ctx.dispatch({ type: 'set', key: field.key, value: field.default })
  }
  // 页签只有一组时组名就是页签名，不重复写；分了几组的页签才写组名。
  const named = tab.groups.length > 1
  const title = ctx.spec.groupTitle?.(group.source, ctx.settings) ?? group.name
  return (
    <div className="kc-settings-section" data-section={group.id}>
      <div className="kc-settings-section-head">
        <span className="k-label">{named ? title : ''}</span>
        <button type="button" className="kc-section-reset" disabled={!overridden} onClick={reset}>
          <RotateCcw />
          {t`重置`}
        </button>
      </div>
      {rows.map((row) => (
        <FieldRow key={row.field.key} ctx={ctx} row={row} />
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
  const kept = resetLayerParams(params, inputs)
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
          <span className="k-label">{t`参数`}</span>
          {typeof inputs !== 'string' && inputs.length > 0 && (
            <button
              type="button"
              className="kc-section-reset"
              disabled={Object.keys(params).length === Object.keys(kept).length}
              onClick={() => ctx.dispatch({ type: 'layer', id: layer.id, params: kept })}
            >
              <RotateCcw />
              {t`重置`}
            </button>
          )}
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

/**
 * 数字框与下拉在设置窗里的宽度。窗宽 920（原型定的，待用户看过）减去左边分类 208、内容区两侧边距各 24，剩约 664px，名称占左边，
 * 控件列取 200 / 120。这两个数没有组件卡出处，凭眼睛定，待用户看过。
 */
const FIELD_NUMBER_WIDTH = 120
const FIELD_SELECT_WIDTH = 200
/** 选项名长的下拉（半数以上字放不进 200px 的触发器）改成名称在上、下拉占满一行。 */
const isWide = (options: readonly (readonly [string, Text])[]) => options.some(([, text]) => textOf(text).length > 14)

/** 改过的项名称后面的小图标：把这一项改回默认。 */
function ResetItem({ onClick }: { onClick: () => void }) {
  const { t } = useLingui()
  return (
    <IconButton label={t`恢复默认`} className="kc-field-reset" onClick={onClick}>
      <RotateCcw />
    </IconButton>
  )
}

/** 全局设置的开关：值在个人偏好里，所有带这个字段的面板共用（怎么读写登记在 pref-fields.ts）。 */
function PrefToggle({ pref, label }: { pref: NonNullable<FieldSpec['pref']>; label: string }) {
  const host = usePanelHost()
  const on = useSelector(host.store, (state) => PREF_FIELDS[pref].read(state.prefs))
  return <Toggle checked={on} onChange={(next) => PREF_FIELDS[pref].write(host, next)} label={label} />
}

/** 字段有显示条件（FieldBase.requires）时才查品种：品种目录没到、认不得品种都当不满足。没条件的字段不挂这个钩子（不碰品种目录）。 */
function ConditionalFieldRow(props: { ctx: PanelContext; row: FieldRow }) {
  const resolved = useResolvedSymbol(props.ctx.instance.symbol)
  // 规则随日期变（新股前几天不设涨跌幅、风险警示换幅度）：打开设置时取一次就够。
  const [openedAt] = useState(() => Date.now())
  if (resolved.state !== 'ready') return null
  const rules = rulesFor(resolved.instrument, openedAt)
  return rules !== null && rules.priceLimitPercent !== null ? <FieldRowBody {...props} /> : null
}

function FieldRow(props: { ctx: PanelContext; row: FieldRow }) {
  return props.row.field.requires ? <ConditionalFieldRow {...props} /> : <FieldRowBody {...props} />
}

/** 涨、跌两个色块里的一个：留空是跟主题，色块上显示一个灰色占位。 */
function ColorSwatch({
  field,
  value,
  onValue,
}: {
  field: FieldSpec
  value: unknown
  onValue: (value: string) => void
}) {
  // 留空是跟主题：色块上画主题里实际用的那个颜色（涨绿跌红），不画灰块（用户看到一排灰块分不出涨跌，2026-11-11）。
  const themed =
    field.type === 'color' && field.themeVar && typeof document !== 'undefined'
      ? getComputedStyle(document.documentElement).getPropertyValue(field.themeVar).trim()
      : ''
  return (
    <input
      type="color"
      aria-label={textOf(field.label)}
      value={typeof value === 'string' && value ? value : /^#[0-9a-f]{6}$/i.test(themed) ? themed : '#808080'}
      onChange={(event) => onValue(event.target.value)}
    />
  )
}

function FieldRowBody({ ctx, row }: { ctx: PanelContext; row: FieldRow }) {
  const { t } = useLingui()
  const { field, partner } = row
  const label = textOf(field.label)
  const rowName = field.rowLabel === undefined ? label : textOf(field.rowLabel)
  const value = ctx.settings[field.key]
  const overridden =
    field.key in ctx.instance.config.settings || (partner !== undefined && partner.key in ctx.instance.config.settings)
  const set = (next: unknown) => ctx.dispatch({ type: 'set', key: field.key, value: next as never })
  const hover = useContext(SettingsHoverContext)
  const tip = field.tip === undefined ? null : textOf(field.tip)
  const report = () => hover({ name: rowName, tip })
  const blocked = ctx.spec.fieldBlocked?.(field.key, ctx) ?? null
  let control
  // 名称在上、控件占满下一行：控件宽（多选勾一排、文本框、选项名长的下拉）放不进右边那一列的。
  let stacked = false
  switch (field.type) {
    case 'bool':
      control = field.pref ? (
        <PrefToggle pref={field.pref} label={label} />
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
      stacked = isWide(field.options)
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
          disabled={blocked !== null}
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
      control = (
        <TextInput
          aria-label={label}
          value={String(value)}
          maxLength={field.maxLength ?? 200}
          placeholder={field.placeholder === undefined ? undefined : textOf(field.placeholder)}
          onChange={(event) => set(event.target.value)}
        />
      )
      break
    case 'color':
      control = partner ? (
        // 涨、跌两个色块一行（TradingView 的 Body / Borders / Wick 那样）；留空是跟主题。
        <span className="kc-field-color is-pair">
          <ColorSwatch field={field} value={value} onValue={set} />
          <ColorSwatch
            field={partner}
            value={ctx.settings[partner.key]}
            onValue={(next) => ctx.dispatch({ type: 'set', key: partner.key, value: next })}
          />
        </span>
      ) : (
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
      data-field={field.key}
      onPointerEnter={report}
      onFocusCapture={report}
    >
      <span className="kc-field-label">
        <span className="kc-field-name">
          {rowName}
          {field.sync === 'interval' && (
            <small title={t({ message: `同一联动组的图表一起改（工作区同步开关里的「周期」）`, context: 'tooltip' })}>
              {t({ message: `联动组同步`, context: 'tooltip' })}
            </small>
          )}
        </span>
        {overridden && !field.pref && (
          <ResetItem
            onClick={() => {
              ctx.dispatch({ type: 'set', key: field.key, value: field.default })
              if (partner) ctx.dispatch({ type: 'set', key: partner.key, value: partner.default })
            }}
          />
        )}
        {blocked && <span className="kc-field-hint">{blocked}</span>}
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
  const columns = resolveColumns(specs, ctx.instance.config.columns)
  return (
    <div className="kc-list-editor">
      <div className="kc-list-head">
        <span>{t`显示`}</span>
        <span>{t`列`}</span>
        <span>{t`宽`}</span>
        <span>{t`顺序`}</span>
      </div>
      {columns.map((column, index) => {
        const spec = specs.find((item) => item.id === column.id)!
        return (
          <div className="kc-list-row" key={column.id}>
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
              onMove={(to) => ctx.dispatch({ type: 'moveColumn', id: column.id, to })}
              label={textOf(spec.label)}
            />
          </div>
        )
      })}
    </div>
  )
}

function ToolbarSection({ ctx }: { ctx: PanelContext }) {
  const { t } = useLingui()
  const entries = orderedTools(ctx.spec.tools ?? [], toolbarOf(ctx.spec, ctx.instance.config.toolbar))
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
