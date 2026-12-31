import test from 'node:test';
import { runNativeApplication } from './application-native-fixture.mjs';

test('application baseline investigation resumes and managed compact/tree/Bash use original native owners',
    { timeout: 55_000 }, t => runNativeApplication(t,
        'tests/controller/application-investigation-manual-native-worker.mjs',
        { outcome: 'passed', requests: 6, served: 6, sockets: 0, scopes: 8 }));
