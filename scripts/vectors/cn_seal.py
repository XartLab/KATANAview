# SPDX-License-Identifier: AGPL-3.0-only
"""封板盘口（#2768）的金样例：写 packages/market/src/cn-seal.vectors.json，TS 实现（cn-seal.ts）要逐项对上。

判定那一组（verdicts）每条输入跑两遍：
- tsp：直接 import tick-stock-panel 的 DepthService（MIT，backend/app/services/depth_service.py，提交 ef7a9c9c6f3cd50211cf0760cc628715145939b5，
  2026-12-07 读），调它的 _seal_locked 与 _read_from_memory（同一份 depth_data、涨停 / 跌停名单），记下它的 sealed 与 vol；
  它 import 的 polars、tivelo_* 与市场时钟在这里换成空壳（判定这两步不用它们），不改它的代码。
- expected：我们的口径（cn-seal.ts 文件头），这里不引 TS 的任何代码，逐条写出结论与依据（basis）；跟 TSP 不一样的写清为什么。
比较那一组（changes）TSP 没有对应的函数（它只有用户设的绝对阈值，strategy/monitor.py 的 _evaluate_ladder），照 #2768 的口径手算，逐条写依据。

用法（在仓库根目录跑）：
  python3 scripts/vectors/cn_seal.py <tick-stock-panel 的克隆目录> && pnpm exec vp fmt packages/market/src/cn-seal.vectors.json
"""
import json
import sys
import types

OUT = 'packages/market/src/cn-seal.vectors.json'


def load_tsp(root):
    """import TSP 的 DepthService：判定用不到的依赖换成空壳。"""
    sys.path.insert(0, f'{root}/backend')
    sys.modules['polars'] = types.ModuleType('polars')
    clock = types.ModuleType('app.market_time')
    clock.cn_now = lambda: None
    clock.cn_today = lambda: None
    sys.modules['app.market_time'] = clock
    providers = types.ModuleType('app.data_providers')
    providers.__path__ = [f'{root}/backend/app/data_providers']
    sys.modules['app.data_providers'] = providers
    from app.services.depth_service import DepthService
    return DepthService


def tsp_verdict(DepthService, case):
    """TSP 对这一条的结论：降级（没有能力、历史日）不调判定；取不到盘口时它的 depth_data 里没有这只。"""
    pending = case.get('pending')
    if pending in ('no_depth', 'historical'):
        return {'sealed': None, 'vol': None, 'note': 'TSP 降级（useSealedDegrade）：不判'}
    service = DepthService()
    side = case['side']
    depth = {}
    if case['book'] is not None:
        bids = [level[1] for level in case['book']['bids']]
        asks = [level[1] for level in case['book']['asks']]
        depth['X'] = {'bid_volumes': bids, 'ask_volumes': asks}
    up = ['X'] if side == 'up' else []
    down = ['X'] if side == 'down' else []
    service._seal_locked(depth, up, down, None, False)
    found = service._read_from_memory(side == 'down').get('X')
    if found is None:
        return {'sealed': None, 'vol': None, 'note': 'TSP：这一轮 depth 里没有这只，sealed 为空（pending）'}
    return {'sealed': found['sealed'], 'vol': found['vol']}


def book(bids, asks):
    """五档：[[价, 股], …]，不足五档补价 0、量 0（腾讯涨停时卖盘就是这样）。"""
    pad = lambda side: [list(level) for level in side] + [[0, 0]] * (5 - len(side))
    return {'bids': pad(bids), 'asks': pad(asks)}


UP = {'up': 11.0, 'down': 9.0}
DOWN = {'up': 11.0, 'down': 9.0}
ST = {'up': 2.1, 'down': 1.9}

