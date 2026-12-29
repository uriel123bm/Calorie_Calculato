import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { isAxiosError } from "axios";
import { AuthPage } from "./components/AuthPage";
import { DailyTracker } from "./components/DailyTracker";
import { IngredientTable } from "./components/IngredientTable";
import { JournalPage } from "./components/JournalPage";
import { MealsSection } from "./components/MealsSection";
import { MyProductsSection } from "./components/MyProductsSection";
import { MyRecipesSection } from "./components/MyRecipesSection";
import { PdfExportButton } from "./components/PdfExportButton";
import { ProgressPage } from "./components/ProgressPage";
import { WorkoutPage } from "./components/WorkoutPage";
import { VitaminsSection } from "./components/VitaminsSection";
import { RecipeNameInput } from "./components/RecipeNameInput";
import { RecipeSummary } from "./components/RecipeSummary";
import { PersonalPlanQuestionnaire } from "./components/PersonalPlanQuestionnaire";
import { RecentIngredientChips } from "./components/RecentIngredientChips";
import { useAuth } from "./context/AuthContext";
import { useToast } from "./context/ToastContext";
import { useBodyMetrics } from "./hooks/useBodyMetrics";
import { usePersonalPlan } from "./hooks/usePersonalPlan";
import { useDailyTracker } from "./hooks/useDailyTracker";
import { useVitamins } from "./hooks/useVitamins";
import { usePushNotifications } from "./hooks/usePushNotifications";
import { ReminderTimesSheet } from "./components/ReminderTimesSheet";
import { BackupSheet } from "./components/BackupSheet";
import { ChatLinkSheet } from "./components/ChatLinkSheet";
import { applyTheme } from "./hooks/useDarkMode";
import { useWaterTracker } from "./hooks/useWaterTracker";
import { useUserSettings } from "./hooks/useUserSettings";
import { useChatBotStatus } from "./hooks/useChatBotStatus";
import { useOnlineStatus } from "./hooks/useOnlineStatus";
import { useIngredientRows } from "./hooks/useIngredientRows";
import { useSavedRecipes } from "./hooks/useSavedRecipes";
import { useUserProducts } from "./hooks/useUserProducts";
import { useAutoLearnProducts } from "./hooks/useAutoLearnProducts";
import type { IngredientRowState, NutritionPer100g } from "./types";
import type { PersonalPlanAnswers, PersonalPlanResult } from "./types/personalPlan";
import { applyPersonalPlanToApp } from "./utils/applyPersonalPlan";
import { divideTotalsByServings } from "./utils/nutritionMath";
import { exportRecipeCsv } from "./utils/exportCsv";
import { apiPushSendTest } from "./services/api";
import { getRecentIngredients } from "./services/recentIngredients";
import { recentMealsToRepeat } from "./utils/recentMeals";
import { CoachTabContent } from "./components/coach/CoachTabContent";
import { InviteLinkHandler } from "./components/coach/InviteLinkHandler";
import { AccessRevokedNoticeModal } from "./components/coach/AccessRevokedNoticeModal";
import { ActivateCoachModal } from "./components/coach/ActivateCoachModal";
import { QuickAddFab } from "./components/QuickAddSheet";
import { CoachProvider, useCoach } from "./hooks/useCoach";

type TabId = "home" | "workouts" | "journal" | "progress" | "library" | "coach";
type LibraryTabId = "products" | "meals" | "recipe";

const TABS: { id: TabId; icon: string; label: string }[] = [
  { id: "home",     icon: "home",               label: "ראשי"    },
  { id: "workouts", icon: "fitness_center",     label: "אימונים" },
  { id: "progress", icon: "show_chart",         label: "התקדמות" },
  { id: "library",  icon: "local_library",      label: "ספרייה"  },
  { id: "coach",    icon: "supervisor_account", label: "מאמן"    },
];

/** תתי־לשוניות בתוך עמוד הספרייה */
const LIBRARY_TABS: { id: LibraryTabId; icon: string; label: string }[] = [
  { id: "products", icon: "inventory_2",     label: "מוצרים" },
  { id: "meals",    icon: "lunch_dining",    label: "ארוחות" },
  { id: "recipe",   icon: "restaurant_menu", label: "מתכון"  },
];

const DEFAULT_ROW_COUNT = 4;
const recipeDraftKey = (uid: string) => `user_${uid}:recipe_draft:v1`;
const onboardingSeenKey = (uid: string) => `user_${uid}:onboarding_seen:v1`;

export default function App() {
  const { user, loading: authLoading, logout } = useAuth();

  if (authLoading) {
    return (
      <div className="app-loading-screen">
        <span className="app-loading-spinner" />
        <p>טוען...</p>
      </div>
    );
  }

  // Not logged in → show auth screen
  if (!user) {
    return <AuthPage />;
  }

  return (
    <CoachProvider key={user.id} userId={user.id}>
      <AppShell userId={user.id} username={user.username} onLogout={logout} />
    </CoachProvider>
  );
}

// ── Inner shell (only rendered when logged in) ──────────

