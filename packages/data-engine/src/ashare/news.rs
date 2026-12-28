// SPDX-License-Identifier: AGPL-3.0-only
//! 重点资讯（复盘吧 Z33）：快讯与公告归并成一件件的事，按来源标红与监管、政策关键字分层。自选、持仓与首屏 Top6 在界面上分。
//! 去重只比标题，宁可重复、不可错合。两档：
//! - same_report（大盘直播）：归一后相同，或一条是另一条从头开始的整句，还要在 REPORT_WINDOW_MS 之内。
//! - same_event（重点资讯）：另外收字二元组 Dice 相似度到 SAME_EVENT_SIMILARITY 的，但两边不一样的字只能是数字与套话（FILLERS、REACHES）——
//!   主语、品种、涨跌这些字不同就是两件事。依据见 docs/user/ashare-metrics.md。

use std::collections::{HashMap, HashSet};

/// 两条标题算同一事件的相似度下限（字二元组 Dice，0–1）。
pub const SAME_EVENT_SIMILARITY: f64 = 0.6;

/// 大盘直播里两条隔多久以内才可能是同一条，毫秒。待定：依据见 docs/user/ashare-metrics.md。
pub const REPORT_WINDOW_MS: f64 = 30.0 * 60_000.0;

/// 只有一边写了、写不写都是同一件事的字，长的在前。涨跌、高低、将与拟、期货、美元（美元指数不是指数）、「至」（降至 3% 不是降 3%）这类改了意思的不许加进来。
const FILLERS: &[&str] = &[
    "宣布", "表示", "日内", "盘中", "最新", "现报", "单周", "合计", "共计", "总计", "消息", "称", "约", "共", "的",
    "了", "份", "点", "元", "吨",
];
/// 两边写法不同、意思一样的字：幅度后面怎么接数字。
const REACHES: &[&str] = &["扩大至", "扩大到", "达", "为"];

/// 多出来的那半句里有这些词，说的可能是前半句不成立，不合。
const DENIALS: &[&str] = &[
    "否认",
    "不实",
    "不属实",
    "失实",
    "虚假",
    "假消息",
    "假的",
    "有误",
    "辟谣",
    "澄清",
    "谣言",
    "传闻",
    "误读",
    "误传",
    "并非",
    "不是",
    "没有",
    "无此",
    "无相关",
    "暂无",
    "不存在",
    "未",
    "取消",
    "撤回",
    "更正",
];

/// 几家都报时用谁的标题与正文，前面的优先（用户 2026-12-26 定：金十 > 财联社 > 东方财富）；不在表里的（公告、模拟源）排在后面，同级取最新一条。
const SOURCE_ORDER: &[&str] = &["news:jin10", "news:cls", "news:eastmoney"];

fn source_rank(source: &str) -> usize {
    SOURCE_ORDER
        .iter()
        .position(|&name| name == source)
        .unwrap_or(SOURCE_ORDER.len())
}

#[derive(Debug, Clone, PartialEq)]
pub struct Item {
    pub id: String,
    /// 发布时刻，毫秒 epoch。
    pub time: f64,
    pub title: String,
    pub summary: String,
    /// 来源自己标了重点（金十「重要」、财联社 A、B 级、东方财富标红）。
    pub flagged: bool,
    pub symbols: Vec<String>,
    pub source: String,
}

#[derive(Debug, Clone, PartialEq)]
pub struct Event {
    /// 代表那一条的编号、时刻、标题与正文：来源最优先的（SOURCE_ORDER），同级取最新。
    pub id: String,
    pub time: f64,
    /// 最早那一条的时刻。
    pub first_time: f64,
    pub title: String,
    pub summary: String,
    pub symbols: Vec<String>,
    /// 报过这件事的来源，最新的在前。
    pub sources: Vec<String>,
    pub count: u32,
    pub ids: Vec<String>,
    /// 命中的关键字，按 KEYWORDS 的顺序。
    pub keywords: Vec<String>,
    /// flagged、regulation、policy 里命中的，按这个顺序。
    pub reasons: Vec<&'static str>,
}

struct Keyword {
    word: &'static str,
    kind: &'static str,
    any: &'static [&'static str],
}

