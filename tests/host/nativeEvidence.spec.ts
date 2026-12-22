import assert from 'node:assert/strict'
import { describe, test } from 'vitest'
import type { SessionEvent } from '@deepseek-ai/dsh-session'
import {
  applyNativeEvidence,
  contextNativeSchema,
  createContextNativeEvidenceDefinition,
  emptyNativeEvidence,
  NATIVE_EVIDENCE_STATE_VERSION,
  NATIVE_OBSERVATION_RECORD_TYPE,
} from '../../src/host/nativeEvidence'
import type { ContextNativeEvidence } from '../../src/shared/types'

const BASE_TIME = 1_760_000_000_000

function provenance(overrides: Record<string, unknown> = {}) {
  return { dshSessionId: 'dsh-1', nativeSessionId: 'native-1', runtimeEpoch: 1, generation: 7, receivedAt: BASE_TIME, ...overrides }
}

function observation(kind: string, payload: Record<string, unknown> = {}, proof: Record<string, unknown> = {}, time = BASE_TIME): SessionEvent {
  return { type: NATIVE_OBSERVATION_RECORD_TYPE, seq: 1, time, data: { v: 1, kind, observedAt: time, provenance: provenance({ receivedAt: time, ...proof }), ...payload } } as never
}

function fold(events: SessionEvent[], state: ContextNativeEvidence = emptyNativeEvidence('dsh-1')): ContextNativeEvidence {
  let next = state
  for (const event of events) next = applyNativeEvidence(next, event)
  return next
}

function baseEvents(): SessionEvent[] {
  return [
    observation('title', { title: 'Native plan session' }),
    observation('mode', { mode: 'plan' }),
    observation('commands', { revision: 1, commands: [{ name: 'review', description: 'Review the change', argumentHint: '<path>' }, { name: 'plan', description: 'Native plan' }] }),
    observation('occupancy', { occupancy: { used: 6400, size: 200000 } }),
    observation('plan', { turn: 2, state: 'active', revision: 1, steps: [{ content: 'Inspect', status: 'completed' }, { content: 'Implement', priority: 'high' }] }),
    observation('tool', { tool: { id: 'call-native-1', channel: 'native', tool: 'read_file', title: 'Read file', kind: 'read', status: 'running', startedAt: BASE_TIME } }),
    observation('tool', { tool: { id: 'call-bridge-1', channel: 'bridge', tool: 'dsh_search', title: 'dsh_search', kind: 'dsh', status: 'running', startedAt: BASE_TIME } }),
    observation('subagents', { subagents: [{ id: 'child-1', source: 'acp', title: 'research', status: 'running', startedAt: BASE_TIME }] }),
    observation('command-dispatched', { command: 'review', commandId: 'command-1' }),
  ]
}

