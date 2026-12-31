import {
  UserPlus,
  LogIn,
  Image as ImageIcon,
  Play,
  CircleDot,
  MessageCircle,
  Users,
  Globe,
} from 'lucide-react';
import type { SiteConfig } from '../types/hash3';
import { BrandLogo } from './BrandLogo';

interface LandingPageProps {
  apkUrlOverride?: string;
  siteConfig?: SiteConfig;
  totalUsers?: number;
  proxyThreshold?: number;
  onOpenAuth: (mode: 'login' | 'register') => void;
}

const FEATURE_TILES = [
  {
    label: 'Photos',
    icon: ImageIcon,
    bg: 'bg-[#EFF6FF]',
    color: 'text-[#1877F2]',
  },
  {
    label: 'Videos',
    icon: Play,
    bg: 'bg-[#FDF2F8]',
    color: 'text-[#E11D48]',
  },
  {
    label: 'Stories',
    icon: CircleDot,
    bg: 'bg-[#FFF7ED]',
    color: 'text-[#EA580C]',
  },
  {
    label: 'Chat',
    icon: MessageCircle,
    bg: 'bg-[#ECFEFF]',
    color: 'text-[#0284C7]',
  },
  {
    label: 'Groups',
    icon: Users,
    bg: 'bg-[#F0FDF4]',
    color: 'text-[#0D9488]',
  },
];

