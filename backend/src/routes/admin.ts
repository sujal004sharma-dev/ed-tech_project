import { Router, Request, Response } from 'express';
import fs from 'fs';
import path from 'path';
import multer from 'multer';
import { z } from 'zod';
import {
    DiscountType,
    EntitlementScope,
    EntitlementSource,
    MaterialType,
    OrderStatus,
    ProductType,
} from '@prisma/client';
import { prisma } from '../lib/prisma';
import { requireAdmin, requireAuth } from '../middleware/auth';

const router = Router();
router.use(requireAuth, requireAdmin);

const chapterUploadDir = path.join(process.cwd(), 'uploads', 'chapters');
fs.mkdirSync(chapterUploadDir, { recursive: true });

const upload = multer({
    storage: multer.diskStorage({
        destination: (_req, _file, cb) => cb(null, chapterUploadDir),
        filename: (_req, file, cb) => {
            const clean = file.originalname.replace(/[^a-zA-Z0-9._-]/g, '_');
            cb(null, `${Date.now()}-${clean}`);
        },
    }),
    fileFilter: (_req, file, cb) => {
        if (file.mimetype === 'application/pdf') cb(null, true);
        else cb(new Error('Only PDF files are allowed'));
    },
    limits: { fileSize: 15 * 1024 * 1024 },
});

// ---------- A1: Catalogue CRUD ----------
router.post('/boards', async (req: Request, res: Response) => {
    const schema = z.object({ name: z.string().min(2) });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
        res.status(400).json({ error: parsed.error.issues[0]?.message });
        return;
    }
    const slug = parsed.data.name.toLowerCase().replace(/[^a-z0-9]+/g, '-');
    const board = await prisma.board.create({ data: { name: parsed.data.name, slug } });
    res.status(201).json({ board });
});

router.delete('/boards/:id', async (req: Request, res: Response) => {
    await prisma.board.delete({ where: { id: String(req.params.id) } });
    res.json({ ok: true });
});

router.post('/classes', async (req: Request, res: Response) => {
    const schema = z.object({ boardId: z.string().min(1), name: z.string().min(1), sortOrder: z.coerce.number().default(0) });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
        res.status(400).json({ error: parsed.error.issues[0]?.message });
        return;
    }
    const cls = await prisma.class.create({ data: parsed.data });
    res.status(201).json({ class: cls });
});

router.delete('/classes/:id', async (req: Request, res: Response) => {
    await prisma.class.delete({ where: { id: String(req.params.id) } });
    res.json({ ok: true });
});

router.post('/subjects', async (req: Request, res: Response) => {
    const schema = z.object({ classId: z.string().min(1), name: z.string().min(1) });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
        res.status(400).json({ error: parsed.error.issues[0]?.message });
        return;
    }
    const subject = await prisma.subject.create({ data: parsed.data });
    res.status(201).json({ subject });
});

router.delete('/subjects/:id', async (req: Request, res: Response) => {
    await prisma.subject.delete({ where: { id: String(req.params.id) } });
    res.json({ ok: true });
});

