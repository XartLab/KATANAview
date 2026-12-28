// SPDX-License-Identifier: AGPL-3.0-only
// WebGPU / WGSL 静态数值安全与硬件可移植性门禁（Chart ADR 0017，参考 stencil-hq/tern lib/gfx）。
// 离线无 GPU 运行，检查：
//   1. wgsl-source-sync              *.wgsl 与 wgsl-sources.ts 逐字节一致
//   2. wgsl-no-for-loop              禁用 WGSL for 循环（规避 Naga->MSL AMD GCN 挂死）
//   3. wgsl-no-pipeline-override     禁用管线 override 常量（规避 Safari 26 WebKit bug 317110）
//   4. wgsl-bounded-while            while 循环必须引用已声明 const 上限（防止 GPU TDR）
//   5. wgsl-uniform-16b-alignment    var<uniform> 结构体 16 字节对齐且与 compute-engine.ts *_BYTES 一致
//   6. wgsl-indirect-atomic-cap      DrawIndirectArgs 的 instance_count 原子递增必须封顶于 max_visible
//   7. gpu-no-unawaited-uniform-destroy dispatchFootprintCullIndirect 禁止未等待即同步销毁提交态 Uniform
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const SHADERS = [
  { file: 'heatmap_normalize.wgsl', exportName: 'HEATMAP_NORMALIZE_WGSL', bytesConst: 'HEATMAP_PARAMS_BYTES' },
  { file: 'cluster_scan.wgsl', exportName: 'CLUSTER_SCAN_WGSL', bytesConst: 'CLUSTER_SCAN_PARAMS_BYTES' },
  { file: 'footprint_cull.wgsl', exportName: 'FOOTPRINT_CULL_WGSL', bytesConst: 'FOOTPRINT_CULL_PARAMS_BYTES' },
]

const WGSL_TYPE_LAYOUT = new Map([
  ['u32', { size: 4, align: 4 }],
  ['i32', { size: 4, align: 4 }],
  ['f32', { size: 4, align: 4 }],
  ['vec2<u32>', { size: 8, align: 8 }],
  ['vec2<i32>', { size: 8, align: 8 }],
  ['vec2<f32>', { size: 8, align: 8 }],
  ['vec3<u32>', { size: 12, align: 16 }],
  ['vec3<i32>', { size: 12, align: 16 }],
  ['vec3<f32>', { size: 12, align: 16 }],
  ['vec4<u32>', { size: 16, align: 16 }],
  ['vec4<i32>', { size: 16, align: 16 }],
  ['vec4<f32>', { size: 16, align: 16 }],
  ['mat4x4<f32>', { size: 64, align: 16 }],
])

function stripWgslComments(source) {
  return source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '')
}

function roundUp(value, align) {
  return Math.ceil(value / align) * align
}

export function computeWgslStructBytes(source, structName) {
  const clean = stripWgslComments(source)
  const match = clean.match(new RegExp(`struct\\s+${structName}\\s*\\{([\\s\\S]*?)\\}`))
  if (!match) return null
  const fields = match[1]
    .split(',')
    .map((part) => part.trim())
    .filter(Boolean)
  let offset = 0
  let maxAlign = 1
  for (const field of fields) {
    const colon = field.indexOf(':')
    if (colon < 0) continue
    const typeName = field.slice(colon + 1).replace(/\s+/g, '')
    const layout = WGSL_TYPE_LAYOUT.get(typeName)
    if (!layout) return null
    offset = roundUp(offset, layout.align) + layout.size
    maxAlign = Math.max(maxAlign, layout.align)
  }
  return roundUp(offset, maxAlign)
}

/**
 * @param {string} source
 * @param {{ file?: string, expectedUniformBytes?: number | null }} [options]
 */
