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

  private live(now: number): Delivery[] {
    return (this.state.storage.kv.get<Delivery[]>('deliveries') ?? []).filter(d => d.at > now - HOUR);
  }

  // The Worker calls this only after accepting a non-empty, bounded frame.
  async fetch(request: Request): Promise<Response> {
    const bytes = Number(await request.text());
    const now = this.now();
    const live = this.live(now);
    if (live.length >= MAX_POSTS || live.reduce((sum, d) => sum + d.bytes, bytes) > MAX_BYTES) {
      return json(429, { error: 'rate_limited' });
    }
    live.push({ at: now, bytes });
    this.state.storage.kv.put('deliveries', live);
    if (live.length === 1) await this.state.storage.setAlarm(now + HOUR);
    return new Response(null, { status: 204 });
  }

  async alarm(): Promise<void> {
    const live = this.live(this.now());
    if (!live.length) return this.state.storage.deleteAll();
    this.state.storage.kv.put('deliveries', live);
    await this.state.storage.setAlarm(live[0]!.at + HOUR);
  }
}
