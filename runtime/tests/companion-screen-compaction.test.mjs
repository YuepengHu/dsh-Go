import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { rm } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { createCompanionScreenLines } from '../bridge/dsh-go-bridge/lib/companion/screen-lines.js';
import { createFixture, textResponse } from './fixtures/companion-recall-engine.mjs';

const options = { skip: !process.env.DSH_PREFIX && 'DSH_PREFIX must name the patched runtime', timeout: 15000 };
const hidden = '[动作:收起旧船票]', spoken = '末班船已经进港。', detail = '橙色靠岸灯';
const human = '普通用户引用了[动作:举手]。';
const normalReply = '普通助手原样引用了[表情:笑]。';
const mistaken = '摘要将收起旧船票记成说过的话。';
const timing = Date.UTC(2026, 11, 6, 12);
const originalEvents = session => session.snapshotEvents().filter(event =>
  event.type === 'assistant/message' && event.data.message.id.startsWith('screen:'));

async function installJournal(f) {
  await f.ctx.plugin(await f.engine.load('dsh-session-persistence-jsonl'), {
    root: join(f.home, 'sessions'), compression: 'none', listConcurrency: 1,
  }).await();
}

async function resume(f, id) {
  const { agent } = await f.ctx.agents.resume({ resumeSessionId: id, agentOptions: f.route,
    setup: async ctx => { await f.ctx.agentPresets.mount(ctx, 'dsh-go-companion-full'); } });
  return agent;
}

for (const shape of ['ordinary words', 'words with an action', 'corrected action', 'corrected action outside region',
  'action on a retired surface', 'words with an action under automatic pressure',
  'historical direction without observation', 'historical direction without observation under automatic pressure',
  'historical direction with observation', 'historical direction with an invisible observation']) {
  test(`the Host compacts the selected displayed screen words: ${shape}`, options, async () => {
    let first, second, cold;
    const automatic = shape.includes('automatic') || shape.includes('outside');
    const corrected = shape.startsWith('corrected');
    const outside = shape.includes('outside'), retired = shape.includes('retired');
    const bare = shape.startsWith('historical direction');
    const readable = shape === 'historical direction with observation';
    const summaries = [], ordinary = [];
    try {
      first = await createFixture({ withRecall: false, keepHome: true });
      await installJournal(first);
      const { agent } = await first.createAgent('SCREEN_BEFORE_COMPACTION');
      const id = agent.id;
      const screenId = `screen:${id}:${randomUUID()}`;
      const text = corrected || bare ? hidden : shape === 'ordinary words' ? spoken : hidden + spoken;
      const observation = !bare || readable ? detail : shape.includes('invisible') ? '\u200B' : undefined;
      const line = { sessionId: id, id: screenId, text, ...(observation ? { saw: observation } : {}), saidAtUtc: timing,
        source: { provider: 'historical-screen', model: 'spoken-model' } };
      // Older bridges could persist an expression even when the bubble showed no words.
      assert.equal((await agent.dshGoAppendScreenLine(line)).status, 'appended');
      assert.equal(await first.ctx.sessions.flush(agent.session), true);
      await first.dispose();

      second = await createFixture({ withRecall: false, home: first.home, keepHome: true, transport(request) {
        const sent = JSON.stringify(request.body.messages);
        if (sent.includes('You are now acting as a compaction engine')) {
          summaries.push(sent);
          return textResponse(sent.includes(hidden) ? mistaken : '总结了当前所选的话。');
        }
        ordinary.push(sent);
        return textResponse(normalReply);
      } });
      await installJournal(second);
      const active = await resume(second, id);
      const screen = createCompanionScreenLines({ ctx: second.ctx });
      const initial = originalEvents(active.session)[0];
      let wordsSeq;
      if (corrected) {
        assert.equal((await screen.append({ ...line, text: spoken })).status, 'appended');
        wordsSeq = originalEvents(active.session)[1].seq;
      }
      if (retired) {
        active.session.append('user/message', second.input('替换后的当前上下文。'), {
          surfaceOp: { op: 'replace', startSeq: initial.seq, endSeq: initial.seq }, sourceEventSeqs: [initial.seq],
        });
      }
      await second.send(active, human);
      const originalRecords = originalEvents(active.session);
      // A second completed turn places an ordinary assistant reply inside the summary span.
      await second.send(active, '继续。');
      assert.equal(ordinary.length, 2);
      second.ctx.provide('tokenMeter', {
        measure(session) {
          const compacted = session.snapshotEvents().some(event => event.type === 'compaction/end');
          const nodes = session.surface.nodes.map(seq => {
            const tokens = compacted || outside && seq > wordsSeq ? 1 : 1024;
            return { seq, tokens, heuristicTokens: tokens };
          });
          return { nodes, totalTokens: nodes.reduce((sum, node) => sum + node.tokens, 0) };
        },
        estimateMessage: () => 1,
      });
      const { BasicCompactionEngine } = await second.engine.load('dsh-compaction-basic');
      const compaction = new BasicCompactionEngine(second.ctx, {
        auto: automatic, thresholdRatio: 0.1, headroomTokens: 1, retainTokens: outside ? 256 : 0, maxTokens: 128,
      });
      if (automatic) await second.send(active, '自动压缩后继续。');
      else assert(await compaction.compactNow(active, new AbortController().signal));
      assert.equal(summaries.length, 1);
      assert.equal(await second.ctx.sessions.flush(active.session), true);
      // Nothing about presenting or summarizing a transcript rewrites its original record.
      assert.deepEqual(originalEvents(active.session), originalRecords);
      assert.equal(originalRecords[0].data.message.content[0].text, text);
      screen.dispose();
      await second.dispose();

      cold = await createFixture({ withRecall: false, home: first.home, keepHome: true });
      await installJournal(cold);
      const restored = await resume(cold, id);
      assert.deepEqual(originalEvents(restored.session), originalRecords);
      await cold.send(restored, '重新打开后接着聊。');
      const next = JSON.stringify(cold.requests[0].body.messages);
      assert.equal(summaries[0].includes(hidden), false, 'the summary provider received unspoken screen words');
      assert.equal(next.includes(mistaken), false, 'a checkpoint brought the hidden words into a new conversation turn');
      assert.equal(summaries[0].includes(spoken), !outside && !retired && !bare);
      assert.equal(summaries[0].includes(detail), false, 'screen detail is a request-only annotation');
      assert.equal(summaries[0].includes(normalReply), !outside);
      assert.equal(summaries[0].includes(human), !outside);
      assert.equal(ordinary[0].includes(hidden), readable);
      if (readable) assert(ordinary[0].includes(detail), 'ordinary history retains its own readable observation');
      assert.equal(ordinary[0].includes(spoken), !retired && !bare);
      assert.equal(next.includes(spoken), outside, 'a correction outside the compacted span remains selected once');
      assert.equal(next.includes('总结了当前所选的话。'), true);
    } finally {
      for (const f of [cold, second, first]) await f?.dispose();
      if (first) await rm(first.home, { recursive: true, force: true });
    }
  });
}
