import assert from 'node:assert/strict';
import http from 'node:http';
import { test } from 'node:test';
import { GitHubReadClient } from '../../dist/platform/github-read-client.js';
import { nativeReadTransport } from '../../dist/platform/github-transport.js';
import { openGitHubReadClient } from '../../dist/platform/github.js';
import { openGitHubCapabilityReader } from '../../dist/platform/github-capability.js';
import { openGitHubConfigurationReader } from '../../dist/platform/github-configuration.js';
import { policyReadLimits } from '../../dist/platform/github-policy.js';
import { openGitHubPublication } from '../../dist/platform/github-publication.js';
import { repositoryReadTransport, RepositoryReadError } from '../../dist/platform/repository-inspect-transport.js';
import { inspectGitHubRepository } from '../../dist/platform/github-inspect.js';
import { cancelAtResponseEnd } from './repository-configuration-fixture.mjs';

const limits = { requestTimeoutMs: 1000, responseBytes: 4096, pages: 4, collectionBytes: 8192, collectionItems: 100 };

test('repository clients validate read overrides before any request and keep provider diagnostics', () => {
  const token = 'fixture-only';
  const readers = [
    [openGitHubReadClient, 'Unsupported GitHub read limit', 'GitHub read limits must be finite supported positive integers'],
    [openGitHubCapabilityReader, 'Unsupported capability read limit', 'Finite capability read limits required'],
    [openGitHubConfigurationReader, 'Finite configuration read limits required', 'Finite configuration read limits required'],
    [({ limits }) => policyReadLimits(limits), 'Unsupported policy read limit', 'Finite policy read limits required'],
    [openGitHubPublication, 'Unsupported publication limit', 'Finite publication limits required'],
    [options => repositoryReadTransport({ provider: 'gitlab', apiBase: 'https://gitlab.example/api/v4', ...options }),
      'Unsupported repository read limit', 'Repository inspection requires finite supported positive limits', RepositoryReadError],
  ];
  const maximum = { requestTimeoutMs: 120000, responseBytes: 16 * 1024 ** 2, pages: 1000,
    collectionBytes: 64 * 1024 ** 2, collectionItems: 100000 };
  for (const [open, unsupported, invalid, ErrorType = Error] of readers) {
    const select = limits => open({ token, limits });
    const reject = (limits, expected) => assert.throws(() => select(limits),
      error => error.constructor === ErrorType && error.message === expected);
    select();
    select(Object.freeze({ pages: 1 }));
    select(Object.freeze(maximum));
    reject({ unknown: 1, pages: 0 }, unsupported);
    reject({ constructor: 1 }, unsupported);
    for (const [key, max] of Object.entries(maximum)) {
      for (const value of [0, 1.5, '1', undefined, Infinity, max + 1]) reject({ [key]: value }, invalid);
    }
  }
});

