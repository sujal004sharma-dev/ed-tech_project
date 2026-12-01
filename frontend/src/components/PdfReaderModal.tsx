import { useEffect, useState } from 'react';
import { X, ShieldAlert } from 'lucide-react';

interface Props {
  materialId: string;
  title: string;
  onClose: () => void;
}

export function PdfReaderModal({ materialId, title, onClose }: Props) {
  const [blobUrl, setBlobUrl] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let activeUrl: string | null = null;
    let cancelled = false;

    async function loadPdf() {
      setLoading(true);
      setError(null);
      try {
        const res = await fetch(`/api/materials/${materialId}/file`, {
          credentials: 'include',
        });
        if (!res.ok) {
          const data = await res.json().catch(() => ({}));
          throw new Error(data.error || `Access refused (${res.status})`);
        }
        const blob = await res.blob();
        activeUrl = URL.createObjectURL(blob);
        if (!cancelled) setBlobUrl(activeUrl);
      } catch (err: any) {
        if (!cancelled) setError(err.message);
      } finally {
        if (!cancelled) setLoading(false);
      }
    }

    loadPdf();
    return () => {
      cancelled = true;
      if (activeUrl) URL.revokeObjectURL(activeUrl);
    };
  }, [materialId]);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4">
      <div className="flex h-[88vh] w-full max-w-4xl flex-col overflow-hidden rounded-xl bg-white shadow-2xl">
        <div className="flex items-center justify-between border-b px-5 py-3">
          <h3 className="font-semibold text-slate-800">{title}</h3>
          <button onClick={onClose} className="rounded p-1 hover:bg-slate-100">
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="flex-1 bg-slate-100">
          {loading && (
            <div className="flex h-full items-center justify-center text-sm text-slate-600">
              Loading protected study notes from server...
            </div>
          )}
          {error && (
            <div className="flex h-full flex-col items-center justify-center gap-2 p-6 text-center">
              <ShieldAlert className="h-10 w-10 text-red-500" />
              <p className="font-semibold text-red-700">{error}</p>
              <p className="text-xs text-slate-500">
                Server enforced access control (401/403). Purchase this chapter, subject pack, or class pass to unlock.
              </p>
            </div>
          )}
          {blobUrl && !error && (
            <iframe src={blobUrl} title={title} className="h-full w-full border-0" />
          )}
        </div>
      </div>
    </div>
  );
}
