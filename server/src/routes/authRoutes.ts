import { Router } from 'express';
import { login, logout, me, keepAlive, updateProfile, changePassword } from '../controllers/authController';
import { requireAuth } from '../middleware/authMiddleware';
import { loginLimiter } from '../middleware/rateLimiters';

const router = Router();

router.post('/login', loginLimiter, login);
router.post('/logout', logout);
router.get('/me', requireAuth, me);
router.post('/keep-alive', requireAuth, keepAlive);
router.put('/profile', requireAuth, updateProfile);
router.put('/me', requireAuth, updateProfile);
router.put('/change-password', requireAuth, changePassword);
router.post('/change-password', requireAuth, changePassword);



export default router;
