import test from 'node:test';
import { runNativeApplication } from './application-native-fixture.mjs';

test('application models reach offline planning roles, child targets and genuine WAIT across restart',
    { timeout: 55_000 }, t => runNativeApplication(t,
        'tests/controller/application-model-native-worker.mjs',
        { outcome: 'passed', requests: 12, served: 12, sockets: 0, roles: ['planner', 'challenger', 'adjudicator'], parentCalls: 4 }));
