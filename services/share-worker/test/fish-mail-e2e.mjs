// Run after packages/dsh_remote has completed dart pub get:
// TEST_DART=/path/to/dart node --test test/fish-mail-e2e.mjs
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

const script = fileURLToPath(new URL('../scripts/fish-mail-e2e.dart', import.meta.url));
const packages = process.env.TEST_DART_PACKAGE_CONFIG
  ?? fileURLToPath(new URL('../../../packages/dsh_remote/.dart_tool/package_config.json', import.meta.url));

async function exercise(failure) {
  const cards = new Map(), mail = new Map(), requests = [];
  let injected = false;
  const server = createServer(async (request, response) => {
    const path = new URL(request.url, 'http://localhost').pathname;
    const match = /^\/api\/fish\/v1\/([a-f0-9]{20})\/(card|mail|mail\/ack)$/.exec(path);
    assert(match, path);
    const [, fishId, action] = match;
    const chunks = [];
    for await (const chunk of request) chunks.push(chunk);
    const body = Buffer.concat(chunks);
    const method = request.method;
    requests.push({ method, action, fishId });
    const reply = (status, value) => {
      response.writeHead(status, { 'Content-Type': 'application/json' });
      response.end(value === undefined ? undefined : JSON.stringify(value));
    };

    if (action === 'card') {
      if (method === 'PUT') {
        cards.set(fishId, JSON.parse(body));
        if (failure === 'lost-put-response' && !injected) {
          injected = true;
          response.destroy();
          return;
        }
        reply(204);
      } else if (method === 'DELETE') {
        cards.delete(fishId);
        reply(204);
      } else {
        reply(cards.has(fishId) ? 200 : 404, cards.get(fishId) ?? { error: 'not_found' });
      }
      return;
    }

    const frames = mail.get(fishId) ?? [];
    if (method === 'POST' && action === 'mail') {
      frames.push({ id: randomUUID(), at: Date.now(), body: body.toString('base64url') });
      mail.set(fishId, frames);
      reply(204);
    } else if (action === 'mail/ack') {
      const ids = new Set(JSON.parse(body).ids);
      mail.set(fishId, frames.filter(frame => !ids.has(frame.id)));
      reply(204);
    } else if (failure === 'read-after-send' && !injected && frames.length) {
      injected = true;
      reply(503, { error: 'internal' });
    } else {
      reply(200, { frames });
    }
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const origin = 'http://127.0.0.1:' + server.address().port;
  let stdout = '', stderr = '';
  try {
    const child = spawn(process.env.TEST_DART ?? 'dart', ['--packages=' + packages, script, origin], {
      stdio: ['ignore', 'pipe', 'pipe'],
      signal: AbortSignal.timeout(30000),
    });
    child.stdout.on('data', data => { stdout += data; });
    child.stderr.on('data', data => { stderr += data; });
    const code = await new Promise((resolve, reject) => {
      child.once('error', reject);
      child.once('close', resolve);
    });
    assert(injected, 'the real script must reach the injected failure; ' + stderr);
    assert.notEqual(code, 0, 'the failed smoke check must report failure');
    assert.equal(cards.size, 0, 'every created temporary card must be removed');
    assert.equal([...mail.values()].reduce((count, frames) => count + frames.length, 0), 0,
      'temporary mail must be acknowledged during cleanup');
    assert.equal(new Set(requests.filter(r => r.method === 'DELETE').map(r => r.fishId)).size, 2,
      'cleanup must attempt both created identities');
    assert.equal(new Set(requests.filter(r => r.method === 'GET' && r.action === 'mail').map(r => r.fishId)).size, 2,
      'cleanup must inspect both temporary inboxes');
    return { stdout, stderr };
  } finally {
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
  }
}

test('cleans an accepted PUT whose response was lost', async () => {
  await exercise('lost-put-response');
});

test('cleans delivered mail when the business-stage inbox read fails', async () => {
  const result = await exercise('read-after-send');
  assert.match(result.stderr, /GET mail expected 200, got 503/);
});
