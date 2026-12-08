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
  expect(result.points).toHaveLength(0);
});
