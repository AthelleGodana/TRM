import { describe, it, expect, beforeAll, afterAll, afterEach } from 'vitest';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { env } from '../src/config/env.js';
import { verifyAccessToken } from '../src/services/token.service.js';
import { createMember, createOrg, db, truncateAll } from './helpers.js';

const app = createApp();
let officer;

beforeAll(async () => {
  await truncateAll();
  const demo = await createOrg({ name: 'Demo Academy', profile: 'SCHOOL', slug: 'demo-academy' });
  const other = await createOrg({ name: 'Real University' });
  officer = await createMember(demo, 'FLEET_MANAGER', { email: 'transport.officer@demo.transtrack.local' });
  await createMember(demo, 'ORG_ADMIN', { email: 'jrgodanajr@x.test' });
  await createMember(other, 'FLEET_MANAGER', { email: 'outsider@demo.transtrack.local' });
  const both = await createMember(demo, 'DRIVER', { email: 'both@demo.transtrack.local' });
  await db.membership.create({ data: { userId: both.user.id, organizationId: other.id, role: 'DRIVER' } });
  await db.user.create({ data: { email: 'platform@demo.transtrack.local', firstName: 'P', lastName: 'A', isSuperAdmin: true } });
});
afterEach(() => { env.demoLogin = false; env.devLogin = false; env.nodeEnv = 'test'; });
afterAll(() => db.$disconnect());

const demoLogin = (email) => request(app).post('/api/auth/demo-login').send({ email });
const production = () => { env.demoLogin = true; env.nodeEnv = 'production'; };

describe('demo-account sign-in', () => {
  it('is hidden unless DEMO_LOGIN is on', async () => {
    expect((await demoLogin('transport.officer@demo.transtrack.local')).status).toBe(404);
    expect((await request(app).get('/api/auth/demo-accounts')).status).toBe(404);
    expect((await request(app).get('/api/auth/config')).body.demoLogin).toBe(false);
  });

  it('signs in a Demo Academy account in production, by email or short name', async () => {
    production();
    expect((await request(app).get('/api/auth/config')).body.demoLogin).toBe(true);
    for (const email of ['Transport.Officer@demo.transtrack.local', 'transport.officer']) {
      const res = await demoLogin(email);
      expect(res.status).toBe(200);
      expect(verifyAccessToken(res.body.accessToken)).toMatchObject({ userId: officer.user.id, role: 'FLEET_MANAGER' });
    }
  });

  it('lists only Demo Academy demo accounts', async () => {
    production();
    const emails = (await request(app).get('/api/auth/demo-accounts')).body.accounts.map((a) => a.email);
    expect(emails).toEqual(['transport.officer@demo.transtrack.local']);
  });

  it('refuses real accounts, super admins and members of other organisations', async () => {
    production();
    expect((await demoLogin('jrgodanajr@x.test')).status).toBe(403);
    expect((await demoLogin(env.superAdminEmail || 'root@x.test')).status).toBe(403);
    expect((await demoLogin('platform@demo.transtrack.local')).status).toBe(404);
    expect((await demoLogin('outsider@demo.transtrack.local')).status).toBe(404);
    expect((await demoLogin('both@demo.transtrack.local')).status).toBe(404);
    expect((await demoLogin('nobody')).status).toBe(404);
  });
});
