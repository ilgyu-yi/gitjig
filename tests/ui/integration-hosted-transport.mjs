import '../normal-hosted/no-external.mjs';
import { Effects } from '../../dist/controller/effects.js';
import { HostedIntegrationSession } from '../../dist/controller/hostedintegration.js';
// Redirect both startup and per-action terminal credentials to the owned services.
const origin = process.env.TEST_NORMAL_REST_ORIGIN;
const https = JSON.parse(process.env.TEST_NORMAL_HTTPS_PROFILE ?? 'null');
if (!origin || !/^http:\/\/127\.0\.0\.1:\d+$/.test(origin) || !https) throw Error('Owned normal transport required');
Effects.prototype.openNormalHosted = function (credential) {
  return new HostedIntegrationSession({ normal: structuredClone(credential), owned: { origin, https } });
};
