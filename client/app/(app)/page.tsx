"use client";

import Link from 'next/link';
import Breadcrumbs from '@/components/ui/Breadcrumbs';
import { useAccess } from '@/components/AccessProvider';

export default function HomePage() {
  const { isAdmin, isCompanyStaff, company, companyRole } = useAccess();

  const menuItems = [
    ...(isCompanyStaff
      ? [
          {
            href: '/appointments',
            title: 'Appointments',
            description: 'Schedule appointments in table or calendar view.',
          },
          {
            href: '/reports/hours',
            title: 'Hours & cost',
            description: 'Payroll hours and appointment cost summaries by maid or client.',
          },
          {
            href: '/maids',
            title: 'Maids',
            description: 'Manage maid profiles and hourly rates.',
          },
          {
            href: '/clients',
            title: 'Clients',
            description: 'Manage client profiles for your company.',
          },
          {
            href: '/localities',
            title: 'Localities',
            description: 'Service sites linked to clients.',
          },
          {
            href: '/admin/company',
            title: 'Company',
            description: 'Tenant settings and membership roles.',
          },
        ]
      : []),
    ...(companyRole === 'MAID'
      ? [
          {
            href: '/my/schedule',
            title: 'My schedule',
            description: 'See assigned appointments and check in or out.',
          },
        ]
      : []),
    ...(companyRole === 'CLIENT'
      ? [
          {
            href: '/my/appointments',
            title: 'My appointments',
            description: 'Track upcoming and completed appointments.',
          },
          {
            href: '/my/localities',
            title: 'My localities',
            description: 'Service sites linked to your account.',
          },
        ]
      : []),
    ...(companyRole
      ? [
          {
            href: '/notifications',
            title: 'Notifications',
            description: 'In-app alerts for appointment lifecycle events.',
          },
        ]
      : []),
    ...(isAdmin
      ? [
          {
            href: '/admin',
            title: 'Platform admin',
            description: 'Manage users, groups, and access policies.',
          },
          {
            href: '/admin/users',
            title: 'Users',
            description: 'Create and review platform user accounts.',
          },
        ]
      : []),
  ];

  return (
    <div className="mx-auto max-w-7xl space-y-8">
      <header className="border-b border-[var(--border)] pb-6">
        <Breadcrumbs items={[{ label: 'Home' }]} />
        <h1 className="mt-2 text-4xl font-semibold tracking-tight text-[var(--foreground)]">
          {company?.name || 'LEMA Common Services'}
        </h1>
        <p className="mt-3 max-w-2xl text-base text-[var(--muted)]">
          {company
            ? `Signed in as ${companyRole || 'member'}. Use the menu for your role-specific tools.`
            : 'Use the menu to administer identities and policies, or join a company to manage maid scheduling.'}
        </p>
      </header>

      <section>
        <h2 className="mb-4 text-lg font-semibold text-[var(--foreground)]">Main menu</h2>
        {menuItems.length === 0 ? (
          <p className="text-sm text-[var(--muted)]">
            No company membership yet. Ask a company owner to add you, or sign in as platform admin.
          </p>
        ) : (
          <div className="grid gap-4 sm:grid-cols-2">
            {menuItems.map((item) => (
              <Link
                key={item.href}
                href={item.href}
                className="rounded-xl border border-[var(--border)] bg-[var(--surface)] p-5 shadow-sm transition hover:border-teal-700 hover:shadow-md"
              >
                <h3 className="text-xl font-semibold text-[var(--foreground)]">{item.title}</h3>
                <p className="mt-2 text-sm leading-6 text-[var(--muted)]">{item.description}</p>
              </Link>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
