/** Lifecycle-only controlled host reader. Native/source authority is exercised
 * separately by the public historical-baseline-refresh fixture. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { ChangeCore } from '../../dist/controller/change-core.js';

function controlled() {
    const core = new ChangeCore({}), counts = new Map();
    let error;
    core.readHistoricalBaselineInput = work => {
        counts.set(work, (counts.get(work) ?? 0) + 1);
        if (error) throw error;
        return { work };
    };
    return { core, counts, setError: value => { error = value; } };
}

test('historical evidence reuse belongs only to one synchronous read-only work boundary', () => {
    const { core, counts } = controlled();
    let prior;
    core.validateHistoricalBaseline('A', () => {
        prior = core.historicalBaselineRead;
        const first = core.historicalBaselineInput('A');
        core.validateHistoricalBaseline('A', () => assert.strictEqual(core.historicalBaselineInput('A'), first));
        core.validateHistoricalBaseline('B', () => {
            assert.equal(core.historicalBaselineInput('B').work, 'B');
            assert.equal(core.historicalBaselineInput('B').work, 'B');
        });
        assert.strictEqual(core.historicalBaselineInput('A'), first);
    });
    assert.equal(counts.get('A'), 1);
    assert.equal(counts.get('B'), 1);
    assert.equal(prior.active, false);
    assert.equal(prior.value, undefined);
    assert.equal(core.historicalBaselineRead, undefined);
    core.validateHistoricalBaseline('A', () => core.historicalBaselineInput('A'));
    assert.equal(counts.get('A'), 2);
});

test('failed evidence and thrown guards expire without leaving a reusable verdict', () => {
    const { core, counts, setError } = controlled();
    const failure = Error('controlled original source unavailable');
    setError(failure);
    for (let attempt = 0; attempt < 2; attempt++) {
        assert.throws(() => core.validateHistoricalBaseline('A', () => core.historicalBaselineInput('A')), error => error === failure);
        assert.equal(core.historicalBaselineRead, undefined);
    }
    assert.equal(counts.get('A'), 2);
    setError(undefined);
    assert.throws(() => core.validateHistoricalBaseline('A', () => {
        core.historicalBaselineInput('A');
        throw failure;
    }), error => error === failure);
    assert.equal(core.historicalBaselineRead, undefined);
    core.validateHistoricalBaseline('A', () => core.historicalBaselineInput('A'));
    assert.equal(counts.get('A'), 4);
});

test('an asynchronous callback is refused and the continuation reads fresh source', async () => {
    const { core, counts, setError } = controlled(), changed = Error('controlled source changed after await');
    let continuation;
    assert.throws(() => core.validateHistoricalBaseline('A', () => {
        core.historicalBaselineInput('A');
        continuation = (async () => {
            await Promise.resolve();
            return core.historicalBaselineInput('A');
        })();
        return continuation;
    }), /must remain synchronous/);
    assert.equal(core.historicalBaselineRead, undefined);
    setError(changed);
    await assert.rejects(continuation, error => error === changed);
    assert.equal(counts.get('A'), 2);
});
