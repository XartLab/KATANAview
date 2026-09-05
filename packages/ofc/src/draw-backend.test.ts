// draw-backend.test.ts —— Canvas2DBackend 与直连 ctx 的调用流水必须逐条相同（CERE-352）。
// 期望值来自同一份 tiny fixture 打在记录型 ctx 上的 oracle，不从后端实现反推。

import { describe, expect, it } from 'vitest'
import { Canvas2DBackend, type DrawBackend } from './draw-backend'
import { makeRecorder, type RecordedCall } from './testing/record-harness'

/** 径向渐变是每次 create 的新对象；流水比对只关心「这是对象样式」而不是身份 */
function stable(calls: RecordedCall[]) {
  return calls.map((c) => {
    const out: RecordedCall = { ...c }
    if (out.fillStyle && typeof out.fillStyle === 'object') out.fillStyle = '[gradient]'
    if (out.strokeStyle && typeof out.strokeStyle === 'object') out.strokeStyle = '[gradient]'
    return out
  })
}

/** 覆盖引擎实际用到的 op 族：rect / stroke / path / text / blit / state，外加 3D 气泡的径向渐变 */
function paintTiny(ctx: DrawBackend) {
  ctx.setTransform(2, 0, 0, 2, 0, 0)
  ctx.clearRect(0, 0, 40, 20)
  ctx.globalAlpha = 1
  ctx.fillStyle = '#112233'
  ctx.fillRect(0, 0, 40, 20)
  ctx.strokeStyle = '#445566'
  ctx.lineWidth = 1
  ctx.lineJoin = 'round'
  ctx.lineCap = 'round'
  ctx.strokeRect(1.5, 1.5, 10, 8)
  ctx.beginPath()
  ctx.moveTo(2, 2)
  ctx.lineTo(8, 8)
  ctx.arc(12, 6, 3, 0, Math.PI)
  ctx.closePath()
  ctx.stroke()
  ctx.fill()
  ctx.font = '10px ui-monospace, monospace'
  ctx.textAlign = 'left'
  ctx.textBaseline = 'middle'
  ctx.fillStyle = '#ffffff'
  ctx.fillText('A', 4, 4)
  ctx.measureText('A')
  ctx.save()
  ctx.beginPath()
  ctx.rect(0, 0, 40, 20)
  ctx.clip()
  ctx.restore()
  ctx.setLineDash([3, 3])
  ctx.setLineDash([])
  const g = ctx.createRadialGradient(5, 5, 1, 5, 5, 8)
  g.addColorStop(0, '#ffffff')
  g.addColorStop(1, '#000000')
  ctx.fillStyle = g
  ctx.beginPath()
  ctx.arc(5, 5, 8, 0, Math.PI * 2)
  ctx.fill()
  ctx.drawImage({} as CanvasImageSource, 0, 0, 4, 4)
}

describe('Canvas2DBackend', () => {
  it('tiny fixture 的调用流水与直连 ctx 逐条相同', () => {
    const direct = makeRecorder()
    paintTiny(direct.ctx as unknown as DrawBackend)

    const wrapped = makeRecorder()
    paintTiny(new Canvas2DBackend(wrapped.ctx as unknown as CanvasRenderingContext2D))

    expect(stable(wrapped.calls)).toEqual(stable(direct.calls))
  })
})
