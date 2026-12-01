import crypto from 'crypto';
import Razorpay from 'razorpay';
import {
    EntitlementScope,
    EntitlementSource,
    OrderStatus,
    PaymentStatus,
    Prisma,
    ProductType,
} from '@prisma/client';
import { env } from '../config/env';
import { prisma } from '../lib/prisma';

export const razorpay = new Razorpay({
    key_id: env.RAZORPAY_KEY_ID,
    key_secret: env.RAZORPAY_KEY_SECRET,
});

function timingSafeHexEqual(a: string, b: string): boolean {
    const bufA = Buffer.from(a, 'utf8');
    const bufB = Buffer.from(b, 'utf8');
    if (bufA.length !== bufB.length) return false;
    return crypto.timingSafeEqual(bufA, bufB);
}

export function verifyCheckoutSignature(
    razorpayOrderId: string,
    razorpayPaymentId: string,
    signature: string,
    secret: string = env.RAZORPAY_KEY_SECRET
): boolean {
    const expected = crypto
        .createHmac('sha256', secret)
        .update(`${razorpayOrderId}|${razorpayPaymentId}`)
        .digest('hex');
    return timingSafeHexEqual(expected, signature);
}

export function verifyWebhookSignature(
    rawBody: Buffer | string,
    signature: string,
    webhookSecret: string = env.RAZORPAY_WEBHOOK_SECRET
): boolean {
    const expected = crypto
        .createHmac('sha256', webhookSecret)
        .update(rawBody)
        .digest('hex');
    return timingSafeHexEqual(expected, signature);
}

