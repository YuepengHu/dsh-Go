// A single rolling hour across all recipients and Cloudflare locations.
// Only the digest used to name the object leaves the ingress Worker.
import { json } from './api';

const HOUR = 3_600_000;
const MAX_POSTS = 128;
const MAX_BYTES = 256 * 1024;

export class FishMailQuota {
  now = () => Date.now();

  constructor(private readonly state: DurableObjectState) {
    state.storage.sql.exec('CREATE TABLE IF NOT EXISTS deliveries (at INTEGER NOT NULL, bytes INTEGER NOT NULL)');
  }

  // The Worker calls this only after accepting a non-empty, bounded frame.
  async fetch(request: Request): Promise<Response> {
    const bytes = Number(await request.text());
    const now = this.now();
    const sql = this.state.storage.sql;
    sql.exec('DELETE FROM deliveries WHERE at <= ?', now - HOUR);
    const { count, total } = sql.exec<{ count: number; total: number }>(
      'SELECT COUNT(*) AS count, COALESCE(SUM(bytes), 0) AS total FROM deliveries',
    ).one();
    if (count >= MAX_POSTS || total + bytes > MAX_BYTES) return json(429, { error: 'rate_limited' });
    sql.exec('INSERT INTO deliveries VALUES (?, ?)', now, bytes);
    if (count === 0) await this.state.storage.setAlarm(now + HOUR);
    return new Response(null, { status: 204 });
  }

  async alarm(): Promise<void> {
    const sql = this.state.storage.sql;
    sql.exec('DELETE FROM deliveries WHERE at <= ?', this.now() - HOUR);
    const { first } = sql.exec<{ first: number | null }>('SELECT MIN(at) AS first FROM deliveries').one();
    if (first !== null) await this.state.storage.setAlarm(first + HOUR);
    else await this.state.storage.deleteAll();
  }
}
