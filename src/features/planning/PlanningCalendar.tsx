import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type FormEvent } from 'react';
import { Button } from '../../components/ui/Button';
import { api } from '../../lib/api';
import { translateStatus, useI18n } from '../../lib/i18n';
import type { Action, ActionStatus, Goal, Project, Schedule } from '../../types/domain';
import './planning.css';

type CalendarView = 'month' | 'week' | 'day';
type ScheduleDraft = { actionId: string; schedule?: Schedule; date: string; start: string; end: string };
type ExpansionDirection = 'right-down' | 'left-down' | 'right-up' | 'left-up';
type FloatingDate = { date: string; left: number; top: number; width: number; height: number; direction: ExpansionDirection; phase: 'opening' | 'open' | 'closing' };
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

function floatingDateBounds(viewport: DOMRect, cell: DOMRect, date: string, desiredWidth = 520, desiredHeight = 460) {
  const left = cell.left - viewport.left; const right = cell.right - viewport.left;
  const top = cell.top - viewport.top; const bottom = cell.bottom - viewport.top;
  const width = viewport.width; const height = viewport.height;
  const centerX = (left + right) / 2; const centerY = (top + bottom) / 2;
  const preferred: ExpansionDirection = centerY <= height / 2
    ? centerX <= width / 2 ? 'right-down' : 'left-down'
    : centerX <= width / 2 ? 'right-up' : 'left-up';
  const centerRegion = centerX >= width * 0.33 && centerX <= width * 0.67 && centerY >= height * 0.33 && centerY <= height * 0.67;
  const candidates: ExpansionDirection[] = ['right-down', 'left-down', 'right-up', 'left-up'];
  const available = (direction: ExpansionDirection) => ({
    width: direction.startsWith('right') ? width - left : right,
    height: direction.endsWith('down') ? height - top : bottom,
  });
  const preferredSpace = available(preferred);
  const preferredFits = preferredSpace.width >= Math.min(desiredWidth, width * 0.62) && preferredSpace.height >= Math.min(desiredHeight, height * 0.62);
  const direction = preferredFits && !centerRegion ? preferred : candidates.reduce((best, candidate) => {
    const size = available(candidate); const bestSize = available(best);
    return Math.min(size.width, desiredWidth) * Math.min(size.height, desiredHeight)
      > Math.min(bestSize.width, desiredWidth) * Math.min(bestSize.height, desiredHeight) ? candidate : best;
  }, preferred);
  const space = available(direction);
  const cardWidth = Math.max(Math.min(cell.width, width), Math.min(desiredWidth, space.width));
  const cardHeight = Math.max(Math.min(cell.height, height), Math.min(desiredHeight, space.height));
  return {
    direction,
    left: direction.startsWith('right') ? left : right - cardWidth,
    top: direction.endsWith('down') ? top : bottom - cardHeight,
    width: cardWidth,
    height: cardHeight,
    date,
  };
}

