import test from 'node:test';
import { runNativeApplication } from './application-native-fixture.mjs';

test('application model derived integration rechecks actual candidate before local reservation',
    { timeout: 55_000 }, t => runNativeApplication(t,
        'tests/controller/application-derived-native-worker.mjs',
        { outcome: 'passed', requests: 9, served: 9, sockets: 0, scopes: 10, runs: 12, leases: 11 },
        'actual original managed codecs/restricted engine/local Git derived integration; synthetic decisions; no dispatch'));
