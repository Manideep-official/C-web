import React from 'react';
import { AlertTriangle, LogOut } from 'lucide-react';

interface ConfirmDialogProps {
  isOpen: boolean;
  variant?: 'danger' | 'logout';
  title: string;
  message: string;
  confirmLabel: string;
  cancelLabel?: string;
  onConfirm: () => void;
  onCancel: () => void;
}

/**
 * Reusable confirmation reminder dialog for destructive or session-ending actions
 * such as deleting an uploaded post or logging out of C-web.
 */
export const ConfirmDialog: React.FC<ConfirmDialogProps> = ({
  isOpen,
  variant = 'danger',
  title,
  message,
  confirmLabel,
  cancelLabel = 'Cancel',
  onConfirm,
  onCancel,
}) => {
  if (!isOpen) return null;

  const isLogout = variant === 'logout';

  return (
    <div
      className="fixed inset-0 z-[95] flex items-center justify-center bg-black/50 p-4"
      onClick={onCancel}
    >
      <div
        role="alertdialog"
        aria-modal="true"
        className="bg-white rounded-2xl shadow-2xl w-full max-w-sm p-6 text-center animate-in zoom-in-95 duration-200 border border-zinc-200"
        onClick={(e) => e.stopPropagation()}
      >
        <div
          className={`w-12 h-12 rounded-full flex items-center justify-center mx-auto mb-4 ${
            isLogout ? 'bg-[#FFF4EC] text-[#EC691F]' : 'bg-red-50 text-red-600'
          }`}
        >
          {isLogout ? <LogOut size={22} /> : <AlertTriangle size={24} />}
        </div>
        <h3 className="text-lg font-bold text-zinc-900 mb-2">{title}</h3>
        <p className="text-sm text-zinc-500 leading-relaxed mb-6">{message}</p>
        <div className="flex gap-3">
          <button
            type="button"
            onClick={onCancel}
            className="flex-1 min-h-[44px] py-2.5 px-3 rounded-xl border border-zinc-200 text-sm font-bold text-zinc-600 hover:bg-zinc-50 transition-colors"
          >
            {cancelLabel}
          </button>
          <button
            type="button"
            onClick={onConfirm}
            className={`flex-1 min-h-[44px] py-2.5 px-3 rounded-xl text-white text-sm font-bold transition-colors shadow-sm ${
              isLogout
                ? 'bg-[#EC691F] hover:bg-[#D35814]'
                : 'bg-red-600 hover:bg-red-700'
            }`}
          >
            {confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
};
