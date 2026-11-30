import React, { useMemo, useState } from 'react';
import { t } from '../../i18n';
import { motion } from 'motion/react';
import { Bell, CalendarHeart, Check, ChevronRight, Clock, MessageCircle, Send, ShieldCheck, UserPlus, X } from 'lucide-react';
import { Contact } from '../../types/crm';
import { calculateContactStatus } from '../../utils/status';
import { avatarTone, dateParts, dueDate, dueLabel, getInitials } from '../../utils/display';
import { KinshipPulseArc } from './KinshipPulseArc';
import { EmptyState } from '../ui/EmptyState';
import { Sheet, useSticky } from '../ui/Sheet';
import { upcomingImportantDates } from '../../utils/importantDates';

export interface KinshipDashboardViewProps {
  contacts: Contact[];
  onSelectContact: (contact: Contact) => void;
  /** Bell: opens the contacts list filtered to who needs a greeting. */
  onOpenNotifications?: () => void;
  onSapa?: (contact: Contact) => void;
  onLogChat?: (contact: Contact) => void;
  onAddContact?: () => void;
  /** "Nanti": move the contact's next greeting `days` days ahead without marking it done. */
  onSnooze?: (contact: Contact, days: number) => void;
  /** Shows the monthly backup reminder card. */
  backupDue?: boolean;
  onBackup?: () => void;
  onDismissBackup?: () => void;
  /** Sapa banyak: card for the campaign on the server, and "Sapa semua" on Perlu disapa. */
  bulkCard?: { title: string; sent: number; total: number; finished: boolean } | null;
  onOpenBulk?: () => void;
  onDismissBulk?: () => void;
  onGroupSapaDue?: (contacts: Contact[]) => void;
  now?: Date;
}

const SNOOZE_CHOICES = [
  { days: 1, label: 'Besok' },
  { days: 3, label: '3 hari lagi' },
  { days: 7, label: 'Minggu depan' },
];

const DUE_PREVIEW = 5;

export const rowMotion = (index: number) => ({
  initial: { opacity: 0, y: 10 },
  animate: { opacity: 1, y: 0 },
  transition: { delay: Math.min(index, 8) * 0.04, type: 'spring', damping: 26, stiffness: 300 } as const,
});

