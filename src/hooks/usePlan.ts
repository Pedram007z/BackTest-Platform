import { localDayKey } from '../lib/calendar';
import { FREE_PROP_LIMIT, FREE_SESSION_LIMIT, hasAutoTest, onFreePlan, regularSessions } from '../services/plan';
import { useAuth } from '../store/useAuth';
import { useStore } from '../store/useStore';

/**
 * The signed-in account's plan limits (services/plan.ts): on the free plan one session, and the
 * journal, analytics and economic calendar are locked. The server checks the same rules.
 */
export function usePlan() {
  const plan = useStore((s) => s.user.plan);
  const sessions = useStore((s) => regularSessions(s.sessions, s.propAccounts).length);
  const propCount = useStore((s) => s.propAccounts.length);
  const autoTestEndsAt = useStore((s) => s.user.autoTestEndsAt);
  const role = useAuth((s) => s.session?.role);
  const demo = useAuth((s) => s.session?.demo);
  const today = localDayKey();
  const free = onFreePlan({ planId: plan.id, planEndsAt: plan.endsAt, role, demo }, today);
  return {
    /** On the free plan: the journal, analytics and economic calendar are locked. */
    free,
    /** Whether another session can be made (a prop account's sessions are not counted). */
    canAddSession: !free || sessions < FREE_SESSION_LIMIT,
    /**
     * Whether another prop account can be made: the free plan has one, ever (the server also counts
     * deleted ones; this app never deletes one on the free plan).
     */
    canAddProp: !free || propCount < FREE_PROP_LIMIT,
    /** The automatic strategy testing add-on is active (strategies can run in the tester). */
    autoTest: hasAutoTest({ autoTestEndsAt, role, demo }, today),
    autoTestEndsAt,
  };
}
