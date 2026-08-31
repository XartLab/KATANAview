// Footprint 模式模型 —— issue #10 声明 schema，issue #13 落地 bidAsk/delta/volume 三种模式热切 + imbalance 判定。
// 参照 docs/ux/atas-capture/footprint.md「A. 足迹类型」「B. 显示模式」「E. Bid/Ask Imbalance」「G. 顶部工具条」。
// P0/P1 实现范围：bidAsk（Bid×Ask 双列）+ delta（Δ统计条）+ volume（总量单列，映射 OFC textMode='total'）。
// trades（成交笔数足迹）仍未实现——本仓 fixture 数据（FootprintLevel）不含笔数字段，标注"不做"，
// 在设置面板只作为禁用占位项出现（spec 验收标准 12）。
//
// 铁律：本文件不涉及任何颜色语义——涨跌色恒由 --term-up/--term-down 主题变量决定；
// imbalance 高亮的强度阈值走 interactionTokens.colorIntensity，不在此处重复定义数值。

import { INTERACTION_TOKENS } from './interactionTokens'
import type { FootprintBar, FootprintLevel } from './orderflow-data'
import type { FieldSpec } from './panel-spec'

/** 足迹簇的数据内容类型——对齐 ATAS footprintContent 四大类（trades 暂只声明类型，fixture 数据不含笔数） */
export type FootprintMode = 'volume' | 'trades' | 'bidAsk' | 'delta'

/** P0/P1/#13 已实现的模式子集：bidAsk + delta + volume；trades 因缺笔数字段仍未实现 */
export const IMPLEMENTED_FOOTPRINT_MODES: readonly FootprintMode[] = ['bidAsk', 'delta', 'volume']

/** trades 是否已实现的判定；未实现的模式在设置面板只可作为禁用占位项出现 */
export function isFootprintModeImplemented(mode: FootprintMode): boolean {
  return (IMPLEMENTED_FOOTPRINT_MODES as string[]).includes(mode)
}

/** KATANAview FootprintMode → lightweight-orderflow-charts FootprintLadderOptions.textMode 的映射
 *  （OFC 原生支持 'bid-ask' | 'total' | 'delta' | 'none'，四类里三类与本仓已实现模式直接对齐）。
 *  trades 未实现，暂落 'none'（占位，不会被 UI 选中，isFootprintModeImplemented 会拦截）。 */
export function footprintModeToTextMode(mode: FootprintMode): 'bid-ask' | 'total' | 'delta' | 'none' {
  switch (mode) {
    case 'bidAsk':
      return 'bid-ask'
    case 'delta':
      return 'delta'
    case 'volume':
      return 'total'
    case 'trades':
    default:
      return 'none'
  }
}

/** 供设置面板热切模式用的固定循环顺序（Shift+K / 滚轮切换，spec 交互枚举 1/3），
 *  只包含已实现模式——未实现的 trades 不参与热切循环。 */
export function cycleFootprintMode(current: FootprintMode, direction: 1 | -1 = 1): FootprintMode {
  const modes = IMPLEMENTED_FOOTPRINT_MODES
  const idx = modes.indexOf(current)
  const from = idx === -1 ? 0 : idx
  const next = (from + direction + modes.length) % modes.length
  return modes[next]
}

export type FootprintSettings = {
  mode: FootprintMode
  /** 价格步进（tick），与 orderflow-data.ts inferTick 推导值对齐 */
  tickSize: number
  /** 价格分组档数：1 = 不分组，N = 每 N 个 tick 合并一档（P0 仅声明字段，渲染逻辑后置） */
  priceGrouping: number
  /** 是否高亮 POC（最大成交量价位），对齐 footprint.md「pocHighlight」默认开启 */
  showPoc: boolean
  /** 是否绘制簇单元格边框，对齐 footprint.md「drawBorders」 */
  drawBorders: boolean
  /** 是否启用失衡高亮 */
  showImbalance: boolean
  /** 失衡判定比例阈值——默认取 interactionTokens.colorIntensity.imbalanceRatio，
   *  ATAS 官方默认 150%（即 1.5 倍），本仓 token 默认 3.0（更保守，减少噪音高亮，
   *  用户裁定后应更新 docs/ux/UX_DECISION_LEDGER.md 并同步改这里的默认值） */
  imbalanceRatio: number
  /** 连续失衡叠加所需的最小连续档数 */
  stackedImbalanceMinCount: number
}