/// 标题里出现就判重点。「交易所」不单收（外盘交易所也叫交易所）；「央行」前面是外国或地区名的不算（FOREIGN）。
const KEYWORDS: &[Keyword] = &[
    Keyword {
        word: "证监会",
        kind: "regulation",
        any: &["证监会", "证券监督管理委员会"],
    },
    Keyword {
        word: "金融监管总局",
        kind: "regulation",
        any: &["金融监管总局", "金融监督管理总局"],
    },
    Keyword {
        word: "上交所",
        kind: "regulation",
        any: &["上交所", "上海证券交易所"],
    },
    Keyword {
        word: "深交所",
        kind: "regulation",
        any: &["深交所", "深圳证券交易所"],
    },
    Keyword {
        word: "北交所",
        kind: "regulation",
        any: &["北交所", "北京证券交易所"],
    },
    Keyword {
        word: "立案调查",
        kind: "regulation",
        any: &["立案"],
    },
    Keyword {
        word: "国务院",
        kind: "policy",
        any: &["国务院", "国常会"],
    },
    Keyword {
        word: "中央政治局",
        kind: "policy",
        any: &["政治局"],
    },
    Keyword {
        word: "央行",
        kind: "policy",
        any: &["人民银行"],
    },
    Keyword {
        word: "财政部",
        kind: "policy",
        any: &["财政部"],
    },
    Keyword {
        word: "发改委",
        kind: "policy",
        any: &["发改委", "发展和改革委员会"],
    },
    Keyword {
        word: "降准",
        kind: "policy",
        any: &["降准"],
    },
    Keyword {
        word: "降息",
        kind: "policy",
        any: &["降息"],
    },
    Keyword {
        word: "LPR",
        kind: "policy",
        any: &["lpr", "贷款市场报价利率"],
    },
    Keyword {
        word: "印花税",
        kind: "policy",
        any: &["印花税"],
    },
];

/// 短到这个字数以下的整句可能只是个名字，不拿它认同一条。
const MIN_CLAUSE: usize = 6;

const FOREIGN: &[&str] = &[
    "欧洲",
    "日本",
    "英国",
    "澳洲",
    "澳大利亚",
    "新西兰",
    "加拿大",
    "瑞士",
    "瑞典",
    "挪威",
    "丹麦",
    "韩国",
    "俄罗斯",
    "土耳其",
    "印度",
    "印尼",
    "巴西",
    "墨西哥",
    "南非",
    "泰国",
    "菲律宾",
    "越南",
    "马来西亚",
    "以色列",
    "波兰",
    "智利",
    "阿根廷",
    "德国",
    "法国",
    "意大利",
    "全球",
    "多国",
    "各国",
];

/// 小数末尾的 0 去掉（2.00 → 2、0.50 → 0.5）；连着几段点的（版本号 1.2.10）不是小数，不动。
/// 依据：2026-12-25 同一条快讯，金十写「沪铜主力合约日内涨超2.00%」，财联社写「涨超2%」。
fn trim_decimals(text: &str) -> String {
    let chars: Vec<char> = text.chars().collect();
    let mut out = String::with_capacity(text.len());
    let mut i = 0;
    while i < chars.len() {
        if !chars[i].is_ascii_digit() {
            out.push(chars[i]);
            i += 1;
            continue;
        }
        let start = i;
        while i < chars.len()
            && (chars[i].is_ascii_digit()
                || (chars[i] == '.' && chars.get(i + 1).is_some_and(|next| next.is_ascii_digit())))
        {
            i += 1;
        }
        let number: String = chars[start..i].iter().collect();
        if number.matches('.').count() == 1 {
            out.push_str(number.trim_end_matches('0').trim_end_matches('.'));
        } else {
            out.push_str(&number);
        }
    }
    out
}

/// 全角 ASCII 与全角空格写成半角、减号（−）写成 -、波浪号（〜）写成 ~、数字里的千分位逗号与小数末尾的 0 去掉、小写。
fn fold(text: &str) -> String {
    let chars: Vec<char> = text
        .chars()
        .map(|c| match c {
            '\u{3000}' => ' ',
            '\u{2212}' => '-',
            '\u{301C}' => '~',
            '\u{FF01}'..='\u{FF5E}' => char::from_u32(c as u32 - 0xFEE0).unwrap_or(c),
            _ => c,
        })
        .collect();
    let mut out = String::with_capacity(text.len());
    for (i, &c) in chars.iter().enumerate() {
        let between_digits =
            i > 0 && chars[i - 1].is_ascii_digit() && chars.get(i + 1).is_some_and(|n| n.is_ascii_digit());
        if c == ',' && between_digits {
            continue;
        }
        out.extend(c.to_lowercase());
    }
    trim_decimals(&out)
}

