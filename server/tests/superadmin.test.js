import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { env } from '../src/config/env.js';
import { verifyAccessToken } from '../src/services/token.service.js';
import { ensureSuperAdmin } from '../src/services/bootstrap.js';
import { createMember, createOrg, db, truncateAll } from './helpers.js';
import { googleToken, stubGoogleCerts } from './google.js';

const app = createApp();
const APP_HEADER = ['X-Transtrack-Request', '1'];

let orgA;
let orgB;
let pending;

beforeAll(async () => {
  await truncateAll();
  stubGoogleCerts();
  await ensureSuperAdmin();
  orgA = await createOrg({ name: 'Alpha College' });
  orgB = await createOrg({ name: 'Beta Ltd', profile: 'COMPANY' });
  pending = await createOrg({ name: 'Pending School', profile: 'SCHOOL', status: 'PENDING' });
  await db.bus.create({ data: { organizationId: orgA.id, licensePlate: 'KAA 001A', capacity: 30 } });
  await db.bus.create({ data: { organizationId: orgB.id, licensePlate: 'KBB 002B', capacity: 30 } });
});
afterAll(() => db.$disconnect());

// One Google account (sub) per email, as in real life.
const subs = new Map();
const subFor = (email) => { if (!subs.has(email)) subs.set(email, String(5000 + subs.size)); return subs.get(email); };
const signIn = (email) => request(app).post('/api/auth/google').send({ credential: googleToken({ email, sub: subFor(email) }) });
const cookieOf = (res) => [].concat(res.headers['set-cookie'] || []).find((c) => c.startsWith('tt_refresh='))?.split(';')[0];
const switchOrg = (res, organizationId) => request(app).post('/api/auth/switch-org').set(...APP_HEADER)
  .set('Authorization', `Bearer ${res.body.accessToken}`).set('Cookie', cookieOf(res))
  .send({ organizationId });
const buses = (res) => request(app).get('/api/admin/buses').set('Authorization', `Bearer ${res.body.accessToken}`);

describe('super admins can open any organisation', () => {
  it('lists every organisation to switch to', async () => {
    const root = await signIn(env.superAdminEmail);
    expect(root.body.session.superAdmin).toBe(true);
    const names = root.body.session.memberships.map((m) => m.name);
    expect(names).toEqual(expect.arrayContaining(['Alpha College', 'Beta Ltd', 'Pending School']));
  });

  it('opens an organisation as its admin and sees only that organisation', async () => {
    const root = await signIn(env.superAdminEmail);
    const opened = await switchOrg(root, orgA.id);
    expect(opened.status).toBe(200);
    expect(verifyAccessToken(opened.body.accessToken)).toMatchObject({ organizationId: orgA.id, role: 'ORG_ADMIN', superAdmin: true });
    expect(opened.body.session).toMatchObject({ role: 'ORG_ADMIN', viewingAsSuperAdmin: true, organization: { id: orgA.id } });

    const list = await buses(opened);
    expect(list.status).toBe(200);
    const plates = JSON.stringify(list.body);
    expect(plates).toContain('KAA 001A');
    expect(plates).not.toContain('KBB 002B');

    // /me and refresh keep the organisation.
    const me = await request(app).get('/api/auth/me').set('Authorization', `Bearer ${opened.body.accessToken}`);
    expect(me.body.session.organization.id).toBe(orgA.id);
    const again = await request(app).post('/api/auth/refresh').set(...APP_HEADER).set('Cookie', cookieOf(opened));
    expect(again.status).toBe(200);
    expect(again.body.session).toMatchObject({ viewingAsSuperAdmin: true, organization: { id: orgA.id } });

    // Platform routes need the platform session, and switching back gives it.
    expect((await request(app).get('/api/platform/organizations').set('Authorization', `Bearer ${opened.body.accessToken}`)).status).toBe(403);
    const back = await switchOrg(again, null);
    expect(back.status).toBe(200);
    expect(back.body.session).toMatchObject({ role: 'SUPER_ADMIN', organization: null, viewingAsSuperAdmin: false });
    expect((await request(app).get('/api/platform/organizations').set('Authorization', `Bearer ${back.body.accessToken}`)).status).toBe(200);
  });

  it('can inspect a pending organisation', async () => {
    const root = await signIn(env.superAdminEmail);
    const opened = await switchOrg(root, pending.id);
    expect(opened.status).toBe(200);
    expect((await buses(opened)).status).toBe(200);
  });

  it('returns 404 for an organisation that does not exist', async () => {
    const root = await signIn(env.superAdminEmail);
    expect((await switchOrg(root, 999999)).status).toBe(404);
  });

  it('stops working as soon as the super admin flag is removed', async () => {
    const other = await db.user.create({ data: { email: 'second.root@x.test', firstName: 'Second', lastName: 'Root', isSuperAdmin: true } });
    const root = await signIn('second.root@x.test');
    const opened = await switchOrg(root, orgA.id);
    expect(opened.status).toBe(200);
    await db.user.update({ where: { id: other.id }, data: { isSuperAdmin: false } });
    expect((await buses(opened)).status).toBe(401);
    const refreshed = await request(app).post('/api/auth/refresh').set(...APP_HEADER).set('Cookie', cookieOf(opened));
    expect(refreshed.status).toBe(403);
  });

  it('ordinary users still cannot open organisations they do not belong to', async () => {
    await createMember(orgA, 'ORG_ADMIN', { email: 'alpha.admin@x.test' });
    const admin = await signIn('alpha.admin@x.test');
    expect(admin.body.session.memberships).toHaveLength(1);
    expect((await switchOrg(admin, orgB.id)).status).toBe(404);
    expect((await switchOrg(admin, null)).status).toBe(404);
  });
});
