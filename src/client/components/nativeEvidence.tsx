import type { ReactElement, ReactNode } from 'react'
import type { ContextNativeEvidence } from '../../shared/types'
import { hasNativeEvidence, nativeOccupancyPercent } from '../nativeEvidence'
import { IconFlatList } from '../primitives'
import type { ViewKit } from '../viewkit'

function statusClass(status: string): string {
  if (status === 'running' || status === 'active') return 'lc-native-status lc-native-running'
  if (status === 'done' || status === 'completed') return 'lc-native-status lc-native-done'
  if (status === 'failed' || status === 'cancelled' || status === 'canceled' || status === 'interrupted') return 'lc-native-status lc-native-bad'
  return 'lc-native-status'
}

export function makeNativeEvidenceCard(kit: ViewKit): (props: { evidence: ContextNativeEvidence | null }) => ReactElement | null {
  const { t, fmt, fmtTime } = kit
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
    const toolRow = (tool: ContextNativeEvidence['tools'][number]): ReactElement => (
      <li key={`${tool.channel}:${tool.id}`} className="lc-native-row">
        <span className={statusClass(tool.status)}>{tool.status}</span>
        <span className="lc-native-row-main" title={tool.title}>{tool.title}</span>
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
            ? label('native.occupancy', `${fmt(evidence.occupancy.used)} / ${fmt(evidence.occupancy.size)} · ${nativeOccupancyPercent(evidence.occupancy)}% · ${fmtTime(evidence.occupancy.observedAt)}`)
            : label('native.occupancy', '—')}
          {label('native.commands', evidence.commands ? evidence.commands.items.map(item => `/${item.name}`).join(' ') || '—' : '—')}
        </div>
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
                <span className={statusClass(evidence.plan.state === 'stale' ? 'interrupted' : evidence.plan.state)}>{evidence.plan.state}</span>
                <span className="lc-native-muted">{t('native.readonlyPlan')}</span>
              </div>
              <ol className="lc-native-plan">
                {evidence.plan.steps.map((step, index) => (
                  <li key={`${evidence.plan?.turn}:${index}:${step.content}`} className="lc-native-row">
                    <span className={statusClass(step.status ?? 'pending')}>{step.status ?? 'pending'}</span>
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
        {evidence.subagents.length > 0
          ? (
            <div className="lc-native-section">
              <div className="lc-native-section-title">{t('native.subagents')}</div>
              <ul className="lc-native-list">
                {evidence.subagents.map(row => (
                  <li key={row.id} className="lc-native-subagent">
                    <div className="lc-native-row">
                      <span className={statusClass(row.status)}>{row.status}</span>
                      <span className="lc-native-row-main">{row.title}</span>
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
          ? <div className="lc-native-note">{t('native.reset', { count: String(evidence.reset.count), reason: evidence.reset.reason ?? '—' })}</div>
          : null}
      </div>
    )
  }
  return NativeEvidenceCard
}
