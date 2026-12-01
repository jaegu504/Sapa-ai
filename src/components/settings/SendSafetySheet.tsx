import React, { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { AlertTriangle, Check, Loader2, Minus, Plus } from 'lucide-react';
import { t } from '../../i18n';
import { Sheet } from '../ui/Sheet';
import { Switch } from '../ui/Switch';
import {
  delayRange, errorText, getAntiBan, getServerLink, sanitizeAntiBan, saveAntiBan, type AntiBan, type SpeedPreset,
} from '../../services/sapaBanyakService';

export interface SendSafetySheetProps {
  isOpen: boolean;
  onClose: () => void;
  onSaved?: (a: AntiBan) => void;
}

const card = 'rounded-[20px] bg-white dark:bg-white/[0.06] border border-slate-200/70 dark:border-white/10';
const sectionTitle = 'px-4 mb-1.5 mt-5 text-xs font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400';
const PRESETS: { id: SpeedPreset; label: string }[] = [
  { id: 'CONSERVATIVE', label: 'Hati-hati' },
  { id: 'OPTIMAL', label: 'Normal' },
  { id: 'TURBO', label: 'Cepat' },
  { id: 'CUSTOM', label: 'Sendiri' },
];

const Stepper: React.FC<{ label: string; value: string; onMinus: () => void; onPlus: () => void; minusOff: boolean; plusOff: boolean }> = (p) => (
  <div className="flex items-center gap-3 px-4 min-h-[52px]">
    <span className="flex-1 text-[15px]">{p.label}</span>
    <button type="button" aria-label={t('Kurangi {label}', { label: p.label })} disabled={p.minusOff} onClick={p.onMinus} className="press w-9 h-9 rounded-full flex items-center justify-center bg-slate-100 dark:bg-white/10 disabled:opacity-30">
      <Minus className="w-4 h-4" />
    </button>
    <motion.span key={p.value} initial={{ opacity: 0.4, y: -3 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.15 }} className="w-[72px] text-center text-[15px] font-semibold tabular-nums">
      {p.value}
    </motion.span>
    <button type="button" aria-label={t('Tambah {label}', { label: p.label })} disabled={p.plusOff} onClick={p.onPlus} className="press w-9 h-9 rounded-full flex items-center justify-center bg-slate-100 dark:bg-white/10 disabled:opacity-30">
      <Plus className="w-4 h-4" />
    </button>
  </div>
);

/**
 * Kirimrasa's "Keamanan pengiriman" for Sapa banyak: speed between people, typing, automatic breaks.
 * Stored on the Kirimrasa Web server (PUT /app/api/settings), so the server's queue uses it; the server
 * clamps to the same anti-ban limits as the Kirimrasa app.
 */
export const SendSafetySheet: React.FC<SendSafetySheetProps> = ({ isOpen, onClose, onSaved }) => {
  const [value, setValue] = useState<AntiBan | null>(null);
  const [error, setError] = useState('');
  const [saved, setSaved] = useState<'idle' | 'saving' | 'ok'>('idle');
  const timer = useRef<ReturnType<typeof setTimeout>>();

  const load = async () => {
    const link = getServerLink();
    if (!link) return;
    setError('');
    try {
      setValue(await getAntiBan(link));
    } catch (err) {
      setError(errorText(err));
    }
  };

  useEffect(() => {
    if (!isOpen) return;
    setValue(null);
    setSaved('idle');
    load();
    return () => clearTimeout(timer.current);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen]);

  // Every change is saved shortly after the last tap, like Kirimrasa's own settings.
  const change = (patch: Partial<AntiBan>) => {
    if (!value) return;
    const next = sanitizeAntiBan({ ...value, ...patch });
    setValue(next);
    setSaved('saving');
    clearTimeout(timer.current);
    timer.current = setTimeout(async () => {
      const link = getServerLink();
      if (!link) return;
      try {
        const stored = await saveAntiBan(link, next);
        setValue(stored);
        setSaved('ok');
        setError('');
        onSaved?.(stored);
      } catch (err) {
        setSaved('idle');
        setError(t('Pengaturan belum tersimpan. Coba lagi.') + ' ' + errorText(err));
      }
    }, 600);
  };

  const range = value ? delayRange(value) : null;

  return (
    <Sheet isOpen={isOpen} onClose={onClose} labelledBy="send-safety-title">
      <div className="px-4 pb-8 pt-1 overflow-y-auto">
        <div className="relative mb-2">
          <h2 id="send-safety-title" className="text-center text-[17px] font-bold">{t("Keamanan pengiriman")}</h2>
          <AnimatePresence>
            {saved !== 'idle' && (
              <motion.span
                key={saved}
                initial={{ opacity: 0, scale: 0.8 }}
                animate={{ opacity: 1, scale: 1 }}
                exit={{ opacity: 0, transition: { duration: 0.1 } }}
                className="absolute right-0 top-0.5 inline-flex items-center gap-1 text-xs font-semibold text-emerald-600 dark:text-emerald-400"
              >
                {saved === 'saving' ? <Loader2 className="w-3.5 h-3.5 animate-spin text-slate-400" /> : <><Check className="w-3.5 h-3.5" strokeWidth={3} />{t('Tersimpan')}</>}
              </motion.span>
            )}
          </AnimatePresence>
        </div>
        <p className="text-center text-[13px] text-slate-500 dark:text-slate-400">
          {t("Diatur di server Kirimrasa Web, sama seperti di Kirimrasa. Jeda acak dan istirahat menjaga nomor Anda aman.")}
        </p>

        {error && <p className="mt-3 text-center text-sm text-rose-500">{error}</p>}
        {!value ? (
          !error && <Loader2 className="w-6 h-6 animate-spin mx-auto mt-8 text-slate-400" />
        ) : (
          <motion.div initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.25, ease: [0.16, 1, 0.3, 1] }}>
            <p className={sectionTitle}>{t("Kecepatan kirim")}</p>
            <div className={`${card} p-3 space-y-2`}>
              <div role="radiogroup" aria-label={t("Kecepatan kirim")} className="relative grid grid-cols-4 p-0.5 rounded-full bg-slate-100 dark:bg-white/10 text-[13px] font-semibold">
                {PRESETS.map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    role="radio"
                    aria-checked={value.preset === p.id}
                    onClick={() => change({ preset: p.id })}
                    className={`relative py-2 rounded-full ${value.preset === p.id ? 'text-slate-900 dark:text-white' : 'text-slate-500 dark:text-slate-400'}`}
                  >
                    {value.preset === p.id && (
                      <motion.span layoutId="speed-pill" transition={{ type: 'spring', stiffness: 500, damping: 36 }} className="absolute inset-0 rounded-full bg-white dark:bg-white/20 shadow-sm" />
                    )}
                    <span className="relative">{t(p.label)}</span>
                  </button>
                ))}
              </div>
              <p className="px-1 text-[13px] text-slate-500 dark:text-slate-400">{t('Jeda {a}–{b} detik antar kontak', { a: range![0], b: range![1] })}</p>
            </div>

            <AnimatePresence initial={false}>
              {value.preset === 'CUSTOM' && (
                <motion.div
                  initial={{ height: 0, opacity: 0 }}
                  animate={{ height: 'auto', opacity: 1, transition: { duration: 0.25, ease: [0.16, 1, 0.3, 1] } }}
                  exit={{ height: 0, opacity: 0, transition: { duration: 0.15, ease: [0.7, 0, 0.84, 0] } }}
                  className="overflow-hidden"
                >
                  <div className={`${card} mt-2 divide-y divide-slate-100 dark:divide-white/[0.07]`}>
                    <Stepper
                      label={t('Jeda minimum')}
                      value={t('{n} dtk', { n: value.customMinSec })}
                      onMinus={() => change({ customMinSec: value.customMinSec - 5 })}
                      onPlus={() => change({ customMinSec: value.customMinSec + 5, customMaxSec: Math.max(value.customMaxSec, value.customMinSec + 10) })}
                      minusOff={value.customMinSec <= 10}
                      plusOff={value.customMinSec >= 295}
                    />
                    <Stepper
                      label={t('Jeda maksimum')}
                      value={t('{n} dtk', { n: value.customMaxSec })}
                      onMinus={() => change({ customMaxSec: value.customMaxSec - 5 })}
                      onPlus={() => change({ customMaxSec: value.customMaxSec + 5 })}
                      minusOff={value.customMaxSec <= value.customMinSec + 5}
                      plusOff={value.customMaxSec >= 300}
                    />
                  </div>
                  {value.customMinSec < 25 && (
                    <p className="mt-2 px-1 flex gap-1.5 text-xs text-amber-600 dark:text-amber-400">
                      <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />{t('Jeda di bawah 25 detik meningkatkan risiko nomor diblokir.')}
                    </p>
                  )}
                </motion.div>
              )}
            </AnimatePresence>

            <p className={sectionTitle}>{t("Mengetik")}</p>
            <div className={card}>
              <div role="presentation" className="flex items-center gap-3 px-4 min-h-[56px] cursor-pointer" onClick={() => change({ typingSim: !value.typingSim })}>
                <span className="flex-1">
                  <span className="block text-[15px]">{t('Tampilkan "sedang mengetik"')}</span>
                  <span className="block text-xs text-slate-500 dark:text-slate-400">{t('3–6 detik sebelum tiap bubble, seperti orang mengetik')}</span>
                </span>
                <Switch checked={value.typingSim} onChange={(v) => change({ typingSim: v })} label={t('Tampilkan "sedang mengetik"')} />
              </div>
            </div>

            <p className={sectionTitle}>{t("Istirahat otomatis")}</p>
            <div className={`${card} divide-y divide-slate-100 dark:divide-white/[0.07]`}>
              <Stepper
                label={t('Lama istirahat')}
                value={t('{n} mnt', { n: value.pauseMin })}
                onMinus={() => change({ pauseMin: value.pauseMin - 1 })}
                onPlus={() => change({ pauseMin: value.pauseMin + 1 })}
                minusOff={value.pauseMin <= 1}
                plusOff={value.pauseMin >= 60}
              />
              <Stepper
                label={t('Setiap')}
                value={t('{n} pesan', { n: value.batchSize })}
                onMinus={() => change({ batchSize: value.batchSize - 5 })}
                onPlus={() => change({ batchSize: value.batchSize + 5 })}
                minusOff={value.batchSize <= 5}
                plusOff={value.batchSize >= 100}
              />
            </div>
            <p className="mt-2 px-1 text-xs text-slate-500 dark:text-slate-400">{t('{m} menit setiap {e} pesan', { m: value.pauseMin, e: value.batchSize })}</p>
          </motion.div>
        )}
      </div>
    </Sheet>
  );
};
