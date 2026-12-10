use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};

use crate::Error;

/// 互斥的五桶：input 不含任何缓存，cache_write 是 5 分钟写，cache_write_1h 是 1 小时写。
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default)]
pub struct Usage {
    pub input: i64,
    pub output: i64,
    pub cache_read: i64,
    pub cache_write: i64,
    pub cache_write_1h: i64,
}

impl Usage {
    /// 认 TanStack AI TokenUsage、Anthropic Messages、OpenAI Chat Completions、OpenAI Responses、Ollama；认不出或自相矛盾就报错。
    pub fn from_value(value: &Value) -> Result<Usage, Error> {
        let obj = value.as_object().ok_or_else(|| bad("usage is not an object"))?;
        let has = |keys: &[&str]| keys.iter().any(|key| obj.contains_key(*key));
        let tanstack = has(&["promptTokens", "completionTokens", "promptTokensDetails", "completionTokensDetails"]);
        let chat = has(&["prompt_tokens", "completion_tokens"]);
        let ollama = has(&["prompt_eval_count", "eval_count"]);
        let responses = has(&["input_tokens_details", "output_tokens_details"]);
        let anthropic = has(&["cache_read_input_tokens", "cache_creation_input_tokens", "cache_creation"]);
        let plain = has(&["input_tokens", "output_tokens"]);

        let families = [tanstack, chat, ollama, responses, anthropic].into_iter().filter(|f| *f).count();
        if ((tanstack || chat || ollama) && (families > 1 || plain)) || (responses && anthropic) {
            return Err(bad("fields from more than one provider shape"));
        }
        if tanstack {
            from_tanstack(obj)
        } else if chat {
            from_openai(obj, "prompt_tokens", "completion_tokens", "prompt_tokens_details")
        } else if ollama {
            Ok(Usage { input: count(obj, "prompt_eval_count")?, output: count(obj, "eval_count")?, ..Usage::default() })
        } else if responses {
            from_openai(obj, "input_tokens", "output_tokens", "input_tokens_details")
        } else if anthropic || plain {
            from_anthropic(obj)
        } else {
            Err(bad("unrecognized usage shape"))
        }
    }
}

fn bad(what: impl Into<String>) -> Error {
    Error::Usage(what.into())
}

fn count(obj: &Map<String, Value>, key: &str) -> Result<i64, Error> {
    match obj.get(key) {
        None | Some(Value::Null) => Ok(0),
        Some(value) => match value.as_i64() {
            Some(n) if n >= 0 => Ok(n),
            _ => Err(bad(format!("{key} is not a non-negative integer"))),
        },
    }
}

fn section<'a>(obj: &'a Map<String, Value>, key: &str) -> Result<Option<&'a Map<String, Value>>, Error> {
    match obj.get(key) {
        None | Some(Value::Null) => Ok(None),
        Some(Value::Object(map)) => Ok(Some(map)),
        Some(_) => Err(bad(format!("{key} is not an object"))),
    }
}

fn nested(section: Option<&Map<String, Value>>, key: &str) -> Result<i64, Error> {
    section.map_or(Ok(0), |map| count(map, key))
}

fn minus(total: i64, parts: &[i64], what: &str) -> Result<i64, Error> {
    parts
        .iter()
        .try_fold(total, |left, part| left.checked_sub(*part))
        .filter(|left| *left >= 0)
        .ok_or_else(|| bad(format!("{what}: parts exceed the total")))
}

// promptTokens 已含缓存读和缓存写；cacheWrite1hTokens 是 cacheWriteTokens 的子集；reasoning 已含在 completionTokens 里。
fn from_tanstack(obj: &Map<String, Value>) -> Result<Usage, Error> {
    let details = section(obj, "promptTokensDetails")?;
    let (read, write, write_1h) = (nested(details, "cachedTokens")?, nested(details, "cacheWriteTokens")?, nested(details, "cacheWrite1hTokens")?);
    Ok(Usage {
        input: minus(count(obj, "promptTokens")?, &[read, write], "promptTokens")?,
        output: count(obj, "completionTokens")?,
        cache_read: read,
        cache_write: minus(write, &[write_1h], "cacheWriteTokens")?,
        cache_write_1h: write_1h,
    })
}

// OpenAI 两种回包都是 cached 和 cache_write 含在输入总数里。
fn from_openai(obj: &Map<String, Value>, input_key: &str, output_key: &str, details_key: &str) -> Result<Usage, Error> {
    let details = section(obj, details_key)?;
    let (read, write) = (nested(details, "cached_tokens")?, nested(details, "cache_write_tokens")?);
    Ok(Usage {
        input: minus(count(obj, input_key)?, &[read, write], input_key)?,
        output: count(obj, output_key)?,
        cache_read: read,
        cache_write: write,
        cache_write_1h: 0,
    })
}

fn from_anthropic(obj: &Map<String, Value>) -> Result<Usage, Error> {
    let write_1h = nested(section(obj, "cache_creation")?, "ephemeral_1h_input_tokens")?;
    Ok(Usage {
        input: count(obj, "input_tokens")?,
        output: count(obj, "output_tokens")?,
        cache_read: count(obj, "cache_read_input_tokens")?,
        cache_write: minus(count(obj, "cache_creation_input_tokens")?, &[write_1h], "cache_creation_input_tokens")?,
        cache_write_1h: write_1h,
    })
}
