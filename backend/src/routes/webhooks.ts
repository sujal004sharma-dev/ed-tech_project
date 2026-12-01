import { Router, Request, Response } from 'express';
import crypto from 'crypto';
import { processRazorpayWebhookEvent, verifyWebhookSignature } from '../services/paymentService';

const router = Router();

// Mounted with express.raw({ type: 'application/json' }) BEFORE express.json()
router.post('/razorpay', async (req: Request, res: Response) => {
    const signature = req.headers['x-razorpay-signature'];
    if (typeof signature !== 'string' || !Buffer.isBuffer(req.body)) {
        res.status(400).json({ error: 'Missing webhook signature or raw body' });
        return;
    }

    const valid = verifyWebhookSignature(req.body, signature);
    if (!valid) {
        res.status(400).json({ error: 'Invalid webhook signature' });
        return;
    }

    const payload = JSON.parse(req.body.toString('utf8'));
    const eventType = String(payload.event ?? 'unknown');
    const headerEventId = req.headers['x-razorpay-event-id'];
    const fallbackId = `${eventType}_${payload?.payload?.payment?.entity?.id ?? crypto.createHash('sha256').update(req.body).digest('hex')}`;
    const eventId = typeof headerEventId === 'string' && headerEventId ? headerEventId : fallbackId;

    try {
        const result = await processRazorpayWebhookEvent({
            eventId,
            eventType,
            signature,
            payload,
        });
        res.json({ ok: true, ...result });
    } catch (err: any) {
        console.error('❌ Webhook processing error:', err);
        res.status(500).json({ error: err.message ?? 'Webhook error' });
    }
});

export default router;