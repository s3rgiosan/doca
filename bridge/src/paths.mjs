import { readdirSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

/** The name of the native messaging host. Doca connects to this name. */
export const HOST_NAME = 'io.github.s3rgiosan.doca';

/**
 * Doca's extension ID. The `key` in Doca's manifest fixes it in every Chromium browser: it is the first
 * 32 hex digits of the SHA-256 of the key, written with the letters a to p. A test checks it against the key.
 */
export const DOCA_EXTENSION_ID = 'amgfiklccheliknilepbhfihobjniiim';

/** The bridge's own folder. `DOCA_HOME` changes it, for tests or a second setup. */
export function docaHome() {
  return process.env.DOCA_HOME || join(homedir(), '.doca');
}

/** Each running host listens on its own socket here, because each browser starts its own host. */
export function runDir() {
  return join(docaHome(), 'run');
}

export function socketPathFor(pid) {
  return join(runDir(), `host-${pid}.sock`);
}

/** The sockets in the run folder, newest first. Some can belong to hosts that stopped. */
export function listSockets() {
  let names;
  try {
    names = readdirSync(runDir());
  } catch {
    return [];
  }
  return names
    .filter((name) => /^host-\d+\.sock$/.test(name))
    .map((name) => join(runDir(), name))
    .map((path) => {
      try {
        return { path, at: statSync(path).mtimeMs };
      } catch {
        return null;
      }
    })
    .filter((entry) => entry !== null)
    .sort((a, b) => b.at - a.at)
    .map((entry) => entry.path);
}
