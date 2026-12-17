import { describe, expect, it } from 'vitest';
import { sendExtensionMessage } from '../../src/core/messaging/transport';
import {
  createRequestId,
  createSuccessResult,
  isExtensionMessage,
  isMessageResult,
} from '../../src/core/messaging/validator';

describe('messaging validator & transport', () => {
  it('validates all supported Phase 1 message types and rejects malformed payloads', () => {
    expect(
      isExtensionMessage({
        type: 'PING_BACKGROUND',
        requestId: '123',
        sentAt: '2026-12-17T00:00:00.000Z',
      }),
    ).toBe(true);

    expect(
      isExtensionMessage({
        type: 'PING_OFFSCREEN',
        requestId: '124',
        sentAt: '2026-12-17T00:00:00.000Z',
      }),
    ).toBe(true);

    expect(
      isExtensionMessage({
        type: 'OFFSCREEN_READY',
        readyAt: '2026-12-17T00:00:00.000Z',
      }),
    ).toBe(true);

    expect(
      isExtensionMessage({
        type: 'HEALTH_CHECK',
        requestId: '125',
        sentAt: '2026-12-17T00:00:00.000Z',
      }),
    ).toBe(true);

    expect(isExtensionMessage(null)).toBe(false);
    expect(isExtensionMessage({ type: 'UNKNOWN_TYPE' })).toBe(false);
    expect(isExtensionMessage({ type: 'PING_BACKGROUND', requestId: '' })).toBe(false);
  });

  it('validates structured MessageResult payloads', () => {
    const okResult = createSuccessResult({ ping: 'pong' });
    expect(isMessageResult(okResult)).toBe(true);
    expect(isMessageResult({ ok: true })).toBe(false);
  });

  it('returns TIMEOUT error when the target context does not respond in time', async () => {
    const result = await sendExtensionMessage(
      {
        type: 'PING_BACKGROUND',
        requestId: createRequestId(),
        sentAt: new Date().toISOString(),
      },
      {
        timeoutMs: 25,
        targetContext: 'background',
        sender: {
          sendMessage: () => new Promise(() => {}),
        },
      },
    );

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.code).toBe('TIMEOUT');
      expect(result.error.context).toBe('background');
    }
  });

  it('returns OFFSCREEN_UNAVAILABLE when offscreen receiver does not exist', async () => {
    const result = await sendExtensionMessage(
      {
        type: 'PING_OFFSCREEN',
        requestId: createRequestId(),
        sentAt: new Date().toISOString(),
      },
      {
        targetContext: 'offscreen',
        sender: {
          sendMessage: () =>
            Promise.reject(new Error('Could not establish connection. Receiving end does not exist.')),
        },
      },
    );

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.code).toBe('OFFSCREEN_UNAVAILABLE');
      expect(result.error.context).toBe('offscreen');
    }
  });

  it('returns INVALID_MESSAGE when receiver replies with an unstructured value', async () => {
    const result = await sendExtensionMessage(
      {
        type: 'PING_BACKGROUND',
        requestId: createRequestId(),
        sentAt: new Date().toISOString(),
      },
      {
        targetContext: 'background',
        sender: {
          sendMessage: async () => 'unexpected-string',
        },
      },
    );

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.code).toBe('INVALID_MESSAGE');
    }
  });
});
