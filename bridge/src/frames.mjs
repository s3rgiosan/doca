import { endianness } from 'node:os';

/** Chrome sends each message as a 32-bit length in native byte order, then that many bytes of UTF-8 JSON. */
const LITTLE = endianness() === 'LE';
/** The largest message the host sends to the browser. Chrome refuses larger ones. */
export const MAX_TO_BROWSER = 1024 * 1024;
/** The largest message the host reads from the browser. Doca's replies are far smaller. */
export const MAX_FROM_BROWSER = 64 * 1024 * 1024;

/** Encodes one message for the browser. Throws when it is too large. */
export function encodeFrame(message) {
  const body = Buffer.from(JSON.stringify(message), 'utf8');
  if (body.length > MAX_TO_BROWSER) {
    throw new Error(`The message is ${body.length} bytes; the browser accepts at most ${MAX_TO_BROWSER}.`);
  }
  const head = Buffer.alloc(4);
  if (LITTLE) {
    head.writeUInt32LE(body.length);
  } else {
    head.writeUInt32BE(body.length);
  }
  return Buffer.concat([head, body]);
}

/**
 * Returns a function that takes chunks of a framed stream and calls `onMessage` for each whole message.
 * A frame that is too large or not JSON calls `onError` and stops the reader, because the stream has lost its place.
 */
export function createFrameReader(onMessage, onError) {
  let buffer = Buffer.alloc(0);
  let broken = false;
  return (chunk) => {
    if (broken) {
      return;
    }
    buffer = Buffer.concat([buffer, chunk]);
    while (buffer.length >= 4) {
      const length = LITTLE ? buffer.readUInt32LE(0) : buffer.readUInt32BE(0);
      if (length > MAX_FROM_BROWSER) {
        broken = true;
        onError(new Error(`A frame of ${length} bytes is too large.`));
        return;
      }
      if (buffer.length < 4 + length) {
        return;
      }
      const body = buffer.subarray(4, 4 + length).toString('utf8');
      buffer = buffer.subarray(4 + length);
      let message;
      try {
        message = JSON.parse(body);
      } catch {
        broken = true;
        onError(new Error('A frame is not valid JSON.'));
        return;
      }
      onMessage(message);
    }
  };
}

/**
 * Returns a function that takes chunks of newline-separated JSON and calls `onMessage` for each line.
 * A line longer than `maxLine` calls `onError`. A line that is not JSON calls `onError` and the reading goes on.
 */
export function createLineReader(onMessage, onError, maxLine = 4 * 1024 * 1024) {
  let pending = '';
  return (chunk) => {
    pending += chunk.toString('utf8');
    let index = pending.indexOf('\n');
    while (index !== -1) {
      const line = pending.slice(0, index).trim();
      pending = pending.slice(index + 1);
      if (line !== '') {
        try {
          onMessage(JSON.parse(line));
        } catch {
          onError(new Error('A line is not valid JSON.'));
        }
      }
      index = pending.indexOf('\n');
    }
    if (pending.length > maxLine) {
      pending = '';
      onError(new Error('A line is too long.'));
    }
  };
}
