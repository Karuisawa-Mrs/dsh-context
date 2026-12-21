import { z } from 'zod'
import type { SessionEvent } from '@deepseek-ai/dsh-session'
import type { WiredProjection } from './projection'
import type {
  ContextNativeCommand,
  ContextNativeDispatch,
  ContextNativeEvidence,
  ContextNativeOccupancy,
  ContextNativePlan,
  ContextNativeStep,
  ContextNativeSubagent,
  ContextNativeTool,
} from '../shared/types'

export const NATIVE_OBSERVATION_RECORD_TYPE = 'plugin:dsh-plugin-antigravity/native-observation'
export const NATIVE_EVIDENCE_STATE_VERSION = 1

const MAX_TOOLS = 256
const MAX_SUBAGENTS = 128
const MAX_DISPATCHES = 32
const MAX_COMMANDS = 256
const MAX_STEPS = 100
const MAX_TEXT = 4000
const MAX_LABEL = 300

type Status = ContextNativeSubagent['status']
const SUBAGENT_STATUSES: readonly Status[] = ['running', 'done', 'failed', 'canceled', 'interrupted', 'unknown', 'inactive']
const TERMINAL_SUBAGENT = new Set<Status>(['done', 'failed', 'canceled', 'interrupted', 'unknown', 'inactive'])
const TERMINAL_TOOL = new Set(['completed', 'done', 'failed', 'cancelled', 'canceled', 'interrupted', 'unknown'])

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function textOf(value: unknown, max = MAX_LABEL): string | undefined {
  if (typeof value !== 'string') return undefined
  const trimmed = value.trim()
  if (!trimmed || trimmed.length > max) return undefined
  return trimmed
}

function nonNegative(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : undefined
}

function integer(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : undefined
}

export function emptyNativeEvidence(sessionId?: string): ContextNativeEvidence {
  return {
    v: 1,
    ...(sessionId ? { dshSessionId: sessionId } : {}),
    tools: [],
    subagents: [],
    dispatches: [],
    reset: { count: 0 },
  }
}

function clearNative(state: ContextNativeEvidence, bumpReset: boolean, reason: string, observedAt: number): ContextNativeEvidence {
  const tools = state.tools.map(tool => TERMINAL_TOOL.has(tool.status) ? tool : { ...tool, status: 'interrupted', finishedAt: observedAt, updatedAt: observedAt })
  const subagents = state.subagents.map(row => TERMINAL_SUBAGENT.has(row.status) ? row : { ...row, status: 'interrupted' as const, finishedAt: observedAt, updatedAt: observedAt })
  const plan = state.plan?.state === 'active' ? { ...state.plan, state: 'stale' as const, stale: true as const, updatedAt: observedAt } : state.plan
  return {
    v: 1,
    dshSessionId: state.dshSessionId,
    ...(state.nativeSessionId ? { nativeSessionId: state.nativeSessionId } : {}),
    runtimeEpoch: state.runtimeEpoch,
    lastObservedAt: observedAt,
    ...(plan ? { plan } : {}),
    tools,
    subagents,
    dispatches: state.dispatches,
    reset: {
      count: state.reset.count + (bumpReset ? 1 : 0),
      reason,
      observedAt,
    },
  }
}

function commandsOf(value: unknown): ContextNativeCommand[] | null {
  if (!Array.isArray(value)) return null
  if (value.length > MAX_COMMANDS) return null
  const seen = new Set<string>()
  const commands: ContextNativeCommand[] = []
  for (const item of value) {
    if (!isRecord(item)) return null
    const name = textOf(item.name, 128)
    const description = textOf(item.description, 2000)
    if (!name || !description || !/^[a-z][a-z0-9_-]*$/u.test(name) || seen.has(name)) return null
    seen.add(name)
    const argumentHint = textOf(item.argumentHint, 200)
    commands.push({ name, description, ...(argumentHint ? { argumentHint } : {}) })
  }
  return commands
}

function planSteps(value: unknown): ContextNativeStep[] | null {
  if (!Array.isArray(value) || value.length === 0 || value.length > MAX_STEPS) return null
  const steps: ContextNativeStep[] = []
  for (const item of value) {
    if (!isRecord(item)) return null
    const content = textOf(item.content, 2000)
    if (!content) return null
    const status = textOf(item.status, 64)
    const priority = typeof item.priority === 'string' ? textOf(item.priority, 64) : nonNegative(item.priority)
    steps.push({ content, ...(status ? { status } : {}), ...(priority !== undefined ? { priority } : {}) })
  }
  return steps
}

