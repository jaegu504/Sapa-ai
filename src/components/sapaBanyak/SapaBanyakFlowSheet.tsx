import React, { useEffect, useMemo, useState } from 'react';
import { t } from '../../i18n';
import { Loader2, Pause, Play, Send, Square } from 'lucide-react';
import type { Contact } from '../../types/crm';
import { Sheet, useSticky } from '../ui/Sheet';
import { getInitials } from '../../utils/display';
import { bulkSkipReason, renderBulkText, type BulkSkipReason } from '../../utils/bulkMessage';
import { tapHaptic } from '../../services/haptics';
import {
  addSentToday, campaignAction, errorText, getCurrentCampaign, getDailyLimit, getGapDays, getSentToday, getServerLink, getWaAccounts,
  isFinished, isLinked, SapaBanyakError, startCampaign, type Campaign, type CampaignItem,
} from '../../services/sapaBanyakService';
import { SapaMascot, type MascotPhase } from './SapaMascot';

export type BulkRequest = { title: string; template: string; contacts: Contact[] };

export interface SapaBanyakFlowSheetProps {
  /** 'review' with a request, 'progress' for the running campaign, null = closed. */
  mode: 'review' | 'progress' | null;
  request: BulkRequest | null;
  campaign: Campaign | null;
  campaignTitle: string;
  campaignError: string;
  onRefresh: () => void;
  onStarted: (id: string, title: string) => void;
  onShowProgress: () => void;
  onClose: () => void;
}

type Skip = BulkSkipReason | 'limit' | 'manual';
type Row = { contact: Contact; text: string; missing: string[]; skip: Skip | null };

const card = 'rounded-[18px] bg-white dark:bg-white/[0.05] border border-slate-200/70 dark:border-white/10';
const chip = (on: boolean) =>
  `press px-3 py-1.5 rounded-full text-[13px] font-semibold ${on ? 'bg-slate-900 text-white dark:bg-white dark:text-slate-900' : 'bg-white dark:bg-white/10 text-slate-600 dark:text-slate-300 border border-slate-200/70 dark:border-white/10'}`;

const skipText = (s: Skip) =>
  s === 'no_bulk' ? t('Minta tidak dikirimi pesan massal')
    : s === 'no_phone' ? t('Nomor tidak valid')
      : s === 'recent' ? t('Baru disapa banyak, masih jeda')
        : s === 'limit' ? t('Lewat batas hari ini')
          : t('Dilewati');

/** Tinjau per orang, then the progress of the campaign on the server. */
export const SapaBanyakFlowSheet: React.FC<SapaBanyakFlowSheetProps> = (props) => {
  const mode = useSticky(props.mode);
  return (
    <Sheet isOpen={Boolean(props.mode)} onClose={props.onClose} size="full" ariaLabel={mode === 'progress' ? t('Progres kirim') : t('Tinjau')}>
      {mode === 'review' && props.request && <Review {...props} request={props.request} />}
      {mode === 'progress' && <Progress {...props} />}
    </Sheet>
  );
};

// ---------- review ----------

