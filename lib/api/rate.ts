import { ApiError } from './types';

/** Commands per client per minute. */
export const RATE_LIMIT = 60;
const WINDOW_MS = 60_000;

/**
 * Counts commands per client in a sliding minute. The counts live in memory only, so they start again
 * when the service worker restarts; the limit guards against a runaway client, not an attacker.
 */
export function createRateLimiter(limit = RATE_LIMIT) {
  const seen = new Map<string, number[]>();
  return (clientId: string, now: number): void => {
    const recent = (seen.get(clientId) ?? []).filter((at) => now - at < WINDOW_MS);
    if (recent.length >= limit) {
      seen.set(clientId, recent);
      throw new ApiError('rate_limited', `Too many commands. Doca accepts ${limit} per minute from one client.`);
    }
    recent.push(now);
    seen.set(clientId, recent);
  };
}