async function fixture(handler, overrides = {}) {
  const seen = [];
  const sockets = new Set();
  const server = http.createServer((request, response) => {
    seen.push(request.url);
    assert.equal(request.headers.authorization, 'Bearer fixture-only-not-a-real-token');
    assert.equal(request.headers['x-github-api-version'], '2026-03-10');
    handler(request, response, origin);
  });
  server.on('connection', socket => { sockets.add(socket); socket.on('close', () => sockets.delete(socket)); });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${server.address().port}`;
  const profile = { ...limits, ...overrides };
  return { seen, sockets, client: new GitHubReadClient(origin, nativeReadTransport('fixture-only-not-a-real-token', profile), profile),
    close: async () => { server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); } };
}
function json(response, body, headers = {}, status = 200) {
  response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', ...headers });
  response.end(typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body));
}

test('finite native HTTP reads retain exact data/status and completely consume two-page rulesets', async () => {
  const value = { id: 41, name: '한글\n,$(command) @literal' };
  const f = await fixture((request, response, origin) => {
    const url = new URL(request.url, origin);
    if (url.pathname.endsWith('/rulesets')) {
      if (url.searchParams.get('page') === '1') json(response, [value], { Link: `<${origin}${url.pathname}?includes_parents=true&per_page=100&page=2>; rel="next"`, 'X-GitHub-Request-Id': 'fixture-page1' });
      else json(response, [{ id: 42 }], { Link: `<${origin}${url.pathname}?includes_parents=true&per_page=100&page=1>; rel="prev"` });
    } else if (url.pathname.endsWith('/protection')) json(response, { message: 'Not Found' }, {}, 404);
    else json(response, value);
  });
  try {
    const result = await f.client.repositoryRulesets('owner', 'repo');
    assert.deepEqual(result.items, [value, { id: 42 }]); assert.equal(result.pages.length, 2);
    assert.equal(result.pages[0].requestId, 'fixture-page1'); assert.match(result.pages[0].bodyHash, /^[a-f0-9]{64}$/);
    assert.equal((await f.client.authenticatedUser()).data.name, value.name);
    assert.equal((await f.client.branchProtection('owner', 'repo', '한글/feature')).status, 404);
    assert.match(f.seen.at(-1), /%ED%95%9C%EA%B8%80%2Ffeature/);
    assert.throws(() => openGitHubReadClient({ token: 'unsafe\nheader' }), /credential/);
    assert.throws(() => openGitHubReadClient({ token: 'fixture', limits: { pages: Infinity } }), /finite/);
    assert.throws(() => f.client.repository('owner/elsewhere', 'repo'), /identity/);
    for (const name of ['.', '..']) {
      assert.throws(() => f.client.branchProtection('owner', 'repo', name), /branch name/);
      assert.throws(() => f.client.branchRules('owner', 'repo', name), /branch name/);
    }
  } finally { await f.close(); }
});

test('pagination fails closed on foreign/changed/ambiguous links, page errors and finite limits without a good-prefix result', async () => {
  for (const mode of ['foreign', 'path', 'query', 'repeat', 'duplicate', 'malformed', 'last-without-next', 'next-after-last', 'wrong-first', 'wrong-prev', 'page-error', 'page-shape', 'page-limit', 'byte-limit', 'item-limit']) {
    const f = await fixture((request, response, origin) => {
      const path = '/repos/owner/repo/rulesets';
      const next = `${origin}${path}?includes_parents=true&per_page=100&page=2`;
      if (request.url.includes('page=2')) {
        if (mode === 'page-error') json(response, { message: 'forbidden' }, {}, 403);
        else if (mode === 'page-shape') json(response, { items: [] });
        else json(response, [{ id: 2 }]);
        return;
      }
      const link = mode === 'foreign' ? `<https://elsewhere.invalid${path}?includes_parents=true&per_page=100&page=2>; rel="next"`
        : mode === 'path' ? `<${origin}/user?includes_parents=true&per_page=100&page=2>; rel="next"`
        : mode === 'query' ? `<${next}&actor=1>; rel="next"`
        : mode === 'repeat' ? `<${next.replace('page=2', 'page=1')}>; rel="next"`
        : mode === 'duplicate' ? `<${next}>; rel="next", <${next}>; rel="next"`
        : mode === 'last-without-next' ? `<${next.replace('page=2', 'page=3')}>; rel="last"`
        : mode === 'next-after-last' ? `<${next}>; rel="next", <${next.replace('page=2', 'page=1')}>; rel="last"`
        : mode === 'wrong-first' ? `<${next}>; rel="first"`
        : mode === 'wrong-prev' ? `<${next}>; rel="prev"`
        : mode === 'malformed' ? 'not-a-link' : `<${next}>; rel="next"`;
      json(response, [{ id: 1 }], { Link: link });
    }, { ...(mode === 'page-limit' ? { pages: 1 } : {}), ...(mode === 'byte-limit' ? { collectionBytes: 1 } : {}), ...(mode === 'item-limit' ? { collectionItems: 1 } : {}) });
    try {
      await assert.rejects(f.client.repositoryRulesets('owner', 'repo'), /pagination|collection/);
      assert.equal(f.seen.length, ['page-error', 'page-shape', 'item-limit'].includes(mode) ? 2 : 1, mode);
    } finally { await f.close(); }
  }
});

for (const mode of ['short', 'revised', 'overrun', 'complete']) test('pagination retains its original last page across replies · '+mode,async()=>{
  const f=await fixture((request,response,origin)=>{
    const url=new URL(request.url,origin),page=Number(url.searchParams.get('page'));
    const link=(n,rel)=>{const x=new URL(url);x.searchParams.set('page',String(n));return '<'+x.href+'>; rel="'+rel+'"';};
    const links=[];
    if(page===1)links.push(link(2,'next'),link(mode==='overrun'?2:3,'last'));
    if(page===2&&mode!=='short')links.push(link(3,'next'));
    if(page===2&&mode==='revised')links.push(link(4,'last'));
    json(response,[{id:page}],links.length?{Link:links.join(', ')}:{});
  });
  try{
    const read=f.client.repositoryRulesets('owner','repo');
    if(mode==='complete') assert.deepEqual((await read).items,[{id:1},{id:2},{id:3}]);
    else await assert.rejects(read,/pagination/);
    assert.equal(f.seen.length,mode==='complete'?3:2);
  }finally{await f.close();}
});

