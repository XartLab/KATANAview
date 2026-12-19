# SPDX-License-Identifier: AGPL-3.0-only
"""核对 docs/parity。默认只查表里的行（列数、状态取值、issue 列、出处），不查统计：统计由 main 上的工作流（parity-stats.yml）重算，PR 不维护，见 #1264。
加 --counts 才再查各项计数与表里的实际行是否一致：各文件统计表、README 的文件行与工作包行、每行合计。有问题时退出码 1。
用法：verify.py <仓库根目录> [--counts]"""
import re, sys, collections
args = [a for a in sys.argv[1:] if a != '--counts']
root = args[0]
counts = '--counts' in sys.argv[1:]
STATUS = ['有', '部分', '没有', '不做']  # 2026-11-21 用户定取消「等后端」
files = {'atas-x': 'ATAS', 'tradingview': 'TV', 'openmarket': 'OM', 'tsp': 'TSP', 'qmt': 'QMT', 'institutional': 'INST', 'fupanba': 'FPB'}
def rows(f):
    out = []
    sec = None
    for line in open(f'{root}/docs/parity/{f}.md', encoding='utf-8').read().split('\n'):
        m = re.match(r'^#{2,3} (.*)', line)
        if m: sec = m.group(1).strip()
        if not line.startswith('| '): continue
        cols = [x.strip() for x in re.split(r'(?<!\\)\|', line.strip())[1:-1]]
        if sec != '统计' and len(cols) == 7 and cols[3] in STATUS:
            mm = re.search(r'\[#(\d+)\]', cols[5])
            out.append((sec, cols[3], mm.group(1) if mm else '—'))
    return out
def row_problems(f):
    """只看行本身：状态取值、issue 列、出处列。表头、分隔线和统计表不是功能行，跳过。"""
    out = []
    sec = None
    for n, line in enumerate(open(f'{root}/docs/parity/{f}.md', encoding='utf-8').read().split('\n'), 1):
        m = re.match(r'^#{2,3} (.*)', line)
        if m: sec = m.group(1).strip()
        if sec == '统计' or not line.startswith('| '): continue
        cols = [x.strip() for x in re.split(r'(?<!\\)\|', line.strip())[1:-1]]
        if len(cols) != 7 or cols[0] == '#' or set(cols[0]) <= set('-'): continue
        if cols[3] not in STATUS: out.append((n, '状态取值不对：' + cols[3]))
        if not (cols[5] == '—' or re.fullmatch(r'(\[?#\d+\]?[、，, ]*)+', cols[5])): out.append((n, 'issue 列不对：' + cols[5]))
        if not cols[6]: out.append((n, '出处为空'))
    return out
bad = 0
for f in files:
    for n, why in row_problems(f):
        bad += 1; print('ROW', f'{f}.md:{n}', why)
allrows = {}
countedrows = {}
if not counts:
    print('rows problems:', bad)
    sys.exit(1 if bad else 0)
for f, tag in files.items():
    r = rows(f); allrows[tag] = r
    # file stats table
    text = open(f'{root}/docs/parity/{f}.md', encoding='utf-8').read()
    m = re.search(r'\| \*\*合计\*\* \| \*\*(\d+)\*\* \| \*\*(\d+)\*\* \| \*\*(\d+)\*\* \| \*\*(\d+)\*\* \| \*\*(\d+)\*\* \|', text)
    got = list(map(int, m.groups()))
    # per-section rows in stats table (top-level sections: those starting with number or name)
    # 计数范围 = 统计表列出的节：复盘吧只列第 1–5 节，第 6 节重读行不计（fupanba.md 头部的约定），其余表列出全部节
    counted = []
    stats = re.search(r'## 统计\n\n(.*?)\n\n', text, re.S).group(1).split('\n')[2:-1]
    for line in stats:
        cols = [x.strip() for x in line.strip().strip('|').split('|')]
        name = cols[0]; nums = list(map(int, cols[1:]))
        key = name.split('（')[0].split(' ')[0] if name[0].isdigit() else None
        if key:
            prefix = key.rstrip('.')
            sel = [x for x in r if x[0] and (x[0].startswith(prefix + '.') or x[0].startswith(prefix + ' '))]
        else:
            sel = [x for x in r if x[0] and x[0].startswith(name[:6])]
        counted.extend(sel)
        cc = collections.Counter(x[1] for x in sel)
        want = [len(sel)] + [cc[s] for s in STATUS]
        if nums != want: bad += 1; print('SECTION MISMATCH', f, name[:40], nums, want)
    countedrows[tag] = counted
    cc = collections.Counter(x[1] for x in counted)
    want = [len(counted)] + [cc[s] for s in STATUS]
    if got != want: bad += 1; print('FILE TOTAL MISMATCH', f, got, want)
# README
readme = open(f'{root}/docs/parity/README.md', encoding='utf-8').read()
for f, tag in files.items():
    r = countedrows[tag]  # README 展示行与文件统计表同一口径：统计表列出的节（复盘吧只算第 1–5 节）
    c = collections.Counter(x[1] for x in r)
    m = re.search(rf'\[[^\]]*\]\({f}\.md\)[^\n]*\| (\d+) \| (\d+) \| (\d+) \| (\d+) \| (\d+) \|', readme)
    got = list(map(int, m.groups())); want = [len(r)] + [c[s] for s in STATUS]
    if got != want: bad += 1; print('README FILE MISMATCH', f, got, want)
pk = collections.defaultdict(collections.Counter)
for tag, r in allrows.items():
    if tag in ('QMT', 'INST', 'FPB'): continue  # QMT 表的缺口行暂归跟踪票 #1642、机构级表的缺口行归 #2047 与各专属票；复盘吧的缺口行归 #2164 等六个模块票，但按 fupanba.md 头部的约定暂不计入跨表工作包表
    for sec, st, p in r: pk[p][tag] += 1
for m in re.finditer(r'\| \[#(\d+)\]\(https[^)]*\) \| ([^|]*)\| (\d+) \| (\d+) \| (\d+) \| (\d+) \| (\d+) \|', readme):
    p = m.group(1); got = list(map(int, m.groups()[2:]))
    c = pk[p]; want = [sum(c.values()), c['ATAS'], c['TV'], c['OM'], c['TSP']]
    if p in ('154',): continue
    if got != want: bad += 1; print('PKG MISMATCH', p, got, want)
for f in files:
    text = open(f'{root}/docs/parity/{f}.md', encoding='utf-8').read()
    for line in re.search(r'## 统计\n\n(.*?)\n\n', text, re.S).group(1).split('\n')[2:]:
        n = [int(x.strip().strip('*')) for x in line.strip().strip('|').split('|')[1:]]
        if n[0] != sum(n[1:]): bad += 1; print('SUM MISMATCH', f, line[:40])
print('mismatches (rows + counts):', bad)
sys.exit(1 if bad else 0)