/** 出厂默认 FootprintSettings：mode 默认 bidAsk（已实现），阈值取自 interactionTokens */
export function defaultFootprintSettings(tickSize: number): FootprintSettings {
  return {
    mode: 'bidAsk',
    tickSize,
    priceGrouping: 1,
    showPoc: true,
    drawBorders: true,
    showImbalance: true,
    imbalanceRatio: INTERACTION_TOKENS.colorIntensity.imbalanceRatio,
    stackedImbalanceMinCount: INTERACTION_TOKENS.colorIntensity.stackedImbalanceMinCount,
  }
}

// ─────────────────────────────────────────────────────────────────────────
// Imbalance（失衡）判定 —— footprint.md 「E. Bid/Ask Imbalance」对角线比较规则：
// 某价位的 bidVolume 与其【上一档（更高价位）】的 askVolume 比较（反之亦然），
// 比值 ≥ imbalanceRatio 视为失衡。这是纯函数，供设置面板/单元测试独立验证判定规则，
// 不依赖 OFC 渲染器内部实现（OFC 的 ladder.imbalanceRatio/highlightImbalances 是渲染侧
// 消费同一批参数的另一路径，两者对同一份 bar 数据必须给出一致结论）。
// ─────────────────────────────────────────────────────────────────────────

export type ImbalanceSide = 'buy' | 'sell' | 'none'

export type LevelImbalance = {
  /** bar.levels 数组下标 */
  index: number
  price: number
  side: ImbalanceSide
  /** 触发失衡判定的比值（无失衡时为 0） */
  ratio: number
  /** 是否属于连续失衡叠加（stacked imbalance）——同侧连续 ≥ stackedImbalanceMinCount 档 */
  isStacked: boolean
}

/**
 * 计算一根 footprint bar 内每一档的失衡判定（对角线比较：当前档 bidVolume vs 上一档(更高价)askVolume，
 * 或当前档 askVolume vs 下一档(更低价)bidVolume）。levels 数组约定按价格从高到低排列（对齐
 * orderflow-data.ts genFootprintBars/advanceFootprintBar 的排序惯例）。
 *
 * 判定规则（对齐 footprint.md「imbalance.rate」「imbalance.ignoreZeroValues」「imbalance.volumeFilter」
 * 「imbalance.minimumDifference」）：
 *   - buy 失衡：level[i].askVolume ≥ level[i+1].bidVolume * ratio（下一档=更低价，主动买在低价位扫单）
 *   - sell 失衡：level[i].bidVolume ≥ level[i-1].askVolume * ratio（上一档=更高价，主动卖在高价位扫单）
 *   - 等于阈值本身视为命中（≥，非 >，对齐 spec 验收标准 7 的边界要求）
 *   - ignoreZeroValues=true 时，参与比较的分母为 0 直接判无失衡（避免除零/无穷比例误判）
 *   - volumeFilter：某档双边量之和低于该值时不参与失衡计算
 *   - minimumDifference：绝对差值（分子-分母）低于该值时不触发，即使比值达标（避免小额噪音）
 */
