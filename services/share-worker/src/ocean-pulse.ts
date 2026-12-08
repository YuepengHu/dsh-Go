import { json, readCapped } from './api';
import type { Env } from './env';
import { burstAllowed, clientKey } from './limits';
import { deviceCode, nextDayStart } from './stats';

const ONLINE_MS = 5 * 60_000;
const DAY_MS = 86_400_000;

export class OceanPulse {
  now = () => Date.now();
  private midnight = 0;

  constructor(private readonly state: DurableObjectState) {
    const sql = state.storage.sql;
    sql.exec('CREATE TABLE IF NOT EXISTS devices (code TEXT PRIMARY KEY, last_seen INTEGER NOT NULL)');
    sql.exec('CREATE INDEX IF NOT EXISTS devices_seen ON devices(last_seen)');
  }

  private clearOldDays(midnight: number): void {
    this.state.storage.sql.exec('DELETE FROM devices WHERE last_seen < ?', midnight - DAY_MS);
  }

  async fetch(request: Request): Promise<Response> {
    const at = this.now();
    const midnight = nextDayStart(at);
    const sql = this.state.storage.sql;
    const schedule = midnight !== this.midnight;
    if (schedule) this.clearOldDays(midnight);

    // Only the outer Worker supplies these headers. The timestamp belongs to
    // the salt that produced the code, even if the RPC arrived after midnight.
    const code = request.headers.get('X-Pulse-Code');
    const seenAt = Number(request.headers.get('X-Pulse-Time'));
    if (code && nextDayStart(seenAt) === midnight) {
      sql.exec(
        'INSERT INTO devices (code, last_seen) VALUES (?, ?) ON CONFLICT(code) DO UPDATE SET last_seen = excluded.last_seen WHERE excluded.last_seen > devices.last_seen',
        code, Math.min(seenAt, at),
      );
    }
    const counts = sql.exec<{ online: number; today: number }>(
      'SELECT (SELECT COUNT(*) FROM devices WHERE last_seen >= ?) AS online, (SELECT COUNT(*) FROM devices) AS today',
      at - ONLINE_MS,
    ).one();

    if (schedule) {
      await this.state.storage.setAlarm(midnight);
      this.midnight = midnight;
    }
    return json(200, { ...counts, at }, request.method === 'GET' ? { 'Cache-Control': 'public, max-age=15' } : {});
  }

  async alarm(): Promise<void> {
    const midnight = nextDayStart(this.now());
    this.clearOldDays(midnight);
    this.midnight = 0;
    // A delayed or retried alarm must preserve today's first heartbeat and
    // leave a cleanup scheduled for its day, even if the object is evicted.
    if (this.state.storage.sql.exec('SELECT 1 FROM devices LIMIT 1').toArray().length) {
      await this.state.storage.setAlarm(midnight);
      this.midnight = midnight;
    }
  }
}

export async function oceanPulse(request: Request, env: Env): Promise<Response> {
  const { method } = request;
  if (method !== 'POST' && method !== 'GET') return json(405, { error: 'bad_request' }, { Allow: 'GET, POST' });
  if (!env.OCEAN_PULSE) return json(404, { error: 'not_found' });
  if (!(await burstAllowed(env.READ_LIMIT, `pulse:${clientKey(request)}`))) {
    return json(429, { error: 'rate_limited' }, { 'Retry-After': '60' });
  }

  const headers = new Headers();
  if (method === 'POST') {
    if (request.body && !(await readCapped(request, 0))) return json(400, { error: 'bad_request' });
    const now = Date.now();
    const code = await deviceCode(env, request, now);
    if (code) {
      headers.set('X-Pulse-Time', String(now));
      headers.set('X-Pulse-Code', code);
    }
  }
  const stub = env.OCEAN_PULSE.get(env.OCEAN_PULSE.idFromName('global'));
  return stub.fetch('https://ocean-pulse/', { method, headers });
}
