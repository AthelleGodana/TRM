import { Router } from 'express';
import { requireOnboardingToken, lookupOrganization, requestAccess, registerOrganization } from '../controllers/onboarding.controller.js';

const router = Router();
router.use(requireOnboardingToken);

router.get('/organizations/:code', lookupOrganization);
router.post('/access-requests', requestAccess);
router.post('/organizations', registerOrganization);

export default router;
