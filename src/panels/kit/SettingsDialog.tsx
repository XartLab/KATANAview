import { Dialog } from '@base-ui/react/dialog'
import { ArrowDown, ArrowUp, RotateCcw, Trash2, X } from 'lucide-react'
import { useSelector } from '@tanstack/react-store'
import type { Account } from '@katanaview/ledger'
import { useEffect, useRef } from 'react'
import { Button } from '../../ui/Button'
import { Checkbox } from '../../ui/Checkbox'
import { IconButton } from '../../ui/IconButton'
import { NumberInput } from '../../ui/NumberInput'
import { MultiSelect } from '../../ui/MultiSelect'
import { Select } from '../../ui/Select'
import { Slider } from '../../ui/Slider'
import { TextInput } from '../../ui/TextInput'
import { Toggle } from '../../ui/Toggle'
import { Led } from '../../ui/Led'
import { orderedTools, resolveColumns } from './config'
import { usePanelHost } from './host'
import { PanelState } from './PanelState'
import { isPositionLineAccount } from './position-accounts'
import {
  PANEL_PAGE,
  locateSettings,
  resetLayerParams,
  settingsPages,
  type SettingsPage,
  type SettingsSection,
} from './settings-model'
import type { FieldSpec, LayerInput, LayerParams, PanelContext } from './types'

// 唯一的面板设置窗，照 OpenMarket 高级设置：左栏是对象（主图 / Footprint / 图上每个指标），右边一页往下滚、分小节，每节「↻ 重置」；
// 没有底栏，改动即时生效（都走 ctx.dispatch，和 Agent 同一条通道）。模板不在这里：在工具条的「模板」菜单与模板管理窗。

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
  const host = usePanelHost()
  useSelector(host.ledger.store, (state) => state.version)
  const accounts = (
    host.ledger.queryAll({ kind: 'accounts' }) as Pick<Account, 'id' | 'name' | 'archivedAt' | 'source'>[]
  ).filter(isPositionLineAccount)
  const options: (readonly [string, string])[] = [
    ...field.options,
    ...accounts.map((account) => [account.id, account.name] as const),
  ]
  if (!options.some(([id]) => id === value)) options.push([value, '已不存在的账户'])
  return <Select label={field.label} value={value} options={options} onValue={onValue} width={220} />
}

export function SettingsDialog({
  ctx,
  open,
  target,
  onTarget,
  onOpenChange,
  title,
}: {
  ctx: PanelContext
  open: boolean
  target: string
  onTarget: (target: string) => void
  onOpenChange: (open: boolean) => void
  title: string
}) {
  const pages = settingsPages(ctx.spec, ctx.instance.config, (layer) => ctx.spec.layerName?.(layer) ?? layer.ref)
  const spot = locateSettings(pages, target || undefined)
  const page = pages.find((item) => item.id === spot.page) ?? pages[0]
  const content = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) return
    const frame = requestAnimationFrame(() => {
      const node = spot.section ? content.current?.querySelector(`[data-section="${spot.section}"]`) : null
      if (node) node.scrollIntoView({ block: 'start' })
      else content.current?.scrollTo({ top: 0 })
    })
    return () => cancelAnimationFrame(frame)
  }, [open, page.id, spot.section])

  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Backdrop className="k-dlg-backdrop" />
        <Dialog.Popup
          className="k-dlg kc-settings"
          style={{ width: 'min(760px, calc(100vw - 24px))', height: 'min(620px, calc(100dvh - 24px))' }}
        >
          <Dialog.Description className="kc-visually-hidden">
            修改此面板与图上对象的设置，改动即时生效。
          </Dialog.Description>
          <div className="kc-settings-body">
            <nav className="kc-settings-nav" aria-label="设置对象">
              <div className="kc-settings-owner">{title}</div>
              {pages.map((item) => (
                <button
                  type="button"
                  key={item.id}
                  aria-current={item.id === page.id ? 'true' : undefined}
                  onClick={() => onTarget(item.id)}
                >
                  {item.kind === 'layer' && (
                    <Led state={item.layer?.hidden ? 'off' : 'on'} label={item.layer?.hidden ? '已隐藏' : '显示中'} />
                  )}
                  <span>{item.name}</span>
                </button>
              ))}
            </nav>
            <section className="kc-settings-panel">
              <header className="k-dlg-head">
                {page.kind === 'layer' && (
                  <Led state={page.layer?.hidden ? 'off' : 'on'} label={page.layer?.hidden ? '已隐藏' : '显示中'} />
                )}
                <Dialog.Title>{page.name}</Dialog.Title>
                <Dialog.Close className="k-icon-btn" aria-label="关闭设置">
                  <X />
                </Dialog.Close>
              </header>
              <div className="kc-settings-content" ref={content}>
                {page.kind === 'layer' ? (
                  <LayerPage ctx={ctx} page={page} onRemoved={() => onTarget(PANEL_PAGE)} />
                ) : (
                  page.sections.map((section) => (
                    <SectionBlock key={section.id} ctx={ctx} section={section} tabReset={page.kind === 'panel'} />
                  ))
                )}
              </div>
            </section>
          </div>
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  )
}