fn squeezed(title: &str) -> Vec<char> {
    fold(title).chars().filter(|c| !c.is_whitespace()).collect()
}

/// 标题归一：去掉空白与标点符号，留下数字的意思：数字间的小数点、数字前的负号（正号去掉）、百分号与千分号，
/// 还有数字之间的「~」（写成「-」的也换成它）：去掉的话「1~2月」就成了「12月」。
pub fn normalize_title(title: &str) -> String {
    let text = squeezed(title);
    let mut out = String::new();
    for (i, &c) in text.iter().enumerate() {
        let prev = if i > 0 { text.get(i - 1).copied() } else { None };
        let next = text.get(i + 1).copied();
        let digit = |x: Option<char>| x.is_some_and(|x| x.is_ascii_digit());
        let keep = c.is_alphanumeric()
            || (c == '.' && digit(prev) && digit(next))
            || (c == '-' && digit(next) && !digit(prev) && !prev.is_some_and(|p| p.is_ascii_lowercase()))
            || c == '%'
            || c == '‰';
        if keep {
            out.push(c);
        } else if matches!(c, '~' | '-') && digit(prev) && digit(next) {
            out.push('~');
        }
    }
    out
}

/// 标题里的数字连同正负号与单位（%、‰、万亿、亿、万），去重，按出现先后。数字后的减号是区间，字母后的是连字符，不当负号。
pub fn title_numbers(title: &str) -> Vec<String> {
    let raw = squeezed(title);
    let text: Vec<char> = raw
        .iter()
        .enumerate()
        .filter(|&(i, &c)| !(c == '+' && raw.get(i + 1).is_some_and(|n| n.is_ascii_digit())))
        .map(|(_, &c)| c)
        .collect();
    let mut found: Vec<String> = Vec::new();
    let mut i = 0;
    while i < text.len() {
        let prev = if i > 0 { Some(text[i - 1]) } else { None };
        let after_number = prev.is_some_and(|p| p.is_ascii_digit() || p == '.');
        let start = if text[i] == '-'
            && text.get(i + 1).is_some_and(|n| n.is_ascii_digit())
            && !after_number
            && !prev.is_some_and(|p| p.is_ascii_lowercase())
        {
            Some(i + 1)
        } else if text[i].is_ascii_digit() && !after_number {
            Some(i)
        } else {
            None
        };
        let Some(mut j) = start else {
            i += 1;
            continue;
        };
        while j < text.len() && text[j].is_ascii_digit() {
            j += 1;
        }
        if text.get(j) == Some(&'.') && text.get(j + 1).is_some_and(|n| n.is_ascii_digit()) {
            j += 1;
            while j < text.len() && text[j].is_ascii_digit() {
                j += 1;
            }
        }
        for unit in ["%", "‰", "万亿", "亿", "万"] {
            let unit: Vec<char> = unit.chars().collect();
            if text.len() >= j + unit.len() && text[j..j + unit.len()] == unit[..] {
                j += unit.len();
                break;
            }
        }
        let number: String = text[i..j].iter().collect();
        if !found.contains(&number) {
            found.push(number);
        }
        i = j;
    }
    found
}

fn bigrams(text: &str) -> HashMap<(char, char), u32> {
    let chars: Vec<char> = text.chars().collect();
    let mut grams = HashMap::new();
    for pair in chars.windows(2) {
        *grams.entry((pair[0], pair[1])).or_insert(0) += 1;
    }
    grams
}

/// 归一后的字二元组 Dice 系数（按次数算），0–1；一边不到两个字是 0。
pub fn title_similarity(a: &str, b: &str) -> f64 {
    let left = bigrams(&normalize_title(a));
    let right = bigrams(&normalize_title(b));
    let total: u32 = left.values().sum::<u32>() + right.values().sum::<u32>();
    let shared: u32 = left
        .iter()
        .map(|(gram, &count)| count.min(*right.get(gram).unwrap_or(&0)))
        .sum();
    if total == 0 {
        0.0
    } else {
        2.0 * shared as f64 / total as f64
    }
}

