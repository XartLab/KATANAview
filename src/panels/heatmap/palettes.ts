// SPDX-License-Identifier: AGPL-3.0-only
import type { HeatStop } from '@katanaview/chart'
import { msg } from '@lingui/core/macro'
import type { Text } from '../../i18n/text'

// 热力图的色板。分类照 ATAS（冷到热、单色系、分叉），比 ATAS Web 的 11 套多几套（用户 2026-10-07 要求）。
// 色板是数据配色，跟图表里指标的配色一样写在这里，不进界面皮肤的设计 token；两个界面主题下都一样。
// - 默认是「冷到热（柔和）」（2026-10-08，用户嫌 ATAS 的黄和红刺）：在 ATAS 的那套上把热的一半压柔。
// - 「冷到热（ATAS）」：色标从 ATAS Web 设置面板的色板条上取（2026-10-07），我们自己插值，不拷它的资源。
// - Ocean 跟市场深度的 Ocean 主题同一组锚点（viridis 的五个点，见 @katana-ui/tokens 的 tokens.json 的 dom-ocean-*）。
// - 霓虹、熔岩取 matplotlib 的 plasma、magma 的锚点（CC0）；其余是我们自己定的。
// - 分叉色板对应 ATAS 的三套：红 → 黑 → 绿、橙 → 暗 → 蓝 → 绿、红 → 白 → 绿。

export type PaletteGroup = 'cold-hot' | 'single' | 'diverging'

export type HeatPalette = { id: string; label: Text; group: PaletteGroup; stops: readonly HeatStop[] }

/** 等距的色标。 */
const even = (...colors: string[]): HeatStop[] => colors.map((color, index) => [index / (colors.length - 1), color])

