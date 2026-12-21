import { useEffect, useState } from 'react';
import { Building2 } from 'lucide-react';
import type { CompanyDetails } from '../types/registration';

interface CompanyLogoProps {
  companyName: string;
  logoDataUri: string | null;
  loading?: boolean;
  size?: 'sm' | 'md';
}

export function CompanyLogo({
  companyName,
  logoDataUri,
  loading = false,
  size = 'sm',
}: CompanyLogoProps) {
  const [imgFailed, setImgFailed] = useState(false);

  useEffect(() => {
    setImgFailed(false);
  }, [logoDataUri]);

  const fallbackDimensionClass =
    size === 'md' ? 'h-12 w-12 rounded-xl' : 'h-9 w-9 rounded-lg';

  const imageContainerClass =
    size === 'md'
      ? 'h-12 max-w-[210px] rounded-xl px-2.5 py-1.5'
      : 'h-9 max-w-[132px] rounded-lg px-2 py-1';

  if (loading) {
    return (
      <div
        className={`${fallbackDimensionClass} shrink-0 bg-slate-200 animate-pulse`}
        aria-hidden="true"
      />
    );
  }

  if (logoDataUri && !imgFailed) {
    return (
      <div
        className={`${imageContainerClass} shrink-0 overflow-hidden border border-slate-200 bg-white inline-flex items-center justify-center`}
      >
        <img
          src={logoDataUri}
          alt={`${companyName} logo`}
          referrerPolicy="no-referrer"
          onError={() => setImgFailed(true)}
          className="h-full w-auto max-w-full object-contain"
        />
      </div>
    );
  }

  const initials = companyName
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() ?? '')
    .join('');

  return (
    <div
      className={`${fallbackDimensionClass} shrink-0 bg-slate-900 text-white flex items-center justify-center font-semibold tracking-tight text-sm`}
      aria-hidden="true"
    >
      {initials || <Building2 className="h-4 w-4" />}
    </div>
  );
}

interface TopBarProps {
  company: CompanyDetails | null;
  loading: boolean;
}

export function TopBar({ company, loading }: TopBarProps) {
  const displayName = company?.companyName || 'Credence TA360';

  return (
    <header className="sticky top-0 z-30 h-14 bg-white/95 backdrop-blur-sm border-b border-slate-200">
      <div className="max-w-6xl mx-auto h-full px-4 sm:px-6 flex items-center justify-between gap-4">
        <div className="flex items-center gap-3 min-w-0">
          <CompanyLogo
            companyName={displayName}
            logoDataUri={company?.logoDataUri ?? null}
            loading={loading}
            size="sm"
          />
          <div className="min-w-0">
            {loading ? (
              <div className="h-4 w-36 bg-slate-200 rounded animate-pulse" />
            ) : (
              <span className="block font-display text-sm sm:text-base font-semibold text-slate-900 truncate">
                {displayName}
              </span>
            )}
          </div>
        </div>

        <span className="text-xs sm:text-sm font-medium text-slate-500 whitespace-nowrap shrink-0">
          Credence TA360
        </span>
      </div>
    </header>
  );
}
