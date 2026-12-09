import { Router } from 'express';
import {
  requireOnboardingToken, lookupOrganization, requestAccess, registerOrganization, searchOrganizations, checkStatus,
} from '../controllers/onboarding.controller.js';

const router = Router();
router.use(requireOnboardingToken);

router.get('/organizations', searchOrganizations);
router.get('/organizations/:code', lookupOrganization);
router.post('/status', checkStatus);
router.post('/access-requests', requestAccess);
router.post('/organizations', registerOrganization);

export default router;
