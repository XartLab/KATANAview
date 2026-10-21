// SPDX-License-Identifier: AGPL-3.0-only
// 组件卡 LCDReadout。

/** LCD 读数窗。没有数据时 value 传 null，显示「—」。 */
export function Lcd({ label, value, inline }: { label: string; value: string | null; inline?: boolean }) {
  return (
    <span className={`k-lcd${inline ? ' inline' : ''}`}>
      <span className="t">{label}</span>
      <span className="v">{value ?? '—'}</span>
    </span>
  )
}
