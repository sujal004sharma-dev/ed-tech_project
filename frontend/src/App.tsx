import { useCallback, useEffect, useState } from 'react';
import {
  BookOpen,
  ShoppingCart,
  Search,
  LogOut,
  User as UserIcon,
  Shield,
  Lock,
  CheckCircle2,
  Sparkles,
  FileText,
  Package,
} from 'lucide-react';
import { apiFetch, formatINR, type ProductSummary, type User } from './lib/api';
import { AuthModal } from './components/AuthModal';
import { PdfReaderModal } from './components/PdfReaderModal';
import { ProductDetailModal } from './components/ProductDetailModal';
import { CartDrawer } from './components/CartDrawer';
import { MyLibraryView, MyOrdersView } from './components/LibraryAndOrders';
import { AdminPanel } from './components/AdminPanel';

export function App() {
  const [user, setUser] = useState<User | null>(null);
  const [view, setView] = useState<'catalogue' | 'library' | 'orders' | 'admin'>('catalogue');
  const [boards, setBoards] = useState<any[]>([]);
  const [bundles, setBundles] = useState<any[]>([]);
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedClassId, setSelectedClassId] = useState<string>('');
  const [cart, setCart] = useState<ProductSummary[]>([]);

  const [showAuth, setShowAuth] = useState(false);
  const [showCart, setShowCart] = useState(false);
  const [detailProductId, setDetailProductId] = useState<string | null>(null);
  const [readerMaterial, setReaderMaterial] = useState<{ id: string; title: string } | null>(null);

  const loadCatalogue = useCallback(async (q = '') => {
    const res = await apiFetch<{ boards: any[]; bundles: any[] }>(
      `/api/catalogue${q ? `?q=${encodeURIComponent(q)}` : ''}`
    );
    setBoards(res.boards);
    setBundles(res.bundles);
    if (!selectedClassId && res.boards[0]?.classes[0]?.id) {
      setSelectedClassId(res.boards[0].classes[0].id);
    }
  }, [selectedClassId]);

  useEffect(() => {
    apiFetch<{ user: User }>('/api/auth/me')
      .then((res) => setUser(res.user))
      .catch(() => setUser(null))
      .finally(() => loadCatalogue(searchQuery));
  }, []);

  useEffect(() => {
    const t = setTimeout(() => {
      loadCatalogue(searchQuery).catch(() => {});
    }, 250);
    return () => clearTimeout(t);
  }, [searchQuery, loadCatalogue]);

  function addToCart(product: ProductSummary) {
    setCart((prev) => (prev.some((p) => p.id === product.id) ? prev : [...prev, product]));
  }

  async function handleLogout() {
    await apiFetch('/api/auth/logout', { method: 'POST' });
    setUser(null);
    setView('catalogue');
    setCart([]);
    loadCatalogue(searchQuery);
  }

  const allClasses = boards.flatMap((b) => b.classes);
  const activeClass = allClasses.find((c) => c.id === selectedClassId) ?? allClasses[0];

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900">
      {/* Top Navbar */}
      <header className="sticky top-0 z-30 border-b bg-white/95 backdrop-blur">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3 px-4 py-3">
          <button
            onClick={() => setView('catalogue')}
            className="flex items-center gap-2 text-lg font-extrabold text-indigo-700"
          >
            <BookOpen className="h-6 w-6" /> EdTech Notes
          </button>

          <nav className="flex flex-wrap items-center gap-2 text-sm font-medium">
            <button
              onClick={() => setView('catalogue')}
              className={`rounded-lg px-3 py-1.5 ${view === 'catalogue' ? 'bg-indigo-50 text-indigo-700' : 'hover:bg-slate-100'}`}
            >
              Catalogue
            </button>
            {user && (
              <>
                <button
                  onClick={() => setView('library')}
                  className={`rounded-lg px-3 py-1.5 ${view === 'library' ? 'bg-indigo-50 text-indigo-700' : 'hover:bg-slate-100'}`}
                >
                  My Library
                </button>
                <button
                  onClick={() => setView('orders')}
                  className={`rounded-lg px-3 py-1.5 ${view === 'orders' ? 'bg-indigo-50 text-indigo-700' : 'hover:bg-slate-100'}`}
                >
                  My Orders
                </button>
              </>
            )}
            {user?.role === 'ADMIN' && (
              <button
                onClick={() => setView('admin')}
                className={`flex items-center gap-1 rounded-lg px-3 py-1.5 ${view === 'admin' ? 'bg-amber-100 text-amber-900' : 'bg-amber-50 text-amber-800 hover:bg-amber-100'}`}
              >
                <Shield className="h-3.5 w-3.5" /> Admin
              </button>
            )}
          </nav>

          <div className="flex items-center gap-2">
            <button
              onClick={() => setShowCart(true)}
              className="relative flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-sm font-semibold hover:bg-slate-50"
            >
              <ShoppingCart className="h-4 w-4" />
              Cart
              {cart.length > 0 && (
                <span className="rounded-full bg-indigo-600 px-1.5 py-0.5 text-[10px] text-white">
                  {cart.length}
                </span>
              )}
            </button>

            {user ? (
              <div className="flex items-center gap-2 rounded-lg bg-slate-100 px-3 py-1.5 text-xs">
                <UserIcon className="h-3.5 w-3.5 text-slate-600" />
                <span className="font-semibold">{user.name}</span>
                <button
                  onClick={handleLogout}
                  title="Log out"
                  className="ml-1 text-slate-500 hover:text-red-600"
                >
                  <LogOut className="h-3.5 w-3.5" />
                </button>
              </div>
            ) : (
              <button
                onClick={() => setShowAuth(true)}
                className="rounded-lg bg-indigo-600 px-3.5 py-1.5 text-sm font-semibold text-white hover:bg-indigo-700"
              >
                Sign In
              </button>
            )}
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-6xl px-4 py-6">
        {view === 'catalogue' && (
          <div className="space-y-6">
            {/* Search & Class Filter */}
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border bg-white p-4 shadow-sm">
              <div className="flex flex-wrap items-center gap-2">
                {boards.map((board) =>
                  board.classes.map((cls: any) => (
                    <button
                      key={cls.id}
                      onClick={() => setSelectedClassId(cls.id)}
                      className={`rounded-lg px-3.5 py-1.5 text-sm font-semibold ${
                        activeClass?.id === cls.id
                          ? 'bg-indigo-600 text-white'
                          : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                      }`}
                    >
                      {board.name} • {cls.name}
                    </button>
                  ))
                )}
              </div>

              <div className="relative w-full sm:w-72">
                <Search className="absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search chapters or bundles..."
                  className="w-full rounded-lg border border-slate-300 py-1.5 pl-9 pr-3 text-sm"
                />
              </div>
            </div>

            {/* Class Passes Banner */}
            {activeClass && (
              <div className="rounded-xl border border-indigo-200 bg-gradient-to-r from-indigo-50 to-white p-5">
                <div className="flex flex-wrap items-center justify-between gap-4">
                  <div>
                    <h2 className="text-lg font-bold text-indigo-950">
                      {activeClass.name} All-Subject Passes
                    </h2>
                    <p className="text-xs text-slate-600">
                      Unlock every subject & chapter in {activeClass.name}. Renewing extends from old expiry date.
                    </p>
                    {activeClass.hasClassPass && activeClass.passExpiresAt && (
                      <p className="mt-1 text-xs font-semibold text-emerald-700">
                        Active Pass until {new Date(activeClass.passExpiresAt).toLocaleDateString()} (buying again extends it)
                      </p>
                    )}
                  </div>

                  <div className="flex flex-wrap gap-2">
                    {activeClass.products.map((pass: any) => (
                      <div key={pass.id} className="flex items-center gap-2 rounded-lg border bg-white px-3 py-2 shadow-xs">
                        <div className="text-xs">
                          <p className="font-bold">{pass.type === 'MONTHLY_PASS' ? 'Monthly (30d)' : 'Annual (365d)'}</p>
                          <p className="text-indigo-700 font-semibold">{formatINR(pass.pricePaise)}</p>
                        </div>
                        <button
                          onClick={() => setDetailProductId(pass.id)}
                          className="rounded border px-2 py-1 text-xs hover:bg-slate-50"
                        >
                          Details
                        </button>
                        <button
                          onClick={() => addToCart(pass)}
                          className="rounded bg-indigo-600 px-2.5 py-1 text-xs font-semibold text-white hover:bg-indigo-700"
                        >
                          {cart.some((c) => c.id === pass.id) ? 'In Cart' : activeClass.hasClassPass ? 'Extend' : 'Add'}
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            )}

            {/* Subjects & Chapters */}
            {activeClass?.subjects.map((subject: any) => {
              const subjectPack = subject.products[0];
              return (
                <section key={subject.id} className="rounded-xl border bg-white p-5 shadow-sm">
                  <div className="mb-4 flex flex-wrap items-center justify-between gap-3 border-b pb-3">
                    <div>
                      <h3 className="text-lg font-bold">{subject.name}</h3>
                      <p className="text-xs text-slate-500">
                        {subject.chapters.length} chapters • Includes future chapters in Subject Pack
                      </p>
                    </div>

                    {subjectPack && (
                      <div className="flex items-center gap-2">
                        {subjectPack.owned ? (
                          <span className="flex items-center gap-1 rounded-lg bg-emerald-100 px-3 py-1.5 text-xs font-bold text-emerald-700">
                            <CheckCircle2 className="h-4 w-4" /> Subject Owned
                          </span>
                        ) : (
                          <>
                            <button
                              onClick={() => setDetailProductId(subjectPack.id)}
                              className="rounded-lg border px-3 py-1.5 text-xs font-semibold hover:bg-slate-50"
                            >
                              Pack Details
                            </button>
                            <button
                              onClick={() => addToCart(subjectPack)}
                              className="flex items-center gap-1.5 rounded-lg bg-slate-900 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-slate-800"
                            >
                              {subjectPack.upgradeCreditPaise > 0 && (
                                <Sparkles className="h-3.5 w-3.5 text-amber-400" />
                              )}
                              {subjectPack.upgradeCreditPaise > 0
                                ? `Upgrade Pack ${formatINR(subjectPack.effectivePricePaise)} (Credit -${formatINR(subjectPack.upgradeCreditPaise)})`
                                : `Buy Subject Pack ${formatINR(subjectPack.pricePaise)}`}
                            </button>
                          </>
                        )}
                      </div>
                    )}
                  </div>

                  <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                    {subject.chapters.map((ch: any) => {
                      const chProduct = ch.products[0];
                      const mat = ch.materials[0];
                      return (
                        <div
                          key={ch.id}
                          className="flex flex-col justify-between rounded-lg border bg-slate-50/70 p-3.5"
                        >
                          <div>
                            <div className="mb-1 flex items-center justify-between text-xs">
                              <span className="font-semibold text-slate-500">
                                Chapter {ch.chapterNumber}
                              </span>
                              {ch.isFree ? (
                                <span className="rounded-full bg-emerald-100 px-2 py-0.5 font-bold text-emerald-700">
                                  FREE SAMPLE
                                </span>
                              ) : ch.owned ? (
                                <span className="rounded-full bg-emerald-100 px-2 py-0.5 font-bold text-emerald-700">
                                  OWNED
                                </span>
                              ) : (
                                <span className="flex items-center gap-1 text-slate-500">
                                  <Lock className="h-3 w-3" /> Locked
                                </span>
                              )}
                            </div>
                            <h4 className="font-semibold text-slate-900">{ch.title}</h4>
                          </div>

                          <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t pt-2.5">
                            {mat && (
                              <button
                                onClick={() => {
                                  if (!user) {
                                    setShowAuth(true);
                                    return;
                                  }
                                  setReaderMaterial({ id: mat.id, title: `${ch.title} - PDF` });
                                }}
                                className="flex items-center gap-1 rounded border bg-white px-2.5 py-1 text-xs font-medium hover:bg-indigo-50"
                              >
                                <FileText className="h-3.5 w-3.5 text-indigo-600" />
                                {ch.owned || ch.isFree ? 'Read PDF' : 'Test Lock (403)'}
                              </button>
                            )}

                            {/* Overlapping rule: never offer chapter buy if subject pack or chapter is already owned */}
                            {!ch.isFree && !ch.owned && chProduct && (
                              <div className="flex items-center gap-1.5">
                                <button
                                  onClick={() => setDetailProductId(chProduct.id)}
                                  className="text-xs font-medium text-slate-600 underline"
                                >
                                  Info
                                </button>
                                <button
                                  onClick={() => addToCart(chProduct)}
                                  className="rounded bg-indigo-600 px-2.5 py-1 text-xs font-semibold text-white hover:bg-indigo-700"
                                >
                                  {cart.some((c) => c.id === chProduct.id)
                                    ? 'In Cart'
                                    : `Buy ${formatINR(chProduct.pricePaise)}`}
                                </button>
                              </div>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </section>
              );
            })}

            {/* Bundles Section */}
            {bundles.length > 0 && (
              <section className="rounded-xl border bg-white p-5 shadow-sm">
                <h3 className="mb-3 flex items-center gap-2 text-lg font-bold">
                  <Package className="h-5 w-5 text-indigo-600" /> Curated Bundles
                </h3>
                <div className="grid gap-3 md:grid-cols-2">
                  {bundles.map((b) => (
                    <div key={b.id} className="flex items-center justify-between rounded-lg border p-4">
                      <div>
                        <p className="font-bold">{b.title}</p>
                        <p className="text-xs text-slate-500">{b.description}</p>
                      </div>
                      <div className="flex items-center gap-2">
                        <button
                          onClick={() => setDetailProductId(b.id)}
                          className="rounded border px-2.5 py-1 text-xs"
                        >
                          Details
                        </button>
                        {b.owned ? (
                          <span className="rounded bg-emerald-100 px-2.5 py-1 text-xs font-bold text-emerald-700">
                            Owned
                          </span>
                        ) : (
                          <button
                            onClick={() => addToCart(b)}
                            className="rounded bg-indigo-600 px-3 py-1.5 text-xs font-semibold text-white"
                          >
                            {cart.some((c) => c.id === b.id) ? 'In Cart' : `Buy ${formatINR(b.pricePaise)}`}
                          </button>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              </section>
            )}
          </div>
        )}

        {view === 'library' && user && (
          <MyLibraryView
            onOpenMaterial={(id, title) => setReaderMaterial({ id, title })}
          />
        )}

        {view === 'orders' && user && <MyOrdersView />}

        {view === 'admin' && user?.role === 'ADMIN' && (
          <AdminPanel onCatalogueChanged={() => loadCatalogue(searchQuery)} />
        )}
      </main>

      {showAuth && (
        <AuthModal
          onClose={() => setShowAuth(false)}
          onAuthSuccess={(u) => {
            setUser(u);
            setShowAuth(false);
            loadCatalogue(searchQuery);
          }}
        />
      )}

      {showCart && (
        <CartDrawer
          user={user}
          items={cart}
          onRemoveItem={(id) => setCart((prev) => prev.filter((p) => p.id !== id))}
          onClearCart={() => setCart([])}
          onRequireAuth={() => {
            setShowCart(false);
            setShowAuth(true);
          }}
          onPaymentSuccess={() => {
            loadCatalogue(searchQuery);
          }}
          onClose={() => setShowCart(false)}
        />
      )}

      {detailProductId && (
        <ProductDetailModal
          productId={detailProductId}
          inCart={cart.some((c) => c.id === detailProductId)}
          onAddToCart={addToCart}
          onClose={() => setDetailProductId(null)}
        />
      )}

      {readerMaterial && (
        <PdfReaderModal
          materialId={readerMaterial.id}
          title={readerMaterial.title}
          onClose={() => setReaderMaterial(null)}
        />
      )}
    </div>
  );
}

export default App;
