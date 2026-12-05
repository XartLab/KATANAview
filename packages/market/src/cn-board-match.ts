// SPDX-License-Identifier: AGPL-3.0-only
// 东方财富与新浪两套板块名对齐（#2692）：东方财富的板块（cn.boards，「热门板块」）点开，要列新浪同一个板块的成分（cn.boardMembers，「板块成分」）。
// 两家的板块名对不上（东方财富「智算中心（AIDC）」「IT服务Ⅱ」「鸿蒙概念」，新浪「电子信息」「华为鸿蒙」「酿酒行业」），按下面的次序找，
// 前一步找到就不往下：
//   1. 原样相等（exact）；
//   2. 归一后相等（normalized）：全半角、大小写、括号里的补充说明、空白与标点、「概念」「板块」「行业」这类后缀、申万层级的Ⅱ、Ⅲ都去掉再比；
//   3. 同义词表（synonym）：归一后仍不同、但是同一个题材的几组名字（SYNONYMS，每一组写依据）；
//   4. 成分股重合度（overlap）：两边的成分股集合算 Jaccard（交集 ÷ 并集），最高的那个够高、并且比第二名高出一截才算，不够就是「没有对应板块」，不猜。
// 每一步同名多个（归一后两个新浪板块撞成一个名字）也不猜：交给下一步，最后还分不出就是没有。
// 思路参照 TSP 的概念映射（shy3130/tick-stock-panel@51f0929，MIT：backend/app/services/rps_rotation.py 的 _load_concept_map_df 把维度名展开成
// {股票 → 板块} 表，backend/app/api/ext_data.py 的 _filter_dimension_member_rows 按分隔后的完整标签匹配、不做子串命中），代码是照我们的数据自己写的。
// TSP 只接一家（同花顺）的概念，不需要对齐两家；这里两家都接，对不上就明说。

export type BoardType = 'concept' | 'industry'

/** 一个板块：代码、名字，知道的话带类型（概念、行业）。 */
export type BoardRef = { code: string; name: string; type?: BoardType }

export type BoardMatchMethod = 'exact' | 'normalized' | 'synonym' | 'overlap' | 'none'

export type BoardMatch = {
  from: BoardRef
  /** 对上的那个板块；没有对应的是 null。 */
  to: BoardRef | null
  method: BoardMatchMethod
  /** 0..1：名字相等 1，归一后相等 0.95，同义词 0.9，成分重合是 Jaccard 本身；没有对应是 0。 */
  confidence: number
  /** 成分股的 Jaccard（0..1）：两边成分都知道时才有，名字对上的也算一个，界面拿它写「按成分重合 72%」；不知道是 null。 */
  overlap: number | null
}

/**
 * 名字对上的置信度。依据：推导——这三档只用来排序与显示，越靠前的一步越不可能错（原样相等不会错；归一只去掉不改题材的字；同义词表是人写的对应），
 * 不跟 Jaccard 比大小，也不参与「算不算对上」的判定。
 */
export const NAME_CONFIDENCE = { exact: 1, normalized: 0.95, synonym: 0.9 } as const

/**
 * 成分重合兜底的两道门槛：最高的 Jaccard 至少 OVERLAP_MIN，并且比第二名至少高 OVERLAP_MARGIN。
 * 依据：实测（2026-12-05 两家真实快照：东方财富 1063 个概念与行业板块、新浪 229 个，见 cn-board-match.sample.json 的出处）——名字对不上的东方财富板块里，
 * 最像的新浪板块 Jaccard ≥ 0.5 的三个全是同一题材（AB股→含B股 0.84、高速公路→公路桥梁 0.78、旅游酒店→酒店旅游 0.51），
 * 0.5 以下就混进了错的（养殖业→鸡肉 0.47、B股→其它行业 0.44、北交所概念→三板精选 0.44），所以门槛取 0.5，宁可说「没有对应」。
 * 第二名差距 0.1 是待定（起始值，测量票 #2694）：同一份快照里「渔业」最像「水产品」0.60、第二「水域改革」0.55，两个都说得通，0.1 把这种分不清的挡掉，取保守一边。
 */
