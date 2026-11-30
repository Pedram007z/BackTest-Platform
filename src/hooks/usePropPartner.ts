import { useEffect, useState } from 'react';
import { backend } from '../services';
import type { PropPlacement, PublicPropPartner } from '../services/propTracking';
import { useAuth } from '../store/useAuth';

/**
 * The partner prop firm offered in the prop section (null: none, or not for this user). Asked once per
 * page load and account; the places the offer is shown are reported together a moment later.
 */

let cached: { userId: string; at: number; promise: Promise<PublicPropPartner | null> } | null = null;
const TTL = 10 * 60_000;

export function usePropPartner(): PublicPropPartner | null {
  const userId = useAuth((s) => s.session?.userId ?? '');
  const [partner, setPartner] = useState<PublicPropPartner | null>(null);
  useEffect(() => {
    if (!userId) return;
    if (!cached || cached.userId !== userId || Date.now() - cached.at > TTL) cached = { userId, at: Date.now(), promise: backend.propPartner().catch(() => null) };
    let alive = true;
    void cached.promise.then((p) => alive && setPartner(p));
    return () => {
      alive = false;
    };
  }, [userId]);
  return partner;
}

const pending = new Set<PropPlacement>();
let timer: ReturnType<typeof setTimeout> | undefined;

/** The offer was shown at `placement` (sent with the others shown in the next second). */
export function reportImpression(placement: PropPlacement) {
  pending.add(placement);
  clearTimeout(timer);
  timer = setTimeout(() => {
    const list = [...pending];
    pending.clear();
    void backend.propImpressions(list).catch(() => undefined);
  }, 1_000);
}
