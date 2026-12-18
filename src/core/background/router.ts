import {
  patchLifecycleState,
  probeExtensionStorage,
  readLifecycleState,
  type LocalStorageAdapter,
} from '../../storage/extension-state';
import type { AtsDetectionResult } from '../crawler/types/adapter';
import type { ScanSessionRecord } from '../crawler/types/scan';
import { sendExtensionMessage, type RuntimeSender } from '../messaging/transport';
import {
  createErrorResult,
  createRequestId,
  createSuccessResult,
  isExtensionMessage,
} from '../messaging/validator';
import type {
  BackgroundPingData,
  ComponentHealth,
  HealthCheckReport,
  OffscreenPingData,
  OffscreenReadyAck,
} from '../types/health';
import type { MessageResult } from '../types/messages';
import { ensureOffscreenDocument, type OffscreenApiDeps } from './offscreen-manager';
import { ScanOrchestrator } from './scan-orchestrator';

export interface BackgroundRouterDeps {
  browserTarget: string;
  storageAdapter?: LocalStorageAdapter | null;
  offscreenDeps?: OffscreenApiDeps | null;
  runtimeSender?: RuntimeSender;
  offscreenTimeoutMs?: number;
  scanOrchestrator?: ScanOrchestrator;
}

async function checkOffscreenHealth(
  deps: BackgroundRouterDeps,
): Promise<ComponentHealth> {
  const startedAt = performance.now();
  const timestamp = new Date().toISOString();

  const ensured = await ensureOffscreenDocument(deps.offscreenDeps);
  if (!ensured.ok) {
    return {
      ok: false,
      status: 'unavailable',
      message: ensured.errorMessage ?? 'Failed to initialize Offscreen Document.',
      latencyMs: Math.round(performance.now() - startedAt),
      timestamp,
    };
  }

  let pingResult = await sendExtensionMessage<OffscreenPingData>(
    {
      type: 'PING_OFFSCREEN',
      requestId: createRequestId(),
      sentAt: new Date().toISOString(),
    },
    {
      timeoutMs: deps.offscreenTimeoutMs,
      sender: deps.runtimeSender,
      targetContext: 'offscreen',
    },
  );

  // When an offscreen document was just created, its module script may still be initializing.
  if (ensured.created && !pingResult.ok && pingResult.error.code === 'OFFSCREEN_UNAVAILABLE') {
    for (let attempt = 0; attempt < 4; attempt++) {
      await new Promise((resolve) => setTimeout(resolve, 60));
      pingResult = await sendExtensionMessage<OffscreenPingData>(
        {
          type: 'PING_OFFSCREEN',
          requestId: createRequestId(),
          sentAt: new Date().toISOString(),
        },
        {
          timeoutMs: deps.offscreenTimeoutMs,
          sender: deps.runtimeSender,
          targetContext: 'offscreen',
        },
      );
      if (pingResult.ok || pingResult.error.code !== 'OFFSCREEN_UNAVAILABLE') {
        break;
      }
    }
  }

  const latencyMs = Math.round(performance.now() - startedAt);

  if (!pingResult.ok) {
    return {
      ok: false,
      status: 'unavailable',
      message: pingResult.error.message,
      latencyMs,
      timestamp,
      details: {
        errorCode: pingResult.error.code,
        createdThisCheck: ensured.created,
      },
    };
  }

  return {
    ok: true,
    status: 'healthy',
    message: pingResult.data.domParserReady
      ? 'Offscreen Document responsive (DOMParser available).'
      : 'Offscreen Document responsive (DOMParser unavailable).',
    latencyMs,
    timestamp,
    details: {
      domParserReady: pingResult.data.domParserReady,
      createdThisCheck: ensured.created,
    },
  };
}

export interface EnsureOffscreenAck {
  ready: boolean;
  created: boolean;
}

export type BackgroundRouterResponse =
  | MessageResult<BackgroundPingData>
  | MessageResult<OffscreenReadyAck>
  | MessageResult<HealthCheckReport>
  | MessageResult<EnsureOffscreenAck>
  | MessageResult<AtsDetectionResult>
  | MessageResult<ScanSessionRecord | null>
  | undefined;

