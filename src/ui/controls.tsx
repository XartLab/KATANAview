import { Checkbox as BaseCheckbox } from '@base-ui/react/checkbox'
import { Select as BaseSelect } from '@base-ui/react/select'
import { Slider as BaseSlider } from '@base-ui/react/slider'
import { Switch } from '@base-ui/react/switch'
import { ChevronDown } from 'lucide-react'
import { motion, useReducedMotion } from 'motion/react'
import { useId, useRef, useState, type ButtonHTMLAttributes, type InputHTMLAttributes, type ReactNode } from 'react'
import { snappy, springFor } from '../styles/motion'

// 组件卡 Controls / Toggle 的 React 实现：交互与无障碍走 Base UI，外观是卡上的皮肤（ui.css）。

export function Button({ variant, size, className, ...props }: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: 'primary' | 'danger'; size?: 'sm' }) {
  const classes = ['k-btn', variant === 'primary' ? 'pri' : variant === 'danger' ? 'dan' : '', size ?? '', className ?? ''].filter(Boolean).join(' ')
  return <button type="button" {...props} className={classes} />
}

export function IconButton({ label, className, children, ...props }: ButtonHTMLAttributes<HTMLButtonElement> & { label: string; children: ReactNode }) {
  return <button type="button" aria-label={label} title={props.title ?? label} {...props} className={`k-icon-btn${className ? ` ${className}` : ''}`}>{children}</button>
}

export function TextInput({ className, size, ...props }: Omit<InputHTMLAttributes<HTMLInputElement>, 'size'> & { size?: 'sm' }) {
  return <input type="text" {...props} className={`k-in${size ? ` ${size}` : ''}${className ? ` ${className}` : ''}`} />
}

/** 数字输入：mono 等宽、可带单位；只在值合法时回调，空串不回调。 */
export function NumberInput({ value, onValue, unit, min, max, step, size, width = 96, label, invalid }: {
  value: number
  onValue: (value: number) => void
  unit?: string
  min?: number
  max?: number
  step?: number
  size?: 'sm'
  width?: number
  label?: string
  invalid?: boolean
}) {
  const [draft, setDraft] = useState<string | null>(null)
  return <span className="k-in-wrap">
    <input className={`k-in${size ? ` ${size}` : ''}${invalid ? ' err' : ''}`} style={{ width }} inputMode="decimal" aria-label={label}
      value={draft ?? String(value)} min={min} max={max} step={step}
      onChange={(event) => {
        setDraft(event.target.value)
        const next = Number(event.target.value)
        if (event.target.value.trim() !== '' && Number.isFinite(next)) onValue(next)
      }}
      onBlur={() => setDraft(null)} />
    {unit && <span className="k-unit">{unit}</span>}
  </span>
}

export function Select({ value, options, onValue, label, width }: {
  value: string
  options: readonly (readonly [string, string])[]
  onValue: (value: string) => void
  label?: string
  width?: number
}) {
  const items = options.map(([id, text]) => ({ value: id, label: text }))
  return <BaseSelect.Root items={items} value={value} onValueChange={(next) => { if (typeof next === 'string') onValue(next) }}>
    <BaseSelect.Trigger className="k-sel" aria-label={label} style={width ? { width } : undefined}>
      <BaseSelect.Value />
      <BaseSelect.Icon><ChevronDown /></BaseSelect.Icon>
    </BaseSelect.Trigger>
    <BaseSelect.Portal>
      <BaseSelect.Positioner className="kc-menu-positioner" sideOffset={2} alignItemWithTrigger={false}>
        <BaseSelect.Popup className="k-pop">
          <BaseSelect.List>
            {items.map((item) => <BaseSelect.Item key={item.value} value={item.value} className="k-pop-item">
              <span className="k-pop-label"><BaseSelect.ItemIndicator className="k-pop-check" keepMounted>{item.value === value ? '✓' : ''}</BaseSelect.ItemIndicator>
                <BaseSelect.ItemText>{item.label}</BaseSelect.ItemText></span>
            </BaseSelect.Item>)}
          </BaseSelect.List>
        </BaseSelect.Popup>
      </BaseSelect.Positioner>
    </BaseSelect.Portal>
  </BaseSelect.Root>
}

export function Checkbox({ checked, onChange, children, disabled }: { checked: boolean; onChange: (checked: boolean) => void; children?: ReactNode; disabled?: boolean }) {
  const id = useId()
  return <span className="k-ck">
    <BaseCheckbox.Root id={id} className="k-ck-box" checked={checked} disabled={disabled} onCheckedChange={(next) => onChange(next)} />
    {children && <label htmlFor={id}>{children}</label>}
  </span>
}

/** 拨杆：点击 / Space 切换；也可拖动滑块，过 40% 行程才切换，否则弹回（卡 Toggle「Apple 式」）。 */
export function Toggle({ checked, onChange, disabled, label, size }: { checked: boolean; onChange: (checked: boolean) => void; disabled?: boolean; label?: string; size?: 'sm' }) {
  const drag = useRef<{ x: number; moved: boolean } | null>(null)
  const [dragging, setDragging] = useState(false)
  const travel = size === 'sm' ? 14 : 16
  return <Switch.Root className={`k-sw${size ? ` ${size}` : ''}${dragging ? ' drag' : ''}`} checked={checked} disabled={disabled} aria-label={label}
    onCheckedChange={(next) => { if (!drag.current?.moved) onChange(next) }}
    onPointerDown={(event) => { if (!disabled) drag.current = { x: event.clientX, moved: false } }}
    onPointerMove={(event) => {
      const state = drag.current
      if (!state || Math.abs(event.clientX - state.x) < 3) return
      state.moved = true
      setDragging(true)
    }}
    onPointerUp={(event) => {
      const state = drag.current
      setDragging(false)
      if (!state?.moved) { drag.current = null; return }
      const delta = event.clientX - state.x
      if (Math.abs(delta) > travel * 0.4 && (delta > 0) !== checked) onChange(delta > 0)
      // 让紧随其后的 click 被忽略，再清掉
      setTimeout(() => { drag.current = null }, 0)
    }}>
    <Switch.Thumb render={<span />} />
  </Switch.Root>
}

/** 分段切换：选中项凹陷 + 底部 2px 橙线，切换时橙线 snappy 滑移。 */
export function Segmented({ value, options, onValue, size, label }: {
  value: string | null
  options: readonly (readonly [string, string])[]
  onValue: (value: string) => void
  size?: 'sm'
  label: string
}) {
  const layoutId = useId()
  const reduced = Boolean(useReducedMotion())
  return <span className={`k-seg${size ? ` ${size}` : ''}`} role="group" aria-label={label}>
    {options.map(([id, text]) => <button type="button" key={id} aria-pressed={value === id} onClick={() => onValue(id)}>
      {text}
      {value === id && <motion.span className="k-seg-line" layoutId={layoutId} transition={springFor(reduced, snappy)} />}
    </button>)}
  </span>
}

export function Slider({ value, min, max, step, onValue, label }: { value: number; min: number; max: number; step?: number; onValue: (value: number) => void; label: string }) {
  return <BaseSlider.Root className="k-sl" value={value} min={min} max={max} step={step ?? 1} onValueChange={(next) => onValue(Array.isArray(next) ? next[0] : next)}>
    <BaseSlider.Control className="k-sl" aria-label={label}>
      <BaseSlider.Track className="k-sl-track">
        <BaseSlider.Indicator className="k-sl-fill" />
        <BaseSlider.Thumb className="k-sl-thumb" aria-label={label} />
      </BaseSlider.Track>
    </BaseSlider.Control>
  </BaseSlider.Root>
}