test('actual native response reader refuses malformed/truncated/oversize/encoded bytes and does not follow redirect', async () => {
  for (const mode of ['duplicate-json', 'utf8', 'oversize', 'truncated', 'encoding', 'media', 'redirect']) {
    const f = await fixture((request, response) => {
      if (mode === 'duplicate-json') json(response, '{"id":1,"\\u0069d":2}');
      else if (mode === 'utf8') json(response, Buffer.from([0x22, 0xc3, 0x28, 0x22]));
      else if (mode === 'oversize') json(response, { body: 'x'.repeat(5000) });
      else if (mode === 'truncated') { response.writeHead(200, { 'Content-Type': 'application/json', 'Content-Length': 50 }); response.end('{}'); }
      else if (mode === 'encoding') json(response, {}, { 'Content-Encoding': 'gzip' });
      else if (mode === 'media') json(response, {}, { 'Content-Type': 'text/html' });
      else json(response, { message: 'redirect' }, { Location: 'https://elsewhere.invalid/credential-tripwire' }, 302);
    });
    try {
      if (mode === 'redirect') assert.equal((await f.client.authenticatedUser()).status, 302);
      else await assert.rejects(f.client.authenticatedUser(), /GitHub read/);
      assert.equal(f.seen.length, 1);
    } finally { await f.close(); }
  }
});

test('native final read interrupted at response end yields no usable observation or private reason', async t => {
  const f = await fixture((request, response) => json(response, { id: 7 }));
  try {
    const owner = new AbortController();
    cancelAtResponseEnd(t, owner, request => request.path === '/user');
    await assert.rejects(f.client.authenticatedUser(owner.signal), { message: 'GitHub read cancelled' });
    assert.ok(owner.signal.aborted);
    assert.deepEqual(f.seen, ['/user']);
  } finally { await f.close(); }
});

test('whole-request deadline and caller cancellation close a real streaming socket', async () => {
  for (const mode of ['deadline', 'cancel']) {
    let closed;
    const close = new Promise(resolve => { closed = resolve; });
    const f = await fixture((request, response) => {
      response.writeHead(200, { 'Content-Type': 'application/json' }); response.write('[');
      const interval = setInterval(() => response.write(' '), 5);
      response.on('close', () => { clearInterval(interval); closed(); });
    }, { requestTimeoutMs: mode === 'deadline' ? 40 : 1000 });
    try {
      const abort = new AbortController();
      const pending = f.client.authenticatedUser(abort.signal);
      if (mode === 'cancel') setTimeout(() => abort.abort(), 30);
      await assert.rejects(pending, mode === 'deadline' ? /deadline/ : /cancelled/);
      await Promise.race([close, new Promise((_, reject) => setTimeout(() => reject(Error('socket did not close')), 500).unref())]);
      assert.equal(f.seen.length, 1);
    } finally { await f.close(); }
  }
});

test('repository observation binds actual User/repository and exposes unknown classic status without granting authority', async () => {
  for (const mode of ['healthy', 'wrong-repo', 'wrong-user']) {
    const f = await fixture((request, response) => {
      if (request.url === '/user') json(response, { id: 7, login: 'owner', type: mode === 'wrong-user' ? 'Bot' : 'User' });
      else if (request.url === '/repos/owner/repo') json(response, { id: 8, full_name: mode === 'wrong-repo' ? 'other/repo' : 'owner/repo', default_branch: 'main' });
      else if (request.url === '/repos/owner/repo/branches/main') json(response, { name:'main', commit:{sha:'a'.repeat(40)} });
      else if (request.url.endsWith('/protection')) json(response, { message: 'Not Found' }, {}, 404);
      else json(response, []);
    }, { pages: 9 });
    try {
      if (mode === 'healthy') {
        const value = await inspectGitHubRepository(f.client, 'owner', 'repo');
        assert.deepEqual(value.actor, { id: 7, login: 'owner' });
        assert.deepEqual(value.repository, { id: 8, fullName: 'owner/repo', branch: 'main' });
        assert.equal(value.observations.classicTargetProtection.status, 404);
        assert.match(value.limitations.join('\n'), /404 is not absence proof/);
        assert.equal('allowed' in value, false);
        const repo='/repos/owner/repo',branch=repo+'/branches/main';
        assert.deepEqual(f.seen, ['/user',repo,branch,repo+'/rulesets?includes_parents=true&per_page=100&page=1',
          repo+'/rules/branches/main?per_page=100&page=1',branch+'/protection',branch,'/user',repo]);
      } else {
        await assert.rejects(inspectGitHubRepository(f.client, 'owner', 'repo'), /identity unavailable/);
        assert.deepEqual(f.seen,mode==='wrong-user'?['/user']:['/user','/repos/owner/repo']);
      }
    } finally { await f.close(); }
  }
});
