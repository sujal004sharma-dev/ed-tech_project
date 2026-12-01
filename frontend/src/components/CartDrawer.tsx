import { useEffect, useState } from 'react';
import { X, Trash2, Tag, ShieldCheck, AlertCircle, Clock, CreditCard } from 'lucide-react';
import { apiFetch, formatINR, type CartQuote, type ProductSummary, type User } from '../lib/api';

interface Props {
  user: User | null;
  items: ProductSummary[];
  onRemoveItem: (productId: string) => void;
  onClearCart: () => void;
  onRequireAuth: () => void;
  onPaymentSuccess: () => void;
  onClose: () => void;
}

export function CartDrawer({
  user,
  items,
  onRemoveItem,
  onClearCart,
  onRequireAuth,
  onPaymentSuccess,
  onClose,
}: Props) {
  const [couponInput, setCouponInput] = useState('');
  const [appliedCoupon, setAppliedCoupon] = useState<string>('');
  const [quote, setQuote] = useState<CartQuote | null>(null);
  const [quoteError, setQuoteError] = useState<string | null>(null);
  const [checkoutState, setCheckoutState] = useState<
    'idle' | 'processing' | 'pending_upi' | 'failed' | 'paid'
  >('idle');
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [pendingOrderId, setPendingOrderId] = useState<string | null>(null);

  useEffect(() => {
    if (!user || items.length === 0) {
      setQuote(null);
      setQuoteError(null);
      return;
    }

    let cancelled = false;
    setQuoteError(null);
    apiFetch<{ quote: CartQuote }>('/api/catalogue/quote', {
      method: 'POST',
      body: JSON.stringify({
        productIds: items.map((i) => i.id),
        couponCode: appliedCoupon || undefined,
      }),
    })
      .then((res) => {
        if (!cancelled) setQuote(res.quote);
      })
      .catch((err: any) => {
        if (!cancelled) {
          setQuote(null);
          setQuoteError(err.message);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [user, items, appliedCoupon]);

  // Poll order status when in Pending UPI state (settled via Razorpay webhook)
  useEffect(() => {
    if (checkoutState !== 'pending_upi' || !pendingOrderId) return;

    const timer = setInterval(async () => {
      try {
        const res = await apiFetch<{ order: { status: string } }>(
          `/api/orders/${pendingOrderId}/status`
        );
        if (res.order.status === 'PAID') {
          setCheckoutState('paid');
          setStatusMessage('Payment confirmed via webhook! Access unlocked.');
          onClearCart();
          onPaymentSuccess();
        } else if (res.order.status === 'FAILED') {
          setCheckoutState('failed');
          setStatusMessage('UPI payment failed or timed out. You can retry safely.');
        }
      } catch {
        // Keep polling while waiting
      }
    }, 3000);

    return () => clearInterval(timer);
  }, [checkoutState, pendingOrderId, onClearCart, onPaymentSuccess]);

  async function handleCheckout() {
    if (!user) {
      onRequireAuth();
      return;
    }
    setCheckoutState('processing');
    setStatusMessage(null);

    try {
      const checkout = await apiFetch<{
        freeOrder: boolean;
        orderId: string;
        razorpayOrderId?: string;
        amountPaise?: number;
        currency?: string;
        keyId?: string;
      }>('/api/orders/checkout', {
        method: 'POST',
        body: JSON.stringify({
          productIds: items.map((i) => i.id),
          couponCode: appliedCoupon || undefined,
        }),
      });

      if (checkout.freeOrder) {
        setCheckoutState('paid');
        setStatusMessage('Order completed with 100% credit/coupon! Access unlocked.');
        onClearCart();
        onPaymentSuccess();
        return;
      }

      const RazorpayCtor = (window as any).Razorpay;
      if (!RazorpayCtor) {
        throw new Error('Razorpay Checkout SDK did not load. Check internet connection.');
      }

      setPendingOrderId(checkout.orderId);

      const rzp = new RazorpayCtor({
        key: checkout.keyId,
        amount: checkout.amountPaise,
        currency: checkout.currency ?? 'INR',
        name: 'EdTech Study Platform',
        description: items.map((i) => i.title).join(', ').slice(0, 200),
        order_id: checkout.razorpayOrderId,
        prefill: {
          name: user.name,
          email: user.email ?? undefined,
          contact: user.phone ?? undefined,
        },
        theme: { color: '#4f46e5' },
        handler: async (response: {
          razorpay_order_id: string;
          razorpay_payment_id: string;
          razorpay_signature: string;
        }) => {
          try {
            await apiFetch('/api/orders/verify', {
              method: 'POST',
              body: JSON.stringify(response),
            });
            setCheckoutState('paid');
            setStatusMessage('Payment verified by server! Study material unlocked.');
            onClearCart();
            onPaymentSuccess();
          } catch (err: any) {
            setCheckoutState('failed');
            setStatusMessage(`Verification failed: ${err.message}`);
          }
        },
        modal: {
          ondismiss: async () => {
            // Check if webhook settled or keep pending/cancelled
            const res = await apiFetch<{ order: { status: string } }>(
              `/api/orders/${checkout.orderId}/status`
            ).catch(() => null);

            if (res?.order.status === 'PAID') {
              setCheckoutState('paid');
              onClearCart();
              onPaymentSuccess();
            } else if (res?.order.status !== 'FAILED') {
              await apiFetch(`/api/orders/${checkout.orderId}/pending`, { method: 'POST' }).catch(
                () => {}
              );
              setCheckoutState('pending_upi');
              setStatusMessage(
                'Waiting for payment confirmation (if you initiated UPI collect, it settles via webhook automatically). Or click Retry.'
              );
            }
          },
        },
      });

      rzp.on('payment.failed', async (resp: any) => {
        await apiFetch(`/api/orders/${checkout.orderId}/fail`, {
          method: 'POST',
          body: JSON.stringify({
            paymentId: resp?.error?.metadata?.payment_id,
            code: resp?.error?.code,
            description: resp?.error?.description,
          }),
        }).catch(() => {});
        setCheckoutState('failed');
        setStatusMessage(
          resp?.error?.description || 'Payment failed. No access granted — you can retry.'
        );
      });

      rzp.open();
    } catch (err: any) {
      setCheckoutState('failed');
      setStatusMessage(err.message);
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-black/50">
      <div className="flex h-full w-full max-w-md flex-col bg-white shadow-2xl">
        <div className="flex items-center justify-between border-b px-5 py-4">
          <h2 className="text-lg font-bold">Your Cart ({items.length})</h2>
          <button onClick={onClose} className="rounded p-1 hover:bg-slate-100">
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="flex-1 space-y-4 overflow-y-auto p-5">
          {items.length === 0 && checkoutState !== 'paid' && (
            <p className="py-12 text-center text-sm text-slate-500">
              Your cart is empty. Browse chapters, subject packs, or passes to add items.
            </p>
          )}

          {items.map((item) => (
            <div key={item.id} className="flex items-start justify-between rounded-lg border p-3">
              <div>
                <p className="text-sm font-semibold">{item.title}</p>
                <p className="text-xs text-slate-500">
                  {item.type.replace('_', ' ')} • {item.accessDays ? `${item.accessDays} Days` : 'Lifetime'}
                </p>
                <p className="mt-1 text-sm font-bold text-indigo-700">
                  {formatINR(item.effectivePricePaise ?? item.pricePaise)}
                </p>
              </div>
              <button
                onClick={() => onRemoveItem(item.id)}
                className="rounded p-1.5 text-slate-400 hover:bg-red-50 hover:text-red-600"
              >
                <Trash2 className="h-4 w-4" />
              </button>
            </div>
          ))}

          {items.length > 0 && user && (
            <div className="space-y-2 rounded-lg bg-slate-50 p-3">
              <label className="flex items-center gap-1.5 text-xs font-semibold text-slate-700">
                <Tag className="h-3.5 w-3.5" /> Apply Coupon (Try SAVE20 or FLAT50)
              </label>
              <div className="flex gap-2">
                <input
                  type="text"
                  value={couponInput}
                  onChange={(e) => setCouponInput(e.target.value.toUpperCase())}
                  placeholder="Enter coupon code"
                  className="flex-1 rounded-lg border bg-white px-3 py-1.5 text-sm uppercase"
                />
                <button
                  type="button"
                  onClick={() => setAppliedCoupon(couponInput.trim())}
                  className="rounded-lg bg-slate-800 px-3 py-1.5 text-xs font-semibold text-white hover:bg-slate-900"
                >
                  Apply
                </button>
                {appliedCoupon && (
                  <button
                    type="button"
                    onClick={() => {
                      setAppliedCoupon('');
                      setCouponInput('');
                    }}
                    className="rounded-lg border px-2.5 py-1.5 text-xs hover:bg-white"
                  >
                    Clear
                  </button>
                )}
              </div>
            </div>
          )}

          {quoteError && (
            <div className="flex items-start gap-2 rounded-lg bg-red-50 p-3 text-xs text-red-700">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{quoteError}</span>
            </div>
          )}

          {quote && (
            <div className="space-y-1.5 rounded-lg border bg-slate-50 p-4 text-sm">
              <div className="flex justify-between text-slate-600">
                <span>Subtotal (incl. GST)</span>
                <span>{formatINR(quote.subtotalPaise)}</span>
              </div>
              {quote.upgradeCreditPaise > 0 && (
                <div className="flex justify-between text-emerald-700">
                  <span>Upgrade Credit (owned chapters)</span>
                  <span>-{formatINR(quote.upgradeCreditPaise)}</span>
                </div>
              )}
              {quote.couponDiscountPaise > 0 && (
                <div className="flex justify-between text-emerald-700">
                  <span>Coupon ({quote.couponCode})</span>
                  <span>-{formatINR(quote.couponDiscountPaise)}</span>
                </div>
              )}
              <div className="my-2 border-t pt-2 text-xs text-slate-500">
                <div className="flex justify-between">
                  <span>Taxable Base Amount</span>
                  <span>{formatINR(quote.taxablePaise)}</span>
                </div>
                <div className="flex justify-between">
                  <span>CGST (9%) + SGST (9%)</span>
                  <span>{formatINR(quote.gstPaise)}</span>
                </div>
              </div>
              <div className="flex justify-between border-t pt-2 text-base font-bold text-slate-900">
                <span>Total Payable</span>
                <span>{formatINR(quote.totalPaise)}</span>
              </div>
            </div>
          )}

          {checkoutState === 'pending_upi' && (
            <div className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-xs text-amber-900">
              <div className="mb-1 flex items-center gap-1.5 font-semibold">
                <Clock className="h-4 w-4 animate-pulse" /> Waiting for UPI Payment...
              </div>
              <p>{statusMessage}</p>
            </div>
          )}

          {checkoutState === 'failed' && statusMessage && (
            <div className="rounded-lg border border-red-300 bg-red-50 p-3 text-xs text-red-800">
              <div className="mb-1 flex items-center gap-1.5 font-semibold">
                <AlertCircle className="h-4 w-4" /> Payment Failed
              </div>
              <p>{statusMessage}</p>
            </div>
          )}

          {checkoutState === 'paid' && statusMessage && (
            <div className="rounded-lg border border-emerald-300 bg-emerald-50 p-3 text-xs text-emerald-900">
              <div className="mb-1 flex items-center gap-1.5 font-semibold">
                <ShieldCheck className="h-4 w-4" /> Success!
              </div>
              <p>{statusMessage}</p>
            </div>
          )}
        </div>

        {items.length > 0 && (
          <div className="border-t p-5">
            {!user ? (
              <button
                onClick={onRequireAuth}
                className="w-full rounded-lg bg-indigo-600 py-2.5 text-sm font-semibold text-white hover:bg-indigo-700"
              >
                Sign In to Checkout
              </button>
            ) : (
              <button
                disabled={checkoutState === 'processing' || Boolean(quoteError) || !quote}
                onClick={handleCheckout}
                className="flex w-full items-center justify-center gap-2 rounded-lg bg-indigo-600 py-2.5 text-sm font-semibold text-white hover:bg-indigo-700 disabled:opacity-50"
              >
                <CreditCard className="h-4 w-4" />
                {checkoutState === 'processing'
                  ? 'Opening Razorpay...'
                  : checkoutState === 'failed' || checkoutState === 'pending_upi'
                    ? `Retry Payment (${quote ? formatINR(quote.totalPaise) : ''})`
                    : `Pay ${quote ? formatINR(quote.totalPaise) : ''} via Razorpay`}
              </button>
            )}
            <p className="mt-2 text-center text-[11px] text-slate-400">
              Test Mode UPI: <code>success@razorpay</code> or <code>failure@razorpay</code>
            </p>
          </div>
        )}
      </div>
    </div>
  );
}