VERDICTS = [
    {
        'name': '涨停封死：卖盘清空，买一在涨停价上',
        'input': {'last': 11.0, 'limit': UP, 'tick': 0.01, 'side': 'up',
                  'book': book([[11.0, 1234500], [10.99, 20000], [10.98, 3000]], [])},
        'expected': {'status': 'real', 'side': 'up', 'price': 11.0, 'against': 0, 'qty': 1234500, 'amount': 13579500.0},
        'basis': '卖盘在 11.00 及以下没有量，本方 11.00 上 1234500 股；封单额 1234500 × 11.00（板价）= 13579500。TSP 同（卖一量 0、封单 = 买一量）。',
    },
    {
        'name': '涨停没封死：涨停价上还有卖单',
        'input': {'last': 11.0, 'limit': UP, 'tick': 0.01, 'side': 'up',
                  'book': book([[11.0, 800000], [10.99, 5000]], [[11.0, 5000]])},
        'expected': {'status': 'fake', 'side': 'up', 'price': 11.0, 'against': 5000, 'qty': 800000, 'amount': 8800000.0},
        'basis': '卖一在 11.00 有 5000 股：对面没清，没封死。TSP 同（卖一量不为 0 → sealed False）。',
    },
    {
        'name': '涨停价上没有买单：卖盘清空但买一在 10.99',
        'input': {'last': 11.0, 'limit': UP, 'tick': 0.01, 'side': 'up',
                  'book': book([[10.99, 30000], [10.98, 1000]], [])},
        'expected': {'status': 'fake', 'side': 'up', 'price': 11.0, 'against': 0, 'qty': 0, 'amount': 0.0},
        'basis': '跟 TSP 不同：TSP 只看卖一量为 0 就判真封、拿买一（10.99 的 30000）当封单；我们要本方在板价上有量，11.00 上没有买单，算没封死（板价上无量）。',
    },
    {
        'name': '跌停封死：买盘清空，卖一在跌停价上',
        'input': {'last': 9.0, 'limit': DOWN, 'tick': 0.01, 'side': 'down',
                  'book': book([], [[9.0, 5600000], [9.01, 3000]])},
        'expected': {'status': 'real', 'side': 'down', 'price': 9.0, 'against': 0, 'qty': 5600000, 'amount': 50400000.0},
        'basis': '跌停对称：买盘在 9.00 及以上没有量，卖一 9.00 上 5600000 股，封单额 × 9.00。TSP 同（买一量 0 → sealed_down True、封单 = 卖一量）。',
    },
    {
        'name': '跌停没封死（快翘板）：跌停价上有买单承接',
        'input': {'last': 9.0, 'limit': DOWN, 'tick': 0.01, 'side': 'down',
                  'book': book([[9.0, 120000]], [[9.0, 900000], [9.01, 100]])},
        'expected': {'status': 'fake', 'side': 'down', 'price': 9.0, 'against': 120000, 'qty': 900000, 'amount': 8100000.0},
        'basis': '买一在 9.00 有 120000 股承接：对面没清。TSP 同（买一量不为 0 → sealed_down False）。',
    },
    {
        'name': '不在板上',
        'input': {'last': 10.5, 'limit': UP, 'tick': 0.01, 'side': 'up',
                  'book': book([[10.5, 100]], [[10.51, 200]])},
        'expected': {'status': 'none'},
        'basis': '现价 10.50 离涨停价 11.00、跌停价 9.00 都远于半个价位。TSP 只算价格涨停名单里的票，名单外的不判；这里照它把这只放进涨停名单跑，它看卖一量不为 0 记 False，只作对照。',
    },
    {
        'name': '现价有浮点零头仍算在板上',
        'input': {'last': 10.999999, 'limit': UP, 'tick': 0.01, 'side': 'up',
                  'book': book([[11.0, 100]], [])},
        'expected': {'status': 'real', 'side': 'up', 'price': 11.0, 'against': 0, 'qty': 100, 'amount': 1100.0},
        'basis': '离板价不到半个价位（0.005）算在板上；封单额按板价 11.00 算，不按现价。',
    },
    {
        'name': '*ST 涨停封死（2026-07-06 前主板风险警示是 5%）',
        'input': {'last': 2.1, 'limit': ST, 'tick': 0.01, 'side': 'up',
                  'book': book([[2.1, 99000000]], [])},
        'expected': {'status': 'real', 'side': 'up', 'price': 2.1, 'against': 0, 'qty': 99000000, 'amount': 207900000.0},
        'basis': '风险警示股的涨跌停价由规则表给（rules-cn.ts：主板风险警示 2026-07-06 前 5%，前收 2.00 × 1.05），判定只认传进来的板价。99000000 × 2.10 = 207900000。',
    },
    {
        'name': '取不到盘口（这一轮没取到）',
        'input': {'last': 11.0, 'limit': UP, 'tick': 0.01, 'side': 'up', 'book': None},
        'expected': {'status': 'pending', 'side': 'up', 'reason': 'not_fetched'},
        'basis': '现价在板上但没有五档：不下结论，原因写「还没取到」。TSP 同为 pending（sealed 为空），但不分原因。',
    },
    {
        'name': '还没有现价',
        'input': {'last': None, 'limit': UP, 'tick': 0.01, 'side': 'up', 'book': None},
        'expected': {'status': 'pending', 'side': 'up', 'reason': 'not_fetched'},
        'basis': '没有现价不知道在不在板上，方向用池子给的。',
    },
    {
        'name': '停牌',
        'input': {'last': 11.0, 'limit': UP, 'tick': 0.01, 'side': 'up', 'pending': 'suspended',
                  'book': book([], [])},
        'expected': {'status': 'pending', 'side': 'up', 'reason': 'suspended'},
        'basis': '跟 TSP 不同：停牌时五档全是 0，TSP 看卖一量为 0 就判真封、封单 0；我们由服务端认出停牌，单写 pending、原因「停牌」。',
    },
    {
        'name': '没有五档能力',
        'input': {'last': 11.0, 'limit': UP, 'tick': 0.01, 'side': 'up', 'pending': 'no_depth',
                  'book': None},
        'expected': {'status': 'pending', 'side': 'up', 'reason': 'no_depth'},
        'basis': 'TSP 整块降级（useSealedDegrade 的 hasDepth 为假），不判；我们逐只写 pending 并带原因，界面整块写一句。',
    },
    {
        'name': '历史日期',
        'input': {'last': 11.0, 'limit': UP, 'tick': 0.01, 'side': 'up', 'pending': 'historical',
                  'book': None},
        'expected': {'status': 'pending', 'side': 'up', 'reason': 'historical'},
        'basis': '往日的盘口没有存：TSP 历史日降级（isHistorical），我们写 pending、原因「历史日期」。',
    },
    {
        'name': '没有涨跌幅限制',
        'input': {'last': 30.0, 'limit': None, 'tick': 0.01, 'side': 'up', 'book': book([[30.0, 100]], [])},
        'expected': {'status': 'none'},
        'basis': '新股头几个交易日不设涨跌幅（规则表给 null），没有板价，判 none。TSP 名单里不会有它；照它跑只作对照。',
    },
]

