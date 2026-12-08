// A single rolling hour across all recipients and Cloudflare locations.
// Only the digest used to name the object leaves the ingress Worker.
import { json } from './api';

const HOUR = 3_600_000;
const MAX_POSTS = 128;
const MAX_BYTES = 256 * 1024;

interface Delivery { at: number; bytes: number }

export class FishMailQuota {
  now = () => Date.now();

  constructor(private readonly state: DurableObjectState) {}

  private window(): { live: Delivery[]; now: number } {
    const deliveries = this.state.storage.kv.get<Delivery[]>('deliveries') ?? [];
    // Stored order is admission order. Older objects may contain raw clock
    // readings from before a correction; never age a later admission first.
    let last = -Infinity;
    for (const d of deliveries) {
      d.at = Math.max(last, d.at);
      last = d.at;
    }
    const now = Math.max(this.now(), last);
    return { live: deliveries.filter(d => d.at > now - HOUR), now };
  }

  // The Worker calls this only after accepting a non-empty, bounded frame.
  async fetch(request: Request): Promise<Response> {
    const bytes = Number(await request.text());
    const { live, now } = this.window();
    if (live.length >= MAX_POSTS || live.reduce((sum, d) => sum + d.bytes, bytes) > MAX_BYTES) {
      return json(429, { error: 'rate_limited' });
    }
    live.push({ at: now, bytes });
    this.state.storage.kv.put('deliveries', live);
    if (live.length === 1) await this.state.storage.setAlarm(now + HOUR);
    return new Response(null, { status: 204 });
  }

  async alarm(): Promise<void> {
    const { live } = this.window();
    if (!live.length) return this.state.storage.deleteAll();
    this.state.storage.kv.put('deliveries', live);
    await this.state.storage.setAlarm(live[0]!.at + HOUR);
  }
}
