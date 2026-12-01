import { useEffect, useState } from 'react';
import { X, CheckCircle2, Sparkles, ShoppingCart } from 'lucide-react';
import { apiFetch, formatINR, type ProductSummary } from '../lib/api';

interface Props {
  productId: string;
  inCart: boolean;
  onAddToCart: (product: ProductSummary) => void;
  onClose: () => void;
}

export function ProductDetailModal({ productId, inCart, onAddToCart, onClose }: Props) {
  const [detail, setDetail] = useState<any>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    apiFetch<{ product: any }>(`/api/catalogue/products/${productId}`)
      .then((res) => setDetail(res.product))
      .finally(() => setLoading(false));
  }, [productId]);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
      <div className="w-full max-w-lg rounded-xl bg-white p-6 shadow-xl">
        <div className="mb-3 flex items-start justify-between">
          <h2 className="text-lg font-bold">{loading ? 'Loading...' : detail?.title}</h2>
          <button onClick={onClose} className="rounded p-1 hover:bg-slate-100">
            <X className="h-5 w-5" />
          </button>
        </div>

        {!loading && detail && (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <span className="rounded-full bg-indigo-50 px-2.5 py-1 font-medium text-indigo-700">
                {detail.type.replace('_', ' ')}
              </span>
              <span className="rounded-full bg-slate-100 px-2.5 py-1 font-medium text-slate-700">
                Access: {detail.accessDays ? `${detail.accessDays} Days` : 'Lifetime'}
              </span>
              {detail.state === 'OWNED' && (
                <span className="flex items-center gap-1 rounded-full bg-emerald-100 px-2.5 py-1 font-semibold text-emerald-700">
                  <CheckCircle2 className="h-3.5 w-3.5" /> Owned
                </span>
              )}
              {detail.state === 'UPGRADE' && (
                <span className="flex items-center gap-1 rounded-full bg-amber-100 px-2.5 py-1 font-semibold text-amber-800">
                  <Sparkles className="h-3.5 w-3.5" /> Upgrade Credit: -{formatINR(detail.upgradeCreditPaise)}
                </span>
              )}
            </div>

            {detail.description && <p className="text-sm text-slate-600">{detail.description}</p>}

            <div className="max-h-48 overflow-y-auto rounded-lg bg-slate-50 p-3 text-sm">
              <p className="mb-1.5 font-semibold text-slate-700">What is included:</p>
              {detail.chapter && (
                <p className="text-slate-600">
                  Chapter {detail.chapter.chapterNumber}: {detail.chapter.title}
                </p>
              )}
              {detail.subject && (
                <ul className="list-disc space-y-0.5 pl-5 text-slate-600">
                  {detail.subject.chapters.map((ch: any) => (
                    <li key={ch.id}>
                      Ch {ch.chapterNumber}: {ch.title}
                    </li>
                  ))}
                  <li className="font-medium text-indigo-700">+ Future chapters added later</li>
                </ul>
              )}
              {detail.class && (
                <ul className="list-disc space-y-0.5 pl-5 text-slate-600">
                  {detail.class.subjects.map((s: any) => (
                    <li key={s.id}>
                      {s.name} ({s.chapters.length} chapters)
                    </li>
                  ))}
                </ul>
              )}
              {detail.bundleItems?.length > 0 && (
                <ul className="list-disc space-y-0.5 pl-5 text-slate-600">
                  {detail.bundleItems.map((bi: any) => (
                    <li key={bi.id}>{bi.subject?.name ?? bi.chapter?.title}</li>
                  ))}
                </ul>
              )}
            </div>

            <div className="flex items-center justify-between border-t pt-4">
              <div>
                {detail.upgradeCreditPaise > 0 && (
                  <p className="text-xs text-slate-400 line-through">{formatINR(detail.pricePaise)}</p>
                )}
                <p className="text-2xl font-bold text-slate-900">
                  {formatINR(detail.effectivePricePaise)}
                </p>
                <p className="text-xs text-slate-500">Inclusive of 18% GST</p>
              </div>

              {detail.owned ? (
                <span className="rounded-lg bg-emerald-50 px-4 py-2 text-sm font-semibold text-emerald-700">
                  Already Owned
                </span>
              ) : (
                <button
                  disabled={inCart}
                  onClick={() => {
                    onAddToCart({
                      id: detail.id,
                      title: detail.title,
                      type: detail.type,
                      accessDays: detail.accessDays,
                      pricePaise: detail.pricePaise,
                      upgradeCreditPaise: detail.upgradeCreditPaise,
                      effectivePricePaise: detail.effectivePricePaise,
                    });
                    onClose();
                  }}
                  className="flex items-center gap-2 rounded-lg bg-indigo-600 px-4 py-2 text-sm font-semibold text-white hover:bg-indigo-700 disabled:bg-slate-300"
                >
                  <ShoppingCart className="h-4 w-4" />
                  {inCart ? 'In Cart' : detail.state === 'UPGRADE' ? 'Upgrade Now' : 'Add to Cart'}
                </button>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
