import { Router } from 'express';
import { requireAuth, requireRole } from '../middleware/auth.js';
import { initiatePayment, mpesaCallback, getMyPayments, getPaymentStatus } from '../controllers/payment.controller.js';

const router = Router();

// Daraja calls this server-to-server, so it has no JWT. Only the secret URL
// configured in MPESA_CALLBACK_SECRET is accepted.
router.post('/mpesa/callback/:secret', mpesaCallback);

router.use(requireAuth, requireRole('STUDENT'));
router.post('/initiate', initiatePayment);
router.get('/history', getMyPayments);
router.get('/:id', getPaymentStatus);

export default router;
