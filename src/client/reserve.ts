import type { CompactionPolicyView } from '../shared/types'

export const COMPACT_THRESHOLD_RATIO = 0.8

export const COMPACT_HEADROOM_TOKENS = 65_536

export interface ContextReserve {
  threshold: number
  headroom: number
  output: number
  auto?: boolean
}

export function reserveGeometry(
  window: number | undefined,
  maxOutputTokens: number | undefined,
  policy?: CompactionPolicyView,
): ContextReserve | undefined {
  if (window === undefined || !Number.isFinite(window) || window <= 0) return undefined
  const output = Math.min(
    maxOutputTokens !== undefined && Number.isFinite(maxOutputTokens) && maxOutputTokens > 0 ? maxOutputTokens : 0,
    window,
  )
  const ratio = policy !== undefined && Number.isFinite(policy.thresholdRatio) && policy.thresholdRatio > 0 && policy.thresholdRatio <= 1
    ? policy.thresholdRatio
    : COMPACT_THRESHOLD_RATIO
  const headroom = policy !== undefined && Number.isInteger(policy.headroomTokens) && policy.headroomTokens >= 0
    ? policy.headroomTokens
    : COMPACT_HEADROOM_TOKENS
  const pressureBudget = window - output - headroom
  if (pressureBudget <= 0) return undefined
  const threshold = Math.min(Math.floor(window * ratio), pressureBudget)
  return { threshold, headroom, output, ...(policy === undefined ? {} : { auto: policy.auto }) }
}
