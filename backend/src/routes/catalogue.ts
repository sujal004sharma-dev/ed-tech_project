import { Router, Request, Response } from 'express';
import { z } from 'zod';
import { ProductType } from '@prisma/client';
import { prisma } from '../lib/prisma';
import { optionalAuth, requireAuth } from '../middleware/auth';
import { getUserAccessSnapshot, isProductOwned } from '../services/entitlementService';
import { buildServerCartQuote, PricingError } from '../services/pricingService';

const router = Router();

// GET /api/catalogue?q=trigonometry&boardId=...&classId=...&subjectId=...
router.get('/', optionalAuth, async (req: Request, res: Response) => {
    const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';
    const snapshot = req.user ? await getUserAccessSnapshot(req.user.userId) : null;

    const boards = await prisma.board.findMany({
        orderBy: { name: 'asc' },
        include: {
            classes: {
                orderBy: { sortOrder: 'asc' },
                include: {
                    products: {
                        where: { isActive: true, type: { in: [ProductType.MONTHLY_PASS, ProductType.ANNUAL_PASS] } },
                        include: { prices: { where: { isActive: true }, orderBy: { createdAt: 'desc' }, take: 1 } },
                    },
                    subjects: {
                        orderBy: { name: 'asc' },
                        include: {
                            products: {
                                where: { isActive: true, type: ProductType.SUBJECT_PACK },
                                include: { prices: { where: { isActive: true }, orderBy: { createdAt: 'desc' }, take: 1 } },
                            },
                            chapters: {
                                where: q
                                    ? { title: { contains: q, mode: 'insensitive' } }
                                    : undefined,
                                orderBy: { chapterNumber: 'asc' },
                                include: {
                                    materials: { select: { id: true, title: true, type: true } },
                                    products: {
                                        where: { isActive: true, type: ProductType.CHAPTER },
                                        include: { prices: { where: { isActive: true }, orderBy: { createdAt: 'desc' }, take: 1 } },
                                    },
                                },
                            },
                        },
                    },
                },
            },
        },
    });

    const bundles = await prisma.product.findMany({
        where: {
            isActive: true,
            type: ProductType.BUNDLE,
            ...(q ? { title: { contains: q, mode: 'insensitive' } } : {}),
        },
        include: {
            prices: { where: { isActive: true }, orderBy: { createdAt: 'desc' }, take: 1 },
            bundleItems: {
                include: {
                    subject: { select: { id: true, name: true, classId: true } },
                    chapter: { include: { subject: { select: { id: true, classId: true } } } },
                },
            },
        },
    });

    // Enrich with access state when user is logged in
    const enrichedBoards = boards.map((board) => ({
        ...board,
        classes: board.classes.map((cls) => {
            const hasClassPass = snapshot ? snapshot.ownedClassIds.has(cls.id) : false;
            const activePass = snapshot?.activeClassPasses.find((p) => p.classId === cls.id) ?? null;

            return {
                ...cls,
                hasClassPass,
                passExpiresAt: activePass?.expiresAt ?? null,
                products: cls.products.map((p) => ({
                    ...p,
                    pricePaise: p.prices[0]?.amountPaise ?? 0,
                })),
                subjects: cls.subjects.map((sub) => {
                    const subjectOwned = snapshot
                        ? snapshot.ownedSubjectIds.has(sub.id) || hasClassPass
                        : false;
                    const upgradeCreditPaise = snapshot
                        ? snapshot.chapterPaidBySubjectPaise.get(sub.id) ?? 0
                        : 0;

                    return {
                        ...sub,
                        owned: subjectOwned,
                        products: sub.products.map((p) => {
                            const listPrice = p.prices[0]?.amountPaise ?? 0;
                            const credit = subjectOwned ? 0 : Math.min(listPrice, upgradeCreditPaise);
                            return {
                                ...p,
                                pricePaise: listPrice,
                                upgradeCreditPaise: credit,
                                effectivePricePaise: Math.max(0, listPrice - credit),
                                owned: subjectOwned,
                            };
                        }),
                        chapters: sub.chapters.map((ch) => {
                            const chapterOwned = snapshot
                                ? ch.isFree || snapshot.ownedChapterIds.has(ch.id) || subjectOwned
                                : false;
                            return {
                                ...ch,
                                owned: chapterOwned,
                                products: ch.products.map((p) => ({
                                    ...p,
                                    pricePaise: p.prices[0]?.amountPaise ?? 0,
                                    owned: chapterOwned,
                                })),
                            };
                        }),
                    };
                }),
            };
        }),
    }));

    const enrichedBundles = bundles.map((b) => ({
        ...b,
        pricePaise: b.prices[0]?.amountPaise ?? 0,
        owned: snapshot ? isProductOwned(b, snapshot) : false,
    }));

    res.json({ boards: enrichedBoards, bundles: enrichedBundles });
});

// GET /api/catalogue/products/:id (S3 Product Detail Page)
router.get('/products/:id', optionalAuth, async (req: Request, res: Response) => {
    const productId = String(req.params.id);
    const product = await prisma.product.findUnique({
        where: { id: productId },
        include: {
            prices: { where: { isActive: true }, orderBy: { createdAt: 'desc' }, take: 1 },
            chapter: { include: { subject: { include: { class: { include: { board: true } } } }, materials: { select: { id: true, title: true, type: true } } } },
            subject: { include: { class: { include: { board: true } }, chapters: { orderBy: { chapterNumber: 'asc' }, select: { id: true, title: true, chapterNumber: true, isFree: true } } } },
            class: { include: { board: true, subjects: { include: { chapters: { select: { id: true, title: true } } } } } },
            bundleItems: {
                include: {
                    subject: { include: { class: true, chapters: { select: { id: true, title: true } } } },
                    chapter: { include: { subject: true } },
                },
            },
        },
    });

    if (!product) {
        res.status(404).json({ error: 'Product not found' });
        return;
    }

    const listPricePaise = product.prices[0]?.amountPaise ?? 0;
    let owned = false;
    let upgradeCreditPaise = 0;

    if (req.user) {
        const snapshot = await getUserAccessSnapshot(req.user.userId);
        owned = isProductOwned(product, snapshot);
        if (!owned && product.type === ProductType.SUBJECT_PACK && product.subjectId) {
            upgradeCreditPaise = Math.min(
                listPricePaise,
                snapshot.chapterPaidBySubjectPaise.get(product.subjectId) ?? 0
            );
        }
    }

    res.json({
        product: {
            ...product,
            pricePaise: listPricePaise,
            upgradeCreditPaise,
            effectivePricePaise: Math.max(0, listPricePaise - upgradeCreditPaise),
            owned,
            state: owned ? 'OWNED' : upgradeCreditPaise > 0 ? 'UPGRADE' : 'BUY',
        },
    });
});

// POST /api/catalogue/quote (S4 Cart preview with coupon + GST split)
const quoteSchema = z.object({
    productIds: z.array(z.string().min(1)).min(1),
    couponCode: z.string().optional(),
});

router.post('/quote', requireAuth, async (req: Request, res: Response) => {
    const parsed = quoteSchema.safeParse(req.body);
    if (!parsed.success) {
        res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid cart' });
        return;
    }

    try {
        const { quote } = await buildServerCartQuote(
            req.user!.userId,
            parsed.data.productIds,
            parsed.data.couponCode
        );
        res.json({ quote });
    } catch (err) {
        if (err instanceof PricingError) {
            res.status(err.statusCode).json({ error: err.message });
            return;
        }
        throw err;
    }
});

export default router;