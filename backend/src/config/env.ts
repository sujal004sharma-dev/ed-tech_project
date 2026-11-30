import dotenv from 'dotenv';
import { z } from 'zod';

dotenv.config();

const envSchema = z.object({
    PORT: z.coerce.number().default(5000),
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    FRONTEND_URL: z.string().default('http://localhost:5173'),
    DATABASE_URL: z.string().min(1, 'DATABASE_URL is required'),
    JWT_SECRET: z.string().min(16, 'JWT_SECRET must be at least 16 characters'),
    RAZORPAY_KEY_ID: z.string().startsWith('rzp_test_', 'Must use Razorpay Test Mode key (rzp_test_...)'),
    RAZORPAY_KEY_SECRET: z.string().min(1, 'RAZORPAY_KEY_SECRET is required'),
    RAZORPAY_WEBHOOK_SECRET: z.string().default('dev_webhook_secret'),
});

const parsed = envSchema.safeParse(process.env);

if (!parsed.success) {
    console.error(' Invalid environment variables:', parsed.error.issues);
    process.exit(1);
}

export const env = parsed.data;