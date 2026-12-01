#!/usr/bin/env node
/**
 * Registers the native messaging host with Chromium browsers, so that Doca can start it.
 * It writes a small launcher with the absolute path of this Node.js, because the browser starts the
 * host without the user's shell setup, and a manifest that lets only Doca use the host.
 */
import { chmodSync, existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, platform } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { DOCA_EXTENSION_ID, docaHome, HOST_NAME } from './paths.mjs';

/** The per-user NativeMessagingHosts folder of each browser. */
export function browserDirs(os = platform(), home = homedir()) {
  if (os === 'darwin') {
    const support = join(home, 'Library', 'Application Support');
    return {
      chrome: join(support, 'Google', 'Chrome', 'NativeMessagingHosts'),
      chromium: join(support, 'Chromium', 'NativeMessagingHosts'),
      brave: join(support, 'BraveSoftware', 'Brave-Browser', 'NativeMessagingHosts'),
    };
  }
  if (os === 'linux') {
    const config = join(home, '.config');
    return {
      chrome: join(config, 'google-chrome', 'NativeMessagingHosts'),
      chromium: join(config, 'chromium', 'NativeMessagingHosts'),
      brave: join(config, 'BraveSoftware', 'Brave-Browser', 'NativeMessagingHosts'),
    };
  }
  throw new Error('doca-bridge install supports macOS and Linux. On Windows the host is registered in the registry, which this installer does not do.');
}

export function hostManifest(launcherPath, extensionId = DOCA_EXTENSION_ID) {
  return {
    name: HOST_NAME,
    description: 'Doca bridge: passes requests from local apps and agents to Doca.',
    path: launcherPath,
    type: 'stdio',
    allowed_origins: [`chrome-extension://${extensionId}/`],
  };
}

const quote = (text) => `'${String(text).replace(/'/g, `'\\''`)}'`;

export function launcherScript(nodePath, hostPath) {
  return `#!/bin/sh\nexec ${quote(nodePath)} ${quote(hostPath)} "$@"\n`;
}

/**
 * Returns a Node.js path that survives an upgrade. Homebrew runs Node.js from a folder named after its
 * version (`<prefix>/Cellar/node/<version>/bin/node`), which an upgrade removes; `<prefix>/bin/node`
 * always points to the current version.
 */
export function stableNodePath(execPath = process.execPath, exists = existsSync) {
  const match = execPath.match(/^(.*)\/Cellar\/node(@[^/]+)?\/[^/]+\/bin\/node$/);
  if (!match) {
    return execPath;
  }
  const linked = match[2] ? `${match[1]}/opt/node${match[2]}/bin/node` : `${match[1]}/bin/node`;
  return exists(linked) ? linked : execPath;
}

/** Writes the launcher and the manifests. Returns the paths it wrote. */
export function install({ browsers, extensionId = DOCA_EXTENSION_ID, nodePath = stableNodePath(), os = platform(), home = homedir() }) {
  const dirs = browserDirs(os, home);
  const hostPath = join(dirname(fileURLToPath(import.meta.url)), 'host.mjs');
  const binDir = join(docaHome(), 'bin');
  mkdirSync(binDir, { recursive: true, mode: 0o700 });
  const launcher = join(binDir, 'doca-host');
  writeFileSync(launcher, launcherScript(nodePath, hostPath), { mode: 0o700 });
  chmodSync(launcher, 0o700);
  const written = [launcher];
  for (const browser of browsers) {
    const dir = dirs[browser];
    if (!dir) {
      throw new Error(`Unknown browser "${browser}". Use ${Object.keys(dirs).join(', ')}.`);
    }
    mkdirSync(dir, { recursive: true });
    const file = join(dir, `${HOST_NAME}.json`);
    writeFileSync(file, `${JSON.stringify(hostManifest(launcher, extensionId), null, 2)}\n`, { mode: 0o644 });
    written.push(file);
  }
  return written;
}

export function uninstall({ browsers, os = platform(), home = homedir() }) {
  const dirs = browserDirs(os, home);
  const removed = [];
  for (const browser of browsers) {
    const file = join(dirs[browser], `${HOST_NAME}.json`);
    if (existsSync(file)) {
      rmSync(file);
      removed.push(file);
    }
  }
  return removed;
}

const USAGE = `Usage: doca-bridge <install|uninstall|status> [--browser chrome|chromium|brave|all] [--extension-id <id>]

install    Register the Doca bridge with the browser (default: chrome).
uninstall  Remove the registration.
status     Show which browsers have it.`;

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  try {
    const { values, positionals } = parseArgs({
      args: process.argv.slice(2),
      allowPositionals: true,
      options: { browser: { type: 'string', multiple: true }, 'extension-id': { type: 'string' }, help: { type: 'boolean', short: 'h' } },
    });
    const [verb] = positionals;
    const all = Object.keys(browserDirs());
    const browsers = (values.browser ?? ['chrome']).flatMap((b) => (b === 'all' ? all : [b]));
    if (values.help || !verb) {
      process.stdout.write(`${USAGE}\n`);
    } else if (verb === 'install') {
      for (const path of install({ browsers, extensionId: values['extension-id'] })) {
        process.stdout.write(`wrote ${path}\n`);
      }
      process.stdout.write('Now turn on Settings > Connections in Doca. Restart the browser if Doca says the bridge is not reachable.\n');
    } else if (verb === 'uninstall') {
      const removed = uninstall({ browsers });
      process.stdout.write(removed.length ? removed.map((p) => `removed ${p}`).join('\n') + '\n' : 'Nothing to remove.\n');
    } else if (verb === 'status') {
      const dirs = browserDirs();
      for (const browser of all) {
        const file = join(dirs[browser], `${HOST_NAME}.json`);
        process.stdout.write(`${browser}: ${existsSync(file) ? `installed (${file})` : 'not installed'}\n`);
      }
    } else {
      throw new Error(`Unknown command "${verb}".`);
    }
  } catch (error) {
    process.stderr.write(`${error.message}\n`);
    process.exit(1);
  }
}
