import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../../entrypoints/sidepanel/App';
import * as transport from '../../src/core/messaging/transport';
import * as database from '../../src/storage/database';

describe('Side Panel UI Health Diagnostics', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it('displays System Ready when background, offscreen, and IndexedDB all succeed', async () => {
    const now = new Date().toISOString();

    vi.spyOn(transport, 'sendExtensionMessage').mockResolvedValue({
      ok: true,
      respondedAt: now,
      data: {
        overallOk: true,
        checkedAt: now,
        browserTarget: 'chrome',
        background: { ok: true, status: 'healthy', message: 'SW active', timestamp: now },
        offscreen: { ok: true, status: 'healthy', message: 'Offscreen active', timestamp: now },
        extensionStorage: { ok: true, status: 'healthy', message: 'Storage OK', timestamp: now },
      },
    });

    vi.spyOn(database, 'initializeDatabase').mockResolvedValue({
      databaseName: 'jobmatch-ai-local-db',
      schemaVersion: 1,
      metadataCount: 2,
      health: { ok: true, status: 'healthy', message: 'IndexedDB ready', timestamp: now },
    });

    render(<App />);

    await waitFor(() => {
      expect(screen.getByTestId('overall-status')).toHaveTextContent('System Ready');
    });
    fireEvent.click(screen.getByRole('button', { name: 'Settings & System Health' }));
    expect(screen.getByText(/All local contexts healthy/i)).toBeInTheDocument();
  });

  it('displays clear error status when background messaging times out', async () => {
    const now = new Date().toISOString();

    vi.spyOn(transport, 'sendExtensionMessage').mockResolvedValue({
      ok: false,
      respondedAt: now,
      error: {
        code: 'TIMEOUT',
        message: 'Timed out after 5000 ms waiting for background response.',
        context: 'background',
      },
    });

    vi.spyOn(database, 'initializeDatabase').mockResolvedValue({
      databaseName: 'jobmatch-ai-local-db',
      schemaVersion: 1,
      metadataCount: 2,
      health: { ok: true, status: 'healthy', message: 'IndexedDB ready', timestamp: now },
    });

    render(<App />);

    await waitFor(() => {
      expect(screen.getByTestId('overall-status')).toHaveTextContent('Error Detected');
    });
    fireEvent.click(screen.getByRole('button', { name: 'Settings & System Health' }));
    expect(screen.getByRole('status')).toHaveTextContent(/\[TIMEOUT\]/);
  });

  it('displays IndexedDB failure cleanly even when background and offscreen succeed', async () => {
    const now = new Date().toISOString();

    vi.spyOn(transport, 'sendExtensionMessage').mockResolvedValue({
      ok: true,
      respondedAt: now,
      data: {
        overallOk: true,
        checkedAt: now,
        browserTarget: 'edge',
        background: { ok: true, status: 'healthy', message: 'SW active', timestamp: now },
        offscreen: { ok: true, status: 'healthy', message: 'Offscreen active', timestamp: now },
        extensionStorage: { ok: true, status: 'healthy', message: 'Storage OK', timestamp: now },
      },
    });

    vi.spyOn(database, 'initializeDatabase').mockResolvedValue({
      databaseName: 'jobmatch-ai-local-db',
      schemaVersion: 1,
      metadataCount: 0,
      health: {
        ok: false,
        status: 'unavailable',
        message: 'IndexedDB initialization failed: QuotaExceededError',
        timestamp: now,
      },
    });

    render(<App />);

    await waitFor(() => {
      expect(screen.getByTestId('overall-status')).toHaveTextContent('Error Detected');
    });
    fireEvent.click(screen.getByRole('button', { name: 'Settings & System Health' }));
    expect(screen.getByRole('status')).toHaveTextContent(/QuotaExceededError/);
  });
});