export const PALETTES: readonly HeatPalette[] = [
  {
    // 冷的一半同 ATAS；热的一半（奶白 → 黄 → 橙 → 红）在 OKLCH 里压低彩度、黄稍压明度，大块的墙不刺眼。
    id: 'soft',
    label: msg`冷到热 · 冷到热（柔和）`,
    group: 'cold-hot',
    stops: [
      [0, '#18272e'],
      [0.2, '#0d5373'],
      [0.39, '#037fb7'],
      [0.5, '#48a9d5'],
      [0.61, '#cedcd2'],
      [0.69, '#e3e495'],
      [0.8, '#e2cf64'],
      [0.88, '#e38d47'],
      [0.93, '#ce543c'],
      [0.99, '#973024'],
      [1, '#973024'],
    ],
  },
  {
    id: 'atas',
    label: msg`冷到热 · 冷到热（ATAS）`,
    group: 'cold-hot',
    stops: [
      [0, '#18272e'],
      [0.2, '#0d5373'],
      [0.39, '#037fb7'],
      [0.5, '#48a9d5'],
      [0.61, '#d4e3d8'],
      [0.69, '#f5f57c'],
      [0.8, '#ffe100'],
      [0.88, '#ff8a00'],
      [0.93, '#f73400'],
      [0.99, '#a30700'],
      [1, '#a30700'],
    ],
  },
  {
    id: 'ocean',
    label: msg`冷到热 · Ocean`,
    group: 'cold-hot',
    stops: even('#440154', '#3b528b', '#21918c', '#5ec962', '#fde725'),
  },
  {
    id: 'neon',
    label: msg`冷到热 · 霓虹`,
    group: 'cold-hot',
    stops: even('#0d0887', '#6a00a8', '#b12a90', '#e16462', '#fca636', '#f0f921'),
  },
  {
    id: 'magma',
    label: msg`冷到热 · 熔岩`,
    group: 'cold-hot',
    stops: even('#000004', '#3b0f70', '#8c2981', '#de4968', '#fe9f6d', '#fcfdbf'),
  },
  {
    id: 'ember',
    label: msg`冷到热 · 余烬`,
    group: 'cold-hot',
    stops: even('#140d0b', '#4a0f0f', '#9a1d0b', '#e0560e', '#f5a623', '#fde8a3'),
  },
  {
    id: 'katana',
    label: msg`冷到热 · KATANA`,
    group: 'cold-hot',
    stops: even('#16120e', '#3a2114', '#7a3a18', '#ff6a1f', '#ffc03a', '#fff1d6'),
  },
  // 以下六套是知名的感知均匀色图，色标是原表上等距取的几点（中间线性插值，跟原表有微小差别）：
  // inferno、cividis、turbo 取自 matplotlib 3.11.2 的 _cm_listed.py（inferno、cividis 为 CC0，turbo 为 Google 的 Apache-2.0），
  // thermal、haline、ice 取自 cmocean 4.0.3 的 rgb/*.txt（MIT）。2026-10-22 从这两个包的源码表里按 i/(n−1) 取的。
  {
    id: 'inferno',
    label: msg`冷到热 · Inferno`,
    group: 'cold-hot',
    stops: even('#000004', '#420a68', '#932667', '#dd513a', '#fca50a', '#fcffa4'),
  },
  {
    id: 'cividis',
    label: msg`冷到热 · Cividis`,
    group: 'cold-hot',
    stops: even('#00224e', '#434e6c', '#7d7c78', '#bbad6d', '#fee838'),
  },
  {
    id: 'turbo',
    label: msg`冷到热 · Turbo`,
    group: 'cold-hot',
    stops: even('#30123b', '#4685fa', '#1ae4b6', '#a4fc3c', '#faba39', '#e5470b', '#7a0403'),
  },
  {
    id: 'thermal',
    label: msg`冷到热 · Thermal`,
    group: 'cold-hot',
    stops: even('#042333', '#2c3395', '#744992', '#b15f82', '#eb7958', '#fbb23d', '#e8fa5b'),
  },
  {
    id: 'haline',
    label: msg`冷到热 · Haline`,
    group: 'cold-hot',
    stops: even('#2a186c', '#0d4e96', '#2d7c89', '#4aaa81', '#94d35d', '#fdef9a'),
  },
  {
    id: 'ice',
    label: msg`单色系 · Ice`,
    group: 'single',
    stops: even('#040613', '#302f5f', '#3e5ea9', '#5296c1', '#8ccbd6', '#eafdfd'),
  },
  {
    id: 'blue',
    label: msg`单色系 · 蓝`,
    group: 'single',
    stops: even('#0b1622', '#0e3a5c', '#1767a3', '#4aa3e0', '#cfe9ff'),
  },
  {
    id: 'teal',
    label: msg`单色系 · 青`,
    group: 'single',
    stops: even('#08181a', '#0b3f43', '#12737a', '#2fb5b5', '#c8f4ef'),
  },
  {
    id: 'green',
    label: msg`单色系 · 绿`,
    group: 'single',
    stops: even('#0b1a12', '#0f3d25', '#1d7a45', '#45c07a', '#d3f5df'),
  },
  {
    id: 'amber',
    label: msg`单色系 · 琥珀`,
    group: 'single',
    stops: even('#1a140a', '#4a330c', '#91620f', '#e0a019', '#fff0c2'),
  },
  {
    id: 'gray',
    label: msg`单色系 · 灰`,
    group: 'single',
    stops: even('#121417', '#3a3f45', '#7d848c', '#c3c8ce', '#ffffff'),
  },
  {
    id: 'split-red-green',
    label: msg`分叉 · 红 → 黑 → 绿`,
    group: 'diverging',
    stops: even('#e0393e', '#6b1b1e', '#101214', '#12553a', '#22c55e'),
  },
  {
    id: 'split-orange-blue',
    label: msg`分叉 · 橙 → 暗 → 蓝 → 绿`,
    group: 'diverging',
    stops: even('#f08c2e', '#3a2a1a', '#12161c', '#1f5f99', '#2bb673'),
  },
  {
    id: 'split-red-white',
    label: msg`分叉 · 红 → 白 → 绿`,
    group: 'diverging',
    stops: even('#d7263d', '#f2a7ae', '#f4f4f4', '#9fe0b5', '#1fa35c'),
  },
]

export const DEFAULT_PALETTE = 'soft'

const BY_ID = new Map(PALETTES.map((palette) => [palette.id, palette]))

/** 按 id 取色板；不认识的 id（存档里的旧值）用默认的。 */
export const paletteById = (id: string): HeatPalette => BY_ID.get(id) ?? BY_ID.get(DEFAULT_PALETTE)!

/** 设置里的选项：名字前面带上分类（label 已经是「分类 · 名字」的整句）。 */
export const PALETTE_OPTIONS: readonly (readonly [string, Text])[] = PALETTES.map((palette) => [
  palette.id,
  palette.label,
])

/** CSS 渐变，给设置里的色板条用。 */
export const paletteGradient = (palette: HeatPalette): string =>
  `linear-gradient(90deg, ${palette.stops.map(([position, color]) => `${color} ${(position * 100).toFixed(1)}%`).join(', ')})`