function SectionBlock({ ctx, section, tabReset }: { ctx: PanelContext; section: SettingsSection; tabReset: boolean }) {
  const reset = () => {
    if (tabReset) {
      ctx.dispatch({ type: 'resetTab', tab: section.id })
      return
    }
    for (const field of section.fields) ctx.dispatch({ type: 'set', key: field.key, value: field.default })
  }
  return (
    <div className="kc-settings-section" data-section={section.id}>
      <div className="kc-settings-section-head">
        <span className="k-label">{section.name}</span>
        {section.kind === 'fields' && (
          <button type="button" className="kc-section-reset" onClick={reset}>
            <RotateCcw />
            重置
          </button>
        )}
      </div>
      {section.kind === 'fields' && section.fields.map((field) => <FieldRow key={field.key} ctx={ctx} field={field} />)}
      {section.kind === 'columns' && <ColumnsSection ctx={ctx} />}
      {section.kind === 'toolbar' && <ToolbarSection ctx={ctx} />}
    </div>
  )
}

/** 图层（图上的一个指标）：显示开关、参数（按指标定义生成，只存与默认不同的项）、从图上移除。 */
function LayerPage({ ctx, page, onRemoved }: { ctx: PanelContext; page: SettingsPage; onRemoved: () => void }) {
  const layer = page.layer!
  const inputs = ctx.spec.layerInputs?.(layer.ref) ?? '这个图层没有参数'
  const copy = ctx.spec.layerCopy ?? { show: '在图上显示', remove: '从图上移除' }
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
          <span className="k-label">显示</span>
        </div>
        <div className="kc-field">
          <span className="kc-field-label">{copy.show}</span>
          <span className="kc-field-control">
            <Toggle
              checked={!layer.hidden}
              label={copy.show}
              onChange={(checked) => ctx.dispatch({ type: 'layer', id: layer.id, hidden: !checked })}
            />
          </span>
          <span aria-hidden="true" />
        </div>
      </div>
      <div className="kc-settings-section">
        <div className="kc-settings-section-head">
          <span className="k-label">参数</span>
          {typeof inputs !== 'string' && inputs.length > 0 && (
            <button
              type="button"
              className="kc-section-reset"
              disabled={Object.keys(params).length === Object.keys(kept).length}
              onClick={() => ctx.dispatch({ type: 'layer', id: layer.id, params: kept })}
            >
              <RotateCcw />
              重置
            </button>
          )}
        </div>
        {typeof inputs === 'string' ? (
          <PanelState tag="无参数" title={inputs} />
        ) : inputs.length === 0 ? (
          <p className="kc-muted">这个指标没有可调参数。</p>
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
  let control
  if (input.type === 'number') {
    const fit = (next: number) =>
      Number((Math.round(Math.min(input.max, Math.max(input.min, next)) / input.step) * input.step).toFixed(10))
    control = (
      <span className="kc-field-number">
        {input.max - input.min <= 1000 && (
          <Slider
            label={input.label}
            value={Number(value)}
            min={input.min}
            max={input.max}
            step={input.step}
            onValue={(next) => onValue(fit(next))}
          />
        )}
        <NumberInput
          label={input.label}
          value={Number(value)}
          min={input.min}
          max={input.max}
          step={input.step}
          width={84}
          onValue={(next) => onValue(fit(next))}
        />
      </span>
    )
  } else if (input.type === 'enum') {
    // 存的不在选项里（选项改过、Agent 塞了别的）就按默认显示，跟面板读参数时一样。
    const known = input.options.some(([id]) => id === value) ? String(value) : String(input.default)
    control = <Select label={input.label} value={known} options={input.options} onValue={onValue} width={220} />
  } else if (input.type === 'color') {
    // 只认 #rrggbb；存的不是（Agent、导入的模板塞了别的）就按默认显示。
    const color = /^#[0-9a-f]{6}$/i.test(String(value)) ? String(value) : input.default
    control = (
      <span className="kc-field-color">
        <span className="k-help">{color}</span>
        <input type="color" aria-label={input.label} value={color} onChange={(event) => onValue(event.target.value)} />
      </span>
    )
  } else control = <Toggle checked={value === true} onChange={onValue} label={input.label} />
  return (
    <div className="kc-field">
      <span className="kc-field-label">{input.label}</span>
      <span className="kc-field-control">{control}</span>
      {overridden ? (
        <IconButton label="恢复默认" onClick={() => onValue(input.default)}>
          <RotateCcw />
        </IconButton>
      ) : (
        <span aria-hidden="true" />
      )}
    </div>
  )
}

/** 全局设置的开关：值在个人偏好里，所有带这个字段的面板共用。 */
function PrefToggle({ pref, label }: { pref: 'oneTap'; label: string }) {
  const host = usePanelHost()
  const on = useSelector(host.store, (state) => state.prefs[pref])
  return <Toggle checked={on} onChange={(next) => host.setOneTap(next)} label={label} />
}

function FieldRow({ ctx, field }: { ctx: PanelContext; field: FieldSpec }) {
  const value = ctx.settings[field.key]
  const overridden = field.key in ctx.instance.config.settings
  const set = (next: unknown) => ctx.dispatch({ type: 'set', key: field.key, value: next as never })
  let control
  switch (field.type) {
    case 'bool':
      control = field.pref ? (
        <PrefToggle pref={field.pref} label={field.label} />
      ) : (
        <Toggle checked={value === true} onChange={set} label={field.label} />
      )
      break
    case 'number': {
      const ranged = field.min !== undefined && field.max !== undefined && field.max - field.min <= 1000
      control = (
        <span className="kc-field-number">
          {ranged && (
            <Slider
              label={field.label}
              value={Number(value)}
              min={field.min!}
              max={field.max!}
              step={field.step}
              onValue={set}
            />
          )}
          <NumberInput
            label={field.label}
            value={Number(value)}
            onValue={set}
            unit={field.unit}
            min={field.min}
            max={field.max}
            step={field.step}
            width={84}
          />
        </span>
      )
      break
    }
    case 'enum':
      control = field.accounts ? (
        <AccountSelect field={field} value={String(value)} onValue={set} />
      ) : (
        <Select
          label={field.label}
          value={String(value)}
          options={
            field.accepts && !field.options.some(([option]) => option === value)
              ? [...field.options, [String(value), String(value)]]
              : field.options
          }
          swatches={field.swatches}
          onValue={set}
          width={220}
        />
      )
      break
    case 'multi': {
      const list = Array.isArray(value) ? value : []
      if (field.dropdown) {
        control = (
          <MultiSelect
            label={field.label}
            values={list}
            options={field.options}
            onValues={set}
            empty={field.dropdown.empty}
            width={220}
          />
        )
        break
      }
      control = (
        <span className="kc-field-multi" role="group" aria-label={field.label}>
          {field.options.map(([option, label]) => (
            <Checkbox
              key={option}
              checked={list.includes(option)}
              onChange={(checked) => set(checked ? [...list, option] : list.filter((item) => item !== option))}
            >
              {label}
            </Checkbox>
          ))}
        </span>
      )
      break
    }
    case 'text':
      control = (
        <TextInput
          aria-label={field.label}
          value={String(value)}
          maxLength={field.maxLength ?? 200}
          placeholder={field.placeholder}
          onChange={(event) => set(event.target.value)}
        />
      )
      break
    case 'color':
      control = (
        <span className="kc-field-color">
          <span className="k-help">{value ? String(value) : '主题色'}</span>
          <input
            type="color"
            aria-label={field.label}
            value={value ? String(value) : '#808080'}
            onChange={(event) => set(event.target.value)}
          />
        </span>
      )
      break
  }
  return (
    <div className="kc-field" title={field.tip}>
      <span className="kc-field-label">
        {field.label}
        {field.sync === 'interval' && (
          <small title="同一联动组的图表一起改（工作区同步开关里的「周期」）">联动组同步</small>
        )}
      </span>
      <span className="kc-field-control">{control}</span>
      {overridden ? (
        <IconButton
          label="恢复默认"
          onClick={() => ctx.dispatch({ type: 'set', key: field.key, value: field.default })}
        >
          <RotateCcw />
        </IconButton>
      ) : (
        <span aria-hidden="true" />
      )}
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
  return (
    <span className="kc-move">
      <IconButton label={`${label}上移`} disabled={index === 0} onClick={() => onMove(index - 1)}>
        <ArrowUp />
      </IconButton>
      <IconButton label={`${label}下移`} disabled={index === count - 1} onClick={() => onMove(index + 1)}>
        <ArrowDown />
      </IconButton>
    </span>
  )
}

function ColumnsSection({ ctx }: { ctx: PanelContext }) {
  const specs = ctx.spec.columns ?? []
  const columns = resolveColumns(specs, ctx.instance.config.columns)
  return (
    <div className="kc-list-editor">
      <div className="kc-list-head">
        <span>显示</span>
        <span>列</span>
        <span>宽</span>
        <span>顺序</span>
      </div>
      {columns.map((column, index) => {
        const spec = specs.find((item) => item.id === column.id)!
        return (
          <div className="kc-list-row" key={column.id}>
            <Checkbox
              checked={column.visible}
              label={`${spec.label}显示`}
              disabled={spec.fixed}
              onChange={(checked) => ctx.dispatch({ type: 'column', id: column.id, visible: checked })}
            />
            <span>
              {spec.label}
              {spec.fixed && <small>固定</small>}
            </span>
            <NumberInput
              label={`${spec.label}宽度`}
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
              label={spec.label}
            />
          </div>
        )
      })}
    </div>
  )
}

function ToolbarSection({ ctx }: { ctx: PanelContext }) {
  const entries = orderedTools(ctx.spec.tools ?? [], ctx.instance.config.toolbar)
  return (
    <div className="kc-list-editor">
      <div className="kc-list-head">
        <span>显示</span>
        <span>工具</span>
        <span>位置</span>
        <span>顺序</span>
      </div>
      {entries.map(({ tool, hidden }, index) => (
        <div className="kc-list-row" key={tool.id}>
          <Checkbox
            checked={!hidden}
            label={`${tool.label}显示`}
            disabled={tool.keep}
            onChange={(checked) => ctx.dispatch({ type: 'tool', id: tool.id, hidden: !checked })}
          />
          <span>
            {tool.label}
            {tool.keep && <small>常驻</small>}
          </span>
          <span className="kc-muted">{tool.side === 'left' ? '左组' : '右组'}</span>
          <MoveButtons
            index={index}
            count={entries.length}
            onMove={(to) => ctx.dispatch({ type: 'moveTool', id: tool.id, to })}
            label={tool.label}
          />
        </div>
      ))}
      <footer className="kc-list-foot">
        <Button size="sm" onClick={() => ctx.dispatch({ type: 'showAllTools' })}>
          全部显示
        </Button>
      </footer>
    </div>
  )
}
