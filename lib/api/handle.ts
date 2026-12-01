import type { BrowserPort } from '../browser/port';
import { authorize, isApiEnabled, touchClient } from './clients';
import { runCommand } from './commands';
import { createRateLimiter } from './rate';
import { ApiError, COMMAND_SCOPE, type ApiReply } from './types';
import { parseCommand, parseEnvelope } from './validate';

/**
 * Handles one request from any transport. The steps run in this order, so that a client learns
 * nothing about the workspaces before the user allows it:
 * the API is on, the envelope is valid, the client is known and allowed, the rate is under the limit,
 * the command is valid, and the client has the command's scope.
 */
export function createApiHandler(port: BrowserPort, limit = createRateLimiter()) {
  return async (raw: unknown, now: number): Promise<ApiReply> => {
    try {
      if (!(await isApiEnabled())) {
        throw new ApiError('disabled', 'The Doca command API is off. Turn it on in Doca Settings, under Connections.');
      }
      const envelope = parseEnvelope(raw);
      const client = await touchClient(envelope.client, now);
      if (client.status !== 'allowed') {
        authorize(client, 'read');
      }
      limit(client.id, now);
      const command = parseCommand(envelope.command);
      authorize(client, COMMAND_SCOPE[command.type]);
      const value = await runCommand(port, command, { id: client.id, name: client.name }, now);
      return { ok: true, value: value ?? null };
    } catch (error) {
      if (error instanceof ApiError) {
        return { ok: false, error: { code: error.code, message: error.message } };
      }
      return { ok: false, error: { code: 'failed', message: error instanceof Error ? error.message : String(error) } };
    }
  };
}
