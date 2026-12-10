import { useCallback, useEffect, useMemo, useState } from 'react';
import { Button } from '../../components/ui/Button';
import { Modal } from '../../components/ui/Modal';
import { useI18n } from '../../lib/i18n';
import type { Action, Goal, Milestone, Project, Schedule, Workspace } from '../../types/domain';
import { DEFAULT_PLACED_WIDGETS, WIDGET_REGISTRY } from './builtin-widgets';
import type { PlacedWidget, WidgetCategory, WidgetContext } from './widget-types';
import './widgets.css';

interface WidgetsHubProps {
  workspace: Workspace | null;
  goals: Goal[];
  projects: Project[];
  milestones: Milestone[];
  actions: Action[];
  schedules: Schedule[];
  onQuickAddAction: (title: string) => Promise<void>;
  onToggleActionDone: (action: Action) => Promise<void>;
  onRecordFocusExecution: (actionId: string, minutes: number, note: string) => Promise<void>;
}

export function WidgetsHub({
  workspace,
  goals,
  projects,
  milestones,
  actions,
  schedules,
  onQuickAddAction,
  onToggleActionDone,
  onRecordFocusExecution,
}: WidgetsHubProps) {
  const { lang, t } = useI18n();
  const storageKey = `flow-up.widgets.layout.${workspace?.id ?? 'default'}`;

  const [placed, setPlaced] = useState<PlacedWidget[]>(() => {
    try {
      const raw = localStorage.getItem(storageKey);
      if (raw) {
        const parsed = JSON.parse(raw) as PlacedWidget[];
        if (Array.isArray(parsed) && parsed.length > 0) return parsed;
      }
    } catch {
      /* ignore */
    }
    return DEFAULT_PLACED_WIDGETS;
  });

  const [galleryOpen, setGalleryOpen] = useState(false);
  const [categoryFilter, setCategoryFilter] = useState<'all' | WidgetCategory>('all');

  useEffect(() => {
    try {
      localStorage.setItem(storageKey, JSON.stringify(placed));
    } catch {
      /* ignore */
    }
  }, [placed, storageKey]);

  const readWidgetData = useCallback(
    <T,>(widgetId: string, fallback: T): T => {
      try {
        const raw = localStorage.getItem(`flow-up.widget.data.${workspace?.id ?? 'default'}.${widgetId}`);
        return raw ? (JSON.parse(raw) as T) : fallback;
      } catch {
        return fallback;
      }
    },
    [workspace?.id],
  );

  const writeWidgetData = useCallback(
    <T,>(widgetId: string, value: T): void => {
      try {
        localStorage.setItem(
          `flow-up.widget.data.${workspace?.id ?? 'default'}.${widgetId}`,
          JSON.stringify(value),
        );
      } catch {
        /* ignore */
      }
    },
    [workspace?.id],
  );

  const ctx: WidgetContext = useMemo(
    () => ({
      workspace,
      goals,
      projects,
      milestones,
      actions,
      schedules,
      onQuickAddAction,
      onToggleActionDone,
      onRecordFocusExecution,
      readWidgetData,
      writeWidgetData,
    }),
    [
      workspace,
      goals,
      projects,
      milestones,
      actions,
      schedules,
      onQuickAddAction,
      onToggleActionDone,
      onRecordFocusExecution,
      readWidgetData,
      writeWidgetData,
    ],
  );

  const registryMap = useMemo(() => new Map(WIDGET_REGISTRY.map((w) => [w.id, w])), []);
  const placedIds = new Set(placed.map((p) => p.widgetId));

  function addWidget(widgetId: string) {
    const def = registryMap.get(widgetId);
    if (!def || placedIds.has(widgetId)) return;
    setPlaced((prev) => [...prev, { widgetId, size: def.defaultSize }]);
  }

  function removeWidget(widgetId: string) {
    setPlaced((prev) => prev.filter((item) => item.widgetId !== widgetId));
  }

  function moveWidget(index: number, delta: -1 | 1) {
    setPlaced((prev) => {
      const target = index + delta;
      if (target < 0 || target >= prev.length) return prev;
      const next = [...prev];
      const [moved] = next.splice(index, 1);
      next.splice(target, 0, moved);
      return next;
    });
  }

  function toggleSize(widgetId: string) {
    setPlaced((prev) =>
      prev.map((item) =>
        item.widgetId === widgetId
          ? { ...item, size: item.size === 'wide' ? 'normal' : 'wide' }
          : item,
      ),
    );
  }

  const categories: Array<{ id: 'all' | WidgetCategory; label: string }> = [
    { id: 'all', label: t('Tất cả', 'All') },
    { id: 'focus', label: t('Tập trung', 'Focus') },
    { id: 'analytics', label: t('Biểu đồ & Tải', 'Charts & Load') },
    { id: 'planning', label: t('Chiến lược', 'Planning') },
    { id: 'tools', label: t('Công cụ & Thói quen', 'Tools & Habits') },
  ];

  const catalogItems = WIDGET_REGISTRY.filter(
    (w) => categoryFilter === 'all' || w.category === categoryFilter,
  );

  return (
    <div className="widgets-hub">
      <div className="widgets-toolbar">
        <div>
          <span className="muted" style={{ fontSize: 12 }}>
            {t(
              `Đang bật ${placed.length} / ${WIDGET_REGISTRY.length} widget · Kiến trúc Registry mở sẵn sàng cài thêm tiện ích mới`,
              `${placed.length} / ${WIDGET_REGISTRY.length} widgets active · Open plugin registry ready for future modules`,
            )}
          </span>
        </div>
        <div className="heading-actions">
          <Button type="button" onClick={() => setGalleryOpen(true)}>
            ＋ {t('Mở Kho Widget', 'Widget Catalog')}
          </Button>
          <Button
            type="button"
            variant="secondary"
            onClick={() => setPlaced(DEFAULT_PLACED_WIDGETS)}
          >
            {t('Khôi phục mặc định', 'Reset layout')}
          </Button>
        </div>
      </div>

      {placed.length === 0 ? (
        <section className="panel empty-state">
          <span className="empty-state__icon">⊞</span>
          <h3>{t('Bảng Widget đang trống', 'Your Widget board is empty')}</h3>
          <p>
            {t(
              'Mở Kho Widget để thêm Pomodoro, Ma trận ưu tiên, Bộ đo tải chống kiệt sức hoặc Máy tính tốc độ mục tiêu.',
              'Open the Widget Catalog to add Pomodoro, Eisenhower Matrix, Burnout Meter, or Pace Calculator.',
            )}
          </p>
          <Button type="button" onClick={() => setGalleryOpen(true)}>
            ＋ {t('Thêm Widget đầu tiên', 'Add your first widget')}
          </Button>
        </section>
      ) : (
        <div className="widgets-grid">
          {placed.map((item, idx) => {
            const def = registryMap.get(item.widgetId);
            if (!def) return null;
            const WidgetComp = def.component;
            return (
              <article
                key={item.widgetId}
                className={`widget-card ${item.size === 'wide' ? 'widget-card--wide' : ''}`}
              >
                <header className="widget-card__head">
                  <div className="widget-card__title">
                    <span className="widget-card__icon">{def.icon}</span>
                    <div>
                      <strong>{lang === 'vi' ? def.titleVi : def.titleEn}</strong>
                      <small>{lang === 'vi' ? def.descVi : def.descEn}</small>
                    </div>
                  </div>
                  <div className="widget-card__controls">
                    <button
                      type="button"
                      className="widget-ctrl-btn"
                      disabled={idx === 0}
                      title={t('Đưa lên trước', 'Move earlier')}
                      onClick={() => moveWidget(idx, -1)}
                    >
                      ←
                    </button>
                    <button
                      type="button"
                      className="widget-ctrl-btn"
                      disabled={idx === placed.length - 1}
                      title={t('Đưa ra sau', 'Move later')}
                      onClick={() => moveWidget(idx, 1)}
                    >
                      →
                    </button>
                    <button
                      type="button"
                      className="widget-ctrl-btn"
                      title={t('Đổi chiều rộng', 'Toggle width')}
                      onClick={() => toggleSize(item.widgetId)}
                    >
                      ↔
                    </button>
                    <button
                      type="button"
                      className="widget-ctrl-btn"
                      title={t('Gỡ khỏi bảng', 'Remove widget')}
                      onClick={() => removeWidget(item.widgetId)}
                    >
                      ×
                    </button>
                  </div>
                </header>
                <WidgetComp ctx={ctx} />
              </article>
            );
          })}
        </div>
      )}

      {galleryOpen && (
        <Modal
          title={t('Kho Widget & Công cụ FLOW-UP', 'FLOW-UP Widget Catalog')}
          onClose={() => setGalleryOpen(false)}
        >
          <div className="widget-gallery">
            <div className="widget-gallery__filters">
              {categories.map((cat) => (
                <button
                  key={cat.id}
                  type="button"
                  className={`w-chip ${categoryFilter === cat.id ? 'w-chip--active' : ''}`}
                  onClick={() => setCategoryFilter(cat.id)}
                >
                  {cat.label}
                </button>
              ))}
            </div>
            <div className="widget-gallery__list">
              {catalogItems.map((w) => {
                const active = placedIds.has(w.id);
                return (
                  <div key={w.id} className="widget-gallery__item">
                    <div style={{ display: 'flex', gap: 10, alignItems: 'center' }}>
                      <span className="widget-card__icon">{w.icon}</span>
                      <div>
                        <strong>{lang === 'vi' ? w.titleVi : w.titleEn}</strong>
                        <p>{lang === 'vi' ? w.descVi : w.descEn}</p>
                      </div>
                    </div>
                    {active ? (
                      <Button type="button" variant="secondary" onClick={() => removeWidget(w.id)}>
                        {t('Gỡ bỏ', 'Remove')}
                      </Button>
                    ) : (
                      <Button type="button" onClick={() => addWidget(w.id)}>
                        ＋ {t('Thêm', 'Add')}
                      </Button>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        </Modal>
      )}
    </div>
  );
}
