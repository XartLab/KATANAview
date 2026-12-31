# Localization

## Every Locale

- Translate the action, not the sentence. Start from what the control does and write what a native product would say.
- Keep each message whole, with named parameters: `{count} photos uploaded`. Joining translated fragments breaks word order.
- Handle plurals with ICU messages or `Intl.PluralRules`. `count === 1 ? "" : "s"` only works in English.
- Format dates, numbers, currencies, and lists with `Intl`.
- Leave room for growth: a short English label can double in German. Let the control grow or wrap before shortening the translation.
- Leave out idioms, puns, and cultural references.
- In a product with one locale and no message files, write the strings inline. Do not add an i18n layer to fix wording.

## Chinese

- Use 2–4 characters for common actions: `保存`, `移出项目`, `重试`. Add the object when the verb alone is unclear: `删除文件夹`.
- Drop the pronoun and the filler `请` from routine text: `输入邮箱`, not `请输入您的邮箱地址`. When a pronoun is needed, choose `你` or `您` once for the whole product.
- Cut translated structures. `对…进行删除` is `删除`, and `您的更改已成功保存` is `已保存`.
- Keep `删除`, `移除`, and `归档` apart in the same way as Delete, Remove, and Archive.
- Use full-width punctuation in sentences (`，。？`) and none at the end of a label or button.
- Quote user content with `“”` in Simplified Chinese and `「」` in Traditional Chinese, unless the product already uses another mark.

## Japanese and Korean

- Japanese buttons usually take a noun or the plain form (`保存`, `削除する`), while explanations use `です・ます`. Keep one form per control type.
- Korean buttons usually take a noun (`저장`, `삭제`), while explanations use a polite ending. Keep one ending throughout.
- Ask for a native review before release and say that the draft has not had one.
