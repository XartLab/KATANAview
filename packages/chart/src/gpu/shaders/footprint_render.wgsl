// SPDX-License-Identifier: AGPL-3.0-only
// Route B native WebGPU vertex & fragment shader for footprint cells and glyphs.
// Consumes the exact 64-byte FootprintInstance storage buffer produced by footprint_cull.wgsl
// via DrawIndexedIndirect (index_count = 6 over a 4-vertex unit quad [0, 1, 2, 2, 1, 3]).
// Conforms to Chart ADR 0017 (zero for-loops, zero overrides, 16-byte aligned 80B uniform struct).

struct FootprintViewUniforms {
  view_w: f32,
  view_h: f32,
  dpr: f32,
  x0: f32,
  spacing: f32,
  bar_width: f32,
  y0: f32,
  dy: f32,
  scale: f32,
  line: f32,
  glyph_row: f32,
  glyph_size: f32,
  glyph_gap: f32,
  glyph_inset: f32,
  cell_w: f32,
  cell_h: f32,
  pad: f32,
  atlas_w: f32,
  atlas_h: f32,
  half_rows: f32,
};

struct FootprintInstance {
  c0: vec4<f32>,
  c1: vec4<f32>,
  c2: vec4<f32>,
  c3: vec4<f32>,
};

struct RowMetrics {
  left: f32,
  row_top: f32,
  row_height: f32,
};

struct CellVertexOut {
  @builtin(position) position: vec4<f32>,
  @location(0) local: vec2<f32>,
  @location(1) extent: vec2<f32>,
  @location(2) @interpolate(flat) kind: f32,
  @location(3) color: vec4<f32>,
};

struct GlyphVertexOut {
  @builtin(position) position: vec4<f32>,
  @location(0) uv: vec2<f32>,
  @location(1) color: vec4<f32>,
};

@group(0) @binding(0) var<uniform> view: FootprintViewUniforms;
@group(0) @binding(1) var<storage, read> visible_instances: array<FootprintInstance>;
@group(0) @binding(2) var atlas_tex: texture_2d<f32>;
@group(0) @binding(3) var atlas_sampler: sampler;

// Matches footprint-layer.ts snap = floor(v + 0.5) (round half toward +inf, matching Canvas2D Math.round).
fn snap_px(value: f32) -> f32 {
  return floor(value + 0.5);
}

fn quad_corner(vid: u32) -> vec2<f32> {
  return vec2<f32>(f32(vid & 1u), f32((vid >> 1u) & 1u));
}

fn compute_row(bar: f32, top: f32, bottom: f32, reference: f32) -> RowMetrics {
  let dpr = max(view.dpr, 1.0);
  let left = snap_px((view.x0 + bar * view.spacing) * dpr) - floor(view.bar_width * 0.5);
  let origin = snap_px((view.y0 + reference * view.dy) * dpr);
  let a = origin + snap_px((reference - top) * view.scale);
  let b = origin + snap_px((reference - bottom) * view.scale);
  let span = abs(b - a);
  let gap = select(0.0, snap_px(dpr), span > dpr * 4.0);
  return RowMetrics(left, min(a, b), max(1.0, span - gap));
}

fn to_clip(pixels: vec2<f32>) -> vec4<f32> {
  let vw = max(view.view_w, 1.0);
  let vh = max(view.view_h, 1.0);
  return vec4<f32>(
    (pixels.x / vw) * 2.0 - 1.0,
    1.0 - (pixels.y / vh) * 2.0,
    0.0,
    1.0,
  );
}

@vertex
fn vs_cell(
  @builtin(vertex_index) vid: u32,
  @builtin(instance_index) iid: u32,
) -> CellVertexOut {
  let inst = visible_instances[iid];
  let c0 = inst.c0;
  let c1 = inst.c1;
  let c2 = inst.c2;
  let c3 = inst.c3;

  let row = compute_row(c0.x, c0.y, c0.z, c3.x);
  let width = view.bar_width;
  let half_round = snap_px(width * 0.5);
  let half_floor = floor(width * 0.5);

  let start = select(select(half_floor, half_round, c1.x < 1.5), 0.0, c1.x < 0.5);
  var base: f32 = view.line * 2.0;
  if (c1.y < 0.5) {
    base = width;
  } else if (c1.y < 1.5) {
    base = half_round;
  } else if (c1.y < 2.5) {
    base = width - half_round;
  } else if (c1.y < 3.5) {
    base = half_floor;
  } else if (c1.y < 4.5) {
    base = width - half_floor;
  }

  let length = max(0.0, snap_px(base * c1.z));
  let x = select(row.left + start - length, row.left + start, c1.w > 0.0);
  let extent = vec2<f32>(length, row.row_height);
  let quad = quad_corner(vid);
  let local = quad * extent;

  var out: CellVertexOut;
  out.position = to_clip(vec2<f32>(x, row.row_top) + local);
  out.local = local;
  out.extent = extent;
  out.kind = c0.w;
  out.color = c2;
  return out;
}

@fragment
fn fs_cell(in: CellVertexOut) -> @location(0) vec4<f32> {
  let inside = in.local.x >= view.line
    && in.local.x < (in.extent.x - view.line)
    && in.local.y >= view.line
    && in.local.y < (in.extent.y - view.line);
  if (in.kind > 0.5 && inside) {
    discard;
  }
  return in.color;
}

@vertex
fn vs_glyph(
  @builtin(vertex_index) vid: u32,
  @builtin(instance_index) iid: u32,
) -> GlyphVertexOut {
  let inst = visible_instances[iid];
  let g0 = inst.c0;
  let g1 = inst.c1;
  let g2 = inst.c2;
  let g3 = inst.c3;

  let row = compute_row(g0.x, g0.y, g0.z, g3.x);
  let center_y = row.row_top + row.row_height * 0.5;
  let anchor = select(view.bar_width - view.glyph_inset, view.bar_width * 0.5, g1.x < 0.5);
  let text_x = row.left + anchor + g1.y * view.glyph_gap + g1.z * view.glyph_size;
  let cell_size = vec2<f32>(view.cell_w, view.cell_h);
  let origin = vec2<f32>(
    snap_px(text_x) - view.pad,
    snap_px(center_y - view.cell_h * 0.5),
  );
  let quad = quad_corner(vid);

  let atlas_row = view.glyph_row + g1.w * view.half_rows + quad.y;
  let atlas_dim = vec2<f32>(max(view.atlas_w, 1.0), max(view.atlas_h, 1.0));
  let uv = vec2<f32>((g0.w + quad.x) * view.cell_w, atlas_row * view.cell_h) / atlas_dim;

  var out: GlyphVertexOut;
  out.position = to_clip(origin + quad * cell_size);
  out.uv = uv;
  out.color = g2;
  return out;
}

@fragment
fn fs_glyph(in: GlyphVertexOut) -> @location(0) vec4<f32> {
  let cov = textureSample(atlas_tex, atlas_sampler, in.uv).a;
  return vec4<f32>(in.color.rgb, in.color.a * cov);
}
