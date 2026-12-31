import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import path from 'node:path';

export async function readReviewedFixture(checkout, file, originals = {}) {
    const bytes = await readFile(path.join(checkout, file));
    originals[file] = createHash('sha256').update(bytes).digest('hex');
    assert.equal(originals[file], installedSourceDigests[file], 'Reviewed fixture changed: ' + file);
    return bytes.toString('utf8');
}

// Review the exact fixture sources and their installed adaptations before changing a pin.
export const installedSourceDigests = Object.freeze({
    'tests/cli/no-sdk-loader.mjs': 'd5e1e6eb3e0e719c45f8a58e5f97ea608ba8edcdeec78d7717f55ad8550dcb0f',
    'tests/cli/normal-hosted-adapter.mjs': 'f75a5409c168c31fb35ede585b001e76278cec87d443eae75ae5fc78f18346a7',
    'tests/cli/normal-hosted-integration.test.mjs': '76d7e56e4f92f99ee4781e411b75067fdba21b9aef6a904d14eaf786d59cff62',
    'tests/cli/normal-hosted-model.mjs': '0ccd6cf257dbcbde85289d00cfa7eb6a2cd76555831690e8d720c86a1b1d9627',
    'tests/controller/assignment-steps-fixture.mjs': 'ea4a8a45cfeb9029b0fb183688fd0794ee5f3b155c9dd17394936f9d2e5ac7b7',
    'tests/controller/builtin-provider-ordinary.test.mjs': 'f6778b05a9c21d0688fdd1214a8a74ea297ccec4474dad4b7b6bcb10c29f2a2b',
    'tests/controller/check-amendment-fixture.mjs': '765362cb58cec9f5f3ad64866cae871aa70b50e17434c5c45911251743322400',
    'tests/controller/configuration-fixture.mjs': '7c9d1c979ee7914cdf32455c308847ce97a8d97a48f5556aff4ee636d4d1714e',
    'tests/controller/created-acceptance-fixture.mjs': '91ebb29ce981a654e73188440325769531248c88bf8c31dd07fe7844426a9ce5',
    'tests/controller/dirty-reprepare-case.mjs': 'a99d5c1d3ccd3292d0fbb5489a6c8b051aba86eca735f598f9b883d9f69120dc',
    'tests/controller/effect-fixture.mjs': '3065acd353327f6e55f8cf61bda07670e35791c78d0bd5f7c5eec3e0d033c715',
    'tests/controller/hosted-core-fixture.mjs': 'e744f9f4fda86a1b7e613aac668b26b391c207a39e2b635a140423c740d8f9b3',
    'tests/controller/hosted-integration-fixture.mjs': '764b9369ab4cb6eb0232681ce5d83bb98979a07392fd9731d49212253c176a2d',
    'tests/controller/local-integration-case.mjs': '1a7ab549fb32663dd3f3c64c857db667d760f41826a4a1b1a3d74482f602ec99',
    'tests/controller/local-integration-fixture.mjs': 'c3f51ca412b70e97bdafad04fe8de82325790094ee68fc5d76b2fff9aef8cc8d',
    'tests/controller/normal-landing-agent.test.mjs': 'bf1f1328adc82261d205b7d496b6c87c92e69928c722cf45b92530dddbb0bc3c',
    'tests/controller/protection-case.mjs': '3314ba48a88437050787352cf6c6ea09f547eca8edd0203cf78596c6201ec9cd',
    'tests/helpers/local-git.mjs': '5ca4fc05b0905cbfdb10ce8d39db7cd273c6ea16cfdaf26eb9e5aa1e3a26fd96',
    'tests/helpers/temporary-directory.mjs': '956ed4d6fda1e5f02ea19665eadccf53ca6beec4dccfe5da825bde17a7a885a3',
    'tests/installation/contributions-worker.mjs': '57f2de7209030c9e1fd60940e8088b5622a09dbbfead5eb798593e93badefdd3',
    'tests/installation/controller-case-worker.mjs': 'ea449530a4c4b9c564b86543e987def3e9ab2a65268159f2c494a8bea5bb11b7',
    'tests/installation/criteria-upgrade-worker.mjs': 'b23dc936a6e0e887c2458286e7f371da1e09934402617d84f090a36e03be7f8e',
    'tests/installation/installed-provider-guard.mjs': '11a8d79d7070218de55c1446d6b611a65286a354a6f4f14259b62987d4cbf2cb',
    'tests/installation/normal-installed-ledger.mjs': '465e62942ed30addf8039b394f1898b255a4a41f329eb1fe5b7437a6db6f7a5a',
    'tests/installation/normal-installed-trace.mjs': '3845f182f4033c8f30edb70fa7dadda2fb15a8387890440fe21579e9786969d6',
    'tests/installation/publication-crash-worker.mjs': '20b4b73c68cc9d90a0dd3fc8c21acedec82d27e3e148808ce66bc2834e8e9ff2',
    'tests/installation/workflow-worker.mjs': '3c7ecbdec3d841750f18ef543ace39c936b672d4a6c4aac9817dfd1dbba16e6d',
    'tests/normal-hosted/agent-model.mjs': '54752797e7500a62c7aba9a9d70ef0d15dc9641fd3836c26c5b17b0697d8616f',
    'tests/normal-hosted/agent.test.mjs': '7e3f0d5dcb4b28831544ec3ebefb40532eff7773a708fa09f3c0b365156d80ac',
    'tests/normal-hosted/cli-adapter.mjs': '5c38c05a7bb9a6674709c20a6542897686d8e6743970cffabef9114bae41cc8c',
    'tests/normal-hosted/cli.test.mjs': '8a19b93255d2ba4c543164f579b8a5102e49b6537d30c5898cc65c1b35a424f3',
    'tests/normal-hosted/fixture.mjs': '45072d459bb83cb7cc6b4761b5968a6b5b9ac50aa72dabd9e652104853901ea7',
    'tests/normal-hosted/no-external.mjs': 'df429cdb08a39e5e1f20adfb9c12a39089f1516beb1ed4a2ba767933b4496d3c',
    'tests/pi/builtin-provider-profiles.test.mjs': '3dbe1fb6fe65231f15647668d892a02f7ddc910b12b6ce2e7d5cee7e1417949d',
    'tests/pi/claude-auxiliary-owned-child.mjs': '3262b6ef406d7edd6081801f8ef18e7d6d81738d0b48ecba65238da2cde0ca92',
    'tests/pi/owned-runtime-auxiliary-eof-child.mjs': '3a2e5b289655331f78e9a87a4dec990b85c0e547ce87b9d33b6790773e41be45',
    'tests/pi/owned-runtime-auxiliary-protocol.mjs': 'dbef0776d16f457936a13e4a2e4055c2190ae93700bc0dfabc45e5ea94b8d161',
    'tests/pi/provider-wire-fixture.mjs': '703fbfd5d421698c58dc33a9dcc1bc7662ad988d340230a679425ccc24797a6e',
    'tests/platform/acceptance-fixture.mjs': '2cdb1870afc23b99447f2b1881191b383a53cd77590ce3337c4ab724400c6720',
    'tests/platform/acceptance-git-fixture.mjs': '795589d5e225e5981018f7a32807c2a1a5078f2c11207f44a04a54a49e1be225',
    'tests/runtime/profile.mjs': 'e34a25bfdedbca96e2538f44ec382afd034a2bf3210ca3aa80e9d8aaca302168',
    'tests/workflow/current-verification-fixture.mjs': '21093167ed09923397cdff9cf9baebdb4a7b93aac618b65ddf5b6f0ded8a7ed8',
});
