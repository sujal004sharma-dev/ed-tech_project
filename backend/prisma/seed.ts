import 'dotenv/config';
import fs from 'fs';
import path from 'path';
import bcrypt from 'bcryptjs';
import {
    PrismaClient,
    Role,
    ProductType,
    DiscountType,
    MaterialType,
} from '@prisma/client';

const prisma = new PrismaClient();

// Pure JS helper to generate a valid 1-page PDF file on disk for each chapter
function createSamplePdfBuffer(title: string, subtitle: string, bodyLines: string[]): Buffer {
    const escapePdf = (text: string) =>
        text.replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)');

    const lines = [
        'BT',
        '/F1 18 Tf',
        '50 740 Td',
        `(${escapePdf(title)}) Tj`,
        '0 -26 Td',
        '/F1 12 Tf',
        `(${escapePdf(subtitle)}) Tj`,
        '0 -30 Td',
        '/F1 11 Tf',
        ...bodyLines.flatMap((line) => [`(${escapePdf(line)}) Tj`, '0 -18 Td']),
        'ET',
    ].join('\n');

    const objects = [
        '1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n',
        '2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n',
        '3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>\nendobj\n',
        `4 0 obj\n<< /Length ${Buffer.byteLength(lines, 'utf8')} >>\nstream\n${lines}\nendstream\nendobj\n`,
        '5 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n',
    ];

    let pdf = '%PDF-1.4\n';
    const offsets: number[] = [0];

    for (const obj of objects) {
        offsets.push(Buffer.byteLength(pdf, 'utf8'));
        pdf += obj;
    }

    const xrefOffset = Buffer.byteLength(pdf, 'utf8');
    pdf += `xref\n0 ${objects.length + 1}\n`;
    pdf += '0000000000 65535 f \n';
    for (let i = 1; i < offsets.length; i++) {
        pdf += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
    }
    pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;

    return Buffer.from(pdf, 'utf8');
}