export function createBackgroundMessageRouter(deps: BackgroundRouterDeps) {
  const orchestrator = deps.scanOrchestrator ?? new ScanOrchestrator();

  return async (rawMessage: unknown): Promise<BackgroundRouterResponse> => {
    if (!isExtensionMessage(rawMessage)) {
      return createErrorResult<never>(
        'INVALID_MESSAGE',
        'Received an unrecognized or malformed message payload.',
        'background',
      );
    }

    switch (rawMessage.type) {
      case 'PING_OFFSCREEN':
      case 'PARSE_RESUME':
      case 'PARSE_SITEMAP_XML':
      case 'EXTRACT_JOB_DETAIL_HTML':
      case 'PARSE_LISTING_HTML':
      case 'EXTRACT_PAGE_LISTINGS':
      case 'ADVANCE_PORTAL_PAGINATION': {
        // Ignore messages intended for the offscreen or content-script listener so we never intercept them.
        return undefined;
      }

      case 'ENSURE_OFFSCREEN': {
        const ensured = await ensureOffscreenDocument(deps.offscreenDeps);
        if (!ensured.ok) {
          return createErrorResult<never>(
            'OFFSCREEN_CREATE_FAILED',
            ensured.errorMessage ?? 'Failed to initialize Offscreen Document.',
            'background',
          );
        }
        if (ensured.created) {
          // Allow the newly created offscreen document module script a brief moment to register listeners.
          await new Promise((resolve) => setTimeout(resolve, 60));
        }
        return createSuccessResult<EnsureOffscreenAck>({
          ready: true,
          created: ensured.created,
        });
      }

      case 'OFFSCREEN_READY': {
        try {
          await patchLifecycleState(
            { offscreenLastReadyAt: rawMessage.readyAt },
            deps.storageAdapter,
          );
          return createSuccessResult<OffscreenReadyAck>({
            acknowledged: true,
            receivedAt: new Date().toISOString(),
          });
        } catch (err) {
          const errorMessage = err instanceof Error ? err.message : String(err);
          return createErrorResult<never>('STORAGE_ERROR', errorMessage, 'background');
        }
      }

      case 'PING_BACKGROUND': {
        const checkedAt = new Date().toISOString();
        try {
          const state = await readLifecycleState(deps.storageAdapter);
          return createSuccessResult<BackgroundPingData>({
            context: 'background',
            serviceWorkerActive: true,
            browserTarget: deps.browserTarget,
            lastStartupAt: state.lastStartupAt,
            checkedAt,
          });
        } catch (err) {
          const errorMessage = err instanceof Error ? err.message : String(err);
          return createErrorResult<never>('STORAGE_ERROR', errorMessage, 'background');
        }
      }

      case 'HEALTH_CHECK': {
        const startedAt = performance.now();
        const checkedAt = new Date().toISOString();

        const [extensionStorage, offscreen] = await Promise.all([
          probeExtensionStorage(deps.storageAdapter),
          checkOffscreenHealth(deps),
        ]);

        const lifecycle = await readLifecycleState(deps.storageAdapter).catch(() => ({
          lastStartupAt: null,
          lastHealthCheckAt: null,
          offscreenLastReadyAt: null,
        }));

        const background: ComponentHealth = {
          ok: true,
          status: 'healthy',
          message: `Background Service Worker active (${deps.browserTarget}).`,
          latencyMs: Math.round(performance.now() - startedAt),
          timestamp: checkedAt,
          details: {
            browserTarget: deps.browserTarget,
            hasStartupRecord: lifecycle.lastStartupAt !== null,
          },
        };

        const report: HealthCheckReport = {
          overallOk: background.ok && offscreen.ok && extensionStorage.ok,
          checkedAt,
          browserTarget: deps.browserTarget,
          background,
          offscreen,
          extensionStorage,
        };

        return createSuccessResult<HealthCheckReport>(report);
      }

      case 'DETECT_PORTAL': {
        return createSuccessResult<AtsDetectionResult>(orchestrator.detectPortal(rawMessage.url));
      }

      case 'START_SCAN': {
        const res = await orchestrator.startScan({
          portalUrl: rawMessage.portalUrl,
          filters: rawMessage.filters,
          hasPermission: rawMessage.hasPermission,
          tabId: rawMessage.tabId,
          allowGeneric: rawMessage.allowGeneric,
          waitForCompletion: false,
        });
        if (!res.ok) {
          return createErrorResult<never>(
            res.code === 'DUPLICATE_SCAN' ? 'DUPLICATE_SCAN' : 'VALIDATION_ERROR',
            res.message,
            'background',
          );
        }
        return createSuccessResult<ScanSessionRecord>(res.session);
      }

      case 'PAUSE_SCAN': {
        const paused = await orchestrator.pauseScan(rawMessage.scanId);
        if (!paused) {
          return createErrorResult<never>('SCAN_ERROR', 'Scan session not found.', 'background');
        }
        return createSuccessResult<ScanSessionRecord>(paused);
      }

      case 'RESUME_SCAN': {
        const res = await orchestrator.resumeScan(rawMessage.scanId, {
          waitForCompletion: false,
        });
        if (!res.ok) {
          return createErrorResult<never>('SCAN_ERROR', res.message, 'background');
        }
        return createSuccessResult<ScanSessionRecord>(res.session);
      }

      case 'CANCEL_SCAN': {
        const cancelled = await orchestrator.cancelScan(rawMessage.scanId);
        if (!cancelled) {
          return createErrorResult<never>('SCAN_ERROR', 'Scan session not found.', 'background');
        }
        return createSuccessResult<ScanSessionRecord>(cancelled);
      }

      case 'GET_SCAN_STATUS': {
        const session = await orchestrator.getStatus({
          scanId: rawMessage.scanId,
          portalOrigin: rawMessage.portalOrigin,
        });
        return createSuccessResult<ScanSessionRecord | null>(session);
      }
    }
  };
}
