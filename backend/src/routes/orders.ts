import { Router, Request, Response } from 'express';
import { z } from 'zod';
import { OrderStatus, PaymentStatus } from '@prisma/client';
import { env } from '../config/env';
import { prisma } from '../lib/prisma';
import { requireAuth } from '../middleware/auth';
import { paymentRateLimiter } from '../middleware/rateLimit';
import { buildServerCartQuote, PricingError } from '../services/pricingService';
import {
    razorpay,
    recordFailedOrderPayment,
    settlePaidOrder,
    verifyCheckoutSignature,
} from '../services/paymentService';

const router = Router();

const checkoutSchema = z.object({
    productIds: z.array(z.string().min(1)).min(1),
    couponCode: z.string().optional(),
});

// POST /api/orders/checkout
router.post('/checkout', requireAuth, paymentRateLimiter, async (req: Request, res: Response) => {
    const parsed = checkoutSchema.safeParse(req.body);
    if (!parsed.success) {
        res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid cart' });
        return;
    }

    try {
        const { quote, couponId } = await buildServerCartQuote(
            req.user!.userId,
            parsed.data.productIds,
            parsed.data.couponCode
        );

        const order = await prisma.order.create({
            data: {
                userId: req.user!.userId,
                status: OrderStatus.CREATED,
                subtotalPaise: quote.subtotalPaise,
                upgradeCreditPaise: quote.upgradeCreditPaise,
                couponDiscountPaise: quote.couponDiscountPaise,
                totalPaise: quote.totalPaise,
                taxablePaise: quote.taxablePaise,
                gstPaise: quote.gstPaise,
                couponId,
                couponCode: quote.couponCode,
                items: {
                    create: quote.items.map((i) => ({
                        productId: i.productId,
                        productTitle: i.title,
                        productType: i.type,
                        listPricePaise: i.listPricePaise,
                        upgradeCreditPaise: i.upgradeCreditPaise,
                        finalPricePaise: i.finalPricePaise,
                    })),
                },
            },
            include: { items: true },
        });

        // Edge case: 100% upgrade credit or 100% coupon makes payable ₹0
        if (quote.totalPaise === 0) {
            await settlePaidOrder({
                orderId: order.id,
                razorpayOrderId: `free_${order.id}`,
                paidAmountPaise: 0,
                method: 'credit_or_coupon',
            });
            res.json({ freeOrder: true, orderId: order.id, totalPaise: 0 });
            return;
        }

        const rzpOrder = await razorpay.orders.create({
            amount: quote.totalPaise,
            currency: 'INR',
            receipt: order.id,
        });

        await prisma.order.update({
            where: { id: order.id },
            data: { razorpayOrderId: rzpOrder.id },
        });

        await prisma.payment.create({
            data: {
                orderId: order.id,
                razorpayOrderId: rzpOrder.id,
                amountPaise: quote.totalPaise,
                status: PaymentStatus.INITIATED,
            },
        });

        res.status(201).json({
            freeOrder: false,
            orderId: order.id,
            razorpayOrderId: rzpOrder.id,
            amountPaise: quote.totalPaise,
            currency: 'INR',
            keyId: env.RAZORPAY_KEY_ID,
            quote,
        });
    } catch (err: any) {
        if (err instanceof PricingError) {
            res.status(err.statusCode).json({ error: err.message });
            return;
        }
        console.error('❌ Checkout error:', err);
        res.status(500).json({ error: err.message ?? 'Could not create Razorpay order' });
    }
});

// POST /api/orders/verify
const verifySchema = z.object({
    razorpay_order_id: z.string().min(1),
    razorpay_payment_id: z.string().min(1),
    razorpay_signature: z.string().min(1),
});

