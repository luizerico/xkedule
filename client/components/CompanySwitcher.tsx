"use client";

import { useEffect, useMemo, useState } from 'react';
import { useAccess } from '@/components/AccessProvider';
import { apiGet } from '@/lib/apiUtils';
import type { AccessCompany } from '@/lib/access';
import type { PaginatedList } from '@/lib/listTypes';

interface CompanyListItem {
  _id: string;
  name: string;
  status: string;
  timezone?: string;
}

/**
 * Company selector for platform admins and users linked to multiple companies.
 */
export default function CompanySwitcher() {
  const {
    isAdmin,
    companies,
    company,
    selectedCompanyId,
    setSelectedCompanyId,
    ready,
  } = useAccess();
  const [adminCompanies, setAdminCompanies] = useState<AccessCompany[]>([]);
  const [loadingAdmin, setLoadingAdmin] = useState(false);

  useEffect(() => {
    if (!ready || !isAdmin) return;
    let cancelled = false;
    (async () => {
      setLoadingAdmin(true);
      try {
        const result = await apiGet<PaginatedList<CompanyListItem>>(
          '/companies?limit=100&sort=name&order=asc'
        );
        if (cancelled) return;
        setAdminCompanies(
          (result.items || []).map((c) => ({
            id: String(c._id),
            name: c.name,
            status: c.status,
            timezone: c.timezone,
          }))
        );
      } catch {
        if (!cancelled) setAdminCompanies([]);
      } finally {
        if (!cancelled) setLoadingAdmin(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [ready, isAdmin]);

  const options = useMemo(() => {
    if (isAdmin && adminCompanies.length) return adminCompanies;
    return companies;
  }, [isAdmin, adminCompanies, companies]);

  const show = isAdmin || options.length > 1;
  if (!show) return null;

  const value =
    selectedCompanyId ||
    (company?.id ? String(company.id) : '') ||
    (options[0]?.id ? String(options[0].id) : '');

  return (
    <label className="flex min-w-0 flex-col gap-1 text-xs text-teal-100/80">
      <span className="shrink-0">Company</span>
      <select
        className="max-w-full truncate rounded-md border border-teal-800 bg-teal-950 px-2 py-1.5 text-sm text-white"
        aria-label="Select company"
        value={value}
        disabled={loadingAdmin && isAdmin && !options.length}
        onChange={(e) => {
          const next = e.target.value || null;
          void setSelectedCompanyId(next);
        }}
      >
        {options.length === 0 ? <option value="">No companies</option> : null}
        {options.map((opt) => (
          <option key={opt.id} value={String(opt.id)}>
            {opt.name}
          </option>
        ))}
      </select>
    </label>
  );
}
