// SPDX-License-Identifier: AGPL-3.0-only

export type Gateway = { accept: boolean; latency: number }

const LATENCIES = [0, 300, 1200, 3000]

/** 模拟网关：接受还是拒绝、回答前等多久（毫秒）。 */
export function GatewayControls({ gateway, onChange }: { gateway: Gateway; onChange: (next: Gateway) => void }) {
  return (
    <div className="kc-wb-flags" role="group" aria-label="模拟网关">
      <span>网关</span>
      <button type="button" aria-pressed={gateway.accept} onClick={() => onChange({ ...gateway, accept: true })}>
        接受
      </button>
      <button type="button" aria-pressed={!gateway.accept} onClick={() => onChange({ ...gateway, accept: false })}>
        拒绝
      </button>
      <span>延迟</span>
      {LATENCIES.map((latency) => (
        <button
          key={latency}
          type="button"
          aria-pressed={gateway.latency === latency}
          onClick={() => onChange({ ...gateway, latency })}
        >
          {latency} ms
        </button>
      ))}
    </div>
  )
}

/** 一组里选一个（aria-pressed 标出选中的）。 */
export function Choice<T extends string>({
  value,
  current,
  onPick,
  label,
}: {
  value: T
  current: T
  onPick: (value: T) => void
  label: string
}) {
  return (
    <button type="button" aria-pressed={value === current} onClick={() => onPick(value)}>
      {label}
    </button>
  )
}
