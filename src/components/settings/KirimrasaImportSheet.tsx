import React, { useEffect, useRef, useState } from 'react';
import { t } from '../../i18n';
import { FileUp, Loader2, Server } from 'lucide-react';
import type { Contact } from '../../types/crm';
import { Sheet } from '../ui/Sheet';
import { errorText, getServerContacts, getServerLink } from '../../services/sapaBanyakService';
import { applyKirimrasaImport, parseKirimrasaFile, planKirimrasaImport, type ImportPlan, type KirimrasaContact } from '../../services/kirimrasaImport';

export interface KirimrasaImportSheetProps {
  isOpen: boolean;
  onClose: () => void;
  contacts: Contact[];
  onImported: (result: { added: number; updated: number }) => void;
}

const card = 'rounded-[18px] bg-white dark:bg-white/[0.06] border border-slate-200/70 dark:border-white/10';

/** "Impor dari Kirimrasa": preview what comes over (counts, labels, mapping), then import. */
export const KirimrasaImportSheet: React.FC<KirimrasaImportSheetProps> = ({ isOpen, onClose, contacts, onImported }) => {
  const fileRef = useRef<HTMLInputElement>(null);
  const [source, setSource] = useState('');
  const [rows, setRows] = useState<KirimrasaContact[] | null>(null);
  const [plan, setPlan] = useState<ImportPlan | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!isOpen) return;
    setSource('');
    setRows(null);
    setPlan(null);
    setError('');
  }, [isOpen]);

  const show = (name: string, list: KirimrasaContact[]) => {
    if (!list.length) return setError(t('Tidak ada kontak yang terbaca. Pakai file cadangan Kirimrasa (kirimrasa-cadangan-….json).'));
    setSource(name);
    setRows(list);
    setPlan(planKirimrasaImport(list, contacts));
    setError('');
  };

  const fromFile = async (file?: File) => {
    if (!file) return;
    setError('');
    show(file.name, parseKirimrasaFile(await file.text()));
  };

  const fromServer = async () => {
    const link = getServerLink();
    if (!link) return;
    setBusy(true);
    setError('');
    try {
      const list = await getServerContacts(link);
      show(t('Server Kirimrasa Web'), list.map((c) => ({
        name: c.name ?? '', phone: c.phone ?? '', nickname: c.nickname ?? '', tags: c.tags ?? [], relationship: c.relationship ?? '', context: c.context ?? '',
      })));
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };

  const run = async () => {
    if (!rows) return;
    setBusy(true);
    try {
      onImported(await applyKirimrasaImport(rows));
      onClose();
    } catch {
      setError(t('Gagal mengimpor. Coba lagi.'));
    } finally {
      setBusy(false);
    }
  };

  const mapping: [string, string][] = [
    [t('Nama panggilan'), t('Panggilan')],
    [t('Konteks'), t('Bahan obrolan')],
    [t('Hubungan & label'), t('Label')],
    [t('Kontak yang sudah ada'), t('Hanya isi yang kosong')],
  ];

  return (
    <Sheet isOpen={isOpen} onClose={onClose} size="full" labelledBy="kr-import-title">
      <div className="px-4 pt-1 pb-8 space-y-4">
        <h2 id="kr-import-title" className="text-xl font-bold">{t("Impor dari Kirimrasa")}</h2>
        <input ref={fileRef} type="file" accept=".json,application/json,.csv,text/csv,text/plain" hidden data-testid="kr-file-input" onChange={(e) => { fromFile(e.target.files?.[0]); e.target.value = ''; }} />

        {!plan ? (
          <div className="space-y-2">
            <button type="button" onClick={() => fileRef.current?.click()} className={`${card} press w-full flex items-center gap-3 p-3.5 text-left`}>
              <span className="w-10 h-10 rounded-full flex items-center justify-center bg-blue-500/10 text-blue-600 dark:text-cyan-400 shrink-0"><FileUp className="w-5 h-5" /></span>
              <span className="flex-1">
                <span className="block text-[15px] font-semibold">{t("Pilih file cadangan Kirimrasa")}</span>
                <span className="block text-xs text-slate-500 dark:text-slate-400">{t("File .json dari Kirimrasa → Pengaturan → Cadangkan data (atau .csv dari website)")}</span>
              </span>
            </button>
            {getServerLink() && (
              <button type="button" onClick={fromServer} disabled={busy} className={`${card} press w-full flex items-center gap-3 p-3.5 text-left disabled:opacity-60`}>
                <span className="w-10 h-10 rounded-full flex items-center justify-center bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 shrink-0">
                  {busy ? <Loader2 className="w-5 h-5 animate-spin" /> : <Server className="w-5 h-5" />}
                </span>
                <span className="flex-1">
                  <span className="block text-[15px] font-semibold">{t("Ambil dari server Kirimrasa Web")}</span>
                  <span className="block text-xs text-slate-500 dark:text-slate-400">{t("Server yang sudah tersambung di Sapa banyak")}</span>
                </span>
              </button>
            )}
          </div>
        ) : (
          <>
            <div className={`${card} p-3.5`}>
              <p className="text-[15px] font-semibold truncate">{source}</p>
              <p className="text-sm text-slate-500 dark:text-slate-400">
                {t('{total} kontak · {fresh} baru · {existing} sudah ada di Sapa', { total: plan.total, fresh: plan.fresh, existing: plan.existing })}
                {plan.invalid > 0 && ` · ${t('{n} tanpa nomor valid dilewati', { n: plan.invalid })}`}
              </p>
            </div>

            {plan.labels.length > 0 && (
              <div>
                <p className="px-3 mb-1.5 text-xs font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">{t("Label dari Kirimrasa · semua ikut dibawa")}</p>
                <div className="flex flex-wrap gap-1.5">
                  {plan.labels.map((l) => (
                    <span key={l.name} className={`px-3 py-1.5 rounded-full text-[13px] font-semibold ${l.exists ? 'bg-slate-100 dark:bg-white/10 text-slate-500 dark:text-slate-400' : 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'}`}>
                      {l.name} · {l.exists ? t('sudah ada di Sapa') : l.count}
                    </span>
                  ))}
                </div>
                <p className="px-1 mt-1.5 text-xs text-slate-500 dark:text-slate-400">{t("Label baru ditambahkan ke daftar label Sapa. Label yang namanya sama digabung, tidak dobel.")}</p>
              </div>
            )}

            <div>
              <p className="px-3 mb-1.5 text-xs font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">{t("Yang dipindahkan")}</p>
              <div className={`${card} divide-y divide-slate-100 dark:divide-white/[0.07]`}>
                {mapping.map(([from, to]) => (
                  <div key={from} className="flex items-center justify-between gap-3 px-3.5 py-2.5 text-[14px]">
                    <span className="text-slate-500 dark:text-slate-400">{from}</span>
                    <span className="font-semibold text-right">{to}</span>
                  </div>
                ))}
              </div>
            </div>

            <div className="flex gap-2">
              <button type="button" onClick={() => setPlan(null)} className="press px-4 py-3 rounded-full text-[15px] font-semibold bg-slate-100 dark:bg-white/10">{t("Batal")}</button>
              <button type="button" onClick={run} disabled={busy || plan.total === 0} className="press flex-1 inline-flex items-center justify-center gap-2 py-3 rounded-full text-[15px] font-semibold text-white bg-blue-600 dark:bg-blue-500 disabled:opacity-50">
                {busy && <Loader2 className="w-4 h-4 animate-spin" />}
                {t('Impor {n} kontak', { n: plan.total })}
              </button>
            </div>
          </>
        )}
        {error && <p className="text-center text-sm text-rose-500">{error}</p>}
      </div>
    </Sheet>
  );
};
