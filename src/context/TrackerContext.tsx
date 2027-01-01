import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import {
  deleteRequirement,
  deleteTrackerUser,
  fetchTrackerState,
  generateRequirementJd,
  setActivePortalScopeHint,
  setDailyTarget,
  setMonthlyTarget,
  setTrackerPortalScope,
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
import {
  CREDENCE_COMPANY_ID,
  isCredenceCompanyRecord,
  isSuperAdminRole,
  resolveCredenceCompanyId,
} from '../utils/authAccess';

interface TrackerContextValue {
  state: TrackerState;
  companies: CompanyRecord[];
  selectedCompanyId: string;
  selectedCompany: CompanyRecord | null;
  isInspectingCompany: boolean;
  isCompanyReadOnly: boolean;
  setSelectedCompanyId: (companyId: string) => void;
  loading: boolean;
  error: string | null;
  backendSynced: boolean;
  refresh: () => Promise<void>;
  applyState: (nextState: TrackerState, nextBackendSynced?: boolean) => void;
  applyCompanies: (nextCompanies: CompanyRecord[]) => void;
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
  const [selectedCompanyId, setSelectedCompanyId] = useState<string>(CREDENCE_COMPANY_ID);
  const [loading, setLoading] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const [backendSynced, setBackendSynced] = useState<boolean>(false);

  const isSuperAdmin = isSuperAdminRole(user?.role);
  const companies = useMemo<CompanyRecord[]>(
    () => (Array.isArray(state.companies) ? state.companies : []),
    [state.companies]
  );
  const internalCompanyId = useMemo(
    () => resolveCredenceCompanyId(companies),
    [companies]
  );
  const effectiveCompanyFilter = isSuperAdmin
    ? selectedCompanyId || internalCompanyId
    : undefined;

  const selectedCompany = useMemo<CompanyRecord | null>(() => {
    if (!isSuperAdmin || !selectedCompanyId || selectedCompanyId === 'ALL') {
      return null;
    }
    return companies.find((c) => c.companyId === selectedCompanyId) ?? null;
  }, [isSuperAdmin, selectedCompanyId, companies]);

  const isCompanyScoped = Boolean(
    isSuperAdmin && selectedCompanyId && selectedCompanyId !== 'ALL'
  );
  const isDefaultCompanySelected = Boolean(
    isCompanyScoped &&
      (selectedCompanyId.trim().toUpperCase() === CREDENCE_COMPANY_ID ||
        isCredenceCompanyRecord(selectedCompany))
  );
  const isInspectingCompany = Boolean(isCompanyScoped && !isDefaultCompanySelected);
  const isCompanyReadOnly = isInspectingCompany;

  const lastSyncedScopeKeyRef = useRef<string | null>(null);

  const syncBackendScope = useCallback(
    (targetScope: string, nextClientView: boolean) => {
      if (!isAuthenticated || !token || !isSuperAdmin) {
        lastSyncedScopeKeyRef.current = null;
        setActivePortalScopeHint(CREDENCE_COMPANY_ID, false);
        return;
      }
      const cleanScope = String(targetScope || '').trim() || internalCompanyId;
      const scopeKey = `${token}:${cleanScope}:${nextClientView ? '1' : '0'}`;
      setActivePortalScopeHint(cleanScope, nextClientView);
      if (lastSyncedScopeKeyRef.current === scopeKey) {
        return;
      }
      lastSyncedScopeKeyRef.current = scopeKey;
      void setTrackerPortalScope(token, cleanScope, nextClientView).catch((err) => {
        if (lastSyncedScopeKeyRef.current === scopeKey) {
          lastSyncedScopeKeyRef.current = null;
        }
        handleAuthFailure(err);
      });
    },
    [isAuthenticated, token, isSuperAdmin, internalCompanyId, handleAuthFailure]
  );

  const handleSetSelectedCompanyId = useCallback(
    (nextCompanyId: string) => {
      const cleanId = String(nextCompanyId || '').trim() || internalCompanyId;
      const targetCompany = companies.find((c) => c.companyId === cleanId) ?? null;
      const nextIsDefault =
        cleanId.toUpperCase() === CREDENCE_COMPANY_ID ||
        isCredenceCompanyRecord(targetCompany);
      const nextClientView = Boolean(isSuperAdmin && !nextIsDefault);
      syncBackendScope(cleanId, nextClientView);
      setSelectedCompanyId(cleanId);
    },
    [companies, internalCompanyId, isSuperAdmin, syncBackendScope]
  );

  useEffect(() => {
    if (!isSuperAdmin) return;
    if (!selectedCompanyId || selectedCompanyId === 'ALL') {
      handleSetSelectedCompanyId(internalCompanyId);
      return;
    }
    if (companies.length > 0 && !companies.some((c) => c.companyId === selectedCompanyId)) {
      handleSetSelectedCompanyId(internalCompanyId);
    }
  }, [isSuperAdmin, companies, selectedCompanyId, internalCompanyId, handleSetSelectedCompanyId]);

  useEffect(() => {
    syncBackendScope(selectedCompanyId || internalCompanyId, isInspectingCompany);
  }, [syncBackendScope, selectedCompanyId, internalCompanyId, isInspectingCompany]);

  const scopedState = useMemo<TrackerState>(() => {
    if (!isCompanyScoped) {
      return state;
    }
    const targetCompanyId = selectedCompanyId;
    return {
      ...state,
      activeCompanyId: targetCompanyId,
      users: state.users.filter(
        (u) => u.companyId === targetCompanyId && !isSuperAdminRole(u.role)
      ),
      requirements: state.requirements.filter((r) => r.companyId === targetCompanyId),
      targets: state.targets.filter((t) => !t.companyId || t.companyId === targetCompanyId),
      monthlyTargets: state.monthlyTargets.filter(
        (mt) => !mt.companyId || mt.companyId === targetCompanyId
      ),
      submissions: state.submissions.filter(
        (s) => !s.companyId || s.companyId === targetCompanyId
      ),
    };
  }, [state, isCompanyScoped, selectedCompanyId]);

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
      setSelectedCompanyId(CREDENCE_COMPANY_ID);
      setBackendSynced(false);
      setError(null);
      setLoading(false);
      return;
    }
    void refresh();
  }, [isAuthenticated, token, refresh]);

  const applyState = useCallback(
    (nextState: TrackerState, nextBackendSynced: boolean = true) => {
      setState((prev) => {
        // Preserve existing company logos if the incoming state omits logoDataUri
        const prevLogoMap = new Map<string, string>();
        for (const c of prev.companies ?? []) {
          if (c.companyId && c.logoDataUri) {
            prevLogoMap.set(c.companyId, c.logoDataUri);
          }
        }
        const mergedCompanies = Array.isArray(nextState.companies)
          ? nextState.companies.map((c) => {
              if (!c.logoDataUri && prevLogoMap.has(c.companyId)) {
                return { ...c, logoDataUri: prevLogoMap.get(c.companyId) };
              }
              return c;
            })
          : prev.companies;
        return {
          ...nextState,
          companies: mergedCompanies,
        };
      });
      setBackendSynced(nextBackendSynced);
      setError(null);
    },
    []
  );

  const applyCompanies = useCallback((nextCompanies: CompanyRecord[]) => {
    setState((prev) => ({
      ...prev,
      companies: nextCompanies,
    }));
  }, []);

  const saveUser = useCallback(
    async (input: UpsertUserInput) => {
      if (!token) {
        throw new Error('Authentication required.');
      }
      if (isCompanyReadOnly) {
        throw new Error('Client View is read-only. Return to Internal Company to make changes.');
      }
      try {
        const res = await upsertTrackerUser(token, input);
        if (isSuperAdmin && res.state?.activeCompanyId !== selectedCompanyId) {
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
    [token, isCompanyReadOnly, isSuperAdmin, selectedCompanyId, refresh, handleAuthFailure]
  );

  const removeUser = useCallback(
    async (userId: string, companyId?: string) => {
      if (!token) {
        throw new Error('Authentication required.');
      }
      if (isCompanyReadOnly) {
        throw new Error('Client View is read-only. Return to Internal Company to make changes.');
      }
      try {
        const res = await deleteTrackerUser(token, userId, companyId);
        if (res.state && !(isSuperAdmin && res.state.activeCompanyId !== selectedCompanyId)) {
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
    [token, isCompanyReadOnly, isSuperAdmin, selectedCompanyId, handleAuthFailure, refresh]
  );

  const saveRequirement = useCallback(
    async (input: UpsertRequirementInput) => {
      if (!token) {
        throw new Error('Authentication required.');
      }
      if (isCompanyReadOnly) {
        throw new Error('Client View is read-only. Return to Internal Company to make changes.');
      }
      try {
        const res = await upsertRequirement(token, input);
        if (isSuperAdmin && res.state?.activeCompanyId !== selectedCompanyId) {
          await refresh();
        } else {
          setState(res.state);
          setBackendSynced(res.meta.backendSynced);
        }
        return res.requirement;
      } catch (err) {
        handleAuthFailure(err);
        throw err;
      }
    },
    [token, isCompanyReadOnly, isSuperAdmin, selectedCompanyId, refresh, handleAuthFailure]
  );

  const removeRequirement = useCallback(
    async (requirementId: string) => {
      if (!token) {
        throw new Error('Authentication required.');
      }
      if (isCompanyReadOnly) {
        throw new Error('Client View is read-only. Return to Internal Company to make changes.');
      }
      try {
        const res = await deleteRequirement(token, requirementId);
        if (isSuperAdmin && res.state?.activeCompanyId !== selectedCompanyId) {
          await refresh();
        } else {
          setState(res.state);
          setBackendSynced(res.meta.backendSynced);
        }
      } catch (err) {
        handleAuthFailure(err);
        throw err;
      }
    },
    [token, isCompanyReadOnly, isSuperAdmin, selectedCompanyId, refresh, handleAuthFailure]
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
      if (isCompanyReadOnly) {
        throw new Error('Client View is read-only. Return to Internal Company to make changes.');
      }
      try {
        const res = await setDailyTarget(token, input);
        if (isSuperAdmin && res.state?.activeCompanyId !== selectedCompanyId) {
          await refresh();
        } else {
          setState(res.state);
          setBackendSynced(res.meta.backendSynced);
        }
      } catch (err) {
        handleAuthFailure(err);
        throw err;
      }
    },
    [token, isCompanyReadOnly, isSuperAdmin, selectedCompanyId, refresh, handleAuthFailure]
  );

  const saveMonthlyTarget = useCallback(
    async (input: SetMonthlyTargetInput) => {
      if (!token) {
        throw new Error('Authentication required.');
      }
      if (isCompanyReadOnly) {
        throw new Error('Client View is read-only. Return to Internal Company to make changes.');
      }
      try {
        const res = await setMonthlyTarget(token, input);
        if (isSuperAdmin && res.state?.activeCompanyId !== selectedCompanyId) {
          await refresh();
        } else {
          setState(res.state);
          setBackendSynced(res.meta.backendSynced);
        }
        return res.monthlyTarget;
      } catch (err) {
        handleAuthFailure(err);
        throw err;
      }
    },
    [token, isCompanyReadOnly, isSuperAdmin, selectedCompanyId, refresh, handleAuthFailure]
  );

  const editMonthlyTarget = useCallback(
    async (input: UpdateMonthlyTargetInput) => {
      if (!token) {
        throw new Error('Authentication required.');
      }
      if (isCompanyReadOnly) {
        throw new Error('Client View is read-only. Return to Internal Company to make changes.');
      }
      try {
        const res = await updateMonthlyTarget(token, input);
        if (isSuperAdmin && res.state?.activeCompanyId !== selectedCompanyId) {
          await refresh();
        } else {
          setState(res.state);
          setBackendSynced(res.meta.backendSynced);
        }
        return res.monthlyTarget;
      } catch (err) {
        handleAuthFailure(err);
        throw err;
      }
    },
    [token, isCompanyReadOnly, isSuperAdmin, selectedCompanyId, refresh, handleAuthFailure]
  );

  const saveDailySubmission = useCallback(
    async (input: UpsertSubmissionInput) => {
      if (!token) {
        throw new Error('Authentication required.');
      }
      if (isCompanyReadOnly) {
        throw new Error('Client View is read-only. Return to Internal Company to make changes.');
      }
      try {
        const res = await upsertDailySubmission(token, input);
        if (isSuperAdmin && res.state?.activeCompanyId !== selectedCompanyId) {
          await refresh();
        } else {
          setState(res.state);
          setBackendSynced(res.meta.backendSynced);
        }
      } catch (err) {
        handleAuthFailure(err);
        throw err;
      }
    },
    [token, isCompanyReadOnly, isSuperAdmin, selectedCompanyId, refresh, handleAuthFailure]
  );

  const value = useMemo<TrackerContextValue>(
    () => ({
      state: scopedState,
      companies,
      selectedCompanyId,
      selectedCompany,
      isInspectingCompany,
      isCompanyReadOnly,
      setSelectedCompanyId: handleSetSelectedCompanyId,
      loading,
      error,
      backendSynced,
      refresh,
      applyState,
      applyCompanies,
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
      scopedState,
      companies,
      selectedCompanyId,
      selectedCompany,
      isInspectingCompany,
      isCompanyReadOnly,
      handleSetSelectedCompanyId,
      loading,
      error,
      backendSynced,
      refresh,
      applyState,
      applyCompanies,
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
