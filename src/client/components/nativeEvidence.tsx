import type { ReactElement, ReactNode } from 'react'
import type { ContextNativeEvidence } from '../../shared/types'
import { formatNativeDuration, hasNativeEvidence, nativeExecutedCommands, nativeFileOps, nativeOccupancyPercent } from '../nativeEvidence'
import { IconFlatList } from '../primitives'
import type { ViewKit } from '../viewkit'

const STATUS_KEYS: Readonly<Record<string, string>> = {
  running: 'native.status.running',
  active: 'native.status.active',
  completed: 'native.status.completed',
  done: 'native.status.done',
  failed: 'native.status.failed',
  cancelled: 'native.status.cancelled',
  canceled: 'native.status.canceled',
  interrupted: 'native.status.interrupted',
  pending: 'native.status.pending',
  stale: 'native.status.stale',
  idle: 'native.status.idle',
  unknown: 'native.status.unknown',
  inactive: 'native.status.inactive',
}

const TRIGGER_KEYS = {
  manual: 'native.trigger.manual',
  auto: 'native.trigger.auto',
} as const

function statusClass(status: string): string {
  if (status === 'running' || status === 'active') return 'lc-native-status lc-native-running'
  if (status === 'done' || status === 'completed') return 'lc-native-status lc-native-done'
  if (status === 'failed' || status === 'cancelled' || status === 'canceled' || status === 'interrupted') return 'lc-native-status lc-native-bad'
  return 'lc-native-status'
}

