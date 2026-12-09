/**
 * 7-day calorie bar chart.
 *
 * Moved off Home (which is now today-only) and rendered on the Progress page.
 */
import { useMemo } from "react";
import { Bar, BarChart, Cell, ResponsiveContainer, Tooltip, XAxis } from "recharts";
import type { DailyTrackerState, DayLog } from "../types";

interface Props {
  today: DailyTrackerState;
  history: DayLog[];
  /** לחיצה על עמודה — ניווט ליום ביומן */
  onDayClick?: (date: string) => void;
  /** כותרת פנימית — כבויה כשהגרף יושב בתוך כרטיס עם כותרת משלו */
  showTitle?: boolean;
}

export function WeeklyChart({ today, history, onDayClick, showTitle = true }: Props) {
  const data = useMemo(() => {
    const days: { label: string; cal: number; target: number; isToday: boolean; date: string }[] = [];
    for (let i = 6; i >= 0; i--) {
      const d = new Date(today.date);
      d.setDate(d.getDate() - i);
      const ds = d.toISOString().split("T")[0];
      const isToday = ds === today.date;
      const dayData = isToday
        ? today
        : history.find((h) => h.date === ds);
      const cal = dayData ? Math.round(dayData.entries.reduce((s, e) => s + e.calories, 0)) : 0;
      const target = dayData?.targetCalories ?? today.targetCalories;
      const label = d.toLocaleDateString("he-IL", { weekday: "short" });
      days.push({ label, cal, target, isToday, date: ds });
    }
    return days;
  }, [today, history]);

  const hasData = data.some((d) => d.cal > 0);
  if (!hasData) return null;

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const handleBarClick = (barData: any) => {
    if (onDayClick && barData?.date) {
      onDayClick(barData.date as string);
    }
  };

  return (
    <div className="weekly-chart-wrap">
      {showTitle && <div className="weekly-chart-title">7 ימים אחרונים</div>}
      {onDayClick && (
        <p className="weekly-chart-hint">לחצו על עמודה כדי לעבור ליום ביומן</p>
      )}
      <ResponsiveContainer width="100%" height={90}>
        <BarChart
          data={data}
          barSize={18}
          margin={{ top: 4, right: 4, left: 4, bottom: 0 }}
        >
          <XAxis dataKey="label" tick={{ fontSize: 10, fill: "var(--text-secondary)" }} axisLine={false} tickLine={false} />
          <Tooltip
            formatter={(v) => [`${Number(v)} קלוריות`, ""]}
            labelStyle={{ direction: "rtl" }}
            contentStyle={{ fontSize: 12 }}
          />
          <Bar
            dataKey="cal"
            radius={[4, 4, 0, 0]}
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            onClick={onDayClick ? (barData: any) => handleBarClick(barData) : undefined}
            style={onDayClick ? { cursor: "pointer" } : undefined}
          >
            {data.map((d, i) => (
              <Cell
                key={i}
                fill={d.isToday ? "var(--primary)" : d.cal > d.target ? "var(--error, #e74c3c)" : "var(--primary-light, #a8d5b5)"}
              />
            ))}
          </Bar>
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}
