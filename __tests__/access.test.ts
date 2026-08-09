import { canAccess, isCompanyStaff, type AccessSnapshot } from '@/lib/access';

function snapshot(partial: Partial<AccessSnapshot>): AccessSnapshot {
  return {
    user: { id: 'u1', username: 'alice', email: 'a@example.com' },
    permissions: [],
    isAdmin: false,
    fetchedAt: Date.now(),
    sessionId: 's1',
    ...partial,
  };
}

describe('canAccess', () => {
  it('denies when snapshot is missing', () => {
    expect(canAccess(null, 'COMPANY:VIEW')).toBe(false);
  });

  it('uses isAdmin for identity resources', () => {
    expect(canAccess(snapshot({ isAdmin: false }), 'USER:READ')).toBe(false);
    expect(canAccess(snapshot({ isAdmin: true }), 'USER:DELETE')).toBe(true);
    expect(canAccess(snapshot({ isAdmin: true }), 'LOG:READ')).toBe(true);
  });

  it('allows class-wide asset grants', () => {
    const access = snapshot({
      permissions: [{ resourceType: 'COMPANY', permission: 'VIEW', target: '*', resourceId: null }],
    });
    expect(canAccess(access, 'COMPANY:VIEW', { resourceId: 'abc' })).toBe(true);
    expect(canAccess(access, 'COMPANY:MANAGE', { classWideOnly: true })).toBe(false);
  });

  it('treats ADMIN as implying every other domain action', () => {
    const access = snapshot({
      permissions: [{ resourceType: 'COMPANY', permission: 'ADMIN', target: '*', resourceId: null }],
    });
    expect(canAccess(access, 'COMPANY:MANAGE', { classWideOnly: true })).toBe(true);
    expect(canAccess(access, 'COMPANY:SCHEDULE', { classWideOnly: true })).toBe(true);
  });

  it('supports allowAnyInstance for list-style checks', () => {
    const access = snapshot({
      permissions: [
        { resourceType: 'COMPANY', permission: 'VIEW', target: 'c1', resourceId: 'abc' },
      ],
    });
    expect(canAccess(access, 'COMPANY:VIEW', { allowAnyInstance: true })).toBe(true);
    expect(canAccess(access, 'COMPANY:VIEW', { resourceId: 'other' })).toBe(false);
  });
});

describe('isCompanyStaff', () => {
  it('is true for a STAFF profile or company schedule/manage grants', () => {
    expect(
      isCompanyStaff(
        snapshot({
          profileKind: 'STAFF',
          membership: { id: 'm1', role: 'STAFF', companyId: 'c1' },
        })
      )
    ).toBe(true);
    expect(
      isCompanyStaff(
        snapshot({
          permissions: [
            { resourceType: 'COMPANY', permission: 'SCHEDULE', target: 'c1', resourceId: 'c1' },
          ],
        })
      )
    ).toBe(true);
  });

  it('is false for MAID/CLIENT profiles or missing membership', () => {
    expect(
      isCompanyStaff(
        snapshot({
          profileKind: 'MAID',
          membership: { id: 'm1', role: 'MAID', companyId: 'c1' },
        })
      )
    ).toBe(false);
    expect(
      isCompanyStaff(
        snapshot({
          profileKind: 'CLIENT',
          membership: { id: 'm1', role: 'CLIENT', companyId: 'c1' },
        })
      )
    ).toBe(false);
    expect(isCompanyStaff(snapshot({}))).toBe(false);
  });
});
