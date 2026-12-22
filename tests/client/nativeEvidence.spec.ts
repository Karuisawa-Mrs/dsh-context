import assert from 'node:assert/strict'
import { createElement as h } from 'react'
import { describe, test } from 'vitest'
import { formatNativeDuration, hasNativeEvidence, nativeEvidenceOf, nativeExecutedCommands, nativeFileOps, nativeOccupancyPercent } from '../../src/client/nativeEvidence'
import { makeNativeEvidenceCard } from '../../src/client/components/nativeEvidence'
import type { ContextNativeEvidence } from '../../src/shared/types'
import { DICTS } from '../../src/client/i18n'
import { assertElementExists, assertElementMissing, assertTextIncludesAll, makeKit, mount, query, text } from './helpers/kit'

const evidence: ContextNativeEvidence = {
  v: 1,
  dshSessionId: 'dsh-1',
  nativeSessionId: 'native-1',
  runtimeEpoch: 1,
  lastObservedAt: 1_760_000_000_000,
  title: 'Native title',
  mode: 'plan',
  commands: { revision: 2, runtimeEpoch: 1, items: [{ name: 'review', description: 'Review changes', argumentHint: '<path>' }, { name: 'plan', description: 'Native plan' }] },
  occupancy: { used: 6400, size: 12800, observedAt: 1_760_000_000_000, nativeSessionId: 'native-1', generation: 3 },
  plan: { turn: 1, state: 'active', revision: 2, steps: [{ content: 'Inspect', status: 'completed' }, { content: 'Implement', status: 'running' }, { content: 'Verify' }], updatedAt: 1_760_000_000_000, nativeSessionId: 'native-1' },
  tools: [
    { id: 'native-1', channel: 'native', name: 'read_file', title: 'Read file', status: 'running', startedAt: 1_760_000_000_000, updatedAt: 1_760_000_000_000, nativeSessionId: 'native-1' },
    { id: 'native-2', channel: 'native', name: 'write_file', title: 'Write file', status: 'failed', finishedAt: 1_760_000_000_001, updatedAt: 1_760_000_000_001, nativeSessionId: 'native-1' },
    { id: 'bridge-1', channel: 'bridge', name: 'dsh_search', title: 'dsh_search', status: 'completed', updatedAt: 1_760_000_000_002, nativeSessionId: 'native-1' },
  ],
  subagents: [
    { id: 'child-1', title: 'research', status: 'running', activity: 'reading', startedAt: 1_760_000_000_000, updatedAt: 1_760_000_000_000, nativeSessionId: 'native-1' },
    { id: 'child-2', title: 'review', status: 'done', summary: 'Final report.', finishedAt: 1_760_000_000_100, updatedAt: 1_760_000_000_100, nativeSessionId: 'native-1' },
  ],
  dispatches: [{ command: 'review', commandId: 'cmd-1', observedAt: 1_760_000_000_000, nativeSessionId: 'native-1' }],
  reset: { count: 1, reason: 'process-lost', observedAt: 1_760_000_000_000 },
}

