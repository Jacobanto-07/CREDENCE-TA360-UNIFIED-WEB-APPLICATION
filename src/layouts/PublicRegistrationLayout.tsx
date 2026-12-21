import { useCallback, useState } from 'react';
import { Outlet, useOutletContext } from 'react-router-dom';
import { TopBar } from '../components/CompanyHeader';
import type { CompanyDetails } from '../types/registration';

export interface PublicRegistrationOutletContext {
  setBranding: (company: CompanyDetails | null, loading: boolean) => void;
}

export function usePublicRegistrationLayout() {
  return useOutletContext<PublicRegistrationOutletContext>();
}

export function PublicRegistrationLayout() {
  const [company, setCompany] = useState<CompanyDetails | null>(null);
  const [loading, setLoading] = useState<boolean>(true);

  const setBranding = useCallback((nextCompany: CompanyDetails | null, nextLoading: boolean) => {
    setCompany(nextCompany);
    setLoading(nextLoading);
  }, []);

  return (
    <div className="min-h-screen flex flex-col bg-slate-50 text-slate-900">
      <TopBar company={company} loading={loading} />

      <main className="flex-1 w-full max-w-3xl mx-auto px-4 sm:px-6 py-6 sm:py-10">
        <Outlet context={{ setBranding } satisfies PublicRegistrationOutletContext} />
      </main>

      <footer className="border-t border-slate-200 bg-white mt-auto">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 py-4 flex flex-col sm:flex-row items-center justify-between gap-2 text-xs text-slate-500">
          <span>Credence TA360 Candidate Portal</span>
          <span>Secure Registration</span>
        </div>
      </footer>
    </div>
  );
}
