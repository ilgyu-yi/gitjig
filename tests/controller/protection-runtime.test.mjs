import test from 'node:test';
import { exerciseProtection } from './protection-case.mjs';

test('owner-configured protection reaches actual writable author/native tools, checks/review and current policy rebind', {
    timeout: 120_000,
}, exerciseProtection);
