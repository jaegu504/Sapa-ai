import { useCallback, useEffect, useRef, useState } from 'react';
import { t } from '../i18n';
import type { Contact } from '../types/crm';
import { applyBulkResults } from '../services/contactService';
import {
  errorText, getActiveCampaign, getCampaign, getServerLink, isFinished, saveActiveCampaign,
  type ActiveCampaign, type Campaign,
} from '../services/sapaBanyakService';

const POLL_MS = 5000;

/**
 * Follows the campaign Sapa started on the server: polls while it runs (and the app is visible),
 * logs every sent person as greeted once, and marks people who replied "stop" as "jangan kirim".
 */
export function useSapaBanyakCampaign(onContactsChanged: (contacts: Contact[]) => void, onFinished: (c: Campaign) => void) {
  const [active, setActive] = useState<ActiveCampaign | null>(() => getActiveCampaign());
  const [campaign, setCampaign] = useState<Campaign | null>(null);
  const [error, setError] = useState('');
  const activeRef = useRef(active);
  activeRef.current = active;
  const busy = useRef(false);
  const callbacks = useRef({ onContactsChanged, onFinished });
  callbacks.current = { onContactsChanged, onFinished };

  const refresh = useCallback(async (): Promise<Campaign | null> => {
    const record = activeRef.current;
    const link = getServerLink();
    if (!record || !link || busy.current) return null;
    busy.current = true;
    try {
      const c = await getCampaign(link, record.id);
      if (activeRef.current?.id !== record.id) return null;
      const sent = c.items
        .filter((i) => i.ref && i.status === 'sent' && !record.logged.includes(i.ref))
        .map((i) => ({ id: i.ref as string, at: new Date(i.sentAt || Date.now()).toISOString() }));
      const optedOut = c.items.filter((i) => i.ref && i.optOut && !record.optedOut.includes(i.ref)).map((i) => i.ref as string);
      if (sent.length || optedOut.length) {
        const changed = await applyBulkResults(sent, optedOut, t('Disapa lewat Sapa banyak'));
        const next = { ...record, logged: [...record.logged, ...sent.map((s) => s.id)], optedOut: [...record.optedOut, ...optedOut] };
        saveActiveCampaign(next);
        setActive(next);
        if (changed.length) callbacks.current.onContactsChanged(changed);
      }
      setCampaign((prev) => {
        if (prev && !isFinished(prev) && isFinished(c)) callbacks.current.onFinished(c);
        return c;
      });
      setError('');
      return c;
    } catch (err) {
      setError(errorText(err));
      return null;
    } finally {
      busy.current = false;
    }
  }, []);

  const finished = campaign ? isFinished(campaign) : false;
  useEffect(() => {
    if (!active || finished) return;
    refresh();
    const timer = setInterval(() => {
      if (typeof document === 'undefined' || !document.hidden) refresh();
    }, POLL_MS);
    return () => clearInterval(timer);
  }, [active?.id, finished, refresh]);

  const track = useCallback((id: string, title: string) => {
    const record = { id, title, logged: [], optedOut: [] };
    saveActiveCampaign(record);
    setCampaign(null);
    setError('');
    setActive(record);
  }, []);

  /** Hide the Radar card; a finished campaign is forgotten, a running one only hidden. */
  const dismiss = useCallback(() => {
    const record = activeRef.current;
    if (!record) return;
    if (campaign && isFinished(campaign)) {
      saveActiveCampaign(null);
      setActive(null);
      setCampaign(null);
    } else {
      const next = { ...record, dismissed: true };
      saveActiveCampaign(next);
      setActive(next);
    }
  }, [campaign]);

  return { active, campaign, error, refresh, track, dismiss };
}
