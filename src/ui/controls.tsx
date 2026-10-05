import { Checkbox as BaseCheckbox } from '@base-ui/react/checkbox'
import { Select as BaseSelect } from '@base-ui/react/select'
import { Slider as BaseSlider } from '@base-ui/react/slider'
import { Switch } from '@base-ui/react/switch'
import { ChevronDown, Minus, Plus } from 'lucide-react'
import { motion } from 'motion/react'
import { useId, useState, type ButtonHTMLAttributes, type InputHTMLAttributes, type ReactNode } from 'react'
import { snappy } from '../styles/motion'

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

/** 数字框：照 OpenMarket custom-number-input，值 + 单位 + − / + 步进。只在值合法时回调，空串不回调。 */
export function NumberInput({ value, onValue, unit, min, max, step = 1, size, width = 96, label, invalid }: {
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
  const clamp = (next: number) => Math.min(max ?? Infinity, Math.max(min ?? -Infinity, next))
  const nudge = (direction: 1 | -1) => {
    setDraft(null)
    onValue(clamp(Number((value + direction * step).toFixed(10))))
  }
  return <span className={`k-num${size ? ` ${size}` : ''}${invalid ? ' err' : ''}`} style={{ width: width + 60 }}>
    <input inputMode="decimal" aria-label={label} value={draft ?? String(value)}
      onChange={(event) => {
        setDraft(event.target.value)
        const next = Number(event.target.value)
        if (event.target.value.trim() !== '' && Number.isFinite(next)) onValue(next)
      }}
      onBlur={() => setDraft(null)} />
    {unit && <span className="k-unit">{unit}</span>}
    <button type="button" aria-label={label ? `${label}减` : '减'} disabled={min !== undefined && value <= min} onClick={() => nudge(-1)}><Minus /></button>
    <button type="button" aria-label={label ? `${label}加` : '加'} disabled={max !== undefined && value >= max} onClick={() => nudge(1)}><Plus /></button>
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
      <BaseSelect.Icon className="k-sel-icon"><ChevronDown /></BaseSelect.Icon>
    </BaseSelect.Trigger>
    <BaseSelect.Portal>
      <BaseSelect.Positioner className="kc-menu-positioner" sideOffset={2} alignItemWithTrigger={false}>
        <BaseSelect.Popup className="k-sel-pop">
          <BaseSelect.List>
            {items.map((item) => <BaseSelect.Item key={item.value} value={item.value} className="k-sel-opt">
              <BaseSelect.ItemText>{item.label}</BaseSelect.ItemText>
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

/** 开关：OpenMarket 的 on-off 胶囊（左字右点，不滑动、不拖），圆点是我们的 StatusLED。点击 / Space 切换。 */
export function Toggle({ checked, onChange, disabled, label }: { checked: boolean; onChange: (checked: boolean) => void; disabled?: boolean; label?: string }) {
  return <Switch.Root className="k-sw" checked={checked} disabled={disabled} aria-label={label} onCheckedChange={(next) => onChange(next)}>
    <span className="k-sw-text" aria-hidden="true">{checked ? '开' : '关'}</span>
    <Switch.Thumb className={checked ? 'k-led on' : 'k-led'} />
  </Switch.Root>
}

/** 分段切换：照 OpenMarket。默认是设置页样式（选中项亮底）；sm 是工具条样式（选中块跟着滑动）。 */
export function Segmented({ value, options, onValue, size, label }: {
  value: string | null
  options: readonly (readonly [string, string])[]
  onValue: (value: string) => void
  size?: 'sm'
  label: string
}) {
  const layoutId = useId()
  return <span className={`k-seg${size ? ` ${size}` : ''}`} role="group" aria-label={label}>
    {options.map(([id, text]) => <button type="button" key={id} aria-pressed={value === id} onClick={() => onValue(id)}>
      {size === 'sm' && value === id && <motion.span className="k-seg-pill" layoutId={layoutId} transition={snappy} />}
      <span className="k-seg-text">{text}</span>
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

/** 快捷键方块（照 OpenMarket tb-panels__key）：「Alt+Shift+H」拆成三块。 */
export function Keys({ combo }: { combo: string }) {
  const parts = combo === '+' ? ['+'] : combo.split('+')
  return <span className="k-keys" aria-label={combo}>{parts.map((key, index) => <kbd className="k-kbd" key={index}>{key}</kbd>)}</span>
}
