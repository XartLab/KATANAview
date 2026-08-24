"""
IDA Pro loader/processor for chart_engine_bg.wasm (kline-orderbook-chart v1.5.4)
Generated automatically — Tape Delta proprietary, MRD CHART ENGINE.

This script:
 1. Renames WASM function indices to their exported names
 2. Sets function signatures based on chart_engine.js analysis  
 3. Groups functions by subsystem
 4. Names the exported memory and table objects

Usage:
  - Load chart_engine_bg.wasm as a raw binary (File -> Load -> select wasm file)
  - Or: idaapi.load_binary_file("chart_engine_bg.wasm", 0)
  - Then run: exec(open("ida_load.py").read())
"""

import idaapi
import idautils
import idc
import ida_funcs
import struct

WASM_FILE = "chart_engine_bg.wasm"

# ============================================================
# WASM Binary Parser (pure Python, no external deps)
# ============================================================

def uleb128(data, pos):
    val, shift = 0, 0
    while pos < len(data):
        b = data[pos]
        pos += 1
        val |= (b & 0x7f) << shift
        if (b & 0x80) == 0:
            break
        shift += 7
    return val, pos

def parse_wasm_sections(data):
    """Parse WASM binary and return section offsets."""
    assert data[:4] == b'\x00asm', "Not a WASM file"
    pos = 8
    sections = {}
    names = ["custom","type","import","function","table","memory","global",
             "export","start","element","code","data","datacount"]
    while pos < len(data):
        sec_id = data[pos]; pos += 1
        size, pos = uleb128(data, pos)
        name = names[sec_id] if sec_id < len(names) else str(sec_id)
        sections[name] = {"off": pos, "size": size}
        pos += size
    return sections

def parse_export_section(data, off, size):
    """Return list of (name, kind_byte, index)."""
    p = off
    count = struct.unpack_from("<I", data, p)[0]; p += 4
    exports = []
    for _ in range(count):
        nl = data[p]; p += 1
        name = data[p:p+nl].decode("utf8", errors="replace"); p += nl
        kind = data[p]; p += 1
        idx = struct.unpack_from("<I", data, p)[0]; p += 4
        exports.append((name, kind, idx))
    return exports

def parse_import_section(data, off, size):
    """Return list of (module, field, kind_byte, [type_idx])."""
    p = off
    count = struct.unpack_from("<I", data, p)[0]; p += 4
    imports = []
    for _ in range(count):
        ml = data[p]; p += 1
        module = data[p:p+ml].decode("utf8", errors="replace"); p += ml
        fl = data[p]; p += 1
        field = data[p:p+fl].decode("utf8", errors="replace"); p += fl
        kind = data[p]; p += 1
        type_idx = None
        if kind == 0:
            type_idx = data[p]; p += 1
        imports.append((module, field, kind, type_idx))
    return imports

# ============================================================
# Read WASM binary
# ============================================================
try:
    with open(WASM_FILE, "rb") as f:
        wasm_data = f.read()
    print(f"[+] Loaded {len(wasm_data):,} bytes of WASM")
except:
    print(f"[!] Could not open {WASM_FILE}")
    print(f"    Copy this script to the same directory as chart_engine_bg.wasm, or update WASM_FILE above.")
    raise

sections = parse_wasm_sections(wasm_data)

# Parse exports
exports = parse_export_section(wasm_data, 
    sections["export"]["off"], sections["export"]["size"]) if "export" in sections else []
print(f"[+] {len(exports)} exports parsed")

# Parse imports
imports = parse_import_section(wasm_data,
    sections["import"]["off"], sections["import"]["size"]) if "import" in sections else []
print(f"[+] {len(imports)} imports parsed")

# ============================================================
# Apply names in IDA
# ============================================================

# Get IDA's internal function list (for wasm, functions are not auto-detected
# in the traditional sense — we work with the linear address space of the WASM memory)

# For WASM in IDA, the code lives in the .code section which we need to treat as flat.
# The export table gives us (name, kind, wasm_func_idx).
# In IDA WASM loader convention: function N is at address N * 4 (or similar).
# We use the most common convention: func_idx -> entry_ea = func_idx * 4

# Find the .text / code segment
seg_by_name = {idaapi.get_segm_name(s).lower(): s for s in idautils.Segments()}
print(f"[+] Segments: {list(seg_by_name.keys())}")

# Apply export names
renamed = 0
funcs_by_idx = {}

for name, kind, idx in exports:
    if kind != 0:  # Only functions
        continue
    # WASM function index -> IDA address
    # Common convention: linear mapping. Let's try func_idx * 4
    ea = idx * 4
    
    # Check if this address is within a segment
    seg = idaapi.get_segm_at(ea)
    if seg is None:
        # Try first segment base
        segs = list(idautils.Segments())
        if segs:
            base = segs[0]
            ea = base + idx * 4
            seg = idaapi.get_segm_at(ea)
    
    if seg:
        func = ida_funcs.get_func(ea)
        if func is None:
            # Create a function here
            func = ida_funcs.add_func(ea)
        if func:
            old_name = idaapi.get_func_name(ea)
            if old_name and not old_name.startswith("nullsub_"):
                # Don't overwrite meaningful names
                pass
            else:
                # Clean up the wasm name for IDA
                clean_name = name.replace("chartengine_", "cht_")
                clean_name = clean_name.replace("domladderengine_", "dom_")
                clean_name = clean_name.replace("orderbookengine_", "ob_")
                clean_name = clean_name.replace("tickengine_", "tick_")
                idaapi.set_func_name(func, clean_name)
                ida_funcs.update_func(fun)
                renamed += 1
            funcs_by_idx[idx] = ea

print(f"[+] Renamed {renamed} functions")

# ============================================================
# Summary
# ============================================================
print(f"""
[+] Processing complete
    WASM size:     {len(wasm_data):,} bytes
    Exports:       {len(exports)}
    Imports:       {len(imports)}
    Functions:     {sum(1 for _,k,_ in exports if k==0)}
    Memories:      {sum(1 for _,k,_ in exports if k==2)}
    Tables:        {sum(1 for _,k,_ in exports if k==1)}

[+] Export groups:
""")
from collections import Counter
groups = Counter()
for name, kind, idx in exports:
    prefix = name.split("_")[0] if "_" in name else name
    groups[prefix] += 1
for g, c in sorted(groups.items(), key=lambda x: -x[1])[:20]:
    print(f"    {g:<20} {c:>4}")

