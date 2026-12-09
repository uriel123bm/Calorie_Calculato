import { useEffect, useMemo, useState } from "react";
import { useCoach } from "../../hooks/useCoach";
import { EmptyState, LoadingSkeleton, StatCard, StatusBadge } from "../ui";
import { CoachOverviewList } from "./CoachOverviewList";
import { GoalNoticesBanner } from "./GoalNoticesBanner";
import { InviteTraineeModal } from "./InviteTraineeModal";
import { TraineeDashboard } from "./TraineeDashboard";
import { buildTraineeTodayRows } from "../../utils/coachOverview";
import type { TraineeListItem } from "../../services/coachApi";

interface CoachDashboardProps {
  onActivateCoach: () => void;
}

export function CoachDashboard({ onActivateCoach }: CoachDashboardProps) {
  const {
    isCoach,
    profileLoading,
    coachProfile,
    trainees,
    traineesLoading,
    traineesOverview,
    traineesOverviewLoading,
    refreshOverview,
    goalNotices,
    acknowledgeGoalNotice,
    coachInvitations,
    invitationsLoading,
    refreshTrainees,
    refreshCoachInvitations,
    sendCoachInvitation,
    cancelCoachInvitation,
    removeTrainee,
    error,
    clearError,
  } = useCoach();

  const [showInviteModal, setShowInviteModal] = useState(false);
  const [selectedTrainee, setSelectedTrainee] = useState<TraineeListItem | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);

  // Accepted invites for people already in the trainee list stay off this
  // panel — removing the trainee cleans them up server-side in one action.
  const visibleInvitations = useMemo(() => {
    const activeEmails = new Set(trainees.map((t) => t.email.trim().toLowerCase()));
    const activeIds = new Set(trainees.map((t) => t.trainee_id));
    return coachInvitations.filter((inv) => {
      if (inv.status !== "accepted") return true;
      const email = inv.trainee_email.trim().toLowerCase();
      if (activeEmails.has(email)) return false;
      if (inv.trainee_id && activeIds.has(inv.trainee_id)) return false;
      return true;
    });
  }, [coachInvitations, trainees]);

  const todayRows = useMemo(() => buildTraineeTodayRows(traineesOverview), [traineesOverview]);

  const handleRemoveTrainee = async (trainee: TraineeListItem) => {
    if (!window.confirm(`להסיר את ${trainee.username} מרשימת המתאמנים?\nהגישה לנתונים תיפסק מיד.`)) {
      return;
    }
    setBusyId(trainee.relationship_id);
    try {
      await removeTrainee(trainee.relationship_id);
      if (selectedTrainee?.relationship_id === trainee.relationship_id) {
        setSelectedTrainee(null);
      }
    } finally {
      setBusyId(null);
    }
  };

  const handleRemoveInvitation = async (invitationId: string, pending: boolean) => {
    const msg = pending
      ? "לבטל את ההזמנה הממתינה?"
      : "להסיר את ההזמנה מהרשימה?";
    if (!window.confirm(msg)) return;
    setBusyId(invitationId);
    try {
      await cancelCoachInvitation(invitationId);
    } finally {
      setBusyId(null);
    }
  };

  const handleRefreshAll = async () => {
    setRefreshing(true);
    try {
      await Promise.all([refreshTrainees(), refreshOverview(), refreshCoachInvitations()]);
    } finally {
      setRefreshing(false);
    }
  };

  useEffect(() => {
    if (isCoach) {
      void refreshTrainees();
      void refreshOverview();
      void refreshCoachInvitations();
    }
  }, [isCoach, refreshTrainees, refreshOverview, refreshCoachInvitations]);

  if (profileLoading) {
    return (
      <div className="page-container">
        <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
          <LoadingSkeleton height={60} borderRadius={20} />
          <LoadingSkeleton height={100} borderRadius={20} />
          <LoadingSkeleton height={200} borderRadius={20} />
        </div>
      </div>
    );
  }

  if (!isCoach) {
    return (
      <div className="page-container">
        <div className="page-hero" style={{ flexDirection: "column", alignItems: "flex-start", gap: 8 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
            <span className="material-symbols-outlined" style={{ fontSize: 40, color: "var(--coach-accent)" }}>
              supervisor_account
            </span>
            <div>
              <h2 className="page-title" style={{ color: "var(--coach-accent)" }}>מרחב מאמן</h2>
              <p className="page-subtitle">נהל את המתאמנים שלך</p>
            </div>
          </div>
        </div>

        <div className="section animate-enter" style={{ background: "var(--coach-soft)", borderColor: "var(--coach-border)" }}>
          <div style={{ display: "flex", flexDirection: "column", gap: 14, alignItems: "center", textAlign: "center", padding: "12px 0" }}>
            <span className="material-symbols-outlined" style={{ fontSize: 52, color: "var(--coach-accent)", opacity: 0.85 }}>
              fitness_center
            </span>
            <h3 style={{ margin: 0, fontFamily: "var(--font-head)", fontSize: 18, color: "var(--on-surface)" }}>
              הפוך למאמן
            </h3>
            <p style={{ margin: 0, fontSize: 14, color: "var(--on-surface-var)", maxWidth: 300, lineHeight: 1.6 }}>
              פתח מרחב מאמן כדי להזמין מתאמנים, לצפות בנתוני התזונה שלהם ולהגדיר להם יעדים.
            </p>
            <button
              type="button"
              className="primary"
              style={{ background: "var(--coach-accent)", marginTop: 4 }}
              onClick={onActivateCoach}
            >
              <span className="material-symbols-outlined">add_circle</span>
              הפעל מרחב מאמן
            </button>
          </div>
        </div>
      </div>
    );
  }

  if (selectedTrainee) {
    return (
      <TraineeDashboard
        trainee={selectedTrainee}
        onBack={() => setSelectedTrainee(null)}
        onRemoveTrainee={() => void handleRemoveTrainee(selectedTrainee)}
        removing={busyId === selectedTrainee.relationship_id}
      />
    );
  }

  const pendingInvitations = coachInvitations.filter((i) => i.status === "pending");

  return (
    <div className="page-container">
      {error && (
        <div className="section" style={{ background: "#fce8e8", borderColor: "#f5c6c6" }}>
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
            <span style={{ fontSize: 14, color: "var(--danger)" }}>{error}</span>
            <button type="button" className="ghost" onClick={clearError} style={{ padding: "2px 8px" }}>סגור</button>
          </div>
        </div>
      )}

      {/* Header */}
      <div className="page-hero animate-enter">
        <span className="material-symbols-outlined" style={{ fontSize: 40, color: "var(--coach-accent)" }}>
          supervisor_account
        </span>
        <div>
          <h2 className="page-title" style={{ color: "var(--coach-accent)" }}>מרחב מאמן</h2>
          <p className="page-subtitle">{coachProfile?.bio ?? "ניהול מתאמנים"}</p>
        </div>
        <button
          type="button"
          className="primary"
          style={{ background: "var(--coach-accent)", marginRight: "auto" }}
          onClick={() => setShowInviteModal(true)}
        >
          <span className="material-symbols-outlined">person_add</span>
          הזמן מתאמן
        </button>
      </div>

      {/* Stats row */}
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(140px, 1fr))", gap: 12, marginBottom: 4 }}>
        <StatCard icon="group" value={trainees.length} label="מתאמנים פעילים" />
        <StatCard icon="schedule" value={pendingInvitations.length} label="הזמנות ממתינות" />
      </div>

      {/* Goal answers from trainees */}
      <GoalNoticesBanner notices={goalNotices} onAcknowledge={(id) => void acknowledgeGoalNotice(id)} />

      {/* Today's snapshot of every trainee */}
      <div className="section animate-enter" style={{ animationDelay: "80ms" }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 14 }}>
          <h2 style={{ margin: 0 }}>
            <span className="material-symbols-outlined">today</span>
            היום במבט
          </h2>
          <button
            type="button"
            className="ghost"
            onClick={() => void handleRefreshAll()}
            disabled={refreshing}
            aria-label="רענן נתוני מתאמנים"
            style={{ padding: "4px 10px", fontSize: 13 }}
          >
            <span
              className="material-symbols-outlined"
              style={{ fontSize: 16, animation: refreshing ? "spin 1s linear infinite" : "none" }}
            >
              refresh
            </span>
          </button>
        </div>

        {traineesLoading && trainees.length === 0 ? (
          <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
            {[1, 2, 3].map((n) => <LoadingSkeleton key={n} height={104} borderRadius={14} />)}
          </div>
        ) : trainees.length === 0 ? (
          <EmptyState
            icon="group_off"
            title="אין מתאמנים עדיין"
            message="שלח הזמנה למתאמן הראשון שלך"
            action={
              <button type="button" className="primary" style={{ background: "var(--coach-accent)" }} onClick={() => setShowInviteModal(true)}>
                הזמן מתאמן
              </button>
            }
          />
        ) : (
          <CoachOverviewList
            trainees={trainees}
            rows={todayRows}
            loading={traineesOverviewLoading}
            busyId={busyId}
            onSelect={setSelectedTrainee}
            onRemove={(trainee) => void handleRemoveTrainee(trainee)}
          />
        )}
      </div>

      {/* Sent invitations (accepted+active trainees are hidden — one remove is enough) */}
      {visibleInvitations.length > 0 && (
        <div className="section animate-enter" style={{ animationDelay: "160ms" }}>
          <h2 style={{ marginBottom: 14 }}>
            <span className="material-symbols-outlined">mail</span>
            הזמנות שנשלחו
          </h2>
          {invitationsLoading ? (
            <LoadingSkeleton height={50} borderRadius={12} />
          ) : (
            <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
              {visibleInvitations.slice(0, 10).map((inv) => (
                <div key={inv.id} className="premium-card" style={{ display: "flex", alignItems: "center", gap: 12, padding: "12px 16px" }}>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ fontSize: 14, fontWeight: 600, overflow: "hidden", textOverflow: "ellipsis" }}>{inv.trainee_email}</div>
                    <div style={{ fontSize: 12, color: "var(--on-surface-var)", marginTop: 2 }}>
                      {new Date(inv.created_at).toLocaleDateString("he-IL")}
                    </div>
                  </div>
                  <StatusBadge status={inv.status} />
                  <button
                    type="button"
                    className="ghost"
                    style={{
                      fontSize: 12,
                      padding: "4px 10px",
                      ...(inv.status === "pending"
                        ? {}
                        : { color: "var(--danger)", borderColor: "var(--danger)" }),
                    }}
                    disabled={busyId === inv.id}
                    aria-label={inv.status === "pending" ? `בטל הזמנה ל-${inv.trainee_email}` : `הסר הזמנה ל-${inv.trainee_email}`}
                    onClick={() => void handleRemoveInvitation(inv.id, inv.status === "pending")}
                  >
                    <span className="material-symbols-outlined" style={{ fontSize: 16 }}>
                      {inv.status === "pending" ? "cancel" : "delete"}
                    </span>
                    {inv.status === "pending" ? "בטל" : "הסר"}
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {showInviteModal && (
        <InviteTraineeModal
          onClose={() => setShowInviteModal(false)}
          onSend={sendCoachInvitation}
        />
      )}
    </div>
  );
}
