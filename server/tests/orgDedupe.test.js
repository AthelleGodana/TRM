import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { env } from '../src/config/env.js';
import { ensureSuperAdmin } from '../src/services/bootstrap.js';
import { orgAcronym, orgNameKey } from '../src/services/orgName.service.js';
import { ORG_SCOPED_MODELS } from '../src/services/orgMerge.service.js';
import { searchLimiter } from '../src/controllers/onboarding.controller.js';
import { createMember, createOrg, db, truncateAll } from './helpers.js';
import { googleToken, nextSub, stubGoogleCerts } from './google.js';

// One organisation per name, choosing organisations from a list, "Check
// again" on a pending request, merging duplicates and platform metrics.
const app = createApp();

beforeAll(async () => {
  await truncateAll();
  stubGoogleCerts();
  await ensureSuperAdmin();
});
afterAll(() => db.$disconnect());

const signIn = (email) => request(app).post('/api/auth/google').send({ credential: googleToken({ email, sub: nextSub() }) });
const onboarding = async (email) => (await signIn(email)).body.onboardingToken;
const register = (token, name, profile = 'UNIVERSITY') => request(app).post('/api/onboarding/organizations')
  .set('Authorization', `Bearer ${token}`).send({ name, profile });
const search = (token, q, extra = '') => request(app).get(`/api/onboarding/organizations?q=${encodeURIComponent(q)}${extra}`)
  .set('Authorization', `Bearer ${token}`);
const rootToken = async () => (await request(app).post('/api/auth/google')
  .send({ credential: googleToken({ email: env.superAdminEmail, sub: 'root-sub' }) })).body.accessToken;

describe('organisation names', () => {
  it('normalises case, spacing, punctuation and "&"', () => {
    expect(orgNameKey('USIU')).toBe('usiu');
    expect(orgNameKey(' U.S.I.U. ')).toBe('usiu');
    expect(orgNameKey('Usiu')).toBe(orgNameKey('usiu'));
    expect(orgNameKey('Smith & Sons')).toBe(orgNameKey('Smith and Sons'));
    expect(orgAcronym('United States International University')).toBe('usiu');
    expect(orgAcronym('University of Nairobi')).toBe('un');
  });

  it('refuses to register the same organisation twice, whatever the case', async () => {
    const first = await register(await onboarding('reg-a@x.test'), 'USIU');
    expect(first.status).toBe(201);
    expect(first.body.organization.slug).toBe('usiu');

    for (const name of ['Usiu', 'usiu', ' U.S.I.U. ']) {
      const again = await register(await onboarding(`reg-${name.trim()}@x.test`), name);
      expect(again.status).toBe(409);
      expect(again.body.code).toBe('ORG_EXISTS');
      expect(again.body.existing).toMatchObject({ name: 'USIU', slug: 'usiu', status: 'PENDING' });
      expect(again.body.error).toMatch(/awaiting approval/);
    }
    expect(await db.organization.count({ where: { slug: { startsWith: 'usiu' } } })).toBe(1);
  });

  it('also catches names on organisations created without a key', async () => {
    await createOrg({ name: 'Riverside Academy' });
    const res = await register(await onboarding('reg-river@x.test'), 'riverside  ACADEMY', 'SCHOOL');
    expect(res.status).toBe(409);
    expect(res.body.error).toMatch(/already on Transtrack/);
    expect(res.body.existing.roles.map((r) => r.role)).toContain('DRIVER');
  });
});

describe('choosing an organisation from a list', () => {
  it('finds active organisations by name, code or acronym', async () => {
    const uni = await createOrg({ name: 'United States International University', slug: 'usiu-africa' });
    await createOrg({ name: 'Strathmore University' });
    await createOrg({ name: 'Unity Pending College', status: 'PENDING' });
    const token = await onboarding('searcher@x.test');

    const byAcronym = await search(token, 'usiu');
    expect(byAcronym.status).toBe(200);
    expect(byAcronym.body.organizations[0]).toMatchObject({ name: uni.name, slug: 'usiu-africa', profile: 'UNIVERSITY' });
    expect(byAcronym.body.organizations[0].roles.map((r) => r.role)).toEqual(['DRIVER', 'STUDENT']);

    const byWord = (await search(token, 'strath')).body.organizations.map((o) => o.name);
    expect(byWord).toEqual(['Strathmore University']);

    const names = (await search(token, 'unity')).body.organizations.map((o) => o.name);
    expect(names).not.toContain('Unity Pending College');
    const withPending = (await search(token, 'unity', '&purpose=register')).body.organizations;
    expect(withPending.find((o) => o.name === 'Unity Pending College')).toMatchObject({ status: 'PENDING', roles: [] });

    expect((await search(token, 'us')).body.organizations).toEqual([]);
    expect((await request(app).get('/api/onboarding/organizations?q=usiu')).status).toBe(401);
  });
});