export const KinshipDashboardView: React.FC<KinshipDashboardViewProps> = ({
  contacts,
  onSelectContact,
  onOpenNotifications,
  onSapa,
  onLogChat,
  onAddContact,
  onSnooze,
  backupDue,
  onBackup,
  onDismissBackup,
  bulkCard,
  onOpenBulk,
  onDismissBulk,
  onGroupSapaDue,
  now = new Date(),
}) => {
  const [showAllDue, setShowAllDue] = useState(false);
  const [snoozeTarget, setSnoozeTarget] = useState<Contact | null>(null);
  const snoozeContact = useSticky(snoozeTarget);
  const dateEvents = useMemo(() => upcomingImportantDates(contacts, now, 7), [contacts, now]);
  const { activeCount, dueCount, pausedCount, healthScore, dueContacts, upcoming } = useMemo(() => {
    let paused = 0;
    const withStatus = contacts.map((contact) => {
      if (typeof contact.followUpCycleDays === 'number' && contact.followUpCycleDays <= 0) paused += 1;
      return { contact, status: calculateContactStatus(contact, now) };
    });
    const due = withStatus.filter(({ status }) => status.isOverdue).sort((a, b) => b.status.daysOverdue - a.status.daysOverdue);
    const soon = withStatus
      .filter(({ status }) => !status.isOverdue && (status.daysRemaining ?? Infinity) <= 7)
      .sort((a, b) => (a.status.daysRemaining ?? 0) - (b.status.daysRemaining ?? 0));
    const active = contacts.length;
    return {
      activeCount: active,
      dueCount: due.length,
      pausedCount: paused,
      healthScore: active === 0 ? 100 : Math.round(((active - due.length) / active) * 100),
      dueContacts: due,
      upcoming: soon,
    };
  }, [contacts, now]);

  return (
    <div className="relative w-full max-w-2xl mx-auto px-4 pt-3 pb-32 space-y-6 text-slate-900 dark:text-white">
      <header className="flex items-center justify-between">
        <h1 className="text-[32px] leading-tight font-extrabold tracking-tight">{t("Radar Sapa")}</h1>
        <button
          type="button"
          aria-label={t("Lihat kontak yang perlu disapa")}
          onClick={onOpenNotifications}
          className="press relative w-10 h-10 rounded-full bg-white/80 dark:bg-white/10 border border-white/80 dark:border-white/15 text-slate-700 dark:text-slate-200 flex items-center justify-center"
        >
          <Bell className="w-[18px] h-[18px]" />
          {dueCount > 0 && (
            <span
              data-testid="notification-badge"
              className="absolute -top-0.5 -right-0.5 min-w-[18px] h-[18px] px-1 rounded-full bg-rose-500 text-white text-[10px] font-extrabold flex items-center justify-center ring-2 ring-[#F2F2F7] dark:ring-[#090A0F]"
            >
              {dueCount}
            </span>
          )}
        </button>
      </header>

      <section aria-label={t("Denyut Sapa")} data-tour="radar-pulse">
        <KinshipPulseArc score={healthScore} activeCount={activeCount} dueCount={dueCount} pausedCount={pausedCount} />
      </section>

      {bulkCard && onOpenBulk && (
        <section aria-label={t('Sapa banyak')} className="flex items-center gap-3 p-3.5 rounded-[22px] bg-emerald-500/10 border border-emerald-500/25">
          <button type="button" onClick={onOpenBulk} className="flex-1 min-w-0 flex items-center gap-3 text-left">
            <span className="w-10 h-10 rounded-full flex items-center justify-center bg-emerald-500/15 text-emerald-600 dark:text-emerald-300 shrink-0">
              <Send className="w-5 h-5" />
            </span>
            <span className="flex-1 min-w-0">
              <span className="block text-[14px] font-semibold truncate">
                {bulkCard.finished ? t('Sapa banyak selesai') : t('Sapa banyak berjalan')}
              </span>
              <span className="block text-xs text-slate-600 dark:text-slate-300 truncate">
                {t('{title} · {sent}/{total} terkirim', { title: bulkCard.title, sent: bulkCard.sent, total: bulkCard.total })}
              </span>
            </span>
            <ChevronRight className="w-4 h-4 text-slate-400 shrink-0" />
          </button>
          {onDismissBulk && (
            <button type="button" aria-label={t('Sembunyikan')} onClick={onDismissBulk} className="press w-8 h-8 rounded-full flex items-center justify-center text-slate-500 dark:text-slate-400">
              <X className="w-4 h-4" />
            </button>
          )}
        </section>
      )}

      {backupDue && onBackup && (
        <section aria-label={t('Cadangkan data')} className="flex items-center gap-3 p-3.5 rounded-[22px] bg-amber-500/10 border border-amber-500/25">
          <span className="w-10 h-10 rounded-full flex items-center justify-center bg-amber-500/15 text-amber-600 dark:text-amber-300 shrink-0">
            <ShieldCheck className="w-5 h-5" />
          </span>
          <div className="flex-1 min-w-0">
            <p className="text-[14px] font-semibold">{t('Sudah sebulan belum dicadangkan')}</p>
            <p className="text-xs text-slate-600 dark:text-slate-300">{t('Data Sapa hanya ada di HP ini. Simpan cadangannya.')}</p>
            <button type="button" onClick={onBackup} className="press mt-2 px-3 py-1.5 rounded-full text-[13px] font-semibold bg-amber-500 text-white">
              {t('Cadangkan sekarang')}
            </button>
          </div>
          {onDismissBackup && (
            <button type="button" aria-label={t('Ingatkan nanti')} onClick={onDismissBackup} className="press self-start w-8 h-8 rounded-full flex items-center justify-center text-slate-500 dark:text-slate-400">
              <X className="w-4 h-4" />
            </button>
          )}
        </section>
      )}

      {contacts.length === 0 ? (
        <EmptyState
          icon={<UserPlus className="w-7 h-7" />}
          title={t("Belum ada kontak")}
          body={t('Tambahkan orang-orang yang ingin Anda jaga silaturahminya.')}
          actionLabel={onAddContact ? t('Tambah kontak') : undefined}
          onAction={onAddContact}
        />
      ) : (
        <>
          {dateEvents.length > 0 && (
            <section aria-label={t('Hari penting')} className="space-y-2">
              <h2 className="text-[17px] font-bold px-1">{t('Hari penting')}</h2>
              <div className="rounded-[22px] bg-white/85 dark:bg-[#1C1C1E]/80 border border-white/80 dark:border-white/10 overflow-hidden divide-y divide-slate-100 dark:divide-white/[0.07]">
                {dateEvents.map((ev, i) => (
                  <motion.div
                    key={`${ev.contact.id}-${ev.label}-${ev.date}`}
                    {...rowMotion(i)}
                    data-testid={`date-event-${ev.contact.id}`}
                    onClick={() => onSelectContact(ev.contact)}
                    className="flex items-center gap-3 px-3.5 py-3 cursor-pointer active:bg-slate-50 dark:active:bg-white/5"
                  >
                    <span className="w-10 h-10 rounded-full flex items-center justify-center bg-pink-500/10 text-pink-600 dark:text-pink-300 shrink-0">
                      <CalendarHeart className="w-5 h-5" />
                    </span>
                    <div className="flex-1 min-w-0">
                      <p className="text-[15px] font-semibold truncate">{ev.contact.name}</p>
                      <p className={`text-xs font-semibold truncate ${ev.inDays === 0 ? 'text-pink-600 dark:text-pink-300' : 'text-slate-500 dark:text-slate-400'}`}>
                        {ev.label} · {ev.inDays === 0 ? t('Hari ini') : ev.inDays === 1 ? t('Besok') : t('{n} hari lagi', { n: ev.inDays })}
                      </p>
                    </div>
                    {onSapa && (
                      <button
                        type="button"
                        aria-label={t('Sapa {name}', { name: ev.contact.name })}
                        onClick={(e) => {
                          e.stopPropagation();
                          onSapa(ev.contact);
                        }}
                        className="press w-9 h-9 rounded-full flex items-center justify-center bg-[#25D366] text-white shadow-[0_6px_14px_-6px_rgba(37,211,102,0.8)] shrink-0"
                      >
                        <MessageCircle className="w-4 h-4" />
                      </button>
                    )}
                  </motion.div>
                ))}
              </div>
            </section>
          )}

          <section aria-label={t("Perlu disapa")} className="space-y-2">
            <div className="flex items-baseline justify-between px-1">
              <h2 className="text-[17px] font-bold">{t("Perlu disapa")}</h2>
              {onGroupSapaDue && dueContacts.length >= 2 && (
                <button
                  type="button"
                  onClick={() => onGroupSapaDue(dueContacts.map((d) => d.contact))}
                  className="ml-auto mr-3 text-sm font-semibold text-emerald-600 dark:text-emerald-400"
                >
                  {t('Sapa semua ({n})', { n: dueContacts.length })}
                </button>
              )}
              {dueContacts.length > DUE_PREVIEW && (
                <button
                  type="button"
                  onClick={() => setShowAllDue((v) => !v)}
                  aria-expanded={showAllDue}
                  className="text-sm font-semibold text-blue-600 dark:text-cyan-400"
                >
                  {showAllDue ? t('Lebih sedikit') : t('Lihat semua ({count})', { count: dueContacts.length })}
                </button>
              )}
            </div>

            {dueContacts.length === 0 ? (
              <EmptyState
                tone="success"
                icon={<Check className="w-7 h-7" />}
                title={t("Semua aman hari ini")}
                body={t('Tidak ada yang perlu disapa sekarang.')}
              />
            ) : (
              <div className="rounded-[22px] bg-white/85 dark:bg-[#1C1C1E]/80 border border-white/80 dark:border-white/10 overflow-hidden divide-y divide-slate-100 dark:divide-white/[0.07]">
                {(showAllDue ? dueContacts : dueContacts.slice(0, DUE_PREVIEW)).map(({ contact, status }, i) => (
                  <motion.div
                    key={contact.id}
                    {...rowMotion(i)}
                    data-testid={`attention-card-${contact.id}`}
                    onClick={() => onSelectContact(contact)}
                    className="flex items-center gap-3 px-3.5 py-3 cursor-pointer active:bg-slate-50 dark:active:bg-white/5"
                  >
                    <span className={`w-10 h-10 rounded-full flex items-center justify-center text-[13px] font-bold shrink-0 ${avatarTone(contact.name)}`}>
                      {getInitials(contact.name)}
                    </span>
                    <div className="flex-1 min-w-0">
                      <p className="text-[15px] font-semibold truncate">{contact.name}</p>
                      <p className="text-xs font-semibold text-rose-500 dark:text-rose-400">{dueLabel(status, contact.lastContactedDate)}</p>
                      {contact.possibleFollowUpTopic && (
                        <p className="text-xs text-slate-500 dark:text-slate-400 truncate">{t('Topik:')} {contact.possibleFollowUpTopic}</p>
                      )}
                    </div>
                    {onSnooze && (
                      <button
                        type="button"
                        aria-label={t('Tunda {name}', { name: contact.name })}
                        onClick={(e) => {
                          e.stopPropagation();
                          setSnoozeTarget(contact);
                        }}
                        className="press w-9 h-9 rounded-full flex items-center justify-center bg-slate-100 dark:bg-white/10 text-slate-600 dark:text-slate-200 shrink-0"
                      >
                        <Clock className="w-4 h-4" />
                      </button>
                    )}
                    {onLogChat && (
                      <button
                        type="button"
                        aria-label={t('Tandai sudah sapa {name}', { name: contact.name })}
                        onClick={(e) => {
                          e.stopPropagation();
                          onLogChat(contact);
                        }}
                        className="press w-9 h-9 rounded-full flex items-center justify-center bg-slate-100 dark:bg-white/10 text-slate-600 dark:text-slate-200 shrink-0"
                      >
                        <Check className="w-4 h-4" />
                      </button>
                    )}
                    {onSapa && (
                      <button
                        type="button"
                        aria-label={t('Sapa {name}', { name: contact.name })}
                        onClick={(e) => {
                          e.stopPropagation();
                          onSapa(contact);
                        }}
                        className="press w-9 h-9 rounded-full flex items-center justify-center bg-[#25D366] text-white shadow-[0_6px_14px_-6px_rgba(37,211,102,0.8)] shrink-0"
                      >
                        <MessageCircle className="w-4 h-4" />
                      </button>
                    )}
                  </motion.div>
                ))}
              </div>
            )}
          </section>

          {upcoming.length > 0 && (
            <section aria-label={t("7 hari ke depan")} className="space-y-2">
              <h2 className="text-[17px] font-bold px-1">{t("7 hari ke depan")}</h2>
              <div className="rounded-[22px] bg-white/85 dark:bg-[#1C1C1E]/80 border border-white/80 dark:border-white/10 overflow-hidden divide-y divide-slate-100 dark:divide-white/[0.07]">
                {upcoming.map(({ contact, status }, i) => {
                  const date = dueDate(contact.nextSpecificFollowUp, status);
                  const parts = date ? dateParts(date) : null;
                  return (
                    <motion.button
                      type="button"
                      key={contact.id}
                      {...rowMotion(i)}
                      data-testid={`radar-item-${contact.id}`}
                      onClick={() => onSelectContact(contact)}
                      className="w-full flex items-center gap-3 px-3.5 py-3 text-left active:bg-slate-50 dark:active:bg-white/5"
                    >
                      <span className="w-11 text-center shrink-0">
                        <span className="block text-lg font-bold leading-none">{parts?.day ?? '-'}</span>
                        <span className="block text-[10px] font-semibold uppercase text-slate-500 dark:text-slate-400 mt-0.5">{parts?.weekday}</span>
                      </span>
                      <span className="flex-1 min-w-0">
                        <span className="block text-[15px] font-semibold truncate">{contact.name}</span>
                        <span className="block text-xs text-slate-500 dark:text-slate-400 truncate">
                          {contact.possibleFollowUpTopic || dueLabel(status, contact.lastContactedDate)}
                        </span>
                      </span>
                      <ChevronRight className="w-4 h-4 text-slate-300 dark:text-slate-600 shrink-0" />
                    </motion.button>
                  );
                })}
              </div>
            </section>
          )}
        </>
      )}

      <Sheet isOpen={Boolean(snoozeTarget)} onClose={() => setSnoozeTarget(null)} ariaLabel={t('Tunda sapaan')}>
        <div className="px-5 pt-2 pb-6 space-y-3">
          <div>
            <h2 className="text-lg font-bold">{t('Sapa {name} nanti', { name: snoozeContact?.name ?? '' })}</h2>
            <p className="text-sm text-slate-500 dark:text-slate-400">{t('Belum dihitung sudah disapa. Muncul lagi di daftar pada hari yang dipilih.')}</p>
          </div>
          <div className="rounded-[18px] bg-white dark:bg-white/[0.05] border border-slate-200/70 dark:border-white/10 overflow-hidden divide-y divide-slate-100 dark:divide-white/[0.07]">
            {SNOOZE_CHOICES.map((c) => (
              <button
                key={c.days}
                type="button"
                onClick={() => {
                  if (snoozeContact) onSnooze?.(snoozeContact, c.days);
                  setSnoozeTarget(null);
                }}
                className="w-full flex items-center gap-3 px-4 py-3.5 text-left text-[15px] font-semibold active:bg-slate-50 dark:active:bg-white/5"
              >
                <Clock className="w-4 h-4 text-slate-400" />
                {t(c.label)}
              </button>
            ))}
          </div>
        </div>
      </Sheet>
    </div>
  );
};
