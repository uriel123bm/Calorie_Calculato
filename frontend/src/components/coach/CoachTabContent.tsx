/**
 * Top-level wrapper for the "מאמן" tab.
 *
 * Shows both:
 * 1. TraineeInvitationsPanel — visible to all users (receive invitations from coaches)
 * 2. CoachDashboard — visible when the user has an active coach profile
 */
import { useEffect, useState } from "react";
import { useCoach } from "../../hooks/useCoach";
import { CoachDashboard } from "./CoachDashboard";
import { TraineeChatPanel } from "./TraineeChatPanel";
import { TraineeGoalsPanel } from "./TraineeGoalsPanel";
import { TraineeInvitationsPanel } from "./TraineeInvitationsPanel";
import { ActivateCoachModal } from "./ActivateCoachModal";

export function CoachTabContent() {
  const { activateCoach, myInvitations, refreshMyInvitations, myRelationships } = useCoach();
  const [showActivate, setShowActivate] = useState(false);

  useEffect(() => {
    void refreshMyInvitations();
  }, [refreshMyInvitations]);

  const pendingCount = myInvitations.filter((i) => i.status === "pending").length;
  // Someone with a coach cares about the chat first, not the coach-activation card.
  const hasActiveCoach = myRelationships.some((r) => r.status === "active");

  return (
    <div className="page-container">
      {/* Trainee invitations banner — always visible */}
      {pendingCount > 0 && (
        <div
          className="section animate-enter"
          style={{ background: "var(--coach-soft)", borderColor: "var(--coach-border)", padding: "14px 18px", display: "flex", alignItems: "center", gap: 12 }}
        >
          <span className="material-symbols-outlined" style={{ color: "var(--coach-accent)", fontSize: 28 }}>notifications_active</span>
          <div style={{ flex: 1 }}>
            <div style={{ fontWeight: 700, fontSize: 15, color: "var(--coach-accent)" }}>
              {pendingCount === 1 ? "קיבלת הזמנה ממאמן!" : `קיבלת ${pendingCount} הזמנות ממאמנים`}
            </div>
            <div style={{ fontSize: 13, color: "var(--on-surface-var)" }}>גלול למטה לצפייה ואישור</div>
          </div>
        </div>
      )}

      {/* Two-way chat with the coach — works without push notifications */}
      {hasActiveCoach && <TraineeChatPanel />}

      {/* Coach dashboard (if coach) or activation prompt */}
      <CoachDashboard onActivateCoach={() => setShowActivate(true)} />

      {!hasActiveCoach && <TraineeChatPanel />}

      {/* Goals proposed by coaches — accept applies to daily targets */}
      <TraineeGoalsPanel />

      {/* Invitation management section */}
      <TraineeInvitationsPanel />

      {showActivate && (
        <ActivateCoachModal
          onClose={() => setShowActivate(false)}
          onActivate={async (bio) => {
            await activateCoach(bio);
            setShowActivate(false);
          }}
        />
      )}
    </div>
  );
}
