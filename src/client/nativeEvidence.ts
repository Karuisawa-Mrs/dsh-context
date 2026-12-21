import type { ContextNativeEvidence } from '../shared/types'

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

export function nativeEvidenceOf(value: unknown): ContextNativeEvidence | null {
  if (!isRecord(value) || value.v !== 1) return null
  if (!Array.isArray(value.tools) || !Array.isArray(value.subagents) || !Array.isArray(value.dispatches)) return null
  return value as unknown as ContextNativeEvidence
}

export function hasNativeEvidence(value: ContextNativeEvidence | null): boolean {
  if (value === null) return false
  const hasSession = Boolean(value.title || value.nativeSessionId || value.mode || value.commands || value.occupancy || value.plan)
  const hasActivity = Boolean(value.tools.length || value.subagents.length || value.dispatches.length || value.reset.count)
  return hasSession || hasActivity
}

export function nativeOccupancyPercent(value: { used: number; size: number }): number {
  if (!(value.size > 0) || !Number.isFinite(value.used)) return 0
  return Math.max(0, Math.min(100, Math.round(value.used / value.size * 100)))
}
