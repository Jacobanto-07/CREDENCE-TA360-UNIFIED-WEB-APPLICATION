import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import {
  deleteRequirement,
  deleteTrackerUser,
  fetchTrackerState,
  generateRequirementJd,
  setDailyTarget,
  setMonthlyTarget,
  updateMonthlyTarget,
  upsertDailySubmission,
  upsertRequirement,
  upsertTrackerUser,
  type GenerateJdInput,
  type SetDailyTargetInput,
  type SetMonthlyTargetInput,
  type UpdateMonthlyTargetInput,
  type UpsertRequirementInput,
  type UpsertSubmissionInput,
  type UpsertUserInput,
} from '../services/trackerApi';
import type {
  CompanyRecord,
  HiringRequirement,
  MonthlyTarget,
  TrackerState,
  TrackerUser,
} from '../types/tracker';
import { useAuth } from './AuthContext';
import { isSuperAdminRole } from '../utils/authAccess';

interface TrackerContextValue {
  state: TrackerState;
  companies: CompanyRecord[];
  selectedCompanyId: string;
  setSelectedCompanyId: (companyId: string) => void;
  loading: boolean;
  error: string | null;
  backendSynced: boolean;
  refresh: () => Promise<void>;
  saveUser: (input: UpsertUserInput) => Promise<TrackerUser>;
  removeUser: (userId: string, companyId?: string) => Promise<void>;
  saveRequirement: (input: UpsertRequirementInput) => Promise<HiringRequirement>;
  removeRequirement: (requirementId: string) => Promise<void>;
  generateJd: (input: GenerateJdInput) => Promise<string>;
  saveDailyTarget: (input: SetDailyTargetInput) => Promise<void>;
  saveMonthlyTarget: (input: SetMonthlyTargetInput) => Promise<MonthlyTarget>;
  editMonthlyTarget: (input: UpdateMonthlyTargetInput) => Promise<MonthlyTarget>;
  saveDailySubmission: (input: UpsertSubmissionInput) => Promise<void>;
}

const EMPTY_STATE: TrackerState = {
  users: [],
  requirements: [],
  targets: [],
  monthlyTargets: [],
  submissions: [],
};

const TrackerContext = createContext<TrackerContextValue | null>(null);