describe('search is a lookup, not a directory', () => {
  it('returns at most 5 results', async () => {
    for (let i = 1; i <= 7; i += 1) await createOrg({ name: `Lakeside Campus ${i}` });
    const res = await search(await onboarding('many@x.test'), 'lakeside');
    expect(res.body.organizations).toHaveLength(5);
  });

  it('leaves out organisations that turned "Show in search" off', async () => {
    const hidden = await createOrg({ name: 'Quiet Valley School', profile: 'SCHOOL', listedInSearch: false });
    const token = await onboarding('hidden-search@x.test');
    expect((await search(token, 'quiet valley')).body.organizations).toEqual([]);
    expect((await search(token, hidden.slug)).body.organizations).toEqual([]);

    // Registering: only the exact name reveals it, without its code.
    expect((await search(token, 'quiet val', '&purpose=register')).body.organizations).toEqual([]);
    const exact = (await search(token, 'Quiet Valley School', '&purpose=register')).body.organizations;
    expect(exact).toEqual([{ name: 'Quiet Valley School', profile: 'SCHOOL', status: 'ACTIVE', hidden: true, roles: [] }]);

    const dup = await register(token, 'quiet valley school', 'SCHOOL');
    expect(dup.status).toBe(409);
    expect(dup.body.existing.slug).toBeUndefined();
    expect(dup.body.error).toMatch(/invitation or its code/);

    // Its code still works for people who were given it.
    const lookup = await request(app).get(`/api/onboarding/organizations/${hidden.slug}`).set('Authorization', `Bearer ${token}`);
    expect(lookup.status).toBe(200);
  });

  it('limits searches per person', async () => {
    searchLimiter.reset();
    const token = await onboarding('fast-typist@x.test');
    for (let i = 0; i < 30; i += 1) expect((await search(token, `abc${i}`)).status).toBe(200);
    const blocked = await search(token, 'abcd');
    expect(blocked.status).toBe(429);
    expect((await search(await onboarding('someone-else@x.test'), 'abcd')).status).toBe(200);
    searchLimiter.reset();
  });

  it('caps open access requests at 3 per person', async () => {
    const orgs = await Promise.all([1, 2, 3, 4].map((i) => createOrg({ name: `Request Cap ${i}` })));
    const token = await onboarding('eager@x.test');
    const ask = (org) => request(app).post('/api/onboarding/access-requests').set('Authorization', `Bearer ${token}`)
      .send({ organizationCode: org.slug, role: 'STUDENT' });
    for (const org of orgs.slice(0, 3)) expect((await ask(org)).status).toBe(201);
    const fourth = await ask(orgs[3]);
    expect(fourth.status).toBe(429);
    expect(fourth.body.error).toMatch(/3 requests waiting/);
    expect((await ask(orgs[0])).status).toBe(201); // asking the same one again is fine
  });

  it('lets an organisation admin hide or show their organisation', async () => {
    const org = await createOrg({ name: 'Toggle Polytechnic' });
    const admin = await createMember(org, 'ORG_ADMIN');
    const { tokenFor } = await import('./helpers.js');
    const auth = `Bearer ${tokenFor(admin)}`;
    expect((await request(app).get('/api/org').set('Authorization', auth)).body.organization.listedInSearch).toBe(true);

    const off = await request(app).patch('/api/org/search-listing').set('Authorization', auth).send({ listedInSearch: false });
    expect(off.body).toEqual({ listedInSearch: false });
    const token = await onboarding('toggle-search@x.test');
    expect((await search(token, 'toggle poly')).body.organizations).toEqual([]);

    await request(app).patch('/api/org/search-listing').set('Authorization', auth).send({ listedInSearch: true });
    expect((await search(token, 'toggle poly')).body.organizations[0].name).toBe('Toggle Polytechnic');

    expect((await request(app).patch('/api/org/search-listing').set('Authorization', auth).send({ listedInSearch: 'no' })).status).toBe(400);
    const officer = await createMember(org, 'FLEET_MANAGER');
    expect((await request(app).patch('/api/org/search-listing').set('Authorization', `Bearer ${tokenFor(officer)}`)
      .send({ listedInSearch: false })).status).toBe(403);
  });
});