export const OVERLAP_MIN = 0.5
export const OVERLAP_MARGIN = 0.1

/** 名字末尾去掉的后缀（长的在前，「概念股」先于「概念」）；去完不足两个字的不去（「猪肉」不会变成「猪」）。 */
/* oxlint-disable katana-i18n/no-cjk-literal -- 板块名的后缀与同义词是行情数据的比较键，不是界面文案 */
const SUFFIXES = ['概念股', '概念', '板块', '行业', '产业', '题材'] as const

/**
 * 同义词：归一后的名字 → 归一后的代表名。只收两家叫法不同、题材明确相同的。
 * 依据：实测（2026-12-05 两家真实快照）——下面每一组都是名字对不上、人工核对为同一题材的东方财富板块（左）与新浪板块（右），
 * 后面是两边成分的 Jaccard（都低于成分兜底的 0.5，不收同义词就对不上）。
 */
const SYNONYMS: Readonly<Record<string, string>> = {
  钙钛矿电池: '钙钛矿', // 钙钛矿电池 ↔ 钙钛矿 0.42
  topcon电池: 'topcon', // TOPCon电池 ↔ TOPCon 0.34
  天津自贸区: '天津自贸', // 天津自贸区 ↔ 天津自贸 0.37
  核污染防治: '核污防治', // 核污染防治 ↔ 核污防治 0.32
  医疗研发外包: 'cro', // 医疗研发外包 ↔ CRO概念 0.45（新浪另有「CXO概念」0.43，这里按名字对 CRO）
  水泥制造: '水泥', // 水泥制造 ↔ 水泥行业 0.48
  煤炭开采: '煤炭', // 煤炭开采 ↔ 煤炭行业 0.48
  化学纤维: '化纤', // 化学纤维 ↔ 化纤行业 0.29
  ah股: '含h股', // AH股 ↔ 含H股 0.42（两地上市的 A 股）
}
/* oxlint-enable katana-i18n/no-cjk-literal */

