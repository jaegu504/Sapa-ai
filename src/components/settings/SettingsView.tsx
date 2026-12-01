import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { t } from '../../i18n';
import { AnimatePresence, motion } from 'motion/react';
import {
  Bell,
  Globe,
  ChevronRight,
  Download,
  HelpCircle,
  Info,
  KeyRound,
  Palette,
  Repeat,
  Rocket,
  ShieldCheck,
  MessageCircle,
  Gauge,
  Hourglass,
  Send,
  Server,
  Smartphone,
  Tag,
  Trash2,
  Upload,
} from 'lucide-react';
import type { ThemePreference } from '../../services/themeService';
import type { UiLanguage } from '../../i18n';
import { CURRENT_APP_VERSION } from '../../services/updateService';
import { getDefaultCycleDays, setDefaultCycleDays } from '../../services/settingsService';
import {
  DAILY_LIMIT_OPTIONS, GAP_DAY_OPTIONS, getDailyLimit, getGapDays, getServerLink, getWaAccounts, isLinked, isSapaBanyakEnabled,
  setDailyLimit, setGapDays, setSapaBanyakEnabled, type WaAccount,
} from '../../services/sapaBanyakService';
import { SapaBanyakSheet, accountName } from './SapaBanyakSheet';
import { Switch } from '../ui/Switch';

export interface SettingsViewProps {
  contactsCount: number;
  themePreference: ThemePreference;
  onThemeChange: (theme: ThemePreference) => void;
  uiLanguage: UiLanguage;
  onLanguageChange: (lang: UiLanguage) => void;
  digestTime: string;
  onDigestTimeChange: (time: string) => void;
  hasUpdate: boolean;
  latestVersion?: string;
  isCheckingUpdate: boolean;
  onCheckUpdate: () => void;
  onOpenUpdate: () => void;
  onOpenLabels: () => void;
  /** Sapa banyak sheet; the open state lives in App so the Android back button can close it. */
  isSapaBanyakOpen: boolean;
  onSapaBanyakOpenChange: (open: boolean) => void;
  onOpenBulkReplies?: () => void;
  onOpenKirimrasaImport?: () => void;
  onOpenSendSafety?: () => void;
  onImportPhone: () => void;
  onExportBackup: () => void;
  onRestoreBackup: (jsonText: string) => void;
  onReplayTutorial: () => void;
  onResetData: () => void;
  apiKeyInput: string;
  onApiKeyInputChange: (value: string) => void;
  isApiKeySaved: boolean;
  onSaveApiKey: () => void;
}

// Accepts "sil", "SIL" and "SİL" alike (Turkish dotted/dotless i).
const confirmWord = (x: string) => x.trim().toLocaleUpperCase('tr-TR').replace(/İ/g, 'I');

const CYCLE_OPTIONS = [7, 14, 15, 30, 60, 90];

const Group: React.FC<{ title?: string; children: React.ReactNode }> = ({ title, children }) => (
  <section>
    {title && <p className="px-4 mb-1.5 text-xs font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">{title}</p>}
    <div className="rounded-[20px] bg-white/90 dark:bg-[#1C1C1E]/85 border border-white/80 dark:border-white/10 overflow-hidden divide-y divide-slate-100 dark:divide-white/[0.07]">
      {children}
    </div>
  </section>
);

const rowIn = { hidden: { opacity: 0, y: -6 }, shown: { opacity: 1, y: 0, transition: { duration: 0.22, ease: [0.16, 1, 0.3, 1] } } } as const;

/** Row value with a small status dot (green = ok, amber = needs attention, grey = not set). */
const StatusValue: React.FC<{ tone: 'ok' | 'warn' | 'idle'; text: string }> = ({ tone, text }) => (
  <span className="inline-flex items-center gap-1.5">
    <span className={`w-2 h-2 rounded-full ${tone === 'ok' ? 'bg-emerald-500' : tone === 'warn' ? 'bg-amber-500' : 'bg-slate-300 dark:bg-slate-600'}`} />
    {text}
  </span>
);

const Icon: React.FC<{ color: string; children: React.ReactNode }> = ({ color, children }) => (
  <span className={`w-[30px] h-[30px] rounded-lg flex items-center justify-center text-white shrink-0 ${color}`}>{children}</span>
);

