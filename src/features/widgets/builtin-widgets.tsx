import { useEffect, useMemo, useState } from 'react';
import { Button } from '../../components/ui/Button';
import { formatMinutes, todayISO } from '../../lib/format';
import { useI18n } from '../../lib/i18n';
import type { WidgetContext, WidgetDefinition } from './widget-types';

function localDateOf(iso: string): string {
  const d = new Date(iso);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

function addDays(base: string, offset: number): string {
  const d = new Date(`${base}T12:00:00`);
  d.setDate(d.getDate() + offset);
  return localDateOf(d.toISOString());
}

/* ───────────────────── 1. Pomodoro Focus Timer ───────────────────── */
function PomodoroWidget({ ctx }: { ctx: WidgetContext }) {
  const { t } = useI18n();
  const openActions = useMemo(
    () => ctx.actions.filter((a) => !a.archivedAt && a.status !== 'COMPLETED' && a.status !== 'CANCELLED'),
    [ctx.actions],
  );
  const [preset, setPreset] = useState(25);
  const [secondsLeft, setSecondsLeft] = useState(25 * 60);
  const [running, setRunning] = useState(false);
  const [selectedActionId, setSelectedActionId] = useState(openActions[0]?.id ?? '');
  const [savedNotice, setSavedNotice] = useState('');

  useEffect(() => {
    if (!selectedActionId && openActions[0]) setSelectedActionId(openActions[0].id);
  }, [openActions, selectedActionId]);

  useEffect(() => {
    if (!running) return;
    const timer = window.setInterval(() => {
      setSecondsLeft((prev) => {
        if (prev <= 1) {
          setRunning(false);
          return 0;
        }
        return prev - 1;
      });
    }, 1000);
    return () => window.clearInterval(timer);
  }, [running]);

  const mins = String(Math.floor(secondsLeft / 60)).padStart(2, '0');
  const secs = String(secondsLeft % 60).padStart(2, '0');
  const progressPct = Math.round(((preset * 60 - secondsLeft) / (preset * 60)) * 100);

  async function logSession() {
    if (!selectedActionId) return;
    const elapsed = Math.max(1, Math.round((preset * 60 - secondsLeft) / 60) || preset);
    await ctx.onRecordFocusExecution(
      selectedActionId,
      elapsed,
      t(`Phiên tập trung Pomodoro ${elapsed} phút`, `${elapsed}-minute Pomodoro focus session`),
    );
    setSavedNotice(t(`Đã ghi nhận ${elapsed} phút thực thi!`, `Logged ${elapsed}m execution!`));
    setRunning(false);
    setSecondsLeft(preset * 60);
    setTimeout(() => setSavedNotice(''), 3500);
  }

  return (
    <div className="w-stack">
      <div className="w-pomo-presets">
        {[15, 25, 50].map((m) => (
          <button
            key={m}
            type="button"
            className={`w-chip ${preset === m ? 'w-chip--active' : ''}`}
            onClick={() => {
              setRunning(false);
              setPreset(m);
              setSecondsLeft(m * 60);
            }}
          >
            {m} {t('phút', 'min')}
          </button>
        ))}
      </div>

      <div className="w-pomo-display">
        <strong>
          {mins}:{secs}
        </strong>
        <div className="today-progress-bar" style={{ width: '100%' }}>
          <span style={{ width: `${Math.min(100, Math.max(0, progressPct))}%` }} />
        </div>
      </div>

      <select
        className="w-select"
        value={selectedActionId}
        onChange={(e) => setSelectedActionId(e.target.value)}
        aria-label={t('Chọn công việc tập trung', 'Focus action')}
      >
        {openActions.length ? (
          openActions.map((a) => (
            <option key={a.id} value={a.id}>
              {a.title}
            </option>
          ))
        ) : (
          <option value="">{t('Chưa có công việc đang mở', 'No open actions')}</option>
        )}
      </select>

      <div className="w-row">
        <Button type="button" onClick={() => setRunning((r) => !r)}>
          {running ? t('Tạm dừng', 'Pause') : t('Bắt đầu', 'Start')}
        </Button>
        <Button
          type="button"
          variant="secondary"
          onClick={() => {
            setRunning(false);
            setSecondsLeft(preset * 60);
          }}
        >
          {t('Đặt lại', 'Reset')}
        </Button>
        {selectedActionId && (
          <Button type="button" variant="quiet" onClick={() => void logSession()}>
            ✓ {t('Ghi phiên', 'Log')}
          </Button>
        )}
      </div>
      {savedNotice && <p className="inline-success" style={{ fontSize: 11 }}>{savedNotice}</p>}
    </div>
  );
}

/* ───────────────────── 2. Burnout & Capacity Meter ───────────────────── */
function BurnoutMeterWidget({ ctx }: { ctx: WidgetContext }) {
  const { lang, locale, t } = useI18n();
  const [capHours, setCapHours] = useState(() => ctx.readWidgetData<number>('burnout-meter', 6));
  const today = todayISO();

  const days = useMemo(() => {
    const capMin = capHours * 60;
    const open = ctx.actions.filter((a) => !a.archivedAt && a.status !== 'COMPLETED' && a.status !== 'CANCELLED');
    const scheduledIds = new Set(ctx.schedules.map((s) => s.actionId));

    return Array.from({ length: 7 }, (_, i) => {
      const date = addDays(today, i);
      const schedMin = ctx.schedules
        .filter((s) => localDateOf(s.startAt) === date)
        .reduce((sum, s) => sum + Math.max(0, Math.round((Date.parse(s.endAt) - Date.parse(s.startAt)) / 60000)), 0);
      const dueMin = open
        .filter((a) => !scheduledIds.has(a.id) && (a.dueDate === date || a.scheduledDate === date))
        .reduce((sum, a) => sum + (a.estimatedDurationMinutes ?? 40), 0);
      const total = schedMin + dueMin;
      const pct = Math.round((total / capMin) * 100);
      const tone = pct > 95 ? 'overloaded' : pct >= 75 ? 'tight' : 'healthy';
      return { date, total, pct, tone };
    });
  }, [ctx.actions, ctx.schedules, capHours, today]);

  const peak = Math.max(...days.map((d) => d.pct), 0);
  const overdue = ctx.actions.filter(
    (a) => !a.archivedAt && a.status !== 'COMPLETED' && a.status !== 'CANCELLED' && a.dueDate && a.dueDate < today,
  ).length;
  const risk = Math.min(100, Math.round(Math.max(0, peak - 45) * 0.7 + overdue * 8));
  const level = risk >= 65 ? 'overloaded' : risk >= 35 ? 'tight' : 'healthy';

  return (
    <div className="w-stack">
      <div className="w-row" style={{ justifyContent: 'space-between' }}>
        <div>
          <strong style={{ fontSize: 22, color: level === 'overloaded' ? 'var(--accent-warm)' : level === 'tight' ? 'var(--accent-amber)' : 'var(--green)' }}>
            {risk}/100
          </strong>
          <small className="muted" style={{ display: 'block', fontSize: 11 }}>
            {level === 'overloaded'
              ? t('Nguy cơ quá tải cao', 'High burnout risk')
              : level === 'tight'
                ? t('Tải sát ngưỡng', 'Tight workload')
                : t('Nhịp độ an toàn', 'Sustainable pace')}
          </small>
        </div>
        <select
          className="w-select"
          style={{ width: 'auto' }}
          value={capHours}
          onChange={(e) => {
            const val = Number(e.target.value);
            setCapHours(val);
            ctx.writeWidgetData('burnout-meter', val);
          }}
        >
          {[4, 6, 8].map((h) => (
            <option key={h} value={h}>
              {h}h / {t('ngày', 'day')}
            </option>
          ))}
        </select>
      </div>

      <div className="load-bars" style={{ minHeight: 110 }}>
        {days.map((d) => (
          <div key={d.date} className="load-bar-col" title={`${d.date}: ${formatMinutes(d.total, lang)}`}>
            <strong>{d.pct}%</strong>
            <div className="load-bar-track" style={{ height: 70 }}>
              <div className={`load-bar-fill load-bar-fill--${d.tone}`} style={{ height: `${Math.min(100, Math.max(8, d.pct))}%` }} />
            </div>
            <small>{new Date(`${d.date}T12:00:00`).toLocaleDateString(locale, { weekday: 'narrow' })}</small>
          </div>
        ))}
      </div>
    </div>
  );
}

/* ───────────────────── 3. Eisenhower Priority Matrix ───────────────────── */
function EisenhowerWidget({ ctx }: { ctx: WidgetContext }) {
  const { t } = useI18n();
  const today = todayISO();
  const soon = addDays(today, 2);

  const open = useMemo(
    () => ctx.actions.filter((a) => !a.archivedAt && a.status !== 'COMPLETED' && a.status !== 'CANCELLED'),
    [ctx.actions],
  );

  const q1 = open.filter((a) => a.priority === 'URGENT' || (a.priority === 'HIGH' && a.dueDate && a.dueDate <= soon));
  const q2 = open.filter((a) => a.priority === 'HIGH' && !q1.includes(a));
  const q3 = open.filter((a) => a.priority === 'MEDIUM' && a.dueDate && a.dueDate <= soon);
  const q4 = open.filter((a) => !q1.includes(a) && !q2.includes(a) && !q3.includes(a));

  const quadrants = [
    { key: 'q1', title: t('Làm ngay (Khẩn & Quan trọng)', 'Do first (Urgent & Important)'), tone: 'warm', items: q1 },
    { key: 'q2', title: t('Lên lịch (Quan trọng)', 'Schedule (Important)'), tone: 'green', items: q2 },
    { key: 'q3', title: t('Xử lý nhanh (Gần hạn)', 'Quick handle (Soon)'), tone: 'amber', items: q3 },
    { key: 'q4', title: t('Để sau / Giảm tải', 'Defer / Backlog'), tone: 'muted', items: q4 },
  ];

  return (
    <div className="w-eisenhower">
      {quadrants.map((q) => (
        <div key={q.key} className={`w-quad w-quad--${q.tone}`}>
          <div className="w-quad__head">
            <strong>{q.title}</strong>
            <span>{q.items.length}</span>
          </div>
          {q.items.length ? (
            <ul>
              {q.items.slice(0, 4).map((a) => (
                <li key={a.id}>
                  <button
                    type="button"
                    className="w-mini-check"
                    title={t('Hoàn thành', 'Complete')}
                    onClick={() => void ctx.onToggleActionDone(a)}
                  >
                    ○
                  </button>
                  <span>{a.title}</span>
                </li>
              ))}
            </ul>
          ) : (
            <small className="muted">{t('Trống', 'Empty')}</small>
          )}
        </div>
      ))}
    </div>
  );
}

/* ───────────────────── 4. Goal Progress Rings ───────────────────── */
function GoalRingsWidget({ ctx }: { ctx: WidgetContext }) {
  const { t } = useI18n();
  const activeGoals = ctx.goals.filter((g) => !g.archivedAt && g.status !== 'ARCHIVED');

  if (!activeGoals.length) {
    return <p className="empty-line">{t('Chưa có mục tiêu nào để biểu diễn.', 'No active goals yet.')}</p>;
  }

  return (
    <div className="w-rings">
      {activeGoals.slice(0, 4).map((g) => {
        const projIds = new Set(ctx.projects.filter((p) => p.goalId === g.id).map((p) => p.id));
        const acts = ctx.actions.filter(
          (a) => !a.archivedAt && a.status !== 'CANCELLED' && (a.goalId === g.id || (a.projectId && projIds.has(a.projectId))),
        );
        const done = acts.filter((a) => a.status === 'COMPLETED').length;
        const pct = acts.length ? Math.round((done / acts.length) * 100) : 0;
        const r = 20;
        const circ = 2 * Math.PI * r;
        const offset = circ - (pct / 100) * circ;

        return (
          <div key={g.id} className="w-ring-card">
            <svg width="52" height="52" viewBox="0 0 52 52" aria-hidden="true">
              <circle cx="26" cy="26" r={r} fill="none" stroke="var(--line)" strokeWidth="5" />
              <circle
                cx="26"
                cy="26"
                r={r}
                fill="none"
                stroke="var(--green)"
                strokeWidth="5"
                strokeDasharray={circ}
                strokeDashoffset={offset}
                strokeLinecap="round"
                transform="rotate(-90 26 26)"
              />
              <text x="26" y="30" textAnchor="middle" fontSize="11" fontWeight="700" fill="var(--ink)">
                {pct}%
              </text>
            </svg>
            <div>
              <strong>{g.title}</strong>
              <small>
                {acts.length
                  ? `${done}/${acts.length} ${t('việc', 'actions')}`
                  : t('Mới là dự định', 'Intention only')}
                {g.timeAllocationWeight ? ` · ${g.timeAllocationWeight}%` : ''}
              </small>
            </div>
          </div>
        );
      })}
    </div>
  );
}

/* ───────────────────── 5. 7-Day Completion Pulse Chart ───────────────────── */
function WeeklyPulseWidget({ ctx }: { ctx: WidgetContext }) {
  const { locale, t } = useI18n();
  const today = todayISO();

  const series = useMemo(() => {
    return Array.from({ length: 7 }, (_, i) => {
      const date = addDays(today, i - 6);
      const count = ctx.actions.filter(
        (a) => a.status === 'COMPLETED' && a.completedAt && localDateOf(a.completedAt) === date,
      ).length;
      return {
        date,
        label: new Date(`${date}T12:00:00`).toLocaleDateString(locale, { weekday: 'short' }),
        count,
      };
    });
  }, [ctx.actions, locale, today]);

  const max = Math.max(...series.map((s) => s.count), 1);
  const totalWeek = series.reduce((sum, s) => sum + s.count, 0);

  return (
    <div className="w-stack">
      <div className="w-row" style={{ justifyContent: 'space-between' }}>
        <strong style={{ fontSize: 13 }}>
          {totalWeek} {t('việc hoàn thành trong 7 ngày', 'actions completed in 7 days')}
        </strong>
        <small className="muted">{t('Dữ liệu thực tế', 'Live data')}</small>
      </div>
      <div className="load-bars" style={{ minHeight: 115 }}>
        {series.map((d) => {
          const pct = Math.round((d.count / max) * 100);
          return (
            <div key={d.date} className="load-bar-col">
              <strong>{d.count}</strong>
              <div className="load-bar-track" style={{ height: 72 }}>
                <div
                  className="load-bar-fill load-bar-fill--healthy"
                  style={{ height: d.count > 0 ? `${Math.max(16, pct)}%` : '4%' }}
                />
              </div>
              <small>{d.label}</small>
            </div>
          );
        })}
      </div>
    </div>
  );
}

/* ───────────────────── 6. Goal Pace & Deadline Calculator ───────────────────── */
function PaceCalculatorWidget({ ctx }: { ctx: WidgetContext }) {
  const { t } = useI18n();
  const saved = ctx.readWidgetData<{ target: number; current: number; days: number; unit: string }>('pace-calculator', {
    target: 100,
    current: 35,
    days: 14,
    unit: '%',
  });
  const [target, setTarget] = useState(saved.target);
  const [current, setCurrent] = useState(saved.current);
  const [days, setDays] = useState(saved.days);
  const [unit, setUnit] = useState(saved.unit);

  const persist = (next: { target: number; current: number; days: number; unit: string }) => {
    ctx.writeWidgetData('pace-calculator', next);
  };

  const remaining = Math.max(0, target - current);
  const perDay = days > 0 ? remaining / days : remaining;
  const safePerDay = days > 1 ? remaining / Math.max(1, Math.floor(days * 0.85)) : remaining;

  return (
    <div className="w-stack">
      <div className="w-calc-grid">
        <label className="field">
          <span>{t('Mục tiêu', 'Target')}</span>
          <input
            type="number"
            value={target}
            onChange={(e) => {
              const v = Number(e.target.value);
              setTarget(v);
              persist({ target: v, current, days, unit });
            }}
          />
        </label>
        <label className="field">
          <span>{t('Hiện tại', 'Current')}</span>
          <input
            type="number"
            value={current}
            onChange={(e) => {
              const v = Number(e.target.value);
              setCurrent(v);
              persist({ target, current: v, days, unit });
            }}
          />
        </label>
        <label className="field">
          <span>{t('Số ngày còn lại', 'Days left')}</span>
          <input
            type="number"
            min={1}
            value={days}
            onChange={(e) => {
              const v = Math.max(1, Number(e.target.value));
              setDays(v);
              persist({ target, current, days: v, unit });
            }}
          />
        </label>
        <label className="field">
          <span>{t('Đơn vị', 'Unit')}</span>
          <input
            value={unit}
            onChange={(e) => {
              setUnit(e.target.value);
              persist({ target, current, days, unit: e.target.value });
            }}
          />
        </label>
      </div>

      <div className="w-calc-result">
        <div>
          <small>{t('Còn lại', 'Remaining')}</small>
          <strong>
            {remaining.toFixed(1).replace(/\.0$/, '')} {unit}
          </strong>
        </div>
        <div>
          <small>{t('Tốc độ tối thiểu/ngày', 'Min pace/day')}</small>
          <strong>
            {perDay.toFixed(1)} {unit}
          </strong>
        </div>
        <div>
          <small>{t('Tốc độ an toàn (+15% đệm)', 'Safe pace (+15% buffer)')}</small>
          <strong style={{ color: 'var(--green)' }}>
            {safePerDay.toFixed(1)} {unit}
          </strong>
        </div>
      </div>
    </div>
  );
}

/* ───────────────────── 7. Custom Habit & Streak Tracker ───────────────────── */
interface HabitItem {
  id: string;
  name: string;
  checks: string[];
}

function HabitTrackerWidget({ ctx }: { ctx: WidgetContext }) {
  const { lang, t } = useI18n();
  const today = todayISO();
  const defaultHabits: HabitItem[] =
    lang === 'vi'
      ? [
          { id: 'h1', name: 'Ngủ trước 23h30', checks: [addDays(today, -2), addDays(today, -1)] },
          { id: 'h2', name: 'Đọc 15 trang sách', checks: [addDays(today, -1), today] },
          { id: 'h3', name: 'Vận động 30 phút', checks: [addDays(today, -3), addDays(today, -1)] },
        ]
      : [
          { id: 'h1', name: 'Sleep before 11:30 PM', checks: [addDays(today, -2), addDays(today, -1)] },
          { id: 'h2', name: 'Read 15 pages', checks: [addDays(today, -1), today] },
          { id: 'h3', name: 'Move 30 minutes', checks: [addDays(today, -3), addDays(today, -1)] },
        ];

  const [habits, setHabits] = useState<HabitItem[]>(() => ctx.readWidgetData('habit-tracker', defaultHabits));
  const [newName, setNewName] = useState('');

  const last5Days = Array.from({ length: 5 }, (_, i) => addDays(today, i - 4));

  function save(next: HabitItem[]) {
    setHabits(next);
    ctx.writeWidgetData('habit-tracker', next);
  }

  function toggleDay(habitId: string, day: string) {
    save(
      habits.map((h) => {
        if (h.id !== habitId) return h;
        const exists = h.checks.includes(day);
        return { ...h, checks: exists ? h.checks.filter((d) => d !== day) : [...h.checks, day] };
      }),
    );
  }

  function addHabit() {
    const clean = newName.trim();
    if (!clean) return;
    save([...habits, { id: `h-${Date.now()}`, name: clean, checks: [] }]);
    setNewName('');
  }

  return (
    <div className="w-stack">
      <div className="w-habit-list">
        {habits.map((h) => (
          <div key={h.id} className="w-habit-row">
            <span className="w-habit-name">{h.name}</span>
            <div className="w-habit-days">
              {last5Days.map((d) => {
                const on = h.checks.includes(d);
                return (
                  <button
                    key={d}
                    type="button"
                    className={`w-habit-dot ${on ? 'w-habit-dot--on' : ''}`}
                    title={d}
                    onClick={() => toggleDay(h.id, d)}
                  >
                    {on ? '✓' : d.slice(8)}
                  </button>
                );
              })}
            </div>
          </div>
        ))}
      </div>
      <div className="w-row">
        <input
          className="w-input"
          value={newName}
          onChange={(e) => setNewName(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); addHabit(); } }}
          placeholder={t('Thêm thói quen theo dõi…', 'Add a custom habit…')}
        />
        <Button type="button" variant="secondary" onClick={addHabit} disabled={!newName.trim()}>
          ＋
        </Button>
      </div>
    </div>
  );
}

