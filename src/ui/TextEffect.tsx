// SPDX-License-Identifier: AGPL-3.0-only
import gsap from 'gsap'
import { ScrambleTextPlugin } from 'gsap/ScrambleTextPlugin'
import { SplitText } from 'gsap/SplitText'
import { useLayoutEffect, useRef } from 'react'

// 文字动效（用户 2026-11-12：「无缝的文字效果」「我们缺很多动效」，定用 GSAP）：
// reveal 是逐字浮现（每个字从下方带一点模糊升上来，错峰 25ms）；scramble 是乱码解码（先跳一阵字母数字，再从左到右落定成原文）。
// 用 GSAP 的 SplitText 与 ScrambleTextPlugin（gsap 3.15.0，GSAP Standard License，见 THIRD_PARTY_NOTICES.md）。
// 文字一换就重播一遍：外层元素不动（id、类名、布局都在它身上），里面的字换成新的一份接着演，看起来是一段连续的变化而不是闪一下。
// 字是先照常渲染出来的，动效只是从它开始播，所以读屏、复制、测试读到的都是原文；播完 data-effect 写 done。
// 时长：reveal 每字 0.5s、错峰 0.025s，8 个字约 0.7s 播完；scramble 0.9s。照 11-11 动效决定里「结算类」900ms 的上限，这是开屏与结果落定一类。

gsap.registerPlugin(SplitText, ScrambleTextPlugin)

export type TextEffectKind = 'reveal' | 'scramble'

const SCRAMBLE_CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789'

export function TextEffect({
  text,
  effect = 'reveal',
  delay = 0,
  className,
  id,
}: {
  text: string
  effect?: TextEffectKind
  /** 秒。 */
  delay?: number
  className?: string
  id?: string
}) {
  const ref = useRef<HTMLSpanElement>(null)
  // SplitText 与 ScrambleText 都会换掉元素里的文本节点；React 再改字时改的是被换掉的旧节点，界面就不动了（开屏一直停在「正在找本机服务」）。
  // 所以动效只作用在一个按文字取 key 的内层元素上：字一变 React 换一个新的内层元素，旧的连同动效一起丢掉。
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    el.dataset.effect = 'running'
    const ctx = gsap.context(() => {
      // 播放中字的宽度会变：乱码里的 M、W 比原字宽，拆成一个个 inline-block 的字以后整句也宽几像素；
      // 外面按内容定宽的块（开屏面板）就跟着跳（e2e 实测 187 → 194px）。播放时把这段锁在播之前的宽度，播完放开。
      const width = el.getBoundingClientRect().width
      gsap.set(el, { display: 'inline-block', width, whiteSpace: 'nowrap' })
      const done = () => {
        gsap.set(el, { clearProps: 'display,width,whiteSpace' })
        el.dataset.effect = 'done'
      }
      if (effect === 'scramble') {
        gsap.to(el, {
          duration: 0.9,
          delay,
          ease: 'none',
          scrambleText: { text, chars: SCRAMBLE_CHARS, speed: 0.6, revealDelay: 0.15 },
          onComplete: done,
        })
        return
      }
      const split = SplitText.create(el, { type: 'chars', aria: 'auto' })
      gsap.from(split.chars, {
        opacity: 0,
        y: '0.35em',
        filter: 'blur(6px)',
        duration: 0.5,
        ease: 'power3.out',
        stagger: 0.025,
        delay,
        onComplete: () => {
          split.revert()
          done()
        },
      })
    }, el)
    return () => ctx.revert()
  }, [text, effect, delay])
  return (
    <span id={id} className={className}>
      <span key={text} ref={ref}>
        {text}
      </span>
    </span>
  )
}
