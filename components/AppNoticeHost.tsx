import React, { useEffect, useState } from 'react';
import { AlertCircle, CheckCircle2, Info } from 'lucide-react';
import { NoticePayload, subscribeNotice, dismissNotice } from '../services/notify';

/**
 * Compact notification dialog rendered in React so Android WebView never falls
 * back to full-screen native JS alert dialogs.
 */
export const AppNoticeHost: React.FC = () => {
  const [notice, setNotice] = useState<NoticePayload | null>(null);

  useEffect(() => {
    return subscribeNotice(setNotice);
  }, []);

  useEffect(() => {
    if (!notice) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' || e.key === 'Enter') dismissNotice();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [notice]);

  if (!notice) return null;

  const isError = notice.tone === 'error';
  const isSuccess = notice.tone === 'success';
  const defaultTitle = isError ? 'Notice' : isSuccess ? 'Done' : 'Notice';

  return (
    <div
      className="fixed inset-0 z-[120] flex items-center justify-center bg-black/45 p-4"
      onClick={dismissNotice}
    >
      <div
        role="alertdialog"
        aria-modal="true"
        className="bg-white rounded-2xl shadow-2xl border border-zinc-200 w-full max-w-xs p-5 text-center animate-in zoom-in-95 duration-150"
        onClick={(e) => e.stopPropagation()}
      >
        <div
          className={`w-10 h-10 rounded-full flex items-center justify-center mx-auto mb-3 ${
            isError
              ? 'bg-red-50 text-red-600'
              : isSuccess
                ? 'bg-emerald-50 text-emerald-600'
                : 'bg-[#FFF4EC] text-[#EC691F]'
          }`}
        >
          {isError ? (
            <AlertCircle size={20} />
          ) : isSuccess ? (
            <CheckCircle2 size={20} />
          ) : (
            <Info size={20} />
          )}
        </div>
        <h3 className="text-sm font-extrabold text-zinc-900 mb-1">
          {notice.title || defaultTitle}
        </h3>
        <p className="text-xs sm:text-sm text-zinc-600 leading-relaxed mb-4 whitespace-pre-line break-words">
          {notice.message}
        </p>
        <button
          type="button"
          autoFocus
          onClick={dismissNotice}
          className="w-full min-h-[42px] py-2 rounded-xl bg-[#EC691F] hover:bg-[#D35814] text-white text-sm font-bold transition-colors"
        >
          OK
        </button>
      </div>
    </div>
  );
};