describe('contextNative evidence projection', () => {
  test('contract, zod schemas, stable view reference and plain JSON state', () => {
    const def = createContextNativeEvidenceDefinition()
    assert.equal(def.key, 'contextNative')
    assert.equal(def.stateVersion, NATIVE_EVIDENCE_STATE_VERSION)
    assert.equal(def.wire.summary, false)
    const initial = def.init({ id: 'dsh-1' })
    assert.deepEqual(initial, { v: 1, dshSessionId: 'dsh-1', tools: [], subagents: [], dispatches: [], reset: { count: 0 } })
    assert.equal(def.stateSchema.safeParse(initial).success, true)
    const state = fold(baseEvents(), initial)
    assert.equal(def.stateSchema.safeParse(state).success, true)
    assert.equal(def.wire.viewSchema.safeParse(state).success, true)
    assert.equal(def.wire.view(state), state)
    assert.deepEqual(JSON.parse(JSON.stringify(state)), state)
    const irrelevant = { type: 'assistant/message', seq: 99, time: BASE_TIME + 1, data: { usage: { inputTokens: 12, outputTokens: 3 } } } as never
    assert.equal(def.apply(state, irrelevant), state)
  })

  test('native catalog, title, mode, actual occupancy, plan, tools and subagents remain separate from DSH metering and plans', () => {
    const state = fold(baseEvents())
    assert.equal(state.title, 'Native plan session')
    assert.equal(state.mode, 'plan')
    assert.deepEqual(state.commands?.items.map(item => item.name), ['review', 'plan'])
    assert.deepEqual(state.occupancy, { used: 6400, size: 200000, observedAt: BASE_TIME, nativeSessionId: 'native-1', generation: 7 })
    assert.equal(state.plan?.state, 'active')
    assert.equal(state.plan?.nativeSessionId, 'native-1')
    assert.deepEqual(state.tools.map(tool => [tool.id, tool.channel]), [['call-native-1', 'native'], ['call-bridge-1', 'bridge']])
    assert.equal(state.tools[0]?.name, 'read_file')
    assert.equal(state.subagents[0]?.status, 'running')
    assert.deepEqual(state.dispatches.map(item => [item.command, item.commandId, item.nativeSessionId]), [['review', 'command-1', 'native-1']])
    assert.equal('usage' in state, false)
    assert.equal('cost' in state, false)
    assert.equal('tokens' in state, false)
    assert.equal('dsPlan' in state, false)
    assert.equal('fleet' in state, false)

    const dshPlan = { type: 'plan/mode', seq: 2, time: BASE_TIME + 1, data: { active: true } } as never
    const dshTodo = { type: 'tool/call', seq: 3, time: BASE_TIME + 2, data: { name: 'todo_write', input: { todos: [{ content: 'DSH item', status: 'pending' }] } } } as never
    assert.equal(applyNativeEvidence(state, dshPlan), state)
    assert.equal(applyNativeEvidence(state, dshTodo), state)
    assert.deepEqual(applyNativeEvidence(state, dshPlan).plan, state.plan)

    const legacy = [
      { type: 'plugin:dsh-plugin-antigravity/context-usage', data: { v: 1, turn: 2, state: 'completed', usage: { inputTokens: 500, outputTokens: 100 } } },
      { type: 'plugin:dsh-plugin-antigravity/native-plan', data: { v: 1, turn: 2, state: 'completed', revision: 9, steps: [] } },
      { type: 'plugin:dsh-plugin-antigravity/activity', data: { id: 'call-native-1', status: 'completed' } },
    ]
    for (const event of legacy) assert.equal(applyNativeEvidence(state, { ...event, seq: 4, time: BASE_TIME + 3 } as never), state)
  })

  test('tools, reports and plans converge monotonically and terminal evidence cannot be overwritten', () => {
    const started = fold(baseEvents())
    const updated = fold([
      observation('tool', { tool: { id: 'call-native-1', channel: 'native', tool: 'read_file', title: 'Read file', status: 'completed', startedAt: BASE_TIME, finishedAt: BASE_TIME + 10 } }, {}, BASE_TIME + 10),
      observation('subagents', { subagents: [{ id: 'child-1', source: 'acp', title: 'research', status: 'done', summary: 'Final report.', startedAt: BASE_TIME, finishedAt: BASE_TIME + 12 }] }, {}, BASE_TIME + 12),
      observation('plan', { turn: 2, state: 'completed', revision: 2, steps: [{ content: 'Inspect', status: 'completed' }, { content: 'Implement', status: 'completed' }] }, {}, BASE_TIME + 13),
      observation('command-dispatched', { command: 'review', commandId: 'command-1' }, {}, BASE_TIME + 14),
      observation('mode', { mode: 'plan' }, {}, BASE_TIME + 15),
    ], started)
    assert.equal(updated.tools[0]?.status, 'completed')
    assert.equal(updated.tools[0]?.finishedAt, BASE_TIME + 10)
    assert.equal(updated.tools[1]?.status, 'running')
    assert.equal(updated.subagents[0]?.status, 'done')
    assert.equal(updated.subagents[0]?.summary, 'Final report.')
    assert.equal(updated.plan?.state, 'completed')
    assert.equal(updated.plan?.revision, 2)
    assert.equal(updated.dispatches.length, 1)
    assert.equal(updated.mode, 'plan')

    const stale = fold([
      observation('tool', { tool: { id: 'call-native-1', channel: 'native', tool: 'read_file', title: 'Read file', status: 'running' } }, {}, BASE_TIME + 20),
      observation('subagents', { subagents: [{ id: 'child-1', source: 'acp', title: 'research', status: 'running' }] }, {}, BASE_TIME + 21),
      observation('plan', { turn: 2, state: 'active', revision: 3, steps: [{ content: 'Late' }] }, {}, BASE_TIME + 22),
      observation('plan', { turn: 1, state: 'active', revision: 1, steps: [{ content: 'Older turn' }] }, {}, BASE_TIME + 23),
      observation('commands', { revision: 1, commands: [{ name: 'old', description: 'Old catalog' }] }, {}, BASE_TIME + 24),
      observation('commands', { revision: 2, commands: [{ name: 'new', description: 'New catalog' }] }, {}, BASE_TIME + 25),
      observation('commands', { revision: 1, commands: [{ name: 'stale', description: 'Stale catalog' }] }, {}, BASE_TIME + 26),
    ], updated)
    assert.equal(stale.tools[0]?.status, 'completed')
    assert.equal(stale.subagents[0]?.status, 'done')
    assert.equal(stale.plan?.state, 'completed')
    assert.equal(stale.plan?.turn, 2)
    assert.deepEqual(stale.commands?.items.map(item => item.name), ['new'])
    assert.equal(stale.commands?.revision, 2)

    const nextTurn = fold([observation('plan', { turn: 3, state: 'active', revision: 1, steps: [{ content: 'Next turn' }] }, {}, BASE_TIME + 30)], stale)
    assert.equal(nextTurn.plan?.turn, 3)
    assert.equal(nextTurn.plan?.state, 'active')
  })

  test('process loss closes running work as interrupted and clears volatile catalog, mode and occupancy without touching DSH billing', () => {
    const active = fold(baseEvents())
    const reset = observation('reset', { reason: 'process-lost' }, { nativeSessionId: null, generation: null }, BASE_TIME + 100)
    const after = applyNativeEvidence(active, reset)
    assert.equal(after.reset?.count, 1)
    assert.equal(after.reset?.reason, 'process-lost')
    assert.equal(after.reset?.observedAt, BASE_TIME + 100)
    assert.equal(after.title, undefined)
    assert.equal(after.mode, undefined)
    assert.equal(after.commands, undefined)
    assert.equal(after.occupancy, undefined)
    assert.equal(after.tools.find(tool => tool.id === 'call-native-1')?.status, 'interrupted')
    assert.equal(after.tools.find(tool => tool.id === 'call-bridge-1')?.status, 'interrupted')
    assert.equal(after.tools.find(tool => tool.id === 'call-native-1')?.finishedAt, BASE_TIME + 100)
    assert.equal(after.subagents[0]?.status, 'interrupted')
    assert.equal(after.plan?.state, 'stale')
    assert.equal(after.plan?.stale, true)
    assert.deepEqual(after.dispatches, active.dispatches)

    const resumed = fold([
      observation('occupancy', { occupancy: { used: 1024, size: 200000 } }, {}, BASE_TIME + 200),
      observation('plan', { turn: 1, state: 'active', revision: 1, steps: [{ content: 'New native generation plan' }] }, { runtimeEpoch: 2, generation: 9 }, BASE_TIME + 201),
      observation('subagents', { subagents: [{ id: 'child-2', source: 'acp', title: 'review', status: 'running' }] }, { runtimeEpoch: 2, generation: 9 }, BASE_TIME + 202),
      observation('reset', { reason: 'native-session-replaced' }, { nativeSessionId: 'native-2', runtimeEpoch: 3, generation: null }, BASE_TIME + 300),
    ], after)
    assert.equal(resumed.reset?.count, 2)
    assert.equal(resumed.reset?.reason, 'native-session-replaced')
    assert.equal(resumed.nativeSessionId, 'native-2')
    assert.equal(resumed.occupancy, undefined)
    assert.equal(resumed.plan?.state, 'stale')
    assert.equal(resumed.tools.length, 2)
    assert.equal(resumed.tools.every(tool => tool.status === 'interrupted'), true)
    assert.equal(resumed.subagents.find(row => row.id === 'child-2')?.status, 'interrupted')
    assert.equal(contextNativeSchema.safeParse(resumed).success, true)

    const nextSession = fold([
      observation('title', { title: 'Other native session' }, { nativeSessionId: 'native-3', runtimeEpoch: 4, generation: null }, BASE_TIME + 400),
      observation('occupancy', { occupancy: { used: 100, size: 500 } }, { nativeSessionId: 'native-3', runtimeEpoch: 4, generation: 2 }, BASE_TIME + 401),
    ], resumed)
    assert.equal(nextSession.nativeSessionId, 'native-3')
    assert.equal(nextSession.title, 'Other native session')
    assert.equal(nextSession.tools.length, 2)
    assert.equal(nextSession.subagents.length, 2)
    assert.equal(nextSession.occupancy?.nativeSessionId, 'native-3')
    assert.equal(nextSession.reset?.count, 2)
  })

  test('fork, cold replay and cached state continue identically from the serialized projection', () => {
    const events = baseEvents()
    const live = fold(events)
    const cold = fold(events)
    assert.deepEqual(live, cold)
    const cached = contextNativeSchema.parse(JSON.parse(JSON.stringify(live)))
    const continuation = [
      observation('occupancy', { occupancy: { used: 8192, size: 200000 } }, {}, BASE_TIME + 5),
      observation('title', { title: 'Renamed natively' }, {}, BASE_TIME + 6),
      observation('plan', { turn: 3, state: 'active', revision: 1, steps: [{ content: 'Next turn' }] }, {}, BASE_TIME + 7),
    ]
    assert.deepEqual(fold(continuation, cached), fold([...events, ...continuation]))
    assert.equal(contextNativeSchema.safeParse(applyNativeEvidence(cached, observation('mode', { mode: 'auto' }))).success, true)
  })

  test('truncated, malformed, future and foreign-session evidence leaves the previous state untouched', () => {
    const state = fold(baseEvents())
    const badEvents = [
      { type: NATIVE_OBSERVATION_RECORD_TYPE, data: { v: 1, kind: 'title', title: 'x' } },
      { type: NATIVE_OBSERVATION_RECORD_TYPE, data: { v: 2, kind: 'mode', mode: 'auto', provenance: provenance() } },
      { type: NATIVE_OBSERVATION_RECORD_TYPE, data: { v: 1, kind: 'future-kind', provenance: provenance() } },
      observation('title', { title: 'Wrong session' }, { dshSessionId: 'dsh-other' }),
      observation('mode', { mode: 'NOT A MODE' }),
      observation('commands', { revision: 5, commands: [{ name: 'Bad Name', description: 'x' }] }),
      observation('commands', { revision: 5, commands: [{ name: 'empty-description', description: '' }] }),
      observation('commands', { revision: 5, commands: Array.from({ length: 257 }, (_, index) => ({ name: `c${index}`, description: 'd' })) }),
      observation('occupancy', { occupancy: { used: 0, size: 200000 } }),
      observation('occupancy', { occupancy: { used: -1, size: 200000 } }),
      observation('plan', { turn: 9, state: 'active', revision: 1, steps: [] }),
      observation('plan', { turn: 9, state: 'mystery', revision: 1, steps: [{ content: 'x' }] }),
      observation('plan', { turn: 9, state: 'active', revision: 1, steps: [{ content: '' }] }),
      observation('tool', { tool: { id: 'x', channel: 'unknown', tool: 'read', status: 'running' } }),
      observation('tool', { tool: { id: '', channel: 'native', tool: 'read', status: 'running' } }),
      observation('subagents', { subagents: [{ id: 'x', source: 'acp', status: 'invented' }] }),
      observation('subagents', { subagents: [{ id: 'x', source: 'acp', status: 'running', summary: 'x'.repeat(4001) }] }),
      observation('subagents', { subagents: 'not-an-array' }),
      observation('command-dispatched', { command: 'Bad Command', commandId: 'x' }),
      observation('reset', {}),
      { type: NATIVE_OBSERVATION_RECORD_TYPE, seq: 9, time: BASE_TIME, data: null },
    ]
    for (const event of badEvents) assert.equal(applyNativeEvidence(state, event as never), state, JSON.stringify(event).slice(0, 180))
    assert.equal(contextNativeSchema.safeParse(state).success, true)
  })

  test('malformed metadata, payloads and missing native ids fail closed', () => {
    const state = fold(baseEvents())
    const invalidProof = [
      observation('title', { title: 'x' }, { runtimeEpoch: '1' }),
      observation('title', { title: 'x' }, { runtimeEpoch: -1 }),
      observation('title', { title: 'x' }, { generation: 1.5 }),
      observation('title', { title: 'x' }, { dshSessionId: '' }),
      observation('title', { title: 'x' }, { runtimeEpoch: undefined }),
      observation('title', { title: 'x' }, { receivedAt: undefined }),
      observation('title', { title: 'x' }, { nativeSessionId: '   ' }),
    ]
    for (const event of invalidProof) assert.equal(applyNativeEvidence(state, event), state)
    const nonStringKind = {
      type: NATIVE_OBSERVATION_RECORD_TYPE, seq: 1, time: BASE_TIME, data: { v: 1, kind: 42, provenance: provenance() },
    } as never
    const malformed = [
      observation('commands', { revision: 5, commands: 'bad' }),
      observation('commands', { revision: 5, commands: [null] }),
      observation('plan', { turn: -1, state: 'active', revision: 1, steps: [{ content: 'x' }] }),
      observation('plan', { turn: 9, state: 'active', revision: 1, steps: [null] }),
      observation('title', { title: '' }),
      observation('tool', { tool: 'bad' }),
      observation('occupancy', { occupancy: 'bad' }),
      observation('subagents', { subagents: [null] }),
    ]
    for (const event of malformed) assert.equal(applyNativeEvidence(state, event), state)
    assert.equal(applyNativeEvidence(state, nonStringKind), state)

    const fresh = emptyNativeEvidence()
    assert.equal(fresh.dshSessionId, undefined)
    const anonymous = { nativeSessionId: null, generation: null }
    const orphaned = [
      observation('occupancy', { occupancy: { used: 10, size: 20 } }, anonymous),
      observation('plan', { turn: 1, state: 'active', revision: 1, steps: [{ content: 'x' }] }, anonymous),
      observation('tool', { tool: { id: 'x', channel: 'native', tool: 'read', status: 'running' } }, anonymous),
      observation('subagents', { subagents: [{ id: 'x', source: 'acp', status: 'running' }] }, anonymous),
      observation('command-dispatched', { command: 'review', commandId: 'no-session' }, anonymous),
    ]
    for (const event of orphaned) assert.equal(applyNativeEvidence(fresh, event), fresh)
    const cleared = applyNativeEvidence(fresh, observation('reset', { reason: 'fresh' }, anonymous))
    assert.equal(cleared.nativeSessionId, undefined)
    assert.equal(cleared.reset.reason, 'fresh')
    const initialized = applyNativeEvidence(fresh, observation('title', { title: 'First evidence' }))
    assert.equal(initialized.dshSessionId, 'dsh-1')
    assert.equal(initialized.nativeSessionId, 'native-1')
    assert.equal(initialized.title, 'First evidence')
  })

  test('focused updates cover fallback timestamps, terminal stickiness, capacity limits and inherited fields', () => {
    const started = fold(baseEvents())
    const nativeTool = (patch: Record<string, unknown>, time = BASE_TIME + 1) => observation('tool', {
      tool: { id: 'call-native-1', channel: 'native', tool: 'read_file', title: 'Read file', kind: 'read', status: 'running', ...patch },
    }, {}, time)
    const same = applyNativeEvidence(started, nativeTool({}))
    assert.equal(same, started)
    const retitled = applyNativeEvidence(started, nativeTool({ title: 'Updated read' }))
    assert.equal(retitled.tools[0]?.title, 'Updated read')
    assert.equal(retitled.tools[0]?.startedAt, BASE_TIME)
    const renamed = applyNativeEvidence(started, nativeTool({ tool: 'other_tool' }))
    assert.equal(renamed.tools[0]?.name, 'other_tool')
    const rekind = applyNativeEvidence(started, nativeTool({ tool: 'other_tool', kind: 'write' }))
    assert.equal(rekind.tools[0]?.kind, 'write')
    const completed = applyNativeEvidence(started, nativeTool({ status: 'completed' }, BASE_TIME + 10))
    assert.equal(completed.tools[0]?.finishedAt, BASE_TIME + 10)
    const lateTerminal = applyNativeEvidence(completed, nativeTool({ status: 'completed' }, BASE_TIME + 11))
    assert.equal(lateTerminal, completed)
    const minimal = applyNativeEvidence(started, observation('tool', {
      tool: { id: 'call-minimal', channel: 'native', tool: 'read_file', status: 'running' },
    }, {}, BASE_TIME + 20))
    const minimalTool = minimal.tools.find(tool => tool.id === 'call-minimal')
    assert.equal(minimalTool?.title, 'read_file')
    assert.equal(minimalTool?.startedAt, BASE_TIME + 20)
    assert.equal(minimalTool?.kind, undefined)
    assert.equal(minimalTool?.finishedAt, undefined)

    let manyTools = emptyNativeEvidence('dsh-1')
    for (let index = 0; index < 256; index += 1) {
      manyTools = applyNativeEvidence(manyTools, observation('tool', {
        tool: { id: `t${index}`, channel: 'native', tool: 'read', status: 'running' },
      }))
    }
    assert.equal(manyTools.tools.length, 256)
    const overflowTool = observation('tool', { tool: { id: 't256', channel: 'native', tool: 'read', status: 'running' } })
    assert.equal(applyNativeEvidence(manyTools, overflowTool), manyTools)

    let manyAgents = emptyNativeEvidence('dsh-1')
    manyAgents = applyNativeEvidence(manyAgents, observation('subagents', {
      subagents: Array.from({ length: 128 }, (_, index) => ({ id: `child-${index}`, source: 'acp', status: 'running' })),
    }))
    assert.equal(manyAgents.subagents.length, 128)
    const overflowAgent = observation('subagents', { subagents: [{ id: 'overflow', source: 'acp', status: 'running' }] })
    assert.equal(applyNativeEvidence(manyAgents, overflowAgent), manyAgents)

    const child = (patch: Record<string, unknown>, time = BASE_TIME + 30) => observation('subagents', {
      subagents: [{ id: 'child-1', source: 'acp', title: 'research', status: 'running', ...patch }],
    }, {}, time)
    const progress = applyNativeEvidence(started, child({ activity: 'reading files', summary: 'Partial summary' }))
    assert.equal(progress.subagents[0]?.activity, 'reading files')
    assert.equal(progress.subagents[0]?.summary, 'Partial summary')
    assert.equal(applyNativeEvidence(progress, child({ activity: '' })), progress)
    assert.equal(applyNativeEvidence(progress, child({ summary: '' })), progress)
    assert.equal(applyNativeEvidence(progress, child({ parentId: '   ' })), progress)
    const parented = applyNativeEvidence(progress, child({ parentId: 'parent-1' }))
    assert.equal(parented.subagents[0]?.parentId, 'parent-1')
    const inherited = applyNativeEvidence(parented, child({ activity: 'still reading' }))
    assert.equal(inherited.subagents[0]?.parentId, 'parent-1')
    assert.equal(inherited.subagents[0]?.activity, 'still reading')
    const childDone = applyNativeEvidence(inherited, child({ status: 'done' }, BASE_TIME + 40))
    assert.equal(childDone.subagents[0]?.status, 'done')
    assert.equal(childDone.subagents[0]?.finishedAt, BASE_TIME + 40)
    assert.equal(applyNativeEvidence(childDone, child({ status: 'done' }, BASE_TIME + 41)), childDone)

    const nextTurnPlan = applyNativeEvidence(started, observation('plan', {
      turn: 2, state: 'active', revision: 2, steps: [{ content: 'More detail', status: 'in_progress' }],
    }, {}, BASE_TIME + 50))
    assert.equal(nextTurnPlan.plan?.revision, 2)
    assert.equal(nextTurnPlan.plan?.steps[0]?.content, 'More detail')
    const activePlan = nextTurnPlan
    const staleRevision = observation('plan', { turn: 2, state: 'active', revision: 1, steps: [{ content: 'Old' }] })
    assert.equal(applyNativeEvidence(activePlan, staleRevision), activePlan)
    const staleTurn = observation('plan', { turn: 1, state: 'active', revision: 9, steps: [{ content: 'Older' }] })
    assert.equal(applyNativeEvidence(activePlan, staleTurn), activePlan)
  })

  test('enriched tool, occupancy, subagent, turn-metrics, compaction and swarm fields fold cleanly with strict validation', () => {
    const rich = fold([
      observation('occupancy', { occupancy: { used: 4200, size: 200000, reconciled: true, postCompact: true, model: 'claude-opus-5-5' } }),
      observation('tool', {
        tool: {
          id: 't-file', channel: 'native', tool: 'read_file', title: 'Read', status: 'running',
          serverName: 'dsh-tools', error: 'warn', fileOp: { action: 'read', path: 'src/a.ts', lines: 12 },
          command: { cmd: 'npm test', cwd: 'repo', exitCode: 0, isDaemon: false },
        },
      }),
      observation('tool', { tool: { id: 't-min', channel: 'native', tool: 'write_file', title: 'Write', status: 'running', fileOp: { action: 'write', path: 'src/b.ts' }, command: { cmd: 'ls' } } }),
      observation('tool', { tool: { id: 't-bad', channel: 'native', tool: 'x', title: 'Bad', status: 'running', fileOp: { action: 'bogus', path: 'x' }, command: { cmd: '' } } }),
      observation('subagents', { subagents: [{ id: 's-reg', source: 'registry', title: 'Worker', status: 'running', role: 'reviewer', model: 'gemini-4-neon' }] }),
      observation('turn-metrics', { turn: 1, durationMs: 1500, ttftMs: 200, toolMs: 400, nativeToolCount: 1, bridgeToolCount: 2, outcome: 'completed', model: 'gemini-4-neon', effort: 'high' }),
      observation('turn-metrics', { turn: 2, durationMs: 500, nativeToolCount: 0, bridgeToolCount: 0, outcome: 'failed' }),
      observation('compaction', { preTokens: 90000, postTokens: 4200, summaryTokens: 1200, size: 200000, trigger: 'manual' }),
      observation('compaction', { postTokens: 3000, trigger: 'auto', size: 0 }),
      observation('swarm', {
        title: 'Refactor', status: 'active',
        members: [{ name: 'w1', state: 'working', role: 'coder', model: 'gemini-4-neon' }, { name: 'w2', state: 'idle' }],
        recentMessages: [{ from: 'w1', text: 'Started', at: BASE_TIME }, { from: 'w2', text: 'Ready' }],
      }),
    ])
    assert.equal(contextNativeSchema.safeParse(rich).success, true)
    assert.equal(rich.occupancy?.reconciled, true)
    assert.equal(rich.occupancy?.postCompact, true)
    assert.equal(rich.occupancy?.model, 'claude-opus-5-5')
    const fileTool = rich.tools.find(t => t.id === 't-file')
    assert.deepEqual(fileTool?.fileOp, { action: 'read', path: 'src/a.ts', lines: 12 })
    assert.deepEqual(fileTool?.command, { cmd: 'npm test', cwd: 'repo', exitCode: 0, isDaemon: false })
    assert.equal(fileTool?.serverName, 'dsh-tools')
    assert.equal(fileTool?.error, 'warn')
    // Duplicate same enriched tool update is a no-op reference equality.
    const dup = applyNativeEvidence(rich, observation('tool', {
      tool: {
        id: 't-file', channel: 'native', tool: 'read_file', title: 'Read', status: 'running',
        serverName: 'dsh-tools', error: 'warn', fileOp: { action: 'read', path: 'src/a.ts', lines: 12 },
        command: { cmd: 'npm test', cwd: 'repo', exitCode: 0, isDaemon: false },
      },
    }))
    assert.equal(dup, rich)
    assert.equal(rich.tools.find(t => t.id === 't-bad')?.fileOp, undefined)
    assert.equal(rich.tools.find(t => t.id === 't-bad')?.command, undefined)
    assert.equal(rich.subagents.find(s => s.id === 's-reg')?.source, 'registry')
    assert.equal(rich.subagents.find(s => s.id === 's-reg')?.role, 'reviewer')
    assert.equal(rich.subagents.find(s => s.id === 's-reg')?.model, 'gemini-4-neon')
    // Subagent without source omits it; updating a sourced subagent without source keeps old.source.
    const noSource = applyNativeEvidence(rich, observation('subagents', {
      subagents: [
        { id: 's-none', title: 'Plain', status: 'running' },
        { id: 's-reg', title: 'Worker', status: 'running' },
      ],
    }))
    assert.equal(noSource.subagents.find(s => s.id === 's-none')?.source, undefined)
    assert.equal(noSource.subagents.find(s => s.id === 's-reg')?.source, 'registry')
    assert.equal(rich.turnMetrics?.length, 2)
    assert.equal(rich.turnMetrics?.[0]?.ttftMs, 200)
    assert.equal(rich.turnMetrics?.[1]?.ttftMs, undefined)
    assert.equal(rich.compactions?.length, 2)
    assert.equal(rich.compactions?.[0]?.preTokens, 90000)
    assert.equal(rich.compactions?.[1]?.size, undefined)
    assert.equal(rich.swarm?.status, 'active')
    assert.equal(rich.swarm?.members.length, 2)
    assert.equal(rich.swarm?.recentMessages?.length, 2)

    // Minimal swarm without title/recentMessages, plus reset marking swarm idle.
    const minSwarm = applyNativeEvidence(rich, observation('swarm', { status: 'completed', members: [{ name: 'w1', state: 'done' }] }))
    assert.equal(minSwarm.swarm?.title, undefined)
    assert.equal(minSwarm.swarm?.recentMessages, undefined)
    const afterReset = applyNativeEvidence(minSwarm, observation('reset', { reason: 'lost' }, { nativeSessionId: null, generation: null }))
    assert.equal(afterReset.swarm?.status, 'idle')
    assert.equal(afterReset.turnMetrics?.length, 2)
    assert.equal(afterReset.compactions?.length, 2)

    // Invalid payloads leave state untouched.
    for (const bad of [
      observation('turn-metrics', { turn: 0, durationMs: 1, nativeToolCount: 0, bridgeToolCount: 0, outcome: 'completed' }),
      observation('compaction', { postTokens: -1, trigger: 'manual' }),
      observation('swarm', { status: 'bogus', members: [] }),
      observation('swarm', { status: 'active', members: [null] }),
      observation('swarm', { status: 'active', members: [{ name: '', state: 'idle' }] }),
      observation('swarm', { status: 'active', members: [], recentMessages: [null] }),
      observation('swarm', { status: 'active', members: [], recentMessages: [{ from: '', text: 'x' }] }),
    ]) {
      assert.equal(applyNativeEvidence(rich, bad), rich)
    }
    const freshEmpty = emptyNativeEvidence()
    const anonymous = { nativeSessionId: null, generation: null }
    for (const orphaned of [
      observation('turn-metrics', { turn: 1, durationMs: 1, nativeToolCount: 0, bridgeToolCount: 0, outcome: 'completed' }, anonymous),
      observation('compaction', { postTokens: 1, trigger: 'manual' }, anonymous),
      observation('swarm', { status: 'active', members: [] }, anonymous),
    ]) {
      assert.equal(applyNativeEvidence(freshEmpty, orphaned), freshEmpty)
    }
    // Invalid optional sub-objects in tool/fileOp/command return undefined cleanly.
    const badSub = applyNativeEvidence(emptyNativeEvidence('dsh-1'), observation('tool', {
      tool: { id: 'sub', channel: 'native', tool: 'x', title: 'X', status: 'running', fileOp: 'bad', command: 42 },
    }))
    assert.equal(badSub.tools[0]?.fileOp, undefined)
    assert.equal(badSub.tools[0]?.command, undefined)
  })
})