/* ───────────────────── 8. Quick Scratchpad → 1-Click Action ───────────────────── */
function ScratchpadWidget({ ctx }: { ctx: WidgetContext }) {
  const { t } = useI18n();
  const [text, setText] = useState(() => ctx.readWidgetData<string>('quick-scratchpad', ''));
  const [converting, setConverting] = useState(false);

  async function convertFirstLine() {
    const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    if (!lines.length) return;
    setConverting(true);
    try {
      await ctx.onQuickAddAction(lines[0]);
      const rest = lines.slice(1).join('\n');
      setText(rest);
      ctx.writeWidgetData('quick-scratchpad', rest);
    } finally {
      setConverting(false);
    }
  }

  return (
    <div className="w-stack">
      <textarea
        className="w-textarea"
        rows={4}
        value={text}
        onChange={(e) => {
          setText(e.target.value);
          ctx.writeWidgetData('quick-scratchpad', e.target.value);
        }}
        placeholder={t(
          'Ghi nhanh ý tưởng, việc chợt nhớ (mỗi dòng 1 ý)... Bấm nút dưới để đẩy dòng đầu thành Công việc thật!',
          'Jot down quick thoughts (one per line)... Click below to convert the top line into a real Action!',
        )}
      />
      <Button
        type="button"
        variant="secondary"
        disabled={converting || !text.trim()}
        onClick={() => void convertFirstLine()}
      >
        {converting
          ? t('Đang chuyển…', 'Converting…')
          : t('→ Biến dòng đầu thành Công việc', '→ Convert top line to Action')}
      </Button>
    </div>
  );
}