export function makeNativeEvidenceCard(kit: ViewKit): (props: { evidence: ContextNativeEvidence | null }) => ReactElement | null {
  const { t, fmt, fmtTime } = kit
  const statusLabel = (status: string): string => {
    const key = Object.hasOwn(STATUS_KEYS, status) ? STATUS_KEYS[status] : undefined
    return key ? t(key) : status
  }
  function NativeEvidenceCard({ evidence }: { evidence: ContextNativeEvidence | null }): ReactElement | null {
    if (!hasNativeEvidence(evidence) || evidence === null) return null
    const label = (key: string, value: ReactNode): ReactElement => (
      <div className="lc-native-tile">
        <div className="lc-native-label">{t(key)}</div>
        <div className="lc-native-value">{value}</div>
      </div>
    )
    const nativeTools = evidence.tools.filter(tool => tool.channel === 'native')
    const bridgeTools = evidence.tools.filter(tool => tool.channel === 'bridge')
    const fileOps = nativeFileOps(evidence.tools)
    const commands = nativeExecutedCommands(evidence.tools)
    const latestMetrics = evidence.turnMetrics?.[evidence.turnMetrics.length - 1]
    const occupancyPct = evidence.occupancy ? nativeOccupancyPercent(evidence.occupancy) : 0
    const toolRow = (tool: ContextNativeEvidence['tools'][number]): ReactElement => (
      <li key={`${tool.channel}:${tool.id}`} className="lc-native-row">
        <span className={statusClass(tool.status)}>{statusLabel(tool.status)}</span>
        <span className="lc-native-row-main" title={tool.error ?? tool.title}>{tool.title}</span>
        <span className="lc-native-mono" title={tool.id}>{tool.id}</span>
      </li>
    )
    return (
      <div className="lc-card lc-native-card" data-dsh-context-native="">
        <div className="lc-card-title">
          <span className="lc-card-title-text"><IconFlatList size={14} />{t('native.title')}</span>
          <span className="lc-card-sub">{t('native.readonly')}</span>
        </div>
        <div className="lc-native-note">{t('native.note')}</div>
        <div className="lc-native-grid">
          {label('native.session', evidence.title ?? evidence.nativeSessionId ?? '—')}
          {label('native.mode', evidence.mode ?? '—')}
          {evidence.occupancy
            ? label('native.occupancy', (
              <div>
                <div>
                  {`${fmt(evidence.occupancy.used)} / ${fmt(evidence.occupancy.size)} · ${occupancyPct}% · ${fmtTime(evidence.occupancy.observedAt)}`}
                </div>
                <div className="lc-native-bar" aria-hidden="true">
                  <div className="lc-native-bar-fill" style={{ width: `${occupancyPct}%` }} />
                </div>
                {evidence.occupancy.reconciled || evidence.occupancy.postCompact || evidence.occupancy.model
                  ? (
                    <div className="lc-native-chips lc-native-meta">
                      {evidence.occupancy.reconciled ? <span className="lc-native-pill">{t('native.reconciled')}</span> : null}
                      {evidence.occupancy.postCompact ? <span className="lc-native-pill">{t('native.postCompact')}</span> : null}
                      {evidence.occupancy.model ? <span className="lc-native-mono">{evidence.occupancy.model}</span> : null}
                    </div>
                  )
                  : null}
              </div>
            ))
            : label('native.occupancy', '—')}
          {label('native.commands', evidence.commands ? evidence.commands.items.map(item => `/${item.name}`).join(' ') || '—' : '—')}
        </div>
        {latestMetrics
          ? (
            <div className="lc-native-section">
              <div className="lc-native-section-title">
                {t('native.turnMetrics')}
                <span className={statusClass(latestMetrics.outcome)}>{statusLabel(latestMetrics.outcome)}</span>
              </div>
              <div className="lc-native-note">
                {latestMetrics.ttftMs !== undefined
                  ? t('native.metricsSummary', {
                    duration: formatNativeDuration(latestMetrics.durationMs),
                    ttft: formatNativeDuration(latestMetrics.ttftMs),
                    tools: String(latestMetrics.nativeToolCount + latestMetrics.bridgeToolCount),
                    native: String(latestMetrics.nativeToolCount),
                    bridge: String(latestMetrics.bridgeToolCount),
                  })
                  : t('native.metricsNoTtft', {
                    duration: formatNativeDuration(latestMetrics.durationMs),
                    tools: String(latestMetrics.nativeToolCount + latestMetrics.bridgeToolCount),
                    native: String(latestMetrics.nativeToolCount),
                    bridge: String(latestMetrics.bridgeToolCount),
                  })}
              </div>
            </div>
          )
          : null}
        {evidence.compactions && evidence.compactions.length > 0
          ? (
            <div className="lc-native-section">
              <div className="lc-native-section-title">{t('native.compactions')}</div>
              <ul className="lc-native-list">
                {evidence.compactions.map((item, index) => (
                  <li key={`${item.observedAt}:${index}`} className="lc-native-row">
                    <span className="lc-native-status">{t(TRIGGER_KEYS[item.trigger])}</span>
                    <span className="lc-native-row-main">
                      {t('native.compactionRow', {
                        trigger: t(TRIGGER_KEYS[item.trigger]),
                        pre: item.preTokens !== undefined ? fmt(item.preTokens) : '—',
                        post: fmt(item.postTokens),
                      })}
                    </span>
                    <span className="lc-native-muted">{fmtTime(item.observedAt)}</span>
                  </li>
                ))}
              </ul>
            </div>
          )
          : null}
        {evidence.commands && evidence.commands.items.length > 0
          ? (
            <div className="lc-native-section">
              <div className="lc-native-section-title">{t('native.catalog')}</div>
              <div className="lc-native-chips">
                {evidence.commands.items.map(item => (
                  <span key={item.name} className="lc-native-chip" title={item.description}>
                    <span className="lc-native-mono">/{item.name}</span>{item.argumentHint ? ` ${item.argumentHint}` : ''}
                  </span>
                ))}
              </div>
            </div>
          )
          : null}
        {evidence.plan
          ? (
            <div className="lc-native-section">
              <div className="lc-native-section-title">
                {t('native.plan')}
                <span className={statusClass(evidence.plan.state === 'stale' ? 'interrupted' : evidence.plan.state)}>{statusLabel(evidence.plan.state)}</span>
                <span className="lc-native-muted">{t('native.readonlyPlan')}</span>
              </div>
              <ol className="lc-native-plan">
                {evidence.plan.steps.map((step, index) => (
                  <li key={`${evidence.plan?.turn}:${index}:${step.content}`} className="lc-native-row">
                    <span className={statusClass(step.status ?? 'pending')}>{statusLabel(step.status ?? 'pending')}</span>
                    <span className="lc-native-row-main">{step.content}</span>
                  </li>
                ))}
              </ol>
            </div>
          )
          : null}
        {evidence.tools.length > 0
          ? (
            <div className="lc-native-section lc-native-tools">
              <div>
                <div className="lc-native-section-title">{t('native.tools')} <span className="lc-native-muted">{nativeTools.length}</span></div>
                <ul className="lc-native-list">{nativeTools.map(toolRow)}</ul>
              </div>
              <div>
                <div className="lc-native-section-title">{t('native.bridgeTools')} <span className="lc-native-muted">{bridgeTools.length}</span></div>
                <ul className="lc-native-list">{bridgeTools.map(toolRow)}</ul>
              </div>
            </div>
          )
          : null}
        {fileOps.length > 0
          ? (
            <details className="lc-native-section lc-native-details">
              <summary className="lc-native-section-title">{t('native.fileOps')} <span className="lc-native-muted">{fileOps.length}</span></summary>
              <ul className="lc-native-list">
                {fileOps.map(item => (
                  <li key={item.id} className="lc-native-row">
                    <span className={statusClass(item.status)}>{item.fileOp.action}</span>
                    <span className="lc-native-mono lc-native-row-main">{item.fileOp.path}</span>
                  </li>
                ))}
              </ul>
            </details>
          )
          : null}
        {commands.length > 0
          ? (
            <details className="lc-native-section lc-native-details">
              <summary className="lc-native-section-title">{t('native.executedCommands')} <span className="lc-native-muted">{commands.length}</span></summary>
              <ul className="lc-native-list">
                {commands.map(item => (
                  <li key={item.id} className="lc-native-row">
                    <span className={statusClass(item.status)}>{statusLabel(item.status)}</span>
                    <span className="lc-native-mono lc-native-row-main">{item.command.cmd}</span>
                  </li>
                ))}
              </ul>
            </details>
          )
          : null}
        {evidence.swarm
          ? (
            <div className="lc-native-section">
              <div className="lc-native-section-title">
                {t('native.swarm')}
                <span className={statusClass(evidence.swarm.status)}>{statusLabel(evidence.swarm.status)}</span>
                {evidence.swarm.title ? <span className="lc-native-muted">{evidence.swarm.title}</span> : null}
              </div>
              <div className="lc-native-chips">
                {evidence.swarm.members.map(member => (
                  <span key={member.name} className="lc-native-chip">
                    <span>{member.name}</span>
                    {member.role ? <span className="lc-native-muted">{` · ${member.role}`}</span> : null}
                    <span className="lc-native-mono">{` (${member.state})`}</span>
                  </span>
                ))}
              </div>
              {evidence.swarm.recentMessages && evidence.swarm.recentMessages.length > 0
                ? (
                  <ul className="lc-native-list lc-native-meta">
                    {evidence.swarm.recentMessages.map((msg, index) => (
                      <li key={`${msg.from}:${index}`} className="lc-native-row">
                        <span className="lc-native-mono">{msg.from}</span>
                        <span className="lc-native-row-main">{msg.text}</span>
                      </li>
                    ))}
                  </ul>
                )
                : null}
            </div>
          )
          : null}
        {evidence.subagents.length > 0
          ? (
            <div className="lc-native-section">
              <div className="lc-native-section-title">{t('native.subagents')}</div>
              <ul className="lc-native-list">
                {evidence.subagents.map(row => (
                  <li key={row.id} className="lc-native-subagent">
                    <div className="lc-native-row">
                      <span className={statusClass(row.status)}>{statusLabel(row.status)}</span>
                      <span className="lc-native-row-main">
                        {row.title}
                        {row.role ? <span className="lc-native-muted">{` · ${row.role}`}</span> : null}
                        {row.model ? <span className="lc-native-mono">{` · ${row.model}`}</span> : null}
                      </span>
                      <span className="lc-native-mono">{row.id}</span>
                    </div>
                    {row.activity ? <div className="lc-native-muted">{row.activity}</div> : null}
                    {row.summary ? <div className="lc-native-report">{row.summary}</div> : null}
                  </li>
                ))}
              </ul>
            </div>
          )
          : null}
        {evidence.dispatches.length > 0
          ? (
            <div className="lc-native-section">
              <div className="lc-native-section-title">{t('native.dispatches')}</div>
              <ul className="lc-native-list">
                {evidence.dispatches.map(item => (
                  <li key={item.commandId} className="lc-native-row">
                    <span className="lc-native-status">{t('native.dispatched')}</span>
                    <span className="lc-native-mono">/{item.command}</span>
                    <span className="lc-native-muted">{fmtTime(item.observedAt)}</span>
                  </li>
                ))}
              </ul>
            </div>
          )
          : null}
        {evidence.reset.count
          ? <div className="lc-native-reset">{t('native.reset', { count: String(evidence.reset.count), reason: evidence.reset.reason ?? '—' })}</div>
          : null}
      </div>
    )
  }
  return NativeEvidenceCard
}
