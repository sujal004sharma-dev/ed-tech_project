import express from 'express';
import cors from 'cors';
import cookieParser from 'cookie-parser';
import { env } from './config/env';
import { prisma } from './lib/prisma';
import authRoutes from './routes/auth';
import catalogueRoutes from './routes/catalogue';
import materialRoutes from './routes/materials';
import libraryRoutes from './routes/library';
import orderRoutes from './routes/orders';
import webhookRoutes from './routes/webhooks';
import adminRoutes from './routes/admin';

export const app = express();

app.use(
    cors({
        origin: env.FRONTEND_URL,
        credentials: true,
    })
);

// IMPORTANT: Webhook MUST receive raw Buffer BEFORE express.json() parses body
app.use('/api/webhooks', express.raw({ type: 'application/json' }), webhookRoutes);

app.use(express.json());
app.use(cookieParser());

app.get('/api/health', async (_req, res) => {
    try {
        await prisma.$queryRaw`SELECT 1`;
        res.json({ status: 'ok', database: 'connected' });
    } catch {
        res.status(500).json({ status: 'error', database: 'disconnected' });
    }
});

app.use('/api/auth', authRoutes);
app.use('/api/catalogue', catalogueRoutes);
app.use('/api/materials', materialRoutes);
app.use('/api/library', libraryRoutes);
app.use('/api/orders', orderRoutes);
app.use('/api/admin', adminRoutes);