// Idempotent order settlement: safe if called by /verify and webhook in any order
export async function settlePaidOrder(params: {
    orderId: string;
    razorpayOrderId: string;
    razorpayPaymentId?: string;
    razorpaySignature?: string;
    paidAmountPaise: number;
    method?: string;
    rawPayload?: Prisma.InputJsonValue;
}): Promise<{ settledNow: boolean; alreadyPaid: boolean }> {
    return prisma.$transaction(async (tx) => {
        const order = await tx.order.findUnique({
            where: { id: params.orderId },
            include: {
                items: {
                    include: {
                        product: {
                            include: { bundleItems: true },
                        },
                    },
                },
            },
        });

        if (!order) {
            throw new Error('Order not found');
        }

        // Amount check rule: paid amount must match saved order total
        if (params.paidAmountPaise !== order.totalPaise) {
            throw new Error(
                `Amount mismatch: expected ${order.totalPaise} paise, got ${params.paidAmountPaise} paise`
            );
        }

        // Log/upsert payment audit record
        if (params.razorpayPaymentId) {
            await tx.payment.upsert({
                where: { razorpayPaymentId: params.razorpayPaymentId },
                update: {
                    status: PaymentStatus.CAPTURED,
                    method: params.method ?? null,
                    razorpaySignature: params.razorpaySignature ?? null,
                    rawPayload: params.rawPayload ?? Prisma.JsonNull,
                },
                create: {
                    orderId: order.id,
                    razorpayOrderId: params.razorpayOrderId,
                    razorpayPaymentId: params.razorpayPaymentId,
                    razorpaySignature: params.razorpaySignature ?? null,
                    amountPaise: params.paidAmountPaise,
                    method: params.method ?? null,
                    status: PaymentStatus.CAPTURED,
                    rawPayload: params.rawPayload ?? Prisma.JsonNull,
                },
            });
        }

        // Atomic conditional update: ONLY ONE caller can transition status to PAID
        const updated = await tx.order.updateMany({
            where: {
                id: order.id,
                status: { not: OrderStatus.PAID },
            },
            data: {
                status: OrderStatus.PAID,
                paidAt: new Date(),
            },
        });

        if (updated.count === 0) {
            return { settledNow: false, alreadyPaid: true };
        }

        // Increment coupon usage exactly once
        if (order.couponId) {
            await tx.coupon.update({
                where: { id: order.couponId },
                data: { usedCount: { increment: 1 } },
            });
        }

        const now = new Date();
        const orderNetFactor =
            order.items.reduce((s, i) => s + i.finalPricePaise, 0) > 0
                ? order.totalPaise / order.items.reduce((s, i) => s + i.finalPricePaise, 0)
                : 1;

        // Grant entitlements per order item
        for (const item of order.items) {
            const p = item.product;
            const itemPaidPaise = Math.round(item.finalPricePaise * orderNetFactor);

            if (p.type === ProductType.CHAPTER && p.chapterId) {
                await tx.entitlement.create({
                    data: {
                        userId: order.userId,
                        scopeType: EntitlementScope.CHAPTER,
                        chapterId: p.chapterId,
                        source: EntitlementSource.PURCHASE,
                        orderId: order.id,
                        paidPaise: itemPaidPaise,
                    },
                });
            } else if (p.type === ProductType.SUBJECT_PACK && p.subjectId) {
                await tx.entitlement.create({
                    data: {
                        userId: order.userId,
                        scopeType: EntitlementScope.SUBJECT,
                        subjectId: p.subjectId,
                        source: EntitlementSource.PURCHASE,
                        orderId: order.id,
                        paidPaise: itemPaidPaise,
                    },
                });
            } else if (
                (p.type === ProductType.MONTHLY_PASS || p.type === ProductType.ANNUAL_PASS) &&
                p.classId
            ) {
                const days = p.accessDays ?? (p.type === ProductType.ANNUAL_PASS ? 365 : 30);
                // Rule 3: Buying again before expiry extends from old expiry date
                const existingActivePass = await tx.entitlement.findFirst({
                    where: {
                        userId: order.userId,
                        scopeType: EntitlementScope.CLASS,
                        classId: p.classId,
                        revokedAt: null,
                        expiresAt: { gt: now },
                    },
                    orderBy: { expiresAt: 'desc' },
                });

                const baseDate = existingActivePass?.expiresAt ?? now;
                const newExpiresAt = new Date(baseDate.getTime() + days * 24 * 60 * 60 * 1000);

                await tx.entitlement.create({
                    data: {
                        userId: order.userId,
                        scopeType: EntitlementScope.CLASS,
                        classId: p.classId,
                        source: EntitlementSource.PURCHASE,
                        orderId: order.id,
                        paidPaise: itemPaidPaise,
                        expiresAt: newExpiresAt,
                    },
                });
            } else if (p.type === ProductType.BUNDLE) {
                for (const bi of p.bundleItems) {
                    if (bi.subjectId) {
                        await tx.entitlement.create({
                            data: {
                                userId: order.userId,
                                scopeType: EntitlementScope.SUBJECT,
                                subjectId: bi.subjectId,
                                source: EntitlementSource.PURCHASE,
                                orderId: order.id,
                                paidPaise: 0,
                            },
                        });
                    } else if (bi.chapterId) {
                        await tx.entitlement.create({
                            data: {
                                userId: order.userId,
                                scopeType: EntitlementScope.CHAPTER,
                                chapterId: bi.chapterId,
                                source: EntitlementSource.PURCHASE,
                                orderId: order.id,
                                paidPaise: 0,
                            },
                        });
                    }
                }
            }
        }

        return { settledNow: true, alreadyPaid: false };
    });
}

