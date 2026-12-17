export type DataChangeTopic =
  | 'profile'
  | 'jobs'
  | 'scans'
  | 'saved_jobs'
  | 'applications'
  | 'preferences'
  | 'evaluations'
  | 'all';

type DataChangeListener = (topic: DataChangeTopic) => void;

const listeners = new Set<DataChangeListener>();

/**
 * Subscribe to local IndexedDB domain mutations (profile edits, scan updates,
 * job upserts, saved job bookmarks, and application tracking status updates).
 */
export function subscribeDataChanges(listener: DataChangeListener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function emitDataChange(topic: DataChangeTopic): void {
  for (const listener of Array.from(listeners)) {
    try {
      listener(topic);
    } catch {
      // Never allow one subscriber failure to break persistence callers
    }
  }
}
