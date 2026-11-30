import React, { useEffect, useMemo, useRef, useState } from 'react';
import { getUiLanguage, t } from '../../i18n';
import { Check, Loader2, Paperclip, Send, ShieldCheck, Sparkles, X } from 'lucide-react';
import { formatSize, MAX_UPLOAD_BYTES } from '../../utils/attachments';
import type { Contact } from '../../types/crm';
import { Sheet, useSticky } from '../ui/Sheet';
import { applyContactsFilter } from '../../utils/contactFilters';
import { WhatsAppIcon } from './DualWhatsAppButton';
import { openWhatsApp } from '../../utils/whatsapp';
import { tapHaptic } from '../../services/haptics';
import { giveAiConsent, hasAiConsent, personNotes, type BulkAiOptions, type BulkStyle } from '../../services/bulkAiService';
import { generateGroupGreeting, groupGreetingFallback, NAME_PLACEHOLDER, type SapaLanguage } from '../../services/aiDraftService';

export interface GroupSapaSheetProps {
  /** Label being greeted, or null when the sheet is closed. */
  label: string | null;
  /** All contacts; the sheet keeps the ones with the label. */
  contacts: Contact[];
  onClose: () => void;
  /** Called after WhatsApp opens for a contact: log the greeting. */
  onSent: (contact: Contact) => void;
  /** Fixed list (e.g. Radar "Perlu disapa") instead of everyone with `label`; `label` is then only the title. */
  presetContacts?: Contact[] | null;
  /** Sapa banyak is on and linked: send everyone through the server instead (goes to Tinjau). */
  onBulkSend?: (template: string, contacts: Contact[], ai?: BulkAiOptions, files?: File[]) => void;
}