export function TrackerProvider({ children }: { children: ReactNode }) {
  const { token, user, isAuthenticated, handleAuthFailure } = useAuth();
  const [state, setState] = useState<TrackerState>(EMPTY_STATE);
  const [selectedCompanyId, setSelectedCompanyId] = useState<string>('ALL');
  const [loading, setLoading] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const [backendSynced, setBackendSynced] = useState<boolean>(false);

  const isSuperAdmin = isSuperAdminRole(user?.role);
  const effectiveCompanyFilter = isSuperAdmin ? selectedCompanyId : undefined;
  const companies = useMemo<CompanyRecord[]>(
    () => (Array.isArray(state.companies) ? state.companies : []),
    [state.companies]
  );

  const refresh = useCallback(async () => {
    if (!isAuthenticated || !token) {
      setState(EMPTY_STATE);
      setBackendSynced(false);
      setError(null);
      setLoading(false);
      return;
    }

    setLoading(true);
    setError(null);
    try {
      const res = await fetchTrackerState(token, effectiveCompanyFilter);
      setState(res.state);
      setBackendSynced(res.meta.backendSynced);
    } catch (err) {
      handleAuthFailure(err);
      setError(
        err instanceof Error
          ? err.message
          : 'Unable to load recruitment tracker records.'
      );
    } finally {
      setLoading(false);
    }
  }, [isAuthenticated, token, effectiveCompanyFilter, handleAuthFailure]);

  useEffect(() => {
    if (!isAuthenticated || !token) {
      setState(EMPTY_STATE);
      setSelectedCompanyId('ALL');
      setBackendSynced(false);
      setError(null);
      setLoading(false);
      return;
    }
    void refresh();
  }, [isAuthenticated, token, refresh]);

  const saveUser = useCallback(
    async (input: UpsertUserInput) => {
      if (!token) {
        throw new Error('Authentication required.');
      }
      try {
        const res = await upsertTrackerUser(token, input);
        if (isSuperAdmin && selectedCompanyId === 'ALL') {
          await refresh();
        } else {
          setState(res.state);
          setBackendSynced(res.meta.backendSynced);
        }
        return res.user;
      } catch (err) {
        handleAuthFailure(err);
        throw err;
      }
    },
    [token, isSuperAdmin, selectedCompanyId, refresh, handleAuthFailure]
  );

  const removeUser = useCallback(
    async (userId: string, companyId?: string) => {
      if (!token) {
        throw new Error('Authentication required.');
      }
      try {
        const res = await deleteTrackerUser(token, userId, companyId);
        if (res.state && !(isSuperAdmin && selectedCompanyId === 'ALL')) {
          setState(res.state);
        } else {
          await refresh();
        }
        setBackendSynced(res.meta.backendSynced);
      } catch (err) {
        handleAuthFailure(err);
        throw err;
      }
    },
    [token, isSuperAdmin, selectedCompanyId, handleAuthFailure, refresh]
  );

  const saveRequirement = useCallback(
    async (input: UpsertRequirementInput) => {
      if (!token) {
        throw new Error('Authentication required.');
      }
      try {
        const res = await upsertRequirement(token, input);
        setState(res.state);
        setBackendSynced(res.meta.backendSynced);
        return res.requirement;
      } catch (err) {
        handleAuthFailure(err);
        throw err;
      }
    },
    [token, handleAuthFailure]
  );

  const removeRequirement = useCallback(
    async (requirementId: string) => {
      if (!token) {
        throw new Error('Authentication required.');
      }
      try {
        const res = await deleteRequirement(token, requirementId);
        setState(res.state);
        setBackendSynced(res.meta.backendSynced);
      } catch (err) {
        handleAuthFailure(err);
        throw err;
      }
    },
    [token, handleAuthFailure]
  );

  const generateJd = useCallback(
    async (input: GenerateJdInput) => {
      if (!token) {
        throw new Error('Authentication required.');
      }
      try {
        return await generateRequirementJd(token, input);
      } catch (err) {
        handleAuthFailure(err);
        throw err;
      }
    },
    [token, handleAuthFailure]
  );

  const saveDailyTarget = useCallback(
    async (input: SetDailyTargetInput) => {
      if (!token) {
        throw new Error('Authentication required.');
      }
      try {
        const res = await setDailyTarget(token, input);
        setState(res.state);
        setBackendSynced(res.meta.backendSynced);
      } catch (err) {
        handleAuthFailure(err);
        throw err;
      }
    },
    [token, handleAuthFailure]
  );

  const saveMonthlyTarget = useCallback(
    async (input: SetMonthlyTargetInput) => {
      if (!token) {
        throw new Error('Authentication required.');
      }
      try {
        const res = await setMonthlyTarget(token, input);
        setState(res.state);
        setBackendSynced(res.meta.backendSynced);
        return res.monthlyTarget;
      } catch (err) {
        handleAuthFailure(err);
        throw err;
      }
    },
    [token, handleAuthFailure]
  );

  const editMonthlyTarget = useCallback(
    async (input: UpdateMonthlyTargetInput) => {
      if (!token) {
        throw new Error('Authentication required.');
      }
      try {
        const res = await updateMonthlyTarget(token, input);
        setState(res.state);
        setBackendSynced(res.meta.backendSynced);
        return res.monthlyTarget;
      } catch (err) {
        handleAuthFailure(err);
        throw err;
      }
    },
    [token, handleAuthFailure]
  );

  const saveDailySubmission = useCallback(
    async (input: UpsertSubmissionInput) => {
      if (!token) {
        throw new Error('Authentication required.');
      }
      try {
        const res = await upsertDailySubmission(token, input);
        setState(res.state);
        setBackendSynced(res.meta.backendSynced);
      } catch (err) {
        handleAuthFailure(err);
        throw err;
      }
    },
    [token, handleAuthFailure]
  );

  const value = useMemo<TrackerContextValue>(
    () => ({
      state,
      companies,
      selectedCompanyId,
      setSelectedCompanyId,
      loading,
      error,
      backendSynced,
      refresh,
      saveUser,
      removeUser,
      saveRequirement,
      removeRequirement,
      generateJd,
      saveDailyTarget,
      saveMonthlyTarget,
      editMonthlyTarget,
      saveDailySubmission,
    }),
    [
      state,
      companies,
      selectedCompanyId,
      loading,
      error,
      backendSynced,
      refresh,
      saveUser,
      removeUser,
      saveRequirement,
      removeRequirement,
      generateJd,
      saveDailyTarget,
      saveMonthlyTarget,
      editMonthlyTarget,
      saveDailySubmission,
    ]
  );

  return <TrackerContext.Provider value={value}>{children}</TrackerContext.Provider>;
}

export function useTracker(): TrackerContextValue {
  const ctx = useContext(TrackerContext);
  if (!ctx) {
    throw new Error('useTracker must be used within a TrackerProvider.');
  }
  return ctx;
}
