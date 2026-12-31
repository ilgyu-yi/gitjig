import { withRefusedSummary } from './publication-recovery-fixture.mjs';

await withRefusedSummary(undefined, { origin: process.argv[2], marker: process.argv[3] });