export async function recordFailedOrderPayment(params: {
    orderId: string;
    razorpayOrderId: string;
    razorpayPaymentId?: string;
    amountPaise: number;
    method?: string;
    errorCode?: string;
    errorDescription?: string;
    rawPayload?: Prisma.InputJsonValue;
}): Promise<void> {
    await prisma.$transaction(async (tx) => {
        if (params.razorpayPaymentId) {
            await tx.payment.upsert({
                where: { razorpayPaymentId: params.razorpayPaymentId },
                update: {
                    status: PaymentStatus.FAILED,
                    errorCode: params.errorCode ?? null,
                    errorDescription: params.errorDescription ?? null,
                    rawPayload: params.rawPayload ?? Prisma.JsonNull,
                },
                create: {
                    orderId: params.orderId,
                    razorpayOrderId: params.razorpayOrderId,
                    razorpayPaymentId: params.razorpayPaymentId,
                    amountPaise: params.amountPaise,
                    method: params.method ?? null,
                    status: PaymentStatus.FAILED,
                    errorCode: params.errorCode ?? null,
                    errorDescription: params.errorDescription ?? null,
                    rawPayload: params.rawPayload ?? Prisma.JsonNull,
                },
            });
        } else {
            await tx.payment.create({
                data: {
                    orderId: params.orderId,
                    razorpayOrderId: params.razorpayOrderId,
                    amountPaise: params.amountPaise,
                    status: PaymentStatus.FAILED,
                    errorCode: params.errorCode ?? 'PAYMENT_FAILED',
                    errorDescription: params.errorDescription ?? 'Payment failed or cancelled',
                    rawPayload: params.rawPayload ?? Prisma.JsonNull,
                },
            });
        }

        // Never overwrite an already PAID order back to FAILED
        await tx.order.updateMany({
            where: { id: params.orderId, status: { not: OrderStatus.PAID } },
            data: { status: OrderStatus.FAILED },
        });
    });
}

// Reusable webhook event processor (also tested directly in automated tests)
export async function processRazorpayWebhookEvent(params: {
    eventId: string;
    eventType: string;
    signature: string;
    payload: Record<string, any>;
}): Promise<{ duplicate: boolean; action: string }> {
    const paymentEntity = params.payload?.payload?.payment?.entity;
    const razorpayOrderId: string | undefined = paymentEntity?.order_id;
    const razorpayPaymentId: string | undefined = paymentEntity?.id;

    // Idempotent dedup using unique razorpayEventId
    let webhookRecord;
    try {
        webhookRecord = await prisma.webhookEvent.create({
            data: {
                razorpayEventId: params.eventId,
                eventType: params.eventType,
                razorpayOrderId: razorpayOrderId ?? null,
                razorpayPaymentId: razorpayPaymentId ?? null,
                signature: params.signature,
                payload: params.payload as Prisma.InputJsonValue,
            },
        });
    } catch (err: any) {
        // Unique constraint violation P2002 => already received
        if (err?.code === 'P2002') {
            const existing = await prisma.webhookEvent.findUnique({
                where: { razorpayEventId: params.eventId },
            });
            if (existing?.processed) {
                return { duplicate: true, action: 'ignored_duplicate' };
            }
            webhookRecord = existing!;
        } else {
            throw err;
        }
    }

    let action = 'logged';

    if (razorpayOrderId) {
        const order = await prisma.order.findUnique({ where: { razorpayOrderId } });
        if (order) {
            if (params.eventType === 'payment.captured' && paymentEntity) {
                const result = await settlePaidOrder({
                    orderId: order.id,
                    razorpayOrderId,
                    razorpayPaymentId,
                    paidAmountPaise: Number(paymentEntity.amount),
                    method: paymentEntity.method,
                    rawPayload: params.payload as Prisma.InputJsonValue,
                });
                action = result.settledNow ? 'granted_access' : 'already_paid';
            } else if (params.eventType === 'payment.failed' && paymentEntity) {
                await recordFailedOrderPayment({
                    orderId: order.id,
                    razorpayOrderId,
                    razorpayPaymentId,
                    amountPaise: Number(paymentEntity.amount ?? order.totalPaise),
                    method: paymentEntity.method,
                    errorCode: paymentEntity.error_code,
                    errorDescription: paymentEntity.error_description,
                    rawPayload: params.payload as Prisma.InputJsonValue,
                });
                action = 'marked_failed';
            }
        }
    }

    await prisma.webhookEvent.update({
        where: { id: webhookRecord.id },
        data: { processed: true, processedAt: new Date() },
    });

    return { duplicate: false, action };
}