export function checkWgslSource(source, { file = '<inline>', expectedUniformBytes = null } = {}) {
  const problems = []
  const clean = stripWgslComments(source)

  // Rule 2: no WGSL `for (...)` loops (Tern lib/gfx AMD GCN Metal portability rule)
  if (/\bfor\s*\(/.test(clean)) {
    problems.push({
      file,
      rule: 'wgsl-no-for-loop',
      message: 'WGSL 禁止使用 for 循环，请改用显式步进且带 const 上限的 while 循环（Chart ADR 0017）',
    })
  }

  // Rule 3: no pipeline `override` declarations (Safari 26 WebKit bug 317110)
  if (/^\s*(?:@id\([^)]*\)\s*)?override\s+/m.test(clean)) {
    problems.push({
      file,
      rule: 'wgsl-no-pipeline-override',
      message: 'WGSL 禁止声明管线 override 常量，请使用显式 const 常量（Chart ADR 0017）',
    })
  }

  // Rule 4: every `while (...)` must reference at least one declared `const` cap
  const constNames = [...clean.matchAll(/\bconst\s+([A-Za-z_][A-Za-z0-9_]*)\b/g)].map((m) => m[1])
  for (const match of clean.matchAll(/\bwhile\s*\(([^)]*)\)\s*\{/g)) {
    const cond = match[1]
    const hasConstCap = constNames.some((name) => new RegExp(`\\b${name}\\b`).test(cond))
    if (!hasConstCap) {
      problems.push({
        file,
        rule: 'wgsl-bounded-while',
        message: 'WGSL while 循环条件必须引用已声明的 const 硬上限以防止 GPU TDR（Chart ADR 0017）',
      })
    }
  }

  // Rule 5: uniform struct 16-byte alignment & host byte-length parity
  for (const match of clean.matchAll(/var<uniform>\s+[A-Za-z_][A-Za-z0-9_]*\s*:\s*([A-Za-z_][A-Za-z0-9_]*)\s*;/g)) {
    const structName = match[1]
    const bytes = computeWgslStructBytes(source, structName)
    if (bytes === null || bytes % 16 !== 0) {
      problems.push({
        file,
        rule: 'wgsl-uniform-16b-alignment',
        message: `Uniform 结构体 ${structName} 字节长度（${bytes ?? 'unknown'}）不是 16 的整数倍（Chart ADR 0017）`,
      })
    } else if (expectedUniformBytes !== null && bytes !== expectedUniformBytes) {
      problems.push({
        file,
        rule: 'wgsl-uniform-16b-alignment',
        message: `Uniform 结构体 ${structName} 字节长度（${bytes}）与宿主常量（${expectedUniformBytes}）不一致`,
      })
    }
  }

  // Rule 6: DrawIndirectArgs instance_count atomic increments must cap at max_visible
  if (/struct\s+DrawIndirectArgs\b/.test(clean) && /atomicAdd\s*\(\s*&indirect\.instance_count\b/.test(clean)) {
    const hasMinCap = /atomicMin\s*\(\s*&indirect\.instance_count\s*,\s*params\.max_visible\s*\)/.test(clean)
    const hasCasCap = /atomicCompareExchangeWeak\s*\(\s*&indirect\.instance_count\b/.test(clean)
    if (!hasMinCap && !hasCasCap) {
      problems.push({
        file,
        rule: 'wgsl-indirect-atomic-cap',
        message:
          'DrawIndirectArgs 的 atomicAdd(&indirect.instance_count) 必须配合 atomicMin 或有界 CAS 封顶于 params.max_visible',
      })
    }
  }

  return problems
}

export function checkComputeEngineSource(source, file = 'packages/chart/src/gpu/compute-engine.ts') {
  const problems = []
  const fnMatch = source.match(/dispatchFootprintCullIndirect\s*\([\s\S]*?\n  \}/)
  if (fnMatch) {
    const body = fnMatch[0]
    if (/\buniformBuf\.destroy\s*\(/.test(body) && !/\bawait\b/.test(body)) {
      problems.push({
        file,
        rule: 'gpu-no-unawaited-uniform-destroy',
        message:
          'dispatchFootprintCullIndirect 禁止在未等待 GPU 完成的情况下同步 destroy Uniform 缓冲（Chart ADR 0017）',
      })
    }
  }
  return problems
}

function extractTsExportedTemplate(tsSource, exportName) {
  const match = tsSource.match(new RegExp(`export const ${exportName} = \`([\\s\\S]*?)\``))
  if (!match) return null
  return match[1]
    .replace(/\\`/g, '`')
    .replace(/\\\$\{/g, '${')
    .replace(/\\\\/g, '\\')
}

function extractConstNumber(tsSource, constName) {
  const match = tsSource.match(new RegExp(`export const ${constName} = (\\d+)`))
  return match ? Number(match[1]) : null
}

export function run(repoRoot = fileURLToPath(new URL('..', import.meta.url))) {
  const problems = []
  const gpuDir = join(repoRoot, 'packages/chart/src/gpu')
  const shadersDir = join(gpuDir, 'shaders')
  const wgslSourcesText = readFileSync(join(shadersDir, 'wgsl-sources.ts'), 'utf8')
  const computeEngineText = readFileSync(join(gpuDir, 'compute-engine.ts'), 'utf8')

  for (const { file, exportName, bytesConst } of SHADERS) {
    const relPath = `packages/chart/src/gpu/shaders/${file}`
    const wgslText = readFileSync(join(shadersDir, file), 'utf8')
    const embedded = extractTsExportedTemplate(wgslSourcesText, exportName)
    if (embedded !== wgslText) {
      problems.push({
        file: relPath,
        rule: 'wgsl-source-sync',
        message: `${file} 与 wgsl-sources.ts 中的 ${exportName} 不再逐字节一致`,
      })
    }
    const expectedUniformBytes = extractConstNumber(computeEngineText, bytesConst)
    problems.push(...checkWgslSource(wgslText, { file: relPath, expectedUniformBytes }))
  }

  problems.push(...checkComputeEngineSource(computeEngineText))
  return problems
}

function main() {
  const problems = run()
  if (problems.length > 0) {
    for (const p of problems) {
      console.error(`${p.file} [${p.rule}]: ${p.message}`)
    }
    process.exitCode = 1
    return
  }
  console.log('WebGPU/WGSL 数值安全与可移植性检查通过')
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main()
}
