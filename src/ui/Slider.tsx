import { Slider as BaseSlider } from '@base-ui/react/slider'

// 组件卡 Controls · 滑块（交互与无障碍走 Base UI）。外观是卡上的皮肤（ui.css）。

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