# 比较前后两次快照（sealChange 从 SEAL_TRACK_START 起折叠）。time 是毫秒；amount 是封单额（元）。
T = 1_765_000_000_000
CHANGES = [
    {
        'name': '封死、骤减、炸板、回封',
        'points': [
            {'time': T, 'status': 'real', 'side': 'up', 'amount': 100_000_000},
            {'time': T + 10_000, 'status': 'real', 'side': 'up', 'amount': 60_000_000},
            {'time': T + 20_000, 'status': 'real', 'side': 'up', 'amount': 29_000_000},
            {'time': T + 30_000, 'status': 'fake', 'side': 'up', 'amount': 0},
            {'time': T + 40_000, 'status': 'real', 'side': 'up', 'amount': 5_000_000},
        ],
        'events': [
            {'time': T, 'kind': 'seal', 'side': 'up', 'amount': 100_000_000, 'before': None},
            {'time': T + 20_000, 'kind': 'drop', 'side': 'up', 'amount': 29_000_000, 'before': 60_000_000},
            {'time': T + 30_000, 'kind': 'open', 'side': 'up', 'amount': None, 'before': 29_000_000},
            {'time': T + 40_000, 'kind': 'reseal', 'side': 'up', 'amount': 5_000_000, 'before': None},
        ],
        'basis': '第一次封死记 seal；6000 万 ≥ 1 亿 × 0.5 不算骤减；2900 万 < 6000 万 × 0.5 是骤减（比的是相邻两次，不是当天最高）；'
                 '封死 → 没封死是开板（涨停叫炸板）；开过板再封死是回封，不跟开板前比骤减。',
    },
    {
        'name': '跌停翘板：离开板价也算开板',
        'points': [
            {'time': T, 'status': 'real', 'side': 'down', 'amount': 50_000_000},
            {'time': T + 10_000, 'status': 'none', 'side': None, 'amount': None},
        ],
        'events': [
            {'time': T, 'kind': 'seal', 'side': 'down', 'amount': 50_000_000, 'before': None},
            {'time': T + 10_000, 'kind': 'open', 'side': 'down', 'amount': None, 'before': 50_000_000},
        ],
        'basis': '跌停封死后现价离开跌停价：开板，方向取上一次的（跌停开板叫翘板）。',
    },
    {
        'name': '取不到盘口不算开板',
        'points': [
            {'time': T, 'status': 'real', 'side': 'up', 'amount': 80_000_000},
            {'time': T + 10_000, 'status': 'pending', 'side': 'up', 'amount': None},
            {'time': T + 20_000, 'status': 'real', 'side': 'up', 'amount': 30_000_000},
        ],
        'events': [
            {'time': T, 'kind': 'seal', 'side': 'up', 'amount': 80_000_000, 'before': None},
            {'time': T + 20_000, 'kind': 'drop', 'side': 'up', 'amount': 30_000_000, 'before': 80_000_000},
        ],
        'basis': 'pending 的快照跳过、不改状态：中间那一轮没取到不等于开板；下一次跟最后一次有结论的（8000 万）比，3000 万 < 4000 万是骤减。',
    },
    {
        'name': '一直没封死',
        'points': [
            {'time': T, 'status': 'fake', 'side': 'up', 'amount': 0},
            {'time': T + 10_000, 'status': 'fake', 'side': 'up', 'amount': 1_000_000},
        ],
        'events': [],
        'basis': '没封死过就没有开板、骤减可言。',
    },
    {
        'name': '刚好一半不算骤减',
        'points': [
            {'time': T, 'status': 'real', 'side': 'up', 'amount': 40_000_000},
            {'time': T + 10_000, 'status': 'real', 'side': 'up', 'amount': 20_000_000},
        ],
        'events': [{'time': T, 'kind': 'seal', 'side': 'up', 'amount': 40_000_000, 'before': None}],
        'basis': '骤减是「降到上一次的 0.5 以下（不含）」：2000 万 = 4000 万 × 0.5，不算。',
    },
]


