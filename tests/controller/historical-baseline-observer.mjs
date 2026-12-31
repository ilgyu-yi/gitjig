import assert from 'node:assert/strict';

// Measure production calls and verify that nested validation restores the caller's read scope.
export function observeHistoricalReadWork(core) {
    const validate = core.validateHistoricalBaseline,
        read = core.readHistoricalBaselineInput,
        request = core.historicalBaselineInput,
        stack = [],
        scopes = [];
    core.historicalBaselineInput = function(work) {
        for (const point of stack) if (point.work === work) point.requests++;
        return request.call(this, work);
    };
    core.readHistoricalBaselineInput = function(work) {
        for (const point of stack) if (point.work === work) point.fresh++;
        return read.call(this, work);
    };
    core.validateHistoricalBaseline = function(work, body) {
        const outer = !stack.some(point => point.work === work),
            point = { work, requests: 0, fresh: 0, successful: false },
            before = this.historicalBaselineRead;
        stack.push(point);
        try {
            const result = validate.call(this, work, body);
            point.successful = true;
            return result;
        } finally {
            stack.pop();
            assert.strictEqual(this.historicalBaselineRead, before, 'Synchronous evidence scope must restore its caller');
            if (outer && point.successful && point.requests) scopes.push(point);
        }
    };
    return {
        restore() {
            core.validateHistoricalBaseline = validate;
            core.readHistoricalBaselineInput = read;
            core.historicalBaselineInput = request;
        },
        assertObserved() {
            assert.ok(scopes.some(point => point.requests > 1), 'Actual native planning must exercise shared synchronous evidence checks');
            assert.ok(scopes.every(point => point.fresh <= 1), 'A successful read-only guard tree must reconstruct historical evidence at most once');
            return {
                scopes: scopes.length,
                requests: scopes.reduce((sum, point) => sum + point.requests, 0),
                fresh: scopes.reduce((sum, point) => sum + point.fresh, 0)
            };
        }
    };
}