/** "Sapa semua": one message for every contact with a label, sent one by one in WhatsApp. */
export const GroupSapaSheet: React.FC<GroupSapaSheetProps> = ({ label: liveLabel, contacts: allContacts, onClose, onSent, presetContacts, onBulkSend }) => {
  const label = useSticky(liveLabel);
  const preset = useSticky(presetContacts ?? null);
  const contacts = useMemo(
    () =>
      label
        ? (preset ?? applyContactsFilter(allContacts, { kind: 'label', label })).slice().sort((a, b) => a.name.localeCompare(b.name, 'id'))
        : [],
    [allContacts, label, preset]
  );
  const [occasion, setOccasion] = useState('');
  const [language, setLanguage] = useState<SapaLanguage>('id');
  const [text, setText] = useState('');
  const [loading, setLoading] = useState(false);
  const [sent, setSent] = useState<Set<string>>(new Set());
  const [style, setStyle] = useState<BulkStyle>('hangat');
  const [askConsent, setAskConsent] = useState(false);
  const withNotes = useMemo(() => (onBulkSend ? contacts.filter((c) => personNotes(c)).length : 0), [contacts, onBulkSend]);

  const [files, setFiles] = useState<File[]>([]);
  const [fileError, setFileError] = useState('');
  const fileInput = useRef<HTMLInputElement>(null);
  const go = (ai?: BulkAiOptions) => onBulkSend?.(text, contacts, ai, files);
  const sendWithAi = () => {
    if (!onBulkSend) return;
    if (!hasAiConsent()) return setAskConsent(true);
    go({ goal: occasion, style, language });
  };
  const addFiles = (list: FileList | null) => {
    const picked = [...(list ?? [])];
    // Photos are shrunk before upload; a video must already fit the server's 16 MB limit.
    const tooBig = picked.filter((f) => !f.type.startsWith('image/') && f.size > MAX_UPLOAD_BYTES);
    setFileError(tooBig.length ? t('{name} terlalu besar (maks 16 MB).', { name: tooBig[0].name }) : '');
    setFiles((prev) => [...prev, ...picked.filter((f) => !tooBig.includes(f))].slice(0, 5));
  };

  useEffect(() => {
    if (!liveLabel) return;
    const lang: SapaLanguage = getUiLanguage() === 'tr' ? 'tr' : 'id';
    setLanguage(lang);
    setOccasion('');
    setText(groupGreetingFallback('', lang));
    setSent(new Set());
    setAskConsent(false);
    setFiles([]);
    setFileError('');
  }, [liveLabel]);

  const write = async () => {
    tapHaptic();
    setLoading(true);
    try {
      setText((await generateGroupGreeting(occasion, language)).text);
    } finally {
      setLoading(false);
    }
  };

  const send = (contact: Contact) => {
    tapHaptic();
    openWhatsApp(contact.phoneNumber, text.split(NAME_PLACEHOLDER).join(contact.name));
    setSent((prev) => new Set(prev).add(contact.id));
    onSent(contact);
  };

  const field = 'w-full px-3.5 py-2.5 rounded-[14px] bg-white dark:bg-white/[0.06] border border-slate-200/70 dark:border-white/10 text-[15px] text-slate-900 dark:text-white focus:outline-none';

  return (
    <Sheet isOpen={Boolean(liveLabel)} onClose={onClose} size="full" ariaLabel={t('Sapa semua {label}', { label: label ?? '' })}>
      <div className="px-4 pt-1 pb-8 space-y-4">
        <div>
          <h2 className="text-xl font-bold">{t('Sapa semua {label}', { label: label ?? '' })}</h2>
          <p className="text-sm text-slate-500 dark:text-slate-400">{t('{n} orang. Satu pesan, dikirim satu per satu.', { n: contacts.length })}</p>
        </div>

        <div className="space-y-2">
          <input
            aria-label={t('Acara atau keperluan')}
            value={occasion}
            onChange={(e) => setOccasion(e.target.value)}
            placeholder={t('Contoh: Selamat Idul Fitri')}
            className={field}
          />
          <div className="flex items-center gap-2">
            <div className="flex p-0.5 rounded-full bg-slate-200/70 dark:bg-white/10 text-[13px] font-bold">
              {(['id', 'tr'] as const).map((l) => (
                <button
                  key={l}
                  type="button"
                  aria-pressed={language === l}
                  onClick={() => setLanguage(l)}
                  className={`px-3 py-1 rounded-full ${language === l ? 'bg-white dark:bg-white/20 text-slate-900 dark:text-white' : 'text-slate-500'}`}
                >
                  {l.toUpperCase()}
                </button>
              ))}
            </div>
            <button
              type="button"
              onClick={write}
              disabled={loading}
              className="press flex-1 flex items-center justify-center gap-2 py-2 rounded-full text-[14px] font-semibold text-white bg-gradient-to-r from-blue-600 to-cyan-500 disabled:opacity-60"
            >
              {loading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Sparkles className="w-4 h-4" />}
              {t('Tulis dengan AI')}
            </button>
          </div>
          <textarea aria-label={t('Pesan')} rows={5} value={text} onChange={(e) => setText(e.target.value)} className={field} />
          <p className="px-1 text-xs text-slate-500 dark:text-slate-400">
            {onBulkSend
              ? t('{nama} diganti nama tiap orang. Bisa juga {panggilan}, {kabar}, {topik}, {kenal}, dan {A|B} untuk variasi.')
              : t('{nama} diganti nama tiap orang.', { nama: NAME_PLACEHOLDER })}
          </p>
          {onBulkSend && (
            <div className="space-y-1.5">
              <input ref={fileInput} type="file" accept="image/*,video/*" multiple hidden onChange={(e) => { addFiles(e.target.files); e.target.value = ''; }} data-testid="bulk-file-input" />
              <div className="flex flex-wrap gap-1.5">
                {files.map((f, i) => (
                  <span key={`${f.name}-${i}`} className="inline-flex items-center gap-1.5 max-w-full pl-3 pr-1 py-1 rounded-full text-[13px] bg-white dark:bg-white/[0.06] border border-slate-200/70 dark:border-white/10">
                    <span className="truncate max-w-[160px]">{f.name}</span>
                    <span className="text-slate-400">{formatSize(f.size)}</span>
                    <button type="button" aria-label={t('Hapus lampiran {name}', { name: f.name })} onClick={() => setFiles((prev) => prev.filter((_, j) => j !== i))} className="press w-6 h-6 rounded-full flex items-center justify-center text-slate-400">
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </span>
                ))}
                {files.length < 5 && (
                  <button type="button" onClick={() => fileInput.current?.click()} className="press inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-[13px] font-semibold text-slate-600 dark:text-slate-300 bg-white dark:bg-white/[0.06] border border-dashed border-slate-300 dark:border-white/20">
                    <Paperclip className="w-3.5 h-3.5" />{t('Lampirkan foto atau video')}
                  </button>
                )}
              </div>
              {files.length > 0 && <p className="px-1 text-xs text-slate-500 dark:text-slate-400">{t('Pesan menjadi keterangan lampiran pertama. Foto dikecilkan dulu di HP.')}</p>}
              {fileError && <p className="px-1 text-xs text-rose-500">{fileError}</p>}
            </div>
          )}
          {onBulkSend && (
            <div className="rounded-[18px] bg-white dark:bg-white/[0.05] border border-slate-200/70 dark:border-white/10 p-3 space-y-2.5">
              <div className="flex items-center gap-2 text-[13px]">
                <span className="text-slate-500 dark:text-slate-400">{t('Gaya:')}</span>
                {(['santai', 'sopan', 'hangat'] as const).map((st) => (
                  <button
                    key={st}
                    type="button"
                    aria-pressed={style === st}
                    onClick={() => setStyle(st)}
                    className={`press px-3 py-1 rounded-full font-semibold ${style === st ? 'bg-slate-900 text-white dark:bg-white dark:text-slate-900' : 'bg-slate-100 dark:bg-white/10 text-slate-600 dark:text-slate-300'}`}
                  >
                    {st === 'santai' ? t('Santai') : st === 'sopan' ? t('Sopan') : t('Hangat')}
                  </button>
                ))}
              </div>
              {askConsent ? (
                <div className="space-y-2">
                  <p className="flex gap-2 text-[13px] text-slate-600 dark:text-slate-300">
                    <ShieldCheck className="w-4 h-4 shrink-0 mt-0.5 text-emerald-600" />
                    {t('Catatan tiap orang (kabar, bahan obrolan, fakta, tempat kenal) dikirim ke layanan AI untuk menulis pesannya. Nama, nomor, dan daftar kontak tidak ikut dikirim.')}
                  </p>
                  <div className="flex gap-2">
                    <button type="button" onClick={() => setAskConsent(false)} className="press flex-1 py-2 rounded-full text-[13px] font-semibold bg-slate-100 dark:bg-white/10">{t('Batal')}</button>
                    <button
                      type="button"
                      onClick={() => {
                        giveAiConsent();
                        setAskConsent(false);
                        go({ goal: occasion, style, language });
                      }}
                      className="press flex-1 py-2 rounded-full text-[13px] font-semibold text-white bg-blue-600 dark:bg-blue-500"
                    >
                      {t('Setuju')}
                    </button>
                  </div>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={sendWithAi}
                  disabled={!contacts.length}
                  className="press w-full flex flex-col items-center py-2.5 rounded-[16px] text-white bg-gradient-to-r from-blue-600 to-cyan-500 disabled:opacity-50"
                >
                  <span className="inline-flex items-center gap-2 text-[14px] font-semibold"><Sparkles className="w-4 h-4" />{t('Tulis dengan AI per orang')}</span>
                  <span className="text-[12px] opacity-90">{t('{a} punya catatan, {b} pakai pesan di atas', { a: withNotes, b: contacts.length - withNotes })}</span>
                </button>
              )}
              <p className="text-[12px] text-slate-500 dark:text-slate-400">{t('Nama dan nomor tidak dikirim ke AI. Semua pesan Anda tinjau dulu sebelum terkirim.')}</p>
            </div>
          )}
          {onBulkSend && (
            <button
              type="button"
              onClick={() => go()}
              disabled={!text.trim() || !contacts.length}
              className="press w-full flex items-center justify-center gap-2 py-2.5 rounded-full text-[14px] font-semibold text-white bg-[#25D366] disabled:opacity-50"
            >
              <Send className="w-4 h-4" />
              {t('Kirim pesan di atas ke semua ({n})', { n: contacts.length })}
            </button>
          )}
          {onBulkSend && <p className="px-1 text-xs text-slate-500 dark:text-slate-400">{t('Atau satu per satu lewat WhatsApp di bawah, cara lama tanpa server.')}</p>}
        </div>

        <div className="rounded-[18px] bg-white dark:bg-white/[0.05] border border-slate-200/70 dark:border-white/10 overflow-hidden divide-y divide-slate-100 dark:divide-white/[0.07]">
          {contacts.map((c) => {
            const done = sent.has(c.id);
            return (
              <div key={c.id} className="flex items-center gap-3 px-3.5 py-2.5">
                <span className="flex-1 min-w-0 text-[15px] font-semibold truncate">{c.name}</span>
                <button
                  type="button"
                  aria-label={t('Kirim ke {name}', { name: c.name })}
                  onClick={() => send(c)}
                  disabled={!text.trim()}
                  className={`press flex items-center gap-1.5 px-3 py-1.5 rounded-full text-[13px] font-semibold ${
                    done ? 'bg-slate-100 dark:bg-white/10 text-slate-500 dark:text-slate-300' : 'bg-[#25D366] text-white'
                  }`}
                >
                  {done ? <Check className="w-3.5 h-3.5" /> : <WhatsAppIcon className="w-3.5 h-3.5" />}
                  {done ? t('Terkirim') : t('Kirim')}
                </button>
              </div>
            );
          })}
        </div>
      </div>
    </Sheet>
  );
};
