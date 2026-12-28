// SPDX-License-Identifier: AGPL-3.0-only
// WebGPU / WGSL 静态数值安全、硬件可移植性与混合管线卫生门禁（Chart ADR 0017 / 0018）。
// 离线无 GPU 零依赖运行，检查：
//   1. wgsl-source-sync                 *.wgsl 与 wgsl-sources.ts 逐字节一致
//   2. wgsl-no-for-loop                 禁用 WGSL for 循环（规避 Naga->MSL AMD GCN 挂死）
//   3. wgsl-no-pipeline-override        禁用管线 override 常量（规避 Safari 26 WebKit bug 317110）
//   4. wgsl-bounded-while               while 循环必须引用已声明 const 上限（防止 GPU TDR）
//   5. wgsl-uniform-16b-alignment       var<uniform> 结构体 16 字节对齐且与宿主 *_BYTES 一致
//   6. wgsl-indirect-atomic-cap         DrawIndirectArgs.instance_count 原子递增必须封顶于 max_visible
//   7. gpu-no-unawaited-uniform-destroy dispatchFootprintCullIndirect 禁止同步销毁提交态 Uniform
//   8. tsl-no-unguarded-span-div        TSL 禁止未守卫的 .div((this|inputs).upper.sub(...lower))（G8）
//   9. tsl-no-unguarded-pow-zero        TSL 禁止未设下界的 pow(base, vec3(1 / 2.2))（G9）
//  10. gpu-stage-deferred-device-lost   GpuStage 须在 init().then 挂接 device.lost 且 dispose 清理监听（G11）
//  11. footprint-reserve-full-upload    FootprintLayer Instances.reserve 扩容须置位 needsFullUpload（G12）
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const DEFAULT_UNIFORM_CONST_FILE = 'packages/chart/src/gpu/compute-engine.ts'

export const SHADERS = [
  {
    file: 'heatmap_normalize.wgsl',
    exportName: 'HEATMAP_NORMALIZE_WGSL',
    uniformStruct: 'HeatmapParams',
    uniformBytesConst: 'HEATMAP_PARAMS_BYTES',
    expectedUniformBytes: 32,
    uniformConstFile: DEFAULT_UNIFORM_CONST_FILE,
  },
  {
    file: 'cluster_scan.wgsl',
    exportName: 'CLUSTER_SCAN_WGSL',
    uniformStruct: 'ClusterScanParams',
    uniformBytesConst: 'CLUSTER_SCAN_PARAMS_BYTES',
    expectedUniformBytes: 48,
    uniformConstFile: DEFAULT_UNIFORM_CONST_FILE,
  },
  {
    file: 'footprint_cull.wgsl',
    exportName: 'FOOTPRINT_CULL_WGSL',
    uniformStruct: 'CullParams',
    uniformBytesConst: 'FOOTPRINT_CULL_PARAMS_BYTES',
    expectedUniformBytes: 48,
    uniformConstFile: DEFAULT_UNIFORM_CONST_FILE,
  },
  {
    file: 'footprint_render.wgsl',
    exportName: 'FOOTPRINT_RENDER_WGSL',
    uniformStruct: 'FootprintViewUniforms',
    uniformBytesConst: 'FOOTPRINT_VIEW_UNIFORMS_BYTES',
    expectedUniformBytes: 80,
    uniformConstFile: 'packages/chart/src/gpu/footprint-native.ts',
  },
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

function stripComments(source) {
  return source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '')
}

function roundUp(value, align) {
  return Math.ceil(value / align) * align
}

function extractBalancedBlock(source, openIndex, openChar = '{', closeChar = '}') {
  if (openIndex < 0 || source[openIndex] !== openChar) return null
  let depth = 0
  let quote = null
  for (let i = openIndex; i < source.length; i += 1) {
    const ch = source[i]
    if (quote) {
      if (ch === '\\') {
        i += 1
      } else if (ch === quote) {
        quote = null
      }
      continue
    }
    if (ch === "'" || ch === '"' || ch === '`') {
      quote = ch
      continue
    }
    if (ch === openChar) depth += 1
    else if (ch === closeChar) {
      depth -= 1
      if (depth === 0) return source.slice(openIndex, i + 1)
    }
  }
  return null
}

