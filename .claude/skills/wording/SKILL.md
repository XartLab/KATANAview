---
name: wording
description: "Product UI wording: button and menu labels, error messages, confirmation dialogs, toasts, toggles, placeholders, and locale strings. Use when writing, reviewing, or translating interface text, or when an error gives no next step, a dialog asks \"Are you sure?\", or two screens name the same thing differently. Not for marketing copy, documentation, or long-form writing."
license: MIT
metadata:
  author: cuvii
  version: "0.1.0"
---

# Wording

A label is a promise about what happens next. Someone who reads only the buttons on a screen should still know what each one does.

Interface text fails in two ways. Vague text (`OK`, `Something went wrong`) makes people guess, and a wrong guess can cost them data. Padded text (`Successfully saved your changes!`) only costs time. Fix vagueness first, and keep the extra word when it removes a guess.

## 1. Read Before Writing

- **Find the existing name.** Search the locale files and neighboring screens for the object and the action. If the product says `member`, write `member`, even when `teammate` reads better.
- **Match the existing case.** Default to sentence case when the product has no clear habit.
- **Open the handler.** Name a control after what its code does, including what it leaves behind. Section 2 depends on this.
- **Editing strings in Chinese, Japanese, or Korean, or in more than one locale**: read `references/localization.md`.

## 2. Pick the Verb From the Behavior

| What the code does | Verb | Common mistake |
| --- | --- | --- |
| Destroys the record for good | `Delete` | `Remove`, which sounds recoverable |
| Detaches it and leaves the record alone | `Remove` | `Delete member` for leaving a project |
| Hides it and keeps it restorable | `Archive` | `Delete` with a hidden trash folder |
| Writes changes now | `Save` | `Done` |
| Closes a view whose changes are already saved | `Done` | `Save`, which implies unsaved work |
| Delivers something to a person | `Send` | `Submit` |

- **Buttons take a verb and an object**: `Save changes`, `Delete folder`. `Next`, `Back`, and a `Cancel` that only closes a dialog can stand alone.
- **Navigation takes a noun**: `Settings`, `Invoices`. The verb form belongs in menus of actions and command palettes.
- **A menu item that asks for more input ends with `…`**: `Rename…`.
- **Toggles name the ON state**: `Renew automatically`. Reword a negative such as `Don't renew` so that ON means yes.
- **Icon buttons name the action**: `aria-label="Delete folder"`, not the picture (`Trash`).
- **Links name the destination**, so they make sense in a list of links: `Read the export guide`, not `Learn more`.

## 3. Fields and Errors

- Give every field a visible label. Use the placeholder for an example of the format (`name@example.com`), since it disappears on the first keystroke. A compact search box may keep only its placeholder if it also has an accessible name.
- Add helper text only for a rule people cannot see: a size limit, a password rule, who will see the value.
- Write an error as **what is wrong, then what to do**, and put it next to the thing that failed.
- Name the actual constraint. `February 2027 has 28 days. Choose an earlier date.` beats `Invalid date`.
- When the cause is unknown, say what failed and offer the retry: `Couldn't load projects. Try again.` Log the technical detail instead of showing it.
- Keep errors, billing, and security calm: no jokes, no exclamation marks, no blame. Save `Sorry` for outages you caused.

## 4. Confirm or Undo

Decide which one the action needs before writing any text.

- **Reversible**: do it at once and offer `Undo` in the toast. `Folder archived. Undo`
- **Permanent, bulk, or visible to others**: confirm first, with three parts.
  - Title: the action and the object by name. `Delete "Book notes"?`
  - Body: what is lost, with a count. `Its 12 notes will be permanently deleted.`
  - Buttons: both outcomes. `Keep folder` / `Delete folder`

Both buttons need this most when the action is itself a cancellation: `Cancel` next to `Cancel subscription` cannot be answered safely. Use `Keep subscription`.

## 5. Status

- Reuse the words of the button through the whole action: `Save changes` → `Saving changes…` → `Changes saved`.
- On partial failure, report both counts and retry only the rest: `9 photos uploaded, 3 failed.` with `Retry 3 photos`.
- Drop words the interface already shows. A green check does not need `Successfully`, and a panel titled `Members` does not need `Members list`.

## 6. Mechanics

- Full sentences end with a period. Labels, buttons, titles, and tooltips do not.
- Use the single character `…`, and numerals for every count.
- Use a full date for anything days away (`Expires March 27, 2027`) and a relative time for minutes (`Expires in 10 minutes`).

## 7. Review Format and Done Condition

When reviewing existing text, list every finding in one table before editing:

| Before | After | Why |
| --- | --- | --- |
| `Are you sure?` with `Cancel` / `OK` | `Delete "Old drafts"?` with `Keep folder` / `Delete folder` | The buttons state both outcomes |

Finish when all of these hold for every string you touched:

- Its verb matches the handler you read.
- Read without the text around it, each button and link still says what it does.
- Every error states a next step.
- The same object and action have one name across the screens you searched.