const Row: React.FC<{
  icon: React.ReactNode;
  label: string;
  value?: React.ReactNode;
  onClick?: () => void;
  danger?: boolean;
  children?: React.ReactNode;
}> = ({ icon, label, value, onClick, danger, children }) => {
  const content = (
    <>
      {icon}
      <span className={`flex-1 text-left text-[15px] ${danger ? 'text-rose-600 dark:text-rose-400 font-semibold' : ''}`}>{label}</span>
      {children ?? (
        <>
          {value !== undefined && <span className="text-[15px] text-slate-500 dark:text-slate-400">{value}</span>}
          {onClick && !danger && <ChevronRight className="w-4 h-4 text-slate-300 dark:text-slate-600" />}
        </>
      )}
    </>
  );
  return onClick ? (
    <button type="button" onClick={onClick} className="w-full flex items-center gap-3 px-4 py-2.5 min-h-[52px] active:bg-slate-50 dark:active:bg-white/5">
      {content}
    </button>
  ) : (
    <div className="flex items-center gap-3 px-4 py-2.5 min-h-[52px]">{content}</div>
  );
};

export const SettingsView: React.FC<SettingsViewProps> = (props) => {
  const fileRef = useRef<HTMLInputElement>(null);
  const [defaultCycle, setDefaultCycle] = useState<number>(() => getDefaultCycleDays());
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [resetStep, setResetStep] = useState<0 | 1>(0);
  const [resetText, setResetText] = useState('');
  const [banyakOn, setBanyakOn] = useState(() => isSapaBanyakEnabled());
  const [hasServer, setHasServer] = useState(() => !!getServerLink());
  const [waAccounts, setWaAccounts] = useState<WaAccount[] | null>(null);
  const [dailyLimit, setDailyLimitState] = useState(() => getDailyLimit());
  const [gapDays, setGapDaysState] = useState(() => getGapDays());

  // One quiet status check so the rows can say "Tersambung" / "Pribadi siap" (also wakes a sleeping server).
  useEffect(() => {
    const link = banyakOn ? getServerLink() : null;
    if (!link) return;
    let alive = true;
    getWaAccounts(link).then((a) => alive && setWaAccounts(a)).catch(() => alive && setWaAccounts(null));
    return () => {
      alive = false;
    };
  }, [banyakOn]);

  const linkedWa = (waAccounts ?? []).filter(isLinked);
  const toggleBanyak = (on: boolean) => {
    setSapaBanyakEnabled(on);
    setBanyakOn(on);
  };
  useEffect(() => {
    if (!props.isSapaBanyakOpen) setHasServer(!!getServerLink());
  }, [props.isSapaBanyakOpen]);

  const themes: { id: ThemePreference; label: string }[] = [
    { id: 'light', label: t('Terang') },
    { id: 'dark', label: t('Gelap') },
    { id: 'system', label: t('Otomatis') },
  ];

  const handleFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (file) file.text().then(props.onRestoreBackup);
  };

  return (
    <div className="w-full max-w-2xl mx-auto px-4 pt-3 pb-32 space-y-6 text-slate-900 dark:text-white">
      <h1 className="text-[32px] leading-tight font-extrabold tracking-tight">{t("Pengaturan")}</h1>

      <div data-tour="settings-sapa-banyak">
      <Group title={t("Sapa banyak · Beta")}>
        {/* The whole row toggles; the switch alone is too small a target. */}
        <div role="presentation" className="cursor-pointer" onClick={() => toggleBanyak(!banyakOn)}>
          <Row icon={<Icon color="bg-emerald-500"><Send className="w-4 h-4" /></Icon>} label={t("Sapa banyak")}>
            <Switch checked={banyakOn} onChange={toggleBanyak} label={t("Sapa banyak")} />
          </Row>
        </div>
        <AnimatePresence initial={false}>
          {banyakOn && (
            <motion.div
              key="banyak-rows"
              initial={{ height: 0, opacity: 0 }}
              animate={{ height: 'auto', opacity: 1, transition: { duration: 0.28, ease: [0.16, 1, 0.3, 1] } }}
              exit={{ height: 0, opacity: 0, transition: { duration: 0.15, ease: [0.7, 0, 0.84, 0] } }}
              className="overflow-hidden"
            >
              <motion.div
                initial="hidden"
                animate="shown"
                variants={{ shown: { transition: { staggerChildren: 0.04, delayChildren: 0.05 } } }}
                className="divide-y divide-slate-100 dark:divide-white/[0.07] border-t border-slate-100 dark:border-white/[0.07]"
              >
                <motion.div variants={rowIn}>
                  <Row
                    icon={<Icon color="bg-slate-500"><Server className="w-4 h-4" /></Icon>}
                    label={t("Server")}
                    value={<StatusValue tone={!hasServer ? 'idle' : waAccounts ? 'ok' : 'warn'} text={!hasServer ? t('Belum diatur') : waAccounts ? t('Tersambung') : t('Belum tersambung')} />}
                    onClick={() => props.onSapaBanyakOpenChange(true)}
                  />
                </motion.div>
                <motion.div variants={rowIn}>
                  <Row
                    icon={<Icon color="bg-green-500"><Smartphone className="w-4 h-4" /></Icon>}
                    label={t("Akun WhatsApp")}
                    value={
                      <StatusValue
                        tone={linkedWa.length ? 'ok' : 'idle'}
                        text={linkedWa.length ? t('{name} siap', { name: linkedWa.map((a) => accountName(a.id)).join(' + ') }) : t('Belum tersambung')}
                      />
                    }
                    onClick={() => props.onSapaBanyakOpenChange(true)}
                  />
                </motion.div>
                {hasServer && props.onOpenBulkReplies && (
                  <motion.div variants={rowIn}>
                    <Row icon={<Icon color="bg-blue-500"><MessageCircle className="w-4 h-4" /></Icon>} label={t("Balasan")} onClick={props.onOpenBulkReplies} />
                  </motion.div>
                )}
                {hasServer && props.onOpenSendSafety && (
                  <motion.div variants={rowIn}>
                    <Row icon={<Icon color="bg-teal-600"><ShieldCheck className="w-4 h-4" /></Icon>} label={t("Keamanan pengiriman")} onClick={props.onOpenSendSafety} />
                  </motion.div>
                )}
                <motion.div variants={rowIn}>
                  <Row icon={<Icon color="bg-orange-500"><Gauge className="w-4 h-4" /></Icon>} label={t("Batas per hari")}>
                    <select
                      aria-label={t("Batas pesan per hari")}
                      value={dailyLimit}
                      onChange={(e) => {
                        setDailyLimit(Number(e.target.value));
                        setDailyLimitState(Number(e.target.value));
                      }}
                      className="px-2.5 py-1 rounded-lg text-[15px] bg-slate-100 dark:bg-white/10 text-slate-700 dark:text-slate-200 focus:outline-none">
                      {DAILY_LIMIT_OPTIONS.map((n) => <option key={n} value={n}>{t('{n} pesan', { n })}</option>)}
                    </select>
                  </Row>
                </motion.div>
                <motion.div variants={rowIn}>
                  <Row icon={<Icon color="bg-purple-500"><Hourglass className="w-4 h-4" /></Icon>} label={t("Jeda per orang")}>
                    <select
                      aria-label={t("Jeda sebelum orang yang sama dikirimi pesan massal lagi")}
                      value={gapDays}
                      onChange={(e) => {
                        setGapDays(Number(e.target.value));
                        setGapDaysState(Number(e.target.value));
                      }}
                      className="px-2.5 py-1 rounded-lg text-[15px] bg-slate-100 dark:bg-white/10 text-slate-700 dark:text-slate-200 focus:outline-none">
                      {GAP_DAY_OPTIONS.map((n) => <option key={n} value={n}>{n ? t('{n} hari', { n }) : t('Tanpa jeda')}</option>)}
                    </select>
                  </Row>
                </motion.div>
              </motion.div>
            </motion.div>
          )}
        </AnimatePresence>
      </Group>
      </div>
      {!banyakOn && <p className="-mt-4 px-4 text-xs text-slate-500 dark:text-slate-400">{t("Kirim pesan personal ke banyak orang lewat server Kirimrasa Web Anda.")}</p>}
      {createPortal(
        <SapaBanyakSheet
          isOpen={props.isSapaBanyakOpen}
          onClose={() => props.onSapaBanyakOpenChange(false)}
          onAccounts={(a) => {
            setWaAccounts(a);
            setHasServer(!!getServerLink());
          }}
        />,
        document.body,
      )}

      <Group title={t("Umum")}>
        <Row icon={<Icon color="bg-indigo-500"><Palette className="w-4 h-4" /></Icon>} label={t("Tema")}>
          <div className="flex p-0.5 rounded-full bg-slate-200/70 dark:bg-white/10" role="radiogroup" aria-label={t("Tema")}>
            {themes.map((t) => (
              <button
                key={t.id}
                type="button"
                role="radio"
                aria-checked={props.themePreference === t.id}
                aria-label={`Mode ${t.label}`}
                onClick={() => props.onThemeChange(t.id)}
                className={`relative px-2.5 py-1 rounded-full text-[12.5px] font-semibold ${
                  props.themePreference === t.id ? 'text-slate-900 dark:text-white' : 'text-slate-500 dark:text-slate-400'
                }`}
              >
                {props.themePreference === t.id && (
                  <motion.span layoutId="theme-pill" className="absolute inset-0 rounded-full bg-white dark:bg-white/20 shadow-sm" transition={{ type: 'spring', damping: 30, stiffness: 400 }} />
                )}
                <span className="relative">{t.label}</span>
              </button>
            ))}
          </div>
        </Row>
        <Row icon={<Icon color="bg-sky-500"><Globe className="w-4 h-4" /></Icon>} label={t('Bahasa')}>
          <div className="flex p-0.5 rounded-full bg-slate-200/70 dark:bg-white/10" role="radiogroup" aria-label={t('Bahasa')}>
            {(['id', 'tr'] as const).map((lang) => (
              <button
                key={lang}
                type="button"
                role="radio"
                aria-checked={props.uiLanguage === lang}
                onClick={() => props.onLanguageChange(lang)}
                className={`px-2.5 py-1 rounded-full text-[12.5px] font-semibold whitespace-nowrap ${
                  props.uiLanguage === lang ? 'bg-white dark:bg-white/20 text-slate-900 dark:text-white shadow-sm' : 'text-slate-500 dark:text-slate-400'
                }`}
              >
                {lang === 'id' ? '🇮🇩 Indonesia' : '🇹🇷 Türkçe'}
              </button>
            ))}
          </div>
        </Row>
        <Row icon={<Icon color="bg-rose-500"><Bell className="w-4 h-4" /></Icon>} label={t("Pengingat harian")}>
          <input
            type="time"
            aria-label={t("Jam pengingat harian")}
            value={props.digestTime}
            onChange={(e) => e.target.value && props.onDigestTimeChange(e.target.value)}
            className="px-2.5 py-1 rounded-lg text-[15px] bg-slate-100 dark:bg-white/10 text-slate-700 dark:text-slate-200 focus:outline-none"
          />
        </Row>
        <Row icon={<Icon color="bg-emerald-500"><Repeat className="w-4 h-4" /></Icon>} label={t("Ritme bawaan")}>
          <select
            aria-label={t("Ritme bawaan untuk kontak baru")}
            value={defaultCycle}
            onChange={(e) => {
              const days = Number(e.target.value);
              setDefaultCycle(days);
              setDefaultCycleDays(days);
            }}
            className="px-2.5 py-1 rounded-lg text-[15px] bg-slate-100 dark:bg-white/10 text-slate-700 dark:text-slate-200 focus:outline-none"
          >
            {[...new Set([...CYCLE_OPTIONS, defaultCycle])].sort((a, b) => a - b).map((d) => (
              <option key={d} value={d}>
                {t('Tiap {n} hari', { n: d })}
              </option>
            ))}
          </select>
        </Row>
        <Row icon={<Icon color="bg-amber-500"><Tag className="w-4 h-4" /></Icon>} label={t("Label")} onClick={props.onOpenLabels} />
      </Group>

      <Group title={t("Data & cadangan")}>
        {banyakOn && props.onOpenKirimrasaImport && (
          <Row icon={<Icon color="bg-emerald-600"><Upload className="w-4 h-4" /></Icon>} label={t("Impor dari Kirimrasa")} onClick={props.onOpenKirimrasaImport} />
        )}
        <Row icon={<Icon color="bg-green-500"><Smartphone className="w-4 h-4" /></Icon>} label={t("Impor dari kontak HP")} onClick={props.onImportPhone} />
        <Row icon={<Icon color="bg-cyan-600"><Download className="w-4 h-4" /></Icon>} label={t("Simpan cadangan")} value={t('{n} kontak', { n: props.contactsCount })} onClick={props.onExportBackup} />
        <Row icon={<Icon color="bg-cyan-600"><Upload className="w-4 h-4" /></Icon>} label={t("Pulihkan cadangan")} onClick={() => fileRef.current?.click()} />
        <input ref={fileRef} type="file" accept="application/json,.json" className="hidden" data-testid="backup-file-input" onChange={handleFile} />
      </Group>

      <Group title={t("Aplikasi")}>
        <Row
          icon={<Icon color="bg-blue-500"><Rocket className="w-4 h-4" /></Icon>}
          label={t('Pembaruan')}
          onClick={props.hasUpdate ? props.onOpenUpdate : props.onCheckUpdate}
        >
          {props.hasUpdate ? (
            <span className="px-2 py-0.5 rounded-full text-xs font-bold bg-amber-500 text-white">{t('v{v} siap', { v: props.latestVersion ?? '' })}</span>
          ) : (
            <span className="text-[15px] text-slate-500 dark:text-slate-400">{props.isCheckingUpdate ? t('Memeriksa...') : `v${CURRENT_APP_VERSION}`}</span>
          )}
          <ChevronRight className="w-4 h-4 text-slate-300 dark:text-slate-600" />
        </Row>
        <Row icon={<Icon color="bg-slate-500"><HelpCircle className="w-4 h-4" /></Icon>} label={t("Ulangi tutorial")} onClick={props.onReplayTutorial} />
        <Row icon={<Icon color="bg-slate-500"><KeyRound className="w-4 h-4" /></Icon>} label={t("Lanjutan (kunci AI)")} onClick={() => setShowAdvanced((v) => !v)} />
        <AnimatePresence initial={false}>
          {showAdvanced && (
            <motion.div initial={{ height: 0, opacity: 0 }} animate={{ height: 'auto', opacity: 1 }} exit={{ height: 0, opacity: 0 }} className="overflow-hidden">
              <div className="px-4 py-3 space-y-2">
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  {t("Tidak wajib. Sapa sudah memakai AI bawaan. Isi kunci Groq atau Gemini pribadi hanya jika ingin kuota sendiri.")}
                </p>
                <input
                  type="password"
                  value={props.apiKeyInput}
                  onChange={(e) => props.onApiKeyInputChange(e.target.value)}
                  placeholder={t("gsk_... atau AIza...")}
                  aria-label={t("Kunci AI pribadi")}
                  className="w-full px-3.5 py-2 rounded-xl text-sm bg-slate-100 dark:bg-white/10 focus:outline-none focus:ring-2 focus:ring-blue-500"
                />
                <div className="flex items-center justify-between">
                  <span className="text-xs text-slate-500 dark:text-slate-400">{props.isApiKeySaved ? t('Kunci pribadi aktif') : t('Memakai AI bawaan')}</span>
                  <button type="button" onClick={props.onSaveApiKey} className="press px-4 py-1.5 rounded-full text-xs font-semibold text-white bg-blue-600 dark:bg-blue-500">
                    {t("Simpan")}
                  </button>
                </div>
              </div>
            </motion.div>
          )}
        </AnimatePresence>
      </Group>

      <Group>
        {resetStep === 0 ? (
          <Row icon={<Icon color="bg-rose-500"><Trash2 className="w-4 h-4" /></Icon>} label={t("Hapus semua data")} danger onClick={() => setResetStep(1)} />
        ) : (
          <div className="px-4 py-3.5 space-y-2.5">
            <p className="text-[13px] text-slate-700 dark:text-slate-200">
              {t("Semua kontak, catatan dan riwayat akan terhapus dari HP ini dan tidak bisa dikembalikan, kecuali Anda punya file cadangan. Ketik")} <b>{t("HAPUS")}</b> {t("untuk melanjutkan.")}
            </p>
            <input
              value={resetText}
              onChange={(e) => setResetText(e.target.value)}
              aria-label={t("Ketik HAPUS untuk konfirmasi")}
              className="w-full px-3.5 py-2 rounded-xl text-sm bg-slate-100 dark:bg-white/10 focus:outline-none focus:ring-2 focus:ring-rose-500"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => {
                  setResetStep(0);
                  setResetText('');
                }}
                className="press px-4 py-1.5 rounded-full text-[13px] font-semibold text-slate-600 dark:text-slate-300"
              >
                {t("Batal")}
              </button>
              <button
                type="button"
                disabled={confirmWord(resetText) !== confirmWord(t('HAPUS'))}
                onClick={() => {
                  props.onResetData();
                  setResetStep(0);
                  setResetText('');
                }}
                className="press px-4 py-1.5 rounded-full text-[13px] font-semibold text-white bg-rose-500 disabled:opacity-40"
              >
                {t("Hapus semua")}
              </button>
            </div>
          </div>
        )}
      </Group>

      <p className="flex items-center justify-center gap-1.5 text-xs text-slate-400 dark:text-slate-500">
        <Info className="w-3.5 h-3.5" />
        Sapa v{CURRENT_APP_VERSION} · {t('Data tersimpan hanya di HP ini')}
      </p>
    </div>
  );
};
