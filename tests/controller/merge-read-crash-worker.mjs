// Fault seam only: actual SQLite commit and native HTTP, controlled procedure
// standing inherited from the owned branch fixture. No role-production claim.
import '../normal-hosted/no-external.mjs';
import {openController} from '../../dist/controller/index.js';
import {configureOwnedMergeFixture} from '../../.qualification/controller-testing.js';
const c=await openController({installationHome:process.env.TEST_MERGE_READ_HOME});
configureOwnedMergeFixture(c,{token:'owned-native-merge-only',origin:process.env.TEST_MERGE_READ_ORIGIN});
if(process.env.TEST_MERGE_READ_OPERATION){
 const operationId=process.env.TEST_MERGE_READ_OPERATION,context=c.inspectMergeReconciliation(operationId);
 globalThis[Symbol.for('gitjig.qualification.flushTrace')]?.();
 await c.reconcileOwnerMerge({operationId,expectedContext:context.fingerprint},()=>{});
 throw Error('Expected actual process termination during native GET');
}
throw Error('Owned original merge read operation required');