export function LandingPage({
  siteConfig,
  onOpenAuth,
}: LandingPageProps) {
  const primary = siteConfig?.primary_color || '#1877F2';
  const heroSubtitle =
    siteConfig?.hero_subtitle &&
    !/monetiz|1,500|1500|wifi|facebook|tiktok/i.test(siteConfig.hero_subtitle)
      ? siteConfig.hero_subtitle
      : 'Connect and share photos, videos, stories, chat and groups with the people who matter most.';

  return (
    <div className="min-h-screen flex flex-col bg-gradient-to-b from-[#F4F8FF] via-[#FFFFFF] to-[#EBF3FF] text-[#0B1B3F] relative overflow-x-hidden">
      {/* Subtle airy blue wave accents */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute -top-24 -left-24 w-80 h-80 rounded-full bg-[#1877F2]/8 blur-3xl"
      />
      <div
        aria-hidden="true"
        className="pointer-events-none absolute top-40 -right-24 w-96 h-96 rounded-full bg-[#0EA5E9]/8 blur-3xl"
      />

      {/* Optional Admin Announcement Banner */}
      {siteConfig?.banner_enabled && siteConfig.banner_text && (
        <div
          className="relative z-20 px-4 py-2 text-center text-xs font-semibold text-white"
          style={{ backgroundColor: primary }}
        >
          {siteConfig.banner_text}
        </div>
      )}

      {/* Top Navigation Bar */}
      <header className="relative z-10 w-full">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-4">
          <div className="flex items-center gap-2.5 shrink-0">
            <BrandLogo size={36} />
            <div className="leading-none">
              <span className="block text-base font-extrabold tracking-tight text-[#0B1B3F]">
                Hash<span style={{ color: primary }}>3</span>
              </span>
              <span className="block text-[10px] font-bold tracking-[0.2em] text-[#1877F2] uppercase">
                Media
              </span>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <span className="hidden sm:inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-white/90 border border-[#E2E8F0] text-xs font-medium text-[#475569] shadow-sm">
              <Globe className="w-3.5 h-3.5 text-[#1877F2]" />
              English
            </span>
            <button
              type="button"
              onClick={() => onOpenAuth('login')}
              className="min-h-[38px] px-4 rounded-full bg-white/90 hover:bg-white border border-[#CBD5E1] text-xs font-semibold text-[#0B1B3F] shadow-sm transition-colors"
            >
              Login
            </button>
          </div>
        </div>
      </header>

      {/* Centered Hero Matching Reference Style */}
      <main className="relative z-10 flex-1 flex items-center justify-center px-4 sm:px-6 py-8 sm:py-12">
        <div className="w-full max-w-md mx-auto flex flex-col items-center text-center">
          {/* Unified Hash3 Media Icon + Lockup */}
          <div className="mb-3 drop-shadow-[0_14px_28px_rgba(24,119,242,0.22)]">
            <BrandLogo size={96} />
          </div>
          <div className="flex flex-col items-center mb-5">
            <p className="text-4xl sm:text-[42px] font-extrabold tracking-tight text-[#0B1B3F] leading-none">
              Hash<span style={{ color: primary }}>3</span>
            </p>
            <p className="mt-1 text-sm font-semibold tracking-[0.38em] text-[#0D62E8] pl-[0.38em]">
              MEDIA
            </p>
            <span
              aria-hidden="true"
              className="mt-2.5 h-1 w-20 rounded-full bg-gradient-to-r from-[#1877F2] to-[#10B981]"
            />
          </div>

          {/* Headline & Pure Social Description */}
          <h1 className="text-3xl sm:text-[34px] font-extrabold tracking-tight text-[#0B1B3F] leading-[1.15]">
            Welcome to
            <span className="block" style={{ color: primary }}>
              Hash3 Media
            </span>
          </h1>
          <p className="mt-3 text-[15px] text-[#475569] leading-relaxed max-w-[36ch]">
            {heroSubtitle}
          </p>

          {/* 5 Pastel Feature Icon Tiles */}
          <div className="mt-7 w-full grid grid-cols-5 gap-2 sm:gap-3">
            {FEATURE_TILES.map(({ label, icon: Icon, bg, color }) => (
              <div
                key={label}
                className="flex flex-col items-center gap-1.5"
              >
                <div
                  className={`w-full aspect-square max-w-[64px] rounded-2xl ${bg} border border-white shadow-[0_6px_18px_rgba(15,23,42,0.06)] flex items-center justify-center`}
                >
                  <Icon className={`w-6 h-6 ${color}`} />
                </div>
                <span className="text-[11px] font-semibold text-[#1E293B]">
                  {label}
                </span>
              </div>
            ))}
          </div>

          {/* Stacked Full-Width Action Buttons */}
          <div className="mt-8 w-full space-y-3">

            <button
              type="button"
              onClick={() => onOpenAuth('register')}
              className="w-full min-h-[60px] px-5 py-2.5 rounded-2xl text-white shadow-[0_10px_22px_rgba(24,119,242,0.28)] flex flex-col items-center justify-center transition-opacity hover:opacity-95"
              style={{
                background: `linear-gradient(135deg, ${primary} 0%, #0B52C7 100%)`,
              }}
            >
              <span className="inline-flex items-center gap-2 text-[15px] font-bold leading-tight">
                <UserPlus className="w-4 h-4 shrink-0" />
                Create Account
              </span>
              <span className="text-[11px] text-white/90 font-medium mt-0.5">
                Join Hash3 Media today
              </span>
            </button>

            <button
              type="button"
              onClick={() => onOpenAuth('login')}
              className="w-full min-h-[52px] px-5 py-2.5 rounded-2xl bg-white hover:bg-[#F8FAFC] border border-[#CBD5E1] text-[#0B1B3F] shadow-sm font-bold text-[15px] inline-flex items-center justify-center gap-2 transition-colors"
            >
              <LogIn className="w-4 h-4 text-[#0B1B3F]" />
              Login
            </button>
          </div>
        </div>
      </main>

      {/* Footer matching reference style with exact required copy */}
      <footer className="relative z-10 py-6 px-4 text-center space-y-1">
        <div className="inline-flex items-center justify-center gap-2 text-xs text-[#334155]">
          <BrandLogo size={20} />
          <span>
            Powered by <strong className="font-bold text-[#0B1B3F]">Hash3 Group Company.</strong>
          </span>
        </div>
        <p className="text-[11px] text-[#64748B]">
          &copy; {new Date().getFullYear()} Hash3 Media. All rights reserved.
        </p>
      </footer>
    </div>
  );
}
