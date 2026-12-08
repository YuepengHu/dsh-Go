import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { resolve } from 'node:path';
import test from 'node:test';
import { pathToFileURL } from 'node:url';

const prefix = process.env.DSH_TEST_PREFIX ?? process.env.DSH_PREFIX;

test('a completed Chat Completions text choice keeps the displayed words across a later disconnect',
  { skip: !prefix, timeout: 20000 }, async t => {
    const { streamSimple } = await import(pathToFileURL(resolve(prefix,
      'node_modules/@earendil-works/pi-ai/dist/api/openai-completions.js')));
    const words = '两条船🛶回来了。';
    const frame = { id: 'chatcmpl-boat', object: 'chat.completion.chunk', created: 120, model: 'gpt-local', usage: null };
    const packet = (delta, finish_reason = null) => ({ ...frame, choices: [{ index: 0, delta, finish_reason, logprobs: null }] });
    const content = packet({ role: 'assistant', content: words }), stop = packet({}, 'stop');
    const usage = { ...frame, choices: [], usage: { prompt_tokens: 12, completion_tokens: 6, total_tokens: 18 } };
    let wire, normalEnd, status, media, socket, requests = 0;
    const server = createServer((req, res) => {
      requests++;
      req.resume();
      socket = res.socket;
      res.writeHead(status, { 'content-type': media });
      res.write(wire);
      if (normalEnd) res.end();
    });
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    t.after(async () => { server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); });
    const model = { id: 'gpt-local', name: 'fixture', api: 'openai-completions', provider: 'openai',
      baseUrl: 'http://127.0.0.1:' + server.address().port + '/v1', input: ['text', 'image'], contextWindow: 8192,
      maxTokens: 512, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 } };
    const context = { messages: [{ role: 'user', content: '港口里有什么？', timestamp: 1 }] };
    const done = 'data: [DONE]\n\n';
    for (const [name, frames, tail, ending, reason] of [
      ['ordinary complete stream', [content, stop, usage], done, 'eof', 'stop'],
      ['clean EOF without sentinel', [content, stop, usage], '', 'eof', 'stop'],
      ['usage after stop', [content, stop, usage], '', 'reset', 'stop'],
      ['no reported usage', [content, stop], '', 'reset', 'stop'],
      ['text and stop in one event', [packet({ role: 'assistant', content: words }, 'stop')], '', 'reset', 'stop'],
      ['role then split words', [packet({ role: 'assistant' }), packet({ content: '两条船' }), packet({ content: '🛶回来了。' }), stop, usage], '', 'reset', 'stop'],
      ['corrected final counts', [content, { ...usage, usage: { prompt_tokens: 11, completion_tokens: 1 } }, stop, usage], '', 'reset', 'stop'],
      ['invisible controls only', [packet({ content: '\u200B\u2060' }), stop], '', 'reset', 'error'],
      ['unpaired surrogate only', [packet({ content: '\ud83d' }), stop], '', 'reset', 'error'],
      ['sentinel before disconnect', [content, stop, usage], done, 'reset', 'stop'],
      ['text without finish', [content], '', 'reset', 'error'],
      ['empty candidate', [packet({ role: 'assistant', content: '  ' }), stop], '', 'reset', 'error'],
      ['alternate candidate', [content, { ...stop, choices: [stop.choices[0], { ...stop.choices[0], index: 1 }] }], '', 'reset', 'error'],
      ['choice index changes', [content, { ...stop, choices: [{ ...stop.choices[0], index: 1 }] }], '', 'reset', 'error'],
      ['response id changes', [content, { ...stop, id: 'another-response' }], '', 'reset', 'error'],
      ['usage of another response', [content, stop, { ...usage, id: 'another-response' }], '', 'reset', 'error'],
      ['model changes', [content, { ...stop, model: 'another-model' }], '', 'reset', 'error'],
      ['creation timestamp changes', [content, { ...stop, created: 121 }], '', 'reset', 'error'],
      ['missing completion id', [content, { ...stop, id: undefined }], '', 'reset', 'error'],
      ['malformed count envelope', [content, { ...stop, usage: 'discard all' }], '', 'reset', 'error'],
      ['logprobs on choice', [content, { ...stop, choices: [{ ...stop.choices[0], logprobs: { content: [] } }] }], '', 'reset', 'error'],
      ['repeated stop', [content, stop, stop], '', 'reset', 'error'],
      ['text after stop', [content, stop, packet({ content: '还有一句。' })], '', 'reset', 'error'],
      ['refusal after stop', [content, stop, packet({ refusal: '不提供该内容。' })], '', 'reset', 'error'],
      ['error and fees together', [content, stop, { ...usage, error: { code: 'model_error', message: 'upstream issue' } }], '', 'reset', 'error'],
      ['another envelope with fees', [content, stop, { ...usage, alternatives: ['other'] }], '', 'reset', 'error'],
      ['reasoning alongside text', [packet({ content: words, reasoning_content: 'not displayed' }), stop], '', 'reset', 'error'],
      ['tool delta', [content, packet({ tool_calls: [{ index: 0, id: 'call-one', type: 'function', function: { name: 'clock', arguments: '{}' } }] }), stop], '', 'reset', 'error'],
      ['length cutoff', [content, packet({}, 'length')], '', 'reset', 'error'],
      ['content filter', [content, packet({}, 'content_filter')], '', 'reset', 'error'],
      ['incomplete event suffix', [content, stop, usage], 'data: {"choices":[', 'reset', 'error'],
      ['non-event response', [content, stop], '', 'wrong media', 'error'],
      ['partial HTTP status', [content, stop], '', 'partial status', 'error'],
      ['caller abort', [content, stop], '', 'abort', 'aborted'],
    ]) await t.test(name, async () => {
      const abort = new AbortController();
      normalEnd = ending === 'eof';
      status = ending === 'partial status' ? 206 : 200;
      media = ending === 'wrong media' ? 'text/plain' : 'text/event-stream; charset=utf-8';
      wire = frames.map(row => 'data: ' + JSON.stringify(row) + '\n\n').join('') + tail;
      const before = requests;
      let seen = 0;
      const out = await streamSimple(model, context, {
        apiKey: 'synthetic', maxRetries: 0, signal: abort.signal,
        onProviderStreamEvent() {
          if (++seen !== frames.length || normalEnd) return;
          if (ending === 'abort') abort.abort();
          else socket.destroy();
        },
      }).result();
      assert.equal(requests, before + 1);
      assert.equal(out.stopReason, reason, out.errorMessage);
      if (name === 'error and fees together') {
        assert.match(out.errorMessage, /upstream issue/);
      }
      if (reason === 'stop') {
        assert.equal(out.content.map(block => block.text).join(''), words);
        assert.equal(out.usage.output, frames.includes(usage) ? 6 : 0);
      }
    });
  });

