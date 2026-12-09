import { describe, it, expect, beforeAll, beforeEach, afterAll } from 'vitest';
import bcrypt from 'bcryptjs';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { verifyAccessToken } from '../src/services/token.service.js';
import { resetLockouts } from '../src/services/password.service.js';
import { bearer, createMember, createOrg, db, truncateAll } from './helpers.js';

const app = createApp();
const APP_HEADER = ['X-Transtrack-Request', '1'];
let org;
let other;
let admin;
let driver;

beforeAll(async () => {
  await truncateAll();
  org = await createOrg({ name: 'Password College' });
  other = await createOrg({ name: 'Elsewhere Ltd', profile: 'COMPANY' });
  admin = await createMember(org, 'ORG_ADMIN', { email: 'admin@pw.test' });
  driver = await createMember(org, 'DRIVER', { email: 'driver@pw.test' });
});
beforeEach(() => resetLockouts());
afterAll(() => db.$disconnect());

const login = (email, password) => request(app).post('/api/auth/password-login').send({ email, password });
const setFor = (actor, member, password) => request(app).put(`/api/org/members/${member.membership.id}/password`)
  .set('Authorization', bearer(actor)).send({ password });

describe('email + password sign-in', () => {
  it('an admin sets a member password, and the member signs in with it', async () => {
    expect((await login('driver@pw.test', 'bus-route-42')).status).toBe(401);
    expect((await setFor(admin, driver, 'short')).status).toBe(400);
    expect((await setFor(admin, driver, 'bus-route-42')).status).toBe(200);

    const res = await login(' Driver@PW.test ', 'bus-route-42');
    expect(res.status).toBe(200);
    expect(verifyAccessToken(res.body.accessToken)).toMatchObject({ userId: driver.user.id, role: 'DRIVER', organizationId: org.id });
    expect(res.body.session.user.hasPassword).toBe(true);
    expect([].concat(res.headers['set-cookie']).some((c) => c.startsWith('tt_refresh='))).toBe(true);

    const members = await request(app).get('/api/org/members').set('Authorization', bearer(admin));
    expect(members.body.members.find((m) => m.user.id === driver.user.id).user).toMatchObject({ hasPassword: true });
    expect(JSON.stringify(members.body)).not.toMatch(/\$2[aby]\$/);
  });

  it('refuses a wrong password with the same message as an unknown email', async () => {
    const wrong = await login('driver@pw.test', 'not-the-password');
    const unknown = await login('nobody@pw.test', 'whatever-123');
    expect(wrong.status).toBe(401);
    expect(unknown.status).toBe(401);
    expect(wrong.body.error).toBe(unknown.body.error);
  });

  it('locks an email out after repeated failures', async () => {
    for (let i = 0; i < 5; i += 1) expect((await login('driver@pw.test', `wrong-${i}-xxxx`)).status).toBe(401);
    expect((await login('driver@pw.test', 'bus-route-42')).status).toBe(429);
  });

  it('ignores legacy password hashes that were never set for email sign-in', async () => {
    const legacy = await createMember(org, 'DRIVER', { email: 'legacy@pw.test' });
    await db.user.update({ where: { id: legacy.user.id }, data: { password: await bcrypt.hash('old-password-1', 4) } });
    expect((await login('legacy@pw.test', 'old-password-1')).status).toBe(401);
  });

  it('only admins of the member’s only organisation can set it', async () => {
    const shared = await createMember(org, 'DRIVER', { email: 'shared@pw.test' });
    await db.membership.create({ data: { userId: shared.user.id, organizationId: other.id, role: 'DRIVER' } });
    expect((await setFor(admin, shared, 'shared-pass-1')).status).toBe(409);

    // A driver cannot set passwords, and an admin of another org cannot reach this member.
    expect((await setFor(driver, admin, 'takeover-123')).status).toBe(403);
    const otherAdmin = await createMember(other, 'ORG_ADMIN');
    expect((await setFor(otherAdmin, driver, 'takeover-123')).status).toBe(404);
    // Not your own (use the account menu), and never a super admin.
    expect((await setFor(admin, admin, 'my-own-pass-1')).status).toBe(400);
    const root = await createMember(org, 'ORG_ADMIN', { email: 'root-member@pw.test' });
    await db.user.update({ where: { id: root.user.id }, data: { isSuperAdmin: true } });
    expect((await setFor(admin, root, 'root-pass-123')).status).toBe(403);
  });

  it('setting a password signs the member out everywhere, and it can be turned off', async () => {
    const first = await login('driver@pw.test', 'bus-route-42');
    const cookie = [].concat(first.headers['set-cookie']).find((c) => c.startsWith('tt_refresh=')).split(';')[0];
    expect((await setFor(admin, driver, 'new-route-77')).status).toBe(200);
    expect((await request(app).post('/api/auth/refresh').set(...APP_HEADER).set('Cookie', cookie)).status).toBe(401);
    expect((await login('driver@pw.test', 'bus-route-42')).status).toBe(401);
    expect((await login('driver@pw.test', 'new-route-77')).status).toBe(200);

    const off = await request(app).delete(`/api/org/members/${driver.membership.id}/password`).set('Authorization', bearer(admin));
    expect(off.status).toBe(200);
    expect((await login('driver@pw.test', 'new-route-77')).status).toBe(401);
  });

  it('people set and change their own password', async () => {
    const put = (body) => request(app).put('/api/auth/password').set(...APP_HEADER).set('Authorization', bearer(admin)).send(body);
    expect((await put({ newPassword: 'admin-pass-1' })).status).toBe(200);
    expect((await put({ newPassword: 'admin-pass-2' })).status).toBe(400);
    expect((await put({ currentPassword: 'wrong-one-1', newPassword: 'admin-pass-2' })).status).toBe(400);
    expect((await put({ currentPassword: 'admin-pass-1', newPassword: 'admin-pass-2' })).status).toBe(200);
    expect((await login('admin@pw.test', 'admin-pass-2')).status).toBe(200);
  });
});