/** 申万层级（东方财富的行业板块写「IT服务Ⅱ」「白酒Ⅲ」）：只认罗马数字字符，不认拉丁字母 I、V（「端侧AI」不能变成「端侧A」）。 */
const LEVEL = /[ⅠⅡⅢⅣ]$/u
const BRACKETS = /[(（[【「『〔][^)）\]】」』〕]*[)）\]】」』〕]/gu
const PUNCT = /[\s_\-·•・.,，、:：/\\|+＋&＆'"“”‘’]+/gu

/**
 * 板块名归一：比较用的键，不拿来显示。去末尾的申万层级（Ⅱ、Ⅲ）、全角转半角（NFKC）、去括号连同里面的补充说明、去空白与标点、去「概念」「板块」这类后缀、拉丁字母转小写。去完是空串就退回只做全半角与小写的那一步，不给空键。
 */
export function normalizeBoardName(name: string): string {
  const base = name.normalize('NFKC').trim()
  let key = name.trim().replace(LEVEL, '').normalize('NFKC').replace(BRACKETS, '').replace(PUNCT, '')
  for (let changed = true; changed;) {
    changed = false
    for (const suffix of SUFFIXES)
      // 板块名都是基本平面的汉字与字母，length 就是字数。
      if (key.endsWith(suffix) && key.length - suffix.length >= 2) {
        key = key.slice(0, -suffix.length)
        changed = true
      }
  }
  key = key.toLowerCase()
  return key === '' ? base.toLowerCase() : key
}

/** 同义词表折过的键：归一后在同义词表里就换成代表名。 */
const synonymKey = (name: string): string => {
  const key = normalizeBoardName(name)
  return SYNONYMS[key] ?? key
}

/** 两个集合的 Jaccard：交集 ÷ 并集；两边都空是 0（没有成分就谈不上重合）。 */
export function jaccard(a: ReadonlySet<string>, b: ReadonlySet<string>): number {
  if (a.size === 0 && b.size === 0) return 0
  const [small, large] = a.size <= b.size ? [a, b] : [b, a]
  let shared = 0
  for (const item of small) if (large.has(item)) shared++
  return shared / (a.size + b.size - shared)
}

/** 成分股集合：板块代码 → 一组品种（两边用同一种写法，如 600000.XSHG）。没有的板块就是不知道成分。 */
export type BoardMembersOf = (board: BoardRef) => ReadonlySet<string> | undefined

/** 同名多个时挑一个：同类型的只有一个就要它，否则不挑（null）。 */
const pick = (hits: readonly BoardRef[], from: BoardRef): BoardRef | null => {
  if (hits.length === 1) return hits[0]
  const same = hits.filter((hit) => from.type !== undefined && hit.type === from.type)
  return same.length === 1 ? same[0] : null
}

/** 只按名字找（前三步）；找不到或分不出是 null。 */
export function matchBoardByName(
  from: BoardRef,
  targets: readonly BoardRef[],
): { to: BoardRef; method: Exclude<BoardMatchMethod, 'overlap' | 'none'> } | null {
  const steps: readonly [Exclude<BoardMatchMethod, 'overlap' | 'none'>, (name: string) => string][] = [
    ['exact', (name) => name],
    ['normalized', normalizeBoardName],
    ['synonym', synonymKey],
  ]
  for (const [method, key] of steps) {
    const wanted = key(from.name)
    const to = pick(
      targets.filter((target) => key(target.name) === wanted),
      from,
    )
    if (to) return { to, method }
  }
  return null
}

/** 按成分重合找：最高的 Jaccard 过 OVERLAP_MIN 且领先第二名 OVERLAP_MARGIN 才算；from 的成分不知道是 null。 */
export function matchBoardByOverlap(
  from: BoardRef,
  targets: readonly BoardRef[],
  membersOf: BoardMembersOf,
): { to: BoardRef; overlap: number } | null {
  const own = membersOf(from)
  if (!own || own.size === 0) return null
  const scored = targets
    .flatMap((target) => {
      const theirs = membersOf(target)
      return theirs ? [{ to: target, overlap: jaccard(own, theirs) }] : []
    })
    .sort((a, b) => b.overlap - a.overlap)
  const [best, second] = scored
  if (!best || best.overlap < OVERLAP_MIN) return null
  if (second && best.overlap - second.overlap < OVERLAP_MARGIN) return null
  return best
}

/** 一个板块在另一家里对应哪个：先名字后成分（见文件头）。membersOf 不给就只按名字。 */
export function matchBoard(from: BoardRef, targets: readonly BoardRef[], membersOf?: BoardMembersOf): BoardMatch {
  const overlapOf = (to: BoardRef): number | null => {
    const own = membersOf?.(from)
    const theirs = membersOf?.(to)
    return own && theirs ? jaccard(own, theirs) : null
  }
  const byName = matchBoardByName(from, targets)
  if (byName)
    return {
      from,
      to: byName.to,
      method: byName.method,
      confidence: NAME_CONFIDENCE[byName.method],
      overlap: overlapOf(byName.to),
    }
  const byOverlap = membersOf ? matchBoardByOverlap(from, targets, membersOf) : null
  if (byOverlap)
    return { from, to: byOverlap.to, method: 'overlap', confidence: byOverlap.overlap, overlap: byOverlap.overlap }
  return { from, to: null, method: 'none', confidence: 0, overlap: null }
}

/** 一批板块各自对应哪个（多对一可以：东方财富的两个板块可以对上新浪同一个）。 */
export function matchBoards(
  froms: readonly BoardRef[],
  targets: readonly BoardRef[],
  membersOf?: BoardMembersOf,
): BoardMatch[] {
  return froms.map((from) => matchBoard(from, targets, membersOf))
}

/**
 * 名字最像的几个（两字片段的 Dice 系数，归一后算），给「要不要去取成分来比」挑候选用：真实源取一个新浪板块的成分要几秒（限频），
 * 不能把两百多个都取一遍。只是挑候选，判定仍按成分重合。
 */
export function nameNeighbours(from: BoardRef, targets: readonly BoardRef[], limit: number): BoardRef[] {
  const grams = (name: string) => {
    const chars = Array.from(normalizeBoardName(name))
    if (chars.length < 2) return new Set(chars)
    return new Set(chars.slice(1).map((char, index) => chars[index] + char))
  }
  const own = grams(from.name)
  return targets
    .map((target) => {
      const theirs = grams(target.name)
      let shared = 0
      for (const gram of own) if (theirs.has(gram)) shared++
      return { target, score: (2 * shared) / (own.size + theirs.size || 1) }
    })
    .filter((item) => item.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
    .map((item) => item.target)
}

/** 0..1 → 0..100，留一位小数（数据集的百分数口径：10 是 10%）。 */
const percent = (value: number | null): number | null => (value === null ? null : Math.round(value * 1000) / 10)

/**
 * cn.boardMatch 的一行（wire/cn/history.ts）。fromProvider 是给的板块是哪一家的；direct 是「给的就是新浪板块」，不用对。
 */
export function boardMatchRow(
  fromProvider: 'eastmoney' | 'sina',
  match: BoardMatch | { from: BoardRef; direct: true },
): Record<string, string | number | null> {
  const from = match.from
  const base = {
    fromProvider,
    fromCode: from.code,
    fromName: from.name,
    fromType: from.type ?? null,
  }
  if ('direct' in match)
    return {
      ...base,
      toCode: from.code,
      toName: from.name,
      toType: from.type ?? null,
      method: 'direct',
      confidence: 100,
      overlap: null,
    }
  return {
    ...base,
    toCode: match.to?.code ?? null,
    toName: match.to?.name ?? null,
    toType: match.to?.type ?? null,
    method: match.method,
    confidence: percent(match.confidence),
    overlap: percent(match.overlap),
  }
}

/** 挑龙头要的几列（cn.boardMembers 的行）。 */
export type LeaderCandidate = {
  symbol: string
  limitUp: boolean | null
  streak: number | null
  changePercent: number | null
  amount: number | null
}

/**
 * 板块龙头：一个板块只挑一只。先比连板高度（涨停池里的板数，没有算 0），再比今天封没封住涨停，再比涨幅，最后比成交额，取第一。
 * 依据：推导——短线复盘里「龙头」指板块里连板最高、最先打出空间的票（连板梯队就是按板数排高度），同高时看谁封住、谁更强、谁容量大；
 * 只按次序比，不打加权分：TSP 的龙头分（concept-analysis/Page.tsx 的 leaderScore，六个因子按 0.35 / 0.22 / 0.18 / 0.15 / 0.07 / 0.03 加权）
 * 的权重没有出处，这里不照搬。全都没有涨跌幅（停牌、上游缺数）时不挑，回 null。
 */
export function pickBoardLeader(rows: readonly LeaderCandidate[]): string | null {
  const keyOf = (row: LeaderCandidate) =>
    [row.streak ?? 0, row.limitUp ? 1 : 0, row.changePercent ?? -Infinity, row.amount ?? -Infinity] as const
  let best: LeaderCandidate | null = null
  for (const row of rows) {
    if (row.changePercent === null) continue
    if (!best) {
      best = row
      continue
    }
    const a = keyOf(row)
    const b = keyOf(best)
    const index = a.findIndex((value, at) => value !== b[at])
    if (index !== -1 && a[index] > b[index]) best = row
  }
  return best?.symbol ?? null
}
