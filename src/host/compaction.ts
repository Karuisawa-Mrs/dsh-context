import type { Context } from '@deepseek-ai/cordis'
import { asRecord } from './record'
import type { CompactionPolicyView } from '../shared/types'

export interface CompactionPolicyQuery {
  sessionId?: string
  provider?: string
  model?: string
}

export interface CompactionPolicySource {
  read(query: CompactionPolicyQuery): CompactionPolicyView | undefined
}

function finite(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined
}

function serviceOf(ctx: Context, sessionId: string): unknown {
  const agents = asRecord(ctx.get('agents'))
  const get = agents?.get
  if (typeof get !== 'function') return
  const agent: unknown = get.call(agents, sessionId)
  if (agent === undefined || agent === null) return
  const presets = asRecord(ctx.get('agentPresets'))
  const serviceFor = presets?.serviceFor
  if (typeof serviceFor === 'function') return serviceFor.call(presets, agent, 'compaction')
  return ctx.get('compaction')
}

export function createCompactionPolicySource(ctx: Context): CompactionPolicySource {
  return {
    read(query) {
      if (query.sessionId === undefined) return
      const service = serviceOf(ctx, query.sessionId)
      const config = asRecord(asRecord(service)?.config)
      if (config === null) return
      const ratio = finite(config.thresholdRatio)
      const headroom = finite(config.headroomTokens)
      if (ratio === undefined || headroom === undefined) return
      let thresholdRatio = ratio
      let headroomTokens = headroom
      const policies = Array.isArray(config.modelPolicies) ? config.modelPolicies : []
      for (const entry of policies) {
        const policy = asRecord(entry)
        if (policy === null || policy.provider !== query.provider || policy.model !== query.model) continue
        thresholdRatio = finite(policy.thresholdRatio) ?? thresholdRatio
        headroomTokens = finite(policy.headroomTokens) ?? headroomTokens
        break
      }
      const auto = typeof config.auto === 'boolean' ? config.auto : true
      return { thresholdRatio, headroomTokens, auto }
    },
  }
}
