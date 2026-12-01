import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import crypto from 'crypto';
import request from 'supertest';
import { DiscountType, OrderStatus, ProductType, Role } from '@prisma/client';
import { app } from '../src/app';
import { prisma } from '../src/lib/prisma';
import { calculateCartPricing } from '../src/services/pricingService';
import {
    processRazorpayWebhookEvent,
    verifyCheckoutSignature,
    verifyWebhookSignature,
} from '../src/services/paymentService';
import { signAuthToken } from '../src/middleware/auth';

describe('Ed-Tech Core Assessment Tests', () => {
    // 1. Price calculation (upgrade credit, coupon, GST)
    it('calculates upgrade credit, percentage coupon, and 18% GST split accurately in paise', () => {
        const result = calculateCartPricing(
            [
                {
                    productId: 'p1',
                    title: 'Math Subject Pack',
                    type: ProductType.SUBJECT_PACK,
                    listPricePaise: 49900, // ₹499
                    upgradeCreditPaise: 9800, // Already paid ₹98 for 2 chapters
                },
            ],
            {
                id: 'c1',
                code: 'SAVE20',
                discountType: DiscountType.PERCENT,
                discountValue: 20,
            }
        );

        // 49900 - 9800 = 40100; 20% of 40100 = 8020; final = 32080
        expect(result.subtotalPaise).toBe(49900);
        expect(result.upgradeCreditPaise).toBe(9800);
        expect(result.couponDiscountPaise).toBe(8020);
        expect(result.totalPaise).toBe(32080);
        expect(result.taxablePaise + result.gstPaise).toBe(result.totalPaise);
        expect(result.cgstPaise + result.sgstPaise).toBe(result.gstPaise);
    });

    it('never lets upgrade credit or flat coupon drop total below 0', () => {
        const result = calculateCartPricing(
            [
                {
                    productId: 'p1',
                    title: 'Math Subject Pack',
                    type: ProductType.SUBJECT_PACK,
                    listPricePaise: 49900,
                    upgradeCreditPaise: 70000,
                },
            ],
            {
                id: 'c2',
                code: 'FLAT50',
                discountType: DiscountType.FLAT,
                discountValue: 5000,
            }
        );
        expect(result.totalPaise).toBe(0);
        expect(result.gstPaise).toBe(0);
    });

    // 2. Signature verification (valid & tampered)
    it('verifies valid Razorpay checkout and webhook HMAC signatures and rejects tampered ones', () => {
        const secret = 'test_secret_123';
        const orderId = 'order_test_1';
        const paymentId = 'pay_test_1';
        const validSig = crypto
            .createHmac('sha256', secret)
            .update(`${orderId}|${paymentId}`)
            .digest('hex');

        expect(verifyCheckoutSignature(orderId, paymentId, validSig, secret)).toBe(true);
        expect(verifyCheckoutSignature(orderId, 'pay_tampered', validSig, secret)).toBe(false);

        const rawBody = Buffer.from(JSON.stringify({ event: 'payment.captured' }));
        const webhookSecret = 'whsec_test_123';
        const validWhSig = crypto.createHmac('sha256', webhookSecret).update(rawBody).digest('hex');

        expect(verifyWebhookSignature(rawBody, validWhSig, webhookSecret)).toBe(true);
        expect(verifyWebhookSignature(Buffer.from('{"tampered":true}'), validWhSig, webhookSecret)).toBe(
            false
        );
    });

    // DB-backed tests (#3 Idempotent webhook & #4 Locked content access check)
    let testStudentId: string;
    let studentToken: string;
    let paidMaterialId: string;
    let freeMaterialId: string;
    let chapterProductId: string;
    let testOrderId: string;

    beforeAll(async () => {
        const student = await prisma.user.create({
            data: {
                name: 'Vitest Student',
                email: `vitest-${Date.now()}@edtech.test`,
                role: Role.STUDENT,
            },
        });
        testStudentId = student.id;
        studentToken = signAuthToken({ userId: student.id, role: Role.STUDENT });

        const freeChapter = await prisma.chapter.findFirstOrThrow({
            where: { isFree: true },
            include: { materials: true },
        });
        freeMaterialId = freeChapter.materials[0].id;

        const paidProduct = await prisma.product.findFirstOrThrow({
            where: { type: ProductType.CHAPTER, isActive: true },
            include: {
                prices: { where: { isActive: true }, take: 1 },
                chapter: { include: { materials: true } },
            },
        });
        chapterProductId = paidProduct.id;
        paidMaterialId = paidProduct.chapter!.materials[0].id;
    });

    afterAll(async () => {
        if (testStudentId) {
            await prisma.entitlement.deleteMany({ where: { userId: testStudentId } });
            await prisma.payment.deleteMany({ where: { order: { userId: testStudentId } } });
            await prisma.orderItem.deleteMany({ where: { order: { userId: testStudentId } } });
            await prisma.order.deleteMany({ where: { userId: testStudentId } });
            await prisma.webhookEvent.deleteMany({
                where: { razorpayEventId: { startsWith: 'evt_vitest_' } },
            });
            await prisma.user.delete({ where: { id: testStudentId } });
        }
        await prisma.$disconnect();
    });

    // 4. Access check for locked content + role check
    it('refuses locked PDF notes with 403 and allows free sample when signed in', async () => {
        const unauthRes = await request(app).get(`/api/materials/${paidMaterialId}/file`);
        expect(unauthRes.status).toBe(401);

        const lockedRes = await request(app)
            .get(`/api/materials/${paidMaterialId}/file`)
            .set('Authorization', `Bearer ${studentToken}`);
        expect(lockedRes.status).toBe(403);

        const freeRes = await request(app)
            .get(`/api/materials/${freeMaterialId}/file`)
            .set('Authorization', `Bearer ${studentToken}`);
        expect(freeRes.status).toBe(200);
        expect(freeRes.headers['content-type']).toContain('application/pdf');

        // Student calling admin route must get 403
        const adminRes = await request(app)
            .get('/api/admin/orders')
            .set('Authorization', `Bearer ${studentToken}`);
        expect(adminRes.status).toBe(403);
    });

    // 3. Idempotent webhook handling (same event twice grants access once)
    it('handles duplicate payment.captured webhook idempotently and grants access exactly once', async () => {
        const rzpOrderId = `order_vitest_${Date.now()}`;
        const rzpPaymentId = `pay_vitest_${Date.now()}`;
        const eventId = `evt_vitest_${Date.now()}`;

        const order = await prisma.order.create({
            data: {
                userId: testStudentId,
                razorpayOrderId: rzpOrderId,
                status: OrderStatus.CREATED,
                subtotalPaise: 4900,
                totalPaise: 4900,
                taxablePaise: 4153,
                gstPaise: 747,
                items: {
                    create: {
                        productId: chapterProductId,
                        productTitle: 'Test Chapter',
                        productType: ProductType.CHAPTER,
                        listPricePaise: 4900,
                        finalPricePaise: 4900,
                    },
                },
            },
        });
        testOrderId = order.id;

        const payload = {
            event: 'payment.captured',
            payload: {
                payment: {
                    entity: {
                        id: rzpPaymentId,
                        order_id: rzpOrderId,
                        amount: 4900,
                        method: 'upi',
                    },
                },
            },
        };

        const first = await processRazorpayWebhookEvent({
            eventId,
            eventType: 'payment.captured',
            signature: 'test_sig',
            payload,
        });
        expect(first.duplicate).toBe(false);
        expect(first.action).toBe('granted_access');

        // Second identical webhook must be ignored
        const second = await processRazorpayWebhookEvent({
            eventId,
            eventType: 'payment.captured',
            signature: 'test_sig',
            payload,
        });
        expect(second.duplicate).toBe(true);

        // Entitlement created exactly ONCE
        const entitlements = await prisma.entitlement.findMany({
            where: { userId: testStudentId, orderId: testOrderId },
        });
        expect(entitlements).toHaveLength(1);

        // Previously locked material is now accessible (200)
        const unlockedRes = await request(app)
            .get(`/api/materials/${paidMaterialId}/file`)
            .set('Authorization', `Bearer ${studentToken}`);
        expect(unlockedRes.status).toBe(200);
    });
});