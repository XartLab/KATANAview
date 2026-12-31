# Wrapping Headless Primitives

The examples use React with Base UI. The same rules apply to Radix (`asChild` instead of `render`) and React Aria.

## Keep What the Primitive Gives You

A wrapper adds styles and defaults. It passes through native props, `ref`, the primitive's `data-*` state attributes, and its way of swapping the element.

```tsx
export function ActionButton({ variant, className, ...props }: ActionButtonProps) {
  return <button type="button" {...props} className={cx(button({ variant }), className)} />
}
```

- Put defaults that callers may change (`type="button"`) before `{...props}`.
- Put merged values (`className`, combined event handlers) after it, with the caller's class last.
- In React 19, `ref` arrives in `props`. In React 18 and earlier, use `forwardRef`.
- Base UI also accepts `className` as a function of state, and class-merge helpers drop it. Narrow the prop to a string and style states with `data-*` selectors, or call the function yourself.

## Swapping the Element

- Use `render` where one element should play both roles: `<Dialog.Trigger render={<ActionButton />}>`.
- The component you pass must accept `ref` and spread its props, or the trigger loses its events and ARIA attributes.
- Style a link with the button's classes: `<Link className={button({ variant: "outline" })}>`. Rendering a link through a Button component can give it `role="button"`, which hides that it navigates.

## State

- Support both `value` with `onValueChange` and `defaultValue`. Choose one on the first render and keep it; switching from `undefined` to a value resets the control.
- Let the primitive own focus trapping, Escape, outside clicks, and arrow keys. When one misbehaves, look for the primitive's option before writing a listener.
- Leave product text and data fetching to the caller, apart from accessible defaults such as `closeLabel = "Close"`.

## Opening Focus

Base UI dialogs take `initialFocus`, and Radix dialogs take `onOpenAutoFocus`. Check for a touch pointer inside that callback. Reading `matchMedia` during render breaks server rendering.
