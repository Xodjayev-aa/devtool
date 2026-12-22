export const SEVERITIES = ['critical', 'high', 'medium', 'low', 'info']
export const SEVERITY_RANK = { critical: 4, high: 3, medium: 2, low: 1, info: 0 }

export const maxSeverity = (values) => values.reduce((best, s) => (SEVERITY_RANK[s] > SEVERITY_RANK[best] ? s : best), 'info')

export const LEVELS = {
  critical: { label: 'Critical risk', verdict: 'Do not merge', emoji: '🔴' },
  high: { label: 'High risk', verdict: 'Changes needed before merge', emoji: '🟠' },
  moderate: { label: 'Moderate risk', verdict: 'Review carefully', emoji: '🟡' },
  low: { label: 'Low risk', verdict: 'Safe with normal review', emoji: '🟢' },
}

export const SEVERITY_EMOJI = { critical: '🔴', high: '🟠', medium: '🟡', low: '🔵', info: '⚪' }