interface Provenance {
  dshSessionId: string
  nativeSessionId?: string
  runtimeEpoch: number
  generation: number | null
  receivedAt: number
}

function provenanceOf(value: unknown): Provenance | null {
  if (!isRecord(value)) return null
  const dshSessionId = textOf(value.dshSessionId, 256)
  const runtimeEpoch = integer(value.runtimeEpoch)
  const receivedAt = nonNegative(value.receivedAt)
  let generation: number | null = null
  if (value.generation !== null && value.generation !== undefined) {
    const parsed = integer(value.generation)
    if (parsed === undefined) return null
    generation = parsed
  }
  if (!dshSessionId || runtimeEpoch === undefined || receivedAt === undefined) return null
  if (value.nativeSessionId !== null && value.nativeSessionId !== undefined) {
    const nativeSessionId = textOf(value.nativeSessionId, 256)
    if (!nativeSessionId) return null
    return { dshSessionId, nativeSessionId, runtimeEpoch, generation, receivedAt }
  }
  return { dshSessionId, runtimeEpoch, generation, receivedAt }
}

function sessionPrefix(state: ContextNativeEvidence, provenance: Provenance): ContextNativeEvidence | null {
  if (state.dshSessionId && state.dshSessionId !== provenance.dshSessionId) return null
  let next = state
  if (!next.dshSessionId) next = { ...next, dshSessionId: provenance.dshSessionId }
  if (provenance.nativeSessionId && next.nativeSessionId && next.nativeSessionId !== provenance.nativeSessionId) {
    next = clearNative(next, false, 'native-session-changed', provenance.receivedAt)
  }
  if (provenance.nativeSessionId && !next.nativeSessionId) next = { ...next, nativeSessionId: provenance.nativeSessionId }
  return next
}

function observePlan(
  state: ContextNativeEvidence, data: Record<string, unknown>, nativeSessionId: string, observedAt: number,
): ContextNativeEvidence {
  const turn = integer(data.turn)
  const revision = integer(data.revision)
  const steps = planSteps(data.steps)
  const planState = data.state
  if (!turn || turn <= 0 || revision === undefined || !steps || !['active', 'completed', 'failed', 'cancelled'].includes(String(planState))) return state
  const current = state.plan
  if (current && current.state !== 'active' && current.state !== 'stale' && turn <= current.turn) return state
  if (current?.state === 'active' && (turn < current.turn || (turn === current.turn && revision <= current.revision))) return state
  const plan: ContextNativePlan = {
    turn, state: planState as ContextNativePlan['state'], revision, steps, updatedAt: observedAt, nativeSessionId,
  }
  return { ...state, plan }
}

function observeTool(
  state: ContextNativeEvidence, data: Record<string, unknown>, nativeSessionId: string, observedAt: number,
): ContextNativeEvidence {
  const raw = data.tool
  if (!isRecord(raw)) return state
  const id = textOf(raw.id, 256)
  const channel = raw.channel === 'native' || raw.channel === 'bridge' ? raw.channel : null
  const name = textOf(raw.tool, 160)
  const status = textOf(raw.status, 40)
  if (!id || !channel || !name || !status) return state
  const previous = state.tools.find(tool => tool.id === id && tool.channel === channel)
  const title = textOf(raw.title, 160) ?? previous?.title ?? name
  const kind = textOf(raw.kind, 160) ?? previous?.kind
  const startedAt = nonNegative(raw.startedAt) ?? previous?.startedAt ?? observedAt
  const finishedAt = nonNegative(raw.finishedAt) ?? (TERMINAL_TOOL.has(status) ? previous?.finishedAt ?? observedAt : undefined)
  const tool: ContextNativeTool = {
    id,
    channel,
    name,
    title,
    status,
    startedAt,
    updatedAt: observedAt,
    nativeSessionId,
    ...(kind ? { kind } : {}),
    ...(finishedAt !== undefined ? { finishedAt } : {}),
  }
  const index = state.tools.findIndex(item => item.id === id && item.channel === channel)
  if (index >= 0) {
    const old = state.tools[index]
    if (TERMINAL_TOOL.has(old.status)) return state
    if (old.status === status && old.title === title && old.name === name && old.kind === kind) return state
    const tools = [...state.tools]
    tools[index] = { ...tool, startedAt: old.startedAt }
    return { ...state, tools }
  }
  if (state.tools.length >= MAX_TOOLS) return state
  return { ...state, tools: [...state.tools, tool] }
}

