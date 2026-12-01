import { useEffect, useState } from 'react';
import { apiFetch, formatINR } from '../lib/api';

interface Props {
  onCatalogueChanged: () => void;
}

export function AdminPanel({ onCatalogueChanged }: Props) {
  const [tab, setTab] = useState<'dashboard' | 'orders' | 'catalogue' | 'coupons' | 'access'>(
    'orders'
  );
  const [msg, setMsg] = useState<string | null>(null);

  // Dashboard (A7)
  const [stats, setStats] = useState<any>(null);

  // Orders & Webhooks (A4)
  const [orders, setOrders] = useState<any[]>([]);
  const [webhooks, setWebhooks] = useState<any[]>([]);
  const [statusFilter, setStatusFilter] = useState('');
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');

  // Catalogue & PDF Upload (A1, A2, A3)
  const [boards, setBoards] = useState<any[]>([]);
  const [chapterTitle, setChapterTitle] = useState('');
  const [chapterNum, setChapterNum] = useState('6');
  const [selectedSubjectId, setSelectedSubjectId] = useState('');
  const [isFreeChapter, setIsFreeChapter] = useState(false);
  const [uploadChapterId, setUploadChapterId] = useState('');
  const [pdfFile, setPdfFile] = useState<File | null>(null);
  const [productTitle, setProductTitle] = useState('');
  const [productPriceRs, setProductPriceRs] = useState('49');
  const [productType, setProductType] = useState<'CHAPTER' | 'SUBJECT_PACK' | 'MONTHLY_PASS'>('CHAPTER');
  const [productTargetId, setProductTargetId] = useState('');

  // Coupons (A5)
  const [coupons, setCoupons] = useState<any[]>([]);
  const [newCouponCode, setNewCouponCode] = useState('');
  const [newCouponType, setNewCouponType] = useState<'PERCENT' | 'FLAT'>('PERCENT');
  const [newCouponVal, setNewCouponVal] = useState('15');

  // Manual Access (A6)
  const [students, setStudents] = useState<any[]>([]);
  const [grantUserId, setGrantUserId] = useState('');
  const [grantScope, setGrantScope] = useState<'CHAPTER' | 'SUBJECT' | 'CLASS'>('CHAPTER');
  const [grantTargetId, setGrantTargetId] = useState('');
  const [grantReason, setGrantReason] = useState('Scholarship / Support override');

  async function loadAll() {
    const [dashRes, ordRes, catRes, coupRes, stuRes] = await Promise.all([
      apiFetch('/api/admin/dashboard'),
      apiFetch(
        `/api/admin/orders?status=${statusFilter}&from=${fromDate}&to=${toDate}`
      ),
      apiFetch('/api/catalogue'),
      apiFetch('/api/admin/coupons'),
      apiFetch('/api/admin/students'),
    ]);
    setStats(dashRes);
    setOrders(ordRes.orders);
    setWebhooks(ordRes.webhookEvents);
    setBoards(catRes.boards);
    setCoupons(coupRes.coupons);
    setStudents(stuRes.students);
  }

  useEffect(() => {
    loadAll().catch((e) => setMsg(e.message));
  }, [statusFilter, fromDate, toDate]);

  const allClasses = boards.flatMap((b) => b.classes);
  const allSubjects = allClasses.flatMap((c: any) =>
    c.subjects.map((s: any) => ({ ...s, label: `${c.name} - ${s.name}` }))
  );
  const allChapters = allSubjects.flatMap((s: any) =>
    s.chapters.map((ch: any) => ({ ...ch, label: `${s.label} / Ch ${ch.chapterNumber}: ${ch.title}` }))
  );

  async function handleCreateChapter(e: React.FormEvent) {
    e.preventDefault();
    setMsg(null);
    await apiFetch('/api/admin/chapters', {
      method: 'POST',
      body: JSON.stringify({
        subjectId: selectedSubjectId || allSubjects[0]?.id,
        title: chapterTitle,
        chapterNumber: Number(chapterNum),
        isFree: isFreeChapter,
      }),
    });
    setChapterTitle('');
    setMsg('Chapter created!');
    await loadAll();
    onCatalogueChanged();
  }

  async function handleUploadPdf(e: React.FormEvent) {
    e.preventDefault();
    if (!pdfFile) return;
    setMsg(null);
    const fd = new FormData();
    fd.append('file', pdfFile);
    fd.append('title', `${pdfFile.name} (Admin Upload)`);
    await apiFetch(`/api/admin/chapters/${uploadChapterId || allChapters[0]?.id}/materials`, {
      method: 'POST',
      body: fd,
    });
    setPdfFile(null);
    setMsg('PDF uploaded securely to chapter!');
    await loadAll();
    onCatalogueChanged();
  }

  async function handleCreateProduct(e: React.FormEvent) {
    e.preventDefault();
    setMsg(null);
    const amountPaise = Math.round(Number(productPriceRs) * 100);
    const targetId = productTargetId || (productType === 'CHAPTER' ? allChapters[0]?.id : productType === 'SUBJECT_PACK' ? allSubjects[0]?.id : allClasses[0]?.id);
    await apiFetch('/api/admin/products', {
      method: 'POST',
      body: JSON.stringify({
        title: productTitle,
        type: productType,
        amountPaise,
        chapterId: productType === 'CHAPTER' ? targetId : undefined,
        subjectId: productType === 'SUBJECT_PACK' ? targetId : undefined,
        classId: productType === 'MONTHLY_PASS' ? targetId : undefined,
        accessDays: productType === 'MONTHLY_PASS' ? 30 : null,
      }),
    });
    setProductTitle('');
    setMsg('Product & price created!');
    await loadAll();
    onCatalogueChanged();
  }

  async function handleCreateCoupon(e: React.FormEvent) {
    e.preventDefault();
    setMsg(null);
    const discountValue =
      newCouponType === 'FLAT' ? Math.round(Number(newCouponVal) * 100) : Number(newCouponVal);
    await apiFetch('/api/admin/coupons', {
      method: 'POST',
      body: JSON.stringify({
        code: newCouponCode,
        discountType: newCouponType,
        discountValue,
      }),
    });
    setNewCouponCode('');
    setMsg('Coupon created!');
    await loadAll();
  }

  async function handleGrantAccess(e: React.FormEvent) {
    e.preventDefault();
    setMsg(null);
    const targetId =
      grantTargetId ||
      (grantScope === 'CHAPTER'
        ? allChapters[0]?.id
        : grantScope === 'SUBJECT'
          ? allSubjects[0]?.id
          : allClasses[0]?.id);

    await apiFetch('/api/admin/entitlements/grant', {
      method: 'POST',
      body: JSON.stringify({
        userId: grantUserId || students[0]?.id,
        scopeType: grantScope,
        chapterId: grantScope === 'CHAPTER' ? targetId : undefined,
        subjectId: grantScope === 'SUBJECT' ? targetId : undefined,
        classId: grantScope === 'CLASS' ? targetId : undefined,
        reason: grantReason,
      }),
    });
    setMsg('Manual access granted and logged!');
    await loadAll();
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-xl font-bold">Admin Console</h2>
        <div className="flex flex-wrap gap-2 text-xs font-semibold">
          {(['orders', 'dashboard', 'catalogue', 'coupons', 'access'] as const).map((t) => (
            <button
              key={t}
              onClick={() => setTab(t)}
              className={`rounded-lg px-3 py-1.5 capitalize ${
                tab === t ? 'bg-indigo-600 text-white' : 'border bg-white hover:bg-slate-50'
              }`}
            >
              {t}
            </button>
          ))}
        </div>
      </div>

      {msg && (
        <div className="rounded-lg bg-emerald-50 p-3 text-sm font-medium text-emerald-800">{msg}</div>
      )}

      {tab === 'dashboard' && stats && (
        <div className="space-y-4">
          <div className="grid gap-4 sm:grid-cols-3">
            <div className="rounded-xl border bg-white p-4">
              <p className="text-xs text-slate-500">Total Revenue</p>
              <p className="text-2xl font-bold">{formatINR(stats.totalRevenuePaise)}</p>
            </div>
            <div className="rounded-xl border bg-white p-4">
              <p className="text-xs text-slate-500">Paid Orders</p>
              <p className="text-2xl font-bold">{stats.paidOrdersCount}</p>
            </div>
            <div className="rounded-xl border bg-white p-4">
              <p className="text-xs text-slate-500">Active Class Passes</p>
              <p className="text-2xl font-bold">{stats.activePasses}</p>
            </div>
          </div>
          <div className="grid gap-4 md:grid-cols-2">
            <div className="rounded-xl border bg-white p-4">
              <h3 className="mb-2 text-sm font-bold">Revenue by Day</h3>
              {stats.revenueByDay.map((d: any) => (
                <div key={d.date} className="flex justify-between border-b py-1 text-xs">
                  <span>{d.date}</span>
                  <span className="font-semibold">{formatINR(d.revenuePaise)}</span>
                </div>
              ))}
            </div>
            <div className="rounded-xl border bg-white p-4">
              <h3 className="mb-2 text-sm font-bold">Top Products</h3>
              {stats.topProducts.map((p: any) => (
                <div key={p.title} className="flex justify-between border-b py-1 text-xs">
                  <span>{p.title} ({p.count})</span>
                  <span className="font-semibold">{formatINR(p.revenuePaise)}</span>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {tab === 'orders' && (
        <div className="space-y-4">
          <div className="flex flex-wrap gap-3 rounded-xl border bg-white p-3 text-xs">
            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              className="rounded border px-2 py-1.5"
            >
              <option value="">All Statuses</option>
              <option value="PAID">PAID</option>
              <option value="PENDING">PENDING</option>
              <option value="FAILED">FAILED</option>
              <option value="CREATED">CREATED</option>
            </select>
            <input
              type="date"
              value={fromDate}
              onChange={(e) => setFromDate(e.target.value)}
              className="rounded border px-2 py-1.5"
            />
            <input
              type="date"
              value={toDate}
              onChange={(e) => setToDate(e.target.value)}
              className="rounded border px-2 py-1.5"
            />
          </div>

          <div className="overflow-x-auto rounded-xl border bg-white">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 text-slate-600">
                <tr>
                  <th className="p-3">Order / Razorpay ID</th>
                  <th className="p-3">Student</th>
                  <th className="p-3">Items</th>
                  <th className="p-3">Total</th>
                  <th className="p-3">Status</th>
                  <th className="p-3">Payments</th>
                </tr>
              </thead>
              <tbody>
                {orders.map((o) => (
                  <tr key={o.id} className="border-t">
                    <td className="p-3 font-mono">
                      <div>{o.id.slice(0, 10)}...</div>
                      <div className="text-[10px] text-slate-400">{o.razorpayOrderId}</div>
                    </td>
                    <td className="p-3">{o.user?.name}<br />{o.user?.email ?? o.user?.phone}</td>
                    <td className="p-3">{o.items.map((i: any) => i.productTitle).join(', ')}</td>
                    <td className="p-3 font-semibold">{formatINR(o.totalPaise)}</td>
                    <td className="p-3">
                      <span className="rounded bg-slate-100 px-2 py-0.5 font-bold">{o.status}</span>
                    </td>
                    <td className="p-3">
                      {o.payments.map((p: any) => (
                        <div key={p.id}>
                          {p.status} {p.method ? `(${p.method})` : ''} {p.errorCode ? `- ${p.errorCode}` : ''}
                        </div>
                      ))}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="rounded-xl border bg-white p-4">
            <h3 className="mb-2 text-sm font-bold">Webhook Audit Log ({webhooks.length})</h3>
            <div className="space-y-1 text-xs">
              {webhooks.map((w) => (
                <div key={w.id} className="flex justify-between border-b py-1 font-mono">
                  <span>{w.eventType} • {w.razorpayEventId}</span>
                  <span>{w.processed ? 'PROCESSED' : 'PENDING'}</span>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {tab === 'catalogue' && (
        <div className="grid gap-4 md:grid-cols-3">
          <form onSubmit={handleCreateChapter} className="space-y-2.5 rounded-xl border bg-white p-4 text-xs">
            <h3 className="text-sm font-bold">Add Chapter (A1)</h3>
            <select
              value={selectedSubjectId || allSubjects[0]?.id || ''}
              onChange={(e) => setSelectedSubjectId(e.target.value)}
              className="w-full rounded border px-2 py-1.5"
            >
              {allSubjects.map((s: any) => (
                <option key={s.id} value={s.id}>{s.label}</option>
              ))}
            </select>
            <input
              placeholder="Chapter title"
              value={chapterTitle}
              onChange={(e) => setChapterTitle(e.target.value)}
              required
              className="w-full rounded border px-2 py-1.5"
            />
            <input
              type="number"
              placeholder="Chapter #"
              value={chapterNum}
              onChange={(e) => setChapterNum(e.target.value)}
              required
              className="w-full rounded border px-2 py-1.5"
            />
            <label className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={isFreeChapter}
                onChange={(e) => setIsFreeChapter(e.target.checked)}
              />
              Mark as Free Sample
            </label>
            <button className="w-full rounded bg-indigo-600 py-1.5 font-semibold text-white">
              Create Chapter
            </button>
          </form>

          <form onSubmit={handleUploadPdf} className="space-y-2.5 rounded-xl border bg-white p-4 text-xs">
            <h3 className="text-sm font-bold">Upload PDF Notes (A2)</h3>
            <select
              value={uploadChapterId || allChapters[0]?.id || ''}
              onChange={(e) => setUploadChapterId(e.target.value)}
              className="w-full rounded border px-2 py-1.5"
            >
              {allChapters.map((c: any) => (
                <option key={c.id} value={c.id}>{c.label}</option>
              ))}
            </select>
            <input
              type="file"
              accept="application/pdf"
              onChange={(e) => setPdfFile(e.target.files?.[0] ?? null)}
              required
              className="w-full text-xs"
            />
            <button className="w-full rounded bg-indigo-600 py-1.5 font-semibold text-white">
              Upload PDF
            </button>
          </form>

          <form onSubmit={handleCreateProduct} className="space-y-2.5 rounded-xl border bg-white p-4 text-xs">
            <h3 className="text-sm font-bold">Create Product & Price (A3)</h3>
            <select
              value={productType}
              onChange={(e) => setProductType(e.target.value as any)}
              className="w-full rounded border px-2 py-1.5"
            >
              <option value="CHAPTER">Chapter Notes</option>
              <option value="SUBJECT_PACK">Subject Pack</option>
              <option value="MONTHLY_PASS">Monthly Pass</option>
            </select>
            <select
              value={productTargetId}
              onChange={(e) => setProductTargetId(e.target.value)}
              className="w-full rounded border px-2 py-1.5"
            >
              {(productType === 'CHAPTER'
                ? allChapters
                : productType === 'SUBJECT_PACK'
                  ? allSubjects
                  : allClasses
              ).map((x: any) => (
                <option key={x.id} value={x.id}>{x.label ?? x.name}</option>
              ))}
            </select>
            <input
              placeholder="Product title"
              value={productTitle}
              onChange={(e) => setProductTitle(e.target.value)}
              required
              className="w-full rounded border px-2 py-1.5"
            />
            <input
              type="number"
              placeholder="Price in ₹ (INR)"
              value={productPriceRs}
              onChange={(e) => setProductPriceRs(e.target.value)}
              required
              className="w-full rounded border px-2 py-1.5"
            />
            <button className="w-full rounded bg-indigo-600 py-1.5 font-semibold text-white">
              Save Product
            </button>
          </form>
        </div>
      )}

      {tab === 'coupons' && (
        <div className="grid gap-4 md:grid-cols-2">
          <form onSubmit={handleCreateCoupon} className="space-y-3 rounded-xl border bg-white p-4 text-xs">
            <h3 className="text-sm font-bold">Create Coupon (A5)</h3>
            <input
              placeholder="Code (e.g. DIWALI25)"
              value={newCouponCode}
              onChange={(e) => setNewCouponCode(e.target.value.toUpperCase())}
              required
              className="w-full rounded border px-2.5 py-1.5 uppercase"
            />
            <div className="flex gap-2">
              <select
                value={newCouponType}
                onChange={(e) => setNewCouponType(e.target.value as any)}
                className="rounded border px-2 py-1.5"
              >
                <option value="PERCENT">Percent (%)</option>
                <option value="FLAT">Flat (₹)</option>
              </select>
              <input
                type="number"
                value={newCouponVal}
                onChange={(e) => setNewCouponVal(e.target.value)}
                className="flex-1 rounded border px-2.5 py-1.5"
              />
            </div>
            <button className="rounded bg-indigo-600 px-4 py-1.5 font-semibold text-white">
              Create Coupon
            </button>
          </form>

          <div className="space-y-2 rounded-xl border bg-white p-4 text-xs">
            <h3 className="text-sm font-bold">Existing Coupons</h3>
            {coupons.map((c) => (
              <div key={c.id} className="flex items-center justify-between border-b py-1.5">
                <div>
                  <span className="font-mono font-bold">{c.code}</span> —{' '}
                  {c.discountType === 'PERCENT' ? `${c.discountValue}%` : formatINR(c.discountValue)}
                  {' '}(used {c.usedCount})
                </div>
                <button
                  onClick={async () => {
                    await apiFetch(`/api/admin/coupons/${c.id}/toggle`, { method: 'PATCH' });
                    loadAll();
                  }}
                  className={`rounded px-2 py-0.5 font-semibold ${
                    c.isActive ? 'bg-emerald-100 text-emerald-700' : 'bg-slate-200 text-slate-600'
                  }`}
                >
                  {c.isActive ? 'Active' : 'Disabled'}
                </button>
              </div>
            ))}
          </div>
        </div>
      )}

      {tab === 'access' && (
        <div className="grid gap-4 md:grid-cols-2">
          <form onSubmit={handleGrantAccess} className="space-y-3 rounded-xl border bg-white p-4 text-xs">
            <h3 className="text-sm font-bold">Manual Grant Access (A6)</h3>
            <select
              value={grantUserId || students[0]?.id || ''}
              onChange={(e) => setGrantUserId(e.target.value)}
              className="w-full rounded border px-2 py-1.5"
            >
              {students.map((s) => (
                <option key={s.id} value={s.id}>{s.name} ({s.email ?? s.phone})</option>
              ))}
            </select>
            <select
              value={grantScope}
              onChange={(e) => setGrantScope(e.target.value as any)}
              className="w-full rounded border px-2 py-1.5"
            >
              <option value="CHAPTER">Chapter</option>
              <option value="SUBJECT">Subject</option>
              <option value="CLASS">Class</option>
            </select>
            <select
              value={grantTargetId}
              onChange={(e) => setGrantTargetId(e.target.value)}
              className="w-full rounded border px-2 py-1.5"
            >
              {(grantScope === 'CHAPTER'
                ? allChapters
                : grantScope === 'SUBJECT'
                  ? allSubjects
                  : allClasses
              ).map((x: any) => (
                <option key={x.id} value={x.id}>{x.label ?? x.name}</option>
              ))}
            </select>
            <input
              placeholder="Reason (logged)"
              value={grantReason}
              onChange={(e) => setGrantReason(e.target.value)}
              required
              className="w-full rounded border px-2.5 py-1.5"
            />
            <button className="rounded bg-indigo-600 px-4 py-1.5 font-semibold text-white">
              Grant Access
            </button>
          </form>

          <div className="space-y-2 rounded-xl border bg-white p-4 text-xs">
            <h3 className="text-sm font-bold">Student Entitlements (Revoke with Reason)</h3>
            {students.map((s) => (
              <div key={s.id} className="border-b pb-2">
                <p className="font-semibold">{s.name}</p>
                {s.entitlements.map((e: any) => (
                  <div key={e.id} className="mt-1 flex items-center justify-between gap-2 pl-2">
                    <span>
                      {e.scopeType} ({e.chapter?.title ?? e.subject?.name ?? e.class?.name})
                      {e.revokedAt ? ' [REVOKED]' : ''}
                    </span>
                    {!e.revokedAt && (
                      <button
                        onClick={async () => {
                          await apiFetch(`/api/admin/entitlements/${e.id}/revoke`, {
                            method: 'POST',
                            body: JSON.stringify({ reason: 'Admin manual revoke' }),
                          });
                          loadAll();
                        }}
                        className="rounded bg-red-100 px-2 py-0.5 font-semibold text-red-700"
                      >
                        Revoke
                      </button>
                    )}
                  </div>
                ))}
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
