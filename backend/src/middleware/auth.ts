import { NextFunction, Request, Response } from 'express';
import jwt from 'jsonwebtoken';
import { Role } from '@prisma/client';
import { env } from '../config/env';

export interface AuthPayload {
    userId: string;
    role: Role;
}

declare global {
    namespace Express {
        interface Request {
            user?: AuthPayload;
        }
    }
}

export const AUTH_COOKIE_NAME = 'auth_token';

export function signAuthToken(payload: AuthPayload): string {
    return jwt.sign(payload, env.JWT_SECRET, { expiresIn: '7d' });
}

export function setAuthCookie(res: Response, token: string): void {
    res.cookie(AUTH_COOKIE_NAME, token, {
        httpOnly: true,
        sameSite: 'lax',
        secure: env.NODE_ENV === 'production',
        maxAge: 7 * 24 * 60 * 60 * 1000, // 7 days
    });
}

export function clearAuthCookie(res: Response): void {
    res.clearCookie(AUTH_COOKIE_NAME, {
        httpOnly: true,
        sameSite: 'lax',
        secure: env.NODE_ENV === 'production',
    });
}

function extractToken(req: Request): string | null {
    const cookieToken = req.cookies?.[AUTH_COOKIE_NAME];
    if (typeof cookieToken === 'string' && cookieToken.length > 0) {
        return cookieToken;
    }
    const authHeader = req.headers.authorization;
    if (authHeader?.startsWith('Bearer ')) {
        return authHeader.slice(7);
    }
    return null;
}

export function requireAuth(req: Request, res: Response, next: NextFunction): void {
    const token = extractToken(req);
    if (!token) {
        res.status(401).json({ error: 'Authentication required' });
        return;
    }

    try {
        const decoded = jwt.verify(token, env.JWT_SECRET) as AuthPayload;
        req.user = { userId: decoded.userId, role: decoded.role };
        next();
    } catch {
        res.status(401).json({ error: 'Invalid or expired session' });
    }
}

// Catalogue routes par use hoga: agar student logged-in hai to "Owned"/"Upgrade" dikhayenge
export function optionalAuth(req: Request, _res: Response, next: NextFunction): void {
    const token = extractToken(req);
    if (token) {
        try {
            const decoded = jwt.verify(token, env.JWT_SECRET) as AuthPayload;
            req.user = { userId: decoded.userId, role: decoded.role };
        } catch {
            // Ignore invalid token on public routes
        }
    }
    next();
}

export function requireAdmin(req: Request, res: Response, next: NextFunction): void {
    if (!req.user) {
        res.status(401).json({ error: 'Authentication required' });
        return;
    }
    if (req.user.role !== Role.ADMIN) {
        res.status(403).json({ error: 'Admin access required' });
        return;
    }
    next();
}