async function main() {
    console.log('🌱 Seeding Ed-Tech database...');

    // Clear existing data in dependency-safe order
    await prisma.entitlement.deleteMany();
    await prisma.webhookEvent.deleteMany();
    await prisma.payment.deleteMany();
    await prisma.orderItem.deleteMany();
    await prisma.order.deleteMany();
    await prisma.coupon.deleteMany();
    await prisma.price.deleteMany();
    await prisma.bundleItem.deleteMany();
    await prisma.product.deleteMany();
    await prisma.material.deleteMany();
    await prisma.chapter.deleteMany();
    await prisma.subject.deleteMany();
    await prisma.class.deleteMany();
    await prisma.board.deleteMany();
    await prisma.otpCode.deleteMany();
    await prisma.user.deleteMany();

    // 1. Seed Users (Admin + Student)
    const adminPasswordHash = await bcrypt.hash('Admin@123', 10);
    const studentPasswordHash = await bcrypt.hash('Student@123', 10);

    const admin = await prisma.user.create({
        data: {
            name: 'Platform Admin',
            email: 'admin@edtech.test',
            phone: '9999999999',
            passwordHash: adminPasswordHash,
            role: Role.ADMIN,
        },
    });

    const student = await prisma.user.create({
        data: {
            name: 'Aarav Sharma',
            email: 'student@edtech.test',
            phone: '9876543210',
            passwordHash: studentPasswordHash,
            role: Role.STUDENT,
        },
    });

    // 2. Seed Catalogue: 1 Board, 2 Classes, 3 Subjects each, 5 Chapters each
    const board = await prisma.board.create({
        data: { name: 'CBSE', slug: 'cbse' },
    });

    const uploadDir = path.join(process.cwd(), 'uploads', 'seed');
    fs.mkdirSync(uploadDir, { recursive: true });

    const classConfigs = [
        {
            name: 'Class 10',
            sortOrder: 10,
            subjects: [
                {
                    name: 'Mathematics',
                    chapters: [
                        'Real Numbers',
                        'Polynomials',
                        'Quadratic Equations',
                        'Triangles',
                        'Trigonometry Basics',
                    ],
                },
                {
                    name: 'Science',
                    chapters: [
                        'Chemical Reactions',
                        'Acids, Bases and Salts',
                        'Life Processes',
                        'Light - Reflection and Refraction',
                        'Electricity',
                    ],
                },
                {
                    name: 'Social Science',
                    chapters: [
                        'Nationalism in Europe',
                        'Resources and Development',
                        'Power Sharing',
                        'Sectors of Indian Economy',
                        'Federalism',
                    ],
                },
            ],
        },
        {
            name: 'Class 12',
            sortOrder: 12,
            subjects: [
                {
                    name: 'Physics',
                    chapters: [
                        'Electric Charges and Fields',
                        'Electrostatic Potential',
                        'Current Electricity',
                        'Moving Charges and Magnetism',
                        'Ray Optics',
                    ],
                },
                {
                    name: 'Chemistry',
                    chapters: [
                        'Solutions',
                        'Electrochemistry',
                        'Chemical Kinetics',
                        'Coordination Compounds',
                        'Alcohols, Phenols and Ethers',
                    ],
                },
                {
                    name: 'Mathematics',
                    chapters: [
                        'Relations and Functions',
                        'Matrices',
                        'Determinants',
                        'Continuity and Differentiability',
                        'Integrals',
                    ],
                },
            ],
        },
    ];

    const createdSubjectsForBundle: { id: string; name: string; className: string }[] = [];

    for (const clsCfg of classConfigs) {
        const cls = await prisma.class.create({
            data: {
                boardId: board.id,
                name: clsCfg.name,
                sortOrder: clsCfg.sortOrder,
            },
        });

        // Monthly & Annual Passes for each Class
        await prisma.product.create({
            data: {
                title: `${clsCfg.name} Monthly Pass (30 Days)`,
                description: `Unlimited access to all subjects and chapters in ${clsCfg.name} for 30 days.`,
                type: ProductType.MONTHLY_PASS,
                classId: cls.id,
                accessDays: 30,
                prices: { create: { amountPaise: 29900 } }, // ₹299
            },
        });

        await prisma.product.create({
            data: {
                title: `${clsCfg.name} Annual Pass (365 Days)`,
                description: `Unlimited access to all subjects and chapters in ${clsCfg.name} for 365 days.`,
                type: ProductType.ANNUAL_PASS,
                classId: cls.id,
                accessDays: 365,
                prices: { create: { amountPaise: 249900 } }, // ₹2,499
            },
        });

        for (const subCfg of clsCfg.subjects) {
            const subject = await prisma.subject.create({
                data: {
                    classId: cls.id,
                    name: subCfg.name,
                },
            });

            createdSubjectsForBundle.push({
                id: subject.id,
                name: subCfg.name,
                className: clsCfg.name,
            });

            // Subject Pack product (Lifetime, includes future chapters)
            await prisma.product.create({
                data: {
                    title: `${clsCfg.name} ${subCfg.name} - Complete Subject Pack`,
                    description: `Lifetime access to all chapters in ${clsCfg.name} ${subCfg.name}, including future chapters.`,
                    type: ProductType.SUBJECT_PACK,
                    subjectId: subject.id,
                    accessDays: null,
                    prices: { create: { amountPaise: 49900 } }, // ₹499
                },
            });

            for (let idx = 0; idx < subCfg.chapters.length; idx++) {
                const chapterTitle = subCfg.chapters[idx];
                const chapterNumber = idx + 1;
                const isFree = chapterNumber === 1; // Chapter 1 is free sample per subject

                const chapter = await prisma.chapter.create({
                    data: {
                        subjectId: subject.id,
                        title: chapterTitle,
                        description: `Comprehensive study notes for ${chapterTitle} (${clsCfg.name} ${subCfg.name}).`,
                        chapterNumber,
                        isFree,
                    },
                });

                // Write real PDF to local uploads/seed/
                const safeSlug = `${clsCfg.name}-${subCfg.name}-ch${chapterNumber}`
                    .toLowerCase()
                    .replace(/[^a-z0-9]+/g, '-');
                const relativePath = path.join('uploads', 'seed', `${safeSlug}.pdf`);
                const fullPath = path.join(process.cwd(), relativePath);

                const pdfBuffer = createSamplePdfBuffer(
                    `${clsCfg.name} - ${subCfg.name}`,
                    `Chapter ${chapterNumber}: ${chapterTitle}${isFree ? ' (FREE SAMPLE)' : ''}`,
                    [
                        'Board: CBSE | Prepared for Ed-Tech Study Platform',
                        '1. Key Concepts & Definitions',
                        `   - Core principles of ${chapterTitle} explained step-by-step.`,
                        '   - Important formulas and solved board-exam examples.',
                        '2. Practice Summary',
                        '   - Revise definitions, solve NCERT exercise problems, and review past questions.',
                        '3. Note: Served securely via authenticated backend stream.',
                    ]
                );
                fs.writeFileSync(fullPath, pdfBuffer);

                await prisma.material.create({
                    data: {
                        chapterId: chapter.id,
                        title: `${chapterTitle} - Lecture Notes (PDF)`,
                        type: MaterialType.PDF,
                        filePath: relativePath,
                        fileName: `${safeSlug}.pdf`,
                        mimeType: 'application/pdf',
                        sizeBytes: pdfBuffer.length,
                    },
                });

                // Paid Chapter product for chapters 2..5
                if (!isFree) {
                    await prisma.product.create({
                        data: {
                            title: `${chapterTitle} (${clsCfg.name} ${subCfg.name})`,
                            description: `Lifetime access to notes for Chapter ${chapterNumber}: ${chapterTitle}.`,
                            type: ProductType.CHAPTER,
                            chapterId: chapter.id,
                            accessDays: null,
                            prices: { create: { amountPaise: 4900 } }, // ₹49
                        },
                    });
                }
            }
        }
    }

    // 3. Seed 1 Hand-picked Bundle (Class 10 Math + Science Combo)
    const class10Subjects = createdSubjectsForBundle.filter(
        (s) => s.className === 'Class 10' && (s.name === 'Mathematics' || s.name === 'Science')
    );
    if (class10Subjects.length === 2) {
        await prisma.product.create({
            data: {
                title: 'Class 10 STEM Combo Bundle (Math + Science)',
                description: 'Hand-picked combo covering both Mathematics and Science for Class 10.',
                type: ProductType.BUNDLE,
                accessDays: null,
                prices: { create: { amountPaise: 79900 } }, // ₹799 instead of ₹998
                bundleItems: {
                    create: class10Subjects.map((s) => ({ subjectId: s.id })),
                },
            },
        });
    }

    // 4. Seed Sample Coupons
    await prisma.coupon.createMany({
        data: [
            {
                code: 'SAVE20',
                discountType: DiscountType.PERCENT,
                discountValue: 20, // 20% off
                maxUses: 100,
                expiresAt: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000),
            },
            {
                code: 'FLAT50',
                discountType: DiscountType.FLAT,
                discountValue: 5000, // ₹50 off (5000 paise)
                maxUses: 50,
                expiresAt: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000),
            },
        ],
    });

    console.log('✅ Seed complete!');
    console.log(`   Admin   : ${admin.email} / Admin@123`);
    console.log(`   Student : ${student.email} / Student@123 (or OTP phone: ${student.phone})`);
    console.log('   Coupons : SAVE20 (20% off), FLAT50 (₹50 off)');
}

main()
    .catch((err) => {
        console.error('❌ Seed failed:', err);
        process.exit(1);
    })
    .finally(async () => {
        await prisma.$disconnect();
    });