describe('checking a pending request again', () => {
  it('reports pending, then signs the person in once approved', async () => {
    const org = await createOrg({ name: 'Check Again College' });
    const token = await onboarding('waiting@x.test');
    await request(app).post('/api/onboarding/access-requests').set('Authorization', `Bearer ${token}`)
      .send({ organizationCode: org.slug, role: 'STUDENT' });

    const pending = await request(app).post('/api/onboarding/status').set('Authorization', `Bearer ${token}`);
    expect(pending.status).toBe(200);
    expect(pending.body.status).toBe('ACCESS_PENDING');
    expect(pending.headers['set-cookie']).toBeUndefined();

    const user = await db.user.findFirst({ where: { email: 'waiting@x.test' } });
    await db.membership.create({ data: { userId: user.id, organizationId: org.id, role: 'STUDENT' } });
    const active = await request(app).post('/api/onboarding/status').set('Authorization', `Bearer ${token}`);
    expect(active.body.status).toBe('ACTIVE');
    expect(active.body.session.organization.name).toBe('Check Again College');
    expect([].concat(active.headers['set-cookie'] || []).some((c) => c.startsWith('tt_refresh='))).toBe(true);

    const expired = await request(app).post('/api/onboarding/status').set('Authorization', 'Bearer nope');
    expect(expired.status).toBe(401);
    expect(expired.body.code).toBe('ONBOARDING_EXPIRED');
  });
});

