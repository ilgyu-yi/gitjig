// Source CLI fixture preload: share the same controlled premise as controller tests.
import fs from 'node:fs';
import {ChangeCore} from '../../dist/controller/change-core.js';
import {installControlledCopyReadiness} from '../helpers/controlled-copy-readiness.mjs';

const file=process.env.GITJIG_TEST_COPY_READINESS;
if(!file)throw Error('Private controlled copy-readiness JSON is required');
const restore=installControlledCopyReadiness(ChangeCore.prototype,JSON.parse(fs.readFileSync(file,'utf8')));
process.once('exit',restore);
