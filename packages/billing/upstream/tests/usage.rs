use katana_billing::Usage;
use serde_json::json;

fn parse(value: serde_json::Value) -> Result<Usage, katana_billing::Error> {
    Usage::from_value(&value)
}

fn usage(input: i64, output: i64, cache_read: i64, cache_write: i64, cache_write_1h: i64) -> Usage {
    Usage { input, output, cache_read, cache_write, cache_write_1h }
}

#[test]
fn tanstack_prompt_tokens_include_cache() {
    let value = json!({
        "promptTokens": 1000, "completionTokens": 80, "totalTokens": 1080,
        "promptTokensDetails": { "cachedTokens": 600, "cacheWriteTokens": 300, "cacheWrite1hTokens": 100 },
        "completionTokensDetails": { "reasoningTokens": 50 },
    });
    assert_eq!(parse(value).unwrap(), usage(100, 80, 600, 200, 100));
    assert_eq!(parse(json!({ "promptTokens": 7, "completionTokens": 3, "totalTokens": 10 })).unwrap(), usage(7, 3, 0, 0, 0));
}

#[test]
fn tanstack_inconsistent_totals_are_errors_not_clamped() {
    let too_much_cache = json!({ "promptTokens": 100, "completionTokens": 1, "promptTokensDetails": { "cachedTokens": 80, "cacheWriteTokens": 30 } });
    assert!(parse(too_much_cache).is_err());
    let one_hour_over = json!({ "promptTokens": 100, "completionTokens": 1, "promptTokensDetails": { "cacheWriteTokens": 10, "cacheWrite1hTokens": 11 } });
    assert!(parse(one_hour_over).is_err());
}

#[test]
fn anthropic_buckets_are_already_exclusive() {
    let value = json!({
        "input_tokens": 50, "output_tokens": 20, "cache_read_input_tokens": 700, "cache_creation_input_tokens": 248,
        "cache_creation": { "ephemeral_5m_input_tokens": 148, "ephemeral_1h_input_tokens": 100 },
    });
    assert_eq!(parse(value).unwrap(), usage(50, 20, 700, 148, 100));
    assert_eq!(parse(json!({ "input_tokens": 5, "output_tokens": 6 })).unwrap(), usage(5, 6, 0, 0, 0));
    assert_eq!(parse(json!({ "output_tokens": 6 })).unwrap(), usage(0, 6, 0, 0, 0));
    assert!(parse(json!({ "input_tokens": 1, "cache_creation_input_tokens": 5, "cache_creation": { "ephemeral_1h_input_tokens": 6 } })).is_err());
}

#[test]
fn openai_chat_subtracts_cached_from_prompt() {
    let value = json!({
        "prompt_tokens": 2006, "completion_tokens": 300, "total_tokens": 2306,
        "prompt_tokens_details": { "cached_tokens": 1920 },
        "completion_tokens_details": { "reasoning_tokens": 120 },
    });
    assert_eq!(parse(value).unwrap(), usage(86, 300, 1920, 0, 0));
    let with_write = json!({ "prompt_tokens": 1502, "completion_tokens": 3, "prompt_tokens_details": { "cache_write_tokens": 1499, "cached_tokens": 0 } });
    assert_eq!(parse(with_write).unwrap(), usage(3, 3, 0, 1499, 0));
    assert!(parse(json!({ "prompt_tokens": 10, "prompt_tokens_details": { "cached_tokens": 11 } })).is_err());
}

#[test]
fn openai_responses_subtracts_cached_from_input() {
    let value = json!({
        "input_tokens": 9708, "total_tokens": 9875, "output_tokens": 167,
        "input_tokens_details": { "cached_tokens": 5578 }, "output_tokens_details": { "reasoning_tokens": 64 },
    });
    assert_eq!(parse(value).unwrap(), usage(4130, 167, 5578, 0, 0));
    assert_eq!(parse(json!({ "input_tokens": 10, "input_tokens_details": {} })).unwrap(), usage(10, 0, 0, 0, 0));
}

#[test]
fn ollama_counts() {
    assert_eq!(parse(json!({ "prompt_eval_count": 11, "eval_count": 18, "total_duration": 5 })).unwrap(), usage(11, 18, 0, 0, 0));
}

#[test]
fn unrecognized_or_ambiguous_shapes_are_errors() {
    for value in [
        json!({}),
        json!([]),
        json!(null),
        json!({ "tokens": 5 }),
        json!({ "prompt_tokens": 1, "input_tokens": 1 }),
        json!({ "promptTokens": 1, "prompt_tokens": 1 }),
        json!({ "prompt_eval_count": 1, "output_tokens": 1 }),
        json!({ "input_tokens_details": {}, "cache_read_input_tokens": 1 }),
        json!({ "input_tokens": -1 }),
        json!({ "input_tokens": 1.5 }),
        json!({ "input_tokens": "12" }),
        json!({ "prompt_tokens": 1, "prompt_tokens_details": 5 }),
    ] {
        assert!(parse(value.clone()).is_err(), "{value}");
    }
}
