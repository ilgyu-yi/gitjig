import { sameJson } from '../shared/values.js';
import type { GoalFinding, GoalVerdict } from './goal-types.js';
import type { Store } from './store.js';
import { ControllerError } from './types.js';

type Attempt = { row: { id: string; kind: string }; data: { report?: unknown } };
type Event = { kind: string; data: any };

export function findingHistoryError(id: string) {
    return new ControllerError('GOAL_RECORD_UNAVAILABLE', 'Retained review findings disagree with Goal ' + id,
        'Preserve the original attempts and decisions. Restore the matching goal and review history before continuing.');
}

/** One review owns the goal until its disposition. Its tool report must
 * still be the last one recorded when the transaction accepts the verdict. */
export function assertGoalReviewReport(store: Store, id: string, attemptId: string, verdict: GoalVerdict) {
    const event = store.one(`SELECT data FROM goal_events WHERE goal=? AND kind='provisional-report'
        ORDER BY rowid DESC LIMIT 1`, id);
    const saved = event && JSON.parse(event.data);
    if (saved?.attemptId !== attemptId || !sameJson(saved.report, verdict)) throw findingHistoryError(id);
    // A pass can discharge earlier findings. Compare the original review
    // reports inside the same transaction without loading past turn results.
    if (verdict.verdict === 'pass' && store.one(`SELECT 1 FROM goal_events e
        LEFT JOIN goal_attempts a ON a.goal=e.goal AND a.kind='reviewer' AND a.id=json_extract(e.data,'$.attemptId')
        WHERE e.goal=? AND e.kind='provisional-report' AND (a.id IS NOT NULL OR json_type(e.data,'$.report.verdict') IS NOT NULL)
        AND json_extract(e.data,'$.report') IS NOT json_extract(a.data,'$.report') LIMIT 1`, id))
        throw findingHistoryError(id);
}

/** Each changed finding list and its state event commit together. During a
 * live turn check only the latest such event, not every previous capsule. */
export function assertGoalFindingState(store: Store, id: string, findings: GoalFinding[]) {
    const state = store.one(`SELECT data FROM goal_events WHERE goal=? AND kind='state'
        AND CASE WHEN json_valid(data) THEN json_type(data,'$.findings') IS NOT NULL ELSE 1 END
        ORDER BY rowid DESC LIMIT 1`, id);
    if (state && !sameJson(JSON.parse(state.data).findings, findings)) throw findingHistoryError(id);
}

/** Validate the original reports before an owner transition. A rejection
 * interrupted before disposition may still need its first finding IDs. An
 * incorporated rejection must retain every original issue, in order. */
export function goalFindingHistoryMatches(findings: GoalFinding[], attempts: Attempt[], events: Event[]) {
    const state = events.findLast(event => event.kind === 'state' && Object.hasOwn(event.data, 'findings'));
    if (state && !sameJson(state.data.findings, findings)) return false;
    const reviews = new Map(attempts.filter(a => a.row.kind === 'reviewer').map(a => [a.row.id, a.data.report as GoalVerdict | undefined]));
    const disposed = new Set<string>();
    for (const { kind, data } of events) {
        if (kind === 'review-disposition' || kind === 'review-held') disposed.add(data.attemptId);
        if (kind === 'provisional-report' && (data.report?.verdict || reviews.has(data.attemptId)) &&
            !sameJson(reviews.get(data.attemptId), data.report)) return false;
    }
    const ids = new Set<string>(), byAttempt = new Map<string, GoalFinding[]>();
    for (const finding of findings) {
        if (!finding?.id || ids.has(finding.id)) return false;
        ids.add(finding.id);
        const list = byAttempt.get(finding.attemptId) ?? [];
        list.push(finding);
        byAttempt.set(finding.attemptId, list);
    }
    for (const [id, report] of reviews) {
        const recorded = byAttempt.get(id);
        if (report?.verdict !== 'reject') {
            if (recorded) return false;
            continue;
        }
        if (!Array.isArray(report.findings) || !report.findings.length) return false;
        if (!recorded && !disposed.has(id)) continue;
        if (recorded?.length !== report.findings.length || recorded.some((f, index) =>
            f.description !== report.findings[index]?.description || f.criterion !== report.findings[index]?.criterion)) return false;
    }
    return true;
}
