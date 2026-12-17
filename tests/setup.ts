import '@testing-library/jest-dom/vitest';
import { IDBKeyRange, indexedDB } from 'fake-indexeddb';
import * as pdfjsWorker from 'pdfjs-dist/build/pdf.worker.mjs';
import { beforeEach } from 'vitest';
import { fakeBrowser } from 'wxt/testing/fake-browser';

// Register local pdf.js worker handler for Node/happy-dom Vitest runs.
(globalThis as unknown as Record<string, unknown>).pdfjsWorker = pdfjsWorker;

// Provide spec-compliant IndexedDB globals for Dexie in happy-dom unit tests.
if (typeof globalThis.indexedDB === 'undefined') {
  Object.defineProperty(globalThis, 'indexedDB', {
    value: indexedDB,
    configurable: true,
    writable: true,
  });
}
if (typeof globalThis.IDBKeyRange === 'undefined') {
  Object.defineProperty(globalThis, 'IDBKeyRange', {
    value: IDBKeyRange,
    configurable: true,
    writable: true,
  });
}

beforeEach(() => {
  fakeBrowser.reset();
});
