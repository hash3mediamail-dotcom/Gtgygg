import { useEffect, useMemo, useState, type FormEvent } from 'react';
import {
  Lock,
  CheckCircle2,
  Megaphone,
  HeartHandshake,
  CreditCard,
  Wallet,
  Globe,
  Copy,
  ExternalLink,
  ShieldCheck,
  TrendingUp,
  TrendingDown,
  Eye,
  Heart,
  MessageCircle,
  Users,
  ArrowUpRight,
  X,
  ChevronRight,
  Coins,
} from 'lucide-react';
import { apiFetch } from '../lib/api';
import { isNativeAndroidApp } from '../lib/platform';
import type {
  EarningsCalculation,
  LedgerEntry,
  MarketPoint,
  MonetizationMode,
  PaymentAvailability,
  PayoutMethod,
  PayoutMethodType,
  Profile,
  WithdrawalRequest,
} from '../types/hash3';

interface MonetizationViewProps {
  user: Profile;
  apkUrlOverride?: string;
  paymentAvailability?: PaymentAvailability;
  onUserUpdated: (user: Profile) => void;
  onNotify: (msg: string) => void;
}

interface CryptoCheckoutInfo {
  wallet_address: string;
  network: 'solana' | 'usdt_trc20' | 'ethereum';
  amount_usd: number;
  reference: string;
}

type PaymentCategory = 'atm' | 'paypal' | 'crypto';

interface InjectedProvider {
  isPhantom?: boolean;
  connect?: () => Promise<{ publicKey?: { toString: () => string } }>;
  request?: (args: { method: string; params?: unknown[] }) => Promise<unknown>;
}

function networkLabel(network: 'solana' | 'usdt_trc20' | 'ethereum') {
  if (network === 'solana') return 'Solana (SOL / USDC)';
  if (network === 'usdt_trc20') return 'TRON (USDT TRC-20)';
  return 'Ethereum (ETH / USDT)';
}

