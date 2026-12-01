import { EntitlementScope, ProductType } from '@prisma/client';
import { prisma } from '../lib/prisma';

export interface UserAccessSnapshot {
    ownedChapterIds: Set<string>;
    ownedSubjectIds: Set<string>;
    ownedClassIds: Set<string>;
    // Sum of paidPaise per subject for individual CHAPTER purchases (used for Upgrade Credit)
    chapterPaidBySubjectPaise: Map<string, number>;
    activeClassPasses: Array<{ classId: string; expiresAt: Date | null }>;
}

export async function getUserAccessSnapshot(userId: string): Promise<UserAccessSnapshot> {
    const now = new Date();
    const activeEntitlements = await prisma.entitlement.findMany({
        where: {
            userId,
            revokedAt: null,
            OR: [{ expiresAt: null }, { expiresAt: { gt: now } }],
        },
        include: {
            chapter: { select: { id: true, subjectId: true } },
        },
    });

    const ownedChapterIds = new Set<string>();
    const ownedSubjectIds = new Set<string>();
    const ownedClassIds = new Set<string>();
    const chapterPaidBySubjectPaise = new Map<string, number>();
    const activeClassPasses: Array<{ classId: string; expiresAt: Date | null }> = [];

    for (const ent of activeEntitlements) {
        if (ent.scopeType === EntitlementScope.CHAPTER && ent.chapterId) {
            ownedChapterIds.add(ent.chapterId);
            if (ent.chapter && ent.paidPaise > 0) {
                const prev = chapterPaidBySubjectPaise.get(ent.chapter.subjectId) ?? 0;
                chapterPaidBySubjectPaise.set(ent.chapter.subjectId, prev + ent.paidPaise);
            }
        } else if (ent.scopeType === EntitlementScope.SUBJECT && ent.subjectId) {
            ownedSubjectIds.add(ent.subjectId);
        } else if (ent.scopeType === EntitlementScope.CLASS && ent.classId) {
            ownedClassIds.add(ent.classId);
            activeClassPasses.push({ classId: ent.classId, expiresAt: ent.expiresAt });
        }
    }

    return {
        ownedChapterIds,
        ownedSubjectIds,
        ownedClassIds,
        chapterPaidBySubjectPaise,
        activeClassPasses,
    };
}

export async function hasChapterAccess(userId: string, chapterId: string): Promise<boolean> {
    const chapter = await prisma.chapter.findUnique({
        where: { id: chapterId },
        include: { subject: { select: { id: true, classId: true } } },
    });

    if (!chapter) return false;
    if (chapter.isFree) return true; // Sign-in already enforced by requireAuth

    const now = new Date();
    const match = await prisma.entitlement.findFirst({
        where: {
            userId,
            revokedAt: null,
            OR: [{ expiresAt: null }, { expiresAt: { gt: now } }],
            AND: [
                {
                    OR: [
                        { scopeType: EntitlementScope.CHAPTER, chapterId: chapter.id },
                        { scopeType: EntitlementScope.SUBJECT, subjectId: chapter.subjectId },
                        { scopeType: EntitlementScope.CLASS, classId: chapter.subject.classId },
                    ],
                },
            ],
        },
        select: { id: true },
    });

    return Boolean(match);
}

export function isProductOwned(
    product: {
        type: ProductType;
        chapterId: string | null;
        subjectId: string | null;
        classId: string | null;
        chapter?: { subjectId: string; subject: { classId: string } } | null;
        subject?: { classId: string } | null;
        bundleItems?: Array<{
            chapterId: string | null;
            subjectId: string | null;
            chapter?: { subjectId: string; subject: { classId: string } } | null;
            subject?: { classId: string } | null;
        }>;
    },
    snapshot: UserAccessSnapshot
): boolean {
    if (product.type === ProductType.CHAPTER && product.chapterId && product.chapter) {
        return (
            snapshot.ownedChapterIds.has(product.chapterId) ||
            snapshot.ownedSubjectIds.has(product.chapter.subjectId) ||
            snapshot.ownedClassIds.has(product.chapter.subject.classId)
        );
    }

    if (product.type === ProductType.SUBJECT_PACK && product.subjectId && product.subject) {
        return (
            snapshot.ownedSubjectIds.has(product.subjectId) ||
            snapshot.ownedClassIds.has(product.subject.classId)
        );
    }

    // Monthly/Annual passes can be repurchased before expiry to extend from old expiry date
    if (product.type === ProductType.MONTHLY_PASS || product.type === ProductType.ANNUAL_PASS) {
        return false;
    }

    if (product.type === ProductType.BUNDLE && product.bundleItems && product.bundleItems.length > 0) {
        return product.bundleItems.every((item) => {
            if (item.subjectId && item.subject) {
                return (
                    snapshot.ownedSubjectIds.has(item.subjectId) ||
                    snapshot.ownedClassIds.has(item.subject.classId)
                );
            }
            if (item.chapterId && item.chapter) {
                return (
                    snapshot.ownedChapterIds.has(item.chapterId) ||
                    snapshot.ownedSubjectIds.has(item.chapter.subjectId) ||
                    snapshot.ownedClassIds.has(item.chapter.subject.classId)
                );
            }
            return false;
        });
    }

    return false;
}