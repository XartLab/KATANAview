// SPDX-License-Identifier: AGPL-3.0-only
// Single-Source-of-Truth cross-boundary binary ABI schema registry shared across
// TypeScript DataView packers, Rust #[repr(C)] structs, and WebGPU WGSL shaders.

export type AbiScalarType = 'u32' | 'i32' | 'f32' | 'vec4f'

export interface AbiFieldSpec {
  readonly name: string
  readonly type: AbiScalarType
  readonly atomic?: boolean
}

export interface AbiStructSpec {
  readonly name: string
  readonly usage: 'uniform' | 'storage' | 'ring-header'
  readonly expectedBytes: number
  readonly fields: readonly AbiFieldSpec[]
}

export interface ComputedAbiField {
  readonly name: string
  readonly type: AbiScalarType
  readonly offset: number
  readonly size: number
  readonly align: number
  readonly atomic: boolean
}

export interface ComputedStructLayout {
  readonly name: string
  readonly totalBytes: number
  readonly maxAlign: number
  readonly isUniform16Aligned: boolean
  readonly matchesExpectedBytes: boolean
  readonly fields: readonly ComputedAbiField[]
}

const SCALAR_SIZE: Readonly<Record<AbiScalarType, number>> = {
  u32: 4,
  i32: 4,
  f32: 4,
  vec4f: 16,
}

const SCALAR_ALIGN: Readonly<Record<AbiScalarType, number>> = {
  u32: 4,
  i32: 4,
  f32: 4,
  vec4f: 16,
}

const WGSL_TYPE_NAME: Readonly<Record<AbiScalarType, string>> = {
  u32: 'u32',
  i32: 'i32',
  f32: 'f32',
  vec4f: 'vec4<f32>',
}

const RUST_TYPE_NAME: Readonly<Record<AbiScalarType, string>> = {
  u32: 'u32',
  i32: 'i32',
  f32: 'f32',
  vec4f: '[f32; 4]',
}

function alignUp(offset: number, align: number): number {
  const rem = offset % align
  return rem === 0 ? offset : offset + (align - rem)
}

export function computeStructLayout(spec: AbiStructSpec): ComputedStructLayout {
  const computed: ComputedAbiField[] = []
  let cursor = 0
  let maxAlign = 4

  for (const field of spec.fields) {
    const size = SCALAR_SIZE[field.type]
    const align = SCALAR_ALIGN[field.type]
    if (align > maxAlign) {
      maxAlign = align
    }
    const offset = alignUp(cursor, align)
    computed.push({
      name: field.name,
      type: field.type,
      offset,
      size,
      align,
      atomic: Boolean(field.atomic),
    })
    cursor = offset + size
  }

  const totalBytes = alignUp(cursor, maxAlign)
  const isUniform16Aligned = spec.usage !== 'uniform' || totalBytes % 16 === 0
  return {
    name: spec.name,
    totalBytes,
    maxAlign,
    isUniform16Aligned,
    matchesExpectedBytes: totalBytes === spec.expectedBytes,
    fields: computed,
  }
}

export function emitWgslStruct(spec: AbiStructSpec): string {
  const lines: string[] = [`struct ${spec.name} {`]
  for (const f of spec.fields) {
    const base = WGSL_TYPE_NAME[f.type]
    const ty = f.atomic ? `atomic<${base}>` : base
    lines.push(`  ${f.name}: ${ty},`)
  }
  lines.push('};')
  return lines.join('\n')
}

export function emitRustReprCStruct(spec: AbiStructSpec): string {
  const layout = computeStructLayout(spec)
  const lines: string[] = ['#[repr(C)]', `pub struct ${spec.name} {`]
  for (const f of spec.fields) {
    lines.push(`    pub ${f.name}: ${RUST_TYPE_NAME[f.type]},`)
  }
  lines.push('}')
  lines.push(`const _: () = assert!(core::mem::size_of::<${spec.name}>() == ${layout.totalBytes});`)
  return lines.join('\n')
}

