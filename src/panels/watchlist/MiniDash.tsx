// SPDX-License-Identifier: AGPL-3.0-only

// 自选小图（#2978）没有图时的格子：「—」，悬停说为什么（停牌、没有分钟线、没连数据源）。

/** 没有图时的格子：「—」，悬停说为什么。 */
export function MiniDash({ why }: { why: string }) {
  return (
    <span className="kc-wl-value kc-mini-dash" title={why}>
      —
    </span>
  )
}
