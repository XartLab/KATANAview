// SPDX-License-Identifier: AGPL-3.0-only
// 品牌标记「一刀」：一块方印被斜着切开，两半沿刀口错开一点。KATANA 自有件，没有参照产品（2026-11-11 用户：左上角的标记要有我们自己的样子）。
// 两半是两条路径，错开量由 CSS 定（shell.css 的 .kc-brand-mark）：平时错开 1 个单位，所在的按钮悬停或展开时错到 2，像刚切开还在滑。
// 刀口方向是 (-5.2, 16)，单位向量 (-0.309, 0.951)；两半沿它反向平移，刀口宽度不变。public/favicon.svg 画的是同一个静止形。

export function BrandMark({ size = 20 }: { size?: number }) {
  return (
    <svg className="kc-brand-mark" viewBox="0 0 20 20" width={size} height={size} aria-hidden="true" focusable="false">
      <path className="kc-brand-half a" d="M6 2H11.6L6.4 18H6A4 4 0 0 1 2 14V6A4 4 0 0 1 6 2Z" />
      <path className="kc-brand-half b" d="M13.2 2H14A4 4 0 0 1 18 6V14A4 4 0 0 1 14 18H8Z" />
    </svg>
  )
}