/// 数字按先后一边包含另一边：「铜涨 5% 锌涨 3%」跟「铜涨 3% 锌涨 5%」不算。
fn nested(a: &[String], b: &[String]) -> bool {
    let (small, large) = if a.len() <= b.len() { (a, b) } else { (b, a) };
    let mut rest = large.iter();
    small.iter().all(|item| rest.any(|other| other == item))
}

/// 两串字对齐（最长公共子序列）之后，每一处不一样的地方两边各多出来什么。
fn differences(a: &[char], b: &[char]) -> Vec<(String, String)> {
    let width = b.len() + 1;
    let mut lcs = vec![0u32; (a.len() + 1) * width];
    for i in (0..a.len()).rev() {
        for j in (0..b.len()).rev() {
            lcs[i * width + j] = if a[i] == b[j] {
                lcs[(i + 1) * width + j + 1] + 1
            } else {
                lcs[(i + 1) * width + j].max(lcs[i * width + j + 1])
            };
        }
    }
    let (mut i, mut j) = (0, 0);
    let mut found = Vec::new();
    let mut spot = (String::new(), String::new());
    while i < a.len() || j < b.len() {
        if i < a.len() && j < b.len() && a[i] == b[j] {
            found.push(std::mem::take(&mut spot));
            i += 1;
            j += 1;
        } else if j == b.len() || (i < a.len() && lcs[(i + 1) * width + j] >= lcs[i * width + j + 1]) {
            spot.0.push(a[i]);
            i += 1;
        } else {
            spot.1.push(b[j]);
            j += 1;
        }
    }
    found.push(spot);
    found.retain(|(left, right)| !left.is_empty() || !right.is_empty());
    found
}

/// 这一处不一样只是说法不同：一边多了几个套话，或者两边都是 REACHES 里的。
fn only_wording((left, right): &(String, String)) -> bool {
    if !left.is_empty() && !right.is_empty() {
        return REACHES.contains(&left.as_str()) && REACHES.contains(&right.as_str());
    }
    let mut rest = format!("{left}{right}");
    while let Some(word) = FILLERS.iter().chain(REACHES).find(|word| rest.starts_with(**word)) {
        rest.drain(..word.len());
    }
    rest.is_empty()
}

/// 归一后的字，数字连同单位拿掉：数字另有 nested 比。
fn words_only(title: &str) -> Vec<char> {
    let mut text = normalize_title(title);
    let mut numbers = title_numbers(title);
    numbers.sort_by_key(|number| std::cmp::Reverse(number.len()));
    for number in numbers {
        text = text.replace(&number, "");
    }
    text.chars().collect()
}

/// 一条是另一条从头开始的整句：短的结束的地方，长的正好断句。「日经225指数」接着「期货」的不算，多出来的半句在否认的也不算。
fn leading_clause(a: &str, b: &str) -> bool {
    let (left, right) = (normalize_title(a), normalize_title(b));
    let (short, long, title) = if left.len() <= right.len() {
        (left, right, b)
    } else {
        (right, left, a)
    };
    let length = short.chars().count();
    if length < MIN_CLAUSE || !long.starts_with(&short) {
        return false;
    }
    let raw: Vec<char> = fold(title).chars().collect();
    let breaks = |&(at, &c): &(usize, &char)| {
        let next = raw.get(at + 1);
        let clause = match c {
            '，' | '。' | '；' | ';' | '！' | '!' => true,
            // 「1,000」里的不是句读。
            ',' => !next.is_some_and(char::is_ascii_digit),
            // 有的家用空格代替逗号；英文词之间的空格不是。
            ' ' => next.is_some_and(|x| x.is_alphabetic() && !x.is_ascii()),
            _ => false,
        };
        clause && normalize_title(&raw[..at].iter().collect::<String>()) == short
    };
    raw.iter().enumerate().any(|spot| breaks(&spot)) && !DENIALS.iter().any(|word| long[short.len()..].contains(word))
}

/// 以问号结尾（后面还可以跟别的标点）。归一会去掉问号，要在那之前看。
fn asks(title: &str) -> bool {
    fold(title)
        .chars()
        .rev()
        .take_while(|c| !c.is_alphanumeric())
        .any(|c| c == '?')
}

