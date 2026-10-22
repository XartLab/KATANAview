# SPDX-License-Identifier: AGPL-3.0-only
"""合并后查对齐表里分支改过的行有没有丢：分支相对 merge-base 加的行（表格行），合并结果里没有原样的列出来（统计表除外）。用法：lost.py <分支>"""
import re, subprocess, sys
b = sys.argv[1]
base = subprocess.check_output(['git', 'merge-base', 'HEAD', b], text=True).strip()
diff = subprocess.check_output(['git', 'diff', f'{base}...{b}', '--', 'docs/parity/'], text=True)
f = None
lost = 0
for line in diff.split('\n'):
    if line.startswith('+++ b/'): f = line[6:]; cur = open(f, encoding='utf-8').read()
    elif line.startswith('+| ') and f and not line.startswith('+| 节') and not line.startswith('+| **合计') and not re.match(r'\+\| (\d+\.|未核实)', line) and '](' not in line.split('|')[1]:
        row = line[1:]
        if row not in cur:
            cols = row.split('|')
            if len(cols) > 8 or f.endswith('README.md'): continue
            lost += 1; print('LOST', f, row[:150])
print('lost:', lost)
