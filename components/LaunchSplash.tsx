import React from 'react';

interface LaunchSplashProps {
  fadingOut?: boolean;
}

export const LaunchSplash: React.FC<LaunchSplashProps> = ({ fadingOut = false }) => {
  return (
    <div
      className={`fixed inset-0 z-[200] bg-white flex flex-col items-center justify-center px-6 pt-[var(--sat)] pb-[var(--sab)] transition-opacity duration-300 ${
        fadingOut ? 'opacity-0 pointer-events-none' : 'opacity-100'
      }`}
    >
      <div className="w-full max-w-xs flex flex-col items-center justify-center text-center">
        <div
          className="inline-flex items-center justify-center font-black tracking-tight app-logo select-none leading-none"
          style={{ fontSize: 'clamp(2.25rem, 10.5vw, 3.75rem)' }}
        >
          <span
            className="cweb-char inline-flex items-center justify-center w-[1.24em] h-[1.24em] rounded-[0.26em] bg-[#EC691F] text-white mr-[0.14em] shadow-md flex-shrink-0 leading-none"
            style={{ animationDelay: '0ms' }}
          >
            C
          </span>
          <span className="inline-flex items-center leading-none">
            <span className="cweb-dash inline-flex items-center justify-center text-zinc-400 mx-[0.04em] font-bold leading-none">
              -
            </span>
            <span className="cweb-char inline-flex items-center text-zinc-900 leading-none" style={{ animationDelay: '280ms' }}>
              w
            </span>
            <span className="cweb-char inline-flex items-center text-zinc-900 leading-none" style={{ animationDelay: '360ms' }}>
              e
            </span>
            <span className="cweb-char inline-flex items-center text-zinc-900 leading-none" style={{ animationDelay: '440ms' }}>
              b
            </span>
          </span>
        </div>

        <div className="w-[min(11rem,52vw)] h-1 rounded-full bg-zinc-100 overflow-hidden mt-4">
          <div className="cweb-sweep h-full w-full bg-[#EC691F] rounded-full" />
        </div>
      </div>
    </div>
  );
};
