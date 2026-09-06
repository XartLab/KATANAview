import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  archiveVbtFactor,
  archiveVbtStrategy,
  createVbtFactor,
  createVbtStrategy,
  fetchVbtFactors,
  fetchVbtStrategies,
  updateVbtFactor,
  updateVbtStrategy,
  type VbtClientError,
  type VbtFactor,
  type VbtStrategy,
} from '@/lib/vbt-client'

export type EditableFactor = Omit<VbtFactor, 'version' | 'created_at' | 'updated_at'>
export type EditableStrategy = Omit<VbtStrategy, 'version' | 'created_at' | 'updated_at'>

export const vbtRegistryKeys = {
  factors: () => ['vbt-registry', 'factors'] as const,
  strategies: () => ['vbt-registry', 'strategies'] as const,
}

export function useVbtFactorsQuery() {
  return useQuery<VbtFactor[], VbtClientError>({
    queryKey: vbtRegistryKeys.factors(),
    queryFn: () => fetchVbtFactors(),
  })
}

export function useVbtStrategiesQuery() {
  return useQuery<VbtStrategy[], VbtClientError>({
    queryKey: vbtRegistryKeys.strategies(),
    queryFn: () => fetchVbtStrategies(),
  })
}

export function useSaveVbtFactorMutation() {
  const queryClient = useQueryClient()
  return useMutation<VbtFactor, VbtClientError, { id: string | null; payload: EditableFactor }>({
    mutationFn: ({ id, payload }) => (id ? updateVbtFactor(id, payload) : createVbtFactor(payload)),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: vbtRegistryKeys.factors() })
    },
  })
}

export function useSaveVbtStrategyMutation() {
  const queryClient = useQueryClient()
  return useMutation<VbtStrategy, VbtClientError, { id: string | null; payload: EditableStrategy }>({
    mutationFn: ({ id, payload }) => (id ? updateVbtStrategy(id, payload) : createVbtStrategy(payload)),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: vbtRegistryKeys.strategies() })
    },
  })
}

export function useArchiveVbtFactorMutation() {
  const queryClient = useQueryClient()
  return useMutation<VbtFactor, VbtClientError, string>({
    mutationFn: (id) => archiveVbtFactor(id),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: vbtRegistryKeys.factors() })
    },
  })
}

export function useArchiveVbtStrategyMutation() {
  const queryClient = useQueryClient()
  return useMutation<VbtStrategy, VbtClientError, string>({
    mutationFn: (id) => archiveVbtStrategy(id),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: vbtRegistryKeys.strategies() })
    },
  })
}
