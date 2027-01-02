// SPDX-License-Identifier: AGPL-3.0-only
// 当前画图用的显卡（WebGL 报的渲染器名）。软件渲染的几种名字：Chrome 的 SwiftShader、Linux 的 llvmpipe、Windows 的基本显示适配器。

export type GpuInfo = { renderer: string; software: boolean } | null

export const isSoftwareRenderer = (renderer: string) => /swiftshader|llvmpipe|softpipe|basic render/i.test(renderer)

export function readGpu(): GpuInfo {
  if (typeof document === 'undefined') return null
  const canvas = document.createElement('canvas')
  const gl = canvas.getContext('webgl2') ?? canvas.getContext('webgl')
  if (!gl) return null
  const extension = gl.getExtension('WEBGL_debug_renderer_info')
  const renderer = String(gl.getParameter(extension ? extension.UNMASKED_RENDERER_WEBGL : gl.RENDERER))
  gl.getExtension('WEBGL_lose_context')?.loseContext()
  return { renderer, software: isSoftwareRenderer(renderer) }
}