/// 两条快讯说的是不是同一条：归一后完全相同（空标题不算），或一条是另一条从头开始的整句。一边在问、一边在说的不是。
pub fn same_report(a: &str, b: &str) -> bool {
    let left = normalize_title(a);
    !left.is_empty() && asks(a) == asks(b) && (left == normalize_title(b) || leading_clause(a, b))
}

/// 两条标题是不是同一事件：same_report，或者数字一边包含另一边、相似度到阈值、差的字全是套话。
pub fn same_event(a: &str, b: &str) -> bool {
    same_report(a, b)
        || (asks(a) == asks(b)
            && nested(&title_numbers(a), &title_numbers(b))
            && title_similarity(a, b) >= SAME_EVENT_SIMILARITY
            && differences(&words_only(a), &words_only(b)).iter().all(only_wording))
}

/// 两边都写了品种又一只不重合：不同公司的事（公告标题多是套话），不合。
fn same_subject(a: &[String], b: &[String]) -> bool {
    a.is_empty() || b.is_empty() || a.iter().any(|symbol| b.contains(symbol))
}

fn central_bank(text: &str) -> bool {
    text.match_indices("央行")
        .any(|(at, _)| !FOREIGN.iter().any(|name| text[..at].ends_with(name)))
}

/// 标题命中的关键字与理由（regulation、policy）。
pub fn keywords(title: &str) -> (Vec<String>, Vec<&'static str>) {
    let text = fold(title);
    let mut words = Vec::new();
    let mut kinds = Vec::new();
    for keyword in KEYWORDS {
        let hit =
            keyword.any.iter().any(|needle| text.contains(needle)) || (keyword.word == "央行" && central_bank(&text));
        if hit {
            words.push(keyword.word.to_string());
            if !kinds.contains(&keyword.kind) {
                kinds.push(keyword.kind);
            }
        }
    }
    (words, kinds)
}

/// 一件事在归并途中：比同一事件一直用最先进来的（最新一条）的标题，换了代表也不变，免得一路串起来。
struct Draft<'a> {
    event: Event,
    anchor: &'a Item,
    rank: usize,
    flagged: bool,
}

/// 归并加分层，新的在前。从新到旧逐条看，跟已有某件事最新一条的标题是同一事件就合进去；来源更优先的那条换上来当代表（编号、时刻、标题、正文一起换）。
/// 同一来源同一编号的重复条目只算一次。
pub fn key_news(items: &[Item]) -> Vec<Event> {
    merge(items, |anchor, item| same_event(&anchor.title, &item.title))
}

/// 大盘直播：只合说法一样的，隔得久的同一句话是又发生了一次。
pub fn news_reports(items: &[Item]) -> Vec<Event> {
    merge(items, |anchor, item| {
        (anchor.time - item.time).abs() <= REPORT_WINDOW_MS && same_report(&anchor.title, &item.title)
    })
}

fn merge(items: &[Item], same: impl Fn(&Item, &Item) -> bool) -> Vec<Event> {
    let mut sorted: Vec<&Item> = items.iter().collect();
    sorted.sort_by(|a, b| b.time.total_cmp(&a.time).then_with(|| a.id.cmp(&b.id)));
    let mut drafts: Vec<Draft> = Vec::new();
    let mut seen: HashSet<(&str, &str)> = HashSet::new();
    for item in sorted {
        if !seen.insert((item.source.as_str(), item.id.as_str())) {
            continue;
        }
        let rank = source_rank(&item.source);
        if let Some(Draft {
            event,
            rank: best,
            flagged,
            ..
        }) = drafts
            .iter_mut()
            .find(|draft| same_subject(&draft.event.symbols, &item.symbols) && same(draft.anchor, item))
        {
            event.count += 1;
            event.ids.push(item.id.clone());
            event.first_time = event.first_time.min(item.time);
            if !event.sources.contains(&item.source) {
                event.sources.push(item.source.clone());
            }
            for symbol in &item.symbols {
                if !event.symbols.contains(symbol) {
                    event.symbols.push(symbol.clone());
                }
            }
            if rank < *best {
                *best = rank;
                event.id = item.id.clone();
                event.time = item.time;
                event.title = item.title.clone();
                event.summary = item.summary.clone();
            }
            *flagged |= item.flagged;
            continue;
        }
        let mut symbols: Vec<String> = Vec::new();
        for symbol in &item.symbols {
            if !symbols.contains(symbol) {
                symbols.push(symbol.clone());
            }
        }
        drafts.push(Draft {
            event: Event {
                id: item.id.clone(),
                time: item.time,
                first_time: item.time,
                title: item.title.clone(),
                summary: item.summary.clone(),
                symbols,
                sources: vec![item.source.clone()],
                count: 1,
                ids: vec![item.id.clone()],
                keywords: Vec::new(),
                reasons: Vec::new(),
            },
            anchor: item,
            rank,
            flagged: item.flagged,
        });
    }
    let mut events: Vec<Event> = drafts
        .into_iter()
        .map(|Draft { mut event, flagged, .. }| {
            // 第一家就是标题与正文取自的那家，界面照它写「谁报的」。
            event.sources.sort_by_key(|source| source_rank(source));
            let (words, kinds) = keywords(&event.title);
            let mut reasons = Vec::new();
            if flagged {
                reasons.push("flagged");
            }
            for kind in ["regulation", "policy"] {
                if kinds.contains(&kind) {
                    reasons.push(kind);
                }
            }
            event.keywords = words;
            event.reasons = reasons;
            event
        })
        .collect();
    // 换过代表的事时刻往前挪了，重排一遍（稳定排序，同一时刻照归并的先后）。
    events.sort_by(|a, b| b.time.total_cmp(&a.time));
    events
}

