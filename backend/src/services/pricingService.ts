import { DiscountType, ProductType } from '@prisma/client';
import { prisma } from '../lib/prisma';
import { getUserAccessSnapshot, isProductOwned } from './entitlementService';

export interface PricableItemInput {
    productId: string;
    title: string;
    type: ProductType;
    listPricePaise: number;
    upgradeCreditPaise: number;
}

export interface CouponInput {
    id: string;
    code: string;
    discountType: DiscountType;
    discountValue: number;
}

export interface PricedItemResult extends PricableItemInput {
    finalPricePaise: number; // after upgrade credit
    netPaidPaise: number; // after proportional coupon discount
}

export interface CartPricingResult {
    items: PricedItemResult[];
    subtotalPaise: number;
    upgradeCreditPaise: number;
    couponDiscountPaise: number;
    totalPaise: number;
    taxablePaise: number;
    gstPaise: number;
    cgstPaise: number;
    sgstPaise: number;
    couponCode: string | null;
}

// Pure function: easy to unit test (upgrade credit + coupon + 18% GST split)
export function calculateCartPricing(
    rawItems: PricableItemInput[],
    coupon: CouponInput | null
): CartPricingResult {
    let subtotalPaise = 0;
    let totalUpgradeCreditPaise = 0;

    const afterUpgradeItems = rawItems.map((item) => {
        const credit = Math.min(item.listPricePaise, Math.max(0, item.upgradeCreditPaise));
        const finalPricePaise = Math.max(0, item.listPricePaise - credit);
        subtotalPaise += item.listPricePaise;
        totalUpgradeCreditPaise += credit;
        return { ...item, upgradeCreditPaise: credit, finalPricePaise };
    });

    const amountBeforeCoupon = afterUpgradeItems.reduce((sum, i) => sum + i.finalPricePaise, 0);

    let couponDiscountPaise = 0;
    if (coupon && amountBeforeCoupon > 0) {
        if (coupon.discountType === DiscountType.FLAT) {
            couponDiscountPaise = Math.min(amountBeforeCoupon, Math.max(0, coupon.discountValue));
        } else {
            couponDiscountPaise = Math.round((amountBeforeCoupon * Math.min(100, Math.max(0, coupon.discountValue))) / 100);
        }
    }

    const totalPaise = Math.max(0, amountBeforeCoupon - couponDiscountPaise);

    // Allocate coupon proportionally so each purchased item knows exact netPaidPaise (for future upgrades)
    let allocatedDiscount = 0;
    const items: PricedItemResult[] = afterUpgradeItems.map((item, idx) => {
        let itemDiscount = 0;
        if (couponDiscountPaise > 0 && amountBeforeCoupon > 0) {
            if (idx === afterUpgradeItems.length - 1) {
                itemDiscount = couponDiscountPaise - allocatedDiscount;
            } else {
                itemDiscount = Math.round((item.finalPricePaise / amountBeforeCoupon) * couponDiscountPaise);
                allocatedDiscount += itemDiscount;
            }
        }
        return {
            ...item,
            netPaidPaise: Math.max(0, item.finalPricePaise - itemDiscount),
        };
    });

    // 18% GST inclusive split
    const taxablePaise = Math.round(totalPaise / 1.18);
    const gstPaise = totalPaise - taxablePaise;
    const cgstPaise = Math.floor(gstPaise / 2);
    const sgstPaise = gstPaise - cgstPaise;

    return {
        items,
        subtotalPaise,
        upgradeCreditPaise: totalUpgradeCreditPaise,
        couponDiscountPaise,
        totalPaise,
        taxablePaise,
        gstPaise,
        cgstPaise,
        sgstPaise,
        couponCode: coupon ? coupon.code : null,
    };
}

export class PricingError extends Error {
    constructor(message: string, public statusCode = 400) {
        super(message);
    }
}

export async function buildServerCartQuote(
    userId: string,
    productIds: string[],
    couponCode?: string
): Promise<{ quote: CartPricingResult; couponId: string | null }> {
    const uniqueIds = [...new Set(productIds)];
    if (uniqueIds.length === 0) {
        throw new PricingError('Cart cannot be empty');
    }

    const products = await prisma.product.findMany({
        where: { id: { in: uniqueIds }, isActive: true },
        include: {
            prices: { where: { isActive: true }, orderBy: { createdAt: 'desc' }, take: 1 },
            chapter: { include: { subject: true } },
            subject: true,
            bundleItems: { include: { chapter: { include: { subject: true } }, subject: true } },
        },
    });

    if (products.length !== uniqueIds.length) {
        throw new PricingError('One or more products were not found or are inactive', 404);
    }

    const snapshot = await getUserAccessSnapshot(userId);

    // Prevent overlapping items inside the same cart (e.g., Subject Pack + Chapter of same subject)
    const cartSubjectIds = new Set(
        products.filter((p) => p.type === ProductType.SUBJECT_PACK && p.subjectId).map((p) => p.subjectId!)
    );
    const cartClassIds = new Set(
        products
            .filter((p) => (p.type === ProductType.MONTHLY_PASS || p.type === ProductType.ANNUAL_PASS) && p.classId)
            .map((p) => p.classId!)
    );

    const rawItems: PricableItemInput[] = [];

    for (const product of products) {
        const activePrice = product.prices[0];
        if (!activePrice) {
            throw new PricingError(`No active price configured for ${product.title}`);
        }

        if (isProductOwned(product, snapshot)) {
            throw new PricingError(`You already own "${product.title}"`);
        }

        if (product.type === ProductType.CHAPTER && product.chapter) {
            if (cartSubjectIds.has(product.chapter.subjectId)) {
                throw new PricingError(`"${product.title}" is already included in the Subject Pack in your cart`);
            }
            if (cartClassIds.has(product.chapter.subject.classId)) {
                throw new PricingError(`"${product.title}" is already included in the Class Pass in your cart`);
            }
        }

        if (product.type === ProductType.SUBJECT_PACK && product.subject && cartClassIds.has(product.subject.classId)) {
            throw new PricingError(`"${product.title}" is already included in the Class Pass in your cart`);
        }

        let upgradeCreditPaise = 0;
        if (product.type === ProductType.SUBJECT_PACK && product.subjectId) {
            upgradeCreditPaise = snapshot.chapterPaidBySubjectPaise.get(product.subjectId) ?? 0;
        }

        rawItems.push({
            productId: product.id,
            title: product.title,
            type: product.type,
            listPricePaise: activePrice.amountPaise,
            upgradeCreditPaise,
        });
    }

    let couponInput: CouponInput | null = null;
    if (couponCode && couponCode.trim().length > 0) {
        const normalized = couponCode.trim().toUpperCase();
        const coupon = await prisma.coupon.findUnique({ where: { code: normalized } });
        if (!coupon || !coupon.isActive) {
            throw new PricingError('Invalid or disabled coupon code');
        }
        if (coupon.expiresAt && coupon.expiresAt <= new Date()) {
            throw new PricingError('This coupon has expired');
        }
        if (coupon.maxUses !== null && coupon.usedCount >= coupon.maxUses) {
            throw new PricingError('This coupon has reached its usage limit');
        }
        couponInput = {
            id: coupon.id,
            code: coupon.code,
            discountType: coupon.discountType,
            discountValue: coupon.discountValue,
        };
    }

    const quote = calculateCartPricing(rawItems, couponInput);
    return { quote, couponId: couponInput?.id ?? null };
}