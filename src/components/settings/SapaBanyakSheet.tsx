import React, { useEffect, useState } from 'react';
import { t } from '../../i18n';
import { CheckCircle2, Loader2, Server, Smartphone } from 'lucide-react';
import { Sheet } from '../ui/Sheet';
import {
  disconnectWa, errorText, getServerLink, getWaAccounts, isLinked, normalizeServerUrl, requestPairingCode,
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

  const showAccounts = (list: WaAccount[] | null) => {
    setAccounts(list);
    onAccounts(list);
  };

  const loadAccounts = async (l: ServerLink) => {
    try {
      showAccounts(await getWaAccounts(l));
      setServerMsg({ ok: true, text: t('Tersambung') });
    } catch (err) {
      showAccounts(null);
      setServerMsg({ ok: false, text: errorText(err) });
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
    if (l) loadAccounts(l);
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
      setServerMsg({ ok: true, text: me.version ? t('Tersambung (server v{v})', { v: me.version }) : t('Tersambung') });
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
    showAccounts(null);
  };

  const handleRequestCode = async () => {
    if (!link || !pairing) return;
    if (!pairing.phone.trim()) return setPairing({ ...pairing, error: t('Tulis nomor WhatsApp yang akan disambungkan.') });
    setPairing({ ...pairing, busy: true, error: undefined, code: undefined, expired: false });
    try {
      const { code } = await requestPairingCode(link, pairing.id, pairing.phone.trim());
      setPairing({ ...pairing, busy: false, error: undefined, expired: false, code });
    } catch (err) {
      if (err instanceof SapaBanyakError && err.code === 'ALREADY_CONNECTED') {
        setPairing(null);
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

  return (
    <Sheet isOpen={isOpen} onClose={onClose} labelledBy="sapa-banyak-title">
      <div className="px-4 pb-6 pt-1 overflow-y-auto">
        <h2 id="sapa-banyak-title" className="text-center text-[17px] font-bold mb-1">{t("Sapa banyak")}</h2>
        <p className="text-center text-[13px] text-slate-500 dark:text-slate-400 mb-2">
          {t("Kirim lewat server Kirimrasa Web milik Anda. Alamat dan kata sandi hanya disimpan di HP ini.")}
        </p>

        <p className={sectionTitle}>{t("Server")}</p>
        <div className={`${card} p-3 space-y-2`}>
          <input
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            aria-label={t("Alamat server")}
            placeholder={t("Alamat server, misal kirimrasa.onrender.com")}
            inputMode="url"
            autoCapitalize="none"
            autoCorrect="off"
            className={input}
          />
          <input
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && handleTest()}
            aria-label={t("Kata sandi server")}
            placeholder={t("Kata sandi (APP_PASSWORD atau API_KEY)")}
            autoComplete="off"
            className={input}
          />
          <div className="flex items-center gap-2">
            <button type="button" onClick={handleTest} disabled={testing} className={`${primary} flex-1`}>
              {testing ? <Loader2 className="w-4 h-4 animate-spin" /> : <Server className="w-4 h-4" />}
              {testing ? t('Menghubungi server…') : t('Tes koneksi')}
            </button>
            {link && <button type="button" onClick={handleForget} className={secondary}>{t("Lupakan")}</button>}
          </div>
          {testing && <p className="text-xs text-slate-500 dark:text-slate-400 text-center">{t("Server yang tidur butuh sampai satu menit untuk bangun.")}</p>}
          {serverMsg && (
            <p role="status" className={`text-xs text-center ${serverMsg.ok ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-500'}`}>
              {serverMsg.text}
            </p>
          )}
        </div>

        {link && accounts && (
          <>
            <p className={sectionTitle}>{t("Akun WhatsApp")}</p>
            <div className={`${card} divide-y divide-slate-100 dark:divide-white/[0.07] overflow-hidden`}>
              {accounts.map((a) => (
                <div key={a.id} className="px-4 py-2.5">
                  <div className="flex items-center gap-3 min-h-[36px]">
                    <span className={`w-[30px] h-[30px] rounded-lg flex items-center justify-center text-white shrink-0 ${isLinked(a) ? 'bg-emerald-500' : 'bg-slate-400'}`}>
                      <Smartphone className="w-4 h-4" />
                    </span>
                    <div className="flex-1 min-w-0">
                      <p className="text-[15px] font-medium">{accountName(a.id)}</p>
                      <p className="text-xs text-slate-500 dark:text-slate-400">
                        {statusText(a)}{a.phone ? ` · +${a.phone}` : ''}
                      </p>
                    </div>
                    {confirmOff === a.id ? (
                      <>
                        <button type="button" onClick={() => setConfirmOff(null)} className={secondary}>{t("Batal")}</button>
                        <button type="button" onClick={() => handleDisconnect(a.id)} className="press px-3 py-1.5 rounded-full text-[13px] font-semibold text-white bg-rose-500">{t("Putuskan")}</button>
                      </>
                    ) : isLinked(a) ? (
                      <button type="button" onClick={() => setConfirmOff(a.id)} className={`${secondary} text-rose-500 dark:text-rose-400`}>{t("Putuskan")}</button>
                    ) : pairing?.id !== a.id ? (
                      <button type="button" onClick={() => setPairing({ id: a.id, phone: '' })} className="press px-3 py-1.5 rounded-full text-[13px] font-semibold text-white bg-blue-600 dark:bg-blue-500">{t("Sambungkan")}</button>
                    ) : null}
                  </div>

                  {confirmOff === a.id && (
                    <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">{t("WhatsApp akan keluar dari server. Untuk memakainya lagi, sambungkan ulang dengan kode baru.")}</p>
                  )}

                  {pairing?.id === a.id && (
                    <div className="mt-2 space-y-2">
                      {!pairing.code || pairing.expired ? (
                        <>
                          <input
                            value={pairing.phone}
                            onChange={(e) => setPairing({ ...pairing, phone: e.target.value })}
                            onKeyDown={(e) => e.key === 'Enter' && handleRequestCode()}
                            aria-label={t("Nomor WhatsApp")}
                            placeholder={t("Nomor WhatsApp, misal 62812… atau 90532…")}
                            inputMode="tel"
                            className={input}
                          />
                          <div className="flex gap-2">
                            <button type="button" onClick={() => setPairing(null)} className={secondary}>{t("Batal")}</button>
                            <button type="button" onClick={handleRequestCode} disabled={pairing.busy} className={`${primary} flex-1`}>
                              {pairing.busy && <Loader2 className="w-4 h-4 animate-spin" />}
                              {pairing.expired ? t('Minta kode baru') : t('Minta kode')}
                            </button>
                          </div>
                          {pairing.expired && !pairing.error && <p className="text-xs text-amber-600 dark:text-amber-400 text-center">{t("Kode sudah kedaluwarsa. Minta kode baru.")}</p>}
                        </>
                      ) : (
                        <div className="rounded-2xl bg-slate-50 dark:bg-white/[0.05] p-3 text-center">
                          <p className="text-xs text-slate-500 dark:text-slate-400">{t("Kode penyambung")}</p>
                          <p className="my-1 font-mono text-[28px] font-bold tracking-[0.15em] select-all" data-testid="pairing-code">
                            {pairing.code.length === 8 ? `${pairing.code.slice(0, 4)}-${pairing.code.slice(4)}` : pairing.code}
                          </p>
                          <ol className="text-left text-[13px] text-slate-600 dark:text-slate-300 list-decimal pl-5 space-y-0.5">
                            <li>{t("Buka WhatsApp di HP dengan nomor itu.")}</li>
                            <li>{t("Ketuk Setelan (atau titik tiga) → Perangkat tertaut → Tautkan perangkat.")}</li>
                            <li>{t("Ketuk \"Tautkan dengan nomor telepon\", lalu ketik kode ini.")}</li>
                          </ol>
                          <p className="mt-2 inline-flex items-center gap-1.5 text-xs text-slate-500 dark:text-slate-400">
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />{t("Menunggu WhatsApp…")}
                          </p>
                          <div>
                            <button type="button" onClick={() => setPairing(null)} className={secondary}>{t("Batal")}</button>
                          </div>
                        </div>
                      )}
                      {pairing.error && <p className="text-xs text-rose-500 text-center">{pairing.error}</p>}
                    </div>
                  )}
                </div>
              ))}
            </div>
            {accounts.some(isLinked) && !pairing && (
              <p className="mt-2 inline-flex w-full justify-center items-center gap-1.5 text-xs text-emerald-600 dark:text-emerald-400">
                <CheckCircle2 className="w-3.5 h-3.5" />{t("Siap dipakai untuk Sapa banyak")}
              </p>
            )}
            {accountError && <p className="mt-2 text-xs text-rose-500 text-center">{accountError}</p>}
          </>
        )}
      </div>
    </Sheet>
  );
};
