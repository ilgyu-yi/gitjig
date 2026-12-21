import type { DevelopmentAllowanceView, DevelopmentPolicy } from '../controller/development-allowance.js';
import { escapeDisplayControls } from './inspection-text.js';
import type { UiLocale } from './i18n.js';

export function developmentPolicyText(policy: DevelopmentPolicy, locale: UiLocale): string {
    return locale === 'ko'
        ? `개발 1회 · 기본 수정 ${policy.baseRepairs}회 · 진전 확인 시 추가 수정 ${policy.conditionalRepairs}회 · 진단 후 기술 복구 ${policy.technicalReentries}회\n계획·구현·검사·독립 리뷰가 개발 1회이며, 재진입은 같은 사이클에 속합니다.`
        : `1 development episode · ${policy.baseRepairs} base repairs · ${policy.conditionalRepairs} additional repair on verified progress · ${policy.technicalReentries} qualified technical reentries\nPlanning, implementation, checks and independent review form one episode, including intermediate reentry.`;
}

function currentText(view: DevelopmentAllowanceView, ko: boolean): string {
    const activity = {
        'owned-operation': ko ? '호스트 작업 처리·정산 중' : 'Host operation is executing or settling',
        idle: ko ? '실행 중인 호스트 작업 없음' : 'No host execution is running',
        unconfirmed: ko ? '실행·정리 상태 확인 필요' : 'Execution or cleanup needs reconciliation',
    }[view.activity];
    return `${ko ? '이 작업의 현재 실행: ' : 'This work’s current activity: '}${activity}\n${ko ? '현재 구현 후보: ' : 'Current candidate: '}${view.candidateVersion
        ? escapeDisplayControls(view.candidateVersion)
        : ko ? '없음' : 'none'}`;
}
function counterText(view: DevelopmentAllowanceView, ko: boolean): string {
    if (!view.development || !view.repairs) return ko ? '기존 역할 호출 장부 유지' : 'Original role counters retained';
    const limit = view.repairs.baseLimit + (view.repairs.conditionalUsed ? view.repairs.conditionalLimit : 0);
    return ko
        ? `개발 ${view.development.used}/${view.development.limit}회 · 수정 ${view.repairs.used}/${limit}회 · 진전 확인 시 추가 ${view.repairs.conditionalLimit}회${view.repairs.conditionalUsed ? ' (사용됨)' : ''}`
        : `Development ${view.development.used}/${view.development.limit} · repairs ${view.repairs.used}/${limit} · ${view.repairs.conditionalLimit} additional repair only on verified progress${view.repairs.conditionalUsed ? ' (used)' : ''}`;
}
/** Keep the original work picker usable; complete evidence stays in its existing review. */
export function developmentAllowanceSummary(view: DevelopmentAllowanceView, locale: UiLocale): string {
    const ko = locale === 'ko', safe = (value: string) => escapeDisplayControls(value).slice(0, 240);
    return [currentText(view, ko), counterText(view, ko), ...(view.hold ? [safe(view.hold)] : []),
    ...(view.diagnosis ? [(ko ? '보존된 진단: ' : 'Retained diagnosis: ') + safe(view.diagnosis.issues[0] ?? view.diagnosis.state)] : [])].join('\n');
}
/** Semantic owner units, with the original technical ledgers shown separately. */
export function developmentAllowanceText(view: DevelopmentAllowanceView, workId: string, locale: UiLocale): string {
    const ko = locale === 'ko', safe = (value: string) => escapeDisplayControls(value).slice(0, 8192), actual = currentText(view, ko);
    if (view.format === 'legacy-role-allowance') return actual + '\n\n' + (ko
        ? `기존 작업의 사용량은 역할 호출 단위입니다. 과거 사용량을 개발 사이클로 환산하지 않습니다.\n정책 조회: /change allowance ${workId}`
        : `This legacy work counts role reservations. Historical usage is not converted into development cycles.\nReview policy: /change allowance ${workId}`);
    const status = {
        'not-started': ['Not admitted', '시작 전'], open: ['Admitted', '진행 단계'], held: ['Held', '보류'],
        'needs-repair': ['Repair required', '수정 필요'], ready: ['Procedure ready', '절차 준비 완료'],
        stopped: ['Stopped', '중단'], unavailable: ['Evidence unavailable', '증거 확인 불가'],
    }[view.status][ko ? 1 : 0];
    return [
        actual,
        (ko ? '개발 사이클 상태: ' : 'Development episode: ') + status,
        ...(view.development && view.repairs ? [counterText(view, ko)] : []),
        ko ? '계획 → 구현 → 검사 → 독립 리뷰가 개발 1회입니다. 중간 재진입은 같은 사이클에 속합니다.'
            : 'One development episode covers planning, implementation, checks and independent review, including intermediate reentry.',
        ...(view.technicalReentries ? [ko
            ? `진단 후 기술 복구 ${view.technicalReentries.used}/${view.technicalReentries.limit}회 · 동일 원본 실패당 최대 1회`
            : `Qualified technical reentries ${view.technicalReentries.used}/${view.technicalReentries.limit} · at most one per original failure`] : []),
        ko ? '누적 시간·요청 상한: 미설정. 기존 실행·역할별 요청 한도는 적용됩니다. 비용: 산정 불가. 추가 모델 진단: 비활성.'
            : 'Cumulative time/request ceiling: not configured. Existing execution and per-role request limits apply. Cost: unavailable. Additional model diagnosis: disabled.',
        ...(view.hold ? [(ko ? '중단 원인: ' : 'Hold: ') + safe(view.hold)] : []),
        ...(view.diagnosis ? [(ko ? '보존된 호스트 진단: ' : 'Retained host diagnosis: ') +
            `${safe(view.diagnosis.runId)} · ${safe(view.diagnosis.failureKind)} · ${safe(view.diagnosis.state)} · cleanup=${safe(view.diagnosis.cleanup ?? 'unknown')}`,
        ...(view.diagnosis.receiptId ? [(ko ? '검사 증거: ' : 'Check receipt: ') + safe(view.diagnosis.receiptId)] : []),
        ...(view.diagnosis.findingIds.length ? [(ko ? '미해결 지적: ' : 'Pending findings: ') + view.diagnosis.findingIds.map(safe).join(', ')] : []),
        ...view.diagnosis.issues.map(safe),
        ...(view.diagnosis.omitted
            ? [ko ? `추가 ${view.diagnosis.omitted}건은 원본 작업에서 확인하세요.` : `Inspect ${view.diagnosis.omitted} additional records on the original work.`]
            : [])] : []),
        (ko ? '현재 실행·정산 및 원본 증거: ' : 'Current execution, settlement and original evidence: ') + `/work ${workId}`,
        (ko ? '정책 검토: ' : 'Review policy: ') + `/change allowance ${workId}`,
    ].join('\n');
}
