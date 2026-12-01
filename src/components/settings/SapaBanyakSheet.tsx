import React, { useEffect, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { t } from '../../i18n';
import { Activity, AlertCircle, Check, CheckCircle2, Copy, Eye, EyeOff, Loader2, Pencil, RefreshCw, Server, Smartphone, X } from 'lucide-react';
import { Capacitor } from '@capacitor/core';
import { WhatsAppLauncher } from '../../utils/whatsapp';
import { normalizePhoneNumber } from '../../utils/phone';
import { tapHaptic } from '../../services/haptics';
import { Sheet } from '../ui/Sheet';
import {
  cacheAccounts, checkWa, disconnectWa, errorText, getCachedAccounts, getRememberedPhone, rememberPhone, getServerLink, getWaAccounts, isLinked, normalizeServerUrl, requestPairingCode,
  saveServerLink, SapaBanyakError, testServer, type ServerLink, type WaAccount, type WaAccountId,
} from '../../services/sapaBanyakService';

export interface SapaBanyakSheetProps {
  isOpen: boolean;
  onClose: () => void;
  /** Latest WhatsApp accounts (null = no server or not reachable), for the rows in Pengaturan. */
  onAccounts: (accounts: WaAccount[] | null) => void;
}

const POLL_MS = 3000;
const CODE_LIFETIME_MS = 3 * 60_000; // WhatsApp pairing codes stop working after a few minutes

export const accountName = (id: WaAccountId) => (id === 'personal' ? t('Pribadi') : t('Bisnis'));

type Pairing = { id: WaAccountId; phone: string; code?: string; busy?: boolean; error?: string; expired?: boolean };

const card = 'rounded-[20px] bg-white dark:bg-white/[0.06] border border-slate-200/70 dark:border-white/10';
const input = 'w-full px-4 py-2.5 rounded-full text-sm bg-white dark:bg-white/[0.06] border border-slate-200 dark:border-white/10 focus:outline-none focus:ring-2 focus:ring-blue-500';
const primary = 'press inline-flex items-center justify-center gap-1.5 px-4 py-2.5 rounded-full text-sm font-semibold text-white bg-blue-600 dark:bg-blue-500 disabled:opacity-50';
const secondary = 'press px-3 py-1.5 rounded-full text-[13px] font-semibold text-slate-600 dark:text-slate-300';
const field = 'flex-1 min-w-0 bg-transparent text-[15px] text-right placeholder:text-slate-400 focus:outline-none';
const sectionTitle = 'px-4 mb-1.5 mt-5 text-xs font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400';

/** Link Sapa to the owner's Kirimrasa Web server and pair the WhatsApp accounts it sends from. */
export const SapaBanyakSheet: React.FC<SapaBanyakSheetProps> = ({ isOpen, onClose, onAccounts }) => {
  const [link, setLink] = useState<ServerLink | null>(() => getServerLink());
  const [url, setUrl] = useState(link?.url ?? '');
  const [password, setPassword] = useState(link?.password ?? '');
  const [testing, setTesting] = useState(false);
  const [serverMsg, setServerMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [accounts, setAccounts] = useState<WaAccount[] | null>(null);
  const [pairing, setPairing] = useState<Pairing | null>(null);
  const [confirmOff, setConfirmOff] = useState<WaAccountId | null>(null);
  const [accountError, setAccountError] = useState('');
  const [accountNote, setAccountNote] = useState('');
  const [showPw, setShowPw] = useState(false);
  const [copied, setCopied] = useState(false);
  const [openError, setOpenError] = useState('');

  const copyCode = async (code: string) => {
    tapHaptic();
    try {
      await navigator.clipboard.writeText(code);
    } catch {
      // Older WebViews without the async clipboard API
      const ta = document.createElement('textarea');
      ta.value = code;
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      ta.remove();
    }
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  };

  const openWa = async (id: WaAccountId) => {
    tapHaptic();
    setOpenError('');
    const appType = id === 'business' ? 'business' : 'regular';
    if (!Capacitor.isNativePlatform()) return setOpenError(t('Buka WhatsApp di HP Anda, lalu ketik kodenya.'));
    try {
      await WhatsAppLauncher.openWhatsAppHome({ appType });
    } catch {
      setOpenError(id === 'business' ? t('WhatsApp Business tidak ditemukan di HP ini.') : t('WhatsApp tidak ditemukan di HP ini.'));
    }
  };

  const showAccounts = (list: WaAccount[] | null) => {
    setAccounts(list);
    onAccounts(list);
    if (list) cacheAccounts(list);
  };
  const [editing, setEditing] = useState(false);
  const [ready, setReady] = useState<Partial<Record<WaAccountId, 'busy' | 'ok' | 'no'>>>({});


  const loadAccounts = async (l: ServerLink) => {
    setTesting(true);
    try {
      showAccounts(await getWaAccounts(l));
      setServerMsg({ ok: true, text: '' });
    } catch (err) {
      // Keep the last known accounts on screen; the server may only be asleep.
      setServerMsg({ ok: false, text: errorText(err) });
    } finally {
      setTesting(false);
    }
  };

  useEffect(() => {
    if (!isOpen) return;
    const l = getServerLink();
    setLink(l);
    setUrl(l?.url ?? '');
    setPassword(l?.password ?? '');
    setPairing(null);
    setConfirmOff(null);
    setAccountError('');
    setServerMsg(null);
    setEditing(false);
    setReady({});
    setAccountNote('');
    if (l) {
      const cached = getCachedAccounts();
      if (cached) setAccounts(cached);
      loadAccounts(l);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen]);

  const handleTest = async () => {
    const clean = normalizeServerUrl(url);
    if (!clean) return setServerMsg({ ok: false, text: t('Tulis alamat server, misal kirimrasa.onrender.com') });
    if (!password.trim()) return setServerMsg({ ok: false, text: t('Tulis kata sandi server.') });
    const next = { url: clean, password: password.trim() };
    setUrl(clean);
    setTesting(true);
    setServerMsg(null);
    try {
      const me = await testServer(next);
      saveServerLink(next);
      setLink(next);
      setEditing(false);
      setServerMsg({ ok: true, text: me.version ? `server v${me.version}` : '' });
      showAccounts(await getWaAccounts(next));
    } catch (err) {
      setServerMsg({ ok: false, text: errorText(err) });
    } finally {
      setTesting(false);
    }
  };

  const handleForget = () => {
    saveServerLink(null);
    setLink(null);
    setUrl('');
    setPassword('');
    setServerMsg(null);
    setPairing(null);
    setEditing(false);
    setAccounts(null);
    onAccounts(null);
    cacheAccounts(null);
  };

  const testReady = async (id: WaAccountId) => {
    if (!link) return;
    setReady((r) => ({ ...r, [id]: 'busy' }));
    try {
      const { ready: ok } = await checkWa(link, id);
      setReady((r) => ({ ...r, [id]: ok ? 'ok' : 'no' }));
    } catch (err) {
      setReady((r) => ({ ...r, [id]: 'no' }));
      setAccountError(errorText(err));
    }
  };

  const handleRequestCode = async () => {
    if (!link || !pairing) return;
    if (!pairing.phone.trim()) return setPairing({ ...pairing, error: t('Tulis nomor WhatsApp yang akan disambungkan.') });
    setPairing({ ...pairing, busy: true, error: undefined, code: undefined, expired: false });
    try {
      // Normalise on the phone (Turkish 05xx…, Indonesian 08…) so the server never guesses the country.
      const phone = normalizePhoneNumber(pairing.phone) || pairing.phone.trim();
      const { code, linked } = await requestPairingCode(link, pairing.id, phone);
      rememberPhone(pairing.id, phone);
      if (linked || !code) {
        setPairing(null);
        setAccountNote(t('{phone} sudah login di server (misalnya lewat aplikasi Kirimrasa). Langsung dipakai, tanpa kode.', { phone }));
        return loadAccounts(link);
      }
      pairing.phone = phone;
      setPairing({ ...pairing, busy: false, error: undefined, expired: false, code });
    } catch (err) {
      if (err instanceof SapaBanyakError && err.code === 'ALREADY_CONNECTED') {
        setPairing(null);
        setAccountNote(t('Akun ini sudah tersambung.'));
        return loadAccounts(link);
      }
      setPairing({ ...pairing, busy: false, error: errorText(err) });
    }
  };

  // While a code is shown, ask the server every few seconds whether WhatsApp accepted it.
  const pairingKey = pairing?.code && !pairing.expired ? `${pairing.id}:${pairing.code}` : '';
  useEffect(() => {
    if (!pairingKey || !link || !isOpen) return;
    const id = pairingKey.split(':')[0] as WaAccountId;
    const started = Date.now();
    let stopped = false;
    const timer = setInterval(async () => {
      if (Date.now() - started > CODE_LIFETIME_MS) {
        clearInterval(timer);
        setPairing((p) => (p ? { ...p, expired: true } : p));
        return;
      }
      try {
        const list = await getWaAccounts(link);
        if (stopped) return;
        showAccounts(list);
        if (list.some((a) => a.id === id && isLinked(a))) {
          clearInterval(timer);
          setPairing(null);
        }
      } catch (err) {
        // Short network hiccups are fine; a wrong password or the lockout will not fix itself.
        const kind = err instanceof SapaBanyakError ? err.kind : '';
        if (!stopped && (kind === 'bad_password' || kind === 'too_many')) {
          clearInterval(timer);
          setPairing((p) => (p ? { ...p, error: errorText(err), expired: true } : p));
        }
      }
    }, POLL_MS);
    return () => {
      stopped = true;
      clearInterval(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pairingKey, link, isOpen]);

  const handleDisconnect = async (id: WaAccountId) => {
    if (!link) return;
    setConfirmOff(null);
    setAccountError('');
    try {
      await disconnectWa(link, id);
    } catch (err) {
      setAccountError(errorText(err));
    }
    loadAccounts(link);
  };

  const statusText = (a: WaAccount) =>
    isLinked(a) ? t('Siap') : a.status === 'CONNECTING' ? t('Menyambung…') : a.status === 'PAIRING' ? t('Menunggu kode') : t('Belum tersambung');

  const state: 'idle' | 'busy' | 'ok' | 'error' = testing ? 'busy' : serverMsg ? (serverMsg.ok ? 'ok' : 'error') : 'idle';
  const tone = {
    idle: 'bg-slate-100 text-slate-500 dark:bg-white/10 dark:text-slate-300',
    busy: 'bg-blue-500/10 text-blue-600 dark:text-cyan-400',
    ok: 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400',
    error: 'bg-rose-500/10 text-rose-500',
  }[state];
  const enter = { duration: 0.25, ease: [0.16, 1, 0.3, 1] } as const;

  return (
    <Sheet isOpen={isOpen} onClose={onClose} labelledBy="sapa-banyak-title">
      <div className="px-4 pb-6 pt-1 overflow-y-auto">
        <h2 id="sapa-banyak-title" className="text-center text-[17px] font-bold mb-4">{t("Sapa banyak")}</h2>

        {/* Status card: what the server says right now. The icon swaps with a spring, an error shakes once. */}
        <motion.div
          key={state === 'error' ? `err-${serverMsg?.text}` : 'status'}
          animate={state === 'error' ? { x: [0, -8, 8, -5, 5, 0] } : { x: 0 }}
          transition={{ duration: 0.3 }}
          className={`${card} p-4 flex items-center gap-3.5`}
          role="status"
          aria-live="polite"
        >
          <span className={`relative w-12 h-12 rounded-2xl flex items-center justify-center shrink-0 transition-colors duration-200 ${tone}`}>
            <AnimatePresence mode="popLayout" initial={false}>
              <motion.span
                key={state}
                initial={{ scale: 0.4, opacity: 0 }}
                animate={{ scale: 1, opacity: 1 }}
                exit={{ scale: 0.4, opacity: 0, transition: { duration: 0.1 } }}
                transition={{ type: 'spring', stiffness: 520, damping: 26 }}
                className="flex"
              >
                {state === 'busy' ? <Loader2 className="w-6 h-6 animate-spin" />
                  : state === 'ok' ? <Check className="w-6 h-6" strokeWidth={3} />
                    : state === 'error' ? <AlertCircle className="w-6 h-6" />
                      : <Server className="w-6 h-6" />}
              </motion.span>
            </AnimatePresence>
          </span>
          <div className="flex-1 min-w-0">
            <p className="text-[15px] font-semibold">
              {state === 'busy' ? t('Menghubungi server…') : state === 'ok' ? t('Tersambung') : state === 'error' ? t('Belum tersambung') : link ? t('Server tersimpan') : t('Sambungkan server Kirimrasa Web')}
            </p>
            <p className={`text-[13px] leading-snug ${state === 'error' ? 'text-rose-500' : 'text-slate-500 dark:text-slate-400'}`}>
              {state === 'busy'
                ? t('Server yang tidur butuh sampai satu menit untuk bangun.')
                : serverMsg && state === 'error'
                  ? serverMsg.text
                  : state === 'ok'
                    ? [link?.url.replace(/^https?:\/\//, ''), serverMsg?.text].filter(Boolean).join(' · ')
                    : t('Alamat dan kata sandi hanya disimpan di HP ini.')}
            </p>
          </div>
        </motion.div>

        <p className={sectionTitle}>{t("Server")}</p>
        {link && !editing ? (
          <div className={`${card} flex items-center gap-3 px-4 min-h-[52px]`}>
            <span className="flex-1 min-w-0 text-[15px] truncate">{link.url.replace(/^https?:\/\//, '')}</span>
            {state === 'error' && (
              <button type="button" onClick={() => loadAccounts(link)} className={`${secondary} inline-flex items-center gap-1 text-blue-600 dark:text-cyan-400`}>
                <RefreshCw className="w-3.5 h-3.5" />{t('Coba lagi')}
              </button>
            )}
            <button type="button" onClick={() => setEditing(true)} className={`${secondary} inline-flex items-center gap-1`}>
              <Pencil className="w-3.5 h-3.5" />{t('Ubah')}
            </button>
          </div>
        ) : (
          <motion.div initial={link ? { opacity: 0, y: -6 } : false} animate={{ opacity: 1, y: 0 }} transition={enter}>
        <div className={`${card} overflow-hidden divide-y divide-slate-100 dark:divide-white/[0.07]`}>
          <label className="flex items-center gap-3 px-4 min-h-[52px]">
            <span className="w-24 shrink-0 text-[15px]">{t("Alamat")}</span>
            <input
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              aria-label={t("Alamat server")}
              placeholder="kirimrasa-xxxx.onrender.com"
              inputMode="url"
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              className={field}
            />
          </label>
          <label className="flex items-center gap-3 px-4 min-h-[52px]">
            <span className="w-24 shrink-0 text-[15px]">{t("Kata sandi")}</span>
            <input
              type={showPw ? 'text' : 'password'}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && handleTest()}
              aria-label={t("Kata sandi server")}
              placeholder={t("APP_PASSWORD atau API_KEY")}
              autoComplete="off"
              autoCapitalize="none"
              spellCheck={false}
              className={field}
            />
            <button type="button" onClick={() => setShowPw((v) => !v)} aria-label={showPw ? t('Sembunyikan kata sandi') : t('Tampilkan kata sandi')} className="press -mr-2 w-11 h-11 flex items-center justify-center text-slate-400">
              {showPw ? <EyeOff className="w-[18px] h-[18px]" /> : <Eye className="w-[18px] h-[18px]" />}
            </button>
          </label>
        </div>
        <div className="mt-3 flex items-center gap-2">
          <motion.button whileTap={{ scale: 0.97 }} type="button" onClick={handleTest} disabled={testing} className={`${primary} flex-1 py-3`}>
            {testing ? <Loader2 className="w-4 h-4 animate-spin" /> : <Server className="w-4 h-4" />}
            {testing ? t('Menghubungi server…') : t('Tes koneksi')}
          </motion.button>
          {link && <button type="button" onClick={handleForget} className={`${secondary} py-3`}>{t("Lupakan")}</button>}
        </div>
          </motion.div>
        )}

        <AnimatePresence initial={false}>
          {link && accounts && !editing && (
            <motion.div
              key="accounts"
              initial={{ opacity: 0, y: 12 }}
              animate={{ opacity: 1, y: 0, transition: enter }}
              exit={{ opacity: 0, transition: { duration: 0.12 } }}
            >
              <p className={sectionTitle}>{t("Akun WhatsApp")}</p>
              <div className={`${card} divide-y divide-slate-100 dark:divide-white/[0.07] overflow-hidden`}>
                {accounts.map((a, i) => (
                  <motion.div key={a.id} initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0, transition: { ...enter, delay: 0.05 + i * 0.05 } }} className="px-4 py-3">
                    <div className="flex items-center gap-3 min-h-[40px]">
                      <span className={`w-[34px] h-[34px] rounded-[10px] flex items-center justify-center text-white shrink-0 transition-colors duration-300 ${isLinked(a) ? 'bg-emerald-500' : 'bg-slate-300 dark:bg-slate-600'}`}>
                        <AnimatePresence mode="popLayout" initial={false}>
                          <motion.span key={isLinked(a) ? 'on' : 'off'} initial={{ scale: 0.3 }} animate={{ scale: 1 }} transition={{ type: 'spring', stiffness: 500, damping: 18 }} className="flex">
                            {isLinked(a) ? <Check className="w-4 h-4" strokeWidth={3} /> : <Smartphone className="w-4 h-4" />}
                          </motion.span>
                        </AnimatePresence>
                      </span>
                      <div className="flex-1 min-w-0">
                        <p className="text-[15px] font-semibold">{accountName(a.id)}</p>
                        <p className={`text-xs ${isLinked(a) ? 'text-emerald-600 dark:text-emerald-400' : 'text-slate-500 dark:text-slate-400'}`}>
                          {statusText(a)}{a.phone ? ` · +${a.phone}` : ''}
                        </p>
                      </div>
                      {confirmOff === a.id ? (
                        <>
                          <button type="button" onClick={() => setConfirmOff(null)} className={secondary}>{t("Batal")}</button>
                          <button type="button" onClick={() => handleDisconnect(a.id)} className="press px-3 py-1.5 rounded-full text-[13px] font-semibold text-white bg-rose-500">{t("Putuskan")}</button>
                        </>
                      ) : isLinked(a) ? (
                        <>
                          <motion.button whileTap={{ scale: 0.95 }} type="button" onClick={() => testReady(a.id)} disabled={ready[a.id] === 'busy'} className="press inline-flex items-center gap-1 px-3 py-1.5 rounded-full text-[13px] font-semibold text-emerald-700 dark:text-emerald-300 bg-emerald-500/10">
                            {ready[a.id] === 'busy' ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Activity className="w-3.5 h-3.5" />}
                            {t('Tes kesiapan')}
                          </motion.button>
                          <button type="button" onClick={() => setConfirmOff(a.id)} aria-label={t('Putuskan {name}', { name: accountName(a.id) })} className="press w-9 h-9 rounded-full flex items-center justify-center text-slate-400"><X className="w-4 h-4" /></button>
                        </>
                      ) : pairing?.id !== a.id ? (
                        <motion.button whileTap={{ scale: 0.95 }} type="button" onClick={() => setPairing({ id: a.id, phone: getRememberedPhone(a.id) || (a.phone ? `+${a.phone}` : '') })} className="press px-3.5 py-1.5 rounded-full text-[13px] font-semibold text-white bg-blue-600 dark:bg-blue-500">{t("Sambungkan")}</motion.button>
                      ) : (
                        <button type="button" aria-label={t('Batal')} onClick={() => setPairing(null)} className="press w-9 h-9 rounded-full flex items-center justify-center text-slate-400"><X className="w-4 h-4" /></button>
                      )}
                    </div>

                    <AnimatePresence initial={false}>
                      {(ready[a.id] === 'ok' || ready[a.id] === 'no') && confirmOff !== a.id && (
                        <motion.p
                          key={`ready-${ready[a.id]}`}
                          initial={{ height: 0, opacity: 0 }}
                          animate={{ height: 'auto', opacity: 1 }}
                          exit={{ height: 0, opacity: 0, transition: { duration: 0.12 } }}
                          className={`overflow-hidden text-xs ${ready[a.id] === 'ok' ? 'text-emerald-600 dark:text-emerald-400' : 'text-amber-600 dark:text-amber-400'}`}
                        >
                          <span className="block pt-1.5">
                            {ready[a.id] === 'ok' ? t('Siap mengirim. WhatsApp ini tersambung ke server.') : t('Belum siap. Buka WhatsApp di HP itu sebentar, lalu tes lagi. Kalau tetap gagal, sambungkan ulang.')}
                          </span>
                        </motion.p>
                      )}
                      {confirmOff === a.id && (
                        <motion.p initial={{ height: 0, opacity: 0 }} animate={{ height: 'auto', opacity: 1 }} exit={{ height: 0, opacity: 0, transition: { duration: 0.12 } }} className="overflow-hidden text-xs text-slate-500 dark:text-slate-400">
                          <span className="block pt-1.5">{t("WhatsApp akan keluar dari server. Untuk memakainya lagi, sambungkan ulang dengan kode baru.")}</span>
                        </motion.p>
                      )}
                      {pairing?.id === a.id && (
                        <motion.div
                          key="pair"
                          initial={{ height: 0, opacity: 0 }}
                          animate={{ height: 'auto', opacity: 1, transition: enter }}
                          exit={{ height: 0, opacity: 0, transition: { duration: 0.15, ease: [0.7, 0, 0.84, 0] } }}
                          className="overflow-hidden"
                        >
                          <div className="pt-3 space-y-2">
                            {!pairing.code || pairing.expired ? (
                              <>
                                <div className="relative">
                                <input
                                  autoFocus
                                  onFocus={(e) => e.target.select()}
                                  value={pairing.phone}
                                  onChange={(e) => setPairing({ ...pairing, phone: e.target.value })}
                                  onKeyDown={(e) => e.key === 'Enter' && handleRequestCode()}
                                  aria-label={t("Nomor WhatsApp")}
                                  placeholder={t("Nomor WhatsApp, misal 62812… atau 90532…")}
                                  inputMode="tel"
                                  className={`${input} pr-11`}
                                />
                                {pairing.phone && (
                                  <button type="button" aria-label={t('Hapus nomor')} onClick={() => setPairing({ ...pairing, phone: '', error: undefined })} className="press absolute right-1 top-1/2 -translate-y-1/2 w-9 h-9 rounded-full flex items-center justify-center text-slate-400">
                                    <X className="w-4 h-4" />
                                  </button>
                                )}
                                </div>
                                <motion.button whileTap={{ scale: 0.97 }} type="button" onClick={handleRequestCode} disabled={pairing.busy} className={`${primary} w-full`}>
                                  {pairing.busy && <Loader2 className="w-4 h-4 animate-spin" />}
                                  {pairing.expired ? t('Minta kode baru') : t('Minta kode')}
                                </motion.button>
                                {pairing.expired && !pairing.error && <p className="text-xs text-amber-600 dark:text-amber-400 text-center">{t("Kode sudah kedaluwarsa. Minta kode baru.")}</p>}
                              </>
                            ) : (
                              <div className="rounded-2xl bg-slate-50 dark:bg-white/[0.05] p-4 text-center">
                                <p className="text-xs text-slate-500 dark:text-slate-400">{t("Kode penyambung")}</p>
                                <p className="my-2 flex justify-center gap-1" data-testid="pairing-code" aria-label={pairing.code}>
                                  {(pairing.code.length === 8 ? `${pairing.code.slice(0, 4)}-${pairing.code.slice(4)}` : pairing.code).split('').map((ch, j) => (
                                    <motion.span
                                      key={`${pairing.code}-${j}`}
                                      initial={{ opacity: 0, y: 8 }}
                                      animate={{ opacity: 1, y: 0 }}
                                      transition={{ delay: j * 0.035, duration: 0.2, ease: [0.16, 1, 0.3, 1] }}
                                      className={ch === '-' ? 'w-3 self-center text-slate-300 text-xl' : 'w-8 h-11 rounded-lg bg-white dark:bg-white/10 border border-slate-200 dark:border-white/10 flex items-center justify-center font-mono text-[22px] font-bold select-all'}
                                    >
                                      {ch}
                                    </motion.span>
                                  ))}
                                </p>
                                <p className="mb-3 text-xs text-slate-500 dark:text-slate-400">
                                  {t('Untuk {phone}', { phone: pairing.phone })} ·{' '}
                                  <button type="button" onClick={() => setPairing({ ...pairing, code: undefined, expired: false, error: undefined })} className="font-semibold text-blue-600 dark:text-cyan-400">
                                    {t('Ganti nomor')}
                                  </button>
                                </p>
                                <motion.button
                                  whileTap={{ scale: 0.97 }}
                                  type="button"
                                  onClick={async () => {
                                    await copyCode(pairing.code!);
                                    openWa(a.id);
                                  }}
                                  className="press mb-3 w-full inline-flex items-center justify-center gap-2 py-3 rounded-full text-[15px] font-semibold text-white bg-[#25D366]"
                                >
                                  <AnimatePresence mode="popLayout" initial={false}>
                                    <motion.span key={copied ? 'ok' : 'copy'} initial={{ scale: 0.5, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} exit={{ scale: 0.5, opacity: 0, transition: { duration: 0.1 } }} transition={{ type: 'spring', stiffness: 500, damping: 22 }} className="flex">
                                      {copied ? <Check className="w-4 h-4" strokeWidth={3} /> : <Copy className="w-4 h-4" />}
                                    </motion.span>
                                  </AnimatePresence>
                                  {copied ? t('Tersalin, membuka WhatsApp…') : a.id === 'business' ? t('Salin & buka WA Business') : t('Salin & buka WhatsApp')}
                                </motion.button>
                                {openError && <p className="mb-2 text-xs text-rose-500">{openError}</p>}
                                <ol className="text-left text-[13px] text-slate-600 dark:text-slate-300 list-decimal pl-5 space-y-0.5">
                                  <li>{t("Buka WhatsApp di HP dengan nomor itu.")}</li>
                                  <li>{t("Ketuk Setelan (atau titik tiga) → Perangkat tertaut → Tautkan perangkat.")}</li>
                                  <li>{t("Ketuk \"Tautkan dengan nomor telepon\", lalu tempel atau ketik kode ini.")}</li>
                                </ol>
                                <p className="mt-3 inline-flex items-center gap-1.5 text-xs text-slate-500 dark:text-slate-400">
                                  <Loader2 className="w-3.5 h-3.5 animate-spin" />{t("Menunggu WhatsApp…")}
                                </p>
                              </div>
                            )}
                            {pairing.error && <p className="text-xs text-rose-500 text-center">{pairing.error}</p>}
                          </div>
                        </motion.div>
                      )}
                    </AnimatePresence>
                  </motion.div>
                ))}
              </div>
              {!accounts.some(isLinked) && !pairing && (
                <p className="mt-2 px-1 text-xs text-slate-500 dark:text-slate-400">
                  {t('Sudah menautkan WhatsApp di aplikasi Kirimrasa? Sapa memakainya otomatis kalau servernya sama dan sudah diperbarui (Deploy latest commit). Kalau tetap belum muncul, tautkan sekali di sini.')}
                </p>
              )}
              <AnimatePresence>
                {accounts.some(isLinked) && !pairing && (
                  <motion.p
                    initial={{ opacity: 0, scale: 0.9 }}
                    animate={{ opacity: 1, scale: 1 }}
                    exit={{ opacity: 0 }}
                    transition={{ type: 'spring', stiffness: 420, damping: 24 }}
                    className="mt-3 flex justify-center items-center gap-1.5 text-[13px] font-semibold text-emerald-600 dark:text-emerald-400"
                  >
                    <CheckCircle2 className="w-4 h-4" />{t("Siap dipakai untuk Sapa banyak")}
                  </motion.p>
                )}
              </AnimatePresence>
              <AnimatePresence>
                {accountNote && (
                  <motion.p
                    initial={{ opacity: 0, y: 6 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0 }}
                    className="mt-2 flex justify-center gap-1.5 text-[13px] text-emerald-700 dark:text-emerald-300 text-center"
                  >
                    <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />{accountNote}
                  </motion.p>
                )}
              </AnimatePresence>
              {accountError && <p className="mt-2 text-xs text-rose-500 text-center">{accountError}</p>}
            </motion.div>
          )}
        </AnimatePresence>
      </div>
    </Sheet>
  );
};
