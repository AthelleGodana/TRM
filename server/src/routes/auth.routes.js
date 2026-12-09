import express, { Router } from 'express';
import { register, login } from '../controllers/auth.controller.js';
import {
  googleSignIn, googleRedirect, refresh, logout, switchOrganization, me, publicConfig, requireAppHeader,
  requireDevLogin, listDevAccounts, devLogin, requireDemoLogin, listDemoAccounts, demoLogin,
  passwordLogin, changeOwnPassword,
} from '../controllers/session.controller.js';
import { requireAuth } from '../middleware/auth.js';

const router = Router();

router.get('/config', publicConfig);
router.post('/google', googleSignIn);
router.post('/google/redirect', express.urlencoded({ extended: false }), googleRedirect);
router.post('/refresh', requireAppHeader, refresh);
router.post('/logout', requireAppHeader, logout);
router.post('/switch-org', requireAppHeader, requireAuth, switchOrganization);
router.get('/me', requireAuth, me);
router.post('/password-login', passwordLogin);
router.put('/password', requireAppHeader, requireAuth, changeOwnPassword);

// Development only (DEV_LOGIN=true, never in production).
router.get('/dev-accounts', requireDevLogin, listDevAccounts);
router.post('/dev-login', requireDevLogin, devLogin);

// Demo Academy accounts, for presentations (DEMO_LOGIN=true).
router.get('/demo-accounts', requireDemoLogin, listDemoAccounts);
router.post('/demo-login', requireDemoLogin, demoLogin);

// Legacy password login (being retired in favour of Google sign-in).
router.post('/register', register);
router.post('/login', login);

export default router;
