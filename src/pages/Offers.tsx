import React, { useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Gift, Trophy, Award, CalendarClock, ShieldAlert } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useBadgeCounts } from '../context/BadgeCountsContext';
import { Quests } from './Quests';
import { TiersCoins } from './TiersCoins';
import { ScheduleSessions } from './ScheduleSessions';

type OffersTab = 'quests' | 'tiers' | 'schedule';

export const Offers: React.FC = () => {
  const { adminProfile, isFullAdmin } = useAuth();
  const { pendingTierEventsCount, pendingSessionClaimsCount } = useBadgeCounts();
  const [searchParams, setSearchParams] = useSearchParams();

  const role =
    adminProfile?.adminRole || (adminProfile?.role === 'admin' ? 'admin' : 'support');
  const hasFullAdminAccess = isFullAdmin || role === 'admin';

  // Same per-tab permissions as the previous standalone routes (admin-only)
  const tabConfigs = useMemo(
    () => [
      {
        id: 'quests' as const,
        label: 'Quests',
        icon: Trophy,
        allowed: hasFullAdminAccess,
        badge: undefined as number | undefined,
        badgeColor: 'bg-amber-500'
      },
      {
        id: 'tiers' as const,
        label: 'Tiers and Coins',
        icon: Award,
        allowed: hasFullAdminAccess,
        badge: pendingTierEventsCount > 0 ? pendingTierEventsCount : undefined,
        badgeColor: 'bg-amber-500'
      },
      {
        id: 'schedule' as const,
        label: 'Schedule Sessions',
        icon: CalendarClock,
        allowed: hasFullAdminAccess,
        badge: pendingSessionClaimsCount > 0 ? pendingSessionClaimsCount : undefined,
        badgeColor: 'bg-amber-500'
      }
    ],
    [hasFullAdminAccess, pendingTierEventsCount, pendingSessionClaimsCount]
  );

  const allowedTabs = useMemo(
    () => tabConfigs.filter((t) => t.allowed),
    [tabConfigs]
  );

  const paramTab = searchParams.get('tab') as OffersTab | null;
  const resolvedDefaultTab: OffersTab =
    paramTab && allowedTabs.some((t) => t.id === paramTab)
      ? paramTab
      : allowedTabs[0]?.id || 'quests';

  const [activeTab, setActiveTab] = useState<OffersTab>(resolvedDefaultTab);

  useEffect(() => {
    const nextParam = searchParams.get('tab') as OffersTab | null;
    if (nextParam && allowedTabs.some((t) => t.id === nextParam) && nextParam !== activeTab) {
      setActiveTab(nextParam);
    }
  }, [searchParams, allowedTabs, activeTab]);

  const handleSelectTab = (tabId: OffersTab) => {
    setActiveTab(tabId);
    if (tabId === 'quests') {
      setSearchParams({}, { replace: true });
    } else {
      setSearchParams({ tab: tabId }, { replace: true });
    }
  };

  if (allowedTabs.length === 0) {
    return (
      <div className="p-12 bg-white dark:bg-zinc-900 border border-gray-200 dark:border-zinc-800 rounded-2xl text-center space-y-2">
        <ShieldAlert className="w-8 h-8 text-amber-500 mx-auto" />
        <h2 className="text-base font-extrabold text-gray-900 dark:text-white">
          Restricted Section
        </h2>
        <p className="text-xs text-gray-500 dark:text-zinc-400">
          Your role does not have permission to access Offers tabs.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-5 min-w-0 max-w-full">
      {/* Unified Offers Header & Tab Bar */}
      <div className="bg-white dark:bg-zinc-900 border border-gray-200 dark:border-zinc-800 rounded-2xl p-4 sm:p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h1 className="text-xl sm:text-2xl font-extrabold text-gray-900 dark:text-white tracking-tight flex items-center gap-2.5">
              <Gift className="w-6 h-6 text-amber-500 shrink-0" />
              <span>Offers</span>
            </h1>
            <p className="text-xs text-gray-500 dark:text-zinc-400 mt-0.5">
              Manage driver quests, loyalty tiers and coins, and scheduled shift sessions.
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 pt-3 border-t border-gray-100 dark:border-zinc-800">
          {allowedTabs.map((tab) => {
            const Icon = tab.icon;
            const isActive = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => handleSelectTab(tab.id)}
                className={`px-4 py-2 rounded-xl text-xs font-bold flex items-center gap-2 transition-colors ${
                  isActive
                    ? 'bg-gray-900 text-white dark:bg-amber-400 dark:text-black shadow-xs'
                    : 'bg-gray-100 dark:bg-zinc-800 text-gray-600 dark:text-zinc-300 hover:bg-gray-200 dark:hover:bg-zinc-700'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                <span>{tab.label}</span>
                {tab.badge !== undefined && (
                  <span
                    className={`px-1.5 py-0.5 rounded-full text-[10px] font-extrabold text-white tabular-nums ${tab.badgeColor}`}
                  >
                    {tab.badge}
                  </span>
                )}
              </button>
            );
          })}
        </div>
      </div>

      {/* Tab Content (existing pages rendered unchanged) */}
      {activeTab === 'quests' && <Quests />}
      {activeTab === 'tiers' && <TiersCoins />}
      {activeTab === 'schedule' && <ScheduleSessions />}
    </div>
  );
};