function MarketStructureChart({
  series,
  trendPct,
  totalViews,
  totalLikes,
  totalComments,
}: {
  series: MarketPoint[];
  trendPct: number;
  totalViews: number;
  totalLikes: number;
  totalComments: number;
}) {
  const [activeIdx, setActiveIdx] = useState<number | null>(null);

  const chart = useMemo(() => {
    if (!series.length) return null;
    const width = 620;
    const height = 220;
    const padLeft = 44;
    const padRight = 18;
    const padTop = 18;
    const padBottom = 30;
    const innerW = width - padLeft - padRight;
    const innerH = height - padTop - padBottom;

    const maxVal = Math.max(10, ...series.map((p) => p.high));
    const minVal = Math.min(0, ...series.map((p) => p.low));
    const range = Math.max(1, maxVal - minVal);
    const y = (v: number) => padTop + innerH - ((v - minVal) / range) * innerH;
    const step = innerW / Math.max(1, series.length);
    const candleW = Math.min(26, Math.max(8, step * 0.52));

    const points = series.map((p, i) => {
      const cx = padLeft + step * i + step / 2;
      return { ...p, cx, yOpen: y(p.open), yClose: y(p.close), yHigh: y(p.high), yLow: y(p.low) };
    });

    const linePath = points
      .map((pt, i) => `${i === 0 ? 'M' : 'L'} ${pt.cx.toFixed(1)} ${pt.yClose.toFixed(1)}`)
      .join(' ');

    const gridTicks = [0, 0.25, 0.5, 0.75, 1].map((t) => {
      const val = Math.round(minVal + range * t);
      return { val, y: y(val) };
    });

    const highest = Math.max(...series.map((p) => p.high));
    const lowest = Math.min(...series.map((p) => p.low));
    const lastClose = series[series.length - 1].close;

    return { width, height, padLeft, padRight, padTop, innerH, candleW, points, linePath, gridTicks, highest, lowest, lastClose };
  }, [series]);

  const isUp = trendPct >= 0;
  const focused =
    chart && activeIdx !== null && chart.points[activeIdx]
      ? chart.points[activeIdx]
      : chart
      ? chart.points[chart.points.length - 1]
      : null;

  return (
    <section className="rounded-2xl bg-[#0B1220] border border-[#1E293B] text-white p-5 space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="text-[11px] uppercase tracking-wider text-[#94A3B8] font-semibold">
            Market Structure · Engagement Index
          </p>
          <div className="flex items-center gap-2.5 mt-1">
            <span className="text-2xl font-bold font-mono tabular-nums">
              {chart ? chart.lastClose.toLocaleString() : '0'}
            </span>
            <span
              className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-xs font-bold font-mono tabular-nums ${
                isUp ? 'bg-[#16A34A]/20 text-[#4ADE80]' : 'bg-[#DC2626]/20 text-[#F87171]'
              }`}
            >
              {isUp ? <TrendingUp className="w-3.5 h-3.5" /> : <TrendingDown className="w-3.5 h-3.5" />}
              {isUp ? '+' : ''}
              {trendPct.toFixed(1)}% {isUp ? 'UP' : 'DOWN'}
            </span>
          </div>
        </div>

        <div className="flex items-center gap-3 text-[11px] font-mono tabular-nums text-[#CBD5E1]">
          <span>
            H: <strong className="text-white">{chart ? chart.highest.toLocaleString() : '0'}</strong>
          </span>
          <span>
            L: <strong className="text-white">{chart ? chart.lowest.toLocaleString() : '0'}</strong>
          </span>
          <span className="hidden sm:inline">
            V: <strong className="text-white">{totalViews.toLocaleString()}</strong>
          </span>
        </div>
      </div>

      {!chart ? (
        <div className="rounded-xl border border-dashed border-[#334155] bg-[#0F172A] py-12 px-4 text-center space-y-1">
          <p className="text-sm font-semibold text-white">No market structure data yet</p>
          <p className="text-xs text-[#94A3B8]">
            Publish your first photo, video, or Reel to track upward and downward engagement candles.
          </p>
        </div>
      ) : (
        <div className="space-y-3">
          <div className="w-full overflow-x-auto">
            <svg
              viewBox={`0 0 ${chart.width} ${chart.height}`}
              className="w-full min-w-[340px] h-auto select-none"
              role="img"
              aria-label="Creator engagement market structure candlestick chart"
            >
              {chart.gridTicks.map((t) => (
                <g key={t.val}>
                  <line
                    x1={chart.padLeft}
                    x2={chart.width - chart.padRight}
                    y1={t.y}
                    y2={t.y}
                    stroke="#1E293B"
                    strokeDasharray="4 4"
                    strokeWidth={1}
                  />
                  <text
                    x={chart.padLeft - 6}
                    y={t.y + 3}
                    textAnchor="end"
                    fontSize={10}
                    fill="#64748B"
                    className="font-mono"
                  >
                    {t.val}
                  </text>
                </g>
              ))}

              {/* Trend structure path */}
              {chart.points.length > 1 && (
                <path
                  d={chart.linePath}
                  fill="none"
                  stroke={isUp ? '#22C55E' : '#EF4444'}
                  strokeOpacity={0.45}
                  strokeWidth={1.75}
                />
              )}

              {/* Candlesticks */}
              {chart.points.map((pt, idx) => {
                const green = pt.direction === 'up';
                const color = green ? '#22C55E' : '#EF4444';
                const bodyTop = Math.min(pt.yOpen, pt.yClose);
                const bodyH = Math.max(4, Math.abs(pt.yClose - pt.yOpen));
                const isSelected = activeIdx === idx;
                return (
                  <g
                    key={pt.id}
                    className="cursor-pointer"
                    onMouseEnter={() => setActiveIdx(idx)}
                    onClick={() => setActiveIdx(idx)}
                  >
                    {isSelected && (
                      <rect
                        x={pt.cx - chart.candleW / 2 - 4}
                        y={chart.padTop}
                        width={chart.candleW + 8}
                        height={chart.innerH}
                        fill="#FFFFFF"
                        fillOpacity={0.05}
                        rx={4}
                      />
                    )}
                    <line
                      x1={pt.cx}
                      x2={pt.cx}
                      y1={pt.yHigh}
                      y2={pt.yLow}
                      stroke={color}
                      strokeWidth={1.8}
                    />
                    <rect
                      x={pt.cx - chart.candleW / 2}
                      y={bodyTop}
                      width={chart.candleW}
                      height={bodyH}
                      rx={2}
                      fill={color}
                    />
                    <text
                      x={pt.cx}
                      y={chart.height - 10}
                      textAnchor="middle"
                      fontSize={9}
                      fill={isSelected ? '#FFFFFF' : '#64748B'}
                      className="font-mono"
                    >
                      {pt.label}
                    </text>
                  </g>
                );
              })}
            </svg>
          </div>

          {focused && (
            <div className="grid grid-cols-4 gap-2 rounded-xl bg-[#111C31] border border-[#1E293B] p-3 text-center">
              <div>
                <p className="text-[10px] text-[#94A3B8] uppercase">Viewers</p>
                <p className="text-sm font-bold font-mono tabular-nums text-white mt-0.5">
                  {focused.views.toLocaleString()}
                </p>
              </div>
              <div>
                <p className="text-[10px] text-[#94A3B8] uppercase">Likers</p>
                <p className="text-sm font-bold font-mono tabular-nums text-white mt-0.5">
                  {focused.likes.toLocaleString()}
                </p>
              </div>
              <div>
                <p className="text-[10px] text-[#94A3B8] uppercase">Comments</p>
                <p className="text-sm font-bold font-mono tabular-nums text-white mt-0.5">
                  {focused.comments.toLocaleString()}
                </p>
              </div>
              <div>
                <p className="text-[10px] text-[#94A3B8] uppercase">Trend</p>
                <p
                  className={`text-sm font-bold font-mono mt-0.5 ${
                    focused.direction === 'up' ? 'text-[#4ADE80]' : 'text-[#F87171]'
                  }`}
                >
                  {focused.direction === 'up' ? '▲ UP' : '▼ DOWN'}
                </p>
              </div>
            </div>
          )}
        </div>
      )}

      <div className="flex items-center justify-between text-[11px] text-[#94A3B8] pt-1 border-t border-[#1E293B]">
        <span className="inline-flex items-center gap-1.5">
          <span className="w-2.5 h-2.5 rounded-xs bg-[#22C55E]" /> Bullish (Rising Engagement)
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="w-2.5 h-2.5 rounded-xs bg-[#EF4444]" /> Bearish (Lower Dip)
        </span>
        <span className="hidden sm:inline font-mono tabular-nums">
          Total: {totalLikes.toLocaleString()} likes · {totalComments.toLocaleString()} comments
        </span>
      </div>
    </section>
  );
}

export function MonetizationView({
  user,
  paymentAvailability,
  onUserUpdated,
  onNotify,
}: MonetizationViewProps) {
  const isNative = isNativeAndroidApp();
  const [available, setAvailable] = useState<boolean>(
    Boolean(paymentAvailability?.monetization_enabled)
  );
  const [availability, setAvailability] = useState<PaymentAvailability | undefined>(
    paymentAvailability
  );
  const [earnings, setEarnings] = useState<EarningsCalculation | null>(null);
  const [loading, setLoading] = useState(true);
  const [ledger, setLedger] = useState<LedgerEntry[]>([]);
  const [payoutMethods, setPayoutMethods] = useState<PayoutMethod[]>([]);
  const [withdrawals, setWithdrawals] = useState<WithdrawalRequest[]>([]);

  // Verification checkout flow state
  const [showCheckout, setShowCheckout] = useState(false);
  const [payCategory, setPayCategory] = useState<PaymentCategory>('atm');
  const [currency, setCurrency] = useState<'USD' | 'NGN'>('USD');
  const [payBusy, setPayBusy] = useState<string | null>(null);
  const [cryptoInfo, setCryptoInfo] = useState<CryptoCheckoutInfo | null>(null);
  const [connectedWallet, setConnectedWallet] = useState<string>('');
  const [cryptoTxHash, setCryptoTxHash] = useState('');
  const [cryptoSubmitBusy, setCryptoSubmitBusy] = useState(false);

  // Withdrawal drawer state
  const [showWithdrawModal, setShowWithdrawModal] = useState(false);
  const [wMethod, setWMethod] = useState<PayoutMethodType>('bank_card');
  const [wDest, setWDest] = useState('');
  const [wAmount, setWAmount] = useState('150');
  const [wBusy, setWBusy] = useState(false);

  const [modeBusy, setModeBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (paymentAvailability) {
      setAvailability(paymentAvailability);
      setAvailable(Boolean(paymentAvailability.monetization_enabled));
    }
  }, [paymentAvailability]);

  async function loadMonetization() {
    try {
      const res = await apiFetch<{
        available?: boolean;
        payment_availability?: PaymentAvailability;
        earnings: EarningsCalculation | null;
        ledger: LedgerEntry[];
        payout_methods: PayoutMethod[];
        withdrawals: WithdrawalRequest[];
      }>(`/api/monetization?native=${isNative ? '1' : '0'}`);
      const isOpen = Boolean(res.available ?? res.payment_availability?.monetization_enabled);
      setAvailable(isOpen);
      if (res.payment_availability) setAvailability(res.payment_availability);
      setEarnings(res.earnings);
      setLedger(res.ledger || []);
      setPayoutMethods(res.payout_methods || []);
      setWithdrawals(res.withdrawals || []);
      if (res.payout_methods?.[0]) {
        setWMethod(res.payout_methods[0].method_type);
        setWDest(res.payout_methods[0].label);
      }
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadMonetization().catch(() => setLoading(false));
  }, [
    user.id,
    user.professional_mode,
    user.is_verified,
    user.monetization_mode,
    paymentAvailability?.monetization_enabled,
    paymentAvailability?.engagement_verification_enabled,
  ]);

  async function chooseMonetizationMode(mode: MonetizationMode) {
    setError('');
    setModeBusy(true);
    try {
      const res = await apiFetch<{ user: Profile }>('/api/profile/monetization-mode', {
        method: 'POST',
        body: JSON.stringify({ mode }),
      });
      onUserUpdated(res.user);
      onNotify(
        mode === 'ads'
          ? 'Selected Ads monetization mode.'
          : 'Selected Likes, Comments & Viewers mode.'
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save monetization mode.');
    } finally {
      setModeBusy(false);
    }
  }

  async function startVerificationCheckout(
    provider: 'paypal' | 'flutterwave' | 'paystack' | 'crypto'
  ) {
    setError('');
    setPayBusy(provider);
    try {
      const res = await apiFetch<{
        redirect_url?: string;
        provider: string;
        reference: string;
        wallet_address?: string;
        network?: 'solana' | 'usdt_trc20' | 'ethereum';
        amount_usd?: number;
      }>('/api/payments/verification/initiate', {
        method: 'POST',
        body: JSON.stringify({
          provider,
          currency: provider === 'paypal' || provider === 'crypto' ? 'USD' : currency,
        }),
      });

      if (provider === 'crypto' && res.wallet_address) {
        setCryptoInfo({
          wallet_address: res.wallet_address,
          network: res.network || 'solana',
          amount_usd: res.amount_usd || 1.0,
          reference: res.reference,
        });

        // Try connecting an injected wallet on the user's device/browser if available
        const win = window as unknown as {
          ethereum?: InjectedProvider;
          solana?: InjectedProvider;
        };
        try {
          if ((res.network || 'solana') === 'solana' && win.solana?.connect) {
            const resp = await win.solana.connect();
            const pk = resp?.publicKey?.toString?.();
            if (pk) setConnectedWallet(pk);
          } else if (res.network === 'ethereum' && win.ethereum?.request) {
            const accounts = (await win.ethereum.request({
              method: 'eth_requestAccounts',
            })) as string[];
            if (accounts?.[0]) setConnectedWallet(accounts[0]);
          }
        } catch {
          // User can still use mobile deep-link buttons below
        }

        onNotify('Wallet payment details ready. Connect or open your wallet app to confirm.');
        return;
      }

      if (res.redirect_url) {
        window.location.href = res.redirect_url;
        return;
      }
      setError('Could not start checkout. Please try again.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Payment could not be started.');
    } finally {
      setPayBusy(null);
    }
  }

  async function submitCryptoReference(e: FormEvent) {
    e.preventDefault();
    if (!cryptoTxHash.trim()) return;
    setError('');
    setCryptoSubmitBusy(true);
    try {
      const res = await apiFetch<{ user: Profile }>('/api/profile/request-verification', {
        method: 'POST',
        body: JSON.stringify({
          provider: 'crypto',
          reference: cryptoTxHash.trim(),
        }),
      });
      onUserUpdated(res.user);
      setCryptoTxHash('');
      onNotify('Crypto payment reference submitted for verification.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not submit reference.');
    } finally {
      setCryptoSubmitBusy(false);
    }
  }

  async function copyText(text: string, label: string) {
    try {
      await navigator.clipboard.writeText(text);
      onNotify(`${label} copied.`);
    } catch {
      onNotify(`Copy the ${label.toLowerCase()} manually.`);
    }
  }

  async function toggleProfessionalMode() {
    setError('');
    try {
      const res = await apiFetch<{ user: Profile }>('/api/profile/professional-mode', {
        method: 'POST',
        body: JSON.stringify({ enabled: !user.professional_mode }),
      });
      onUserUpdated(res.user);
      onNotify(
        res.user.professional_mode
          ? 'Professional Mode enabled.'
          : 'Professional Mode turned off.'
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to change Professional Mode.');
    }
  }

  async function handleWithdraw(e: FormEvent) {
    e.preventDefault();
    setError('');
    setWBusy(true);
    try {
      const res = await apiFetch<{ user: Profile }>('/api/withdrawals', {
        method: 'POST',
        body: JSON.stringify({
          method_type: wMethod,
          destination: wDest,
          amount_usd: Number(wAmount),
        }),
      });
      onUserUpdated(res.user);
      setShowWithdrawModal(false);
      onNotify('Withdrawal request submitted.');
      await loadMonetization();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Withdrawal failed.');
    } finally {
      setWBusy(false);
    }
  }

  if (loading) {
    return (
      <section className="bg-white rounded-2xl border border-[#E4E6EB] p-8 text-center">
        <p className="text-sm text-[#65676B]">Checking availability...</p>
      </section>
    );
  }

  if (!available) {
    return (
      <section className="bg-white rounded-2xl border border-[#E4E6EB] p-8 text-center space-y-4">
        <div className="w-14 h-14 rounded-full bg-[#E7F3FF] text-[#1877F2] flex items-center justify-center mx-auto">
          <Lock className="w-7 h-7" />
        </div>
        <div className="max-w-sm mx-auto space-y-1.5">
          <h2 className="text-xl font-bold text-[#0B1B3F]">Monetization Unavailable</h2>
          <p className="text-sm text-[#65676B] leading-relaxed">
            The Monetization page is currently unavailable.
          </p>
        </div>
      </section>
    );
  }

  const engagementEnabled = Boolean(availability?.engagement_verification_enabled);
  const atmAvailable = Boolean(availability?.flutterwave_enabled || availability?.paystack_enabled);
  const paypalAvailable = Boolean(availability?.paypal_enabled);
  const cryptoAvailable = Boolean(
    availability?.crypto_enabled && availability?.crypto_wallet_address
  );
  const modeLabel =
    user.monetization_mode === 'ads'
      ? 'Ads'
      : user.monetization_mode === 'engagement'
      ? 'Likes, Comments & Viewers'
      : 'Not selected';

  // ---- UNVERIFIED FLOW: Step 1 choose engagement type -> Step 2 Verify & choose ATM / PayPal / Crypto ----
  if (!user.is_verified) {
    return (
      <div className="space-y-5">
        <section className="bg-white rounded-2xl border border-[#E4E6EB] p-5 flex items-start justify-between gap-3">
          <div>
            <h2 className="text-xl font-bold text-[#0B1B3F]">Creator Monetization</h2>
            <p className="text-xs text-[#65676B] mt-1">
              Choose the type of engagement you want to earn from, then verify your account to begin.
            </p>
          </div>
          <div className="text-right shrink-0">
            <p className="text-[11px] text-[#65676B] font-medium">Account Status</p>
            <span className="inline-flex items-center gap-1 mt-0.5 text-xs font-bold text-[#D97706] capitalize">
              {user.verification_status}
            </span>
          </div>
        </section>

        {error && (
          <div className="px-4 py-3 rounded-xl bg-[#FEE2E2] text-[#B91C1C] text-xs font-semibold">
            {error}
          </div>
        )}

        {/* Step 1: Choose Engagement Type */}
        <section className="bg-white rounded-2xl border border-[#E4E6EB] p-5 space-y-4">
          <div>
            <p className="text-[11px] font-bold uppercase tracking-wider text-[#1877F2]">
              Step 1
            </p>
            <h3 className="text-base font-bold text-[#0B1B3F] mt-0.5">
              Which type of engagement do you want to do?
            </h3>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <button
              type="button"
              disabled={modeBusy}
              onClick={() => chooseMonetizationMode('ads')}
              className={`p-4 rounded-xl border-2 text-left transition-all ${
                user.monetization_mode === 'ads'
                  ? 'border-[#1877F2] bg-[#E7F3FF]'
                  : 'border-[#E4E6EB] hover:bg-[#F8F9FA]'
              }`}
            >
              <div className="flex items-center justify-between gap-2 mb-2">
                <Megaphone className="w-5 h-5 text-[#1877F2]" />
                {user.monetization_mode === 'ads' && (
                  <CheckCircle2 className="w-5 h-5 text-[#1877F2]" />
                )}
              </div>
              <p className="text-sm font-bold text-[#0B1B3F]">Ads</p>
              <p className="text-xs text-[#65676B] mt-1 leading-relaxed">
                Run ads on your qualifying video posts and earn ad revenue share.
              </p>
            </button>

            <button
              type="button"
              disabled={modeBusy}
              onClick={() => chooseMonetizationMode('engagement')}
              className={`p-4 rounded-xl border-2 text-left transition-all ${
                user.monetization_mode === 'engagement'
                  ? 'border-[#1877F2] bg-[#E7F3FF]'
                  : 'border-[#E4E6EB] hover:bg-[#F8F9FA]'
              }`}
            >
              <div className="flex items-center justify-between gap-2 mb-2">
                <HeartHandshake className="w-5 h-5 text-[#1877F2]" />
                {user.monetization_mode === 'engagement' && (
                  <CheckCircle2 className="w-5 h-5 text-[#1877F2]" />
                )}
              </div>
              <p className="text-sm font-bold text-[#0B1B3F]">Likes, Comments &amp; Viewers</p>
              <p className="text-xs text-[#65676B] mt-1 leading-relaxed">
                Earn from post viewers, likers, comments ($2–$3/post), monthly rewards, and 30% referrals.
              </p>
            </button>
          </div>

          {user.monetization_mode && !showCheckout && (
            <button
              type="button"
              onClick={() => setShowCheckout(true)}
              className="w-full min-h-[50px] px-5 rounded-xl bg-[#1877F2] hover:bg-[#166FE5] text-white text-sm font-bold flex items-center justify-center gap-2 transition-colors"
            >
              <ShieldCheck className="w-5 h-5" />
              Verify Account &amp; Start Engaging
              <ChevronRight className="w-4 h-4" />
            </button>
          )}
        </section>

        {/* Step 2: Verification Checkout — ATM Card / PayPal / Crypto */}
        {user.monetization_mode && showCheckout && (
          <section className="bg-white rounded-2xl border border-[#E4E6EB] p-5 space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div>
                <p className="text-[11px] font-bold uppercase tracking-wider text-[#1877F2]">
                  Step 2 · Verification Fee ($1.00 USD / ₦1,550)
                </p>
                <h3 className="text-base font-bold text-[#0B1B3F] mt-0.5">
                  Choose a payment method
                </h3>
                <p className="text-xs text-[#65676B] mt-0.5">
                  Selected mode: <strong className="text-[#0B1B3F]">{modeLabel}</strong>
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowCheckout(false)}
                className="p-1.5 rounded-lg text-[#65676B] hover:bg-[#F0F2F5]"
                aria-label="Close payment options"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {!engagementEnabled ? (
              <div className="rounded-xl bg-[#F8FAFC] border border-[#E4E6EB] p-4 text-xs text-[#65676B]">
                Verification is currently paused by the administrator. Please check back soon.
              </div>
            ) : (
              <>
                {/* Method selector tabs */}
                <div className="grid grid-cols-3 gap-2">
                  <button
                    type="button"
                    onClick={() => setPayCategory('atm')}
                    className={`min-h-[60px] px-2 rounded-xl border-2 flex flex-col items-center justify-center gap-1 text-xs font-bold transition-colors ${
                      payCategory === 'atm'
                        ? 'border-[#1877F2] bg-[#E7F3FF] text-[#1877F2]'
                        : 'border-[#E4E6EB] text-[#475569] hover:bg-[#F8F9FA]'
                    }`}
                  >
                    <CreditCard className="w-5 h-5" />
                    ATM Card
                  </button>

                  <button
                    type="button"
                    onClick={() => setPayCategory('paypal')}
                    className={`min-h-[60px] px-2 rounded-xl border-2 flex flex-col items-center justify-center gap-1 text-xs font-bold transition-colors ${
                      payCategory === 'paypal'
                        ? 'border-[#0070BA] bg-[#EFF6FF] text-[#0070BA]'
                        : 'border-[#E4E6EB] text-[#475569] hover:bg-[#F8F9FA]'
                    }`}
                  >
                    <Wallet className="w-5 h-5" />
                    PayPal
                  </button>

                  <button
                    type="button"
                    onClick={() => setPayCategory('crypto')}
                    className={`min-h-[60px] px-2 rounded-xl border-2 flex flex-col items-center justify-center gap-1 text-xs font-bold transition-colors ${
                      payCategory === 'crypto'
                        ? 'border-[#0B1B3F] bg-[#F1F5F9] text-[#0B1B3F]'
                        : 'border-[#E4E6EB] text-[#475569] hover:bg-[#F8F9FA]'
                    }`}
                  >
                    <Coins className="w-5 h-5" />
                    Crypto
                  </button>
                </div>

                {/* ATM Card panel */}
                {payCategory === 'atm' && (
                  <div className="rounded-xl bg-[#F8FAFC] border border-[#E4E6EB] p-4 space-y-3.5">
                    {!atmAvailable ? (
                      <p className="text-xs text-[#65676B]">
                        ATM Card checkout (Flutterwave / Paystack) is currently unavailable until enabled by the administrator.
                      </p>
                    ) : (
                      <>
                        <p className="text-xs text-[#475569] leading-relaxed">
                          Tap a gateway below to open its secure hosted page, enter your ATM card details, and submit. You will return to Hash3 Media automatically once payment succeeds.
                        </p>

                        <div className="flex flex-wrap items-center gap-2 text-xs">
                          <Globe className="w-4 h-4 text-[#1877F2]" />
                          <span className="font-semibold text-[#0B1B3F]">Currency:</span>
                          <button
                            type="button"
                            onClick={() => setCurrency('USD')}
                            className={`px-3 py-1.5 rounded-lg font-semibold border ${
                              currency === 'USD'
                                ? 'bg-[#1877F2] text-white border-[#1877F2]'
                                : 'bg-white text-[#475569] border-[#CED0D4]'
                            }`}
                          >
                            USD ($1.00)
                          </button>
                          <button
                            type="button"
                            onClick={() => setCurrency('NGN')}
                            className={`px-3 py-1.5 rounded-lg font-semibold border ${
                              currency === 'NGN'
                                ? 'bg-[#1877F2] text-white border-[#1877F2]'
                                : 'bg-white text-[#475569] border-[#CED0D4]'
                            }`}
                          >
                            NGN (₦1,550)
                          </button>
                        </div>

                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                          {availability?.flutterwave_enabled && (
                            <button
                              type="button"
                              disabled={Boolean(payBusy)}
                              onClick={() => startVerificationCheckout('flutterwave')}
                              className="min-h-[48px] px-4 rounded-xl bg-[#F5A623] hover:bg-[#E09416] disabled:opacity-60 text-[#0B1B3F] text-sm font-bold flex items-center justify-between gap-2 transition-colors"
                            >
                              <span>
                                {payBusy === 'flutterwave'
                                  ? 'Redirecting...'
                                  : `Pay with Flutterwave (${currency === 'USD' ? '$1.00' : '₦1,550'})`}
                              </span>
                              <ExternalLink className="w-4 h-4 shrink-0" />
                            </button>
                          )}

                          {availability?.paystack_enabled && (
                            <button
                              type="button"
                              disabled={Boolean(payBusy)}
                              onClick={() => startVerificationCheckout('paystack')}
                              className="min-h-[48px] px-4 rounded-xl bg-[#0BA4DB] hover:bg-[#0991C2] disabled:opacity-60 text-white text-sm font-bold flex items-center justify-between gap-2 transition-colors"
                            >
                              <span>
                                {payBusy === 'paystack'
                                  ? 'Redirecting...'
                                  : `Pay with Paystack (${currency === 'USD' ? '$1.00' : '₦1,550'})`}
                              </span>
                              <ExternalLink className="w-4 h-4 shrink-0" />
                            </button>
                          )}
                        </div>
                      </>
                    )}
                  </div>
                )}

                {/* PayPal panel */}
                {payCategory === 'paypal' && (
                  <div className="rounded-xl bg-[#F8FAFC] border border-[#E4E6EB] p-4 space-y-3">
                    {!paypalAvailable ? (
                      <p className="text-xs text-[#65676B]">
                        PayPal checkout is currently unavailable until enabled by the administrator.
                      </p>
                    ) : (
                      <>
                        <p className="text-xs text-[#475569] leading-relaxed">
                          Click below to redirect directly to PayPal, sign in to your PayPal account, and approve your one-time <strong>$1.00 USD</strong> verification payment.
                        </p>
                        <button
                          type="button"
                          disabled={Boolean(payBusy)}
                          onClick={() => startVerificationCheckout('paypal')}
                          className="w-full min-h-[50px] px-5 rounded-xl bg-[#0070BA] hover:bg-[#005EA6] disabled:opacity-60 text-white text-sm font-bold flex items-center justify-center gap-2 transition-colors"
                        >
                          <Wallet className="w-4 h-4" />
                          {payBusy === 'paypal' ? 'Opening PayPal...' : 'Continue to PayPal ($1.00 USD)'}
                          <ExternalLink className="w-4 h-4" />
                        </button>
                      </>
                    )}
                  </div>
                )}

                {/* Crypto panel */}
                {payCategory === 'crypto' && (
                  <div className="rounded-xl bg-[#F8FAFC] border border-[#E4E6EB] p-4 space-y-3.5">
                    {!cryptoAvailable ? (
                      <p className="text-xs text-[#65676B]">
                        Crypto wallet payment is currently unavailable until enabled by the administrator.
                      </p>
                    ) : (
                      <>
                        <p className="text-xs text-[#475569] leading-relaxed">
                          Connect the crypto wallet on your device to send <strong>$1.00 USD</strong> and confirm verification.
                        </p>

                        <button
                          type="button"
                          disabled={Boolean(payBusy)}
                          onClick={() => startVerificationCheckout('crypto')}
                          className="w-full min-h-[50px] px-5 rounded-xl bg-[#0B1B3F] hover:bg-[#1E293B] disabled:opacity-60 text-white text-sm font-bold flex items-center justify-center gap-2 transition-colors"
                        >
                          <Coins className="w-4 h-4" />
                          {payBusy === 'crypto' ? 'Connecting Wallet...' : 'Connect Wallet & Pay ($1.00 USD)'}
                        </button>

                        {connectedWallet && (
                          <div className="rounded-lg bg-[#DCFCE7] border border-[#86EFAC] px-3 py-2 text-xs text-[#166534] font-mono break-all">
                            Connected: {connectedWallet}
                          </div>
                        )}

                        {cryptoInfo && (
                          <div className="rounded-xl bg-white border border-[#CBD5E1] p-4 space-y-3">
                            <div className="flex items-center justify-between gap-2">
                              <div>
                                <p className="text-xs font-bold text-[#0B1B3F]">
                                  {networkLabel(cryptoInfo.network)}
                                </p>
                                <p className="text-[11px] text-[#65676B]">
                                  Amount: <strong className="text-[#0B1B3F]">${cryptoInfo.amount_usd.toFixed(2)} USD</strong>
                                </p>
                              </div>
                              <button
                                type="button"
                                onClick={() => copyText(cryptoInfo.wallet_address, 'Wallet address')}
                                className="px-3 py-1.5 rounded-lg bg-[#E7F3FF] text-[#1877F2] text-xs font-semibold inline-flex items-center gap-1"
                              >
                                <Copy className="w-3.5 h-3.5" />
                                Copy
                              </button>
                            </div>

                            <div className="p-2.5 rounded-lg bg-[#F8FAFC] border border-[#E4E6EB] text-xs font-mono break-all text-[#0B1B3F]">
                              {cryptoInfo.wallet_address}
                            </div>

                            <div className="flex flex-wrap gap-2">
                              {cryptoInfo.network === 'solana' && (
                                <a
                                  href={`solana:${cryptoInfo.wallet_address}?label=Hash3+Media+Verification&message=${encodeURIComponent(cryptoInfo.reference)}`}
                                  className="px-3 py-2 rounded-lg bg-[#1877F2] text-white text-xs font-semibold inline-flex items-center gap-1.5"
                                >
                                  Open Solana Wallet
                                  <ExternalLink className="w-3.5 h-3.5" />
                                </a>
                              )}
                              {cryptoInfo.network === 'ethereum' && (
                                <a
                                  href={`ethereum:${cryptoInfo.wallet_address}`}
                                  className="px-3 py-2 rounded-lg bg-[#1877F2] text-white text-xs font-semibold inline-flex items-center gap-1.5"
                                >
                                  Open Ethereum Wallet
                                  <ExternalLink className="w-3.5 h-3.5" />
                                </a>
                              )}
                              <a
                                href={`https://link.trustwallet.com/send?address=${encodeURIComponent(cryptoInfo.wallet_address)}`}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="px-3 py-2 rounded-lg bg-[#E4E6EB] text-[#0B1B3F] text-xs font-semibold inline-flex items-center gap-1.5"
                              >
                                Open Trust Wallet
                                <ExternalLink className="w-3.5 h-3.5" />
                              </a>
                            </div>

                            <form onSubmit={submitCryptoReference} className="pt-2 border-t border-[#E4E6EB] flex flex-col sm:flex-row gap-2">
                              <input
                                type="text"
                                value={cryptoTxHash}
                                onChange={(e) => setCryptoTxHash(e.target.value)}
                                placeholder="Paste transaction hash after sending"
                                className="flex-1 min-h-[40px] px-3 rounded-lg border border-[#CED0D4] text-xs font-mono"
                              />
                              <button
                                type="submit"
                                disabled={cryptoSubmitBusy || !cryptoTxHash.trim()}
                                className="min-h-[40px] px-4 rounded-lg bg-[#16A34A] hover:bg-[#15803D] disabled:opacity-60 text-white text-xs font-bold whitespace-nowrap"
                              >
                                {cryptoSubmitBusy ? 'Submitting...' : 'Confirm Sent'}
                              </button>
                            </form>
                          </div>
                        )}
                      </>
                    )}
                  </div>
                )}
              </>
            )}
          </section>
        )}
      </div>
    );
  }

  // ---- VERIFIED CREATOR DASHBOARD ----
  const series = earnings?.market_series || [];
  const trendPct = earnings?.trend_pct ?? 0;

  return (
    <div className="space-y-5">
      {/* Top Bar: Creator Title on left, Account Balance + Withdraw on top-right */}
      <section className="bg-white rounded-2xl border border-[#E4E6EB] p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            <h2 className="text-xl font-bold text-[#0B1B3F]">Monetization</h2>
            <span className="inline-flex items-center gap-1 text-xs font-bold text-[#16A34A]">
              <ShieldCheck className="w-4 h-4" />
              Verified
            </span>
          </div>
          <p className="text-xs text-[#65676B]">
            Active Mode: <strong className="text-[#0B1B3F]">{modeLabel}</strong> · Lifetime:{' '}
            <span className="font-mono tabular-nums">${user.lifetime_earnings_usd.toFixed(2)}</span>
          </p>
        </div>

        {/* Top-right balance trademark + Withdraw button */}
        <div className="flex items-center justify-between sm:justify-end gap-3 bg-[#F0F7FF] border border-[#BFDBFE] rounded-xl px-4 py-2.5">
          <div className="text-left sm:text-right">
            <p className="text-[10px] uppercase tracking-wider font-bold text-[#1E40AF]">
              Account Balance
            </p>
            <p className="text-2xl font-extrabold font-mono tabular-nums text-[#0B1B3F] leading-tight">
              ${user.monetization_balance_usd.toFixed(2)}
            </p>
          </div>
          <button
            type="button"
            onClick={() => setShowWithdrawModal(true)}
            className="min-h-[40px] px-4 rounded-xl bg-[#1877F2] hover:bg-[#166FE5] text-white text-xs font-bold inline-flex items-center gap-1.5 whitespace-nowrap transition-colors"
          >
            Withdraw
            <ArrowUpRight className="w-4 h-4" />
          </button>
        </div>
      </section>

      {error && (
        <div className="px-4 py-3 rounded-xl bg-[#FEE2E2] text-[#B91C1C] text-xs font-semibold">
          {error}
        </div>
      )}

      {/* Trading-Style Market Structure Chart */}
      <MarketStructureChart
        series={series}
        trendPct={trendPct}
        totalViews={earnings?.total_views ?? 0}
        totalLikes={earnings?.total_likes ?? 0}
        totalComments={earnings?.total_comments ?? 0}
      />

      {/* Account Status Metrics */}
      <section className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        <div className="bg-white rounded-2xl border border-[#E4E6EB] p-4">
          <Eye className="w-4 h-4 text-[#1877F2] mb-1.5" />
          <p className="text-xs text-[#65676B]">Total Viewers</p>
          <p className="text-xl font-bold text-[#0B1B3F] font-mono tabular-nums mt-0.5">
            {(earnings?.total_views ?? 0).toLocaleString()}
          </p>
        </div>

        <div className="bg-white rounded-2xl border border-[#E4E6EB] p-4">
          <Heart className="w-4 h-4 text-[#DC2626] mb-1.5" />
          <p className="text-xs text-[#65676B]">Total Likers</p>
          <p className="text-xl font-bold text-[#0B1B3F] font-mono tabular-nums mt-0.5">
            {(earnings?.total_likes ?? 0).toLocaleString()}
          </p>
        </div>

        <div className="bg-white rounded-2xl border border-[#E4E6EB] p-4">
          <MessageCircle className="w-4 h-4 text-[#16A34A] mb-1.5" />
          <p className="text-xs text-[#65676B]">Comments</p>
          <p className="text-xl font-bold text-[#0B1B3F] font-mono tabular-nums mt-0.5">
            {(earnings?.total_comments ?? 0).toLocaleString()}
          </p>
        </div>

        <div className="bg-white rounded-2xl border border-[#E4E6EB] p-4">
          <Users className="w-4 h-4 text-[#7C3AED] mb-1.5" />
          <p className="text-xs text-[#65676B]">Followers</p>
          <p className="text-xl font-bold text-[#0B1B3F] font-mono tabular-nums mt-0.5">
            {user.followers_count.toLocaleString()}
          </p>
        </div>
      </section>

      {/* Switch engagement mode & Professional Mode */}
      <section className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <div className="bg-white rounded-2xl border border-[#E4E6EB] p-5 space-y-3">
          <h3 className="text-sm font-bold text-[#0B1B3F]">Engagement Program</h3>
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              disabled={modeBusy}
              onClick={() => chooseMonetizationMode('ads')}
              className={`min-h-[42px] px-3 rounded-xl border text-xs font-bold ${
                user.monetization_mode === 'ads'
                  ? 'border-[#1877F2] bg-[#E7F3FF] text-[#1877F2]'
                  : 'border-[#E4E6EB] text-[#475569]'
              }`}
            >
              Ads
            </button>
            <button
              type="button"
              disabled={modeBusy}
              onClick={() => chooseMonetizationMode('engagement')}
              className={`min-h-[42px] px-3 rounded-xl border text-xs font-bold ${
                user.monetization_mode === 'engagement'
                  ? 'border-[#1877F2] bg-[#E7F3FF] text-[#1877F2]'
                  : 'border-[#E4E6EB] text-[#475569]'
              }`}
            >
              Likes &amp; Viewers
            </button>
          </div>
          <p className="text-xs text-[#65676B] tabular-nums">
            Projected from posts: <strong className="text-[#0B1B3F]">${(earnings?.projected_total_usd ?? 0).toFixed(2)}</strong>
          </p>
        </div>

        <div className="bg-white rounded-2xl border border-[#E4E6EB] p-5 flex flex-col justify-between gap-3">
          <div>
            <p className="text-sm font-bold text-[#0B1B3F]">Professional Mode</p>
            <p className="text-xs text-[#65676B] mt-1 tabular-nums">
              {user.followers_count.toLocaleString()} / 1,500 followers toward monthly creator tier
            </p>
          </div>
          <button
            type="button"
            onClick={toggleProfessionalMode}
            className={`min-h-[42px] px-4 rounded-xl text-xs font-bold transition-colors ${
              user.professional_mode
                ? 'bg-[#31A24C] text-white'
                : 'bg-[#E4E6EB] text-[#0B1B3F] hover:bg-[#D8DADF]'
            }`}
          >
            {user.professional_mode ? 'Professional Mode: ON' : 'Enable Professional Mode'}
          </button>
        </div>
      </section>

      {/* Monetization Rates */}
      <section className="bg-white rounded-2xl border border-[#E4E6EB] p-5">
        <h3 className="text-base font-bold text-[#0B1B3F] mb-3">Monetization Rates</h3>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs border-collapse">
            <thead>
              <tr className="border-b border-[#E4E6EB] text-[#65676B]">
                <th className="py-2 pr-4 font-semibold">Tier</th>
                <th className="py-2 pr-4 font-semibold">Requirement</th>
                <th className="py-2 text-right font-semibold">Payout</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E4E6EB] tabular-nums">
              <tr>
                <td className="py-2.5 pr-4 font-medium text-[#0B1B3F]">Post Milestone</td>
                <td className="py-2.5 pr-4 text-[#65676B]">1,000 Followers + 1,000 Viewers</td>
                <td className="py-2.5 text-right font-mono font-semibold text-[#0B1B3F]">$2.00 / post</td>
              </tr>
              <tr>
                <td className="py-2.5 pr-4 font-medium text-[#0B1B3F]">Post Milestone</td>
                <td className="py-2.5 pr-4 text-[#65676B]">2,000 Likers + 1,000 Viewers</td>
                <td className="py-2.5 text-right font-mono font-semibold text-[#0B1B3F]">$3.00 / post</td>
              </tr>
              <tr>
                <td className="py-2.5 pr-4 font-medium text-[#0B1B3F]">Monthly Creator</td>
                <td className="py-2.5 pr-4 text-[#65676B]">1,500 Followers</td>
                <td className="py-2.5 text-right font-mono font-semibold text-[#0B1B3F]">$10.00 / month</td>
              </tr>
              <tr>
                <td className="py-2.5 pr-4 font-medium text-[#0B1B3F]">Monthly Active</td>
                <td className="py-2.5 pr-4 text-[#65676B]">1,500 Active Followers</td>
                <td className="py-2.5 text-right font-mono font-semibold text-[#0B1B3F]">$20.00 / month</td>
              </tr>
              <tr>
                <td className="py-2.5 pr-4 font-medium text-[#0B1B3F]">Referral Commission</td>
                <td className="py-2.5 pr-4 text-[#65676B]">When invited user verifies and earns</td>
                <td className="py-2.5 text-right font-mono font-semibold text-[#1877F2]">30%</td>
              </tr>
              <tr>
                <td className="py-2.5 pr-4 font-medium text-[#0B1B3F]">Minimum Cashout</td>
                <td className="py-2.5 pr-4 text-[#65676B]">Bank Account, PayPal, or Solana</td>
                <td className="py-2.5 text-right font-mono font-semibold text-[#0B1B3F]">$150.00</td>
              </tr>
            </tbody>
          </table>
        </div>
      </section>

      {/* Withdrawal History */}
      {(withdrawals.length > 0 || ledger.length > 0) && (
        <section className="bg-white rounded-2xl border border-[#E4E6EB] p-5 space-y-2">
          <h3 className="text-sm font-bold text-[#0B1B3F]">Recent Payout History</h3>
          <div className="divide-y divide-[#E4E6EB]">
            {withdrawals.map((w) => (
              <div key={w.id} className="flex items-center justify-between text-xs py-2">
                <span className="text-[#0B1B3F]">
                  {w.method_type.replace('_', ' ')} · {w.destination} ·{' '}
                  <span className="capitalize font-semibold">{w.status}</span>
                </span>
                <span className="font-mono font-bold tabular-nums">
                  ${w.amount_usd.toFixed(2)}
                </span>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Withdraw Modal triggered from top-right Withdraw button */}
      {showWithdrawModal && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl border border-[#E4E6EB] w-full max-w-md p-5 space-y-4">
            <div className="flex items-center justify-between gap-2">
              <div>
                <h3 className="text-base font-bold text-[#0B1B3F]">Withdraw Earnings</h3>
                <p className="text-xs text-[#65676B] font-mono tabular-nums">
                  Available: ${user.monetization_balance_usd.toFixed(2)} · Min: $150.00
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowWithdrawModal(false)}
                className="p-1.5 rounded-lg text-[#65676B] hover:bg-[#F0F2F5]"
                aria-label="Close withdrawal modal"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleWithdraw} className="space-y-3">
              <div>
                <label className="text-xs font-semibold text-[#0B1B3F] block mb-1">
                  Payout Method
                </label>
                <select
                  value={wMethod}
                  onChange={(e) => setWMethod(e.target.value as PayoutMethodType)}
                  className="w-full min-h-[42px] px-3 rounded-xl border border-[#CED0D4] bg-white text-sm"
                >
                  <option value="bank_card">Bank Account</option>
                  <option value="paypal">PayPal</option>
                  <option value="solana">Solana Address</option>
                </select>
              </div>

              <div>
                <label className="text-xs font-semibold text-[#0B1B3F] block mb-1">
                  Destination
                </label>
                <input
                  type="text"
                  required
                  value={wDest}
                  onChange={(e) => setWDest(e.target.value)}
                  placeholder={
                    wMethod === 'paypal'
                      ? 'PayPal email'
                      : wMethod === 'solana'
                      ? 'Solana wallet address'
                      : 'Bank name & account number'
                  }
                  className="w-full min-h-[42px] px-3 rounded-xl border border-[#CED0D4] text-sm"
                />
              </div>

              <div>
                <label className="text-xs font-semibold text-[#0B1B3F] block mb-1">
                  Amount (USD)
                </label>
                <input
                  type="number"
                  min={150}
                  step="0.01"
                  required
                  value={wAmount}
                  onChange={(e) => setWAmount(e.target.value)}
                  className="w-full min-h-[42px] px-3 rounded-xl border border-[#CED0D4] text-sm font-mono tabular-nums"
                />
              </div>

              {payoutMethods.length > 0 && (
                <p className="text-[11px] text-[#65676B]">
                  Saved default: {payoutMethods[0].label} ({payoutMethods[0].method_type.replace('_', ' ')})
                </p>
              )}

              <button
                type="submit"
                disabled={wBusy}
                className="w-full min-h-[46px] px-5 rounded-xl bg-[#1877F2] hover:bg-[#166FE5] disabled:opacity-60 text-white text-sm font-bold"
              >
                {wBusy ? 'Submitting...' : 'Submit Withdrawal Request'}
              </button>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
