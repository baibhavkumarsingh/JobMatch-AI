import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { DiscoveredJobRecord } from '../../core/crawler/types/job';
import type { ScanSessionRecord } from '../../core/crawler/types/scan';
import { evaluateAndRankDiscoveredJobs } from '../../core/matching/job-evaluation-service';
import type {
  CandidatePreferencesRecord,
  SearchExperienceBand,
} from '../../core/matching/types/matching';
import {
  bucketizeEvaluatedJobs,
  computeDashboardMetrics,
  filterEvaluatedJobs,
} from '../../core/results/results-filter';
import {
  DEFAULT_RESULTS_FILTER_CRITERIA,
  type ApplicationRecord,
  type DashboardMetrics,
  type EvaluatedJobItem,
  type ResultsBuckets,
  type ResultsFilterCriteria,
  type SavedJobRecord,
  type StoredJobEvaluationRecord,
} from '../../core/results/types';
import type { CandidateProfileBundle } from '../../core/types/resume';
import {
  loadAllApplicationRecords,
  upsertApplicationRecord,
  type UpsertApplicationInput,
} from '../../storage/applications-repository';
import { subscribeDataChanges } from '../../storage/data-events';
import {
  computePreferencesRevision,
  computeProfileRevision,
  loadAllStoredEvaluations,
  recalculateStoredEvaluationsLocally,
  saveEvaluationsBatch,
} from '../../storage/evaluations-repository';
import {
  clearCandidatePreferences,
  loadCandidatePreferences,
  saveCandidatePreferences,
  saveSearchExperienceBands,
} from '../../storage/preferences-repository';
import { loadSavedProfileBundle } from '../../storage/resume-repository';
import {
  loadAllSavedJobs,
  saveJobBookmark,
  unsaveJobBookmark,
} from '../../storage/saved-jobs-repository';
import {
  deleteScanSessionRecord,
  listRecentScans,
  loadAllDiscoveredJobs,
} from '../../storage/scan-repository';

export interface WorkspaceDataState {
  isLoading: boolean;
  isRecalculating: boolean;
  loadError: string | null;
  profile: CandidateProfileBundle | null;
  preferences: CandidatePreferencesRecord | null;
  scans: ScanSessionRecord[];
  savedJobs: SavedJobRecord[];
  applicationRecords: ApplicationRecord[];
  allEvaluatedJobs: EvaluatedJobItem[];
  filteredJobs: EvaluatedJobItem[];
  buckets: ResultsBuckets;
  metrics: DashboardMetrics;
  staleCount: number;
  filters: ResultsFilterCriteria;
  compareIds: string[];
  compareNotice: string | null;
  selectedDetailJobId: string | null;
  setFilters: (next: ResultsFilterCriteria) => void;
  resetFilters: () => void;
  setSelectedDetailJobId: (jobId: string | null) => void;
  refreshAll: () => Promise<void>;
  recalculateStaleJobs: () => Promise<void>;
  savePreferences: (
    next: Omit<CandidatePreferencesRecord, 'id' | 'updatedAt'>,
  ) => Promise<void>;
  clearPreferences: () => Promise<void>;
  toggleSaveJob: (item: EvaluatedJobItem) => Promise<void>;
  upsertApplication: (input: UpsertApplicationInput) => Promise<ApplicationRecord>;
  deleteScanSession: (scanId: string) => Promise<void>;
  toggleCompareJob: (jobId: string) => void;
  removeCompareJob: (jobId: string) => void;
  clearCompare: () => void;
}