export function PlanningCalendar({
  actions, goals, projects, actionsLoaded, actionsLoadError, initialDate, onRefreshActions,
  onOpenGoal, onLogExecution, onOpenSmartSchedule,
}: {
  actions: Action[]; goals: Goal[]; projects: Project[]; actionsLoaded: boolean; actionsLoadError: boolean;
  initialDate: string; onRefreshActions: () => void; onOpenGoal: (goalId: string | null) => void;
  onLogExecution: (action: Action) => void;
  onOpenSmartSchedule?: () => void;
}) {
  const { lang, locale, t } = useI18n();
  const [view, setView] = useState<CalendarView>('week');
  const [selectedDate, setSelectedDate] = useState(initialDate);
  const [expandedDate, setExpandedDate] = useState<string | null>(null);
  const [floatingDate, setFloatingDate] = useState<FloatingDate | null>(null);
  const [contextOpen, setContextOpen] = useState(true);
  const monthViewportRef = useRef<HTMLDivElement>(null);
  const monthCellRefs = useRef(new Map<string, HTMLElement>());
  const floatingDateRef = useRef<HTMLElement>(null);
  const focusOnExpansion = useRef(false);
  const closeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const range = useMemo(() => dateRange(selectedDate, view), [selectedDate, view]);
  const [schedules, setSchedules] = useState<Schedule[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [operationError, setOperationError] = useState('');
  const [draft, setDraft] = useState<ScheduleDraft | null>(null);
  const [saving, setSaving] = useState(false);
  const [savingAction, setSavingAction] = useState<string | null>(null);
  const requestSequence = useRef(0);

  const displayDate = useCallback(
    (value: string, options: Intl.DateTimeFormatOptions) =>
      dateAtNoon(value).toLocaleDateString(locale, options),
    [locale],
  );

  const measuredFloatingBounds = useCallback((date: string) => {
    const viewport = monthViewportRef.current?.getBoundingClientRect();
    const cell = monthCellRefs.current.get(date)?.getBoundingClientRect();
    return viewport && cell ? floatingDateBounds(viewport, cell, date) : null;
  }, []);
  const toggleExpandedDate = useCallback((date: string, focusCard = false) => {
    const reduceMotion = typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    setSelectedDate(date);
    if (closeTimer.current) clearTimeout(closeTimer.current);
    if (expandedDate === date) {
      focusOnExpansion.current = false;
      setExpandedDate(null);
      const cell = monthCellRefs.current.get(date)?.getBoundingClientRect();
      const viewport = monthViewportRef.current?.getBoundingClientRect();
      if (cell && viewport) setFloatingDate((current) => current ? {
        ...current, left: cell.left - viewport.left, top: cell.top - viewport.top,
        width: cell.width, height: cell.height, phase: 'closing',
      } : null);
      closeTimer.current = setTimeout(() => {
        setFloatingDate(null);
        monthCellRefs.current.get(date)?.querySelector<HTMLButtonElement>('.calendar-date__number')?.focus();
      }, reduceMotion ? 0 : 340);
      return;
    }
    focusOnExpansion.current = focusCard;
    setExpandedDate(date);
    const target = measuredFloatingBounds(date);
    if (!target) return;
    setFloatingDate((current) => {
      if (current && current.phase !== 'closing') return { ...target, phase: 'opening' };
      const cell = monthCellRefs.current.get(date)?.getBoundingClientRect();
      const viewport = monthViewportRef.current?.getBoundingClientRect();
      return cell && viewport ? {
        ...target, left: cell.left - viewport.left, top: cell.top - viewport.top,
        width: cell.width, height: cell.height, phase: 'opening',
      } : { ...target, phase: 'opening' };
    });
    const finishOpening = () => setFloatingDate((current) => current?.date === date && current.phase === 'opening' ? { ...current, ...target, phase: 'open' } : current);
    if (reduceMotion) finishOpening();
    else if (typeof requestAnimationFrame === 'function') requestAnimationFrame(finishOpening);
    else setTimeout(finishOpening, 0);
  }, [expandedDate, measuredFloatingBounds]);

  useEffect(() => () => { if (closeTimer.current) clearTimeout(closeTimer.current); }, []);
  useEffect(() => {
    const activeDate = floatingDate?.date;
    const phase = floatingDate?.phase;
    if (!activeDate || phase === 'closing') return;
    const date = activeDate;
    const reposition = () => {
      const target = measuredFloatingBounds(date);
      if (target) setFloatingDate((current) => current?.date === date ? { ...current, ...target } : current);
    };
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(reposition);
    if (observer && monthViewportRef.current) observer.observe(monthViewportRef.current);
    if (observer) {
      const cell = monthCellRefs.current.get(date);
      if (cell) observer.observe(cell);
    }
    window.addEventListener('resize', reposition);
    return () => { observer?.disconnect(); window.removeEventListener('resize', reposition); };
  }, [floatingDate?.date, floatingDate?.phase, contextOpen, view, measuredFloatingBounds]);
  useEffect(() => {
    const date = floatingDate?.date;
    const phase = floatingDate?.phase;
    if (!date || phase === 'closing') return;
    const activeDate: string = date;
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') toggleExpandedDate(activeDate);
    }
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [floatingDate?.date, floatingDate?.phase, toggleExpandedDate]);
  useEffect(() => {
    if (floatingDate?.phase === 'open' && focusOnExpansion.current) {
      floatingDateRef.current?.querySelector<HTMLButtonElement>('.calendar-date__collapse')?.focus();
      focusOnExpansion.current = false;
    }
  }, [floatingDate?.date, floatingDate?.phase]);

  const refresh = useCallback(async () => {
    const request = ++requestSequence.current;
    setLoading(true); setLoadError('');
    try {
      const items = await api.schedules('0001-01-01', '9999-12-31');
      if (request !== requestSequence.current) return;
      setSchedules(items.sort((a, b) => a.startAt.localeCompare(b.startAt)));
    } catch (error) {
      if (request === requestSequence.current) {
        setLoadError(error instanceof Error ? error.message : t('Không tải được lịch trình.', 'Could not load schedules.'));
      }
    } finally {
      if (request === requestSequence.current) setLoading(false);
    }
  }, [t]);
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
    if (closeTimer.current) clearTimeout(closeTimer.current);
    setExpandedDate(null); setFloatingDate(null);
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
      if (Date.parse(endAt) <= Date.parse(startAt)) {
        throw new Error(t('Giờ kết thúc phải sau giờ bắt đầu.', 'End time must be after start time.'));
      }
      if (draft.schedule) {
        const dateChanged = actionDate(draft.schedule.startAt) !== draft.date;
        const storedDateChanged = new Date(draft.schedule.startAt).toISOString().slice(0, 10) !== startAt.slice(0, 10);
        await api.updateSchedule(draft.schedule.id, { startAt, endAt, ...(dateChanged || storedDateChanged ? { dailyPlanId: null } : {}) });
      } else {
        await api.createSchedule({ actionId: draft.actionId, startAt, endAt, dailyPlanId: null });
      }
      setSelectedDate(draft.date); setDraft(null); await refresh();
    } catch (error) {
      setOperationError(error instanceof Error ? error.message : t('Không thể lưu khung lịch này.', 'Could not save this schedule.'));
    } finally { setSaving(false); }
  }
  async function removeSchedule(schedule: Schedule) {
    setOperationError('');
    try { await api.deleteSchedule(schedule.id); await refresh(); }
    catch (error) { setOperationError(error instanceof Error ? error.message : t('Không thể xóa khung lịch này.', 'Could not remove this schedule.')); }
  }
  async function updateStatus(action: Action, status: ActionStatus) {
    setSavingAction(action.id); setOperationError('');
    try { await api.updateActionStatus(action.id, status); onRefreshActions(); }
    catch (error) { setOperationError(error instanceof Error ? error.message : t('Không cập nhật được trạng thái.', 'Could not update this Action.')); }
    finally { setSavingAction(null); }
  }
  function scheduleCard(schedule: Schedule, compact = false) {
    const action = actions.find((item) => item.id === schedule.actionId);
    if (!action) return <div className="calendar-event calendar-event--orphan" key={schedule.id}>{t('Công việc đã bị xóa', 'Scheduled Action unavailable')}</div>;
    const goal = goals.find((item) => item.id === action.goalId);
    const project = projects.find((item) => item.id === action.projectId);
    const context = [goal?.title, project?.name].filter((value): value is string => Boolean(value));
    const isPast = Date.parse(schedule.endAt) < Date.now() && action.status !== 'COMPLETED';
    return <article className={`calendar-event ${action.status === 'COMPLETED' ? 'calendar-event--complete' : ''}`} key={schedule.id}>
      <button type="button" className="calendar-event__main" onClick={() => onOpenGoal(action.goalId)} title={t('Mở Mục tiêu liên quan', 'Open related Goal')}>
        <time>{timeAt(schedule.startAt)}–{timeAt(schedule.endAt)}</time><strong>{action.title}</strong>
        {!compact && <small>{context.length ? context.join(' · ') : t('Công việc lẻ', 'Standalone Action')}</small>}
        <span className="calendar-event__state">{translateStatus(action.status, lang)}{isPast ? t(' · Quá giờ dự kiến', ' · Past scheduled time') : ''}</span>
      </button>
      {!compact && <div className="calendar-event__actions">
        {action.status !== 'COMPLETED' && <select aria-label={`${t('Cập nhật trạng thái', 'Update status')} ${action.title}`} value={action.status} disabled={savingAction === action.id} onChange={(event) => void updateStatus(action, event.target.value as ActionStatus)}>
          <option value="TODO">{t('Cần làm', 'To do')}</option>
          <option value="IN_PROGRESS">{t('Đang làm', 'In progress')}</option>
          <option value="COMPLETED">{t('Hoàn thành', 'Completed')}</option>
        </select>}
        <button type="button" className="text-link" onClick={() => onLogExecution(action)}>{t('Ghi nhận', 'Log execution')}</button>
        <button type="button" className="text-link" onClick={() => beginEdit(schedule)}>{t('Sửa giờ', 'Edit time')}</button>
        <button type="button" className="text-link" onClick={() => void removeSchedule(schedule)}>{t('Gỡ', 'Remove')}</button>
      </div>}
    </article>;
  }
  const periodLabel = view === 'month' ? displayDate(selectedDate, { month: 'long', year: 'numeric' })
    : view === 'week' ? `${displayDate(range.start, { month: 'short', day: 'numeric' })} – ${displayDate(range.end, { month: 'short', day: 'numeric', year: 'numeric' })}`
      : displayDate(selectedDate, { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' });
  const monthWeeks = useMemo(() => Array.from({ length: Math.ceil(days.length / 7) }, (_, index) => days.slice(index * 7, index * 7 + 7)), [days]);
  const weekdays = lang === 'vi' ? ['T2', 'T3', 'T4', 'T5', 'T6', 'T7', 'CN'] : ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
  const viewLabels: Record<CalendarView, string> = {
    month: t('Tháng', 'Month'),
    week: t('Tuần', 'Week'),
    day: t('Ngày', 'Day'),
  };

  function renderTimelineDay(day: string, showAxis: boolean) {
    const positioned = layoutEvents(sessionsFor(day), day);
    return <div className={`calendar-timeline__day ${day === localDate(new Date()) ? 'calendar-timeline__day--today' : ''}`} key={day}>
      <div className="calendar-timeline__day-heading">
        <span>{displayDate(day, { weekday: 'short' })}</span>
        <button type="button" aria-label={`${t('Mở ngày', 'Open')} ${displayDate(day, { weekday: 'long', month: 'long', day: 'numeric' })}`} onClick={() => { setSelectedDate(day); setView('day'); }} className={day === localDate(new Date()) ? 'calendar-timeline__today' : ''}>{dateAtNoon(day).getDate()}</button>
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
        {!positioned.length && <span className="calendar-timeline__empty">{t('Chưa có lịch', 'No scheduled Actions')}</span>}
      </div>
    </div>;
  }

  return <div className={`calendar-workspace ${contextOpen ? '' : 'calendar-workspace--context-closed'}`}>
    <section className="calendar-panel" aria-label={t('Lịch trình thực thi', 'Planning calendar')}>
      <div className="calendar-toolbar">
        <div className="calendar-toolbar__period">
          <div className="calendar-toolbar__nav" aria-label={t('Điều hướng lịch', 'Calendar navigation')}>
            <button className="calendar-icon-button" type="button" onClick={() => movePeriod(-1)} aria-label={t('Kỳ trước', 'Previous period')} title={t('Kỳ trước', 'Previous period')}>‹</button>
            <button className="calendar-icon-button calendar-icon-button--today" type="button" onClick={() => { if (closeTimer.current) clearTimeout(closeTimer.current); setSelectedDate(initialDate); setExpandedDate(null); setFloatingDate(null); }} aria-label={t('Về hôm nay', 'Go to today')} title={t('Về hôm nay', 'Go to today')}>{t('Hôm nay', 'Today')}</button>
            <button className="calendar-icon-button" type="button" onClick={() => movePeriod(1)} aria-label={t('Kỳ sau', 'Next period')} title={t('Kỳ sau', 'Next period')}>›</button>
          </div>
          <h2 aria-live="polite">{periodLabel}</h2>
        </div>
        <div className="calendar-toolbar__controls">
          {onOpenSmartSchedule && (
            <Button type="button" variant="secondary" onClick={onOpenSmartSchedule}>
              ✦ {t('AI Xếp & Cân bằng lịch', 'AI Smart Schedule')}
            </Button>
          )}
          <button type="button" className="calendar-icon-button calendar-context-toggle" onClick={() => setContextOpen((open) => !open)} aria-pressed={!contextOpen} aria-label={contextOpen ? t('Thu gọn danh sách chưa xếp lịch', 'Collapse planning context') : t('Mở danh sách chưa xếp lịch', 'Expand planning context')} title={contextOpen ? t('Ẩn danh sách việc chờ', 'Hide planning context') : t('Hiện danh sách việc chờ', 'Show planning context')}>{contextOpen ? '⇥' : '⇤'}</button>
          <div className="calendar-views" role="group" aria-label={t('Chế độ xem lịch', 'Calendar view')}>{(['month', 'week', 'day'] as const).map((item) => <button type="button" aria-pressed={view === item} className={view === item ? 'calendar-view--active' : ''} key={item} onClick={() => { if (closeTimer.current) clearTimeout(closeTimer.current); setView(item); setExpandedDate(null); setFloatingDate(null); }}>{viewLabels[item]}</button>)}</div>
        </div>
      </div>
      {loadError && <div className="inline-error" role="alert">{t('Không tải được lịch:', 'Calendar could not load:')} {loadError} <button type="button" className="text-link" onClick={() => void refresh()}>{t('Thử lại', 'Try again')}</button></div>}
      {operationError && <div className="inline-error" role="alert">{operationError}</div>}
      {loading && <p className="calendar-feedback" role="status">{t('Đang tải lịch trình…', 'Loading schedules…')}</p>}
      {!loading && !loadError && <>
        {view === 'month' && <div className="calendar-month">
          <div className="calendar-month__weekdays">{weekdays.map((label) => <span key={label}>{label}</span>)}</div>
          <div className="calendar-month__viewport" ref={monthViewportRef}>
            <div className="calendar-month__weeks" style={{ gridTemplateRows: `repeat(${monthWeeks.length}, minmax(0, 1fr))` }}>
              {monthWeeks.map((week) => <div className="calendar-month__week" key={week[0]}>
                {week.map((day) => {
                  const items = sessionsFor(day); const expanded = day === expandedDate;
                  const inCurrentMonth = day.slice(0, 7) === selectedDate.slice(0, 7);
                  return <article key={day} data-date={day} ref={(node) => { if (node) monthCellRefs.current.set(day, node); else monthCellRefs.current.delete(day); }} className={`calendar-date ${day === selectedDate ? 'calendar-date--selected' : ''} ${!inCurrentMonth ? 'calendar-date--outside' : ''}`}>
                    <header className="calendar-date__heading">
                      <button type="button" className="calendar-date__number" aria-label={`${expanded ? t('Thu gọn', 'Collapse') : t('Mở rộng', 'Expand')} ${displayDate(day, { weekday: 'long', month: 'long', day: 'numeric' })}`} aria-expanded={expanded} aria-controls={expanded ? `expanded-date-${day}` : undefined} onClick={(event) => toggleExpandedDate(day, event.detail === 0)}>{dateAtNoon(day).getDate()}</button>
                      {day === localDate(new Date()) && <span className="calendar-date__today">{t('Hôm nay', 'Today')}</span>}
                    </header>
                    <div className="calendar-date__events">
                      {items.slice(0, 2).map((item) => {
                        const action = actions.find((candidate) => candidate.id === item.actionId);
                        return <button type="button" className={`calendar-month-event ${action?.status === 'COMPLETED' ? 'calendar-month-event--complete' : ''}`} key={item.id} title={`${timeAt(item.startAt)} ${action?.title ?? t('Công việc đã xếp lịch', 'Scheduled Action')}`} onClick={(event) => toggleExpandedDate(day, event.detail === 0)}><time>{timeAt(item.startAt)}</time><strong>{action?.title ?? t('Công việc đã xếp lịch', 'Scheduled Action')}</strong></button>;
                      })}
                      {items.length > 2 && <button type="button" className="calendar-date__more" onClick={(event) => toggleExpandedDate(day, event.detail === 0)}>+{items.length - 2} {t('khác', 'more')}</button>}
                    </div>
                  </article>;
                })}
              </div>)}
            </div>
            {floatingDate && view === 'month' && <article
              ref={floatingDateRef}
              id={`expanded-date-${floatingDate.date}`}
              role="region"
              aria-label={displayDate(floatingDate.date, { weekday: 'long', month: 'long', day: 'numeric' })}
              data-phase={floatingDate.phase}
              className={`calendar-date__floating calendar-date__floating--${floatingDate.direction}`}
              style={{ left: floatingDate.left, top: floatingDate.top, width: floatingDate.width, height: floatingDate.height }}
            >
              <header className="calendar-date__heading">
                <span className="calendar-date__number" aria-hidden="true">{dateAtNoon(floatingDate.date).getDate()}</span>
                {floatingDate.date === localDate(new Date()) && <span className="calendar-date__today">{t('Hôm nay', 'Today')}</span>}
                <button type="button" className="calendar-icon-button calendar-date__collapse" onClick={() => toggleExpandedDate(floatingDate.date)} aria-label={t('Đóng ngày mở rộng', 'Collapse expanded date')} title={t('Đóng', 'Collapse date')}>×</button>
              </header>
              <div className="calendar-date__floating-content">
                <span className="calendar-date__full-date">{displayDate(floatingDate.date, { weekday: 'long', month: 'long', day: 'numeric' })}</span>
                {sessionsFor(floatingDate.date).length ? sessionsFor(floatingDate.date).map((item) => scheduleCard(item)) : <p className="calendar-date__empty">{t('Chưa có lịch nào trong ngày này.', 'No scheduled Actions for this day.')}</p>}
                <details className="calendar-date__add">
                  <summary>＋ {t('Xếp lịch vào ngày này', 'Add schedule')}</summary>
                  <div>{unscheduled.length ? unscheduled.map((action) => <button type="button" key={action.id} onClick={() => beginCreate(action, floatingDate.date)}>{action.title}</button>) : <span>{t('Tất cả công việc đang mở đều đã có lịch.', 'No unscheduled Actions available.')}</span>}</div>
                </details>
              </div>
            </article>}
          </div>
        </div>}
        {view === 'week' && <div className="calendar-timeline calendar-timeline--week" role="group" aria-label={t('Lịch theo tuần', 'Weekly schedule')}>{days.map((day, index) => renderTimelineDay(day, index === 0))}</div>}
        {view === 'day' && <>
          <div className="calendar-timeline__summary"><strong>{sessionsFor(selectedDate).length} {t('khung lịch', 'scheduled')}</strong><span>{displayDate(selectedDate, { weekday: 'long' })}</span></div>
          <div className="calendar-timeline calendar-timeline--day" role="group" aria-label={t('Lịch theo ngày', 'Daily schedule')}>{renderTimelineDay(selectedDate, true)}</div>
        </>}
      </>}
    </section>
    <aside className="calendar-context" aria-label={t('Danh sách việc chưa xếp lịch', 'Planning context')} hidden={!contextOpen}>
      <div className="calendar-context__heading"><div><span className="eyebrow">{t('CHỜ XẾP LỊCH', 'PLANNING CONTEXT')}</span><h2>{t('Công việc chưa có lịch', 'Unscheduled Actions')}</h2></div><span className="calendar-context__count">{unscheduled.length}</span></div>
      {!actionsLoaded && !actionsLoadError && <p className="empty-line">{t('Đang tải công việc…', 'Loading Actions…')}</p>}
      {actionsLoadError && <div className="inline-error" role="alert">{t('Không tải được công việc.', 'Actions unavailable.')} <button type="button" className="text-link" onClick={onRefreshActions}>{t('Thử lại', 'Retry')}</button></div>}
      {actionsLoaded && !actionsLoadError && (unscheduled.length ? <ul className="calendar-context__list">{unscheduled.map((action) => <li key={action.id}>
        <strong>{action.title}</strong><span>{[goals.find((goal) => goal.id === action.goalId)?.title, projects.find((project) => project.id === action.projectId)?.name].filter(Boolean).join(' · ') || t('Công việc lẻ', 'Standalone Action')}</span>
        <div><span className={`calendar-status calendar-status--${action.status.toLowerCase()}`}>{translateStatus(action.status, lang)}</span><Button type="button" variant="quiet" onClick={() => beginCreate(action)}>{t('Xếp lịch', 'Schedule')}</Button></div>
      </li>)}</ul> : <p className="empty-line">{t('Mọi công việc đang mở đều đã được xếp khung giờ.', 'Every open Action already has a schedule.')}</p>)}
      {draft && <form className="calendar-schedule-form" onSubmit={(event) => void saveSchedule(event)}>
        <strong>{draft.schedule ? t('Sửa khung giờ', 'Edit scheduled Action') : t('Xếp khung giờ mới', 'Schedule an Action')}</strong>
        <small>{actions.find((action) => action.id === draft.actionId)?.title}</small>
        <label className="field"><span>{t('Ngày', 'Date')}</span><input type="date" value={draft.date} required onChange={(event) => setDraft({ ...draft, date: event.target.value })} /></label>
        <div className="calendar-schedule-form__times"><label className="field"><span>{t('Bắt đầu', 'Start')}</span><input type="time" value={draft.start} required onChange={(event) => setDraft({ ...draft, start: event.target.value })} /></label><label className="field"><span>{t('Kết thúc', 'End')}</span><input type="time" value={draft.end} required onChange={(event) => setDraft({ ...draft, end: event.target.value })} /></label></div>
        <div className="calendar-schedule-form__actions"><Button type="button" variant="quiet" onClick={() => setDraft(null)}>{t('Hủy', 'Cancel')}</Button><button className="button button--primary" disabled={saving}>{saving ? t('Đang lưu…', 'Saving…') : draft.schedule ? t('Lưu giờ', 'Save time') : t('Thêm lịch', 'Add schedule')}</button></div>
      </form>}
    </aside>
  </div>;
}
