import { Router } from 'express';
import { login, logout, me, updateProfile } from '../controllers/authController';
import { requireAuth } from '../middleware/authMiddleware';
import { loginLimiter } from '../middleware/rateLimiters';

const router = Router();

router.post('/login', loginLimiter, login);
router.post('/logout', logout);
router.get('/me', requireAuth, me);
router.put('/profile', requireAuth, updateProfile);
router.put('/me', requireAuth, updateProfile);



export default router;
