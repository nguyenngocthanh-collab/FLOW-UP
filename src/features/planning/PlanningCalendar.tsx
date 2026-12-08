import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type FormEvent } from 'react';
import { Button } from '../../components/ui/Button';
import { api } from '../../lib/api';
import type { Action, ActionStatus, Goal, Project, Schedule } from '../../types/domain';
import './planning.css';

type CalendarView = 'month' | 'week' | 'day';
type ScheduleDraft = { actionId: string; schedule?: Schedule; date: string; start: string; end: string };
const HOUR_HEIGHT = 56;
const HOURS = Array.from({ length: 24 }, (_, hour) => hour);

function localDate(date: Date): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}
function dateAtNoon(value: string): Date { return new Date(`${value}T12:00:00`); }
function addDays(value: string, count: number): string {
  const result = dateAtNoon(value);
  result.setDate(result.getDate() + count);
  return localDate(result);
}
function weekStart(value: string): string {
  const date = dateAtNoon(value);
  return addDays(value, -((date.getDay() + 6) % 7));
}
function dateRange(date: string, view: CalendarView): { start: string; end: string } {
  if (view === 'day') return { start: date, end: date };
  if (view === 'week') { const start = weekStart(date); return { start, end: addDays(start, 6) }; }
  const first = dateAtNoon(date); first.setDate(1);
  const gridStart = addDays(localDate(first), -((first.getDay() + 6) % 7));
  const last = dateAtNoon(date); last.setMonth(last.getMonth() + 1, 0);
  const count = Math.ceil((last.getDate() + ((first.getDay() + 6) % 7)) / 7) * 7;
  return { start: gridStart, end: addDays(gridStart, count - 1) };
}
function timeAt(value: string): string {
  const date = new Date(value);
  return `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;
}
function actionDate(value: string): string { return localDate(new Date(value)); }
function displayDate(value: string, options: Intl.DateTimeFormatOptions): string {
  return dateAtNoon(value).toLocaleDateString(undefined, options);
}
function statusLabel(action: Action): string {
  return action.status === 'COMPLETED' ? 'Completed' : action.status === 'IN_PROGRESS' ? 'In progress' : 'To do';
}
function minuteOfDay(date: Date): number { return date.getHours() * 60 + date.getMinutes(); }
function scheduleBounds(schedule: Schedule, day: string): { start: number; end: number } | null {
  const dayStart = dateAtNoon(day); dayStart.setHours(0, 0, 0, 0);
  const nextDay = new Date(dayStart); nextDay.setDate(nextDay.getDate() + 1);
  const startAt = new Date(schedule.startAt); const endAt = new Date(schedule.endAt);
  if (endAt <= dayStart || startAt >= nextDay) return null;
  return {
    start: Math.max(0, minuteOfDay(startAt)),
    end: Math.min(1440, endAt >= nextDay ? 1440 : minuteOfDay(endAt)),
  };
}
function layoutEvents(items: Schedule[], day: string) {
  const events = items.map((schedule) => ({ schedule, bounds: scheduleBounds(schedule, day) }))
    .filter((item): item is { schedule: Schedule; bounds: { start: number; end: number } } => item.bounds !== null)
    .sort((a, b) => a.bounds.start - b.bounds.start || a.bounds.end - b.bounds.end);
  const laneEnds: number[] = [];
  const positioned = events.map((event) => {
    let lane = laneEnds.findIndex((end) => end <= event.bounds.start);
    if (lane < 0) lane = laneEnds.length;
    laneEnds[lane] = event.bounds.end;
    return { ...event, lane };
  });
  return positioned.map((event) => ({ ...event, lanes: laneEnds.length }));
}

export function PlanningCalendar({
  actions, goals, projects, actionsLoaded, actionsLoadError, initialDate, onRefreshActions,
  onOpenGoal, onLogExecution,
}: {
  actions: Action[]; goals: Goal[]; projects: Project[]; actionsLoaded: boolean; actionsLoadError: boolean;
  initialDate: string; onRefreshActions: () => void; onOpenGoal: (goalId: string | null) => void;
  onLogExecution: (action: Action) => void;
}) {
  const [view, setView] = useState<CalendarView>('week');
  const [selectedDate, setSelectedDate] = useState(initialDate);
  const [expandedDate, setExpandedDate] = useState<string | null>(null);
  const [contextOpen, setContextOpen] = useState(true);
  const range = useMemo(() => dateRange(selectedDate, view), [selectedDate, view]);
  const [schedules, setSchedules] = useState<Schedule[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [operationError, setOperationError] = useState('');
  const [draft, setDraft] = useState<ScheduleDraft | null>(null);
  const [saving, setSaving] = useState(false);
  const [savingAction, setSavingAction] = useState<string | null>(null);
  const requestSequence = useRef(0);

  const refresh = useCallback(async () => {
    const request = ++requestSequence.current;
    setLoading(true); setLoadError('');
    try {
      // Load the workspace's schedule history once so out-of-view schedules do not
      // make already-scheduled Actions look unscheduled in the context panel.
      const items = await api.schedules('0001-01-01', '9999-12-31');
      if (request !== requestSequence.current) return;
      setSchedules(items.sort((a, b) => a.startAt.localeCompare(b.startAt)));
    } catch (error) {
      if (request === requestSequence.current) setLoadError(error instanceof Error ? error.message : 'Could not load schedules.');
    } finally {
      if (request === requestSequence.current) setLoading(false);
    }
  }, []);
  useEffect(() => { void refresh(); return () => { requestSequence.current += 1; }; }, [refresh]);

  const days = useMemo(() => {
    const start = view === 'day' ? selectedDate : range.start;
    const count = view === 'month' ? Math.round((Date.parse(`${range.end}T12:00:00`) - Date.parse(`${range.start}T12:00:00`)) / 86400000) + 1 : view === 'week' ? 7 : 1;
    return Array.from({ length: count }, (_, index) => addDays(start, index));
  }, [range.end, range.start, selectedDate, view]);
  const visibleSchedules = schedules.filter((schedule) => actionDate(schedule.endAt) >= range.start && actionDate(schedule.startAt) <= range.end);
  const openActions = actions.filter((action) => action.status !== 'COMPLETED' && !action.archivedAt);
  const scheduledActionIds = new Set(schedules.map((schedule) => schedule.actionId));
  const unscheduled = openActions.filter((action) => !scheduledActionIds.has(action.id));

  function sessionsFor(date: string): Schedule[] {
    return visibleSchedules.filter((schedule) => scheduleBounds(schedule, date) !== null);
  }
  function movePeriod(offset: number) {
    setExpandedDate(null);
    if (view === 'month') {
      const date = dateAtNoon(selectedDate); date.setDate(1); date.setMonth(date.getMonth() + offset);
      setSelectedDate(localDate(date));
    } else setSelectedDate(addDays(selectedDate, (view === 'week' ? 7 : 1) * offset));
  }
  function beginCreate(action: Action, date = selectedDate) {
    const entries = sessionsFor(date);
    const latestEnd = entries.reduce((latest, item) => Math.max(latest, Date.parse(item.endAt)), 0);
    const suggested = latestEnd > Date.parse(`${date}T08:00:00`) ? timeAt(new Date(latestEnd).toISOString()) : '09:00';
    const [hour, minute] = suggested.split(':').map(Number);
    const end = `${String((hour + 1) % 24).padStart(2, '0')}:${String(minute).padStart(2, '0')}`;
    setSelectedDate(date); setOperationError(''); setDraft({ actionId: action.id, date, start: suggested, end });
  }
  function beginEdit(schedule: Schedule) {
    setOperationError(''); setDraft({ actionId: schedule.actionId, schedule, date: actionDate(schedule.startAt), start: timeAt(schedule.startAt), end: timeAt(schedule.endAt) });
  }
  async function saveSchedule(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); if (!draft) return;
    setSaving(true); setOperationError('');
    try {
      const startAt = new Date(`${draft.date}T${draft.start}:00`).toISOString();
      const endAt = new Date(`${draft.date}T${draft.end}:00`).toISOString();
      if (Date.parse(endAt) <= Date.parse(startAt)) throw new Error('End time must be after start time.');
      if (draft.schedule) {
        const dateChanged = actionDate(draft.schedule.startAt) !== draft.date;
        const storedDateChanged = new Date(draft.schedule.startAt).toISOString().slice(0, 10) !== startAt.slice(0, 10);
        await api.updateSchedule(draft.schedule.id, { startAt, endAt, ...(dateChanged || storedDateChanged ? { dailyPlanId: null } : {}) });
      } else {
        await api.createSchedule({ actionId: draft.actionId, startAt, endAt, dailyPlanId: null });
      }
      setSelectedDate(draft.date); setDraft(null); await refresh();
    } catch (error) {
      setOperationError(error instanceof Error ? error.message : 'Could not save this schedule.');
    } finally { setSaving(false); }
  }
  async function removeSchedule(schedule: Schedule) {
    setOperationError('');
    try { await api.deleteSchedule(schedule.id); await refresh(); }
    catch (error) { setOperationError(error instanceof Error ? error.message : 'Could not remove this schedule.'); }
  }
  async function updateStatus(action: Action, status: ActionStatus) {
    setSavingAction(action.id); setOperationError('');
    try { await api.updateActionStatus(action.id, status); onRefreshActions(); }
    catch (error) { setOperationError(error instanceof Error ? error.message : 'Could not update this Action.'); }
    finally { setSavingAction(null); }
  }
  function scheduleCard(schedule: Schedule, compact = false) {
    const action = actions.find((item) => item.id === schedule.actionId);
    if (!action) return <div className="calendar-event calendar-event--orphan" key={schedule.id}>Scheduled Action unavailable</div>;
    const goal = goals.find((item) => item.id === action.goalId);
    const project = projects.find((item) => item.id === action.projectId);
    const context = [goal?.title, project?.name].filter((value): value is string => Boolean(value));
    const isPast = Date.parse(schedule.endAt) < Date.now() && action.status !== 'COMPLETED';
    return <article className={`calendar-event ${action.status === 'COMPLETED' ? 'calendar-event--complete' : ''}`} key={schedule.id}>
      <button type="button" className="calendar-event__main" onClick={() => onOpenGoal(action.goalId)} title="Open related Goal">
        <time>{timeAt(schedule.startAt)}–{timeAt(schedule.endAt)}</time><strong>{action.title}</strong>
        {!compact && <small>{context.length ? context.join(' · ') : 'Standalone Action'}</small>}
        <span className="calendar-event__state">{statusLabel(action)}{isPast ? ' · Past scheduled time' : ''}</span>
      </button>
      {!compact && <div className="calendar-event__actions">
        {action.status !== 'COMPLETED' && <select aria-label={`Update ${action.title} status`} value={action.status} disabled={savingAction === action.id} onChange={(event) => void updateStatus(action, event.target.value as ActionStatus)}>
          <option value="TODO">To do</option><option value="IN_PROGRESS">In progress</option><option value="COMPLETED">Completed</option>
        </select>}
        <button type="button" className="text-link" onClick={() => onLogExecution(action)}>Log execution</button>
        <button type="button" className="text-link" onClick={() => beginEdit(schedule)}>Edit time</button>
        <button type="button" className="text-link" onClick={() => void removeSchedule(schedule)}>Remove</button>
      </div>}
    </article>;
  }
  const periodLabel = view === 'month' ? displayDate(selectedDate, { month: 'long', year: 'numeric' })
    : view === 'week' ? `${displayDate(range.start, { month: 'short', day: 'numeric' })} – ${displayDate(range.end, { month: 'short', day: 'numeric', year: 'numeric' })}`
      : displayDate(selectedDate, { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' });
  const monthWeeks = useMemo(() => Array.from({ length: Math.ceil(days.length / 7) }, (_, index) => days.slice(index * 7, index * 7 + 7)), [days]);

  function renderTimelineDay(day: string, showAxis: boolean) {
    const positioned = layoutEvents(sessionsFor(day), day);
    return <div className={`calendar-timeline__day ${day === localDate(new Date()) ? 'calendar-timeline__day--today' : ''}`} key={day}>
      <div className="calendar-timeline__day-heading">
        <span>{displayDate(day, { weekday: 'short' })}</span>
        <button type="button" aria-label={`Open ${displayDate(day, { weekday: 'long', month: 'long', day: 'numeric' })}`} onClick={() => { setSelectedDate(day); setView('day'); }} className={day === localDate(new Date()) ? 'calendar-timeline__today' : ''}>{dateAtNoon(day).getDate()}</button>
      </div>
      <div className="calendar-timeline__track" style={{ height: HOUR_HEIGHT * 24 }}>
        {showAxis && <div className="calendar-timeline__axis">{HOURS.map((hour) => <span key={hour} style={{ top: hour * HOUR_HEIGHT }}>{`${String(hour).padStart(2, '0')}:00`}</span>)}</div>}
        {HOURS.map((hour) => <div className="calendar-timeline__hour" key={hour} style={{ top: hour * HOUR_HEIGHT }} />)}
        {positioned.map(({ schedule, bounds, lane, lanes }) => {
          const top = bounds.start / 60 * HOUR_HEIGHT;
          const height = Math.max(34, (bounds.end - bounds.start) / 60 * HOUR_HEIGHT);
          const axis = showAxis ? 42 : 0;
          const style = {
            top,
            height,
            left: `calc(${(lane / lanes) * 100}% + ${axis - axis * lane / lanes + 3}px)`,
            width: `calc(${100 / lanes}% - ${axis / lanes + 6}px)`,
          } as CSSProperties;
          return <div className="calendar-timeline__event" style={style} key={schedule.id}>{scheduleCard(schedule)}</div>;
        })}
        {!positioned.length && <span className="calendar-timeline__empty">No scheduled Actions</span>}
      </div>
    </div>;
  }

  return <div className={`calendar-workspace ${contextOpen ? '' : 'calendar-workspace--context-closed'}`}>
    <section className="calendar-panel" aria-label="Planning calendar">
      <div className="calendar-toolbar">
        <div className="calendar-toolbar__period">
          <div className="calendar-toolbar__nav" aria-label="Calendar navigation">
            <button className="calendar-icon-button" type="button" onClick={() => movePeriod(-1)} aria-label="Previous period" title="Previous period">‹</button>
            <button className="calendar-icon-button calendar-icon-button--today" type="button" onClick={() => { setSelectedDate(initialDate); setExpandedDate(null); }} aria-label="Go to today" title="Go to today">Today</button>
            <button className="calendar-icon-button" type="button" onClick={() => movePeriod(1)} aria-label="Next period" title="Next period">›</button>
          </div>
          <h2 aria-live="polite">{periodLabel}</h2>
        </div>
        <div className="calendar-toolbar__controls">
          <button type="button" className="calendar-icon-button calendar-context-toggle" onClick={() => setContextOpen((open) => !open)} aria-pressed={!contextOpen} aria-label={contextOpen ? 'Collapse planning context' : 'Expand planning context'} title={contextOpen ? 'Hide planning context' : 'Show planning context'}>{contextOpen ? '⇥' : '⇤'}</button>
          <div className="calendar-views" role="group" aria-label="Calendar view">{(['month', 'week', 'day'] as const).map((item) => <button type="button" aria-pressed={view === item} className={view === item ? 'calendar-view--active' : ''} key={item} onClick={() => { setView(item); setExpandedDate(null); }}>{item[0].toUpperCase() + item.slice(1)}</button>)}</div>
        </div>
      </div>
      {loadError && <div className="inline-error" role="alert">Calendar could not load: {loadError} <button type="button" className="text-link" onClick={() => void refresh()}>Try again</button></div>}
      {operationError && <div className="inline-error" role="alert">{operationError}</div>}
      {loading && <p className="calendar-feedback" role="status">Loading schedules…</p>}
      {!loading && !loadError && <>
        {view === 'month' && <div className={`calendar-month ${expandedDate ? 'calendar-month--expanded' : ''}`}>
          <div className="calendar-month__weekdays">{['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map((label) => <span key={label}>{label}</span>)}</div>
          <div className="calendar-month__weeks" style={{ gridTemplateRows: monthWeeks.map((week) => week.includes(expandedDate ?? '') ? '2fr' : '1fr').join(' ') }}>
            {monthWeeks.map((week) => {
              const expandedIndex = week.findIndex((day) => day === expandedDate);
              return <div className={`calendar-month__week ${expandedIndex >= 0 ? 'calendar-month__week--expanded' : ''}`} key={week[0]}>
                {week.map((day, dayIndex) => {
                  const items = sessionsFor(day); const expanded = day === expandedDate;
                  const inCurrentMonth = day.slice(0, 7) === selectedDate.slice(0, 7);
                  const selectedCol = expandedIndex >= 0 && dayIndex > expandedIndex ? dayIndex + 1 : dayIndex;
                  const cellStyle = expandedIndex >= 0 ? { gridColumn: expanded ? `${expandedIndex + 1} / span 2` : `${selectedCol + 1}` } : undefined;
                  return <article key={day} style={cellStyle} className={`calendar-date ${day === selectedDate ? 'calendar-date--selected' : ''} ${!inCurrentMonth ? 'calendar-date--outside' : ''} ${expanded ? 'calendar-date--expanded' : ''}`}>
                    <header className="calendar-date__heading">
                      <button type="button" className="calendar-date__number" aria-label={`${expanded ? 'Collapse' : 'Expand'} ${displayDate(day, { weekday: 'long', month: 'long', day: 'numeric' })}`} aria-expanded={expanded} onClick={() => { setSelectedDate(day); setExpandedDate(expanded ? null : day); }}>{dateAtNoon(day).getDate()}</button>
                      {day === localDate(new Date()) && <span className="calendar-date__today">Today</span>}
                      {expanded && <button type="button" className="calendar-icon-button calendar-date__collapse" onClick={() => setExpandedDate(null)} aria-label="Collapse expanded date" title="Collapse date">×</button>}
                    </header>
                    <div className="calendar-date__events">
                      {expanded ? <>
                        <span className="calendar-date__full-date">{displayDate(day, { weekday: 'long', month: 'long', day: 'numeric' })}</span>
                        {items.length ? items.map((item) => scheduleCard(item)) : <p className="calendar-date__empty">No scheduled Actions for this day.</p>}
                        <details className="calendar-date__add">
                          <summary>＋ Add schedule</summary>
                          <div>{unscheduled.length ? unscheduled.map((action) => <button type="button" key={action.id} onClick={() => beginCreate(action, day)}>{action.title}</button>) : <span>No unscheduled Actions available.</span>}</div>
                        </details>
                      </> : <>
                        {items.slice(0, 2).map((item) => {
                          const action = actions.find((candidate) => candidate.id === item.actionId);
                          return <button type="button" className={`calendar-month-event ${action?.status === 'COMPLETED' ? 'calendar-month-event--complete' : ''}`} key={item.id} title={`${timeAt(item.startAt)} ${action?.title ?? 'Scheduled Action'}`} onClick={() => { setSelectedDate(day); setExpandedDate(day); }}><time>{timeAt(item.startAt)}</time><strong>{action?.title ?? 'Scheduled Action'}</strong></button>;
                        })}
                        {items.length > 2 && <button type="button" className="calendar-date__more" onClick={() => { setSelectedDate(day); setExpandedDate(day); }}>+{items.length - 2} more</button>}
                      </>}
                    </div>
                  </article>;
                })}
              </div>;
            })}
          </div>
        </div>}
        {view === 'week' && <div className="calendar-timeline calendar-timeline--week" role="group" aria-label="Weekly schedule">{days.map((day, index) => renderTimelineDay(day, index === 0))}</div>}
        {view === 'day' && <>
          <div className="calendar-timeline__summary"><strong>{sessionsFor(selectedDate).length} scheduled</strong><span>{displayDate(selectedDate, { weekday: 'long' })}</span></div>
          <div className="calendar-timeline calendar-timeline--day" role="group" aria-label="Daily schedule">{renderTimelineDay(selectedDate, true)}</div>
        </>}
      </>}
    </section>
    <aside className="calendar-context" aria-label="Planning context" hidden={!contextOpen}>
      <div className="calendar-context__heading"><div><span className="eyebrow">PLANNING CONTEXT</span><h2>Unscheduled Actions</h2></div><span className="calendar-context__count">{unscheduled.length}</span></div>
      {!actionsLoaded && !actionsLoadError && <p className="empty-line">Loading Actions…</p>}
      {actionsLoadError && <div className="inline-error" role="alert">Actions unavailable. <button type="button" className="text-link" onClick={onRefreshActions}>Retry</button></div>}
      {actionsLoaded && !actionsLoadError && (unscheduled.length ? <ul className="calendar-context__list">{unscheduled.map((action) => <li key={action.id}>
        <strong>{action.title}</strong><span>{[goals.find((goal) => goal.id === action.goalId)?.title, projects.find((project) => project.id === action.projectId)?.name].filter(Boolean).join(' · ') || 'Standalone Action'}</span>
        <div><span className={`calendar-status calendar-status--${action.status.toLowerCase()}`}>{statusLabel(action)}</span><Button type="button" variant="quiet" onClick={() => beginCreate(action)}>Schedule</Button></div>
      </li>)}</ul> : <p className="empty-line">Every open Action already has a schedule.</p>)}
      {draft && <form className="calendar-schedule-form" onSubmit={(event) => void saveSchedule(event)}>
        <strong>{draft.schedule ? 'Edit scheduled Action' : 'Schedule an Action'}</strong>
        <small>{actions.find((action) => action.id === draft.actionId)?.title}</small>
        <label className="field"><span>Date</span><input type="date" value={draft.date} required onChange={(event) => setDraft({ ...draft, date: event.target.value })} /></label>
        <div className="calendar-schedule-form__times"><label className="field"><span>Start</span><input type="time" value={draft.start} required onChange={(event) => setDraft({ ...draft, start: event.target.value })} /></label><label className="field"><span>End</span><input type="time" value={draft.end} required onChange={(event) => setDraft({ ...draft, end: event.target.value })} /></label></div>
        <div className="calendar-schedule-form__actions"><Button type="button" variant="quiet" onClick={() => setDraft(null)}>Cancel</Button><button className="button button--primary" disabled={saving}>{saving ? 'Saving…' : draft.schedule ? 'Save time' : 'Add schedule'}</button></div>
      </form>}
    </aside>
  </div>;
}
