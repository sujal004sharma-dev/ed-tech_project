import express from 'express';
import cors from 'cors';
import cookieParser from 'cookie-parser';
import { env } from './config/env';
import { prisma } from './lib/prisma';
import authRoutes from './routes/auth';

export const app = express();

app.use(
    cors({
        origin: env.FRONTEND_URL,
        credentials: true,
    })
);

// NOTE: Razorpay webhook route will be mounted here BEFORE express.json()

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