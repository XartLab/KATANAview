---
name: controls
description: "Behavior of buttons, links, checkboxes, inputs, forms, and dialogs on the web: hit areas, focus rings, keyboard use, validation timing, layout shift, pending states, and mobile keyboards. Use when building or reviewing interactive UI, or when a control is hard to tap, loses focus, jumps when an error appears or while saving, sits disabled with no reason, or opens the wrong keyboard. Not for visual style, animation, or component API design."
license: MIT
metadata:
  author: cuvii
  version: "0.1.0"
---

# Controls

A control should do what it looks like it does, for a mouse, a thumb, and a keyboard.

Most broken controls look fine in a screenshot. Try each one: click its edges, reach it with Tab, press Enter, submit it empty, and submit it on a slow connection.

## 1. Pick the Element

| It does this | Use |
| --- | --- |
| Goes to a URL | `<a href>`, styled as a button if needed |
| Acts on this page | `<button type="button">` |
| Sends fields | `<button type="submit">` inside a `<form>` |
| Picks one of a few options | Radio group |
| Turns something on at once | Switch |
| Chooses something to submit later | Checkbox |
| Opens a dialog, menu, popover, or tabs | The project's headless primitive (Base UI, Radix, React Aria), or `<dialog>` |

- A link that looks like a button is still a link, so opening it in a new tab keeps working.
- A clickable `<div>` has no focus, no Enter key, and no name. Replace it instead of adding all three by hand.
- **Wrapping a headless primitive in a component**: read `references/primitives.md`.

## 2. Hit Area

- Give touch controls at least `44×44px`. On a dense desktop toolbar, `24×24px` is the minimum.
- Keep a small icon small and enlarge only its hit area, with padding or a centered pseudo-element. Check that neighboring areas do not overlap and that no parent with `overflow: hidden` cuts them off.
- Make the checkbox, its label, and the gap between them one target by wrapping them in a `<label>`.
- Put hover styles inside `@media (hover: hover)`, or they stick after a tap. Anything revealed on hover also needs to appear on focus and have a way in on touch.
- Leave no dead gap between adjacent menu items or list rows. Put the space inside each item as padding.

## 3. Focus

- Style `:focus-visible` with an `outline` of at least `2px` and a `2px` offset. `box-shadow` rings disappear in Windows high-contrast mode.
- Remove the default outline only in the same rule that replaces it.
- Move focus into a dialog when it opens and back to its trigger when it closes. If the trigger is gone, focus the nearest thing that remains.
- On touch devices, focus the dialog itself instead of its first input, so the keyboard does not cover what just opened.
- Mark panels that stay mounted off screen as `inert`.

## 4. Fields

- Connect each `<label>` to its input, and connect help and error text with `aria-describedby`.
- Pick the keyboard and autofill together:

| Field | Attributes |
| --- | --- |
| Email | `type="email" autocomplete="email"` |
| One-time code | `inputmode="numeric" autocomplete="one-time-code"` |
| Phone | `type="tel" autocomplete="tel"` |
| Amount | `inputmode="decimal"` |
| New password | `type="password" autocomplete="new-password"` |

- Keep `type="number"` for quantities people step up and down. Codes and card numbers are text: a number field can step on scroll, accepts `e` and `-`, and loses leading zeros once the value is read as a number.
- iOS Safari enlarges the page when the focused field's text is under `16px`, so people can read what they type. Decide by the kind of page:
  - **Most pages**: set field text to `16px` on touch screens (`@media (pointer: coarse)`). It is readable, so Safari has no reason to zoom.
  - **Short-lived pages with a field or two, such as sign-in**: if the design needs smaller text, add `maximum-scale=1` to the viewport tag. Pinch zoom still works in iOS Safari, but other browsers may block it, so add it only on iOS and remove it when the person moves on.
  - **Pages where people read and edit small text, such as a dense table or editor**: keep the zoom. They need it to see what they type.
- Accept any input, including paste, then trim and check it. Blocked keystrokes look like a broken keyboard.

## 5. Submitting

- **Keep the submit button enabled.** Pressing it shows what is missing and focuses the first invalid field. A disabled button cannot explain itself.
- **Time the errors.** Check a field when the person leaves it or submits. Once it shows an error, recheck on every keystroke so the message clears as soon as the value is right.
- **Hold still when an error appears.** An error that pushes the form down can move the submit button between press and release, because leaving the field triggers the check, and the click is lost.
  - Reserve one line under each field that can fail (`min-height: 1lh`), and let the error replace the help text in that line.
  - Keep error text short enough for that line at `375px`. When it must wrap, let it grow only after a submit, not when the person leaves the field.
  - Keep the border width the same in every state and change only its color. Reserve room for a status icon inside the field.
- **Check with the server late.** Wait for a pause in typing before checking something like a username, ignore replies to older values, and check again on submit.
- **Hold still while pending.** Keep the button's width, show a spinner, and ignore repeated presses in the handler. Use `aria-disabled="true"`, because native `disabled` drops keyboard focus.
- **Keep what was typed** when the request fails.
- Let Enter submit a single-line form, and Cmd or Ctrl+Enter submit from a textarea. Call `form.requestSubmit()`, which runs validation. `form.submit()` skips it.

## 6. Review Format and Done Condition

When reviewing existing controls, list every finding in one table before editing:

| Before | After | Why |
| --- | --- | --- |
| `28px` icon button, `28px` target | Same icon, `44px` target | A thumb can hit it without zooming |

Finish when you have operated every control you changed:

- With a keyboard only, from start to end, with focus visible at each step.
- At `375px` wide, with each target at its minimum size or larger.
- Submitted empty, submitted twice quickly, and submitted with a failing request.
- With each error shown and cleared, comparing the submit button's position before and after. It should not move when the person leaves a field.

Report any of these you could not run.
