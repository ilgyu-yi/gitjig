import test from 'node:test';
import { exerciseDirtyReprepare } from './dirty-reprepare-case.mjs';

test('dirty source outside authorized paths survives repeated derived preparation after actual TLS stale rejection', {
    timeout: 120_000,
}, exerciseDirtyReprepare);
