// SPDX-License-Identifier: AGPL-3.0-only
//! 重点资讯（复盘吧 Z33）：快讯与公告归并成一件件的事，按来源标红与监管、政策关键字分层。自选、持仓与首屏 Top6 在界面上分。
//! 去重只比标题：归一后完全相同或字二元组 Dice 相似度到 SAME_EVENT_SIMILARITY，且两边标题里的数字一边包含另一边；阈值依据见 docs/user/ashare-metrics.md。

use std::collections::{HashMap, HashSet};

/// 两条标题算同一事件的相似度下限（字二元组 Dice，0–1）。
pub const SAME_EVENT_SIMILARITY: f64 = 0.6;

#[derive(Debug, Clone, PartialEq)]
pub struct Item {
    pub id: String,
    /// 发布时刻，毫秒 epoch。
    pub time: f64,
    pub title: String,
    pub summary: String,
    /// 来源自己标了重点（东方财富快讯标红）。
    pub flagged: bool,
    pub symbols: Vec<String>,
    pub source: String,
}

#[derive(Debug, Clone, PartialEq)]
pub struct Event {
    /// 最新那一条的编号、时刻、标题与正文。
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

/// 全角 ASCII 与全角空格写成半角、减号（−）写成 -、数字里的千分位逗号去掉、小写。
fn fold(text: &str) -> String {
    let chars: Vec<char> = text
        .chars()
        .map(|c| match c {
            '\u{3000}' => ' ',
            '\u{2212}' => '-',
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
    out
}

fn squeezed(title: &str) -> Vec<char> {
    fold(title).chars().filter(|c| !c.is_whitespace()).collect()
}

/// 标题归一：去掉空白与标点符号，留下数字的意思：数字间的小数点、数字前的负号（正号去掉）、百分号与千分号。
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

fn nested(a: &[String], b: &[String]) -> bool {
    let (small, large) = if a.len() <= b.len() { (a, b) } else { (b, a) };
    small.iter().all(|item| large.contains(item))
}

/// 两条标题是不是同一事件：数字一边包含另一边，并且归一后完全相同（空标题不算）或相似度到阈值。
pub fn same_event(a: &str, b: &str) -> bool {
    let left = normalize_title(a);
    let right = normalize_title(b);
    if left.is_empty() || right.is_empty() || !nested(&title_numbers(a), &title_numbers(b)) {
        return false;
    }
    left == right || title_similarity(a, b) >= SAME_EVENT_SIMILARITY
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

/// 归并加分层，新的在前。从新到旧逐条看，跟已有某件事的代表标题（最新一条）是同一事件就合进去：只比代表标题，免得一路串起来。
/// 同一来源同一编号的重复条目只算一次。
pub fn key_news(items: &[Item]) -> Vec<Event> {
    let mut sorted: Vec<&Item> = items.iter().collect();
    sorted.sort_by(|a, b| b.time.total_cmp(&a.time).then_with(|| a.id.cmp(&b.id)));
    let mut events: Vec<(Event, bool)> = Vec::new();
    let mut seen: HashSet<(&str, &str)> = HashSet::new();
    for item in sorted {
        if !seen.insert((item.source.as_str(), item.id.as_str())) {
            continue;
        }
        if let Some((event, flagged)) = events
            .iter_mut()
            .find(|(event, _)| same_subject(&event.symbols, &item.symbols) && same_event(&event.title, &item.title))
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
            *flagged |= item.flagged;
            continue;
        }
        let mut symbols: Vec<String> = Vec::new();
        for symbol in &item.symbols {
            if !symbols.contains(symbol) {
                symbols.push(symbol.clone());
            }
        }
        events.push((
            Event {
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
            item.flagged,
        ));
    }
    events
        .into_iter()
        .map(|(mut event, flagged)| {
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
        .collect()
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
}
