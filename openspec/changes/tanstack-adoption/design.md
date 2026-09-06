## Interfaces

`components/backtest/use-vbt-registry.ts` (new):

```ts
export const vbtRegistryKeys = {
  factors: () => ['vbt-registry', 'factors'] as const,
  strategies: () => ['vbt-registry', 'strategies'] as const,
}

export function useVbtFactorsQuery(): UseQueryResult<VbtFactor[], VbtClientError>
export function useVbtStrategiesQuery(): UseQueryResult<VbtStrategy[], VbtClientError>

export function useSaveVbtFactorMutation(): UseMutationResult<
  VbtFactor,
  VbtClientError,
  { id: string | null; payload: EditableFactor }
>
export function useSaveVbtStrategyMutation(): UseMutationResult<...>
export function useArchiveVbtFactorMutation(): UseMutationResult<VbtFactor, VbtClientError, string>
export function useArchiveVbtStrategyMutation(): UseMutationResult<VbtStrategy, VbtClientError, string>
```

Save mutations call `updateVbtFactor`/`createVbtFactor` (branch on `id`), then `onSuccess` invalidates `vbtRegistryKeys.factors()` (analogous for strategies). Archive mutations invalidate the same key. This replaces the current manual `setFactors((current) => ...)` splicing with the query cache as the single source of truth — a concurrent edit from elsewhere (or a future second browser tab) is picked up on the next invalidated refetch instead of silently diverging.

## State model

- Server state (factors, strategies, in-flight save/archive) moves entirely into React Query's cache + mutation state. No `loading`/`factors`/`strategies` `useState` remains in the component.
- UI-only state (`mode`, `selectedId`) stays as component `useState` — it is not server state and query does not own it.
- Per-record edit state (the form) is owned by a `@tanstack/react-form` `useForm` instance, mounted with `key={`${mode}-${selectedId ?? 'new'}`}` on the form subtree so switching the selected record or starting a new draft remounts the form with fresh `defaultValues` instead of manually syncing via `useEffect`. This is the documented TanStack Form pattern for "edit a different record" (`form.reset()` exists too, but remount-by-key avoids a stale-closure class of bugs when the record shape itself differs between factor/strategy modes).

## Validation

Field validators (`onChange`) for the JSON textareas parse the current string and return an error string on failure; TanStack Form's `handleSubmit` calls `onSubmit` only when the form is valid, and `onSubmitInvalid` otherwise — so a malformed JSON edit deterministically blocks the mutation call. This directly closes the confirmed defect where `parseJson()`'s silent fallback let a broken edit through with a false "已保存" message.

The `message` UI string is retained for mutation lifecycle text ("已保存，新版本已生成" / "保存失败" / "已同步 registry") but is no longer the channel for validation errors — those render inline under the offending field via `field.state.meta.errors`.

## Data flow

```text
useVbtFactorsQuery / useVbtStrategiesQuery
        │ (query cache: vbt-registry/factors|strategies)
        ▼
RegistryManager list (renders query.data, query.isPending, query.isError)
        │ selectItem(id) → key change → form remount with defaultValues = selected record
        ▼
FactorForm / StrategyForm (useForm, field-level JSON validators)
        │ handleSubmit → onSubmit(value) only if valid
        ▼
useSaveVbtFactorMutation / useSaveVbtStrategyMutation .mutate(...)
        │ onSuccess → queryClient.invalidateQueries(vbtRegistryKeys.factors|strategies())
        ▼
query refetches → list reflects server-confirmed state
```

## Migration / rollback

Single-file rewrite plus one new hook file and one new test file; no schema, no persisted state, no API contract change. Rollback is `git revert` of this change's commits — `lib/vbt-client.ts` and `app/providers.tsx` are untouched, so no other consumer is affected.

## Wheels reused, not reinvented

- `@tanstack/react-query` (already a root dependency, already provided via `app/providers.tsx`) for server-state caching, pending/error state, invalidation.
- `@tanstack/react-form` (already a root dependency) for field-level validation and submit-gating.
- No new dependency is added. No parallel form/query abstraction is introduced elsewhere in the repo.
