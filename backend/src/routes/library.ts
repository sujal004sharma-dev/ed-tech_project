import { Router, Request, Response } from 'express';
import { prisma } from '../lib/prisma';
import { requireAuth } from '../middleware/auth';

const router = Router();

// GET /api/library
router.get('/', requireAuth, async (req: Request, res: Response) => {
    const now = new Date();
    const entitlements = await prisma.entitlement.findMany({
        where: {
            userId: req.user!.userId,
            revokedAt: null,
            OR: [{ expiresAt: null }, { expiresAt: { gt: now } }],
        },
        orderBy: { createdAt: 'desc' },
        include: {
            class: {
                include: {
                    board: true,
                    subjects: {
                        include: {
                            chapters: {
                                orderBy: { chapterNumber: 'asc' },
                                include: { materials: { select: { id: true, title: true, type: true } } },
                            },
                        },
                    },
                },
            },
            subject: {
                include: {
                    class: { include: { board: true } },
                    chapters: {
                        orderBy: { chapterNumber: 'asc' },
                        include: { materials: { select: { id: true, title: true, type: true } } },
                    },
                },
            },
            chapter: {
                include: {
                    subject: { include: { class: { include: { board: true } } } },
                    materials: { select: { id: true, title: true, type: true } },
                },
            },
        },
    });

    const freeChapters = await prisma.chapter.findMany({
        where: { isFree: true },
        orderBy: { chapterNumber: 'asc' },
        include: {
            subject: { include: { class: { include: { board: true } } } },
            materials: { select: { id: true, title: true, type: true } },
        },
    });

    res.json({ entitlements, freeChapters });
});

export default router;