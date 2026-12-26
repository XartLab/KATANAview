// SPDX-License-Identifier: AGPL-3.0-only

// 策略报告与参数优化共用的数字写法；算不出来写「—」。
export const money = (value: number) => (Number.isFinite(value) ? value.toFixed(2) : '—')
export const signed = (value: number) => (value > 0 ? `+${money(value)}` : money(value))
export const percent = (value: number | null) => (value === null ? '—' : `${(value * 100).toFixed(2)}%`)
export const ratio = (value: number | null) => (value === null ? '—' : value.toFixed(2))