#[cfg(test)]
mod tests {
    use super::*;

    fn s(items: &[&str]) -> Vec<String> {
        items.iter().map(|x| x.to_string()).collect()
    }

    #[test]
    fn normalizes_and_reads_numbers() {
        assert_eq!(normalize_title(" 证监会：发布 新规！"), "证监会发布新规");
        assert_eq!(normalize_title("沪指涨幅扩大至1.5%"), "沪指涨幅扩大至1.5%");
        assert_eq!(normalize_title("净利润 −1.2 亿元。"), "净利润-1.2亿元");
        assert_eq!(
            title_numbers("比特币跌破4.6万美元，日内跌7.89%"),
            s(&["4.6万", "7.89%"])
        );
        assert_eq!(
            title_numbers("1-2月营收+5%，净利润-1.2 亿"),
            s(&["1", "2", "5%", "-1.2亿"])
        );
        assert_eq!(
            title_numbers("美军F-16与LPR3.45%，成交1,000手"),
            s(&["16", "3.45%", "1000"])
        );
        assert_eq!(title_numbers("规模达１２万亿"), s(&["12万亿"]));
        assert_eq!(
            title_numbers("涨超2.00%，现报93890.00元/吨，前值0.50、100，v1.2.10"),
            s(&["2%", "93890", "0.5", "100", "1.2"])
        );
    }

    #[test]
    fn decides_same_event() {
        assert!((title_similarity("比特币跌破42000美元", "比特币跌破43000美元") - 18.0 / 22.0).abs() < 1e-9);
        assert!(!same_event("比特币跌破42000美元", "比特币跌破43000美元"));
        assert!(same_event(
            "美国货币基金单周净流入1242亿 创六年半新高",
            "美国货币基金净流入创六年半新高"
        ));
        assert_eq!(title_similarity("涨", "涨！"), 0.0);
        assert!(same_event("涨", "涨！"));
        assert!(!same_event("", ""));
        assert!(!same_event("！！", "？"));
        assert!(!same_event("沪指涨幅扩大至1.5%", "沪指涨幅扩大至15%"));
        assert!(!same_event("净利润-1.2亿元", "净利润1.2亿元"));
    }

