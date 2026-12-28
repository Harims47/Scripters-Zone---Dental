import { Request, Response } from 'express';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { prisma } from '../db';
import dotenv from 'dotenv';
dotenv.config();
import { JWT_SECRET } from '../config/authConfig';

const SESSION_IDLE_MS = 30 * 60 * 1000; // 30 minutes idle timeout
const SESSION_JWT_EXPIRES_IN = '30m';

const getSessionCookieOptions = () => ({
  httpOnly: true,
  secure: process.env.NODE_ENV === 'production',
  sameSite: 'lax' as const,
  maxAge: SESSION_IDLE_MS
});

export const login = async (req: Request, res: Response) => {
  try {
    const { username, password } = req.body;
    
    if (!username || !password) {
      return res.status(400).json({ error: 'Username and password are required' });
    }

    const user = await prisma.user.findUnique({
      where: { username },
      include: {
        staff: true,
      }
    });

    if (!user) {
      return res.status(401).json({ error: 'Invalid credentials' });
    }

    const isMatch = await bcrypt.compare(password, user.passwordHash);
    if (!isMatch) {
      return res.status(401).json({ error: 'Invalid credentials' });
    }

    // Create JWT (30-minute sliding idle expiry)
    const token = jwt.sign(
      { id: user.id, username: user.username, role: user.role, staffId: user.staffId },
      JWT_SECRET,
      { expiresIn: SESSION_JWT_EXPIRES_IN }
    );

    // Set HTTP-only cookie
    res.cookie('token', token, getSessionCookieOptions());

    const safeUser = {
      id: user.id,
      username: user.username,
      role: user.role,
      staffId: user.staffId,
      staff: user.staff
    };

    return res.json({ message: 'Login successful', user: safeUser, token });
  } catch (error) {
    console.error('Login error:', error);
    return res.status(500).json({ error: 'Internal server error' });
  }
};

export const logout = (req: Request, res: Response) => {
  res.clearCookie('token', {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
  });
  return res.json({ message: 'Logout successful' });
};

export const me = (req: Request, res: Response) => {
  if (!req.user) {
    return res.status(401).json({ error: 'Unauthorized' });
  }
  return res.json({ user: req.user });
};

/**
 * Slides the 30-minute idle JWT & HTTP-only cookie when real user activity occurs
 * (background polling endpoints do not call this, so idle tabs expire after 30 minutes).
 */
export const keepAlive = (req: Request, res: Response) => {
  if (!req.user) {
    return res.status(401).json({ error: 'Unauthorized' });
  }

  const token = jwt.sign(
    {
      id: req.user.id,
      username: req.user.username,
      role: req.user.role,
      staffId: req.user.staffId
    },
    JWT_SECRET,
    { expiresIn: SESSION_JWT_EXPIRES_IN }
  );

  res.cookie('token', token, getSessionCookieOptions());
  return res.json({ success: true, expiresInMs: SESSION_IDLE_MS });
};

export const updateProfile = async (req: Request, res: Response) => {
  try {
    if (!req.user) {
      return res.status(401).json({ error: 'Unauthorized' });
    }

    const { name, phone } = req.body;

    if (!name || typeof name !== 'string' || !name.trim()) {
      return res.status(400).json({ error: 'Name is required' });
    }

    const trimmedName = name.trim();
    const trimmedPhone = typeof phone === 'string' ? phone.trim() : '';

    const user = await prisma.user.findUnique({
      where: { id: req.user.id },
      include: { staff: true }
    });

    if (!user) {
      return res.status(404).json({ error: 'User not found' });
    }

    let updatedStaff;
    if (user.staffId) {
      updatedStaff = await prisma.staff.update({
        where: { id: user.staffId },
        data: {
          name: trimmedName,
          phone: trimmedPhone,
        }
      });
    } else {
      updatedStaff = await prisma.staff.create({
        data: {
          name: trimmedName,
          phone: trimmedPhone,
          role: user.role,
          status: 'Active'
        }
      });
      await prisma.user.update({
        where: { id: user.id },
        data: { staffId: updatedStaff.id }
      });
    }

    const safeUser = {
      id: user.id,
      username: user.username,
      role: user.role,
      staffId: updatedStaff.id,
      staff: updatedStaff
    };

    return res.json({
      success: true,
      message: 'Profile updated successfully',
      user: safeUser
    });
  } catch (error) {
    console.error('Update profile error:', error);
    return res.status(500).json({ error: 'Internal server error while updating profile' });
  }
};

export const changePassword = async (req: Request, res: Response) => {
  try {
    if (!req.user) {
      return res.status(401).json({ error: 'Unauthorized' });
    }

    const { currentPassword, newPassword } = req.body;

    if (!currentPassword || typeof currentPassword !== 'string') {
      return res.status(400).json({ error: 'Current password is required' });
    }

    if (!newPassword || typeof newPassword !== 'string' || newPassword.length < 6) {
      return res.status(400).json({ error: 'New password must be at least 6 characters long' });
    }

    const user = await prisma.user.findUnique({
      where: { id: req.user.id }
    });

    if (!user) {
      return res.status(404).json({ error: 'User not found' });
    }

    const isMatch = await bcrypt.compare(currentPassword, user.passwordHash);
    if (!isMatch) {
      return res.status(400).json({ error: 'Current password is incorrect' });
    }

    const passwordHash = await bcrypt.hash(newPassword, 10);

    await prisma.user.update({
      where: { id: user.id },
      data: { passwordHash }
    });

    return res.json({
      success: true,
      message: 'Password changed successfully'
    });
  } catch (error) {
    console.error('Change password error:', error);
    return res.status(500).json({ error: 'Internal server error while changing password' });
  }
};
