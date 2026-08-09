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
    expect(canAccess(null, 'SURVEY:READ')).toBe(false);
  });

  it('uses isAdmin for identity resources', () => {
    expect(canAccess(snapshot({ isAdmin: false }), 'USER:READ')).toBe(false);
    expect(canAccess(snapshot({ isAdmin: true }), 'USER:DELETE')).toBe(true);
    expect(canAccess(snapshot({ isAdmin: true }), 'LOG:READ')).toBe(true);
  });

  it('allows class-wide asset grants', () => {
    const access = snapshot({
      permissions: [{ resourceType: 'SURVEY', permission: 'READ', target: '*', resourceId: null }],
    });
    expect(canAccess(access, 'SURVEY:READ', { resourceId: 'abc' })).toBe(true);
    expect(canAccess(access, 'SURVEY:CREATE', { classWideOnly: true })).toBe(false);
  });

  it('treats WRITE as CREATE for class-wide create', () => {
    const access = snapshot({
      permissions: [{ resourceType: 'SURVEY', permission: 'WRITE', target: '*', resourceId: null }],
    });
    expect(canAccess(access, 'SURVEY:CREATE', { classWideOnly: true })).toBe(true);
  });

  it('supports allowAnyInstance for list-style checks', () => {
    const access = snapshot({
      permissions: [
        { resourceType: 'SURVEY', permission: 'READ', target: 'S1', resourceId: 'abc' },
      ],
    });
    expect(canAccess(access, 'SURVEY:READ', { allowAnyInstance: true })).toBe(true);
    expect(canAccess(access, 'SURVEY:READ', { resourceId: 'other' })).toBe(false);
  });
});

describe('isCompanyStaff', () => {
  it('is true for OWNER and STAFF memberships', () => {
    expect(
      isCompanyStaff(
        snapshot({
          membership: { id: 'm1', role: 'OWNER', companyId: 'c1' },
        })
      )
    ).toBe(true);
    expect(
      isCompanyStaff(
        snapshot({
          membership: { id: 'm1', role: 'STAFF', companyId: 'c1' },
        })
      )
    ).toBe(true);
  });

  it('is false for MAID/CLIENT or missing membership', () => {
    expect(
      isCompanyStaff(
        snapshot({
          membership: { id: 'm1', role: 'MAID', companyId: 'c1' },
        })
      )
    ).toBe(false);
    expect(isCompanyStaff(snapshot({}))).toBe(false);
  });
});