    /// 前两对是 2026-12-26 真实数据里错合过的，后面的是同一类里别的写法。只差主语、品种、涨跌的，两档都不合。
    #[test]
    fn keeps_different_events_apart() {
        for (a, b) in [
            ("碳酸锂主力合约日内跌幅扩大至5%", "氢氧化锂主力合约日内跌幅达5%"),
            ("日经225指数日内涨超1%", "日经225指数期货日内涨超1%"),
            ("日经225指数", "日经225指数期货"),
            ("沪铜主力合约日内涨超2%", "沪锌主力合约日内涨超2%"),
            ("沪铜主力合约日内涨超2%", "沪铜主力合约日内跌超2%"),
            ("A股三大指数集体高开", "A股三大指数集体低开"),
            ("平安银行拟10派2元", "华夏银行拟10派2元"),
            ("美国宣布对欧盟商品加征关税", "美国宣布对日本商品加征关税"),
            ("央行宣布降息25个基点", "印度央行宣布降息25个基点"),
            ("平安银行拟10派2元", "平安银行拟10派2.5元"),
            ("某公司拟收购某资产", "某公司拟收购某资产，公司否认"),
            ("央行将下调存款准备金率", "央行下调存款准备金率"),
            ("沪铜主力合约涨超2%", "沪铜涨超2%"),
            ("一年期贷款利率下调至0.25%", "一年期贷款利率下调0.25%"),
            ("沪深300指数期货日内跌100点", "沪深300指数期货日内跌100元"),
            ("沪铜主力合约涨5%沪锌主力合约涨3%", "沪铜主力合约涨3%沪锌主力合约涨5%"),
        ] {
            assert!(!same_event(a, b) && !same_event(b, a), "{a} / {b}");
            assert!(!same_report(a, b) && !same_report(b, a), "{a} / {b}");
        }
    }

    /// 传闻跟辟谣、问句跟陈述、美元跟没写单位的，都不是同一件。
    #[test]
    fn keeps_denials_and_questions_apart() {
        let rumor = "某公司将收购某芯片企业";
        for tail in [
            "公司：不属实",
            "公司称没有此事",
            "系假消息",
            "公司：并非收购",
            "公司称尚未接触",
            "公司：无此计划",
            "公司回应称是误读",
            "消息不实",
            "公司回应：假的",
            "报道有误",
            "公司：无相关计划",
            "公司称暂无该计划",
        ] {
            let denied = format!("{rumor}，{tail}");
            assert!(!same_event(rumor, &denied) && !same_event(&denied, rumor), "{denied}");
            assert!(!same_report(rumor, &denied) && !same_report(&denied, rumor), "{denied}");
        }
        for (a, b) in [
            ("某公司将收购某芯片企业？", rumor),
            ("某公司将收购某芯片企业?！", rumor),
            ("某公司将收购某芯片企业？", "某公司将收购某芯片企业，金额10亿元"),
            (rumor, "某公司将收购某芯片企业，是真的吗？"),
            ("美元指数日内涨超0.5%", "指数日内涨超0.5%"),
            ("现货黄金突破4500美元", "现货黄金突破4500"),
        ] {
            assert!(!same_event(a, b) && !same_event(b, a), "{a} / {b}");
            assert!(!same_report(a, b) && !same_report(b, a), "{a} / {b}");
        }
        assert!(same_report("某公司将收购某芯片企业？", "某公司将收购某芯片企业?"));
        assert!(same_report(rumor, "某公司将收购某芯片企业，金额10亿元"));
    }

    /// 「1~2月」不是「12月」；同一段时间写成 ~、～、- 的还是同一条。
    #[test]
    fn keeps_number_ranges() {
        let (range, december) = ("1~2月规模以上工业增加值同比增长5%", "12月规模以上工业增加值同比增长5%");
        for written in [
            range,
            "1～2月规模以上工业增加值同比增长5%",
            "1-2月规模以上工业增加值同比增长5%",
        ] {
            assert!(
                !same_report(written, december) && !same_report(december, written),
                "{written}"
            );
            assert!(
                !same_event(written, december) && !same_event(december, written),
                "{written}"
            );
            assert!(same_report(written, range) && same_event(range, written), "{written}");
        }
    }

    #[test]
    fn same_report_takes_whole_leading_clauses_only() {
        let long = "沪铜主力合约日内涨超2.00%，现报93890.00元/吨。";
        assert!(same_report("沪铜主力合约日内涨超2%", long) && same_report(long, "沪铜主力合约日内涨超2%"));
        assert!(same_report(
            "沪铜主力合约日内涨超2%",
            "沪铜主力合约日内涨超2% 现报93890.00元/吨"
        ));
        assert!(!same_report("Apple to buy Foo", "Apple to buy Foo Bar"));
        assert!(!same_report("沪深两市成交额1", "沪深两市成交额1,000亿元"));
        assert!(same_report("证监会发布新规！", "证监会 发布新规"));
        assert!(!same_report("！！", "？"));
        // 说法不同的宁可留两条；重点资讯认得出套话。
        let (a, b) = ("碳酸锂主力合约日内跌幅扩大至5%", "碳酸锂主力合约跌幅达5%");
        assert!(!same_report(a, b) && same_event(a, b));
        assert!(!same_report("沪指涨1%", "沪指涨1%，银行领涨"), "太短，像个名字");
    }

