import { Router, Request, Response } from 'express';
import crypto from 'crypto';
import bcrypt from 'bcryptjs';
import { z } from 'zod';
import { Role } from '@prisma/client';
import { prisma } from '../lib/prisma';
import { env } from '../config/env';
import {
    clearAuthCookie,
    requireAuth,
    setAuthCookie,
    signAuthToken,
} from '../middleware/auth';
import { authRateLimiter } from '../middleware/rateLimit';

const router = Router();

const registerSchema = z.object({
    name: z.string().trim().min(2, 'Name must be at least 2 characters'),
    email: z.string().trim().email('Valid email is required').toLowerCase(),
    password: z.string().min(6, 'Password must be at least 6 characters'),
    phone: z
        .string()
        .trim()
        .regex(/^\d{10}$/, 'Phone must be 10 digits')
        .optional(),
});

const loginSchema = z.object({
    email: z.string().trim().email('Valid email is required').toLowerCase(),
    password: z.string().min(1, 'Password is required'),
});

const otpRequestSchema = z.object({
    phone: z.string().trim().regex(/^\d{10}$/, 'Enter a valid 10-digit mobile number'),
});

const otpVerifySchema = z.object({
    phone: z.string().trim().regex(/^\d{10}$/, 'Enter a valid 10-digit mobile number'),
    code: z.string().trim().length(6, 'OTP must be 6 digits'),
    name: z.string().trim().min(2).optional(),
});

function serializeUser(user: {
    id: string;
    name: string;
    email: string | null;
    phone: string | null;
    role: Role;
}) {
    return {
        id: user.id,
        name: user.name,
        email: user.email,
        phone: user.phone,
        role: user.role,
    };
}

// POST /api/auth/register
router.post('/register', authRateLimiter, async (req: Request, res: Response) => {
    const parsed = registerSchema.safeParse(req.body);
    if (!parsed.success) {
        res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid input' });
        return;
    }

    const { name, email, password, phone } = parsed.data;

    const existingEmail = await prisma.user.findUnique({ where: { email } });
    if (existingEmail) {
        res.status(409).json({ error: 'An account with this email already exists' });
        return;
    }

    if (phone) {
        const existingPhone = await prisma.user.findUnique({ where: { phone } });
        if (existingPhone) {
            res.status(409).json({ error: 'An account with this phone already exists' });
            return;
        }
    }

    const passwordHash = await bcrypt.hash(password, 10);

    // Security: Role is always STUDENT on self-signup, never accepted from req.body
    const user = await prisma.user.create({
        data: { name, email, phone: phone ?? null, passwordHash, role: Role.STUDENT },
    });

    const token = signAuthToken({ userId: user.id, role: user.role });
    setAuthCookie(res, token);

    res.status(201).json({ user: serializeUser(user) });
});

// POST /api/auth/login
router.post('/login', authRateLimiter, async (req: Request, res: Response) => {
    const parsed = loginSchema.safeParse(req.body);
    if (!parsed.success) {
        res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid input' });
        return;
    }

    const { email, password } = parsed.data;
    const user = await prisma.user.findUnique({ where: { email } });

    if (!user || !user.passwordHash) {
        res.status(401).json({ error: 'Invalid email or password' });
        return;
    }

    const valid = await bcrypt.compare(password, user.passwordHash);
    if (!valid) {
        res.status(401).json({ error: 'Invalid email or password' });
        return;
    }

    const token = signAuthToken({ userId: user.id, role: user.role });
    setAuthCookie(res, token);

    res.json({ user: serializeUser(user) });
});

// POST /api/auth/otp/request (Mocked SMS OTP)
router.post('/otp/request', authRateLimiter, async (req: Request, res: Response) => {
    const parsed = otpRequestSchema.safeParse(req.body);
    if (!parsed.success) {
        res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid phone' });
        return;
    }

    const { phone } = parsed.data;
    const code = String(crypto.randomInt(100000, 999999));
    const expiresAt = new Date(Date.now() + 5 * 60 * 1000); // 5 min

    await prisma.otpCode.create({
        data: { phone, code, expiresAt },
    });

    console.log(`📱 [MOCKED SMS] OTP for ${phone} is: ${code}`);

    res.json({
        message: 'OTP sent (mocked SMS)',
        ...(env.NODE_ENV !== 'production' ? { devMockOtp: code } : {}),
    });
});

// POST /api/auth/otp/verify
router.post('/otp/verify', authRateLimiter, async (req: Request, res: Response) => {
    const parsed = otpVerifySchema.safeParse(req.body);
    if (!parsed.success) {
        res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid input' });
        return;
    }

    const { phone, code, name } = parsed.data;

    const otpRecord = await prisma.otpCode.findFirst({
        where: {
            phone,
            code,
            used: false,
            expiresAt: { gt: new Date() },
        },
        orderBy: { createdAt: 'desc' },
    });

    if (!otpRecord) {
        res.status(401).json({ error: 'Invalid or expired OTP' });
        return;
    }

    await prisma.otpCode.update({
        where: { id: otpRecord.id },
        data: { used: true },
    });

    let user = await prisma.user.findUnique({ where: { phone } });
    if (!user) {
        user = await prisma.user.create({
            data: {
                name: name ?? `Student ${phone.slice(-4)}`,
                phone,
                role: Role.STUDENT,
            },
        });
    }

    const token = signAuthToken({ userId: user.id, role: user.role });
    setAuthCookie(res, token);

    res.json({ user: serializeUser(user) });
});

// POST /api/auth/logout
router.post('/logout', (_req: Request, res: Response) => {
    clearAuthCookie(res);
    res.json({ message: 'Logged out' });
});

// GET /api/auth/me
router.get('/me', requireAuth, async (req: Request, res: Response) => {
    const user = await prisma.user.findUnique({
        where: { id: req.user!.userId },
    });
    if (!user) {
        clearAuthCookie(res);
        res.status(401).json({ error: 'User not found' });
        return;
    }
    res.json({ user: serializeUser(user) });
});

export default router;