describe('merging duplicate organisations', () => {
  it('covers every organisation-scoped model', () => {
    expect(ORG_SCOPED_MODELS).toEqual(expect.arrayContaining(['Membership', 'Bus', 'Student', 'TripRun', 'FuelRecord', 'Payment']));
    expect(ORG_SCOPED_MODELS).not.toContain('Organization');
  });

  it('lists duplicates, previews, and moves everything into the kept organisation', async () => {
    const keep = await createOrg({ name: 'Mombasa Polytechnic' });
    const dupe = await createOrg({ name: 'mombasa polytechnic' });
    const admin = await createMember(keep, 'ORG_ADMIN');
    const student = await createMember(dupe, 'STUDENT');
    // The same person in both: the more senior role wins.
    const both = await createMember(dupe, 'ORG_ADMIN');
    await db.membership.create({ data: { userId: both.user.id, organizationId: keep.id, role: 'FLEET_MANAGER' } });
    await db.bus.create({ data: { organizationId: dupe.id, licensePlate: 'KDD 100D', capacity: 33 } });
    const token = await rootToken();

    const groups = (await request(app).get('/api/platform/organizations/duplicates').set('Authorization', `Bearer ${token}`)).body.groups;
    const group = groups.find((g) => g.key === 'mombasapolytechnic');
    expect(group.organizations.map((o) => o.id)).toEqual([keep.id, dupe.id]);

    const preview = await request(app).get(`/api/platform/organizations/${dupe.id}/merge-preview?intoId=${keep.id}`)
      .set('Authorization', `Bearer ${token}`);
    expect(preview.status).toBe(200);
    expect(preview.body.counts).toMatchObject({ Membership: 2, Bus: 1, Student: 1 });
    expect(preview.body.conflicts).toEqual([]);

    const unconfirmed = await request(app).post(`/api/platform/organizations/${dupe.id}/merge`)
      .set('Authorization', `Bearer ${token}`).send({ intoId: keep.id, confirmName: 'wrong' });
    expect(unconfirmed.status).toBe(400);

    const merged = await request(app).post(`/api/platform/organizations/${dupe.id}/merge`)
      .set('Authorization', `Bearer ${token}`).send({ intoId: keep.id, confirmName: 'Mombasa Polytechnic' });
    expect(merged.status).toBe(200);

    expect(await db.bus.count({ where: { organizationId: keep.id, licensePlate: 'KDD 100D' } })).toBe(1);
    expect(await db.student.count({ where: { organizationId: keep.id, userId: student.user.id } })).toBe(1);
    expect((await db.membership.findUnique({
      where: { userId_organizationId: { userId: both.user.id, organizationId: keep.id } },
    })).role).toBe('ORG_ADMIN');
    expect(await db.membership.count({ where: { organizationId: dupe.id } })).toBe(0);
    expect(await db.membership.count({ where: { organizationId: keep.id } })).toBe(3);
    expect(admin).toBeTruthy();

    const retired = await db.organization.findUnique({ where: { id: dupe.id } });
    expect(retired).toMatchObject({ status: 'SUSPENDED', mergedIntoId: keep.id, nameKey: null });

    // The old code now leads to the kept organisation.
    const lookup = await request(app).get(`/api/onboarding/organizations/${dupe.slug}`)
      .set('Authorization', `Bearer ${await onboarding('old-code@x.test')}`);
    expect(lookup.body.organization.name).toBe('Mombasa Polytechnic');

    // Merged organisations leave the lists and cannot be reactivated.
    const list = (await request(app).get('/api/platform/organizations').set('Authorization', `Bearer ${token}`)).body.organizations;
    expect(list.some((o) => o.id === dupe.id)).toBe(false);
    expect((await request(app).post(`/api/platform/organizations/${dupe.id}/reactivate`).set('Authorization', `Bearer ${token}`)).status).toBe(409);
  });

  it('refuses when the same vehicle is in both', async () => {
    const keep = await createOrg({ name: 'Plate Clash One' });
    const dupe = await createOrg({ name: 'PLATE CLASH ONE' });
    await db.bus.create({ data: { organizationId: keep.id, licensePlate: 'KCC 300C', capacity: 30 } });
    await db.bus.create({ data: { organizationId: dupe.id, licensePlate: 'KCC 300C', capacity: 30 } });
    const res = await request(app).post(`/api/platform/organizations/${dupe.id}/merge`)
      .set('Authorization', `Bearer ${await rootToken()}`).send({ intoId: keep.id, confirmName: 'Plate Clash One' });
    expect(res.status).toBe(409);
    expect(res.body.conflicts[0].label).toMatch(/KCC 300C/);
    expect((await db.organization.findUnique({ where: { id: dupe.id } })).mergedIntoId).toBeNull();
  });

  it('is for super admins only', async () => {
    const org = await createOrg();
    const admin = await createMember(org, 'ORG_ADMIN');
    const { tokenFor } = await import('./helpers.js');
    const res = await request(app).get('/api/platform/organizations/duplicates').set('Authorization', `Bearer ${tokenFor(admin)}`);
    expect(res.status).toBe(403);
  });
});

describe('platform metrics', () => {
  it('returns totals, period comparison and filled series', async () => {
    const org = await createOrg({ name: 'Metrics Org' });
    await db.bus.create({ data: { organizationId: org.id, licensePlate: 'KMM 001M', capacity: 30 } });
    const token = await rootToken();
    const res = await request(app).get('/api/platform/metrics?range=7d&fresh=1').set('Authorization', `Bearer ${token}`);
    expect(res.status).toBe(200);
    expect(res.body.range).toBe('7d');
    expect(res.body.series.activeUsers.length).toBeGreaterThanOrEqual(7);
    expect(res.body.kpis.current.newOrganizations).toBeGreaterThan(0);
    expect(res.body.kpis.current.activeUsers).toBeGreaterThan(0);
    expect(res.body.totals.organizations.active).toBeGreaterThan(0);
    expect(res.body.totals.vehicles).toBeGreaterThan(0);
    expect(res.body.topOrganizations.length).toBeLessThanOrEqual(10);
    // No one has signed in to it yet, so it is flagged as idle.
    expect(res.body.idleOrganizations.some((o) => o.name === 'Metrics Org')).toBe(true);

    const hourly = await request(app).get('/api/platform/metrics?range=24h&fresh=1').set('Authorization', `Bearer ${token}`);
    expect(hourly.body.bucket).toBe('hour');
    expect(hourly.body.series.pings.length).toBeGreaterThanOrEqual(24);

    const admin = await createMember(org, 'ORG_ADMIN');
    const { tokenFor } = await import('./helpers.js');
    expect((await request(app).get('/api/platform/metrics').set('Authorization', `Bearer ${tokenFor(admin)}`)).status).toBe(403);
  });
});