function AppShell({
  userId,
  username,
  onLogout,
}: {
  userId: string;
  username: string;
  onLogout: () => Promise<void>;
}) {
  type DeletedRowUndo = {
    row: IngredientRowState;
    index: number;
  };
  // New coaches land on the coach tab automatically
  const [activeTab, setActiveTab] = useState<TabId>(() => {
    try {
      if (sessionStorage.getItem("auth:newCoach") === "1") {
        sessionStorage.removeItem("auth:newCoach");
        return "coach";
      }
    } catch { /* ignore */ }
    return "home";
  });
  const [journalInitialDate, setJournalInitialDate] = useState<string | null>(null);
  const [libraryTab, setLibraryTab] = useState<LibraryTabId>("products");
  const [recipeName, setRecipeName] = useState("");
  const [servings, setServings] = useState(1);
  const [recipeSaved, setRecipeSaved] = useState(false);
  const [saveDuplicate, setSaveDuplicate] = useState(false);
  const [showOnboarding, setShowOnboarding] = useState(false);
  const [onboardingStep, setOnboardingStep] = useState(0);
  const [dontShowOnboardingAgain, setDontShowOnboardingAgain] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [backupOpen, setBackupOpen] = useState(false);
  const [chatBotOpen, setChatBotOpen] = useState(false);
  const [reminderSheetOpen, setReminderSheetOpen] = useState(false);
  const [showAbout, setShowAbout] = useState(false);
  const [planWizardOpen, setPlanWizardOpen] = useState(false);
  const [showActivateCoach, setShowActivateCoach] = useState(false);
  const { pushToast } = useToast();

  const {
    isCoach,
    profileLoading: coachProfileLoading,
    activateCoach,
    deactivateCoach,
    myInvitations,
    goalNotices,
    chatUnreadTotal,
    pendingAccessNotice,
    acknowledgeAccessNotice,
  } = useCoach();

  const pendingInvitationCount = myInvitations.filter((i) => i.status === "pending").length;
  // A coach also gets pinged when a trainee answers a proposed goal.
  const goalNoticeCount = goalNotices.length;

  const recipe        = useIngredientRows(DEFAULT_ROW_COUNT);
  const daily         = useDailyTracker(userId);
  const water         = useWaterTracker(userId);
  const vitamins      = useVitamins(userId);
  const push          = usePushNotifications();
  const handlePushSelfTest = useCallback(async () => {
    pushToast("שולח בדיקה מהשרת…", "info");
    try {
      const result = await apiPushSendTest();
      if (!result.ok) {
        const byDetail: Record<string, string> = {
          no_subscription: "לא נמצאה הרשמת דחיפה. הפעילו את «הפעל התראות» שוב.",
          send_failed: "השרת לא הצליח לדחוף למכשיר (מנוי פגום, מפתח VAPID, או חסימה אצל הדפדפן).",
        };
        pushToast(byDetail[result.detail ?? ""] ?? `הבדיקה נכשלה (${result.detail ?? "לא ידוע"}).`, "error");
      } else {
        pushToast("שליחה מהשרת הצליחה — בדקו בהתראות המערכת.", "success");
      }
    } catch (e) {
      if (isAxiosError(e) && e.response?.status === 503) {
        pushToast("יש להגדיר VAPID ב‑backend (.env) — ראו .env.example.", "error");
      } else {
        pushToast("לא ניתן לשגר בדיקה — חיבור לשרת או הרשמה.", "error");
      }
    }
  }, [pushToast]);
  const savedRecipes  = useSavedRecipes(userId);
  const userProducts  = useUserProducts(userId);
  const autoLearn = useAutoLearnProducts({
    rows: recipe.rows,
    products: userProducts.products,
    addProduct: userProducts.addProduct,
    deleteProduct: userProducts.deleteProduct,
  });
  const body          = useBodyMetrics(userId);
  const personalPlan  = usePersonalPlan(userId);
  const online        = useOnlineStatus();
  useEffect(() => {
    applyTheme("light");
  }, []);
  const { settings, patchSettings } = useUserSettings(userId);
  // Hidden until the backend reports the bot configured, so nobody creates a code for nothing.
  const { configured: chatBotConfigured, linked: chatBotLinked } = useChatBotStatus(Boolean(userId));
  useEffect(() => {
    if (settings.theme === "dark" || settings.theme === "system") {
      patchSettings({ theme: "light" });
    }
  }, [settings.theme, patchSettings]);
  const [recentIngredients, setRecentIngredients] = useState<string[]>(() => getRecentIngredients());

  const refreshRecent = useCallback(() => setRecentIngredients(getRecentIngredients()), []);
  const exportTargetRef = useRef<HTMLDivElement>(null);
  const settingsMenuRef = useRef<HTMLDivElement>(null);
  const undoTimeoutRef = useRef<number | null>(null);
  const [deletedRowUndo, setDeletedRowUndo] = useState<DeletedRowUndo | null>(null);
  const onboardingEndRef = useRef<number | null>(null);

  const onboardingSteps = useMemo(
    () => [
      "מוסיפים מצרך עם שם, כמות ויחידה — והמערכת מזהה ערכים אוטומטית.",
      "אפשר ללחוץ Enter כדי לעבור בין השדות במהירות ולהוסיף שורות חדשות.",
      "בסיום שומרים מתכון ומוסיפים אותו לארוחות בלחיצה אחת.",
    ],
    []
  );

  useEffect(() => {
    return () => {
      if (undoTimeoutRef.current !== null) {
        window.clearTimeout(undoTimeoutRef.current);
      }
      if (onboardingEndRef.current !== null) {
        window.clearTimeout(onboardingEndRef.current);
      }
    };
  }, []);

  /** שאלון התאמה אישית — נפתח אחרי הרשמה (פעם ראשונה בלי תוכנית שמורה). */
  useEffect(() => {
    try {
      if (sessionStorage.getItem("auth:showPersonalPlan") === "1") {
        sessionStorage.removeItem("auth:showPersonalPlan");
        if (!personalPlan.hasCompletedPlan) {
          setPlanWizardOpen(true);
          setActiveTab("home");
        }
      }
    } catch {
      // ignore storage errors
    }
  }, [userId, personalPlan.hasCompletedPlan]);

  /** הדרכת מתכון — אחרי הרשמה, רק אחרי שסוגרים את שאלון ההתאמה (אם היה פתוח). */
  useEffect(() => {
    try {
      if (sessionStorage.getItem("auth:showOnboarding") !== "1") return;
      if (planWizardOpen) return;
      sessionStorage.removeItem("auth:showOnboarding");
      setShowOnboarding(true);
      setOnboardingStep(0);
      setDontShowOnboardingAgain(false);
      openLibrary("recipe");
    } catch {
      // ignore storage errors
    }
  }, [userId, planWizardOpen]);

  useEffect(() => {
    if (!showOnboarding) return;
    onboardingEndRef.current = window.setTimeout(() => {
      setShowOnboarding(false);
      if (dontShowOnboardingAgain) {
        try {
          localStorage.setItem(onboardingSeenKey(userId), "1");
        } catch {
          // ignore storage errors
        }
      }
    }, 20000);
    return () => {
      if (onboardingEndRef.current !== null) {
        window.clearTimeout(onboardingEndRef.current);
        onboardingEndRef.current = null;
      }
    };
  }, [dontShowOnboardingAgain, showOnboarding, userId]);

  const dismissOnboarding = useCallback(() => {
    setShowOnboarding(false);
    if (dontShowOnboardingAgain) {
      try {
        localStorage.setItem(onboardingSeenKey(userId), "1");
      } catch {
        // ignore storage errors
      }
    }
  }, [dontShowOnboardingAgain, userId]);

  const nextOnboardingStep = useCallback(() => {
    setOnboardingStep((prev) => {
      if (prev >= onboardingSteps.length - 1) {
        dismissOnboarding();
        return prev;
      }
      return prev + 1;
    });
  }, [dismissOnboarding, onboardingSteps.length]);

  const reopenOnboarding = useCallback(() => {
    setSettingsOpen(false);
    setOnboardingStep(0);
    setDontShowOnboardingAgain(false);
    setShowOnboarding(true);
    openLibrary("recipe");
  }, []);

  const openPlanWizard = useCallback(() => {
    setSettingsOpen(false);
    setPlanWizardOpen(true);
    setActiveTab("home");
  }, []);

  /** מעבר לעמוד הספרייה עם תת־לשונית מבוקשת */
  const openLibrary = useCallback((tab: LibraryTabId) => {
    setLibraryTab(tab);
    setActiveTab("library");
  }, []);

  const handlePlanComplete = useCallback(
    (answers: PersonalPlanAnswers, result: PersonalPlanResult) => {
      personalPlan.savePlan(answers, result);
      applyPersonalPlanToApp({
        answers,
        result,
        setTarget: daily.setTarget,
        body,
        patchMacroTargets: (targets) => patchSettings({ macroTargets: targets }),
        existingMacroTargets: settings.macroTargets,
      });
      pushToast("היעד היומי עודכן לפי התוכנית האישית", "success");
    },
    [personalPlan, daily, body, patchSettings, settings.macroTargets, pushToast]
  );

  useEffect(() => {
    const raw = localStorage.getItem(recipeDraftKey(userId));
    if (!raw) return;
    try {
      const parsed = JSON.parse(raw) as {
        recipeName?: string;
        servings?: number;
        rows?: typeof recipe.rows;
      };
      if (typeof parsed.recipeName === "string") {
        setRecipeName(parsed.recipeName);
      }
      if (typeof parsed.servings === "number" && Number.isFinite(parsed.servings) && parsed.servings > 0) {
        setServings(parsed.servings);
      }
      if (Array.isArray(parsed.rows)) {
        recipe.hydrateRows(parsed.rows);
      }
    } catch {
      // ignore malformed drafts
    }
    // Run only when user changes; draft hydration should happen once.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [userId]);

  useEffect(() => {
    try {
      localStorage.setItem(
        recipeDraftKey(userId),
        JSON.stringify({
          recipeName,
          servings,
          rows: recipe.rows,
        })
      );
    } catch {
      // ignore storage quota/availability errors
    }
  }, [userId, recipeName, servings, recipe.rows]);

  const perServing = useMemo<NutritionPer100g>(
    () => divideTotalsByServings(recipe.total, servings),
    [recipe.total, servings]
  );

  const hasFilledRows = recipe.rows.some(
    (r) => r.name.trim() && r.quantity && Number(r.quantity) > 0
  );
  const nameSuggestions = useMemo(() => {
    const base = [
      "פתיבר", "ביצה L", "קמח", "סוכר", "שמן זית", "חלב", "קקאו", "אגוזים",
      "תפוח", "בננה", "אורז", "שקדים", "דבש", "יוגורט", "טונה", "גזר", "שום", "בצל", "עגבנייה",
    ];
    const fromRows = recipe.rows
      .map((r) => r.name.trim())
      .filter((name): name is string => name.length > 0);
    const fromLibrary = userProducts.products.map((p) => p.name.trim()).filter(Boolean);
    return Array.from(new Set([...fromLibrary, ...fromRows, ...base]));
  }, [recipe.rows, userProducts.products]);

  const isDirty =
    recipeName.trim() !== "" ||
    servings !== 1 ||
    recipe.rows.length !== DEFAULT_ROW_COUNT ||
    recipe.rows.some((r) => r.name.trim() !== "" || r.quantity !== "" || r.status !== "idle");

  const handleReset = useCallback(() => {
    if (isDirty) {
      const ok = window.confirm("האם לנקות את כל הערכים ולהתחיל מתכון חדש?");
      if (!ok) return;
    }
    setRecipeName("");
    setServings(1);
    setRecipeSaved(false);
    setSaveDuplicate(false);
    setDeletedRowUndo(null);
    if (undoTimeoutRef.current !== null) {
      window.clearTimeout(undoTimeoutRef.current);
      undoTimeoutRef.current = null;
    }
    recipe.reset(DEFAULT_ROW_COUNT);
    try {
      localStorage.removeItem(recipeDraftKey(userId));
    } catch {
      // ignore storage failures
    }
  }, [isDirty, recipe, userId]);

  const handleRemoveRowWithUndo = useCallback((id: string) => {
    const index = recipe.rows.findIndex((r) => r.id === id);
    if (index < 0) return;
    const removed = recipe.rows[index];
    if (undoTimeoutRef.current !== null) {
      window.clearTimeout(undoTimeoutRef.current);
    }
    setDeletedRowUndo({ row: removed, index });
    recipe.removeRow(id);
    undoTimeoutRef.current = window.setTimeout(() => {
      setDeletedRowUndo(null);
      undoTimeoutRef.current = null;
    }, 5000);
  }, [recipe]);

  const handleUndoRemoveRow = useCallback(() => {
    if (!deletedRowUndo) return;
    const current = recipe.rows.slice();
    const existingIdx = current.findIndex((r) => r.id === deletedRowUndo.row.id);
    if (existingIdx >= 0) {
      current[existingIdx] = deletedRowUndo.row;
    } else {
      const idx = Math.max(0, Math.min(deletedRowUndo.index, current.length));
      current.splice(idx, 0, deletedRowUndo.row);
    }
    recipe.hydrateRows(current);
    setDeletedRowUndo(null);
    if (undoTimeoutRef.current !== null) {
      window.clearTimeout(undoTimeoutRef.current);
      undoTimeoutRef.current = null;
    }
  }, [deletedRowUndo, recipe]);

  const handleSaveRecipe = useCallback(() => {
    if (!hasFilledRows || recipe.total.calories <= 0) return;
    setSaveDuplicate(false);
    const result = savedRecipes.saveRecipe(recipeName, recipe.totalGrams, recipe.per100g, servings);
    if (result === "duplicate") {
      setSaveDuplicate(true);
      pushToast("מתכון בשם הזה כבר קיים", "info");
      setTimeout(() => setSaveDuplicate(false), 4000);
      return;
    }
    setRecipeSaved(true);
    pushToast("המתכון נשמר בהצלחה", "success");
    setTimeout(() => setRecipeSaved(false), 3000);
  }, [hasFilledRows, pushToast, recipe, recipeName, servings, savedRecipes]);

  const addEntryWithToast = useCallback(
    (input: Parameters<typeof daily.addEntry>[0]) => {
      daily.addEntry(input);
      pushToast("נוסף ליומן היומי", "success");
    },
    [daily, pushToast]
  );

  const removeEntryWithToast = useCallback(
    (id: string) => {
      daily.removeEntry(id);
      pushToast("הרשומה נמחקה", "info");
    },
    [daily, pushToast]
  );

  const resetDayWithToast = useCallback(() => {
    daily.resetDay();
    pushToast("היום אופס ונשמר בארכיון", "info");
  }, [daily, pushToast]);

  const deleteRecipeWithToast = useCallback(
    (id: string) => {
      savedRecipes.deleteRecipe(id);
      pushToast("המתכון נמחק", "info");
    },
    [pushToast, savedRecipes]
  );


  const addProductWithToast = useCallback(
    (...args: Parameters<typeof userProducts.addProduct>) => {
      const result = userProducts.addProduct(...args);
      if (result === "saved") pushToast("המוצר נוסף לספרייה", "success");
      else pushToast("מוצר בשם הזה כבר קיים", "info");
      return result;
    },
    [pushToast, userProducts]
  );

  const deleteProductWithToast = useCallback(
    (id: string) => {
      userProducts.deleteProduct(id);
      pushToast("המוצר נמחק", "info");
    },
    [pushToast, userProducts]
  );

  const handleCheckUpdates = useCallback(() => {
    window.dispatchEvent(new CustomEvent("pwa:check-update"));
    setSettingsOpen(false);
  }, []);

  const handleExportCsv = useCallback(() => {
    exportRecipeCsv(recipe.rows, recipe.total, recipe.per100g, perServing, recipeName, servings);
  }, [recipe.rows, recipe.total, recipe.per100g, perServing, recipeName, servings]);

  useEffect(() => {
    if (!settingsOpen) return;
    const onDocClick = (e: MouseEvent) => {
      if (!settingsMenuRef.current) return;
      if (!settingsMenuRef.current.contains(e.target as Node)) {
        setSettingsOpen(false);
      }
    };
    window.addEventListener("click", onDocClick);
    return () => window.removeEventListener("click", onDocClick);
  }, [settingsOpen]);

  return (
    <div className={`app-shell${online ? "" : " app-shell--offline"}`}>
      {/* Fixed glass header */}
      <header className="app-header">
        <h1>
          <span className="material-symbols-outlined">nutrition</span>
          מחשבון קלוריות
        </h1>
        <div className="header-user" ref={settingsMenuRef}>
          <span className="header-username">{username}</span>
          <button
            type="button"
            className="header-settings"
            onClick={(e) => {
              e.stopPropagation();
              setSettingsOpen((prev) => !prev);
            }}
            title="הגדרות"
            aria-label="הגדרות"
            aria-expanded={settingsOpen}
            aria-haspopup="menu"
          >
            <span className="material-symbols-outlined">settings</span>
          </button>
            {settingsOpen && (
            <div className="settings-menu" role="menu" aria-label="תפריט הגדרות">
              <button type="button" className="settings-menu-item" role="menuitem" onClick={handleCheckUpdates}>
                בדוק עדכונים
              </button>
              <button
                type="button"
                className="settings-menu-item"
                role="menuitem"
                onClick={() => {
                  setSettingsOpen(false);
                  setBackupOpen(true);
                }}
              >
                גיבוי ושחזור
              </button>
              {chatBotConfigured && (
                <button
                  type="button"
                  className="settings-menu-item"
                  role="menuitem"
                  onClick={() => {
                    setSettingsOpen(false);
                    setChatBotOpen(true);
                  }}
                >
                  <span className="material-symbols-outlined" style={{ fontSize: 16, verticalAlign: "middle", marginLeft: 4 }}>
                    chat
                  </span>
                  חיבור לבוט
                </button>
              )}
              <button
                type="button"
                className="settings-menu-item"
                role="menuitem"
                onClick={() => {
                  setShowAbout(true);
                  setSettingsOpen(false);
                }}
              >
                אודות
              </button>
              <button
                type="button"
                className="settings-menu-item"
                role="menuitem"
                onClick={reopenOnboarding}
              >
                הדרכה
              </button>
              <button
                type="button"
                className="settings-menu-item"
                role="menuitem"
                onClick={openPlanWizard}
              >
                חשב יעד קלורי מחדש
              </button>
              {push.permission !== "unsupported" && (
                <button
                  type="button"
                  className="settings-menu-item"
                  role="menuitem"
                  disabled={push.requesting || push.permission === "denied"}
                  onClick={() => {
                    setSettingsOpen(false);
                    if (push.subscribed) void push.unsubscribe();
                    else void push.subscribe();
                  }}
                  title={push.permission === "denied" ? "ההתראות חסומות בדפדפן" : undefined}
                >
                  <span className="material-symbols-outlined" style={{ fontSize: 16, verticalAlign: "middle", marginLeft: 4 }}>
                    {push.subscribed ? "notifications_off" : "notifications"}
                  </span>
                  {push.requesting
                    ? "מאשר..."
                    : push.subscribed
                      ? "בטל התראות"
                      : push.permission === "denied"
                        ? "התראות חסומות"
                        : "הפעל התראות"}
                </button>
              )}
              {push.permission !== "unsupported" && push.subscribed && (
                <button
                  type="button"
                  className="settings-menu-item"
                  role="menuitem"
                  onClick={() => {
                    setSettingsOpen(false);
                    void handlePushSelfTest();
                  }}
                >
                  <span className="material-symbols-outlined" style={{ fontSize: 16, verticalAlign: "middle", marginLeft: 4 }}>
                    outbound
                  </span>
                  שגר התראת בדיקה
                </button>
              )}
              {push.permission !== "unsupported" && push.subscribed && (
                <button
                  type="button"
                  className="settings-menu-item"
                  role="menuitem"
                  onClick={() => {
                    setSettingsOpen(false);
                    setReminderSheetOpen(true);
                  }}
                >
                  <span className="material-symbols-outlined" style={{ fontSize: 16, verticalAlign: "middle", marginLeft: 4 }}>
                    schedule
                  </span>
                  זמני תזכורות
                </button>
              )}
              {/* Coach section separator */}
              <div style={{ height: 1, background: "var(--border)", margin: "4px 0" }} role="separator" />

              {!coachProfileLoading && !isCoach && (
                <button
                  type="button"
                  className="settings-menu-item"
                  role="menuitem"
                  onClick={() => {
                    setSettingsOpen(false);
                    setShowActivateCoach(true);
                  }}
                >
                  <span className="material-symbols-outlined" style={{ fontSize: 16, verticalAlign: "middle", marginLeft: 4, color: "var(--coach-accent)" }}>supervisor_account</span>
                  <span style={{ color: "var(--coach-accent)", fontWeight: 700 }}>הפוך למאמן</span>
                </button>
              )}

              {!coachProfileLoading && isCoach && (
                <>
                  <button
                    type="button"
                    className="settings-menu-item"
                    role="menuitem"
                    onClick={() => {
                      setSettingsOpen(false);
                      setActiveTab("coach");
                    }}
                  >
                    <span className="material-symbols-outlined" style={{ fontSize: 16, verticalAlign: "middle", marginLeft: 4, color: "var(--coach-accent)" }}>supervisor_account</span>
                    <span style={{ color: "var(--coach-accent)", fontWeight: 700 }}>מרחב מאמן</span>
                  </button>
                  <button
                    type="button"
                    className="settings-menu-item settings-menu-item-danger"
                    role="menuitem"
                    onClick={() => {
                      setSettingsOpen(false);
                      if (window.confirm("לבטל את פרופיל המאמן שלך? כל הקשרים עם המתאמנים יסתיימו.")) {
                        void deactivateCoach();
                      }
                    }}
                  >
                    <span className="material-symbols-outlined" style={{ fontSize: 16, verticalAlign: "middle", marginLeft: 4 }}>person_remove</span>
                    בטל פרופיל מאמן
                  </button>
                </>
              )}

              <div style={{ height: 1, background: "var(--border)", margin: "4px 0" }} role="separator" />

              <button
                type="button"
                className="settings-menu-item settings-menu-item-danger"
                role="menuitem"
                onClick={() => {
                  setSettingsOpen(false);
                  void onLogout();
                }}
              >
                התנתק
              </button>
            </div>
          )}
        </div>
      </header>

      {!online && (
        <div className="offline-banner" role="status" aria-live="polite">
          אין חיבור לאינטרנט — זיהוי מצרכים ושמירה לשרת לא יעבדו עד שיחזור החיבור.
        </div>
      )}

      <main className="app-pages">

        {/* ── HOME ── */}
        {activeTab === "home" && (
          <DailyTracker
            state={daily.state}
            history={daily.history}
            streak={daily.streak}
            setTarget={daily.setTarget}
            addEntry={addEntryWithToast}
            removeEntry={removeEntryWithToast}
            resetDay={resetDayWithToast}
            water={water}
            afterWater={<VitaminsSection hook={vitamins} />}
            macroTargets={settings.macroTargets}
            onMacroTargetsChange={(targets) => patchSettings({ macroTargets: targets })}
            onOpenJournal={() => setActiveTab("journal")}
            onOpenBotLink={
              chatBotConfigured && !chatBotLinked ? () => setChatBotOpen(true) : undefined
            }
          />
        )}

        {/* ── WORKOUTS (אימונים) ── */}
        {activeTab === "workouts" && (
          <WorkoutPage userId={userId} todayDate={daily.state.date} />
        )}

        {/* ── LIBRARY (מוצרים + ארוחות + מתכון בעמוד אחד) ── */}
        {activeTab === "library" && (
          <div className="library-page">
            <div className="page-container library-tabs-wrap">
              <div className="library-tabs" role="tablist" aria-label="ספרייה">
                {LIBRARY_TABS.map((tab) => (
                  <button
                    key={tab.id}
                    type="button"
                    role="tab"
                    aria-selected={libraryTab === tab.id}
                    className={`library-tab${libraryTab === tab.id ? " active" : ""}`}
                    onClick={() => setLibraryTab(tab.id)}
                  >
                    <span className="material-symbols-outlined">{tab.icon}</span>
                    {tab.label}
                  </button>
                ))}
              </div>
            </div>

            {libraryTab === "products" && (
          <MyProductsSection
            userId={userId}
            products={userProducts.products}
            onAddProduct={addProductWithToast}
            onDeleteProduct={deleteProductWithToast}
            onAddToDaily={addEntryWithToast}
          />
            )}

            {libraryTab === "meals" && (
              <div className="page-container">

            <div className="page-hero">
              <span className="material-symbols-outlined page-hero-icon">lunch_dining</span>
              <div>
                <h2 className="page-title">ארוחות</h2>
                <p className="page-subtitle">הוסיפו ארוחות ומתכונים שמורים ליומן היומי</p>
              </div>
            </div>

            {/* My saved recipes — pick grams → add to daily */}
            <MyRecipesSection
              recipes={savedRecipes.recipes}
              onDeleteRecipe={deleteRecipeWithToast}
              onAddToDaily={addEntryWithToast}
            />

            {/* Freestyle meals */}
            <MealsSection userId={userId} onAddToDaily={addEntryWithToast} personalProducts={userProducts.products} />
          
              </div>
            )}

            {libraryTab === "recipe" && (
              <div className="page-container">

            <div className="page-hero">
              <span className="material-symbols-outlined page-hero-icon">restaurant_menu</span>
              <div>
                <h2 className="page-title">מחשבון מתכונים</h2>
                <p className="page-subtitle">הכניסו מצרכים — שמרו מתכון לשימוש בארוחות</p>
              </div>
            </div>

            <div ref={exportTargetRef}>
              <RecipeNameInput value={recipeName} onChange={(v) => { setRecipeName(v); setRecipeSaved(false); setSaveDuplicate(false); }} />

              <section className="section">
                <h2>
                  <span className="material-symbols-outlined">format_list_bulleted</span>
                  רשימת מצרכים
                </h2>
                <RecentIngredientChips
                  recent={recentIngredients}
                  onPick={(name) => {
                    const emptyIdx = recipe.rows.findIndex((r) => !r.name.trim());
                    if (emptyIdx >= 0) {
                      recipe.patchRow(recipe.rows[emptyIdx].id, { name });
                      setTimeout(() => {
                        recipe.analyzeRow(recipe.rows[emptyIdx].id);
                        refreshRecent();
                      }, 50);
                    }
                  }}
                />
                <IngredientTable
                  rows={recipe.rows}
                  onPatchRow={recipe.patchRow}
                  onRemoveRow={handleRemoveRowWithUndo}
                  onAddRow={recipe.addRow}
                  onAnalyzeRow={(id) => { recipe.analyzeRow(id); setTimeout(refreshRecent, 1500); }}
                  onNutritionEdit={recipe.handleNutritionEdit}
                  onSubmitLastRow={recipe.addRow}
                  personalProducts={userProducts.products}
                  nameSuggestions={nameSuggestions}
                  hint='ביחידת "יחידה" הזינו משקל טיפוסי ליחידה (למשל ביצה ~55 גרם). עמודת הקלוריות מסכמת לפי הכמות בשורה. לעריכת ערכים ל-100 גרם — כפתור ▼ בשורה.'
                />
              </section>

              <RecipeSummary
                recipeName={recipeName}
                servings={servings}
                totalWeightG={recipe.totalGrams}
                total={recipe.total}
                per100g={recipe.per100g}
                perServing={perServing}
                onServingsChange={setServings}
              />
            </div>

            <div className="actions-bar recipe-actions-bar">
              <button
                type="button"
                className="ghost"
                onClick={handleReset}
                disabled={!isDirty}
              >
                מתכון חדש
              </button>

              <button
                type="button"
                className={`primary save-recipe-btn${recipeSaved ? " saved" : ""}`}
                onClick={handleSaveRecipe}
                disabled={!hasFilledRows || recipe.total.calories <= 0 || recipeSaved}
                title="שמור מתכון זה במאגר האישי שלך"
              >
                <span className="material-symbols-outlined" style={{ fontSize: 16, verticalAlign: "middle", marginLeft: 4 }}>
                  {recipeSaved ? "check_circle" : "bookmark_add"}
                </span>
                {recipeSaved ? "נשמר!" : "שמור מתכון"}
              </button>

              <PdfExportButton
                targetRef={exportTargetRef}
                filename={`${recipeName.trim() || "מתכון"}.pdf`}
                disabled={!hasFilledRows}
              />

              <button
                type="button"
                className="ghost"
                onClick={handleExportCsv}
                disabled={!hasFilledRows}
                title="ייצוא לקובץ CSV"
              >
                <span className="material-symbols-outlined" style={{ fontSize: 16, verticalAlign: "middle", marginLeft: 4 }}>download</span>
                CSV
              </button>
            </div>

            {recipeSaved && (
              <div className="save-success-banner">
                <span className="material-symbols-outlined" style={{ fontSize: 18 }}>check_circle</span>
                המתכון "{recipeName || "ללא שם"}" נשמר! תמצאו אותו בעמוד <strong>ארוחות ← המתכונים שלי</strong>.
              </div>
            )}
            {saveDuplicate && (
              <div className="save-duplicate-banner">
                <span className="material-symbols-outlined" style={{ fontSize: 18 }}>warning</span>
                מתכון בשם "{recipeName || "ללא שם"}" כבר קיים במאגר. שנו את השם כדי לשמור גרסה חדשה.
              </div>
            )}
            {deletedRowUndo && (
              <div className="save-success-banner">
                <span className="material-symbols-outlined" style={{ fontSize: 18 }}>
                  undo
                </span>
                שורת מצרך נמחקה.
                <button type="button" className="ghost undo-inline-btn" onClick={handleUndoRemoveRow}>
                  בטל
                </button>
              </div>
            )}
            {autoLearn.learned && (
              <div className="save-success-banner" role="status">
                <span className="material-symbols-outlined" style={{ fontSize: 18 }}>
                  auto_awesome
                </span>
                שמרתי את הערכים שלך עבור "{autoLearn.learned.name}" (ל-100 גרם). בפעם הבאה זה יתמלא מיד.
                <button type="button" className="ghost undo-inline-btn" onClick={autoLearn.undo}>
                  בטל
                </button>
              </div>
            )}
          
              </div>
            )}
          </div>
        )}

        {/* ── PROGRESS ── */}
        {activeTab === "progress" && (
          <ProgressPage
            userId={userId}
            body={body}
            today={daily.state}
            history={daily.history}
            onSetSteps={daily.setSteps}
            onSetStepsGoal={daily.setStepsGoal}
            personalPlan={personalPlan.plan}
            onOpenPlanWizard={openPlanWizard}
          />
        )}

        {/* ── JOURNAL ── */}
        {activeTab === "journal" && (
          <JournalPage
            userId={userId}
            today={daily.state}
            history={daily.history}
            personalProducts={userProducts.products}
            onRemoveEntry={removeEntryWithToast}
            onResetDay={resetDayWithToast}
            onAddHistoryEntry={(date, input) => {
              daily.addHistoryEntry(date, input);
              pushToast("הרשומה נוספה ליום " + date.slice(8, 10) + "/" + date.slice(5, 7), "success");
            }}
            onRemoveHistoryEntry={(date, id) => {
              daily.removeHistoryEntry(date, id);
              pushToast("הרשומה נמחקה", "info");
            }}
            initialDate={journalInitialDate ?? undefined}
            onInitialDateConsumed={() => setJournalInitialDate(null)}
            onBack={() => setActiveTab("home")}
          />
        )}

        {activeTab === "coach" && (
          <CoachTabContent />
        )}

        {showActivateCoach && (
          <ActivateCoachModal
            onClose={() => setShowActivateCoach(false)}
            onActivate={async (bio) => {
              await activateCoach(bio);
              setShowActivateCoach(false);
              sessionStorage.setItem("auth:newCoach", "1");
              setActiveTab("coach");
            }}
          />
        )}

        {pendingAccessNotice && (
          <AccessRevokedNoticeModal
            title={
              pendingAccessNotice.kind === "coach_removed"
                ? "הוסרת מרשימת המתאמנים"
                : "מתאמן ביטל גישה"
            }
            message={pendingAccessNotice.message}
            onAcknowledge={() => void acknowledgeAccessNotice()}
          />
        )}
      </main>

      <PersonalPlanQuestionnaire
        open={planWizardOpen}
        onClose={() => setPlanWizardOpen(false)}
        existingPlan={personalPlan.plan?.answers ?? null}
        bodyMetrics={body.metrics}
        onComplete={handlePlanComplete}
        onGoToRecipes={() => {
          setPlanWizardOpen(false);
          openLibrary("recipe");
        }}
      />

      {showOnboarding && (
        <div className="onboarding-overlay" role="dialog" aria-live="polite" aria-label="הדרכה קצרה">
          <div className="onboarding-card">
            <div className="onboarding-head">
              <strong>הדרכה קצרה (20 שניות)</strong>
              <button type="button" className="ghost onboarding-close" onClick={dismissOnboarding}>
                סגור
              </button>
            </div>
            <p className="onboarding-text">{onboardingSteps[onboardingStep]}</p>
            <div className="onboarding-dots" aria-hidden="true">
              {onboardingSteps.map((_, idx) => (
                <span key={idx} className={idx === onboardingStep ? "active" : ""} />
              ))}
            </div>
            <div className="onboarding-actions">
              <label className="onboarding-dont-show">
                <input
                  type="checkbox"
                  checked={dontShowOnboardingAgain}
                  onChange={(e) => setDontShowOnboardingAgain(e.target.checked)}
                />
                אל תציג שוב
              </label>
              <button
                type="button"
                className="ghost"
                onClick={nextOnboardingStep}
              >
                {onboardingStep === onboardingSteps.length - 1 ? "סיום" : "הבא"}
              </button>
              <button type="button" className="primary" onClick={dismissOnboarding}>
                הבנתי
              </button>
            </div>
          </div>
        </div>
      )}

      {showAbout && (
        <div className="onboarding-overlay" role="dialog" aria-label="אודות האפליקציה">
          <div className="onboarding-card">
            <div className="onboarding-head">
              <strong>אודות</strong>
              <button type="button" className="ghost onboarding-close" onClick={() => setShowAbout(false)}>
                סגור
              </button>
            </div>
            <p className="onboarding-text">
              מחשבון קלוריות למתכונים ומעקב יומי.
              <br />
              כולל זיהוי מצרכים, מוצרים אישיים, שמירת מתכונים והתקדמות לאורך זמן.
            </p>
          </div>
        </div>
      )}

      <BackupSheet open={backupOpen} userId={userId} onClose={() => setBackupOpen(false)} />

      <ChatLinkSheet open={chatBotOpen} onClose={() => setChatBotOpen(false)} />

      <ReminderTimesSheet
        open={reminderSheetOpen}
        times={settings.reminderTimes ?? {}}
        onChange={(next) => patchSettings({ reminderTimes: next })}
        onClose={() => setReminderSheetOpen(false)}
      />

      {/* כפתור הוספה קבוע — פותח גיליון הוספה מכל מסך (חוץ ממסך המאמן) */}
      {activeTab !== "coach" && activeTab !== "workouts" && (
        <QuickAddFab
          onAdd={addEntryWithToast}
          personalProducts={userProducts.products}
          repeatMeals={recentMealsToRepeat([daily.state, ...daily.history])}
        />
      )}

      {/* Shared invitation link (?invite=<token>) */}
      <InviteLinkHandler onOpenCoachTab={() => setActiveTab("coach")} />

      {/* Bottom navigation */}
      <nav className="bottom-nav">
        {TABS.map((tab) => {
          const isCoachTab = tab.id === "coach";
          const isActive = activeTab === tab.id;

          // Coach tab label adapts to role
          const tabLabel = isCoachTab
            ? isCoach ? "מאמן" : pendingInvitationCount > 0 ? "הזמנות" : "מאמן"
            : tab.label;

          // Coach tab icon adapts
          const tabIcon = isCoachTab
            ? isCoach ? "supervisor_account" : "person_add"
            : tab.icon;

          // Badge count: incoming invitations (everyone) + goal answers and
          // unread chat messages (coaches and trainees).
          const badgeCount = isCoachTab
            ? pendingInvitationCount + goalNoticeCount + chatUnreadTotal
            : 0;

          return (
            <button
              key={tab.id}
              className={[
                isActive ? "active" : "",
                isCoachTab && isCoach && !coachProfileLoading ? "coach-active-tab" : "",
              ].filter(Boolean).join(" ")}
              onClick={() => setActiveTab(tab.id)}
              aria-label={tabLabel}
              style={{ position: "relative" }}
            >
              <span className="material-symbols-outlined">{tabIcon}</span>
              {tabLabel}

              {/* Blue dot for active coach */}
              {isCoachTab && isCoach && !coachProfileLoading && (
                <span className="nav-role-dot" />
              )}

              {/* Red badge for pending invitations (non-coaches) */}
              {badgeCount > 0 && (
                <span style={{
                  position: "absolute", top: 2, right: "calc(50% - 22px)",
                  minWidth: 16, height: 16, borderRadius: "var(--radius-pill)",
                  background: "var(--danger)", color: "white",
                  fontSize: 10, fontWeight: 800,
                  display: "flex", alignItems: "center", justifyContent: "center",
                  padding: "0 3px",
                }}>
                  {badgeCount}
                </span>
              )}
            </button>
          );
        })}
      </nav>
    </div>
  );
}
