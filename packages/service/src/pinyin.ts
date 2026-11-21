// SPDX-License-Identifier: AGPL-3.0-only
import { pinyin, polyphonic } from 'pinyin-pro'
import type { Instrument } from '@katanaview/market'

// 品种简称的拼音（#2235）：本机服务建目录时按简称生成、随目录下发，前端不再算（A 股一张目录五千多只，每次搜索都算太费）。
// 库是 pinyin-pro（MIT，3.29.5，2026-10-10 发布；用法读自 github.com/zh-lx/pinyin-pro 的 README，2026-11-21）：
// pinyin() 按词语上下文选读音（重庆的「重」读 chong），polyphonic() 给每个字的全部读音（不看上下文）。
// 全拼取 pinyin() 的默认读音；首字母除了默认读音，再加多音字别的读音的组合（长江电力：cjdl、zjdl），命中任何一个就算命中。

/** 多音字组合出来的首字母最多留几个：简称一般四个字、多音字至多一两个，十六个够用；再多是长简称里的偶然，不值得拖大目录。 */
const MAX_INITIALS = 16

/** 简称开头的交易所标记：风险警示（ST、*ST、S*ST）、新股（N）、除权除息（XD、XR、DR），后面紧跟汉字才算。用户记得的是公司名，不是这些标记。 */
const MARKER = /^(?:S\*ST|\*ST|ST|N|XD|XR|DR)(?=\p{Script=Han})/u

const HAN_RUNS = /(\p{Script=Han}+)|(\P{Script=Han}+)/gu

/** 只留小写字母与数字：「*ST」的星号、简称里的空格与标点敲不出来，也不该挡住匹配。 */
const plain = (text: string) => text.toLowerCase().replace(/[^a-z0-9]/g, '')

// v: true：ü 写作 v（输入法里敲 v；中国铝业 → zhongguolvye）。不开的话 lü 会在 plain() 里被删成 ly。
const OPTIONS = { toneType: 'none', type: 'array', v: true } as const

/** 一段简称的全拼（默认读音）与首字母（默认读音的那一个在前，再加多音字别的读音的组合）。 */
function forms(name: string): { full: string; initials: string[] } {
  let full = ''
  let initials: string[] = ['']
  for (const [, han, other] of name.matchAll(HAN_RUNS)) {
    if (!han) {
      full += plain(other)
      initials = initials.map((head) => head + plain(other))
      continue
    }
    const readings = pinyin(han, OPTIONS)
    full += readings.join('')
    // 每个字的首字母候选：默认读音的首字母在前，polyphonic 给的别的读音的首字母跟在后面。
    const options = Array.from(han).map((char, index) => {
      const own = polyphonic(char, OPTIONS)[0] ?? []
      return [...new Set([readings[index], ...own].map((reading) => reading.slice(0, 1)))]
    })
    for (const choices of options)
      initials = initials.flatMap((head) => choices.map((choice) => head + choice)).slice(0, MAX_INITIALS)
  }
  return { full: plain(full), initials: initials.map(plain) }
}

/** 简称的拼音；简称里没有汉字（BTC、SPY）是 undefined，不生成。 */
export function pinyinOf(name: string): Instrument['pinyin'] {
  // 全角字母数字（「万科Ａ」）先换成半角；空格不进拼音。
  const normalized = name.normalize('NFKC').replace(/\s+/g, '')
  if (!/\p{Script=Han}/u.test(normalized)) return undefined
  const whole = forms(normalized)
  const stripped = normalized.replace(MARKER, '')
  const without = stripped !== normalized ? forms(stripped) : null
  const full = [...new Set([whole.full, ...(without ? [without.full] : [])])].filter(Boolean)
  const initials = [...new Set([...whole.initials, ...(without?.initials ?? [])])].filter(Boolean)
  return full.length > 0 && initials.length > 0 ? { full, initials } : undefined
}

/** 品种带上拼音（简称是空的或没有汉字就原样返回）。 */
export const withPinyin = (instrument: Instrument): Instrument => {
  const found = instrument.name ? pinyinOf(instrument.name) : undefined
  return found ? { ...instrument, pinyin: found } : instrument
}
