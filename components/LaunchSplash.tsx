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
      <div className="flex flex-col items-center">
        <div className="flex items-baseline text-5xl sm:text-6xl font-black tracking-tight app-logo select-none">
          <span
            className="cweb-char inline-flex items-center justify-center w-14 h-14 sm:w-16 sm:h-16 rounded-2xl bg-[#EC691F] text-white mr-1.5 shadow-md"
            style={{ animationDelay: '0ms' }}
          >
            C
          </span>
          <span className="cweb-dash text-zinc-400 mx-0.5 font-bold">-</span>
          <span className="cweb-char text-zinc-900" style={{ animationDelay: '280ms' }}>
            w
          </span>
          <span className="cweb-char text-zinc-900" style={{ animationDelay: '360ms' }}>
            e
          </span>
          <span className="cweb-char text-zinc-900" style={{ animationDelay: '440ms' }}>
            b
          </span>
        </div>

        <div className="w-40 sm:w-48 h-1 rounded-full bg-zinc-100 overflow-hidden mt-4">
          <div className="cweb-sweep h-full w-full bg-[#EC691F] rounded-full" />
        </div>
      </div>
    </div>
  );
};
