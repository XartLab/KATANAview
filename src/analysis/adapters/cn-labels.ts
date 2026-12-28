// SPDX-License-Identifier: AGPL-3.0-only
import { cnLabelsZh, type CnLabels } from '@katana-ui/react/cn'

// A 股件的文案（#2194）：KatanaUI 的 A 股件包不带语言，文字由调用方传，随包只有简体中文默认（cnLabelsZh）。
// 简体中文界面直接用随包的默认（不在这里再抄一份中文）；英文界面用下面这份。涨停、连板这些词在英文里没有通行的译法，
// 这份是我们自己的译法（limit-up、limit-down、streak），没有对过参照产品的英文界面（待核对）。
// 件的字不走 Lingui：中文那份来自包、不是我们源文件里的字，翻译表里没有可对的原文。

// 新版 KatanaUI（#2470）的 A 股件包多了九组文案（席位表、竞价、交易日选择、资金赛跑、迷你 K、异动流、区间拖条、竞价条、阈值缺口）：
// 我们还没用到这些件，英文没译，先落回随包的中文；用到哪个件再补哪一组（异动流已补，#2689）。
const EN: CnLabels = {
  ...cnLabelsZh,
  // 异动流（#2689 盘中异动的时间流）：类型名由调用方的类型表给（上游的 22 类，走 Lingui），这里只译外框的字。
  moveFeed: {
    ...cnLabelsZh.moveFeed,
    region: 'Order-book moves',
    filter: 'Filter by move type',
    all: 'All',
    onlyCurrent: 'Current symbol',
    typeChip: (name, count) => `${name} ${count}`,
    summary: (count) => `${count} moves`,
    empty: 'No moves',
    row: (time, name, type, value) => `${time} ${name} ${type} ${value}`,
    unavailable: 'No data',
  },
  streak: {
    first: '1st limit-up',
    boards: (boards) => `${boards} in a row`,
    daysBoards: (days, boards) => `${boards} in ${days} days`,
    promotion: (from, to) => `${from} to ${to}`,
    unavailable: 'Streak unavailable',
  },
  limitStatus: {
    status: {
      sealed: 'Sealed',
      broken: 'Broken',
      resealed: 'Resealed',
      limitDown: 'Limit down',
      oneWord: 'One-price',
      auctionLimit: 'Auction limit',
    },
    sealAmount: (amount) => `Seal ${amount}`,
    unavailable: 'Limit status unavailable',
  },
  board: {
    kind: { main: 'Main board', gem: 'ChiNext', star: 'STAR', bj: 'BSE', st: 'ST' },
    limit: (percent) => `${percent}%`,
    unavailable: 'Board unavailable',
  },
  pulse: {
    region: 'Market overview',
    shareCaption: 'Advancing share',
    shareAria: (percent) => `Advancing share ${percent}`,
    unit: '',
    counts: { rising: 'Up', falling: 'Down', limitUp: 'Limit up', limitDown: 'Limit down', flat: 'Flat' },
    readings: {
      nonStLimitUp: 'Limit-ups ex-ST',
      broken: 'Broken',
      highestBoard: 'Highest streak',
      limitUpAmount: 'Limit-up turnover',
      sealEstimate: 'Seal orders (est.)',
      yesterday: 'Yesterday up / down / broken',
      yesterdayLimitUp: 'Yesterday limit-ups',
      yesterdayLimitDown: 'Yesterday limit-downs',
      yesterdayBroken: 'Yesterday broken',
      turnover: 'Turnover',
      turnoverForecast: 'Forecast turnover',
      mainNetInflow: 'Main net inflow',
    },
    suffix: { count: '', boards: '' },
    unavailable: 'No data',
    distribution: 'Change distribution',
    distributionTotals: { up: 'Up', muted: 'Flat', down: 'Down' },
  },
  themeCard: {
    limitUpCount: (count) => `${count} limit-up`,
    highestBoard: (boards) => `${boards} in a row`,
    viewAll: (count) => `View ${count} limit-ups`,
    catalystSource: (source) => `Source: ${source}`,
    noCatalyst: 'No catalyst',
    noMembers: 'No limit-up members',
    unavailable: 'No data',
    card: (name) => `Theme ${name}`,
    row: 'Theme cards',
    amount: (text) => `Turnover ${text}`,
    pick: (name) => `Only ${name}`,
    memberSpark: (name) => `${name} intraday`,
  },
  timeline: {
    region: 'Limit-up timeline',
    title: 'Limit-ups by minute',
    summary: (stocks, stations) => `${stocks} stocks · ${stations} seal times`,
    sort: { label: 'Order', latestFirst: 'Latest first', earliestFirst: 'Earliest first' },
    phaseCount: (stations, stocks) => `${stations} times ${stocks} stocks`,
    phases: { auction: 'Auction', morning: 'Morning', afternoon: 'Afternoon', late: 'Close' },
    themeFilter: 'Filter by theme',
    allThemes: 'All',
    themeChip: (name, count) => `${name} ${count}`,
    rowRange: (index, from, to) => `R${index} ${from} — ${to}`,
    towardsEarlier: 'earlier',
    towardsLater: 'later',
    station: (time, count) => `${time}, ${count} limit-ups`,
    noTime: (count) => `${count} without a seal time, not on the axis`,
    empty: 'No limit-ups',
    unavailable: 'No data',
  },
  sentiment: {
    region: 'Sentiment',
    levels: ['Frozen', 'Weak', 'Neutral', 'Warm', 'Hot'],
    rows: { limitUp: 'Limit up', limitDown: 'Limit down', sealRate: 'Seal rate', broken: 'Broken' },
    today: 'Today',
    yesterday: 'Yesterday',
    scoreCaption: 'Score',
    unavailable: 'No data',
    scoreAria: (score, level) => `Sentiment ${score}, ${level}`,
  },
}

/** 界面语言对应的件文案：简体中文用随包的默认，别的语言用英文。 */
export const cnLabelsFor = (locale: string): CnLabels => (locale.startsWith('zh') ? cnLabelsZh : EN)
