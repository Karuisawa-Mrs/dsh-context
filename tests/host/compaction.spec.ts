import assert from 'node:assert/strict'
import { describe, test } from 'vitest'
import type { Context } from '@deepseek-ai/cordis'
import { createCompactionPolicySource } from '../../src/host/compaction'
import { createContextTimelineDefinition } from '../../src/host/timeline'

function ctxOf(services: Record<string, unknown>): Context {
  return { get: (name: string) => services[name] } as unknown as Context
}

function configOf(over: Record<string, unknown> = {}): Record<string, unknown> {
  return { thresholdRatio: 0.9, headroomTokens: 5000, auto: true, modelPolicies: [], ...over }
}

function sourceWith(config: unknown): ReturnType<typeof createCompactionPolicySource> {
  const agent = { ctx: {} }
  const ctx = ctxOf({
    agents: { get: (id: string) => id === 's1' ? agent : undefined },
    agentPresets: { serviceFor: (a: unknown, name: string) => a === agent && name === 'compaction' ? { config } : undefined },
  })
  return createCompactionPolicySource(ctx)
}

describe('host compaction policy source', () => {
  test('reads the base policy from the agent scoped compaction service', () => {
    const source = sourceWith(configOf())
    assert.deepEqual(source.read({ sessionId: 's1', provider: 'p', model: 'm' }), { thresholdRatio: 0.9, headroomTokens: 5000, auto: true })
    const noPolicies = sourceWith({ thresholdRatio: 0.9, headroomTokens: 5000, auto: true })
    assert.deepEqual(noPolicies.read({ sessionId: 's1' }), { thresholdRatio: 0.9, headroomTokens: 5000, auto: true })
  })

  test('no session id, no agent, or no readable config yields no policy', () => {
    const source = sourceWith(configOf())
    assert.equal(source.read({ provider: 'p', model: 'm' }), undefined)
    assert.equal(source.read({ sessionId: 'unknown' }), undefined)
    assert.equal(createCompactionPolicySource(ctxOf({})).read({ sessionId: 's1' }), undefined)
    assert.equal(sourceWith(undefined).read({ sessionId: 's1' }), undefined)
    assert.equal(sourceWith({ thresholdRatio: 'bad' }).read({ sessionId: 's1' }), undefined)
    assert.equal(sourceWith({ thresholdRatio: 0.9, headroomTokens: Number.POSITIVE_INFINITY }).read({ sessionId: 's1' }), undefined)
  })

  test('a matching model policy overrides its fields and falls back field by field', () => {
    const source = sourceWith(configOf({
      modelPolicies: [
        null,
        { provider: 'other', model: 'm', thresholdRatio: 0.1 },
        { provider: 'p', model: 'other', thresholdRatio: 0.1 },
        { provider: 'p', model: 'm', thresholdRatio: 0.5, headroomTokens: 1000 },
      ],
    }))
    assert.deepEqual(source.read({ sessionId: 's1', provider: 'p', model: 'm' }), { thresholdRatio: 0.5, headroomTokens: 1000, auto: true })
    const partial = sourceWith(configOf({
      modelPolicies: [{ provider: 'p', model: 'm' }],
    }))
    assert.deepEqual(partial.read({ sessionId: 's1', provider: 'p', model: 'm' }), { thresholdRatio: 0.9, headroomTokens: 5000, auto: true })
  })

  test('auto defaults to true and explicit false is preserved', () => {
    const { auto: _auto, ...withoutAuto } = configOf()
    assert.equal(sourceWith(withoutAuto).read({ sessionId: 's1' })?.auto, true)
    assert.equal(sourceWith(configOf({ auto: false })).read({ sessionId: 's1' })?.auto, false)
  })

  test('falls back to the root service only without a scoped registry, never across a scoped lookup', () => {
    const agent = { ctx: {} }
    const root = { config: configOf() }
    const noRegistry = createCompactionPolicySource(ctxOf({ agents: { get: () => agent }, compaction: root }))
    assert.deepEqual(noRegistry.read({ sessionId: 's1' }), { thresholdRatio: 0.9, headroomTokens: 5000, auto: true })
    const undefinedServiceFor = createCompactionPolicySource(ctxOf({
      agents: { get: () => agent },
      agentPresets: { serviceFor: () => {} },
      compaction: root,
    }))
    assert.equal(undefinedServiceFor.read({ sessionId: 's1' }), undefined, 'a preset without compaction never borrows another scope\'s root service')
    const noGet = createCompactionPolicySource(ctxOf({ agents: {} }))
    assert.equal(noGet.read({ sessionId: 's1' }), undefined)
  })
})

describe('timeline compaction policy projection', () => {
  test('the view carries the policy only for a session the source resolves', () => {
    const policy = { thresholdRatio: 0.9, headroomTokens: 5000, auto: true }
    const def = createContextTimelineDefinition({}, () => false, undefined, {
      read: query => query.sessionId === 's1' ? policy : undefined,
    })
    const state = def.init({ id: 's1' })
    assert.equal(state.sessionId, 's1')
    assert.deepEqual(def.wire.view(state).compactionPolicy, policy)
    assert.equal(def.wire.viewSchema.safeParse(def.wire.view(state)).success, true)
    const unresolved = def.init()
    assert.equal(unresolved.sessionId, undefined)
    assert.equal('compactionPolicy' in def.wire.view(unresolved), false)
  })
})
