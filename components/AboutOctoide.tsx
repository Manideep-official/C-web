import React from 'react';
import { X, Mail, Phone, Globe, ExternalLink } from 'lucide-react';

export const OCTOIDE_INFO = {
  name: 'Octoide Solutions',
  website: 'https://www.octoide.in',
  email: 'octoidesolutions@gmail.com',
  phones: ['9642704267', '8341012221'],
  copyright: '© 2026 Octoide Solutions. All rights reserved.',
};

interface AboutOctoideModalProps {
  isOpen: boolean;
  onClose: () => void;
}

export const AboutOctoideModal: React.FC<AboutOctoideModalProps> = ({ isOpen, onClose }) => {
  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-[85] flex items-end sm:items-center justify-center bg-black/55 p-0 sm:p-4">
      <div className="bg-white rounded-t-3xl sm:rounded-3xl shadow-2xl w-full max-w-md max-h-[90vh] flex flex-col overflow-hidden animate-in zoom-in-95 duration-200">
        <div className="px-5 py-4 bg-[#EC691F] text-white flex items-center justify-between flex-shrink-0">
          <h3 className="font-extrabold text-lg">About</h3>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-full hover:bg-white/15 text-white"
            aria-label="Close About"
          >
            <X size={20} />
          </button>
        </div>

        <div className="p-5 pb-[calc(1.25rem+var(--sab))] space-y-4 overflow-y-auto">
          {/* Octoide Brand Logo Card */}
          <div className="bg-zinc-950 rounded-2xl p-6 flex flex-col items-center justify-center border border-zinc-800">
            <img
              src="/octoide-logo.png"
              alt="Octoide Solutions"
              className="h-16 w-auto object-contain"
            />
          </div>

          {/* Contact Information */}
          <div className="space-y-2.5">
            <h4 className="text-xs font-extrabold uppercase tracking-wider text-zinc-500">
              Contact Information
            </h4>

            <a
              href={`mailto:${OCTOIDE_INFO.email}`}
              className="flex items-center justify-between p-3.5 rounded-xl bg-zinc-50 border border-zinc-200 hover:border-[#EC691F] hover:bg-[#FFF9F5] transition-colors"
            >
              <span className="flex items-center gap-2.5 text-xs sm:text-sm font-semibold text-zinc-800 min-w-0">
                <Mail size={16} className="text-[#EC691F] flex-shrink-0" />
                <span className="truncate">{OCTOIDE_INFO.email}</span>
              </span>
              <ExternalLink size={14} className="text-zinc-400 flex-shrink-0" />
            </a>

            <div className="grid grid-cols-2 gap-2">
              {OCTOIDE_INFO.phones.map((num) => (
                <a
                  key={num}
                  href={`tel:${num}`}
                  className="flex items-center justify-center gap-2 p-3 rounded-xl bg-zinc-50 border border-zinc-200 hover:border-[#EC691F] hover:bg-[#FFF9F5] text-xs sm:text-sm font-bold text-zinc-800 transition-colors"
                >
                  <Phone size={15} className="text-[#EC691F] flex-shrink-0" />
                  <span>{num}</span>
                </a>
              ))}
            </div>

            <a
              href={OCTOIDE_INFO.website}
              target="_blank"
              rel="noreferrer"
              className="flex items-center justify-between p-3.5 rounded-xl bg-[#FFF4EC] border border-[#FAD4BD] text-[#B8490D] hover:bg-[#FFE8D6] transition-colors text-xs sm:text-sm font-bold"
            >
              <span className="flex items-center gap-2">
                <Globe size={16} className="text-[#EC691F]" /> www.octoide.in
              </span>
              <ExternalLink size={14} />
            </a>
          </div>

          <p className="text-center text-[11px] text-zinc-400 pt-2 border-t border-zinc-100">
            {OCTOIDE_INFO.copyright}
          </p>
        </div>
      </div>
    </div>
  );
};

export const AboutOctoideInlineCard: React.FC<{ onOpenModal?: () => void }> = ({ onOpenModal }) => (
  <div className="rounded-2xl bg-zinc-950 text-white p-4 border border-zinc-800 space-y-3">
    <div className="flex items-center justify-between gap-3">
      <img src="/octoide-logo.png" alt="Octoide Solutions" className="h-10 w-auto object-contain" />
      {onOpenModal && (
        <button
          type="button"
          onClick={onOpenModal}
          className="px-2.5 py-1 rounded-lg bg-[#EC691F] hover:bg-[#D35814] text-white text-[11px] font-bold flex-shrink-0"
        >
          Contact
        </button>
      )}
    </div>
    <div className="space-y-1.5 text-xs">
      <a
        href={`mailto:${OCTOIDE_INFO.email}`}
        className="flex items-center gap-2 text-zinc-200 hover:text-[#EC691F]"
      >
        <Mail size={13} className="text-[#EC691F]" /> {OCTOIDE_INFO.email}
      </a>
      <div className="flex flex-wrap gap-3">
        {OCTOIDE_INFO.phones.map((num) => (
          <a
            key={num}
            href={`tel:${num}`}
            className="flex items-center gap-1.5 text-zinc-200 hover:text-[#EC691F]"
          >
            <Phone size={13} className="text-[#EC691F]" /> {num}
          </a>
        ))}
        <a
          href={OCTOIDE_INFO.website}
          target="_blank"
          rel="noreferrer"
          className="flex items-center gap-1.5 text-[#EC691F] font-semibold"
        >
          <Globe size={13} /> www.octoide.in
        </a>
      </div>
    </div>
  </div>
);