router.post('/verify', requireAuth, paymentRateLimiter, async (req: Request, res: Response) => {
    const parsed = verifySchema.safeParse(req.body);
    if (!parsed.success) {
        res.status(400).json({ error: 'Invalid payment verification payload' });
        return;
    }

    const { razorpay_order_id, razorpay_payment_id, razorpay_signature } = parsed.data;

    const order = await prisma.order.findUnique({
        where: { razorpayOrderId: razorpay_order_id },
    });

    if (!order || order.userId !== req.user!.userId) {
        res.status(404).json({ error: 'Order not found' });
        return;
    }

    const validSig = verifyCheckoutSignature(
        razorpay_order_id,
        razorpay_payment_id,
        razorpay_signature
    );

    if (!validSig) {
        await recordFailedOrderPayment({
            orderId: order.id,
            razorpayOrderId: razorpay_order_id,
            razorpayPaymentId: razorpay_payment_id,
            amountPaise: order.totalPaise,
            errorCode: 'INVALID_SIGNATURE',
            errorDescription: 'HMAC signature verification failed',
        });
        res.status(400).json({ error: 'Payment signature verification failed' });
        return;
    }

    // Verify actual paid amount from Razorpay server before granting access
    const rzpPayment = await razorpay.payments.fetch(razorpay_payment_id);
    const paidAmountPaise = Number(rzpPayment.amount);

    if (paidAmountPaise !== order.totalPaise) {
        await recordFailedOrderPayment({
            orderId: order.id,
            razorpayOrderId: razorpay_order_id,
            razorpayPaymentId: razorpay_payment_id,
            amountPaise: paidAmountPaise,
            errorCode: 'AMOUNT_MISMATCH',
            errorDescription: `Expected ${order.totalPaise}, paid ${paidAmountPaise}`,
        });
        res.status(400).json({ error: 'Payment amount mismatch' });
        return;
    }

    const result = await settlePaidOrder({
        orderId: order.id,
        razorpayOrderId: razorpay_order_id,
        razorpayPaymentId: razorpay_payment_id,
        razorpaySignature: razorpay_signature,
        paidAmountPaise,
        method: rzpPayment.method,
        rawPayload: rzpPayment as any,
    });

    res.json({ ok: true, status: 'PAID', ...result });
});

// POST /api/orders/:id/pending (UPI waiting state while webhook settles)
router.post('/:id/pending', requireAuth, async (req: Request, res: Response) => {
    const orderId = String(req.params.id);
    await prisma.order.updateMany({
        where: { id: orderId, userId: req.user!.userId, status: OrderStatus.CREATED },
        data: { status: OrderStatus.PENDING },
    });
    res.json({ ok: true });
});

// POST /api/orders/:id/fail (when Razorpay Checkout modal fails or user dismisses after failure)
router.post('/:id/fail', requireAuth, async (req: Request, res: Response) => {
    const orderId = String(req.params.id);
    const order = await prisma.order.findUnique({ where: { id: orderId } });
    if (!order || order.userId !== req.user!.userId) {
        res.status(404).json({ error: 'Order not found' });
        return;
    }
    await recordFailedOrderPayment({
        orderId: order.id,
        razorpayOrderId: order.razorpayOrderId ?? order.id,
        razorpayPaymentId: typeof req.body?.paymentId === 'string' ? req.body.paymentId : undefined,
        amountPaise: order.totalPaise,
        errorCode: typeof req.body?.code === 'string' ? req.body.code : 'PAYMENT_FAILED',
        errorDescription:
            typeof req.body?.description === 'string' ? req.body.description : 'Payment failed or cancelled',
    });
    res.json({ ok: true, status: 'FAILED' });
});

// GET /api/orders/:id/status (polling endpoint for Pending UPI)
router.get('/:id/status', requireAuth, async (req: Request, res: Response) => {
    const orderId = String(req.params.id);
    const order = await prisma.order.findUnique({
        where: { id: orderId },
        select: { id: true, userId: true, status: true, paidAt: true, totalPaise: true },
    });
    if (!order || order.userId !== req.user!.userId) {
        res.status(404).json({ error: 'Order not found' });
        return;
    }
    res.json({ order });
});

