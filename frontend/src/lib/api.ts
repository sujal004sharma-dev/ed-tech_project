export interface User {
  id: string;
  name: string;
  email: string | null;
  phone: string | null;
  role: 'STUDENT' | 'ADMIN';
}

export interface MaterialItem {
  id: string;
  title: string;
  type: 'PDF' | 'VIDEO' | 'QUIZ';
}

export interface ProductSummary {
  id: string;
  title: string;
  description?: string | null;
  type: 'CHAPTER' | 'SUBJECT_PACK' | 'MONTHLY_PASS' | 'ANNUAL_PASS' | 'BUNDLE';
  accessDays: number | null;
  pricePaise: number;
  upgradeCreditPaise?: number;
  effectivePricePaise?: number;
  owned?: boolean;
}

export interface CartQuote {
  items: Array<{
    productId: string;
    title: string;
    type: string;
    listPricePaise: number;
    upgradeCreditPaise: number;
    finalPricePaise: number;
    netPaidPaise: number;
  }>;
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

export function formatINR(paise: number): string {
  return `₹${(paise / 100).toLocaleString('en-IN', {
    minimumFractionDigits: paise % 100 === 0 ? 0 : 2,
    maximumFractionDigits: 2,
  })}`;
}

export async function apiFetch<T = any>(url: string, options: RequestInit = {}): Promise<T> {
  const isFormData = options.body instanceof FormData;
  const res = await fetch(url, {
    ...options,
    credentials: 'include',
    headers: {
      ...(isFormData ? {} : { 'Content-Type': 'application/json' }),
      ...(options.headers ?? {}),
    },
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.error || `Request failed (${res.status})`);
  }
  return data as T;
}