function observeSubagents(
  state: ContextNativeEvidence, data: Record<string, unknown>, nativeSessionId: string, observedAt: number,
): ContextNativeEvidence {
  if (!Array.isArray(data.subagents) || data.subagents.length > MAX_SUBAGENTS) return state
  let changed = false
  const subagents = [...state.subagents]
  for (const raw of data.subagents) {
    if (!isRecord(raw)) continue
    const id = textOf(raw.id, 256)
    const status = textOf(raw.status, 40) as Status | undefined
    if (!id || !status || !SUBAGENT_STATUSES.includes(status)) continue
    const index = subagents.findIndex(row => row.id === id)
    const old = index >= 0 ? subagents[index] : null
    if (old && TERMINAL_SUBAGENT.has(old.status)) continue
    if (!old && subagents.length >= MAX_SUBAGENTS) continue
    const title = raw.title === undefined ? old?.title ?? 'Antigravity subagent' : textOf(raw.title, 500)
    const activityText = raw.activity === undefined ? undefined : textOf(raw.activity, 500)
    const summaryText = raw.summary === undefined ? undefined : textOf(raw.summary, MAX_TEXT)
    const parentId = raw.parentId === undefined ? old?.parentId : textOf(raw.parentId, 256)
    const badActivity = (raw.activity !== undefined && !activityText) || (raw.summary !== undefined && !summaryText)
    const badParent = raw.parentId !== undefined && !parentId
    if (!title || badActivity || badParent) continue
    const startedAt = nonNegative(raw.startedAt) ?? old?.startedAt ?? observedAt
    const updatedAt = nonNegative(raw.updatedAt) ?? observedAt
    const finishedAt = nonNegative(raw.finishedAt) ?? (TERMINAL_SUBAGENT.has(status) ? old?.finishedAt ?? observedAt : undefined)
    const row: ContextNativeSubagent = {
      id,
      title,
      status,
      startedAt,
      updatedAt,
      nativeSessionId,
      ...(activityText ? { activity: activityText } : {}),
      ...(summaryText ? { summary: summaryText } : {}),
      ...(parentId ? { parentId } : {}),
      ...(finishedAt !== undefined ? { finishedAt } : {}),
    }
    if (index >= 0) subagents[index] = row
    else subagents.push(row)
    changed = true
  }
  return changed ? { ...state, subagents } : state
}

export function applyNativeEvidence(state: ContextNativeEvidence, event: SessionEvent): ContextNativeEvidence {
  const rawEvent: unknown = event
  if (!isRecord(rawEvent) || rawEvent.type !== NATIVE_OBSERVATION_RECORD_TYPE) return state
  const data = rawEvent.data
  if (!isRecord(data) || data.v !== 1) return state
  const kind = data.kind
  if (typeof kind !== 'string') return state
  const provenance = provenanceOf(data.provenance)
  if (!provenance) return state
  const prefixed = sessionPrefix(state, provenance)
  if (!prefixed) return state
  const observedAt = provenance.receivedAt
  const base: ContextNativeEvidence = {
    ...prefixed,
    ...(provenance.nativeSessionId ? { nativeSessionId: provenance.nativeSessionId } : {}),
    runtimeEpoch: provenance.runtimeEpoch,
    lastObservedAt: observedAt,
  }
  const nativeSessionId = prefixed.nativeSessionId ?? ''
  switch (kind) {
    case 'reset': {
      const reason = textOf(data.reason, 160)
      if (!reason) return state
      return clearNative(base, true, reason, observedAt)
    }
    case 'title': {
      const title = textOf(data.title, 300)
      return title && title !== state.title ? { ...base, title } : state
    }
    case 'mode': {
      const mode = textOf(data.mode, 64)
      return mode && /^[a-z][a-z0-9-]*$/u.test(mode) && mode !== state.mode ? { ...base, mode } : state
    }
    case 'commands': {
      const revision = integer(data.revision)
      const commands = commandsOf(data.commands)
      if (revision === undefined || !commands) return state
      const current = state.commands
      if (current && current.runtimeEpoch === provenance.runtimeEpoch && revision <= current.revision) return state
      return { ...base, commands: { revision, runtimeEpoch: provenance.runtimeEpoch, items: commands } }
    }
    case 'occupancy': {
      const occupancy = data.occupancy
      if (!isRecord(occupancy)) return state
      const used = nonNegative(occupancy.used)
      const size = nonNegative(occupancy.size)
      if (!used || used <= 0 || !size || size <= 0 || !nativeSessionId) return state
      const next: ContextNativeOccupancy = { used, size, observedAt, nativeSessionId, generation: provenance.generation }
      return { ...base, occupancy: next }
    }
    case 'plan': {
      if (!nativeSessionId) return state
      const next = observePlan(base, data, nativeSessionId, observedAt)
      return next === base ? state : next
    }
    case 'tool': {
      if (!nativeSessionId) return state
      const next = observeTool(base, data, nativeSessionId, observedAt)
      return next === base ? state : next
    }
    case 'subagents': {
      if (!nativeSessionId) return state
      const next = observeSubagents(base, data, nativeSessionId, observedAt)
      return next === base ? state : next
    }
    case 'command-dispatched': {
      const command = textOf(data.command, 64)
      const commandId = textOf(data.commandId, 256)
      if (!command || !commandId || !nativeSessionId || !/^[a-z][a-z0-9_-]*$/u.test(command)) return state
      if (state.dispatches.some(entry => entry.commandId === commandId)) return state
      const entry: ContextNativeDispatch = { command, commandId, observedAt, nativeSessionId }
      const dispatches = [...state.dispatches, entry].slice(-MAX_DISPATCHES)
      return { ...base, dispatches }
    }
    default:
      return state
  }
}