test('a complete SSE separator keeps its meaning across physical reads', { skip: !prefix, timeout: 15000 }, async t => {
  const { streamSimple } = await import(pathToFileURL(resolve(prefix,
    'node_modules/@earendil-works/pi-ai/dist/api/openai-completions.js')));
  const words = '海上写着“error”🛶。';
  const frame = { id: 'chatcmpl-separated', object: 'chat.completion.chunk', created: 2, model: 'fixture' };
  const rows = [
    { ...frame, choices: [{ index: 0, delta: { role: 'assistant', content: words }, finish_reason: null }] },
    { ...frame, choices: [{ index: 0, delta: {}, finish_reason: 'stop' }] },
    { ...frame, choices: [], usage: { prompt_tokens: 10, completion_tokens: 2, total_tokens: 12 } },
  ];
  for (const [name, eol, extra, end, expect] of [
    ['CRLF last LF then disconnect', '\r\n', '', 'reset', 'stop'],
    ['CRLF last LF then clean EOF', '\r\n', '', 'end', 'stop'],
    ['LF last LF then disconnect', '\n', '', 'reset', 'stop'],
    ['LF last LF then clean EOF', '\n', '', 'end', 'stop'],
    ['adjacent CRLF blank lines then disconnect', '\r\n', '\r\n', 'reset', 'stop'],
    ['adjacent LF blank lines then disconnect', '\n', '\n', 'reset', 'stop'],
    ['adjacent CRLF blank lines then clean EOF', '\r\n', '\r\n', 'end', 'stop'],
    ['incomplete data after a CRLF blank line', '\r\n', '\r\ndata: {', 'reset', 'error'],
    ['incomplete comment after LF blank line', '\n', '\n:keepa', 'reset', 'error'],
  ]) await t.test(name, async () => {
    const all = Buffer.from(rows.map(row => 'data: ' + JSON.stringify(row) + eol + eol).join('') + extra);
    const beforeLast = Promise.withResolvers();
    let socket, consumed = 0, seen = 0, requests = 0;
    const server = createServer(async (req, res) => {
      requests++;
      socket = res.socket;
      req.resume();
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      res.write(all.subarray(0, -1));
      // The real HTTP reader must see the prefix before the last byte is sent.
      await beforeLast.promise;
      res.write(all.subarray(-1));
      if (end === 'end') res.end();
    });
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    t.after(async () => {
      beforeLast.resolve();
      server.closeAllConnections();
      await new Promise(resolve => server.close(resolve));
    });
    const model = { id: 'fixture', name: 'local', api: 'openai-completions', provider: 'openai',
      baseUrl: 'http://127.0.0.1:' + server.address().port + '/v1', input: ['text'], contextWindow: 8192, maxTokens: 512,
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 } };
    const context = { messages: [{ role: 'user', content: '船在哪里？', timestamp: 1 }] };
    const reply = await streamSimple(model, context, { apiKey: 'fixture', maxRetries: 0, onProviderStreamEvent() { seen++; },
      async fetch(input, init) {
        const response = await fetch(input, init);
        const reader = response.body.getReader();
        return new Response(new ReadableStream({ async pull(controller) {
          if (consumed === all.length && end === 'reset') socket.destroy();
          try {
            const part = await reader.read();
            if (part.done) return controller.close();
            consumed += part.value.length;
            if (consumed === all.length - 1) beforeLast.resolve();
            controller.enqueue(part.value);
          } catch (error) { controller.error(error); }
        }, cancel(reason) { return reader.cancel(reason); } }, { highWaterMark: 0 }), { status: response.status, headers: response.headers });
      },
    }).result();
    assert.equal(consumed, all.length);
    assert.equal(seen, rows.length);
    assert.equal(requests, 1);
    assert.equal(reply.stopReason, expect, reply.errorMessage);
    if (expect === 'stop') {
      assert.equal(reply.content[0].text, words);
      assert.deepEqual([reply.usage.input, reply.usage.output], [10, 2]);
    }
  });
});