    #[test]
    fn repeats_after_the_window_are_new_reports() {
        let item = |id: &str, minutes: f64| Item {
            id: id.into(),
            time: minutes * 60_000.0,
            title: "沪铜主力合约日内涨超2%".into(),
            summary: String::new(),
            flagged: false,
            symbols: vec![],
            source: "news:cls".into(),
        };
        let ids = |events: Vec<Event>| events.into_iter().map(|event| event.ids).collect::<Vec<_>>();
        assert_eq!(
            ids(news_reports(&[item("a", 0.0), item("b", 30.0)])),
            vec![s(&["b", "a"])]
        );
        assert_eq!(
            ids(news_reports(&[item("a", 0.0), item("b", 31.0)])),
            vec![s(&["b"]), s(&["a"])]
        );
    }

    #[test]
    fn tags_keywords() {
        assert_eq!(keywords("欧洲央行宣布维持利率不变").0, Vec::<String>::new());
        assert_eq!(keywords("央行开展逆回购操作").0, s(&["央行"]));
        assert_eq!(keywords("日本央行加息，中国央行按兵不动").0, s(&["央行"]));
        assert_eq!(keywords("５月ＬＰＲ报价出炉").0, s(&["LPR"]));
        assert_eq!(keywords("证监会对某公司立案").1, vec!["regulation"]);
    }

    #[test]
    fn merges_newest_first() {
        let item = |id: &str, time: f64, title: &str, flagged: bool, symbols: &[&str], source: &str| Item {
            id: id.into(),
            time,
            title: title.into(),
            summary: String::new(),
            flagged,
            symbols: s(symbols),
            source: source.into(),
        };
        let events = key_news(&[
            item("a", 100.0, "关于召开股东大会的通知", false, &["600000.XSHG"], "b"),
            item("b", 200.0, "关于召开股东大会的通知", false, &["000001.XSHE"], "b"),
            item("c", 300.0, "证监会发布新规", false, &[], "a"),
            item("d", 50.0, "证监会发布新规！", true, &["605990.XSHG"], "b"),
            item("c", 300.0, "证监会发布新规", false, &[], "a"),
        ]);
        assert_eq!(
            events.iter().map(|e| e.id.as_str()).collect::<Vec<_>>(),
            vec!["c", "b", "a"]
        );
        assert_eq!(events[0].count, 2);
        assert_eq!(events[0].first_time, 50.0);
        assert_eq!(events[0].sources, s(&["a", "b"]));
        assert_eq!(events[0].reasons, vec!["flagged", "regulation"]);
        assert_eq!(events[0].symbols, s(&["605990.XSHG"]));
    }

    /// 2026-12-25 的真实标题：金十与财联社隔两秒报的同一条，东方财富那条不带报价。
    #[test]
    fn picks_the_title_by_source_order() {
        let item = |id: &str, time: f64, title: &str, source: &str| Item {
            id: id.into(),
            time,
            title: title.into(),
            summary: id.into(),
            flagged: false,
            symbols: vec![],
            source: source.into(),
        };
        let events = key_news(&[
            item("e", 300.0, "沪铜主力合约日内涨超2%", "news:eastmoney"),
            item("x", 250.0, "别的事", "news:eastmoney"),
            item("c", 200.0, "沪铜主力合约日内涨超2%，现报93890.00元/吨。", "news:cls"),
            item(
                "j",
                100.0,
                "沪铜主力合约日内涨超2.00%，现报93890.00元/吨。",
                "news:jin10",
            ),
        ]);
        assert_eq!(events.iter().map(|e| e.id.as_str()).collect::<Vec<_>>(), vec!["x", "j"]);
        assert_eq!(events[1].summary, "j");
        assert_eq!((events[1].time, events[1].first_time), (100.0, 100.0));
        assert_eq!(events[1].sources, s(&["news:jin10", "news:cls", "news:eastmoney"]));
        assert_eq!(events[1].count, 3);
    }
}
