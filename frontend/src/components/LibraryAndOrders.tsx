import { useEffect, useState } from 'react';
import { BookOpen, FileText, Printer, Clock, CheckCircle2 } from 'lucide-react';
import { apiFetch, formatINR } from '../lib/api';

interface LibraryProps {
  onOpenMaterial: (materialId: string, title: string) => void;
}

export function MyLibraryView({ onOpenMaterial }: LibraryProps) {
  const [data, setData] = useState<{ entitlements: any[]; freeChapters: any[] } | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    apiFetch<{ entitlements: any[]; freeChapters: any[] }>('/api/library')
      .then(setData)
      .finally(() => setLoading(false));
  }, []);

  if (loading) return <p className="py-8 text-center text-sm text-slate-500">Loading your library...</p>;

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-xl font-bold">My Library</h2>
        <p className="text-sm text-slate-500">
          Everything unlocked via purchases, active passes, admin grants, and free samples.
        </p>
      </div>

      {data?.entitlements.length === 0 ? (
        <div className="rounded-xl border bg-white p-6 text-center text-sm text-slate-500">
          No paid items in your library yet. Try buying a chapter, subject pack, or class pass!
        </div>
      ) : (
        <div className="grid gap-4 md:grid-cols-2">
          {data?.entitlements.map((ent) => (
            <div key={ent.id} className="rounded-xl border bg-white p-4 shadow-sm">
              <div className="mb-2 flex items-center justify-between">
                <span className="rounded-full bg-indigo-50 px-2.5 py-0.5 text-xs font-semibold text-indigo-700">
                  {ent.scopeType} • {ent.source}
                </span>
                {ent.expiresAt ? (
                  <span className="flex items-center gap-1 text-xs font-medium text-amber-700">
                    <Clock className="h-3.5 w-3.5" /> Expires {new Date(ent.expiresAt).toLocaleDateString()}
                  </span>
                ) : (
                  <span className="flex items-center gap-1 text-xs font-medium text-emerald-700">
                    <CheckCircle2 className="h-3.5 w-3.5" /> Lifetime
                  </span>
                )}
              </div>

              {ent.class && (
                <div className="space-y-2">
                  <h3 className="font-bold">{ent.class.board.name} • {ent.class.name} All-Access Pass</h3>
                  {ent.class.subjects.map((sub: any) => (
                    <div key={sub.id} className="rounded bg-slate-50 p-2">
                      <p className="text-xs font-semibold text-slate-700">{sub.name}</p>
                      <div className="mt-1 flex flex-wrap gap-1.5">
                        {sub.chapters.map((ch: any) =>
                          ch.materials[0] ? (
                            <button
                              key={ch.id}
                              onClick={() => onOpenMaterial(ch.materials[0].id, ch.title)}
                              className="flex items-center gap-1 rounded border bg-white px-2 py-1 text-xs hover:bg-indigo-50"
                            >
                              <FileText className="h-3 w-3 text-indigo-600" />
                              Ch {ch.chapterNumber}: {ch.title}
                            </button>
                          ) : null
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              )}

              {ent.subject && (
                <div className="space-y-2">
                  <h3 className="font-bold">
                    {ent.subject.class.name} • {ent.subject.name} (Subject Pack)
                  </h3>
                  <div className="flex flex-wrap gap-1.5">
                    {ent.subject.chapters.map((ch: any) =>
                      ch.materials[0] ? (
                        <button
                          key={ch.id}
                          onClick={() => onOpenMaterial(ch.materials[0].id, ch.title)}
                          className="flex items-center gap-1 rounded border bg-slate-50 px-2 py-1 text-xs hover:bg-indigo-50"
                        >
                          <FileText className="h-3 w-3 text-indigo-600" />
                          Ch {ch.chapterNumber}: {ch.title}
                        </button>
                      ) : null
                    )}
                  </div>
                </div>
              )}

              {ent.chapter && (
                <div className="space-y-2">
                  <h3 className="font-bold">
                    Ch {ent.chapter.chapterNumber}: {ent.chapter.title}
                  </h3>
                  <p className="text-xs text-slate-500">
                    {ent.chapter.subject.class.name} • {ent.chapter.subject.name}
                  </p>
                  {ent.chapter.materials.map((m: any) => (
                    <button
                      key={m.id}
                      onClick={() => onOpenMaterial(m.id, m.title)}
                      className="flex items-center gap-1.5 rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-indigo-700"
                    >
                      <BookOpen className="h-3.5 w-3.5" /> Read Notes
                    </button>
                  ))}
                </div>
              )}
            </div>
          ))}
        </div>
      )}

      {/* Free Samples */}
      <div className="space-y-3">
        <h3 className="text-base font-bold text-slate-800">Free Sample Chapters (Sign-in Unlocked)</h3>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {data?.freeChapters.map((ch) => (
            <div key={ch.id} className="rounded-xl border bg-white p-3.5 shadow-sm">
              <p className="text-xs text-slate-500">
                {ch.subject.class.name} • {ch.subject.name}
              </p>
              <p className="font-semibold text-slate-900">
                Ch {ch.chapterNumber}: {ch.title}
              </p>
              {ch.materials[0] && (
                <button
                  onClick={() => onOpenMaterial(ch.materials[0].id, ch.title)}
                  className="mt-2 flex items-center gap-1.5 rounded-lg border border-indigo-200 bg-indigo-50 px-3 py-1.5 text-xs font-semibold text-indigo-700 hover:bg-indigo-100"
                >
                  <BookOpen className="h-3.5 w-3.5" /> Read Free Notes
                </button>
              )}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

export function MyOrdersView() {
  const [orders, setOrders] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    apiFetch<{ orders: any[] }>('/api/orders')
      .then((res) => setOrders(res.orders))
      .finally(() => setLoading(false));
  }, []);

  if (loading) return <p className="py-8 text-center text-sm text-slate-500">Loading order history...</p>;

  return (
    <div className="space-y-4">
      <h2 className="text-xl font-bold">Order History & GST Invoices</h2>
      {orders.length === 0 ? (
        <div className="rounded-xl border bg-white p-6 text-center text-sm text-slate-500">
          No orders yet.
        </div>
      ) : (
        orders.map((order) => (
          <div key={order.id} className="rounded-xl border bg-white p-4 shadow-sm">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b pb-3">
              <div>
                <p className="font-mono text-xs text-slate-500">Order: {order.id}</p>
                <p className="text-xs text-slate-500">
                  {new Date(order.createdAt).toLocaleString()}
                </p>
              </div>
              <div className="flex items-center gap-2">
                <span
                  className={`rounded-full px-2.5 py-0.5 text-xs font-bold ${
                    order.status === 'PAID'
                      ? 'bg-emerald-100 text-emerald-700'
                      : order.status === 'FAILED'
                        ? 'bg-red-100 text-red-700'
                        : 'bg-amber-100 text-amber-800'
                  }`}
                >
                  {order.status}
                </span>
                {order.status === 'PAID' && (
                  <a
                    href={`/api/orders/${order.id}/invoice`}
                    target="_blank"
                    rel="noreferrer"
                    className="flex items-center gap-1 rounded-lg border px-2.5 py-1 text-xs font-semibold hover:bg-slate-50"
                  >
                    <Printer className="h-3.5 w-3.5" /> GST Invoice
                  </a>
                )}
              </div>
            </div>

            <div className="mt-3 space-y-1 text-sm">
              {order.items.map((item: any) => (
                <div key={item.id} className="flex justify-between">
                  <span>{item.productTitle}</span>
                  <span className="font-medium">{formatINR(item.finalPricePaise)}</span>
                </div>
              ))}
              <div className="flex justify-between border-t pt-2 text-xs text-slate-500">
                <span>Taxable: {formatINR(order.taxablePaise)} • 18% GST: {formatINR(order.gstPaise)}</span>
                <span className="font-bold text-slate-900">Total: {formatINR(order.totalPaise)}</span>
              </div>
            </div>
          </div>
        ))
      )}
    </div>
  );
}