export function useWorkspaceData(): WorkspaceDataState {
  const [isLoading, setIsLoading] = useState(true);
  const [isRecalculating, setIsRecalculating] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [profile, setProfile] = useState<CandidateProfileBundle | null>(null);
  const [preferences, setPreferences] = useState<CandidatePreferencesRecord | null>(null);
  const [rawJobs, setRawJobs] = useState<DiscoveredJobRecord[]>([]);
  const [savedJobs, setSavedJobs] = useState<SavedJobRecord[]>([]);
  const [applicationRecords, setApplicationRecords] = useState<ApplicationRecord[]>([]);
  const [storedEvaluations, setStoredEvaluations] = useState<StoredJobEvaluationRecord[]>([]);
  const [scans, setScans] = useState<ScanSessionRecord[]>([]);

  const [filters, setFiltersState] = useState<ResultsFilterCriteria>(
    DEFAULT_RESULTS_FILTER_CRITERIA,
  );
  const hydratedBandsRef = useRef(false);
  const [compareIds, setCompareIds] = useState<string[]>([]);
  const [compareNotice, setCompareNotice] = useState<string | null>(null);
  const [selectedDetailJobId, setSelectedDetailJobId] = useState<string | null>(null);

  const refreshAll = useCallback(async () => {
    setLoadError(null);
    try {
      const [
        loadedProfile,
        loadedPrefs,
        loadedJobs,
        loadedSaved,
        loadedApps,
        loadedStoredEvals,
        loadedScans,
      ] = await Promise.all([
        loadSavedProfileBundle(),
        loadCandidatePreferences(),
        loadAllDiscoveredJobs(),
        loadAllSavedJobs(),
        loadAllApplicationRecords(),
        loadAllStoredEvaluations(),
        listRecentScans(50),
      ]);

      setProfile(loadedProfile);
      setPreferences(loadedPrefs);
      if (!hydratedBandsRef.current && loadedPrefs?.searchExperienceBands) {
        hydratedBandsRef.current = true;
        setFiltersState((prev) => ({
          ...prev,
          experienceBands: loadedPrefs.searchExperienceBands ?? [],
        }));
      }
      setRawJobs(loadedJobs);
      setSavedJobs(loadedSaved);
      setApplicationRecords(loadedApps);
      setStoredEvaluations(loadedStoredEvals);
      setScans(loadedScans);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setLoadError(`Could not load local IndexedDB workspace data: ${msg}`);
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    void refreshAll();
    const unsub = subscribeDataChanges(() => {
      void refreshAll();
    });
    return unsub;
  }, [refreshAll]);

  const currentRevisions = useMemo(
    () => ({
      profileRevision: computeProfileRevision(profile),
      preferencesRevision: computePreferencesRevision(preferences),
    }),
    [profile, preferences],
  );

  const allEvaluatedJobs = useMemo(
    () =>
      evaluateAndRankDiscoveredJobs(
        rawJobs,
        profile,
        savedJobs,
        applicationRecords,
        preferences,
        storedEvaluations,
        currentRevisions,
      ),
    [
      rawJobs,
      profile,
      savedJobs,
      applicationRecords,
      preferences,
      storedEvaluations,
      currentRevisions,
    ],
  );

  // Persist evaluations once for newly discovered jobs that have never been stored yet
  useEffect(() => {
    if (!profile || rawJobs.length === 0) return;
    const storedIds = new Set(storedEvaluations.map((s) => s.jobId));
    const newlyScored: StoredJobEvaluationRecord[] = [];
    for (const item of allEvaluatedJobs) {
      if (!storedIds.has(item.job.id) && item.evaluation && !item.isStale) {
        newlyScored.push({
          jobId: item.job.id,
          scanId: item.job.scanId,
          canonicalUrl: item.job.canonicalUrl,
          profileRevision: currentRevisions.profileRevision,
          preferencesRevision: currentRevisions.preferencesRevision,
          stale: false,
          staleReason: null,
          evaluation: item.evaluation,
          preferenceAlignment: item.preferenceAlignment ?? {
            status: 'no_preferences_configured',
            score: null,
            alignedCount: 0,
            mismatchCount: 0,
            unknownCount: 0,
            avoidedSkillConflicts: [],
            checks: [],
            formulaNote: '',
          },
          matchedSkills: item.matchedSkills,
          missingSkills: item.missingSkills,
          relevantProjects: item.relevantProjects,
          experienceRequirementText: item.experienceRequirementText,
          evaluatedAt: item.evaluation.evaluatedAt,
        });
      }
    }
    if (newlyScored.length > 0) {
      void saveEvaluationsBatch(newlyScored);
    }
  }, [allEvaluatedJobs, storedEvaluations, profile, rawJobs.length, currentRevisions]);

  const staleCount = useMemo(
    () => allEvaluatedJobs.filter((item) => Boolean(item.isStale)).length,
    [allEvaluatedJobs],
  );

  const filteredJobs = useMemo(
    () => filterEvaluatedJobs(allEvaluatedJobs, filters),
    [allEvaluatedJobs, filters],
  );

  const buckets = useMemo(() => bucketizeEvaluatedJobs(filteredJobs), [filteredJobs]);

  const metrics = useMemo(
    () =>
      computeDashboardMetrics(allEvaluatedJobs, savedJobs, applicationRecords, scans),
    [allEvaluatedJobs, savedJobs, applicationRecords, scans],
  );

  const recalculateStaleJobs = useCallback(async () => {
    if (!profile) return;
    setIsRecalculating(true);
    try {
      await recalculateStoredEvaluationsLocally({
        jobs: rawJobs,
        profile,
        preferences,
      });
    } finally {
      setIsRecalculating(false);
    }
  }, [profile, rawJobs, preferences]);

  const savePreferencesAction = useCallback(
    async (next: Omit<CandidatePreferencesRecord, 'id' | 'updatedAt'>) => {
      await saveCandidatePreferences(next);
    },
    [],
  );

  const clearPreferencesAction = useCallback(async () => {
    await clearCandidatePreferences();
  }, []);

  const toggleSaveJob = useCallback(async (item: EvaluatedJobItem) => {
    if (item.savedRecord) {
      await unsaveJobBookmark(item.savedRecord.jobId);
    } else {
      await saveJobBookmark({
        job: item.job,
        evaluation: item.evaluation,
      });
    }
  }, []);

  const upsertApplication = useCallback(
    async (input: UpsertApplicationInput): Promise<ApplicationRecord> => {
      return upsertApplicationRecord(input);
    },
    [],
  );

  const deleteScanSession = useCallback(async (scanId: string) => {
    await deleteScanSessionRecord(scanId);
  }, []);

  const toggleCompareJob = useCallback((jobId: string) => {
    setCompareNotice(null);
    setCompareIds((prev) => {
      if (prev.includes(jobId)) {
        return prev.filter((id) => id !== jobId);
      }
      if (prev.length >= 4) {
        setCompareNotice('Maximum of 4 jobs can be compared side by side.');
        return prev;
      }
      return [...prev, jobId];
    });
  }, []);

  const removeCompareJob = useCallback((jobId: string) => {
    setCompareNotice(null);
    setCompareIds((prev) => prev.filter((id) => id !== jobId));
  }, []);

  const clearCompare = useCallback(() => {
    setCompareNotice(null);
    setCompareIds([]);
  }, []);

  const setFilters = useCallback((next: ResultsFilterCriteria) => {
    hydratedBandsRef.current = true;
    setFiltersState((prev) => {
      const prevBands = (prev.experienceBands ?? []).join(',');
      const nextBands: SearchExperienceBand[] = next.experienceBands ?? [];
      if (prevBands !== nextBands.join(',')) {
        void saveSearchExperienceBands(nextBands);
      }
      return next;
    });
  }, []);

  const resetFilters = useCallback(() => {
    hydratedBandsRef.current = true;
    setFiltersState(DEFAULT_RESULTS_FILTER_CRITERIA);
    void saveSearchExperienceBands([]);
  }, []);

  return {
    isLoading,
    isRecalculating,
    loadError,
    profile,
    preferences,
    scans,
    savedJobs,
    applicationRecords,
    allEvaluatedJobs,
    filteredJobs,
    buckets,
    metrics,
    staleCount,
    filters,
    compareIds,
    compareNotice,
    selectedDetailJobId,
    setFilters,
    resetFilters,
    setSelectedDetailJobId,
    refreshAll,
    recalculateStaleJobs,
    savePreferences: savePreferencesAction,
    clearPreferences: clearPreferencesAction,
    toggleSaveJob,
    upsertApplication,
    deleteScanSession,
    toggleCompareJob,
    removeCompareJob,
    clearCompare,
  };
}