/* ───────────────────── Open Extensible Widget Registry ───────────────────── */
export const WIDGET_REGISTRY: WidgetDefinition[] = [
  {
    id: 'pomodoro',
    category: 'focus',
    icon: '⏱',
    titleVi: 'Đồng hồ Pomodoro',
    titleEn: 'Pomodoro Timer',
    descVi: 'Đếm ngược tập trung sâu gắn trực tiếp vào công việc thật & tự lưu nhật ký thực thi.',
    descEn: 'Deep-work timer linked to your real Actions with 1-click execution logging.',
    defaultSize: 'normal',
    component: PomodoroWidget,
  },
  {
    id: 'burnout-meter',
    category: 'analytics',
    icon: '⚡',
    titleVi: 'Đo tải & Chống kiệt sức',
    titleEn: 'Burnout & Load Meter',
    descVi: 'Theo dõi tỷ lệ tải 7 ngày tới theo quỹ giờ mỗi ngày để phát hiện quá tải sớm.',
    descEn: '7-day mathematical load forecast against your daily productive capacity.',
    defaultSize: 'normal',
    component: BurnoutMeterWidget,
  },
  {
    id: 'eisenhower',
    category: 'planning',
    icon: '▦',
    titleVi: 'Ma trận ưu tiên Eisenhower',
    titleEn: 'Eisenhower Matrix',
    descVi: 'Phân loại công việc đang mở thành 4 góc Khẩn cấp / Quan trọng với tick hoàn thành 1 chạm.',
    descEn: 'Organize open actions across 4 Urgency/Importance quadrants with 1-click check-off.',
    defaultSize: 'wide',
    component: EisenhowerWidget,
  },
  {
    id: 'goal-rings',
    category: 'analytics',
    icon: '◎',
    titleVi: 'Vòng tiến độ Mục tiêu',
    titleEn: 'Goal Progress Rings',
    descVi: 'Biểu diễn trực quan % tiến độ, trọng số phân bổ và cảnh báo Mục tiêu chưa có hành động.',
    descEn: 'Visual progress rings, time weights, and intention-only alerts for active Goals.',
    defaultSize: 'normal',
    component: GoalRingsWidget,
  },
  {
    id: 'weekly-pulse',
    category: 'analytics',
    icon: '📊',
    titleVi: 'Nhịp hoàn thành 7 ngày',
    titleEn: '7-Day Completion Pulse',
    descVi: 'Biểu đồ cột số lượng công việc hoàn thành thực tế mỗi ngày trong tuần qua.',
    descEn: 'Daily bar chart of completed actions over the past 7 days.',
    defaultSize: 'normal',
    component: WeeklyPulseWidget,
  },
  {
    id: 'pace-calculator',
    category: 'tools',
    icon: '🧮',
    titleVi: 'Máy tính tốc độ Mục tiêu',
    titleEn: 'Goal Pace Calculator',
    descVi: 'Tính toán khối lượng cần làm mỗi ngày và mức đệm an toàn +15% để về đích đúng hạn.',
    descEn: 'Calculate required daily pace and +15% safe buffer to hit any deadline.',
    defaultSize: 'normal',
    component: PaceCalculatorWidget,
  },
  {
    id: 'habit-tracker',
    category: 'tools',
    icon: '🔥',
    titleVi: 'Theo dõi Thói quen (Tự do)',
    titleEn: 'Custom Habit Tracker',
    descVi: 'Widget dữ liệu độc lập — tự thêm thói quen cá nhân và đánh dấu chuỗi 5 ngày gần nhất.',
    descEn: 'Independent-data widget to track custom daily habits and streaks.',
    defaultSize: 'normal',
    component: HabitTrackerWidget,
  },
  {
    id: 'quick-scratchpad',
    category: 'focus',
    icon: '✎',
    titleVi: 'Sổ nháp → Công việc nhanh',
    titleEn: 'Quick Scratchpad',
    descVi: 'Ghi nhanh mọi ý tưởng chợt nảy ra và chuyển thẳng thành Công việc trong 1 cú bấm.',
    descEn: 'Capture fleeting thoughts and promote lines into real Actions in 1 click.',
    defaultSize: 'normal',
    component: ScratchpadWidget,
  },
];

export const DEFAULT_PLACED_WIDGETS = [
  { widgetId: 'pomodoro', size: 'normal' as const },
  { widgetId: 'burnout-meter', size: 'normal' as const },
  { widgetId: 'eisenhower', size: 'wide' as const },
  { widgetId: 'goal-rings', size: 'normal' as const },
  { widgetId: 'pace-calculator', size: 'normal' as const },
  { widgetId: 'habit-tracker', size: 'normal' as const },
];
