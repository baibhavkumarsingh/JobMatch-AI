import { describe, expect, it } from 'vitest';
import { createBackgroundMessageRouter } from '../../src/core/background/router';
import { createRequestId } from '../../src/core/messaging/validator';
import { createOffscreenMessageHandler } from '../../src/core/offscreen/handler';
import type { LocalStorageAdapter } from '../../src/storage/extension-state';

function createMemoryStorageAdapter(): LocalStorageAdapter {
  const map = new Map<string, unknown>();
  return {
    get: async (keys) => {
      const out: Record<string, unknown> = {};
      for (const k of keys) {
        out[k] = map.get(k);
      }
      return out;
    },
    set: async (items) => {
      for (const [k, v] of Object.entries(items)) {
        map.set(k, v);
      }
    },
  };
}

describe('Background & Offscreen message routing', () => {
  it('responds to PING_BACKGROUND and OFFSCREEN_READY', async () => {
    const storageAdapter = createMemoryStorageAdapter();
    const router = createBackgroundMessageRouter({
      browserTarget: 'edge',
      storageAdapter,
    });

    const readyRes = await router({
      type: 'OFFSCREEN_READY',
      readyAt: '2026-12-17T12:00:00.000Z',
    });
    expect(readyRes?.ok).toBe(true);

    const pingRes = await router({
      type: 'PING_BACKGROUND',
      requestId: createRequestId(),
      sentAt: new Date().toISOString(),
    });
    expect(pingRes?.ok).toBe(true);
    if (pingRes?.ok && pingRes.data && 'serviceWorkerActive' in pingRes.data) {
      expect(pingRes.data.browserTarget).toBe('edge');
      expect(pingRes.data.serviceWorkerActive).toBe(true);
    }
  });

  it('ignores PING_OFFSCREEN in background and handles it in offscreen handler', async () => {
    const storageAdapter = createMemoryStorageAdapter();
    const bgRouter = createBackgroundMessageRouter({
      browserTarget: 'chrome',
      storageAdapter,
    });
    const offscreenHandler = createOffscreenMessageHandler('2026-12-17T12:00:00.000Z');

    const msg = {
      type: 'PING_OFFSCREEN' as const,
      requestId: createRequestId(),
      sentAt: new Date().toISOString(),
    };

    expect(await bgRouter(msg)).toBeUndefined();

    const offscreenRes = await offscreenHandler(msg);
    expect(offscreenRes?.ok).toBe(true);
    if (offscreenRes?.ok && 'domParserReady' in offscreenRes.data) {
      expect(offscreenRes.data.context).toBe('offscreen');
      expect(offscreenRes.data.domParserReady).toBe(true);
    }
  });

  it('runs HEALTH_CHECK across background, offscreen, and extension storage', async () => {
    const storageAdapter = createMemoryStorageAdapter();
    const offscreenHandler = createOffscreenMessageHandler('2026-12-17T12:00:00.000Z');

    const router = createBackgroundMessageRouter({
      browserTarget: 'chrome',
      storageAdapter,
      offscreenDeps: {
        hasExistingDocument: async () => true,
        createDocument: async () => {},
      },
      runtimeSender: {
        sendMessage: async (msg) => offscreenHandler(msg),
      },
    });

    const result = await router({
      type: 'HEALTH_CHECK',
      requestId: createRequestId(),
      sentAt: new Date().toISOString(),
    });

    expect(result?.ok).toBe(true);
    if (result?.ok && result.data && 'overallOk' in result.data) {
      expect(result.data.overallOk).toBe(true);
      expect(result.data.background.ok).toBe(true);
      expect(result.data.offscreen.ok).toBe(true);
      expect(result.data.extensionStorage.ok).toBe(true);
    }
  });

  it('reports offscreen failure cleanly when offscreen creation fails', async () => {
    const storageAdapter = createMemoryStorageAdapter();
    const router = createBackgroundMessageRouter({
      browserTarget: 'chrome',
      storageAdapter,
      offscreenDeps: {
        hasExistingDocument: async () => false,
        createDocument: async () => {
          throw new Error('Only a single offscreen document may be created.');
        },
      },
    });

    const result = await router({
      type: 'HEALTH_CHECK',
      requestId: createRequestId(),
      sentAt: new Date().toISOString(),
    });

    expect(result?.ok).toBe(true);
    if (result?.ok && result.data && 'overallOk' in result.data) {
      expect(result.data.overallOk).toBe(false);
      expect(result.data.background.ok).toBe(true);
      expect(result.data.offscreen.ok).toBe(false);
      expect(result.data.offscreen.status).toBe('unavailable');
      expect(result.data.offscreen.message).toContain('single offscreen document');
    }
  });
});