const Review: React.FC<SapaBanyakFlowSheetProps & { request: BulkRequest }> = ({ request, onStarted, onShowProgress, campaign }) => {
  const [rows, setRows] = useState<Row[]>([]);
  const [filter, setFilter] = useState<'all' | 'check' | 'skipped'>('all');
  const [editing, setEditing] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<{ text: string; running?: boolean } | null>(null);
  const remaining = Math.max(0, getDailyLimit() - getSentToday());

  useEffect(() => {
    const gap = getGapDays();
    let room = remaining;
    setRows(
      request.contacts.map((contact) => {
        const { text, missing } = renderBulkText(request.template, contact);
        let skip: Skip | null = bulkSkipReason(contact, gap);
        if (!skip) skip = room > 0 ? (room--, null) : 'limit';
        return { contact, text, missing, skip };
      })
    );
    setFilter('all');
    setEditing(null);
    setError(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [request]);

  const ready = rows.filter((r) => !r.skip);
  const check = ready.filter((r) => r.missing.length || !r.text.trim());
  const skipped = rows.filter((r) => r.skip);
  const shown = filter === 'check' ? check : filter === 'skipped' ? skipped : rows;

  const update = (id: string, patch: Partial<Row>) => setRows((list) => list.map((r) => (r.contact.id === id ? { ...r, ...patch } : r)));

  const toggle = (r: Row) => {
    if (r.skip === 'manual' || r.skip === 'limit') {
      if (ready.length >= remaining) return setError({ text: t('Batas hari ini {n} pesan sudah penuh. Lewati orang lain dulu, atau ubah batas di Pengaturan.', { n: getDailyLimit() }) });
      update(r.contact.id, { skip: null });
    } else if (!r.skip) update(r.contact.id, { skip: 'manual' });
    setError(null);
  };

  const send = async () => {
    const link = getServerLink();
    const list = ready.filter((r) => r.text.trim());
    if (!link || !list.length) return;
    tapHaptic();
    setSending(true);
    setError(null);
    try {
      const accounts = await getWaAccounts(link);
      const account = accounts.find((a) => a.id === 'personal' && isLinked(a)) ?? accounts.find(isLinked);
      if (!account) return setError({ text: t('Belum ada WhatsApp yang tersambung. Sambungkan dulu di Pengaturan → Sapa banyak.') });
      const { id } = await startCampaign(
        link,
        account.id,
        list.map((r) => ({ ref: r.contact.id, phone: r.contact.phoneNumber, name: r.contact.name, bubbles: [r.text.trim()] }))
      );
      addSentToday(list.length);
      onStarted(id, request.title);
    } catch (err) {
      const e = err instanceof SapaBanyakError ? err : null;
      if (e?.code === 'CAMPAIGN_RUNNING') setError({ text: t('Masih ada Sapa banyak yang berjalan. Tunggu sampai selesai atau hentikan dulu.'), running: true });
      else if (e?.code === 'NOT_CONNECTED') setError({ text: t('Belum ada WhatsApp yang tersambung. Sambungkan dulu di Pengaturan → Sapa banyak.') });
      else if (e?.code === 'EMPTY_MESSAGE') setError({ text: t('Pesannya masih kosong.') });
      else setError({ text: errorText(err) });
    } finally {
      setSending(false);
    }
  };

  // The running campaign may have been started elsewhere (Kirimrasa Web): follow it by its id.
  const showRunning = async () => {
    const link = getServerLink();
    if (campaign && !isFinished(campaign)) return onShowProgress();
    try {
      const c = link ? await getCurrentCampaign(link) : null;
      if (c?.id) onStarted(c.id, c.title);
    } catch (err) {
      setError({ text: errorText(err) });
    }
  };

  return (
    <div className="flex flex-col min-h-full">
      <div className="px-4 pt-1 pb-4 space-y-3 flex-1">
        <div>
          <h2 className="text-xl font-bold">{t("Tinjau")}</h2>
          <p className="text-sm text-slate-500 dark:text-slate-400">
            {t('{ready} siap · {check} perlu dicek · {title}', { ready: ready.length, check: check.length, title: request.title })}
          </p>
        </div>
        <div className="flex gap-2 overflow-x-auto no-scrollbar">
          <button type="button" className={chip(filter === 'all')} onClick={() => setFilter('all')}>{t("Semua")}</button>
          <button type="button" className={chip(filter === 'check')} onClick={() => setFilter('check')}>{t('Perlu dicek ({n})', { n: check.length })}</button>
          <button type="button" className={chip(filter === 'skipped')} onClick={() => setFilter('skipped')}>{t('Dilewati ({n})', { n: skipped.length })}</button>
        </div>

        <div className="space-y-2">
          {shown.map((r) => {
            const flagged = !r.skip && (r.missing.length > 0 || !r.text.trim());
            return (
              <div key={r.contact.id} className={`${card} p-3 ${r.skip ? 'opacity-60' : ''}`}>
                <div className="flex items-center gap-2.5">
                  <span className="w-9 h-9 rounded-full bg-slate-100 dark:bg-white/10 flex items-center justify-center text-[12px] font-bold shrink-0">{getInitials(r.contact.name)}</span>
                  <div className="flex-1 min-w-0">
                    <p className="text-[15px] font-semibold truncate">{r.contact.name}</p>
                    <p className={`text-xs truncate ${r.skip ? 'text-slate-500 dark:text-slate-400' : flagged ? 'text-amber-600 dark:text-amber-400' : 'text-slate-500 dark:text-slate-400'}`}>
                      {r.skip ? skipText(r.skip) : flagged ? t('Kosong: {vars}', { vars: r.missing.join(', ') || t('pesan') }) : r.contact.phoneNumber}
                    </p>
                  </div>
                  {r.skip !== 'no_bulk' && r.skip !== 'no_phone' && r.skip !== 'recent' && (
                    <button type="button" onClick={() => toggle(r)} className="press px-3 py-1.5 rounded-full text-[13px] font-semibold text-slate-600 dark:text-slate-300 bg-slate-100 dark:bg-white/10">
                      {r.skip ? t('Ikutkan') : t('Lewati')}
                    </button>
                  )}
                </div>
                {!r.skip && (editing === r.contact.id ? (
                  <textarea
                    autoFocus
                    rows={4}
                    aria-label={t('Pesan untuk {name}', { name: r.contact.name })}
                    value={r.text}
                    onChange={(e) => update(r.contact.id, { text: e.target.value, missing: [] })}
                    onBlur={() => setEditing(null)}
                    className="mt-2 w-full px-3 py-2 rounded-[14px] text-[14px] bg-slate-50 dark:bg-white/[0.06] border border-slate-200/70 dark:border-white/10 focus:outline-none focus:ring-2 focus:ring-blue-500"
                  />
                ) : (
                  <button type="button" onClick={() => setEditing(r.contact.id)} aria-label={t('Ubah pesan untuk {name}', { name: r.contact.name })} className="mt-2 w-full text-left text-[14px] leading-snug whitespace-pre-wrap rounded-[14px] px-3 py-2 bg-[#E7FFDB] dark:bg-emerald-900/30 text-slate-800 dark:text-slate-100">
                    {r.text || <span className="text-slate-400">{t('(kosong)')}</span>}
                  </button>
                ))}
              </div>
            );
          })}
        </div>
      </div>

      <div className="sticky bottom-0 px-4 pt-3 pb-6 bg-gradient-to-t from-[#F2F2F7] via-[#F2F2F7] dark:from-black dark:via-black to-transparent space-y-2">
        <p className="text-center text-xs text-slate-500 dark:text-slate-400">
          {t('Server memberi jeda acak antar orang · sisa hari ini {n}', { n: Math.max(0, remaining - ready.length) })}
        </p>
        {error && (
          <p className="text-center text-xs text-rose-500">
            {error.text}{' '}
            {error.running && <button type="button" onClick={showRunning} className="font-semibold underline">{t("Lihat progres")}</button>}
          </p>
        )}
        <button
          type="button"
          onClick={send}
          disabled={sending || !ready.length}
          className="press w-full inline-flex items-center justify-center gap-2 py-3 rounded-full text-[15px] font-semibold text-white bg-[#25D366] disabled:opacity-50"
        >
          {sending ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
          {t('Kirim ke {n} orang', { n: ready.length })}
        </button>
      </div>
    </div>
  );
};

// ---------- progress ----------

const latestSent = (items: CampaignItem[]) =>
  items.reduce<CampaignItem | null>((best, i) => (i.sentAt && (!best || (best.sentAt ?? 0) < i.sentAt) ? i : best), null);

export function mascotPhase(c: Campaign, now: number): MascotPhase {
  if (isFinished(c)) return 4;
  if (c.state === 'paused' || c.state === 'cooling' || c.phase === 'cooldown') return 3;
  const last = latestSent(c.items);
  if (last?.sentAt && now - last.sentAt < 5000) return 1;
  if (c.phase === 'waiting') return 2;
  return 0;
}

const itemStatus = (i: CampaignItem, current?: string | null): { text: string; tone: string } => {
  if (i.optOut) return { text: t('Minta berhenti'), tone: 'text-rose-500' };
  if (i.reply) return { text: t('Membalas'), tone: 'text-emerald-600 dark:text-emerald-400' };
  if (i.readAt) return { text: t('Dibaca'), tone: 'text-blue-600 dark:text-cyan-400' };
  if (i.status === 'sent') return { text: t('Terkirim'), tone: 'text-slate-500 dark:text-slate-400' };
  if (i.status === 'failed') return { text: t('Gagal'), tone: 'text-rose-500' };
  if (i.status === 'skipped') return { text: t('Tidak ada WhatsApp'), tone: 'text-slate-400' };
  if (i.status === 'sending' || i.name === current) return { text: t('Mengetik…'), tone: 'text-amber-600 dark:text-amber-400' };
  return { text: t('Menunggu'), tone: 'text-slate-400' };
};

const Progress: React.FC<SapaBanyakFlowSheetProps> = ({ campaign: c, campaignTitle, campaignError, onRefresh, onClose }) => {
  const [now, setNow] = useState(Date.now());
  const [busy, setBusy] = useState(false);
  const [confirmStop, setConfirmStop] = useState(false);
  const [actionError, setActionError] = useState('');

  useEffect(() => {
    onRefresh();
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const act = async (action: 'pause' | 'resume' | 'stop') => {
    const link = getServerLink();
    if (!link) return;
    tapHaptic();
    setBusy(true);
    setActionError('');
    try {
      await campaignAction(link, action);
      onRefresh();
    } catch (err) {
      setActionError(errorText(err));
    } finally {
      setBusy(false);
      setConfirmStop(false);
    }
  };

  const items = useMemo(() => {
    // Replies first, then read, then the rest in queue order.
    const rank = (i: CampaignItem) => (i.reply ? 0 : i.readAt ? 1 : i.status === 'sending' ? 2 : i.status === 'sent' ? 3 : 4);
    return [...(c?.items ?? [])].sort((a, b) => rank(a) - rank(b));
  }, [c]);

  if (!c) {
    return (
      <div className="px-4 pt-10 pb-10 text-center space-y-3">
        {campaignError ? <p className="text-sm text-rose-500">{campaignError}</p> : <Loader2 className="w-6 h-6 animate-spin mx-auto text-slate-400" />}
        {campaignError && <button type="button" onClick={onRefresh} className="press px-4 py-2 rounded-full text-sm font-semibold text-white bg-blue-600 dark:bg-blue-500">{t("Coba lagi")}</button>}
      </div>
    );
  }

  const phase = mascotPhase(c, now);
  const done = c.sent + c.failed + c.skipped;
  const last = latestSent(c.items);
  const wait = c.nextAt ? Math.max(0, Math.round((c.nextAt - now) / 1000)) : 0;
  const caption: [string, string] =
    phase === 4 ? [c.state === 'stopped' ? t('Dihentikan') : t('Selesai'), t('{n} orang sudah disapa', { n: c.sent })]
      : c.state === 'paused' ? [t('Dijeda'), t('Ketuk Lanjutkan untuk meneruskan')]
        : phase === 3 ? [t('Istirahat'), t('Rehat sebentar, menjaga nomor aman')]
          : phase === 1 ? [t('Terkirim'), t('Pesan untuk {name} sudah sampai', { name: last?.name ?? '' })]
            : phase === 2 ? [t('Jeda acak'), wait ? t('Menunggu {s} detik sebelum orang berikutnya, biar terasa wajar', { s: wait }) : t('Menunggu sebentar, biar terasa wajar')]
              : [t('Mengetik'), c.current ? t('Menulis pesan untuk {name}', { name: c.current }) : t('Menyiapkan pesan…')];
  const R = 34;
  const L = 2 * Math.PI * R;

  return (
    <div className="px-4 pt-1 pb-8 space-y-3">
      <div>
        <h2 className="text-xl font-bold">{isFinished(c) ? caption[0] : t('Sedang menyapa')}</h2>
        <p className="text-sm text-slate-500 dark:text-slate-400">{t('{title} · berjalan di server, aman walau HP dikunci', { title: campaignTitle || c.title })}</p>
      </div>

      <div className={`${card} p-4 space-y-3`}>
        <div className="flex items-center justify-between gap-2">
          <SapaMascot phase={phase} />
          <div className="relative w-[84px] h-[84px] shrink-0" role="img" aria-label={t('{sent} dari {total} terkirim', { sent: c.sent, total: c.total })}>
            <svg viewBox="0 0 84 84" className="w-full h-full -rotate-90">
              <circle cx="42" cy="42" r={R} fill="none" strokeWidth="8" className="stroke-slate-100 dark:stroke-white/10" />
              <circle cx="42" cy="42" r={R} fill="none" strokeWidth="8" strokeLinecap="round" className="stroke-[#25D366] transition-[stroke-dashoffset] duration-700"
                strokeDasharray={L} strokeDashoffset={L * (1 - (c.total ? done / c.total : 0))} />
            </svg>
            <div className="absolute inset-0 flex flex-col items-center justify-center">
              <p className="text-[17px] font-bold leading-none">{c.sent}<span className="text-slate-400 text-[13px]">/{c.total}</span></p>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">{t('terkirim')}</p>
            </div>
          </div>
        </div>
        <div aria-live="polite">
          <p className="text-[15px] font-semibold">{caption[0]}</p>
          <p className="text-[13px] text-slate-500 dark:text-slate-400">{caption[1]}</p>
        </div>
        <div className="grid grid-cols-3 gap-2 text-center">
          {[
            [c.replied ?? 0, t('Membalas')],
            [c.read ?? 0, t('Dibaca')],
            [c.failed, t('Gagal')],
          ].map(([n, label]) => (
            <div key={label} className="rounded-[14px] bg-slate-50 dark:bg-white/[0.05] py-2">
              <p className="text-[17px] font-bold">{n}</p>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">{label}</p>
            </div>
          ))}
        </div>
      </div>

      {campaignError && <p className="text-center text-xs text-rose-500">{campaignError}</p>}
      {actionError && <p className="text-center text-xs text-rose-500">{actionError}</p>}

      {!isFinished(c) && (confirmStop ? (
        <div className={`${card} p-3 space-y-2`}>
          <p className="text-[13px] text-slate-600 dark:text-slate-300">{t('Hentikan Sapa banyak? Orang yang belum dikirimi tidak akan dikirimi.')}</p>
          <div className="flex gap-2">
            <button type="button" onClick={() => setConfirmStop(false)} className="press flex-1 py-2.5 rounded-full text-sm font-semibold bg-slate-100 dark:bg-white/10">{t("Batal")}</button>
            <button type="button" disabled={busy} onClick={() => act('stop')} className="press flex-1 py-2.5 rounded-full text-sm font-semibold text-white bg-rose-500">{t("Hentikan")}</button>
          </div>
        </div>
      ) : (
        <div className="flex gap-2">
          {c.state === 'paused' ? (
            <button type="button" disabled={busy} onClick={() => act('resume')} className="press flex-1 inline-flex items-center justify-center gap-1.5 py-2.5 rounded-full text-sm font-semibold text-white bg-blue-600 dark:bg-blue-500">
              <Play className="w-4 h-4" />{t("Lanjutkan")}
            </button>
          ) : (
            <button type="button" disabled={busy} onClick={() => act('pause')} className="press flex-1 inline-flex items-center justify-center gap-1.5 py-2.5 rounded-full text-sm font-semibold bg-white dark:bg-white/10 border border-slate-200/70 dark:border-white/10">
              <Pause className="w-4 h-4" />{t("Jeda")}
            </button>
          )}
          <button type="button" onClick={() => setConfirmStop(true)} className="press flex-1 inline-flex items-center justify-center gap-1.5 py-2.5 rounded-full text-sm font-semibold text-rose-600 dark:text-rose-400 bg-white dark:bg-white/10 border border-slate-200/70 dark:border-white/10">
            <Square className="w-4 h-4" />{t("Berhenti")}
          </button>
        </div>
      ))}

      {c.purged ? (
        <p className="text-center text-xs text-slate-500 dark:text-slate-400">{t('Rincian per orang sudah dihapus server setelah 7 hari. Hanya jumlahnya yang tersisa.')}</p>
      ) : (
        <div className={`${card} overflow-hidden divide-y divide-slate-100 dark:divide-white/[0.07]`}>
          {items.map((i) => {
            const s = itemStatus(i, c.current);
            return (
              <div key={i.id} className="px-3.5 py-2.5">
                <div className="flex items-center gap-3">
                  <span className="flex-1 min-w-0 text-[15px] font-medium truncate">{i.name || `+${i.phone}`}</span>
                  <span className={`text-[13px] font-semibold ${s.tone}`}>{s.text}</span>
                </div>
                {i.reply?.text && <p className="mt-1 text-[13px] text-slate-600 dark:text-slate-300 line-clamp-2">“{i.reply.text}”</p>}
              </div>
            );
          })}
        </div>
      )}

      {isFinished(c) && (
        <button type="button" onClick={onClose} className="press w-full py-3 rounded-full text-[15px] font-semibold text-white bg-blue-600 dark:bg-blue-500">{t("Tutup")}</button>
      )}
    </div>
  );
};