/** Canonical ABI definitions synchronized with Patches 05-08 and Patch 10. */
export const KATANA_ABI_SCHEMAS: readonly AbiStructSpec[] = [
  {
    name: 'HeatmapParams',
    usage: 'uniform',
    expectedBytes: 32,
    fields: [
      { name: 'width', type: 'u32' },
      { name: 'height', type: 'u32' },
      { name: 'min_amount', type: 'f32' },
      { name: 'max_amount', type: 'f32' },
      { name: 'gamma', type: 'f32' },
      { name: 'use_log', type: 'u32' },
      { name: 'height_scale', type: 'f32' },
      { name: 'unwritten_sentinel', type: 'f32' },
    ],
  },
  {
    name: 'NormalizedCell',
    usage: 'storage',
    expectedBytes: 16,
    fields: [
      { name: 'intensity', type: 'f32' },
      { name: 'height', type: 'f32' },
      { name: 'normal_x', type: 'f32' },
      { name: 'normal_z', type: 'f32' },
    ],
  },
  {
    name: 'FootprintCell',
    usage: 'storage',
    expectedBytes: 32,
    fields: [
      { name: 'bar_index', type: 'u32' },
      { name: 'price_tick', type: 'i32' },
      { name: 'buy_vol', type: 'f32' },
      { name: 'sell_vol', type: 'f32' },
      { name: 'total_vol', type: 'f32' },
      { name: 'delta', type: 'f32' },
      { name: 'trades', type: 'u32' },
      { name: 'zone_mask', type: 'u32' },
    ],
  },
  {
    name: 'ClusterScanParams',
    usage: 'uniform',
    expectedBytes: 48,
    fields: [
      { name: 'cell_count', type: 'u32' },
      { name: 'max_matches', type: 'u32' },
      { name: 'min_volume', type: 'f32' },
      { name: 'max_volume', type: 'f32' },
      { name: 'min_abs_delta', type: 'f32' },
      { name: 'delta_sign', type: 'i32' },
      { name: 'min_imbalance_pct', type: 'f32' },
      { name: 'min_trades', type: 'u32' },
      { name: 'required_zone_mask', type: 'u32' },
      { name: '_pad0', type: 'u32' },
      { name: '_pad1', type: 'u32' },
      { name: '_pad2', type: 'u32' },
    ],
  },
  {
    name: 'FootprintInstance',
    usage: 'storage',
    expectedBytes: 64,
    fields: [
      { name: 'c0', type: 'vec4f' },
      { name: 'c1', type: 'vec4f' },
      { name: 'c2', type: 'vec4f' },
      { name: 'c3', type: 'vec4f' },
    ],
  },
  {
    name: 'CullParams',
    usage: 'uniform',
    expectedBytes: 48,
    fields: [
      { name: 'instance_count', type: 'u32' },
      { name: 'max_visible', type: 'u32' },
      { name: 'min_bar', type: 'f32' },
      { name: 'max_bar', type: 'f32' },
      { name: 'min_price_rel', type: 'f32' },
      { name: 'max_price_rel', type: 'f32' },
      { name: 'min_alpha', type: 'f32' },
      { name: 'min_ratio', type: 'f32' },
      { name: '_pad0', type: 'u32' },
      { name: '_pad1', type: 'u32' },
      { name: '_pad2', type: 'u32' },
      { name: '_pad3', type: 'u32' },
    ],
  },
  {
    name: 'DrawIndirectArgs',
    usage: 'storage',
    expectedBytes: 20,
    fields: [
      { name: 'index_count', type: 'u32' },
      { name: 'instance_count', type: 'u32', atomic: true },
      { name: 'first_index', type: 'u32' },
      { name: 'base_vertex', type: 'i32' },
      { name: 'first_instance', type: 'u32' },
    ],
  },
  {
    name: 'ZeroCopyFrameHeader',
    usage: 'ring-header',
    expectedBytes: 16,
    fields: [
      { name: 'magic', type: 'u32' },
      { name: 'kind', type: 'u32' },
      { name: 'byte_length', type: 'u32' },
      { name: 'trace_id', type: 'u32' },
    ],
  },
]