describe('client native evidence', () => {
  test('narrow projection and occupancy percentage helpers are defensive', () => {
    assert.equal(nativeEvidenceOf(null), null)
    assert.equal(nativeEvidenceOf({ v: 2, tools: [], subagents: [], dispatches: [] }), null)
    assert.equal(nativeEvidenceOf({ v: 1, tools: [], subagents: [], dispatches: null }), null)
    assert.equal(nativeEvidenceOf({ v: 1, tools: [], subagents: [], dispatches: [] })?.v, 1)
    assert.equal(hasNativeEvidence(null), false)
    assert.equal(hasNativeEvidence({ v: 1, tools: [], subagents: [], dispatches: [], reset: { count: 0 } }), false)
    assert.equal(hasNativeEvidence(evidence), true)
    assert.equal(hasNativeEvidence({ v: 1, nativeSessionId: 'native-only', tools: [], subagents: [], dispatches: [], reset: { count: 0 } }), true)
    assert.equal(nativeOccupancyPercent({ used: 6400, size: 12800 }), 50)
    assert.equal(nativeOccupancyPercent({ used: 20000, size: 12800 }), 100)
    assert.equal(nativeOccupancyPercent({ used: 1, size: 0 }), 0)
  })

  test('one native card shows source-labelled evidence and separate native and bridged tool lists', async () => {
    const Card = makeNativeEvidenceCard(makeKit('en'))
    const mounted = await mount(h(Card, { evidence }))
    const { container } = mounted
    assertElementExists(container, '[data-dsh-context-native]')
    assertTextIncludesAll(text(container), [
      'Antigravity native evidence', 'Read-only native reports', 'Reported by Antigravity itself', 'Native title', 'plan',
      '6.4k / 12.8k · 50%', '/review <path>', '/plan', 'Native command catalog', 'Native plan', 'Read-only Antigravity plan, not DSH plan',
      'Inspect', 'Implement', 'Verify', 'Native tool calls', 'Bridged DSH tools (not counted again)', 'Read file', 'dsh_search',
      'Native subagents', 'research', 'reading', 'review', 'Final report.', 'Native command dispatches', 'Dispatched', '/review',
      'Native resets observed: 1', 'process-lost',
    ])
    assert.equal(query(container, '.lc-native-plan').children.length, 3)
    await mounted.update(h(Card, { evidence: { ...evidence, plan: { ...evidence.plan!, state: 'completed' }, mode: 'auto' } }))
    assertTextIncludesAll(text(container), ['completed', 'auto'])
    await mounted.update(h(Card, { evidence: { ...evidence, commands: { revision: 3, runtimeEpoch: 1, items: [] }, plan: undefined, occupancy: undefined, tools: [], subagents: [], dispatches: [] } }))
    assertElementExists(container, '[data-dsh-context-native]')
    assertTextIncludesAll(text(container), ['—'])
    const minimal = { v: 1 as const, tools: [], subagents: [], dispatches: [], reset: { count: 1 } }
    await mounted.update(h(Card, { evidence: { ...minimal, nativeSessionId: 'native-only' } }))
    assertTextIncludesAll(text(container), ['native-only', '—', 'Native resets observed: 1', '—'])
    await mounted.update(h(Card, { evidence: { ...minimal, plan: { ...evidence.plan!, state: 'stale', stale: true } } }))
    assertTextIncludesAll(text(container), ['stale'])
    await mounted.update(h(Card, { evidence: minimal }))
    assertTextIncludesAll(text(container), ['—'])
    await mounted.update(h(Card, { evidence: { ...minimal, title: 'No reset yet', reset: { count: 0 } } }))
    assertTextIncludesAll(text(container), ['No reset yet'])
    await mounted.update(h(Card, { evidence: { v: 1, tools: [], subagents: [], dispatches: [], reset: { count: 0 } } }))
    assertElementMissing(container, '[data-dsh-context-native]')
    await mounted.update(h(Card, { evidence: null }))
    assertElementMissing(container, '[data-dsh-context-native]')
    await mounted.unmount()
    assert.equal(text(container), '')
  })

  test('all locale dictionaries carry the native evidence labels', () => {
    for (const dict of Object.values(DICTS)) {
      assert.equal(typeof dict['native.title'], 'string')
      assert.equal(typeof dict['native.reset'], 'string')
    }
    assert.equal(DICTS.zh['native.title'], '反重力原生观测')
  })

  test('renders reconciled occupancy, turn metrics, compactions, file ops, commands, swarm and unknown statuses', async () => {
    assert.equal(formatNativeDuration(0), '0ms')
    assert.equal(formatNativeDuration(240), '240ms')
    assert.equal(formatNativeDuration(1550), '1.6s')
    const rich: ContextNativeEvidence = {
      ...evidence,
      occupancy: { ...evidence.occupancy!, reconciled: true, postCompact: true, model: 'claude-opus-5-5' },
      tools: [
        { ...evidence.tools[0], error: 'boom', fileOp: { action: 'read', path: 'src/a.ts', lines: 5 } },
        { ...evidence.tools[1], status: 'custom_status', command: { cmd: 'pnpm test' } },
      ],
      subagents: [{ ...evidence.subagents[0], role: 'reviewer', model: 'gemini-4-neon' }],
      turnMetrics: [{ turn: 1, durationMs: 1500, ttftMs: 250, nativeToolCount: 1, bridgeToolCount: 1, outcome: 'completed', observedAt: 1_760_000_000_000, nativeSessionId: 'native-1' }],
      compactions: [
        { preTokens: 90000, postTokens: 6400, trigger: 'manual', observedAt: 1_760_000_000_000, nativeSessionId: 'native-1' },
        { postTokens: 3200, trigger: 'auto', observedAt: 1_760_000_000_001, nativeSessionId: 'native-1' },
      ],
      swarm: {
        title: 'Audit', status: 'active',
        members: [{ name: 'w1', role: 'coder', state: 'working' }, { name: 'w2', state: 'idle' }],
        recentMessages: [{ from: 'w1', text: 'Working' }],
        observedAt: 1_760_000_000_000, nativeSessionId: 'native-1',
      },
    }
    assert.equal(nativeFileOps(rich.tools).length, 1)
    assert.equal(nativeExecutedCommands(rich.tools).length, 1)
    assert.equal(hasNativeEvidence({ v: 1, tools: [], subagents: [], dispatches: [], turnMetrics: rich.turnMetrics, reset: { count: 0 } }), true)
    assert.equal(hasNativeEvidence({ v: 1, tools: [], subagents: [], dispatches: [], compactions: rich.compactions, reset: { count: 0 } }), true)
    assert.equal(hasNativeEvidence({ v: 1, tools: [], subagents: [], dispatches: [], swarm: rich.swarm, reset: { count: 0 } }), true)

    const Card = makeNativeEvidenceCard(makeKit('en'))
    const mounted = await mount(h(Card, { evidence: rich }))
    assertTextIncludesAll(text(mounted.container), [
      'Reconciled', 'Post-compact', 'claude-opus-5-5', 'Turn metrics', '1.5s', '250ms',
      'Native compactions', 'Manual', 'Auto', 'File operations', 'src/a.ts',
      'Executed commands', 'pnpm test', 'Native swarm', 'Audit', 'w1', 'coder', 'Working',
      'reviewer', 'gemini-4-neon', 'custom_status',
    ])
    // Metrics without ttftMs and swarm without title/messages.
    await mounted.update(h(Card, {
      evidence: {
        ...rich,
        occupancy: { ...evidence.occupancy!, reconciled: false, postCompact: false, model: 'm-only' },
        turnMetrics: [{ ...rich.turnMetrics![0], ttftMs: undefined }],
        swarm: { status: 'idle', members: [{ name: 'solo', state: 'idle' }], observedAt: 1, nativeSessionId: 'native-1' },
      },
    }))
    assertTextIncludesAll(text(mounted.container), ['m-only', 'solo', 'idle'])
    // Occupancy with reconciled only (no postCompact, no model) and postCompact only.
    await mounted.update(h(Card, { evidence: { ...evidence, occupancy: { ...evidence.occupancy!, reconciled: true } } }))
    assertTextIncludesAll(text(mounted.container), ['Reconciled'])
    await mounted.update(h(Card, { evidence: { ...evidence, occupancy: { ...evidence.occupancy!, postCompact: true } } }))
    assertTextIncludesAll(text(mounted.container), ['Post-compact'])
    // Swarm with empty recentMessages array.
    await mounted.update(h(Card, { evidence: { ...evidence, swarm: { status: 'completed', members: [], recentMessages: [], observedAt: 1, nativeSessionId: 'native-1' } } }))
    assertTextIncludesAll(text(mounted.container), ['completed'])
    await mounted.unmount()
  })
})
