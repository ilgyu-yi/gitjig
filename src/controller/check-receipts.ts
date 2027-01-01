import { parseCheckOutput } from '../workflow/protocol.js';
import type { CheckSpec } from '../workflow/types.js';
import { hash } from './change-files.js';
import { caseDescriptor, compareCases, observeCheckOutput } from './check-cases.js';

interface Checkpoint {
    base: string;
    plan: string;
    verification: string;
    data: { requirementVersion?: string; contractsVersion: string };
}
type CheckTarget = Parameters<typeof caseDescriptor>[1];
interface CapturedOutput {
    stdout?: unknown;
    invalidStdoutSha256?: unknown;
}
interface StoredReport {
    actual?: CapturedOutput;
    parsed?: unknown;
    caseDescriptor?: unknown;
    caseResults?: unknown;
}

// The serialized field order is part of the identity of retained checks.
export function checkInputHash(candidate: string, verification: string, check: CheckSpec, runtime: unknown) {
    return hash({ candidate, verification, check, runtime });
}

export function checkBoundVersions(row: Checkpoint, candidate: string) {
    return {
        base: row.base, candidate, plan: row.plan, verification: row.verification,
        requirements: row.data.requirementVersion, contracts: row.data.contractsVersion
    };
}

/** Verify provenance and settlement before using a report for diagnosis or repair. */
export function settledCheckSource(check: CheckSpec, candidate: { id: string; hash: string }, bound: { verification: string }, row: { data: string },
    run: { phase: string; reservation: string; data: string } | undefined,
    purpose: 'required' | 'fixture-amendment-negative' | 'consumer-control' = 'required') {
    if (!run || run.phase !== 'SETTLED' || run.reservation !== 'consumed')
        throw Error('Original check execution is not settled');
    const data = JSON.parse(row.data), producer = JSON.parse(run.data);
    if (data.purpose !== purpose || data.cleanup !== 'removed' || producer.cleanup !== 'removed' ||
        producer.kind !== 'governed-check' || producer.role !== null || !producer.runtimeProfile ||
        data.inputHash !== checkInputHash(candidate.hash, bound.verification, check, producer.runtimeProfile) ||
        hash(data.boundVersions) !== hash(bound) ||
        hash(data.target) !== hash({ kind: 'candidate', versionId: candidate.id, digest: candidate.hash }) ||
        hash(data.argv) !== hash(['/bin/bash', '-lc', check.command]) || data.cwd !== '/work')
        throw Error('Original check source binding is unavailable');
    if (Object.hasOwn(data, 'error')) throw Error('Original check attempt has an unresolved execution error');
    return data;
}

export function parseCapturedCheck(actual: CapturedOutput) {
    if (typeof actual.stdout !== 'string') throw Error('Original check execution output is unavailable');
    if (actual.invalidStdoutSha256 !== undefined)
        return { value: null, issues: ['CHECK_PROTOCOL: Check stdout is not valid UTF-8'] };
    return parseCheckOutput(actual.stdout);
}

export function readBoundCheckReport(check: CheckSpec, candidate: CheckTarget,
    bound: unknown, runId: string, data: StoredReport) {
    if (typeof data.actual?.stdout !== 'string')
        throw Error('Original check execution output is unavailable');
    const parsed = parseCapturedCheck(data.actual);
    if (hash(parsed) !== hash(data.parsed))
        throw Error('Original parsed check output does not match its source');
    const descriptor = caseDescriptor(check, candidate, bound, runId);
    const { comparison, diagnosis } = observeCheckOutput(check, descriptor, parsed.value);
    if (comparison.descriptorHash !== hash(data.caseDescriptor) || hash(comparison) !== hash(data.caseResults))
        throw Error('Original check descriptor or comparison is unavailable');
    return { parsed, comparison, descriptor, diagnosis };
}

/** Check the recorded verdict and case bindings without loading the candidate on a failed run. */
export function checkReceiptPassed(row: { status: string; data: string; run: string } | undefined,
    check: CheckSpec, candidate: () => CheckTarget): boolean {
    if (!row || row.status !== 'pass') return false;
    const data = JSON.parse(row.data);
    if (data.actual?.invalidStdoutSha256 !== undefined) return false;
    try {
        const descriptor = caseDescriptor(check, candidate(), data.boundVersions, row.run);
        const comparison = compareCases(check, descriptor, data.parsed?.value ?? null);
        return data.caseResults?.version === 1 && hash(data.caseDescriptor) === comparison.descriptorHash &&
            hash(comparison) === hash(data.caseResults) && comparison.complete && !comparison.mismatches.length && data.cleanup === 'removed';
    }
    catch {
        return false;
    }
}
