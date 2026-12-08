import { expect, it } from 'vitest';
import { usageV4 } from '../src/usage-v4';
import { FakeDataset, makeEnv } from './fakes';

const now = Date.parse('2026-11-20T16:00:00Z');
const daily = JSON.stringify({
  v: 4, iid: Buffer.alloc(16, 123).toString('base64url'), day: '2026-11-20', app: '1.0.21',
  platform: 'android', maker: '', model: '', rom: '', base: [1, 0],
});

async function post(source: string) {
  const dataset = new FakeDataset();
  const { env } = makeEnv({ USAGE_SECRET: 'synthetic-v4-secret-for-tests', USAGE_V4: dataset });
  const response = await usageV4(new Request('https://go.dshtui.com/api/usage/v4', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: source,
  }), env, now);
  return { response, body: await response.text(), points: dataset.points };
}

it('rejects a repeated JSON key before writing a daily usage row', async () => {
  const control = await post(daily);
  expect(control.response.status).toBe(204);
  expect(control.points).toHaveLength(1);
  const result = await post(daily.replace('"v":4', '"v":4,"v":4'));
  expect(result.response.status).toBe(400);
  expect(JSON.parse(result.body)).toEqual({ error: 'invalid_usage_v4' });
  expect(result.points).toHaveLength(0);
});

it.each([
  ['day', daily.replace('"day":"2026-11-20"', '"day":"2026-11-20","day":"2026-11-20"')],
  ['escaped name', daily.replace('"v":4', '"\\u0076":4,"v":4')],
])('rejects a duplicate %s without writing points', async (_name, source) => {
  const result = await post(source);
  expect(result.response.status).toBe(400);
  expect(JSON.parse(result.body)).toEqual({ error: 'invalid_usage_v4' });
  expect(result.points).toHaveLength(0);
});

it('allows the same names in separate source objects but rejects a duplicate within one', async () => {
  const empty = { counts: Array(13).fill(0), values: Array(10).fill(0) };
  const source = JSON.stringify({ ...JSON.parse(daily), chat_log: empty, extra: { tavern: empty, companion: empty } });
  const control = await post(source);
  expect(control.response.status).toBe(204);
  expect(control.points).toHaveLength(7);
  const result = await post(source.replace('"counts":', '"counts":' + JSON.stringify(empty.counts) + ',"counts":'));
  expect(result.response.status).toBe(400);
  expect(JSON.parse(result.body)).toEqual({ error: 'invalid_usage_v4' });
  expect(result.points).toHaveLength(0);
});

it('checks overwritten members whose string values contain escaped quotes and object punctuation', async () => {
  const overwritten = '\\' + '"{}:"' + '\\\\';
  const source = daily.replace('"maker":""', '"maker":' + JSON.stringify(overwritten) + ',"maker":""');
  const result = await post(source);
  expect(result.response.status).toBe(400);
  expect(JSON.parse(result.body)).toEqual({ error: 'invalid_usage_v4' });
  expect(result.points).toHaveLength(0);
});

it('preserves a leading UTF-8 BOM and an escaped unique key in a valid report', async () => {
  const result = await post('\ufeff' + daily.replace('"v":4', '"\\u0076":4'));
  expect(result.response.status).toBe(204);
  expect(result.body).toBe('');
  expect(result.points).toHaveLength(1);
});

it('keeps JSON syntax failures separate from invalid report fields', async () => {
  for (const [source, error] of [
    ['{', 'bad_json'],
    [daily.replace('"v":4', '"v":1e400'), 'invalid_usage_v4'],
  ] as const) {
    const result = await post(source);
    expect(result.response.status).toBe(400);
    expect(JSON.parse(result.body)).toEqual({ error });
    expect(result.points).toHaveLength(0);
  }
});