def main():
    if len(sys.argv) != 2:
        sys.exit('用法：python3 scripts/vectors/cn_seal.py <tick-stock-panel 的克隆目录>')
    DepthService = load_tsp(sys.argv[1])
    verdicts = []
    for case in VERDICTS:
        tsp = tsp_verdict(DepthService, case['input'])
        # TSP 的 sealed：True 真封、False 假封、None 待定（screener.py 的 sealed_status）。
        mapped = {True: 'real', False: 'fake', None: 'pending'}[tsp['sealed']]
        tsp['status'] = mapped
        same = mapped == case['expected']['status'] and (
            mapped != 'real' or tsp['vol'] == case['expected']['qty'])
        # 依据里写了「TSP 同」的，TSP 跑出来必须真的一样；不一样的那几条依据里写了为什么。
        if 'TSP 同' in case['basis'] and not same:
            sys.exit(f'{case["name"]}：依据写 TSP 同，TSP 跑出来是 {tsp}')
        tsp['agrees'] = same
        verdicts.append({**case, 'tsp': tsp})
    with open(OUT, 'w', encoding='utf-8') as file:
        json.dump({'tsp': 'ef7a9c9c6f3cd50211cf0760cc628715145939b5', 'verdicts': verdicts, 'changes': CHANGES},
                  file, ensure_ascii=False, indent=2)
        file.write('\n')


main()
