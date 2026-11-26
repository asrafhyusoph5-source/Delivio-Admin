import React, { useMemo, useState } from 'react';
import type {
  AppServiceConfig,
  AppServiceId,
  AppServicePlacement,
  ServiceLayoutConfig
} from '../../types';
import { DEFAULT_APP_SERVICES, DEFAULT_SERVICE_LAYOUT } from '../../constants';
import {
  GripVertical,
  ArrowUp,
  ArrowDown,
  Smartphone,
  ChevronDown,
  ChevronUp,
  Utensils,
  ShoppingBag,
  Package,
  ShoppingCart,
  Car,
  Plane,
  Landmark,
  Briefcase,
  LayoutGrid,
  CheckCircle2,
  AlertCircle,
  Lock,
  Info,
  MoreHorizontal
} from 'lucide-react';

interface ServicesDesignerTabProps {
  services: AppServiceConfig[];
  onChange: (next: AppServiceConfig[]) => void;
  serviceLayout: ServiceLayoutConfig;
  onServiceLayoutChange: (next: ServiceLayoutConfig) => void;
  loading?: boolean;
  defaultServices?: AppServiceConfig[];
  lastUpdatedAt?: any;
}

export const normalizeServiceLayout = (
  raw?: Partial<ServiceLayoutConfig> | null
): ServiceLayoutConfig => ({
  rows: raw?.rows === 2 ? 2 : 1,
  perRow: raw?.perRow === 5 ? 5 : 4
});

const FIXED_SERVICE_IDS: AppServiceId[] = [
  'food',
  'convenience',
  'parcel',
  'pabili',
  'taxi',
  'flight',
  'loans',
  'jobfair'
];

export const normalizeAppServices = (
  raw?: Partial<AppServiceConfig>[] | null,
  defaults: AppServiceConfig[] = DEFAULT_APP_SERVICES
): AppServiceConfig[] => {
  const defaultMap = new Map<AppServiceId, AppServiceConfig>();
  defaults.forEach((d) => defaultMap.set(d.id, { ...d }));

  const rawMap = new Map<AppServiceId, Partial<AppServiceConfig>>();
  if (Array.isArray(raw)) {
    raw.forEach((item) => {
      if (item && item.id && FIXED_SERVICE_IDS.includes(item.id as AppServiceId)) {
        rawMap.set(item.id as AppServiceId, item);
      }
    });
  }

  const merged: AppServiceConfig[] = FIXED_SERVICE_IDS.map((id) => {
    const def = defaultMap.get(id) || {
      id,
      label: id,
      iconUrl: '',
      visible: true,
      placement: 'more' as AppServicePlacement,
      order: 0
    };
    const r = rawMap.get(id);
    const placement: AppServicePlacement =
      r?.placement === 'home' || r?.placement === 'more' ? r.placement : def.placement;
    return {
      id,
      label: typeof r?.label === 'string' && r.label.trim() ? r.label : def.label,
      iconUrl: typeof r?.iconUrl === 'string' ? r.iconUrl : def.iconUrl,
      visible: r?.visible !== undefined ? Boolean(r.visible) : def.visible,
      placement,
      order: typeof r?.order === 'number' && !Number.isNaN(r.order) ? r.order : def.order
    };
  });

  merged.sort((a, b) => a.order - b.order);
  return merged.map((s, idx) => ({ ...s, order: idx }));
};

const renderFallbackServiceIcon = (id: AppServiceId, className = 'w-5 h-5') => {
  switch (id) {
    case 'food':
      return <Utensils className={className} />;
    case 'convenience':
      return <ShoppingBag className={className} />;
    case 'parcel':
      return <Package className={className} />;
    case 'pabili':
      return <ShoppingCart className={className} />;
    case 'taxi':
      return <Car className={className} />;
    case 'flight':
      return <Plane className={className} />;
    case 'loans':
      return <Landmark className={className} />;
    case 'jobfair':
      return <Briefcase className={className} />;
    default:
      return <LayoutGrid className={className} />;
  }
};