export function computeWgslStructBytes(source, structName) {
  const clean = stripComments(source)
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
  const clean = stripComments(source)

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
        message: `Uniform 结构体 ${structName} 字节长度（${String(bytes)}）与宿主常量（${String(expectedUniformBytes)}）不一致`,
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

export function checkComputeEngineSource(source, file = DEFAULT_UNIFORM_CONST_FILE) {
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

export function checkTslSource(source, file = '<inline>') {
  const problems = []
  const clean = stripComments(source)

  // Rule 8 (G8): disallow unguarded .div(this.upper.sub(this.lower)) / .div(inputs.upper.sub(inputs.lower))
  if (/\.\s*div\s*\(\s*(?:this|inputs)\.upper\s*\.\s*sub\s*\(\s*(?:this|inputs)\.lower\s*\)\s*\)/.test(clean)) {
    problems.push({
      file,
      rule: 'tsl-no-unguarded-span-div',
      message: 'TSL 禁止直接除以 upper.sub(lower)，须先用 max(span, float(1e-9)) 守卫退化区间（Chart ADR 0018）',
    })
  }

  // Rule 9 (G9): disallow raw pow(base, vec3(1 / 2.2)) without lower bound via max(...)
  if (/\bpow\s*\(\s*base\s*,\s*vec3\s*\(\s*1\s*\/\s*2\.2\s*\)\s*\)/.test(clean)) {
    problems.push({
      file,
      rule: 'tsl-no-unguarded-pow-zero',
      message: 'TSL 禁止对未守卫下界的 base 调用 pow(base, vec3(1 / 2.2))，须先以 max(...) 夹紧（Chart ADR 0018）',
    })
  }

  return problems
}

export function checkGpuStageSource(source, file = 'packages/chart/src/gpu/stage.ts') {
  const problems = []
  const clean = stripComments(source)

  // Rule 10 (G11): wire WebGPU device.lost inside init().then(...) and remove webglcontextlost in dispose()
  const initMatch = clean.match(/\binit\s*\(\s*\)\s*\.\s*then\s*\(/)
  const initCall = initMatch ? extractBalancedBlock(clean, initMatch.index + initMatch[0].length - 1, '(', ')') : null
  const hooksDeviceLostInInit =
    initCall !== null &&
    /(?:\.lost\b|['"]lost['"]|\b(?:attach|bind|hook|watch|wire|subscribe|register)\w*Lost\b)/i.test(initCall)
  const hasDeviceLostHook = /(?:\.lost\b|['"]lost['"])/.test(clean) && /\.\s*then\s*\(/.test(clean)

  const disposeMatch = clean.match(/\bdispose\s*\(\s*\)(?:\s*:\s*void)?\s*\{/)
  const disposeBlock = disposeMatch
    ? extractBalancedBlock(clean, disposeMatch.index + disposeMatch[0].length - 1, '{', '}')
    : null
  const removesWebglListener =
    disposeBlock !== null && /removeEventListener\s*\(\s*['"]webglcontextlost['"]/.test(disposeBlock)

  if (!hooksDeviceLostInInit || !hasDeviceLostHook || !removesWebglListener) {
    problems.push({
      file,
      rule: 'gpu-stage-deferred-device-lost',
      message:
        'GpuStage 须在 init().then(...) 内挂接 device.lost，并在 dispose() 移除 webglcontextlost 监听（ADR 0018）',
    })
  }

  return problems
}

export function checkFootprintLayerSource(source, file = 'packages/chart/src/gpu/footprint-layer.ts') {
  const problems = []
  const clean = stripComments(source)

  // Rule 11 (G12): Instances.reserve() must set needsFullUpload = true and commit() must inspect it
  const reserveMatch = clean.match(/\breserve\s*\([^)]*\)(?:\s*:\s*[^{\n;]+)?\s*\{/)
  const reserveBlock = reserveMatch
    ? extractBalancedBlock(clean, reserveMatch.index + reserveMatch[0].length - 1, '{', '}')
    : null
  const commitMatch = clean.match(/\bcommit\s*\([^)]*\)(?:\s*:\s*[^{\n;]+)?\s*\{/)
  const commitBlock = commitMatch
    ? extractBalancedBlock(clean, commitMatch.index + commitMatch[0].length - 1, '{', '}')
    : null

  const setsFlagInReserve = reserveBlock !== null && /\bneedsFullUpload\s*=\s*true\b/.test(reserveBlock)
  const checksFlagInCommit = commitBlock !== null && /\bneedsFullUpload\b/.test(commitBlock)

  if (!setsFlagInReserve || !checksFlagInCommit) {
    problems.push({
      file,
      rule: 'footprint-reserve-full-upload',
      message: 'FootprintLayer Instances.reserve() 扩容须置位 needsFullUpload 并在 commit() 检查（Chart ADR 0018）',
    })
  }

  return problems
}

export function checkGpuHygiene(repoRoot = fileURLToPath(new URL('..', import.meta.url))) {
  const problems = []
  const gpuDir = join(repoRoot, 'packages/chart/src/gpu')
  if (existsSync(gpuDir)) {
    for (const name of readdirSync(gpuDir).sort()) {
      if (!name.endsWith('.ts') || name.endsWith('.test.ts')) continue
      const relPath = `packages/chart/src/gpu/${name}`
      problems.push(...checkTslSource(readFileSync(join(gpuDir, name), 'utf8'), relPath))
    }
  }

  const stageRel = 'packages/chart/src/gpu/stage.ts'
  const stagePath = join(repoRoot, stageRel)
  if (existsSync(stagePath)) {
    problems.push(...checkGpuStageSource(readFileSync(stagePath, 'utf8'), stageRel))
  }

  const footprintRel = 'packages/chart/src/gpu/footprint-layer.ts'
  const footprintPath = join(repoRoot, footprintRel)
  if (existsSync(footprintPath)) {
    problems.push(...checkFootprintLayerSource(readFileSync(footprintPath, 'utf8'), footprintRel))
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

function readCachedFile(repoRoot, relPath, cache) {
  if (cache.has(relPath)) return cache.get(relPath)
  const absPath = join(repoRoot, relPath)
  const text = existsSync(absPath) ? readFileSync(absPath, 'utf8') : null
  cache.set(relPath, text)
  return text
}

export function run(repoRoot = fileURLToPath(new URL('..', import.meta.url))) {
  const problems = []
  const gpuDir = join(repoRoot, 'packages/chart/src/gpu')
  const shadersDir = join(gpuDir, 'shaders')
  const wgslSourcesText = readFileSync(join(shadersDir, 'wgsl-sources.ts'), 'utf8')
  const constFileCache = new Map()
  const computeEngineText = readCachedFile(repoRoot, DEFAULT_UNIFORM_CONST_FILE, constFileCache) ?? ''

  for (const shader of SHADERS) {
    const { file, exportName, uniformBytesConst, expectedUniformBytes } = shader
    const constRelPath = shader.uniformConstFile ?? DEFAULT_UNIFORM_CONST_FILE
    const relPath = `packages/chart/src/gpu/shaders/${file}`
    const wgslPath = join(shadersDir, file)
    if (!existsSync(wgslPath)) {
      problems.push({
        file: relPath,
        rule: 'wgsl-source-sync',
        message: `缺少 WGSL 着色器源文件 ${file}`,
      })
      continue
    }
    const wgslText = readFileSync(wgslPath, 'utf8')
    const embedded = extractTsExportedTemplate(wgslSourcesText, exportName)
    if (embedded !== wgslText) {
      problems.push({
        file: relPath,
        rule: 'wgsl-source-sync',
        message: `${file} 与 wgsl-sources.ts 中的 ${exportName} 不再逐字节一致`,
      })
    }
    const constSource = readCachedFile(repoRoot, constRelPath, constFileCache)
    const hostBytes = constSource === null ? null : extractConstNumber(constSource, uniformBytesConst)
    if (hostBytes === null) {
      problems.push({
        file: constRelPath,
        rule: 'wgsl-uniform-16b-alignment',
        message: `未在 ${constRelPath} 中找到导出常量 ${uniformBytesConst}`,
      })
    } else if (expectedUniformBytes !== null && hostBytes !== expectedUniformBytes) {
      problems.push({
        file: constRelPath,
        rule: 'wgsl-uniform-16b-alignment',
        message: `${uniformBytesConst}（${String(hostBytes)}）与约定字节长度（${String(expectedUniformBytes)}）不一致`,
      })
    }
    problems.push(
      ...checkWgslSource(wgslText, {
        file: relPath,
        expectedUniformBytes: hostBytes ?? expectedUniformBytes,
      }),
    )
  }

  problems.push(...checkComputeEngineSource(computeEngineText))
  problems.push(...checkGpuHygiene(repoRoot))
  return problems
}

export { run as checkGpuShaders }

function main() {
  const problems = run()
  if (problems.length > 0) {
    for (const p of problems) {
      console.error(`${p.file} [${p.rule}]: ${p.message}`)
    }
    process.exitCode = 1
    return
  }
  console.log('WebGPU/WGSL 数值安全、可移植性与混合管线卫生检查通过')
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main()
}