router.post('/chapters', async (req: Request, res: Response) => {
    const schema = z.object({
        subjectId: z.string().min(1),
        title: z.string().min(2),
        description: z.string().optional(),
        chapterNumber: z.coerce.number().int().positive(),
        isFree: z.boolean().default(false),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
        res.status(400).json({ error: parsed.error.issues[0]?.message });
        return;
    }
    const chapter = await prisma.chapter.create({ data: parsed.data });
    res.status(201).json({ chapter });
});

router.patch('/chapters/:id', async (req: Request, res: Response) => {
    const schema = z.object({
        title: z.string().min(2).optional(),
        description: z.string().optional(),
        isFree: z.boolean().optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
        res.status(400).json({ error: parsed.error.issues[0]?.message });
        return;
    }
    const chapter = await prisma.chapter.update({
        where: { id: String(req.params.id) },
        data: parsed.data,
    });
    res.json({ chapter });
});

router.delete('/chapters/:id', async (req: Request, res: Response) => {
    await prisma.chapter.delete({ where: { id: String(req.params.id) } });
    res.json({ ok: true });
});

// ---------- A2: Upload PDF Material to Chapter ----------
router.post('/chapters/:id/materials', upload.single('file'), async (req: Request, res: Response) => {
    if (!req.file) {
        res.status(400).json({ error: 'PDF file is required (field name: file)' });
        return;
    }
    const chapterId = String(req.params.id);
    const title = typeof req.body.title === 'string' && req.body.title.trim() ? req.body.title.trim() : req.file.originalname;
    const relativePath = path.relative(process.cwd(), req.file.path);

    const material = await prisma.material.create({
        data: {
            chapterId,
            title,
            type: MaterialType.PDF,
            filePath: relativePath,
            fileName: req.file.originalname,
            mimeType: req.file.mimetype,
            sizeBytes: req.file.size,
        },
    });
    res.status(201).json({ material });
});

// ---------- A3: Create Products & Set Prices ----------
router.post('/products', async (req: Request, res: Response) => {
    const schema = z.object({
        title: z.string().min(2),
        description: z.string().optional(),
        type: z.nativeEnum(ProductType),
        chapterId: z.string().optional(),
        subjectId: z.string().optional(),
        classId: z.string().optional(),
        accessDays: z.coerce.number().int().positive().nullable().optional(),
        amountPaise: z.coerce.number().int().nonnegative(),
        bundleSubjectIds: z.array(z.string()).optional(),
        bundleChapterIds: z.array(z.string()).optional(),
    });

    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
        res.status(400).json({ error: parsed.error.issues[0]?.message });
        return;
    }

    const { amountPaise, bundleSubjectIds, bundleChapterIds, ...rest } = parsed.data;
    const product = await prisma.product.create({
        data: {
            ...rest,
            prices: { create: { amountPaise } },
            bundleItems:
                rest.type === ProductType.BUNDLE
                    ? {
                        create: [
                            ...(bundleSubjectIds ?? []).map((subjectId) => ({ subjectId })),
                            ...(bundleChapterIds ?? []).map((chapterId) => ({ chapterId })),
                        ],
                    }
                    : undefined,
        },
        include: { prices: true, bundleItems: true },
    });

    res.status(201).json({ product });
});

router.patch('/products/:id/price', async (req: Request, res: Response) => {
    const schema = z.object({ amountPaise: z.coerce.number().int().nonnegative() });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
        res.status(400).json({ error: parsed.error.issues[0]?.message });
        return;
    }
    const productId = String(req.params.id);
    await prisma.price.updateMany({ where: { productId, isActive: true }, data: { isActive: false } });
    const price = await prisma.price.create({
        data: { productId, amountPaise: parsed.data.amountPaise, isActive: true },
    });
    res.json({ price });
});

// ---------- A4: View All Orders & Payments (with date & status filters) ----------
router.get('/orders', async (req: Request, res: Response) => {
    const status = typeof req.query.status === 'string' && req.query.status ? (req.query.status as OrderStatus) : undefined;
    const from = typeof req.query.from === 'string' && req.query.from ? new Date(req.query.from) : undefined;
    const to = typeof req.query.to === 'string' && req.query.to ? new Date(req.query.to + 'T23:59:59.999Z') : undefined;

    const orders = await prisma.order.findMany({
        where: {
            ...(status ? { status } : {}),
            ...(from || to
                ? {
                    createdAt: {
                        ...(from ? { gte: from } : {}),
                        ...(to ? { lte: to } : {}),
                    },
                }
                : {}),
        },
        orderBy: { createdAt: 'desc' },
        include: {
            user: { select: { id: true, name: true, email: true, phone: true } },
            items: true,
            payments: { orderBy: { createdAt: 'desc' } },
        },
    });

    const webhookEvents = await prisma.webhookEvent.findMany({
        orderBy: { createdAt: 'desc' },
        take: 25,
    });

    res.json({ orders, webhookEvents });
});

// ---------- A5: Coupons ----------
router.get('/coupons', async (_req: Request, res: Response) => {
    const coupons = await prisma.coupon.findMany({ orderBy: { createdAt: 'desc' } });
    res.json({ coupons });
});