export function computeImbalances(
  bar: Pick<FootprintBar, 'levels'>,
  options: {
    ratio: number
    stackedMinCount: number
    ignoreZeroValues?: boolean
    volumeFilter?: number
    minimumDifference?: number
  },
): LevelImbalance[] {
  const { levels } = bar
  const ratio = options.ratio
  const ignoreZeroValues = options.ignoreZeroValues ?? true
  const volumeFilter = options.volumeFilter ?? 0
  const minimumDifference = options.minimumDifference ?? 0

  const raw: Omit<LevelImbalance, 'isStacked'>[] = levels.map((lv: FootprintLevel, i: number) => {
    const totalAtLevel = lv.bidVolume + lv.askVolume
    if (totalAtLevel < volumeFilter) {
      return { index: i, price: lv.price, side: 'none' as const, ratio: 0 }
    }

    // buy: 本档 askVolume vs 下一档(更低价) bidVolume
    const below = levels[i + 1]
    if (below) {
      const denom = below.bidVolume
      if (!(ignoreZeroValues && denom === 0)) {
        const diff = lv.askVolume - denom
        const r = denom === 0 ? (lv.askVolume > 0 ? Infinity : 0) : lv.askVolume / denom
        if (r >= ratio && diff >= minimumDifference) {
          return { index: i, price: lv.price, side: 'buy' as const, ratio: r }
        }
      }
    }

    // sell: 本档 bidVolume vs 上一档(更高价) askVolume
    const above = levels[i - 1]
    if (above) {
      const denom = above.askVolume
      if (!(ignoreZeroValues && denom === 0)) {
        const diff = lv.bidVolume - denom
        const r = denom === 0 ? (lv.bidVolume > 0 ? Infinity : 0) : lv.bidVolume / denom
        if (r >= ratio && diff >= minimumDifference) {
          return { index: i, price: lv.price, side: 'sell' as const, ratio: r }
        }
      }
    }

    return { index: i, price: lv.price, side: 'none' as const, ratio: 0 }
  })

  // stacked：同侧连续 ≥ stackedMinCount 档（沿价格序列，即数组相邻下标）判定为 stacked
  const stackedMinCount = Math.max(1, options.stackedMinCount)
  const result: LevelImbalance[] = raw.map((r) => ({ ...r, isStacked: false }))
  let runStart = 0
  for (let i = 1; i <= raw.length; i++) {
    const sameRun = i < raw.length && raw[i].side !== 'none' && raw[i].side === raw[runStart].side
    if (!sameRun) {
      const runLen = i - runStart
      if (raw[runStart].side !== 'none' && runLen >= stackedMinCount) {
        for (let j = runStart; j < i; j++) result[j].isStacked = true
      }
      runStart = i
    }
  }
  return result
}

// ─────────────────────────────────────────────────────────────────────────
// 设置抽屉 FieldSpec schema（issue #8/#19 契约，FieldSpecForm 通用渲染器消费）——
// 对齐 footprint.md 参数表 A（footprintContent，落 mode 三选一 + 1 个禁用占位项 = 全部 4 类不逐项列出未实现变体，
// 见验收标准 12）、B（drawBorders）、E（imbalance 全部"做"项）。
// C/D/F 节（配色方案/Additional Footprint/Filters）标注"预留 schema"，本片不接线，
// 不在此 FieldSpec 数组出现——避免设置面板出现"点了没反应"的死角。
// ─────────────────────────────────────────────────────────────────────────

export const FOOTPRINT_FIELD_SPECS: FieldSpec[] = [
  {
    key: 'mode',
    label: '足迹模式',
    kind: 'select',
    default: 'bidAsk',
    options: [
      { value: 'bidAsk', label: 'Bid × Ask（双列买卖量）' },
      { value: 'delta', label: 'Delta（买卖差值）' },
      { value: 'volume', label: 'Volume（总成交量）' },
      { value: '__more__', label: '更多模式（即将推出）' },
    ],
  },
  { key: 'showPoc', label: 'POC 高亮（最大成交量价位）', kind: 'boolean', default: true },
  { key: 'drawBorders', label: '簇单元格边框', kind: 'boolean', default: true },
  { key: 'showImbalance', label: '失衡高亮 Imbalance', kind: 'boolean', default: true },
  {
    key: 'imbalanceRatio',
    label: '失衡阈值比例（如 1.5 = 150%）',
    kind: 'number',
    default: INTERACTION_TOKENS.colorIntensity.imbalanceRatio,
  },
  {
    key: 'stackedImbalanceMinCount',
    label: '连续失衡最小档数',
    kind: 'number',
    default: INTERACTION_TOKENS.colorIntensity.stackedImbalanceMinCount,
  },
]

/** '__more__' 是设置面板里"更多模式（即将推出）"的禁用占位值，不是合法 FootprintMode——
 *  选择器提交该值时应被拦截，不写入 config（调用方用此判定守卫）。 */
export function isPlaceholderModeValue(value: string): boolean {
  return value === '__more__'
}