const nonNegativeZ = z.number().nonnegative()
const optionalTimeZ = nonNegativeZ.optional()
const nativeCommandSchema = z.object({
  name: z.string(),
  description: z.string(),
  argumentHint: z.string().optional(),
}).strict()
const nativeStepSchema = z.object({
  content: z.string(),
  status: z.string().optional(),
  priority: z.union([z.string(), z.number()]).optional(),
}).strict()
const nativePlanSchema = z.object({
  turn: z.number().int().positive(),
  state: z.enum(['active', 'completed', 'failed', 'cancelled', 'stale']),
  revision: z.number().int().nonnegative(),
  steps: z.array(nativeStepSchema),
  updatedAt: nonNegativeZ,
  nativeSessionId: z.string(),
  stale: z.literal(true).optional(),
}).strict()
const nativeOccupancySchema = z.object({
  used: z.number().positive(),
  size: z.number().positive(),
  observedAt: nonNegativeZ,
  nativeSessionId: z.string(),
  generation: z.number().int().nonnegative().nullable(),
}).strict()
const nativeToolSchema = z.object({
  id: z.string(),
  channel: z.enum(['native', 'bridge']),
  name: z.string(),
  title: z.string(),
  kind: z.string().optional(),
  status: z.string(),
  startedAt: optionalTimeZ,
  finishedAt: optionalTimeZ,
  updatedAt: nonNegativeZ,
  nativeSessionId: z.string(),
}).strict()
const nativeSubagentSchema = z.object({
  id: z.string(),
  title: z.string(),
  status: z.enum(['running', 'done', 'failed', 'canceled', 'interrupted', 'unknown', 'inactive']),
  activity: z.string().optional(),
  summary: z.string().optional(),
  parentId: z.string().optional(),
  startedAt: optionalTimeZ,
  updatedAt: optionalTimeZ,
  finishedAt: optionalTimeZ,
  nativeSessionId: z.string(),
}).strict()
const nativeDispatchSchema = z.object({
  command: z.string(),
  commandId: z.string(),
  observedAt: nonNegativeZ,
  nativeSessionId: z.string(),
}).strict()
const nativeCommandsSchema = z.object({
  revision: z.number().int().nonnegative(),
  runtimeEpoch: z.number().int().nonnegative(),
  items: z.array(nativeCommandSchema),
}).strict()
const nativeResetSchema = z.object({
  count: z.number().int().nonnegative(),
  reason: z.string().optional(),
  observedAt: optionalTimeZ,
}).strict()
export const contextNativeSchema = z.object({
  v: z.literal(1),
  dshSessionId: z.string().optional(),
  nativeSessionId: z.string().optional(),
  runtimeEpoch: z.number().int().nonnegative().optional(),
  lastObservedAt: optionalTimeZ,
  title: z.string().optional(),
  mode: z.string().optional(),
  commands: nativeCommandsSchema.optional(),
  occupancy: nativeOccupancySchema.optional(),
  plan: nativePlanSchema.optional(),
  tools: z.array(nativeToolSchema),
  subagents: z.array(nativeSubagentSchema),
  dispatches: z.array(nativeDispatchSchema),
  reset: nativeResetSchema,
}).strict() as unknown as z.ZodType<ContextNativeEvidence>

export function createContextNativeEvidenceDefinition(): WiredProjection<'contextNative', ContextNativeEvidence> {
  return {
    key: 'contextNative',
    stateVersion: NATIVE_EVIDENCE_STATE_VERSION,
    stateSchema: contextNativeSchema,
    init: header => emptyNativeEvidence(header?.id),
    apply: applyNativeEvidence,
    wire: {
      viewSchema: contextNativeSchema,
      view: state => state,
      summary: false,
    },
  }
}
