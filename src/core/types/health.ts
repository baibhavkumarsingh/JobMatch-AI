export type ContextStatus = 'idle' | 'checking' | 'healthy' | 'degraded' | 'unavailable';

export interface ComponentHealth {
  ok: boolean;
  status: ContextStatus;
  message: string;
  latencyMs?: number;
  timestamp: string;
  details?: Record<string, string | number | boolean>;
}

export interface BackgroundPingData {
  context: 'background';
  serviceWorkerActive: boolean;
  browserTarget: string;
  lastStartupAt: string | null;
  checkedAt: string;
}

export interface OffscreenPingData {
  context: 'offscreen';
  domParserReady: boolean;
  readyAt: string;
  checkedAt: string;
}

export interface OffscreenReadyAck {
  acknowledged: boolean;
  receivedAt: string;
}

export interface HealthCheckReport {
  overallOk: boolean;
  checkedAt: string;
  browserTarget: string;
  background: ComponentHealth;
  offscreen: ComponentHealth;
  extensionStorage: ComponentHealth;
}
