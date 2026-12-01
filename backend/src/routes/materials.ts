import { Router, Request, Response } from 'express';
import fs from 'fs';
import path from 'path';
import { prisma } from '../lib/prisma';
import { requireAuth } from '../middleware/auth';
import { hasChapterAccess } from '../services/entitlementService';

const router = Router();

// GET /api/materials/:id/file
router.get('/:id/file', requireAuth, async (req: Request, res: Response) => {
    const materialId = String(req.params.id);
    const material = await prisma.material.findUnique({
        where: { id: materialId },
        select: {
            id: true,
            chapterId: true,
            title: true,
            filePath: true,
            fileName: true,
            mimeType: true,
        },
    });

    if (!material) {
        res.status(404).json({ error: 'Study material not found' });
        return;
    }

    const allowed = await hasChapterAccess(req.user!.userId, material.chapterId);
    if (!allowed) {
        res.status(403).json({ error: 'Access denied. Purchase required to read these notes.' });
        return;
    }

    if (!material.filePath) {
        res.status(404).json({ error: 'No file attached to this material' });
        return;
    }

    const uploadsRoot = path.resolve(process.cwd(), 'uploads');
    const resolvedPath = path.resolve(process.cwd(), material.filePath);

    // Prevent directory traversal attacks
    if (!resolvedPath.startsWith(uploadsRoot) || !fs.existsSync(resolvedPath)) {
        res.status(404).json({ error: 'File missing on server' });
        return;
    }

    res.setHeader('Content-Type', material.mimeType ?? 'application/pdf');
    res.setHeader(
        'Content-Disposition',
        `inline; filename="${material.fileName ?? 'notes.pdf'}"`
    );
    res.setHeader('Cache-Control', 'private, no-store');

    fs.createReadStream(resolvedPath).pipe(res);
});

export default router;