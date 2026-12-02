# SPDX-License-Identifier: AGPL-3.0-only
"""按表里的实际行重写 docs/parity 的各项计数（各文件统计表、README 的文件行与合计、工作包行）。口径同 verify.py。"""
import collections
import re
import sys

root = sys.argv[1]
STATUS = ['有', '部分', '没有', '等后端', '不做']
<<<<<<< HEAD
files = {'atas-x': 'ATAS', 'tradingview': 'TV', 'openmarket': 'OM', 'tsp': 'TSP', 'qmt': 'QMT', 'dsa': 'DSA'}
=======
files = {'atas-x': 'ATAS', 'tradingview': 'TV', 'openmarket': 'OM', 'tsp': 'TSP', 'qmt': 'QMT', 'institutional': 'INST'}
>>>>>>> origin/main


def rows(text):
    out = []
    sec = None
    for line in text.split('\n'):
        m = re.match(r'^#{2,3} (.*)', line)
        if m:
            sec = m.group(1).strip()
        if not line.startswith('| '):
            continue
        cols = [x.strip() for x in re.split(r'(?<!\\)\|', line.strip())[1:-1]]
        if sec != '统计' and len(cols) == 7 and cols[3] in STATUS:
            mm = re.search(r'\[#(\d+)\]', cols[5])
            out.append((sec, cols[3], mm.group(1) if mm else '—'))
    return out


def nums(sel):
    c = collections.Counter(x[1] for x in sel)
    return [len(sel)] + [c[s] for s in STATUS]


allrows = {}
for f, tag in files.items():
    path = f'{root}/docs/parity/{f}.md'
    text = open(path, encoding='utf-8').read()
    r = rows(text)
    allrows[tag] = r
    block = re.search(r'## 统计\n\n(.*?)\n\n', text, re.S)
    lines = block.group(1).split('\n')
    out = ['| 节 | 行数 | 有 | 部分 | 没有 | 等后端 | 不做 |', '|---|---|---|---|---|---|---|']
    for line in lines[2:]:
        cols = [x.strip() for x in line.strip().strip('|').split('|')]
        name = cols[0]
        if name.startswith('**'):
            want = nums(r)
            out.append('| ' + name + ' | ' + ' | '.join(f'**{n}**' for n in want) + ' |')
            continue
        if name[0].isdigit():
            prefix = name.split('（')[0].split(' ')[0].rstrip('.')
            sel = [x for x in r if x[0] and (x[0].startswith(prefix + '.') or x[0].startswith(prefix + ' '))]
        else:
            sel = [x for x in r if x[0] and x[0].startswith(name[:6])]
        out.append('| ' + name + ' | ' + ' | '.join(str(n) for n in nums(sel)) + ' |')
    text = text[: block.start(1)] + '\n'.join(out) + text[block.end(1) :]
    open(path, 'w', encoding='utf-8').write(text)

path = f'{root}/docs/parity/README.md'
readme = open(path, encoding='utf-8').read()
total = [0] * 6
for f, tag in files.items():
    want = nums(allrows[tag])
    total = [a + b for a, b in zip(total, want)]
    readme = re.sub(
        rf'(\[[^\]]*\]\({f}\.md\)[^\n]*?\| )\d+ \| \d+ \| \d+ \| \d+ \| \d+ \|(?: \d+ \|)?',
        lambda m: m.group(1) + ' | '.join(str(n) for n in want) + ' |',
        readme,
    )
readme = re.sub(
    r'\| \*\*合计\*\* \| \| (\*\*\d+\*\* \| ){4,5}\*\*\d+\*\* \|',
    '| **合计** | | ' + ' | '.join(f'**{n}**' for n in total) + ' |',
    readme,
)
pk = collections.defaultdict(collections.Counter)
for tag, r in allrows.items():
    if tag in ('QMT', 'INST'):
        continue  # QMT 表的缺口行暂归跟踪票 #1642、机构级表的缺口行归 #2047 与各专属票，工作包表没有这两列
    for _, _, p in r:
        pk[p][tag] += 1


def package(m):
    p = m.group(1)
    if p == '154':
        return m.group(0)
    c = pk[p]
    want = [sum(c.values()), c['ATAS'], c['TV'], c['OM'], c['TSP']]
    return m.group(0)[: m.start(3) - m.start(0)] + ' | '.join(str(n) for n in want) + ' |'


readme = re.sub(r'\| \[#(\d+)\]\(https[^)]*\) \| ([^|]*)\| (\d+) \| (\d+) \| (\d+) \| (\d+) \| (\d+) \|', package, readme)
open(path, 'w', encoding='utf-8').write(readme)
readme = re.sub(r'\| 文件 \| 参照 \| 行数 \| 有 \| 部分 \| 没有 \| 等后端 \|\n\|---\|---\|---\|---\|---\|---\|---\|\n',
                '| 文件 | 参照 | 行数 | 有 | 部分 | 没有 | 等后端 | 不做 |\n|---|---|---|---|---|---|---|---|\n', readme)
open(path, 'w', encoding='utf-8').write(readme)
print('rewritten')