const SERVICE_ACCENTS: Record<AppServiceId, string> = {
  food: 'bg-amber-50 text-amber-600 dark:bg-amber-950/50 dark:text-amber-400',
  convenience: 'bg-emerald-50 text-emerald-600 dark:bg-emerald-950/50 dark:text-emerald-400',
  parcel: 'bg-sky-50 text-sky-600 dark:bg-sky-950/50 dark:text-sky-400',
  pabili: 'bg-orange-50 text-orange-600 dark:bg-orange-950/50 dark:text-orange-400',
  taxi: 'bg-indigo-50 text-indigo-600 dark:bg-indigo-950/50 dark:text-indigo-400',
  flight: 'bg-cyan-50 text-cyan-600 dark:bg-cyan-950/50 dark:text-cyan-400',
  loans: 'bg-purple-50 text-purple-600 dark:bg-purple-950/50 dark:text-purple-400',
  jobfair: 'bg-rose-50 text-rose-600 dark:bg-rose-950/50 dark:text-rose-400'
};

export const ServicesDesignerTab: React.FC<ServicesDesignerTabProps> = ({
  services,
  onChange,
  serviceLayout = DEFAULT_SERVICE_LAYOUT,
  onServiceLayoutChange,
  loading = false
}) => {
  const [draggedId, setDraggedId] = useState<AppServiceId | null>(null);
  const [dragOverId, setDragOverId] = useState<AppServiceId | null>(null);
  const [imageStatuses, setImageStatuses] = useState<Record<string, 'loading' | 'ok' | 'error'>>({});
  const [simulateHasLoanOffer, setSimulateHasLoanOffer] = useState(true);
  const [mobilePreviewOpen, setMobilePreviewOpen] = useState(false);

  const normalizedLayout = useMemo(
    () => normalizeServiceLayout(serviceLayout),
    [serviceLayout]
  );
  // Reserve 1 tile on the Home grid for the "More" button
  const totalHomeTiles = normalizedLayout.rows * normalizedLayout.perRow;
  const maxHomeServices = Math.max(1, totalHomeTiles - 1);

  const orderedServices = useMemo(() => {
    const copy = [...services];
    copy.sort((a, b) => a.order - b.order);
    return copy.map((s, idx) => ({ ...s, order: idx }));
  }, [services]);

  // Compute home row slots (first maxHomeServices visible with placement === 'home')
  const { homeSlotIds, overflowHomeIds } = useMemo(() => {
    const homeVisible = orderedServices.filter((s) => s.visible && s.placement === 'home');
    const firstSlots = new Set(homeVisible.slice(0, maxHomeServices).map((s) => s.id));
    const overflow = new Set(homeVisible.slice(maxHomeServices).map((s) => s.id));
    return { homeSlotIds: firstSlots, overflowHomeIds: overflow };
  }, [orderedServices, maxHomeServices]);

  // Customer App Preview lists (respecting simulateHasLoanOffer & rows × perRow Home cap)
  const previewModel = useMemo(() => {
    const visibleForCustomer = orderedServices.filter((s) => {
      if (!s.visible) return false;
      if (s.id === 'loans' && !simulateHasLoanOffer) return false;
      return true;
    });

    const homeEligible = visibleForCustomer.filter((s) => s.placement === 'home');
    const homeRow = homeEligible.slice(0, maxHomeServices);
    const homeOverflow = homeEligible.slice(maxHomeServices);
    const morePlaced = visibleForCustomer.filter((s) => s.placement === 'more');
    const moreScreen = [...homeOverflow, ...morePlaced];

    return { homeRow, moreScreen };
  }, [orderedServices, simulateHasLoanOffer, maxHomeServices]);

  const updateService = (id: AppServiceId, patch: Partial<AppServiceConfig>) => {
    const next = orderedServices.map((s) => (s.id === id ? { ...s, ...patch } : s));
    onChange(next);
  };

  const handleMoveStep = (id: AppServiceId, direction: -1 | 1) => {
    const idx = orderedServices.findIndex((s) => s.id === id);
    const nextIdx = idx + direction;
    if (idx === -1 || nextIdx < 0 || nextIdx >= orderedServices.length) return;
    const copy = [...orderedServices];
    const [moved] = copy.splice(idx, 1);
    copy.splice(nextIdx, 0, moved);
    onChange(copy.map((s, i) => ({ ...s, order: i })));
  };

  const handleDragStart = (e: React.DragEvent, id: AppServiceId) => {
    setDraggedId(id);
    e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData('text/plain', id);
  };

  const handleDragOver = (e: React.DragEvent, targetId: AppServiceId) => {
    e.preventDefault();
    if (!draggedId || draggedId === targetId) return;
    setDragOverId(targetId);
  };

  const handleDrop = (e: React.DragEvent, targetId: AppServiceId) => {
    e.preventDefault();
    setDragOverId(null);
    if (!draggedId || draggedId === targetId) {
      setDraggedId(null);
      return;
    }
    const fromIdx = orderedServices.findIndex((s) => s.id === draggedId);
    const toIdx = orderedServices.findIndex((s) => s.id === targetId);
    if (fromIdx === -1 || toIdx === -1) {
      setDraggedId(null);
      return;
    }
    const copy = [...orderedServices];
    const [moved] = copy.splice(fromIdx, 1);
    copy.splice(toIdx, 0, moved);
    onChange(copy.map((s, i) => ({ ...s, order: i })));
    setDraggedId(null);
  };

  const renderTileIcon = (svc: AppServiceConfig, sizeClass = 'w-11 h-11') => {
    const key = `${svc.id}:${svc.iconUrl.trim()}`;
    const hasUrl = Boolean(svc.iconUrl.trim());
    const st = hasUrl ? imageStatuses[key] || 'loading' : 'error';

    return (
      <div
        className={`${sizeClass} rounded-2xl border border-gray-200 dark:border-zinc-700 flex items-center justify-center overflow-hidden shrink-0 ${
          hasUrl && st !== 'error'
            ? 'bg-white dark:bg-zinc-900 p-1'
            : SERVICE_ACCENTS[svc.id]
        }`}
      >
        {hasUrl && st !== 'error' ? (
          <img
            src={svc.iconUrl.trim()}
            alt={svc.label}
            referrerPolicy="no-referrer"
            onLoad={() => setImageStatuses((prev) => ({ ...prev, [key]: 'ok' }))}
            onError={() => setImageStatuses((prev) => ({ ...prev, [key]: 'error' }))}
            className="w-full h-full object-contain"
          />
        ) : (
          renderFallbackServiceIcon(svc.id, 'w-5 h-5')
        )}
      </div>
    );
  };

  const renderPhonePreview = () => (
    <div className="mx-auto w-full max-w-[310px] rounded-[2.25rem] border-[6px] border-gray-900 dark:border-zinc-700 bg-white dark:bg-zinc-950 shadow-xl overflow-hidden">
      {/* Top Status Bar */}
      <div className="bg-gray-900 dark:bg-zinc-800 px-5 py-2 flex items-center justify-between text-[10px] font-bold text-white">
        <span className="tabular-nums">9:41</span>
        <div className="w-14 h-3 rounded-full bg-black/70" />
        <span>5G</span>
      </div>

      <div className="p-4 space-y-4">
        {/* Simulation Switch */}
        <div className="rounded-xl bg-gray-50 dark:bg-zinc-900 border border-gray-200 dark:border-zinc-800 p-2.5 flex items-center justify-between gap-2">
          <div className="min-w-0">
            <p className="text-[11px] font-bold text-gray-900 dark:text-white leading-tight">
              Customer has loan offer
            </p>
            <p className="text-[10px] text-gray-500 dark:text-zinc-400">
              {simulateHasLoanOffer
                ? 'Loans tile shown if visible'
                : 'Loans tile auto-hidden for customer'}
            </p>
          </div>
          <label className="inline-flex items-center cursor-pointer shrink-0">
            <input
              type="checkbox"
              checked={simulateHasLoanOffer}
              onChange={(e) => setSimulateHasLoanOffer(e.target.checked)}
              className="sr-only peer"
            />
            <div className="w-8 h-4.5 bg-gray-300 dark:bg-zinc-700 rounded-full peer peer-checked:bg-amber-400 relative transition-colors after:content-[''] after:absolute after:top-0.5 after:left-0.5 after:bg-white after:rounded-full after:h-3.5 after:w-3.5 after:transition-all peer-checked:after:translate-x-3.5" />
          </label>
        </div>

        {/* Home Row Preview */}
        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-extrabold uppercase tracking-wider text-gray-500 dark:text-zinc-400">
              Home ({normalizedLayout.rows} {normalizedLayout.rows === 1 ? 'row' : 'rows'} ×{' '}
              {normalizedLayout.perRow})
            </span>
            <span className="text-[10px] font-semibold text-gray-400 tabular-nums">
              {previewModel.homeRow.length}/{maxHomeServices} + More
            </span>
          </div>
          <div
            className={`p-2.5 rounded-2xl bg-gray-50 dark:bg-zinc-900 border border-gray-200 dark:border-zinc-800 grid ${
              normalizedLayout.perRow === 5 ? 'grid-cols-5 gap-1.5' : 'grid-cols-4 gap-2'
            }`}
          >
            {previewModel.homeRow.map((svc) => (
              <div key={`prev-home-${svc.id}`} className="flex flex-col items-center text-center gap-1 min-w-0">
                {renderTileIcon(svc, normalizedLayout.perRow === 5 ? 'w-9 h-9' : 'w-10 h-10')}
                <span className="text-[10px] font-bold text-gray-800 dark:text-zinc-200 leading-tight line-clamp-1 w-full">
                  {svc.label.trim() || svc.id}
                </span>
              </div>
            ))}
            <div className="flex flex-col items-center text-center gap-1 min-w-0">
              <div
                className={`${
                  normalizedLayout.perRow === 5 ? 'w-9 h-9' : 'w-10 h-10'
                } rounded-2xl border border-gray-200 dark:border-zinc-700 bg-white dark:bg-zinc-800 text-gray-600 dark:text-zinc-300 flex items-center justify-center shrink-0`}
              >
                <MoreHorizontal className="w-4 h-4" />
              </div>
              <span className="text-[10px] font-bold text-gray-600 dark:text-zinc-400 leading-tight">
                More
              </span>
            </div>
          </div>
        </div>

        {/* More Screen Preview */}
        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-extrabold uppercase tracking-wider text-gray-500 dark:text-zinc-400">
              More Screen
            </span>
            <span className="text-[10px] font-semibold text-gray-400 tabular-nums">
              {previewModel.moreScreen.length}{' '}
              {previewModel.moreScreen.length === 1 ? 'service' : 'services'}
            </span>
          </div>
          <div className="p-3 rounded-2xl bg-gray-50 dark:bg-zinc-900 border border-gray-200 dark:border-zinc-800 min-h-[76px]">
            {previewModel.moreScreen.length === 0 ? (
              <div className="py-4 text-center text-[11px] text-gray-400">
                No extra services in More screen
              </div>
            ) : (
              <div
                className={`grid ${
                  normalizedLayout.perRow === 5 ? 'grid-cols-5 gap-1.5' : 'grid-cols-4 gap-2.5'
                }`}
              >
                {previewModel.moreScreen.map((svc) => (
                  <div
                    key={`prev-more-${svc.id}`}
                    className="flex flex-col items-center text-center gap-1 min-w-0"
                  >
                    {renderTileIcon(svc, normalizedLayout.perRow === 5 ? 'w-9 h-9' : 'w-10 h-10')}
                    <span className="text-[10px] font-bold text-gray-800 dark:text-zinc-200 leading-tight line-clamp-1 w-full">
                      {svc.label.trim() || svc.id}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>

      <div className="py-2.5 flex justify-center border-t border-gray-100 dark:border-zinc-900">
        <div className="w-20 h-1 rounded-full bg-gray-300 dark:bg-zinc-700" />
      </div>
    </div>
  );

  if (loading) {
    return (
      <div className="p-12 text-center bg-white dark:bg-zinc-900 border border-gray-200 dark:border-zinc-800 rounded-2xl text-xs text-gray-500">
        Loading customer services...
      </div>
    );
  }

  return (
  <div className="space-y-4 min-w-0">
    {/* Rules Summary Bar */}
    <div className="bg-white dark:bg-zinc-900 border border-gray-200 dark:border-zinc-800 rounded-2xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
      <div className="flex items-start gap-3">
        <div className="w-9 h-9 rounded-xl bg-amber-50 dark:bg-amber-950/40 text-amber-600 dark:text-amber-400 flex items-center justify-center shrink-0">
          <Info className="w-4 h-4" />
        </div>
        <div className="text-xs space-y-0.5">
          <p className="font-extrabold text-gray-900 dark:text-white">
            Fixed 8 Customer Services · Home holds up to {maxHomeServices} service{' '}
            {maxHomeServices === 1 ? 'tile' : 'tiles'} + More
          </p>
          <p className="text-gray-500 dark:text-zinc-400 leading-relaxed">
            Drag rows to reorder. Only the first {maxHomeServices} visible services placed on{' '}
            <span className="font-semibold text-gray-700 dark:text-zinc-200">Home</span> appear in the Home grid ({normalizedLayout.rows} {normalizedLayout.rows === 1 ? 'row' : 'rows'} × {normalizedLayout.perRow} icons per row) — extras overflow to{' '}
            <span className="font-semibold text-gray-700 dark:text-zinc-200">More</span>. Loans stays hidden for any customer without an active loan offer.
          </p>
        </div>
      </div>
      <div className="flex items-center gap-3 text-xs font-semibold text-gray-500 dark:text-zinc-400 tabular-nums shrink-0">
        <span>{homeSlotIds.size}/{maxHomeServices} Home</span>
        <span>·</span>
        <span>{orderedServices.filter((s) => s.visible).length}/8 Shown</span>
      </div>
    </div>

    {/* Mobile Collapsible Preview */}
    <div className="lg:hidden bg-white dark:bg-zinc-900 border border-gray-200 dark:border-zinc-800 rounded-2xl overflow-hidden">
      <button
        type="button"
        onClick={() => setMobilePreviewOpen((prev) => !prev)}
        className="w-full px-4 py-3 flex items-center justify-between text-xs font-extrabold text-gray-900 dark:text-white"
      >
        <span className="flex items-center gap-2">
          <Smartphone className="w-4 h-4 text-amber-500 shrink-0" />
          <span>Customer App Home & More Preview</span>
        </span>
        {mobilePreviewOpen ? (
          <ChevronUp className="w-4 h-4 text-gray-400" />
        ) : (
          <ChevronDown className="w-4 h-4 text-gray-400" />
        )}
      </button>
      {mobilePreviewOpen && (
        <div className="p-4 pt-2 border-t border-gray-100 dark:border-zinc-800 bg-gray-50 dark:bg-zinc-950/60">
          {renderPhonePreview()}
        </div>
      )}
    </div>

    {/* Main Split Grid */}
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start min-w-0">
      {/* Left: Home service layout card + Fixed 8 Service Rows */}
      <div className="lg:col-span-8 space-y-4 min-w-0">
        {/* Home service layout Card */}
        <div className="bg-white dark:bg-zinc-900 border border-gray-200 dark:border-zinc-800 rounded-2xl p-4 sm:p-5 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-3 border-b border-gray-100 dark:border-zinc-800">
            <div className="flex items-center gap-2.5">
              <div className="w-8 h-8 rounded-xl bg-amber-50 dark:bg-amber-950/40 text-amber-600 dark:text-amber-400 flex items-center justify-center shrink-0">
                <LayoutGrid className="w-4 h-4" />
              </div>
              <div>
                <h3 className="text-sm font-extrabold text-gray-900 dark:text-white">
                  Home service layout
                </h3>
                <p className="text-[11px] text-gray-500 dark:text-zinc-400">
                  Controls how service icons appear on the customer home screen (defaults to 1 row if unset).
                </p>
              </div>
            </div>
            <span className="text-[11px] font-mono text-gray-400 dark:text-zinc-500 shrink-0">
              settings/appDesigner.serviceLayout
            </span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            {/* Rows segmented control */}
            <div className="space-y-1.5">
              <label className="block text-xs font-bold text-gray-700 dark:text-zinc-300">
                Rows
              </label>
              <div
                className="grid grid-cols-2 p-1 rounded-xl bg-gray-100 dark:bg-zinc-800 border border-gray-200 dark:border-zinc-700 gap-1"
                role="group"
                aria-label="Rows"
              >
                {([1, 2] as const).map((r) => {
                  const active = normalizedLayout.rows === r;
                  return (
                    <button
                      key={r}
                      type="button"
                      onClick={() => onServiceLayoutChange({ ...normalizedLayout, rows: r })}
                      className={`py-2 px-3 rounded-lg text-xs font-bold transition-all ${
                        active
                          ? 'bg-white dark:bg-zinc-900 text-gray-900 dark:text-white shadow-2xs ring-1 ring-amber-400/60'
                          : 'text-gray-500 dark:text-zinc-400 hover:text-gray-800 dark:hover:text-zinc-200'
                      }`}
                    >
                      {r === 1 ? '1 row' : '2 rows'}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Icons per row segmented control */}
            <div className="space-y-1.5">
              <label className="block text-xs font-bold text-gray-700 dark:text-zinc-300">
                Icons per row
              </label>
              <div
                className="grid grid-cols-2 p-1 rounded-xl bg-gray-100 dark:bg-zinc-800 border border-gray-200 dark:border-zinc-700 gap-1"
                role="group"
                aria-label="Icons per row"
              >
                {([4, 5] as const).map((p) => {
                  const active = normalizedLayout.perRow === p;
                  return (
                    <button
                      key={p}
                      type="button"
                      onClick={() => onServiceLayoutChange({ ...normalizedLayout, perRow: p })}
                      aria-label={`${p} icons per row`}
                      className={`py-2 px-3 rounded-lg text-xs font-bold tabular-nums transition-all ${
                        active
                          ? 'bg-white dark:bg-zinc-900 text-gray-900 dark:text-white shadow-2xs ring-1 ring-amber-400/60'
                          : 'text-gray-500 dark:text-zinc-400 hover:text-gray-800 dark:hover:text-zinc-200'
                      }`}
                    >
                      {p}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
        </div>

        <div className="bg-white dark:bg-zinc-900 border border-gray-200 dark:border-zinc-800 rounded-2xl overflow-hidden min-w-0">
          <div className="px-4 py-2.5 border-b border-gray-100 dark:border-zinc-800 flex items-center justify-between text-[11px] font-semibold text-gray-500 dark:text-zinc-400">
            <span className="flex items-center gap-1.5">
              <Lock className="w-3.5 h-3.5 text-gray-400" />
              <span>8 fixed platform services (cannot add or remove)</span>
            </span>
            <span className="hidden sm:inline">Stored at settings/appDesigner.services</span>
          </div>

        <div className="divide-y divide-gray-100 dark:divide-zinc-800">
          {orderedServices.map((svc, idx) => {
            const urlKey = `${svc.id}:${svc.iconUrl.trim()}`;
            const hasUrl = Boolean(svc.iconUrl.trim());
            const imgStatus = hasUrl ? imageStatuses[urlKey] || 'loading' : 'none';
            const isOverflow = overflowHomeIds.has(svc.id);

            return (
              <div
                key={svc.id}
                draggable={!loading}
                onDragStart={(e) => handleDragStart(e, svc.id)}
                onDragOver={(e) => handleDragOver(e, svc.id)}
                onDragLeave={() => {
                  if (dragOverId === svc.id) setDragOverId(null);
                }}
                onDrop={(e) => handleDrop(e, svc.id)}
                onDragEnd={() => {
                  setDraggedId(null);
                  setDragOverId(null);
                }}
                className={`p-3.5 sm:p-4 transition-colors ${
                  dragOverId === svc.id
                    ? 'bg-amber-50/80 dark:bg-amber-950/30'
                    : !svc.visible
                    ? 'bg-gray-50/60 dark:bg-zinc-950/50 opacity-80'
                    : 'hover:bg-gray-50/50 dark:hover:bg-zinc-800/30'
                } ${draggedId === svc.id ? 'opacity-50' : ''}`}
              >
                <div className="flex flex-col gap-3">
                  {/* Top Row: Reorder + Icon + Label + Where + Show Toggle */}
                  <div className="flex flex-wrap items-center gap-3 min-w-0">
                    {/* Drag & Arrow Controls */}
                    <div className="flex items-center gap-1 shrink-0">
                      <div
                        className="p-1 rounded-md text-gray-400 hover:text-gray-700 dark:hover:text-zinc-200 cursor-grab active:cursor-grabbing"
                        title="Drag to reorder"
                      >
                        <GripVertical className="w-4 h-4" />
                      </div>
                      <div className="flex flex-col">
                        <button
                          type="button"
                          onClick={() => handleMoveStep(svc.id, -1)}
                          disabled={idx === 0}
                          className="p-0.5 text-gray-400 hover:text-gray-700 dark:hover:text-zinc-200 disabled:opacity-25"
                          title="Move up"
                        >
                          <ArrowUp className="w-3 h-3" />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleMoveStep(svc.id, 1)}
                          disabled={idx === orderedServices.length - 1}
                          className="p-0.5 text-gray-400 hover:text-gray-700 dark:hover:text-zinc-200 disabled:opacity-25"
                          title="Move down"
                        >
                          <ArrowDown className="w-3 h-3" />
                        </button>
                      </div>
                    </div>

                    {/* Icon Preview */}
                    {renderTileIcon(svc, 'w-11 h-11')}

                    {/* Display Name + ID */}
                    <div className="flex-1 min-w-[160px] space-y-1">
                      <div className="flex items-center gap-2">
                        <input
                          type="text"
                          value={svc.label}
                          onChange={(e) => updateService(svc.id, { label: e.target.value })}
                          placeholder={svc.id}
                          aria-label={`Display name for ${svc.id}`}
                          className="w-full max-w-[220px] px-2.5 py-1.5 rounded-lg border border-gray-200 dark:border-zinc-700 bg-white dark:bg-zinc-800 text-xs font-bold text-gray-900 dark:text-white focus:border-amber-400 focus:outline-none"
                        />
                        <span className="text-[11px] font-mono text-gray-400 dark:text-zinc-500 shrink-0">
                          {svc.id}
                        </span>
                      </div>
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px]">
                        {svc.id === 'loans' && (
                          <span className="font-semibold text-purple-600 dark:text-purple-400">
                            Offer-gated · shown only if customer has an active loan offer
                          </span>
                        )}
                        {isOverflow && (
                          <span className="font-semibold text-amber-700 dark:text-amber-400">
                            Overflow · moves to More screen (Home holds first {maxHomeServices})
                          </span>
                        )}
                      </div>
                    </div>

                    {/* Placement & Show Controls */}
                    <div className="flex items-center gap-3 ml-auto shrink-0">
                      {/* Where segmented selector */}
                      <div
                        className="inline-flex items-center p-0.5 rounded-xl bg-gray-100 dark:bg-zinc-800 border border-gray-200 dark:border-zinc-700"
                        role="group"
                        aria-label={`Placement for ${svc.label}`}
                      >
                        <button
                          type="button"
                          onClick={() => updateService(svc.id, { placement: 'home' })}
                          className={`px-2.5 py-1 rounded-lg text-[11px] font-bold transition-colors ${
                            svc.placement === 'home'
                              ? 'bg-white dark:bg-zinc-900 text-gray-900 dark:text-white shadow-2xs'
                              : 'text-gray-500 dark:text-zinc-400 hover:text-gray-800 dark:hover:text-zinc-200'
                          }`}
                        >
                          Home row
                        </button>
                        <button
                          type="button"
                          onClick={() => updateService(svc.id, { placement: 'more' })}
                          className={`px-2.5 py-1 rounded-lg text-[11px] font-bold transition-colors ${
                            svc.placement === 'more'
                              ? 'bg-white dark:bg-zinc-900 text-gray-900 dark:text-white shadow-2xs'
                              : 'text-gray-500 dark:text-zinc-400 hover:text-gray-800 dark:hover:text-zinc-200'
                          }`}
                        >
                          More
                        </button>
                      </div>

                      {/* Visible Switch */}
                      <label className="inline-flex items-center gap-2 cursor-pointer select-none">
                        <span className="text-[11px] font-semibold text-gray-600 dark:text-zinc-400 w-10 text-right">
                          {svc.visible ? 'Shown' : 'Hidden'}
                        </span>
                        <input
                          type="checkbox"
                          checked={svc.visible}
                          onChange={(e) => updateService(svc.id, { visible: e.target.checked })}
                          className="sr-only peer"
                        />
                        <div className="w-9 h-5 bg-gray-300 dark:bg-zinc-700 rounded-full peer peer-checked:bg-emerald-500 relative transition-colors after:content-[''] after:absolute after:top-0.5 after:left-0.5 after:bg-white after:rounded-full after:h-4 after:w-4 after:transition-all peer-checked:after:translate-x-4" />
                      </label>
                    </div>
                  </div>

                  {/* Second Line: Icon Image URL */}
                  <div className="sm:pl-14 flex flex-col sm:flex-row sm:items-center gap-2">
                    <span className="text-[11px] font-semibold text-gray-500 dark:text-zinc-400 shrink-0">
                      Icon URL
                    </span>
                    <div className="relative flex-1 min-w-0">
                      <input
                        type="url"
                        value={svc.iconUrl}
                        onChange={(e) => updateService(svc.id, { iconUrl: e.target.value })}
                        placeholder="https://... (leave blank for built-in icon)"
                        aria-label={`Icon URL for ${svc.label}`}
                        className="w-full px-3 py-1.5 rounded-lg border border-gray-200 dark:border-zinc-700 bg-gray-50/70 dark:bg-zinc-950/60 text-xs font-mono text-gray-800 dark:text-zinc-200 focus:bg-white dark:focus:bg-zinc-800 focus:border-amber-400 focus:outline-none"
                      />
                    </div>
                    <div className="text-[11px] font-semibold shrink-0 flex items-center gap-1">
                      {!hasUrl ? (
                        <span className="text-gray-400">Using built-in icon</span>
                      ) : imgStatus === 'ok' ? (
                        <span className="inline-flex items-center gap-1 text-emerald-600 dark:text-emerald-400">
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          <span>Loaded</span>
                        </span>
                      ) : imgStatus === 'error' ? (
                        <span className="inline-flex items-center gap-1 text-red-600 dark:text-red-400">
                          <AlertCircle className="w-3.5 h-3.5" />
                          <span>Invalid URL (fallback icon used)</span>
                        </span>
                      ) : (
                        <span className="text-gray-400">Checking...</span>
                      )}
                    </div>
                  </div>
                </div>
              </div>
            );
          })}
          </div>
        </div>
      </div>

      {/* Right: Sticky Phone Preview */}
      <div className="hidden lg:block lg:col-span-4 lg:sticky lg:top-36 space-y-2.5">
        <div className="flex items-center justify-between px-1">
          <span className="text-xs font-extrabold uppercase tracking-wider text-gray-500 dark:text-zinc-400 flex items-center gap-1.5">
            <Smartphone className="w-3.5 h-3.5 text-amber-500" />
            <span>Home & More Preview</span>
          </span>
          <span className="text-[11px] text-gray-400 tabular-nums">
            {normalizedLayout.rows}×{normalizedLayout.perRow} ({maxHomeServices} + More)
          </span>
        </div>
        {renderPhonePreview()}
      </div>
    </div>
  </div>
);
};
