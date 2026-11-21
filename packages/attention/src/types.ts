// SPDX-License-Identifier: AGPL-3.0-only
// 注意力路由的数据形状（决策记录 0057、#2209）。界面上的中文名（渠道、原因）不在包里：原因是机器码，文字由界面翻。

/** 事件的三级，跟服务的事件流同一套（packages/service/src/monitor/events.ts）；包不依赖服务，所以在这里再写一份。 */
export const TIERS = ['action', 'notice', 'record'] as const
export type Tier = (typeof TIERS)[number]

/**
 * 渠道，从安静排到吵：打断（页内提示 + 系统通知 + 手机渠道）、角标（面板与页签上的标记，不弹）、
 * 汇总（进下一份汇总）、只记录（只进收件箱）。次序也是平手时的取舍：平手取更安静的。
 */
export const CHANNELS = ['log', 'digest', 'badge', 'interrupt'] as const
export type Channel = (typeof CHANNELS)[number]

/** 交易时段，按品种所在场所算；crypto 一直是 intraday。 */
export const SESSIONS = ['pre', 'open', 'intraday', 'close', 'closed'] as const
export type Session = (typeof SESSIONS)[number]

/** 用户状态，由页面可见性、焦点、最近一次输入与聚焦的面板推出，不要用户声明。 */
export const ACTIVITIES = ['ordering', 'active', 'idle', 'background', 'away'] as const
export type Activity = (typeof ACTIVITIES)[number]

/** 情境桶 = 交易时段 × 用户状态：处理概率的计数都按它分。 */
export type Bucket = `${Session}:${Activity}`

export type AttentionEvent = {
  /** 稳定的事件码，同服务事件流的 code。 */
  code: string
  tier: Tier
  /** 谁的事：组件 id 或品种。 */
  subject: string
  /** 同一个状况的键；合并留在服务路由（group_wait），这里只带进日志行。 */
  key?: string
  /** 事件发生的时刻（毫秒）。 */
  at: number
  /** 涉及的风险敞口，占账户权益的比例（0 到 1）；0 表示与持仓无关。 */
  exposure: number
}

export type AttentionContext = {
  session: Session
  activity: Activity
  /** 现在（毫秒）：时钟从外面传，包里不读钟。 */
  now: number
}

/** 为什么是这条渠道（机器码）：safety 安全类必推；user 用户自己建的规则，照推；budget 打断预算把门槛抬高了；busy 用户正忙；unrelated 跟持仓无关；best 其余。 */
export type Reason = 'safety' | 'user' | 'budget' | 'unrelated' | 'busy' | 'best'

export type Decision = {
  channel: Channel
  /** 四条渠道的净期望效用（打断已减去该桶的门槛价）；选择就是取最大。 */
  utilities: Record<Channel, number>
  reason: Reason
  /** 当时策略选这条渠道的概率（倾向分数，离线 IPS 评估要用）；这一版不采样，恒为 1。 */
  propensity: number
  /** 他会处理的概率（后验均值）。 */
  p: number
  /** 处理的价值。 */
  value: number
}

/** Beta 分布的两个计数：a 是「处理了 / 多推点」，b 是「没处理 / 少推点」。 */
export type Beta = { a: number; b: number }

/**
 * 路由的状态：可 JSON 化的普通对象，服务存在数据目录里；包里不读不写盘。
 * 更新函数都返回新状态，不改传进来的那一份。
 */
export type AttentionState = {
  /** 每个交易时段的打断门槛价（拉格朗日对偶变量，不小于 0）：预算按时段定，不按用户状态分，换个状态门槛不回零。 */
  lambda: Record<Session, number>
  /** 窗口内已发生的打断（只留 windowMs 以内的）。 */
  interrupts: { at: number; session: Session }[]
  /** 上一次预算更新的时刻；null 是还没开始观察。 */
  stepAt: number | null
  /** 一键反馈累积的伪计数，按事件码。 */
  nudges: Record<string, Beta>
  /** 隐式反馈的计数，按事件码再按情境桶。 */
  outcomes: Record<string, Record<string, Beta>>
}

export type AttentionParams = {
  /** 每小时打断次数的上限 B，按交易时段。 */
  budgetPerHour: Record<Session, number>
  /** 预算与疲劳项数打断的窗口。 */
  windowMs: number
  /** 对偶步长 η：该桶过去一小时的打断数每超出 B 一次，每过一小时门槛价涨多少。 */
  eta: number
  /** 疲劳系数 β：窗口内每多一次打断，下一次的打断成本多乘的比例。 */
  fatigue: number
  /** 门槛价的初值。 */
  initialLambda: number
  /** 没有持仓关联时处理的价值，按事件的三级。 */
  baseValue: Record<Tier, number>
  /** 有持仓关联时每 1（占账户权益的全部）敞口加多少价值：跟持仓的关系靠账算，不学。 */
  exposureValue: number
  /** 价值的半衰期（毫秒），按事件码；没登记的取 defaultHalfLifeMs。 */
  halfLifeMs: Record<string, number>
  defaultHalfLifeMs: number
  /** 各渠道到达用户的延迟（毫秒）。 */
  delayMs: Record<Channel, number>
  /** 渠道被看到的概率 g：按渠道与用户状态。 */
  visibility: Record<Channel, Record<Activity, number>>
  /** 渠道的基础打断成本 c_a。 */
  baseCost: Record<Channel, number>
  /** 情境系数 m：正在下单最贵；离开时手机推送是主要渠道，不加价（跟 idle 一样）。 */
  activityCost: Record<Activity, number>
  /** 处理概率的先验：按事件的三级给均值与强度（伪计数总数）。 */
  prior: Record<Tier, { mean: number; strength: number }>
}

/** 0057 第 5 节的一行：事件、情境、渠道、倾向分数，结果与用时由调用方事后补。 */
export type LogRow = {
  at: number
  code: string
  tier: Tier
  subject: string
  key: string | null
  exposure: number
  session: Session
  activity: Activity
  bucket: Bucket
  channel: Channel
  reason: Reason
  propensity: number
  p: number
  value: number
  utilities: Record<Channel, number>
  /** 1 处理了、0 没处理；事后补。 */
  outcome: 0 | 1 | null
  /** 从推出到处理的毫秒；事后补。 */
  latencyMs: number | null
}