router.post('/coupons', async (req: Request, res: Response) => {
    const schema = z.object({
        code: z.string().trim().min(2).toUpperCase(),
        discountType: z.nativeEnum(DiscountType),
        discountValue: z.coerce.number().int().positive(),
        maxUses: z.coerce.number().int().positive().nullable().optional(),
        expiresAt: z.string().nullable().optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
        res.status(400).json({ error: parsed.error.issues[0]?.message });
        return;
    }
    const coupon = await prisma.coupon.create({
        data: {
            code: parsed.data.code,
            discountType: parsed.data.discountType,
            discountValue: parsed.data.discountValue,
            maxUses: parsed.data.maxUses ?? null,
            expiresAt: parsed.data.expiresAt ? new Date(parsed.data.expiresAt) : null,
        },
    });
    res.status(201).json({ coupon });
});

router.patch('/coupons/:id/toggle', async (req: Request, res: Response) => {
    const id = String(req.params.id);
    const existing = await prisma.coupon.findUnique({ where: { id } });
    if (!existing) {
        res.status(404).json({ error: 'Coupon not found' });
        return;
    }
    const coupon = await prisma.coupon.update({
        where: { id },
        data: { isActive: !existing.isActive },
    });
    res.json({ coupon });
});

// ---------- A6: Manual Grant / Revoke with Reason ----------
router.get('/students', async (_req: Request, res: Response) => {
    const students = await prisma.user.findMany({
        where: { role: 'STUDENT' },
        select: {
            id: true,
            name: true,
            email: true,
            phone: true,
            entitlements: {
                orderBy: { createdAt: 'desc' },
                include: { chapter: true, subject: true, class: true },
            },
        },
    });
    res.json({ students });
});

router.post('/entitlements/grant', async (req: Request, res: Response) => {
    const schema = z.object({
        userId: z.string().min(1),
        scopeType: z.nativeEnum(EntitlementScope),
        chapterId: z.string().optional(),
        subjectId: z.string().optional(),
        classId: z.string().optional(),
        accessDays: z.coerce.number().int().positive().nullable().optional(),
        reason: z.string().min(3),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
        res.status(400).json({ error: parsed.error.issues[0]?.message });
        return;
    }
    const expiresAt = parsed.data.accessDays
        ? new Date(Date.now() + parsed.data.accessDays * 24 * 60 * 60 * 1000)
        : null;

    const entitlement = await prisma.entitlement.create({
        data: {
            userId: parsed.data.userId,
            scopeType: parsed.data.scopeType,
            chapterId: parsed.data.chapterId ?? null,
            subjectId: parsed.data.subjectId ?? null,
            classId: parsed.data.classId ?? null,
            source: EntitlementSource.ADMIN_GRANT,
            reason: parsed.data.reason,
            grantedById: req.user!.userId,
            expiresAt,
        },
    });
    res.status(201).json({ entitlement });
});

router.post('/entitlements/:id/revoke', async (req: Request, res: Response) => {
    const schema = z.object({ reason: z.string().min(3) });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
        res.status(400).json({ error: parsed.error.issues[0]?.message });
        return;
    }
    const entitlement = await prisma.entitlement.update({
        where: { id: String(req.params.id) },
        data: { revokedAt: new Date(), reason: parsed.data.reason },
    });
    res.json({ entitlement });
});

// ---------- A7: Dashboard Stats ----------
router.get('/dashboard', async (_req: Request, res: Response) => {
    const paidOrders = await prisma.order.findMany({
        where: { status: OrderStatus.PAID },
        include: { items: true },
    });

    const revenueByDayMap = new Map<string, number>();
    const productRevenueMap = new Map<string, { title: string; count: number; revenuePaise: number }>();

    for (const order of paidOrders) {
        const day = (order.paidAt ?? order.createdAt).toISOString().slice(0, 10);
        revenueByDayMap.set(day, (revenueByDayMap.get(day) ?? 0) + order.totalPaise);

        for (const item of order.items) {
            const prev = productRevenueMap.get(item.productTitle) ?? {
                title: item.productTitle,
                count: 0,
                revenuePaise: 0,
            };
            prev.count += 1;
            prev.revenuePaise += item.finalPricePaise;
            productRevenueMap.set(item.productTitle, prev);
        }
    }

    const activePasses = await prisma.entitlement.count({
        where: {
            scopeType: EntitlementScope.CLASS,
            revokedAt: null,
            expiresAt: { gt: new Date() },
        },
    });

    res.json({
        totalRevenuePaise: paidOrders.reduce((s, o) => s + o.totalPaise, 0),
        paidOrdersCount: paidOrders.length,
        activePasses,
        revenueByDay: Array.from(revenueByDayMap.entries()).map(([date, revenuePaise]) => ({
            date,
            revenuePaise,
        })),
        topProducts: Array.from(productRevenueMap.values())
            .sort((a, b) => b.revenuePaise - a.revenuePaise)
            .slice(0, 5),
    });
});

export default router;