// GET /api/orders (S8 Student Order History)
router.get('/', requireAuth, async (req: Request, res: Response) => {
    const orders = await prisma.order.findMany({
        where: { userId: req.user!.userId },
        orderBy: { createdAt: 'desc' },
        include: {
            items: true,
            payments: { orderBy: { createdAt: 'desc' } },
        },
    });
    res.json({ orders });
});

// GET /api/orders/:id/invoice (S8 Printable HTML GST Invoice)
router.get('/:id/invoice', requireAuth, async (req: Request, res: Response) => {
    const orderId = String(req.params.id);
    const order = await prisma.order.findUnique({
        where: { id: orderId },
        include: { items: true, user: true },
    });

    if (!order || (order.userId !== req.user!.userId && req.user!.role !== 'ADMIN')) {
        res.status(404).send('Invoice not found');
        return;
    }

    const fmt = (p: number) => `₹${(p / 100).toFixed(2)}`;
    const cgst = Math.floor(order.gstPaise / 2);
    const sgst = order.gstPaise - cgst;

    const html = `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8" />
  <title>Tax Invoice - ${order.id}</title>
  <style>
    body { font-family: Arial, sans-serif; max-width: 760px; margin: 40px auto; color: #111; }
    .header { display: flex; justify-content: space-between; border-bottom: 2px solid #111; padding-bottom: 12px; }
    table { width: 100%; border-collapse: collapse; margin-top: 20px; }
    th, td { border: 1px solid #ddd; padding: 10px; text-align: left; }
    th { background: #f5f5f5; }
    .totals { width: 320px; margin-left: auto; margin-top: 20px; }
    .totals td { border: none; padding: 4px 8px; }
    @media print { .no-print { display: none; } }
  </style>
</head>
<body>
  <button class="no-print" onclick="window.print()" style="margin-bottom:16px;padding:8px 16px;cursor:pointer;">Print / Save as PDF</button>
  <div class="header">
    <div>
      <h2>EdTech Learning Platform</h2>
      <p>GSTIN: 27AABCU9603R1ZM (Demo)</p>
    </div>
    <div style="text-align:right">
      <h3>TAX INVOICE</h3>
      <p>Order ID: ${order.id}<br/>Status: ${order.status}<br/>Date: ${order.createdAt.toISOString().slice(0, 10)}</p>
    </div>
  </div>
  <p><strong>Billed To:</strong> ${order.user.name} (${order.user.email ?? order.user.phone ?? ''})</p>
  <table>
    <thead><tr><th>Item</th><th>Type</th><th>List Price</th><th>Upgrade Credit</th><th>Net</th></tr></thead>
    <tbody>
      ${order.items
            .map(
                (i) =>
                    `<tr><td>${i.productTitle}</td><td>${i.productType}</td><td>${fmt(i.listPricePaise)}</td><td>-${fmt(i.upgradeCreditPaise)}</td><td>${fmt(i.finalPricePaise)}</td></tr>`
            )
            .join('')}
    </tbody>
  </table>
  <table class="totals">
    <tr><td>Subtotal:</td><td style="text-align:right">${fmt(order.subtotalPaise)}</td></tr>
    <tr><td>Upgrade Credit:</td><td style="text-align:right">-${fmt(order.upgradeCreditPaise)}</td></tr>
    <tr><td>Coupon (${order.couponCode ?? 'None'}):</td><td style="text-align:right">-${fmt(order.couponDiscountPaise)}</td></tr>
    <tr><td>Taxable Value:</td><td style="text-align:right">${fmt(order.taxablePaise)}</td></tr>
    <tr><td>CGST (9%):</td><td style="text-align:right">${fmt(cgst)}</td></tr>
    <tr><td>SGST (9%):</td><td style="text-align:right">${fmt(sgst)}</td></tr>
    <tr style="font-weight:bold;border-top:2px solid #111"><td>Total Paid (Incl. 18% GST):</td><td style="text-align:right">${fmt(order.totalPaise)}</td></tr>
  </table>
</body>
</html>`;

    res.setHeader('Content-Type', 'text/html');
    res.send(html);
});

export default router;