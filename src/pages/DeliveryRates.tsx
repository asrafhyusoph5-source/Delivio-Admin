import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import L from 'leaflet';
import {
  db,
  collection,
  doc,
  getDoc,
  getDocs,
  setDoc,
  updateDoc
} from '../firebase';
import { useCity } from '../context/CityContext';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import { logAuditEvent } from '../utils/audit';
import { nowTs } from '../utils/date';
import {
  DEFAULT_COMMISSION_SETTINGS,
  DEFAULT_DISPATCH_SETTINGS,
  VEHICLE_TYPES,
  type VehicleType
} from '../constants';
import type {
  City,
  CommissionSettings,
  DeliveryOptionType,
  DispatchSettings,
  PlatformVatConfig
} from '../types';
import {
  buildLegacyToV2Migration,
  countEmptyDraftFields,
  createEmptyServicesDraft,
  DEFAULT_SCHEMA2_SERVICES,
  parseDocToDraftServices,
  resolveDraftToSchema2Services,
  servicesToDraft,
  simulatePricingV2,
  type DeliveryRatesV2ServicesDraft,
  type MigrationPreviewRow,
  type NullableNum,
  type ParcelSubVehicle,
  type ParcelVehicleRatesV2Draft,
  type Schema2ServiceKey,
  type ServiceRatesV2Draft,
  type TaxiVehicleRatesV2Draft
} from '../utils/pricingV2';
import {
  AlertTriangle,
  ArrowRight,
  Bike,
  Calculator,
  Car,
  Check,
  CheckCircle2,
  Coins,
  Edit,
  Loader2,
  MapPin,
  Package,
  Percent,
  Plus,
  Power,
  RefreshCw,
  Save,
  ShieldAlert,
  ShoppingBag,
  Sparkles,
  Store,
  Truck,
  Utensils,
  Wallet,
  Zap
} from 'lucide-react';
import { ConfirmationModal } from '../components/common/ConfirmationModal';

type MainTab = 'delivery' | 'commission' | 'simulator';

const SERVICE_META: {
  key: Schema2ServiceKey;
  label: string;
  subtitle: string;
  pickupTitle: string;
  serviceFeeWho: string;
  serviceFeePercentHint: string;
  supportsFreeDelivery: boolean;
  icon: React.ComponentType<{ className?: string }>;
}[] = [
  {
    key: 'food',
    label: 'Delivio Food',
    subtitle: 'Restaurant food & meal ordering',
    pickupTitle: 'Pick Up Fee Merchant (rider to the shop, paid by the platform)',
    serviceFeeWho: 'charged to the customer',
    serviceFeePercentHint: '% of (items subtotal + delivery fee)',
    supportsFreeDelivery: true,
    icon: Utensils
  },
  {
    key: 'convenience',
    label: 'Delivio Mart',
    subtitle: 'Convenience store & grocery delivery',
    pickupTitle: 'Pick Up Fee Merchant (rider to the shop, paid by the platform)',
    serviceFeeWho: 'charged to the customer',
    serviceFeePercentHint: '% of (items subtotal + delivery fee)',
    supportsFreeDelivery: true,
    icon: ShoppingBag
  },
  {
    key: 'parcel',
    label: 'Delivio Parcel',
    subtitle: 'Courier pickup & drop-off by Motorcycle or Sedan',
    pickupTitle: 'Pick Up Fee Customer (rider to the customer, paid by the platform)',
    serviceFeeWho: 'charged to the customer',
    serviceFeePercentHint: '% of delivery fee',
    supportsFreeDelivery: false,
    icon: Package
  },
  {
    key: 'pabili',
    label: 'Delivio Pabili',
    subtitle: 'Custom store buying & errand assistance',
    pickupTitle: 'Pick Up Fee Merchant (rider to the shop, paid by the platform)',
    serviceFeeWho: 'charged to the customer',
    serviceFeePercentHint: '% of (items subtotal + delivery fee)',
    supportsFreeDelivery: true,
    icon: Bike
  },
  {
    key: 'instant',
    label: 'Delivio Instant',
    subtitle: 'Merchant-requested point-to-point rider dispatch',
    pickupTitle: 'Pick Up Fee Merchant (rider to the shop, paid by the platform)',
    serviceFeeWho: 'charged to the merchant',
    serviceFeePercentHint: '% of delivery fee',
    supportsFreeDelivery: false,
    icon: Zap
  },
  {
    key: 'taxi',
    label: 'Delivio Taxi',
    subtitle: 'Passenger ride-hailing per vehicle type',
    pickupTitle: 'Pick Up Fee Customer (rider to the customer, paid by the platform)',
    serviceFeeWho: 'charged to the customer',
    serviceFeePercentHint: '% of delivery fee',
    supportsFreeDelivery: false,
    icon: Car
  }
];

interface CityMigrationPlan {
  cityId: string;
  cityName: string;
  alreadySchema2: boolean;
  currentVersion: number;
  selected: boolean;
  rows: MigrationPreviewRow[];
  migratedServices: ReturnType<typeof buildLegacyToV2Migration>['migratedServices'];
}

interface RateNumberFieldProps {
  label: string;
  value: NullableNum;
  defaultValue: number;
  defaultText: string;
  step?: string;
  min?: string;
  unitPrefix?: string;
  unitSuffix?: string;
  onChange: (val: NullableNum) => void;
}

const RateNumberField: React.FC<RateNumberFieldProps> = ({
  label,
  value,
  defaultValue,
  defaultText,
  step = '1',
  min = '0',
  unitPrefix,
  unitSuffix,
  onChange
}) => {
  const isEmpty = value === null || value === undefined;
  return (
    <div className="min-w-0">
      <div className="flex items-center justify-between gap-1.5 mb-1 flex-wrap">
        <label className="text-[11px] font-bold text-gray-700 dark:text-zinc-300 truncate">
          {label}
        </label>
        {isEmpty && (
          <span className="px-1.5 py-0.5 rounded bg-amber-100 text-amber-800 dark:bg-amber-950/70 dark:text-amber-300 border border-amber-300 dark:border-amber-800 text-[9px] font-extrabold uppercase tracking-wide shrink-0">
            not set
          </span>
        )}
      </div>
      <div className="relative flex items-center">
        {unitPrefix && (
          <span className="absolute left-2.5 text-xs font-bold text-gray-400 pointer-events-none">
            {unitPrefix}
          </span>
        )}
        <input
          type="number"
          min={min}
          step={step}
          value={isEmpty ? '' : value}
          placeholder={String(defaultValue)}
          onChange={(e) => {
            const raw = e.target.value;
            if (raw === '') {
              onChange(null);
            } else {
              const num = Number(raw);
              if (Number.isFinite(num)) {
                onChange(Math.max(0, num));
              }
            }
          }}
          className={`w-full py-2 rounded-xl border text-xs font-bold bg-white dark:bg-zinc-800 text-gray-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-amber-400 ${
            unitPrefix ? 'pl-6' : 'pl-3'
          } ${unitSuffix ? 'pr-8' : 'pr-3'} ${
            isEmpty
              ? 'border-amber-300 dark:border-amber-700/80 bg-amber-50/40 dark:bg-amber-950/10'
              : 'border-gray-300 dark:border-zinc-700'
          }`}
        />
        {unitSuffix && (
          <span className="absolute right-2.5 text-[11px] font-bold text-gray-400 pointer-events-none">
            {unitSuffix}
          </span>
        )}
      </div>
      <span className="text-[10px] text-gray-400 dark:text-zinc-500 mt-1 block">
        Default: {defaultText}
      </span>
    </div>
  );
};

export const DeliveryRates: React.FC = () => {
  const { cities, refreshCities } = useCity();
  const { adminProfile } = useAuth();
  const { showSuccess, showError } = useToast();
  const [searchParams] = useSearchParams();

  // Active city & rate doc state
  const [activeCityId, setActiveCityId] = useState<string>('');
  const [loadingRates, setLoadingRates] = useState(false);
  const [ratesIsSchema2, setRatesIsSchema2] = useState(false);
  const [ratesVersion, setRatesVersion] = useState(0);
  const [ratesDraft, setRatesDraft] = useState<DeliveryRatesV2ServicesDraft>(() =>
    createEmptyServicesDraft()
  );
  const [savedRatesSnapshot, setSavedRatesSnapshot] = useState<string>('');

  // Parcel & Taxi active vehicle sub-tabs
  const [parcelSubTab, setParcelSubTab] = useState<ParcelSubVehicle>('motorcycle');
  const [taxiSubTab, setTaxiSubTab] = useState<VehicleType>('motorcycle');

  // Main tabs: Delivery Rates | Commission | Simulator
  const [activeTab, setActiveTab] = useState<MainTab>('delivery');

  // Commission state (settings/commission)
  const [commissionForm, setCommissionForm] = useState<CommissionSettings>(DEFAULT_COMMISSION_SETTINGS);
  const [savedCommissionSnapshot, setSavedCommissionSnapshot] = useState<string>(
    JSON.stringify(DEFAULT_COMMISSION_SETTINGS)
  );
  const [loadingCommission, setLoadingCommission] = useState(true);
  const [commissionDocExists, setCommissionDocExists] = useState(false);

  // Dispatch & VAT state for Simulator
  const [dispatchSettings, setDispatchSettings] = useState<DispatchSettings>(DEFAULT_DISPATCH_SETTINGS);
  const [vatConfig, setVatConfig] = useState<PlatformVatConfig>({
    enabled: false,
    percent: 12,
    mode: 'added',
    base: 'serviceFee'
  });

  // Save modals
  const [confirmSaveRatesOpen, setConfirmSaveRatesOpen] = useState(false);
  const [savingRates, setSavingRates] = useState(false);
  const [confirmSaveCommissionOpen, setConfirmSaveCommissionOpen] = useState(false);
  const [savingCommission, setSavingCommission] = useState(false);

  // Unsaved changes guard modal
  const [pendingNavAction, setPendingNavAction] = useState<{
    label: string;
    run: () => void;
  } | null>(null);

  // Migration modal
  const [migrationOpen, setMigrationOpen] = useState(false);
  const [loadingMigrationPreview, setLoadingMigrationPreview] = useState(false);
  const [migrationPlans, setMigrationPlans] = useState<CityMigrationPlan[]>([]);
  const [migrationPreviewCityId, setMigrationPreviewCityId] = useState<string>('');
  const [commissionWillInit, setCommissionWillInit] = useState(false);
  const [runningMigration, setRunningMigration] = useState(false);

  // Simulator controls
  const [simCityId, setSimCityId] = useState<string>('');
  const [simCityRatesCache, setSimCityRatesCache] = useState<Record<string, any>>({});
  const [simService, setSimService] = useState<Schema2ServiceKey>('food');
  const [simParcelVehicle, setSimParcelVehicle] = useState<ParcelSubVehicle>('motorcycle');
  const [simTaxiVehicle, setSimTaxiVehicle] = useState<VehicleType>('motorcycle');
  const [simBookingNumber, setSimBookingNumber] = useState<1 | 2 | 3>(1);
  const [simTripKm, setSimTripKm] = useState<number>(4.5);
  const [simPickupKm, setSimPickupKm] = useState<number>(1.8);
  const [simItemsSubtotal, setSimItemsSubtotal] = useState<number>(450);
  const [simMerchantVoucher, setSimMerchantVoucher] = useState<number>(0);
  const [simTip, setSimTip] = useState<number>(0);
  const [simIsPeak, setSimIsPeak] = useState<boolean>(false);
  const [simIsNight, setSimIsNight] = useState<boolean>(false);
  const [simDeliveryOption, setSimDeliveryOption] = useState<DeliveryOptionType>('standard');
  const [simExtraStops, setSimExtraStops] = useState<number>(0);

  // Add / Edit City Modal
  const [cityModalOpen, setCityModalOpen] = useState(false);
  const [editingCity, setEditingCity] = useState<City | null>(null);
  const [cityName, setCityName] = useState('');
  const [cityProvince, setCityProvince] = useState('');
  const [cityLat, setCityLat] = useState<number>(9.7392);
  const [cityLng, setCityLng] = useState<number>(118.7353);
  const [cityRadiusKm, setCityRadiusKm] = useState<number>(15);
  const [cityStatus, setCityStatus] = useState<'active' | 'inactive'>('active');
  const [savingCity, setSavingCity] = useState(false);

  // Leaflet map refs for City Modal
  const cityMapRef = useRef<HTMLDivElement>(null);
  const mapInstanceRef = useRef<L.Map | null>(null);
  const markerRef = useRef<L.Marker | null>(null);
  const circleRef = useRef<L.Circle | null>(null);

  const ratesDirty = useMemo(
    () => savedRatesSnapshot !== '' && JSON.stringify(ratesDraft) !== savedRatesSnapshot,
    [ratesDraft, savedRatesSnapshot]
  );

  const commissionDirty = useMemo(
    () => JSON.stringify(commissionForm) !== savedCommissionSnapshot,
    [commissionForm, savedCommissionSnapshot]
  );

  // Browser unload warning when unsaved
  useEffect(() => {
    const handleBeforeUnload = (e: BeforeUnloadEvent) => {
      if (ratesDirty || commissionDirty) {
        e.preventDefault();
        e.returnValue = '';
      }
    };
    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => window.removeEventListener('beforeunload', handleBeforeUnload);
  }, [ratesDirty, commissionDirty]);

  // Auto-select city from ?city= param or first city
  useEffect(() => {
    if (!cities.length) return;
    const urlCity = searchParams.get('city');
    if (urlCity && cities.some((c) => c.id === urlCity)) {
      if (!activeCityId || activeCityId !== urlCity) {
        setActiveCityId(urlCity);
        setSimCityId(urlCity);
      }
      return;
    }
    if (!activeCityId) {
      setActiveCityId(cities[0].id);
    }
    if (!simCityId) {
      setSimCityId(cities[0].id);
    }
  }, [cities, searchParams]);

  // Load settings/commission, settings/dispatch, settings/platform
  useEffect(() => {
    const loadPlatformConfigs = async () => {
      try {
        setLoadingCommission(true);
        const [commSnap, dispSnap, platSnap] = await Promise.all([
          getDoc(doc(db, 'settings', 'commission')),
          getDoc(doc(db, 'settings', 'dispatch')),
          getDoc(doc(db, 'settings', 'platform'))
        ]);

        if (commSnap.exists()) {
          const dt = commSnap.data() || {};
          const loaded: CommissionSettings = {
            rider: {
              single: Number(dt.rider?.single ?? DEFAULT_COMMISSION_SETTINGS.rider.single),
              second: Number(dt.rider?.second ?? DEFAULT_COMMISSION_SETTINGS.rider.second),
              thirdPlus: Number(dt.rider?.thirdPlus ?? DEFAULT_COMMISSION_SETTINGS.rider.thirdPlus)
            },
            merchantDefault: Number(
              dt.merchantDefault ?? DEFAULT_COMMISSION_SETTINGS.merchantDefault
            )
          };
          setCommissionForm(loaded);
          setSavedCommissionSnapshot(JSON.stringify(loaded));
          setCommissionDocExists(true);
        } else {
          setCommissionForm(DEFAULT_COMMISSION_SETTINGS);
          setSavedCommissionSnapshot(JSON.stringify(DEFAULT_COMMISSION_SETTINGS));
          setCommissionDocExists(false);
        }

        if (dispSnap.exists()) {
          setDispatchSettings(dispSnap.data() as DispatchSettings);
        }

        if (platSnap.exists()) {
          const pData = platSnap.data() || {};
          if (pData.vat) {
            const rawBase = pData.vat.base;
            const resolvedBase =
              rawBase === 'total' || rawBase === 'fees' || rawBase === 'serviceFee'
                ? rawBase
                : 'serviceFee';
            setVatConfig({
              enabled: Boolean(pData.vat.enabled),
              percent: Number(pData.vat.percent ?? 12),
              mode: pData.vat.mode === 'included' ? 'included' : 'added',
              base: resolvedBase
            });
          }
        }
      } catch (err) {
        console.error('Failed to load commission/dispatch/platform configs:', err);
      } finally {
        setLoadingCommission(false);
      }
    };
    loadPlatformConfigs();
  }, []);

  // Load deliveryRates/{activeCityId}
  const fetchCityRates = async (cityId: string) => {
    if (!cityId) return;
    try {
      setLoadingRates(true);
      const snap = await getDoc(doc(db, 'deliveryRates', cityId));
      const raw = snap.exists() ? snap.data() : null;
      setSimCityRatesCache((prev) => ({ ...prev, [cityId]: raw }));

      const parsed = parseDocToDraftServices(raw);
      setRatesIsSchema2(parsed.isSchema2);
      setRatesVersion(parsed.version);
      setRatesDraft(parsed.draft);
      setSavedRatesSnapshot(JSON.stringify(parsed.draft));
    } catch (err: any) {
      showError(err);
    } finally {
      setLoadingRates(false);
    }
  };

  useEffect(() => {
    if (activeCityId) {
      fetchCityRates(activeCityId);
    }
  }, [activeCityId]);

  // Also ensure simCityId rates are loaded when changed
  useEffect(() => {
    if (!simCityId || simCityRatesCache[simCityId] !== undefined) return;
    getDoc(doc(db, 'deliveryRates', simCityId))
      .then((snap) => {
        setSimCityRatesCache((prev) => ({
          ...prev,
          [simCityId]: snap.exists() ? snap.data() : null
        }));
      })
      .catch((err) => console.warn('Could not load simulator city rates:', err));
  }, [simCityId, simCityRatesCache]);

  // Leaflet map setup for Add / Edit City Modal
  useEffect(() => {
    if (!cityModalOpen || !cityMapRef.current) return;

    if (mapInstanceRef.current) {
      mapInstanceRef.current.remove();
      mapInstanceRef.current = null;
    }

    const lat = cityLat || 9.7392;
    const lng = cityLng || 118.7353;

    const map = L.map(cityMapRef.current, {
      center: [lat, lng],
      zoom: 12,
      zoomControl: false
    });

    L.control.zoom({ position: 'bottomright' }).addTo(map);
    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      attribution: '&copy; OpenStreetMap'
    }).addTo(map);

    const marker = L.marker([lat, lng], { draggable: true }).addTo(map);
    const circle = L.circle([lat, lng], {
      radius: (cityRadiusKm || 15) * 1000,
      color: '#FFC107',
      fillColor: '#FFC107',
      fillOpacity: 0.1
    }).addTo(map);

    marker.on('drag', () => {
      circle.setLatLng(marker.getLatLng());
    });
    marker.on('dragend', () => {
      const pos = marker.getLatLng();
      setCityLat(pos.lat);
      setCityLng(pos.lng);
      circle.setLatLng(pos);
    });
    map.on('click', (e) => {
      marker.setLatLng(e.latlng);
      circle.setLatLng(e.latlng);
      setCityLat(e.latlng.lat);
      setCityLng(e.latlng.lng);
    });

    markerRef.current = marker;
    circleRef.current = circle;
    mapInstanceRef.current = map;

    return () => {
      if (mapInstanceRef.current) {
        mapInstanceRef.current.remove();
        mapInstanceRef.current = null;
      }
    };
  }, [cityModalOpen]);

  useEffect(() => {
    if (circleRef.current) {
      circleRef.current.setRadius((cityRadiusKm || 15) * 1000);
    }
  }, [cityRadiusKm]);

  // Guarded navigation helpers (warn when leaving unsaved)
  const requestCityChange = (nextCityId: string) => {
    if (nextCityId === activeCityId) return;
    if (ratesDirty) {
      setPendingNavAction({
        label: `Switch city to ${cities.find((c) => c.id === nextCityId)?.name || nextCityId}?`,
        run: () => {
          setActiveCityId(nextCityId);
          setSimCityId(nextCityId);
        }
      });
    } else {
      setActiveCityId(nextCityId);
      setSimCityId(nextCityId);
    }
  };

  const requestTabChange = (nextTab: MainTab) => {
    if (nextTab === activeTab) return;
    const isCurrentDirty =
      (activeTab === 'delivery' && ratesDirty) ||
      (activeTab === 'commission' && commissionDirty);

    if (isCurrentDirty) {
      const tabLabel =
        nextTab === 'delivery'
          ? 'Delivery Rates'
          : nextTab === 'commission'
          ? 'Commission'
          : 'Simulator';
      setPendingNavAction({
        label: `Leave ${activeTab === 'delivery' ? 'Delivery Rates' : 'Commission'} and switch to ${tabLabel}?`,
        run: () => {
          // Reset unsaved changes on the tab we are leaving
          if (activeTab === 'delivery' && savedRatesSnapshot) {
            setRatesDraft(JSON.parse(savedRatesSnapshot));
          }
          if (activeTab === 'commission') {
            setCommissionForm(JSON.parse(savedCommissionSnapshot));
          }
          setActiveTab(nextTab);
        }
      });
    } else {
      setActiveTab(nextTab);
    }
  };

  // City Modal handlers
  const handleSaveCity = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!cityName.trim()) return;
    try {
      setSavingCity(true);
      const cityId = editingCity
        ? editingCity.id
        : cityName.toLowerCase().replace(/[^a-z0-9]/g, '-');

      await setDoc(
        doc(db, 'cities', cityId),
        {
          name: cityName.trim(),
          province: cityProvince.trim(),
          status: cityStatus,
          center: { lat: cityLat, lng: cityLng },
          radiusKm: Number(cityRadiusKm) || 15,
          updatedAt: nowTs()
        },
        { merge: true }
      );

      await logAuditEvent({
        adminId: adminProfile?.uid || 'admin',
        adminName: adminProfile?.name || 'Administrator',
        adminEmail: adminProfile?.email,
        action: editingCity ? 'EDIT_CITY' : 'CREATE_CITY',
        entityType: 'city',
        entityId: cityId,
        details: `${editingCity ? 'Edited' : 'Created'} coverage city ${cityName.trim()}`
      });

      showSuccess(`City ${cityName.trim()} saved.`);
      setCityModalOpen(false);
      await refreshCities();
      setActiveCityId(cityId);
    } catch (err: any) {
      showError(err);
    } finally {
      setSavingCity(false);
    }
  };

  const handleToggleCityStatus = async (city: City) => {
    try {
      const newStatus = city.status === 'active' ? 'inactive' : 'active';
      await updateDoc(doc(db, 'cities', city.id), {
        status: newStatus,
        updatedAt: nowTs()
      });
      await logAuditEvent({
        adminId: adminProfile?.uid || 'admin',
        adminName: adminProfile?.name || 'Administrator',
        adminEmail: adminProfile?.email,
        action: 'TOGGLE_CITY_STATUS',
        entityType: 'city',
        entityId: city.id,
        details: `Set city ${city.name} status to ${newStatus}`
      });
      showSuccess(`City ${city.name} marked as ${newStatus}.`);
      await refreshCities();
    } catch (err: any) {
      showError(err);
    }
  };

  // Update helpers for Draft state
  const updateStandardServiceDraft = (
    svcKey: 'food' | 'convenience' | 'pabili' | 'instant',
    updater: (prev: ServiceRatesV2Draft) => ServiceRatesV2Draft
  ) => {
    setRatesDraft((prev) => ({
      ...prev,
      [svcKey]: updater(prev[svcKey])
    }));
  };

  const updateParcelDraft = (
    veh: ParcelSubVehicle,
    updater: (prev: ParcelVehicleRatesV2Draft) => ParcelVehicleRatesV2Draft
  ) => {
    setRatesDraft((prev) => ({
      ...prev,
      parcel: {
        ...prev.parcel,
        [veh]: updater(prev.parcel[veh])
      }
    }));
  };

  const updateTaxiDraft = (
    veh: VehicleType,
    updater: (prev: TaxiVehicleRatesV2Draft) => TaxiVehicleRatesV2Draft
  ) => {
    setRatesDraft((prev) => ({
      ...prev,
      taxi: {
        ...prev.taxi,
        [veh]: updater(prev.taxi[veh])
      }
    }));
  };

  const handleFillEmptyWithDefaults = () => {
    const resolved = resolveDraftToSchema2Services(ratesDraft);
    setRatesDraft(servicesToDraft(resolved));
    showSuccess('Filled all empty fields with Schema 2 defaults. Review and Save to apply.');
  };

  // Save Delivery Rates (Schema 2)
  const handleSaveDeliveryRates = async () => {
    if (!activeCityId) return;
    try {
      setSavingRates(true);
      const nextVersion = (ratesVersion || 0) + 1;
      const resolvedServices = resolveDraftToSchema2Services(ratesDraft);

      const payload = {
        schema: 2,
        version: nextVersion,
        updatedAt: nowTs(),
        services: resolvedServices
      };

      await setDoc(doc(db, 'deliveryRates', activeCityId), payload, { merge: true });

      const cleanDraft = servicesToDraft(resolvedServices);
      setRatesDraft(cleanDraft);
      setSavedRatesSnapshot(JSON.stringify(cleanDraft));
      setRatesIsSchema2(true);
      setRatesVersion(nextVersion);
      setSimCityRatesCache((prev) => ({
        ...prev,
        [activeCityId]: {
          ...(prev[activeCityId] || {}),
          schema: 2,
          version: nextVersion,
          services: resolvedServices
        }
      }));

      await logAuditEvent({
        adminId: adminProfile?.uid || 'admin',
        adminName: adminProfile?.name || 'Administrator',
        adminEmail: adminProfile?.email,
        action: 'UPDATE_DELIVERY_RATES_V2',
        entityType: 'deliveryRates',
        entityId: activeCityId,
        details: `Saved Schema 2 delivery & taxi rates (version ${nextVersion}) for city ${activeCityId}`
      });

      setConfirmSaveRatesOpen(false);
      showSuccess(`Saved Schema 2 rates (v${nextVersion}) for ${cities.find((c) => c.id === activeCityId)?.name || activeCityId}.`);
    } catch (err: any) {
      showError(err);
    } finally {
      setSavingRates(false);
    }
  };

  // Save Commission (settings/commission)
  const handleSaveCommission = async () => {
    try {
      setSavingCommission(true);
      const payload = {
        rider: {
          single: Math.max(0, Math.min(100, Number(commissionForm.rider.single) || 0)),
          second: Math.max(0, Math.min(100, Number(commissionForm.rider.second) || 0)),
          thirdPlus: Math.max(0, Math.min(100, Number(commissionForm.rider.thirdPlus) || 0))
        },
        merchantDefault: Math.max(0, Math.min(100, Number(commissionForm.merchantDefault) || 0)),
        updatedAt: nowTs()
      };

      await setDoc(doc(db, 'settings', 'commission'), payload, { merge: true });

      const cleanLocal: CommissionSettings = {
        rider: payload.rider,
        merchantDefault: payload.merchantDefault
      };
      setCommissionForm(cleanLocal);
      setSavedCommissionSnapshot(JSON.stringify(cleanLocal));
      setCommissionDocExists(true);

      await logAuditEvent({
        adminId: adminProfile?.uid || 'admin',
        adminName: adminProfile?.name || 'Administrator',
        adminEmail: adminProfile?.email,
        action: 'UPDATE_COMMISSION_SETTINGS',
        entityType: 'settings',
        entityId: 'commission',
        details: `Saved settings/commission: Rider (1st: ${payload.rider.single}%, 2nd: ${payload.rider.second}%, 3rd+: ${payload.rider.thirdPlus}%), Merchant default: ${payload.merchantDefault}%`
      });

      setConfirmSaveCommissionOpen(false);
      showSuccess('Commission settings saved to settings/commission.');
    } catch (err: any) {
      showError(err);
    } finally {
      setSavingCommission(false);
    }
  };

  // Open Migration Preview Modal ("Migrate old rates")
  const handleOpenMigrationModal = async () => {
    try {
      setMigrationOpen(true);
      setLoadingMigrationPreview(true);

      const [ratesSnap, commSnap] = await Promise.all([
        getDocs(collection(db, 'deliveryRates')),
        getDoc(doc(db, 'settings', 'commission'))
      ]);

      const rateMap = new Map<string, any>();
      ratesSnap.forEach((d) => rateMap.set(d.id, d.data()));

      const plans: CityMigrationPlan[] = cities.map((c) => {
        const raw = rateMap.get(c.id) || null;
        const alreadySchema2 = Boolean(raw && raw.schema === 2 && raw.services);
        const currentVersion = Number(raw?.version) || 0;
        const { migratedServices, rows } = buildLegacyToV2Migration(raw);
        return {
          cityId: c.id,
          cityName: c.name,
          alreadySchema2,
          currentVersion,
          selected: !alreadySchema2,
          rows,
          migratedServices
        };
      });

      setMigrationPlans(plans);
      const firstUnmigrated = plans.find((p) => !p.alreadySchema2) || plans[0];
      setMigrationPreviewCityId(firstUnmigrated?.cityId || '');
      setCommissionWillInit(!commSnap.exists());
    } catch (err: any) {
      showError(err);
      setMigrationOpen(false);
    } finally {
      setLoadingMigrationPreview(false);
    }
  };

  const handleConfirmMigration = async () => {
    const selectedPlans = migrationPlans.filter((p) => p.selected);
    if (selectedPlans.length === 0 && !commissionWillInit) {
      showError('Select at least one city to migrate.');
      return;
    }

    try {
      setRunningMigration(true);
      const now = nowTs();

      for (const plan of selectedPlans) {
        const nextVersion = (plan.currentVersion || 0) + 1;
        await setDoc(
          doc(db, 'deliveryRates', plan.cityId),
          {
            schema: 2,
            version: nextVersion,
            updatedAt: now,
            services: plan.migratedServices
          },
          { merge: true }
        );
      }

      if (commissionWillInit) {
        const defaultCommPayload = {
          rider: { ...DEFAULT_COMMISSION_SETTINGS.rider },
          merchantDefault: DEFAULT_COMMISSION_SETTINGS.merchantDefault,
          updatedAt: now
        };
        await setDoc(doc(db, 'settings', 'commission'), defaultCommPayload, { merge: true });
        setCommissionForm(DEFAULT_COMMISSION_SETTINGS);
        setSavedCommissionSnapshot(JSON.stringify(DEFAULT_COMMISSION_SETTINGS));
        setCommissionDocExists(true);
      }

      await logAuditEvent({
        adminId: adminProfile?.uid || 'admin',
        adminName: adminProfile?.name || 'Administrator',
        adminEmail: adminProfile?.email,
        action: 'MIGRATE_OLD_RATES_SCHEMA_2',
        entityType: 'deliveryRates',
        entityId: selectedPlans.map((p) => p.cityId).join(',') || 'commission',
        details: `Migrated ${selectedPlans.length} city rate doc(s) to Schema 2 (${selectedPlans
          .map((p) => `${p.cityId}:v${(p.currentVersion || 0) + 1}`)
          .join(', ')})${commissionWillInit ? '; initialized settings/commission defaults (10/20/30, merchant 15)' : ''}`
      });

      setMigrationOpen(false);
      showSuccess(
        `Migrated ${selectedPlans.length} ${selectedPlans.length === 1 ? 'city' : 'cities'} to Schema 2${
          commissionWillInit ? ' and initialized settings/commission' : ''
        }.`
      );

      // Refresh active city and simulator cache
      setSimCityRatesCache({});
      if (activeCityId) {
        await fetchCityRates(activeCityId);
      }
    } catch (err: any) {
      showError(err);
    } finally {
      setRunningMigration(false);
    }
  };

  // Simulator calculations
  const simulatorServices = useMemo(() => {
    if (simCityId === activeCityId) {
      return resolveDraftToSchema2Services(ratesDraft);
    }
    const raw = simCityRatesCache[simCityId];
    if (raw?.schema === 2 && raw?.services) {
      return resolveDraftToSchema2Services(parseDocToDraftServices(raw).draft);
    }
    if (raw) {
      return buildLegacyToV2Migration(raw).migratedServices;
    }
    return DEFAULT_SCHEMA2_SERVICES;
  }, [simCityId, activeCityId, ratesDraft, simCityRatesCache]);

  const simCityIsSchema2 = useMemo(() => {
    if (simCityId === activeCityId) return ratesIsSchema2;
    const raw = simCityRatesCache[simCityId];
    return Boolean(raw && raw.schema === 2 && raw.services);
  }, [simCityId, activeCityId, ratesIsSchema2, simCityRatesCache]);

  const simulation = useMemo(
    () =>
      simulatePricingV2({
        services: simulatorServices,
        commission: commissionForm,
        dispatch: dispatchSettings,
        vat: vatConfig,
        service: simService,
        parcelVehicle: simParcelVehicle,
        taxiVehicle: simTaxiVehicle,
        bookingNumber: simBookingNumber,
        tripKm: Math.max(0, simTripKm),
        pickupKm: Math.max(0, simPickupKm),
        itemsSubtotal: Math.max(0, simItemsSubtotal),
        merchantVoucher: Math.max(0, simMerchantVoucher),
        tip: Math.max(0, simTip),
        isPeak: simIsPeak,
        isNight: simIsNight,
        deliveryOption: simDeliveryOption,
        extraStops: Math.max(0, simExtraStops)
      }),
    [
      simulatorServices,
      commissionForm,
      dispatchSettings,
      vatConfig,
      simService,
      simParcelVehicle,
      simTaxiVehicle,
      simBookingNumber,
      simTripKm,
      simPickupKm,
      simItemsSubtotal,
      simMerchantVoucher,
      simTip,
      simIsPeak,
      simIsNight,
      simDeliveryOption,
      simExtraStops
    ]
  );

  const activeCityName = cities.find((c) => c.id === activeCityId)?.name || activeCityId;
  const emptyFieldsCount = useMemo(() => countEmptyDraftFields(ratesDraft), [ratesDraft]);

  // Shared section renderer for any ServiceRatesV2Draft (or Parcel / Taxi variant)
  const renderServiceFormSections = (opts: {
    svcKey: Schema2ServiceKey;
    draft: ServiceRatesV2Draft;
    defaults: typeof DEFAULT_SCHEMA2_SERVICES.food;
    pickupTitle: string;
    serviceFeeWho: string;
    serviceFeePercentHint: string;
    supportsFreeDelivery: boolean;
    extraDeliveryField?: React.ReactNode;
    onChange: (updater: (prev: ServiceRatesV2Draft) => ServiceRatesV2Draft) => void;
  }) => {
    const {
      draft,
      defaults,
      pickupTitle,
      serviceFeeWho,
      serviceFeePercentHint,
      supportsFreeDelivery,
      extraDeliveryField,
      onChange
    } = opts;

    return (
      <div className="space-y-4">
        {/* 1. Delivery fee (customer pays, rider earns) */}
        <div className="p-4 rounded-2xl bg-gray-50/80 dark:bg-zinc-950/60 border border-gray-200/80 dark:border-zinc-800 space-y-3">
          <div>
            <h4 className="text-xs font-extrabold text-gray-900 dark:text-white">
              Delivery fee (customer pays, rider earns)
            </h4>
            <p className="text-[11px] text-gray-500 dark:text-zinc-400">
              Calculated from pickup point to drop-off: clamp(base + extra km × rate, min, max).
            </p>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-5 gap-3">
            <RateNumberField
              label="Base fare"
              value={draft.delivery.baseFare}
              defaultValue={defaults.delivery.baseFare}
              defaultText={`₱${defaults.delivery.baseFare}`}
              unitPrefix="₱"
              onChange={(val) =>
                onChange((prev) => ({
                  ...prev,
                  delivery: { ...prev.delivery, baseFare: val }
                }))
              }
            />
            <RateNumberField
              label="Included distance"
              value={draft.delivery.includedKm}
              defaultValue={defaults.delivery.includedKm}
              defaultText={`${defaults.delivery.includedKm} km`}
              step="0.5"
              unitSuffix="km"
              onChange={(val) =>
                onChange((prev) => ({
                  ...prev,
                  delivery: { ...prev.delivery, includedKm: val }
                }))
              }
            />
            <RateNumberField
              label="Per additional km"
              value={draft.delivery.perKm}
              defaultValue={defaults.delivery.perKm}
              defaultText={`₱${defaults.delivery.perKm}/km`}
              unitPrefix="₱"
              onChange={(val) =>
                onChange((prev) => ({
                  ...prev,
                  delivery: { ...prev.delivery, perKm: val }
                }))
              }
            />
            <RateNumberField
              label="Minimum fee"
              value={draft.delivery.minFee}
              defaultValue={defaults.delivery.minFee}
              defaultText={`₱${defaults.delivery.minFee}`}
              unitPrefix="₱"
              onChange={(val) =>
                onChange((prev) => ({
                  ...prev,
                  delivery: { ...prev.delivery, minFee: val }
                }))
              }
            />
            <RateNumberField
              label="Maximum fee"
              value={draft.delivery.maxFee}
              defaultValue={defaults.delivery.maxFee}
              defaultText={`₱${defaults.delivery.maxFee}`}
              unitPrefix="₱"
              onChange={(val) =>
                onChange((prev) => ({
                  ...prev,
                  delivery: { ...prev.delivery, maxFee: val }
                }))
              }
            />
            {extraDeliveryField}
          </div>
        </div>

        {/* 2. Pick Up Fee (Merchant or Customer) */}
        <div className="p-4 rounded-2xl bg-amber-50/40 dark:bg-amber-950/15 border border-amber-200/70 dark:border-amber-900/40 space-y-3">
          <div>
            <h4 className="text-xs font-extrabold text-amber-950 dark:text-amber-200">
              {pickupTitle}
            </h4>
            <p className="text-[11px] text-amber-800/80 dark:text-amber-300/80">
              Distance from rider location at acceptance to pickup; applies to the first booking of a batch only.
            </p>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            <RateNumberField
              label="Base fee"
              value={draft.pickup.baseFee}
              defaultValue={defaults.pickup.baseFee}
              defaultText={`₱${defaults.pickup.baseFee}`}
              unitPrefix="₱"
              onChange={(val) =>
                onChange((prev) => ({
                  ...prev,
                  pickup: { ...prev.pickup, baseFee: val }
                }))
              }
            />
            <RateNumberField
              label="Free distance"
              value={draft.pickup.freeKm}
              defaultValue={defaults.pickup.freeKm}
              defaultText={`${defaults.pickup.freeKm} km`}
              step="0.5"
              unitSuffix="km"
              onChange={(val) =>
                onChange((prev) => ({
                  ...prev,
                  pickup: { ...prev.pickup, freeKm: val }
                }))
              }
            />
            <RateNumberField
              label="Per additional km"
              value={draft.pickup.perKm}
              defaultValue={defaults.pickup.perKm}
              defaultText={`₱${defaults.pickup.perKm}/km`}
              unitPrefix="₱"
              onChange={(val) =>
                onChange((prev) => ({
                  ...prev,
                  pickup: { ...prev.pickup, perKm: val }
                }))
              }
            />
            <RateNumberField
              label="Maximum"
              value={draft.pickup.maxFee}
              defaultValue={defaults.pickup.maxFee}
              defaultText={`₱${defaults.pickup.maxFee}`}
              unitPrefix="₱"
              onChange={(val) =>
                onChange((prev) => ({
                  ...prev,
                  pickup: { ...prev.pickup, maxFee: val }
                }))
              }
            />
          </div>
        </div>

        {/* 3. Service fee + Optional Peak/Night + Optional Free Delivery */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          {/* Service fee */}
          <div className="p-4 rounded-2xl bg-gray-50/80 dark:bg-zinc-950/60 border border-gray-200/80 dark:border-zinc-800 space-y-3">
            <div className="flex items-start justify-between gap-2 flex-wrap">
              <div>
                <h4 className="text-xs font-extrabold text-gray-900 dark:text-white flex items-center gap-2 flex-wrap">
                  <span>Service fee</span>
                  <span className="px-2 py-0.5 rounded-md text-[10px] font-bold bg-blue-100 text-blue-800 dark:bg-blue-950/60 dark:text-blue-300">
                    {serviceFeeWho}
                  </span>
                </h4>
                <p className="text-[11px] text-gray-500 dark:text-zinc-400">
                  Flat amount, or {serviceFeePercentHint} when Percent mode is selected.
                </p>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="text-[11px] font-bold text-gray-700 dark:text-zinc-300 block mb-1">
                  Fee Mode
                </label>
                <div className="grid grid-cols-2 gap-1.5 p-1 rounded-xl bg-gray-200/70 dark:bg-zinc-800">
                  <button
                    type="button"
                    onClick={() =>
                      onChange((prev) => ({
                        ...prev,
                        serviceFee: { ...prev.serviceFee, mode: 'flat' }
                      }))
                    }
                    className={`py-1.5 rounded-lg text-xs font-extrabold transition-all ${
                      draft.serviceFee.mode === 'flat'
                        ? 'bg-white dark:bg-zinc-900 text-gray-900 dark:text-white shadow-xs'
                        : 'text-gray-600 dark:text-zinc-400'
                    }`}
                  >
                    Flat (₱)
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      onChange((prev) => ({
                        ...prev,
                        serviceFee: { ...prev.serviceFee, mode: 'percent' }
                      }))
                    }
                    className={`py-1.5 rounded-lg text-xs font-extrabold transition-all ${
                      draft.serviceFee.mode === 'percent'
                        ? 'bg-white dark:bg-zinc-900 text-gray-900 dark:text-white shadow-xs'
                        : 'text-gray-600 dark:text-zinc-400'
                    }`}
                  >
                    Percent (%)
                  </button>
                </div>
                <span className="text-[10px] text-gray-400 dark:text-zinc-500 mt-1 block">
                  Default: {defaults.serviceFee.mode === 'flat' ? 'Flat (₱)' : 'Percent (%)'}
                </span>
              </div>

              <RateNumberField
                label="Value"
                value={draft.serviceFee.value}
                defaultValue={defaults.serviceFee.value}
                defaultText={
                  defaults.serviceFee.mode === 'percent'
                    ? `${defaults.serviceFee.value}%`
                    : `₱${defaults.serviceFee.value}`
                }
                step={draft.serviceFee.mode === 'percent' ? '0.5' : '1'}
                unitPrefix={draft.serviceFee.mode === 'flat' ? '₱' : undefined}
                unitSuffix={draft.serviceFee.mode === 'percent' ? '%' : undefined}
                onChange={(val) =>
                  onChange((prev) => ({
                    ...prev,
                    serviceFee: { ...prev.serviceFee, value: val }
                  }))
                }
              />
            </div>
          </div>

          {/* Peak & Night Surcharges */}
          <div className="p-4 rounded-2xl bg-gray-50/80 dark:bg-zinc-950/60 border border-gray-200/80 dark:border-zinc-800 space-y-3">
            <div>
              <h4 className="text-xs font-extrabold text-gray-900 dark:text-white">
                Peak hours multiplier &amp; Night surcharge
              </h4>
              <p className="text-[11px] text-gray-500 dark:text-zinc-400">
                Optional multipliers/surcharges applied to the delivery fee during busy or late hours.
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {/* Peak */}
              <div className="p-3 rounded-xl bg-white dark:bg-zinc-900 border border-gray-200 dark:border-zinc-800 space-y-2">
                <label className="flex items-center justify-between gap-2 cursor-pointer">
                  <span className="text-xs font-bold text-gray-800 dark:text-zinc-200">
                    Peak hours multiplier
                  </span>
                  <input
                    type="checkbox"
                    checked={draft.peak.enabled}
                    onChange={(e) =>
                      onChange((prev) => ({
                        ...prev,
                        peak: { ...prev.peak, enabled: e.target.checked }
                      }))
                    }
                    className="w-4 h-4 accent-amber-500 rounded"
                  />
                </label>
                <RateNumberField
                  label="Multiplier (×)"
                  value={draft.peak.multiplier}
                  defaultValue={defaults.peak.multiplier}
                  defaultText={`${defaults.peak.multiplier}×`}
                  step="0.05"
                  unitSuffix="×"
                  onChange={(val) =>
                    onChange((prev) => ({
                      ...prev,
                      peak: { ...prev.peak, multiplier: val }
                    }))
                  }
                />
              </div>

              {/* Night */}
              <div className="p-3 rounded-xl bg-white dark:bg-zinc-900 border border-gray-200 dark:border-zinc-800 space-y-2">
                <label className="flex items-center justify-between gap-2 cursor-pointer">
                  <span className="text-xs font-bold text-gray-800 dark:text-zinc-200">
                    Night surcharge
                  </span>
                  <input
                    type="checkbox"
                    checked={draft.night.enabled}
                    onChange={(e) =>
                      onChange((prev) => ({
                        ...prev,
                        night: { ...prev.night, enabled: e.target.checked }
                      }))
                    }
                    className="w-4 h-4 accent-amber-500 rounded"
                  />
                </label>
                <RateNumberField
                  label="Night surcharge (₱)"
                  value={draft.night.surcharge}
                  defaultValue={defaults.night.surcharge}
                  defaultText={`₱${defaults.night.surcharge}`}
                  unitPrefix="₱"
                  onChange={(val) =>
                    onChange((prev) => ({
                      ...prev,
                      night: { ...prev.night, surcharge: val }
                    }))
                  }
                />
              </div>
            </div>
          </div>
        </div>

        {/* 4. Free delivery (food, convenience, pabili only) */}
        {supportsFreeDelivery && draft.freeDelivery && (
          <div className="p-4 rounded-2xl bg-emerald-50/50 dark:bg-emerald-950/15 border border-emerald-200/80 dark:border-emerald-900/50 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="space-y-1">
              <label className="flex items-center gap-2.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={Boolean(draft.freeDelivery.enabled)}
                  onChange={(e) =>
                    onChange((prev) => ({
                      ...prev,
                      freeDelivery: {
                        enabled: e.target.checked,
                        minSubtotal: prev.freeDelivery?.minSubtotal ?? null
                      }
                    }))
                  }
                  className="w-4 h-4 accent-emerald-600 rounded"
                />
                <span className="text-xs font-extrabold text-emerald-950 dark:text-emerald-200">
                  Free delivery over ₱__ (platform pays the rider)
                </span>
              </label>
              <p className="text-[11px] text-emerald-800/80 dark:text-emerald-300/80 pl-6">
                When enabled and items subtotal reaches this minimum, customer pays ₱0 delivery fee and the platform reimburses the rider.
              </p>
            </div>

            <div className="w-full sm:w-56 shrink-0">
              <RateNumberField
                label="Minimum subtotal"
                value={draft.freeDelivery.minSubtotal}
                defaultValue={defaults.freeDelivery?.minSubtotal ?? 500}
                defaultText={`₱${defaults.freeDelivery?.minSubtotal ?? 500}`}
                unitPrefix="₱"
                onChange={(val) =>
                  onChange((prev) => ({
                    ...prev,
                    freeDelivery: {
                      enabled: Boolean(prev.freeDelivery?.enabled),
                      minSubtotal: val
                    }
                  }))
                }
              />
            </div>
          </div>
        )}
      </div>
    );
  };

  return (
    <div className="space-y-6 min-w-0 max-w-full overflow-x-hidden">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="min-w-0">
          <h1 className="text-2xl md:text-3xl font-extrabold text-gray-900 dark:text-white tracking-tight flex items-center gap-2.5 flex-wrap">
            <Coins className="w-7 h-7 text-amber-500 shrink-0" />
            <span>Rates and Fares</span>
          </h1>
          <p className="text-xs sm:text-sm text-gray-500 dark:text-zinc-400 mt-0.5">
            Schema 2 city delivery &amp; pickup rates, batch commission tiers, and end-to-end margin simulator.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={handleOpenMigrationModal}
            className="px-3.5 py-2 rounded-xl text-xs font-bold border border-amber-400 bg-amber-50 dark:bg-amber-950/30 text-amber-900 dark:text-amber-300 hover:bg-amber-100 dark:hover:bg-amber-950/50 flex items-center gap-1.5 transition-colors"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            <span>Migrate old rates</span>
          </button>

          <button
            type="button"
            onClick={() => {
              setEditingCity(null);
              setCityName('');
              setCityProvince('');
              setCityLat(9.7392);
              setCityLng(118.7353);
              setCityRadiusKm(15);
              setCityStatus('active');
              setCityModalOpen(true);
            }}
            className="delivio-btn-yellow px-4 py-2 rounded-xl text-xs font-bold flex items-center gap-1.5 shadow-xs"
          >
            <Plus className="w-4 h-4" />
            <span>Add Coverage City</span>
          </button>
        </div>
      </div>

      {/* Coverage-City Strip & Picker */}
      <div className="bg-white dark:bg-zinc-900 border border-gray-200 dark:border-zinc-800 rounded-2xl p-4 shadow-xs space-y-3">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <span className="text-xs font-bold uppercase tracking-wider text-gray-400">
            Coverage Cities
          </span>

          {/* Quick City Dropdown Picker for phone / fast switching */}
          <div className="flex items-center gap-2 w-full sm:w-auto">
            <label className="text-[11px] font-bold text-gray-500 dark:text-zinc-400 shrink-0">
              Selected City:
            </label>
            <select
              value={activeCityId}
              onChange={(e) => requestCityChange(e.target.value)}
              className="flex-1 sm:w-52 px-3 py-1.5 rounded-xl border border-gray-300 dark:border-zinc-700 bg-white dark:bg-zinc-800 text-xs font-extrabold text-gray-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-amber-400"
            >
              {cities.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name} ({c.status})
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-2.5">
          {cities.map((city) => {
            const isSelected = activeCityId === city.id;
            return (
              <div
                key={city.id}
                onClick={() => requestCityChange(city.id)}
                className={`p-3 rounded-xl border flex items-center justify-between gap-2 cursor-pointer transition-all min-w-0 ${
                  isSelected
                    ? 'border-amber-400 bg-amber-50/70 dark:bg-amber-950/30 text-amber-950 dark:text-amber-200 shadow-xs'
                    : 'border-gray-200 dark:border-zinc-800 hover:bg-gray-50 dark:hover:bg-zinc-800 text-gray-800 dark:text-zinc-300'
                }`}
              >
                <div className="flex items-center gap-2.5 min-w-0">
                  <MapPin className="w-4 h-4 text-amber-500 shrink-0" />
                  <div className="min-w-0">
                    <div className="font-bold text-xs truncate">{city.name}</div>
                    <div className="text-[10px] text-gray-400 truncate">
                      Radius: {city.radiusKm || 15} km • {city.status}
                    </div>
                  </div>
                </div>

                <div
                  className="flex items-center gap-1 shrink-0"
                  onClick={(e) => e.stopPropagation()}
                >
                  <button
                    type="button"
                    onClick={() => {
                      setEditingCity(city);
                      setCityName(city.name);
                      setCityProvince(city.province || '');
                      setCityLat(city.center?.lat || 9.7392);
                      setCityLng(city.center?.lng || 118.7353);
                      setCityRadiusKm(city.radiusKm || 15);
                      setCityStatus(city.status);
                      setCityModalOpen(true);
                    }}
                    className="p-1 text-gray-400 hover:text-amber-600 rounded-md"
                    title="Edit city center & boundary"
                  >
                    <Edit className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => handleToggleCityStatus(city)}
                    className={`p-1 rounded-md ${
                      city.status === 'active'
                        ? 'text-emerald-600 hover:bg-emerald-50'
                        : 'text-gray-400 hover:bg-gray-100'
                    }`}
                    title={city.status === 'active' ? 'Active' : 'Disabled'}
                  >
                    <Power className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Main Mode Tabs: Delivery Rates | Commission | Simulator */}
      <div className="flex flex-wrap gap-2 border-b border-gray-200 dark:border-zinc-800 pb-3">
        <button
          type="button"
          onClick={() => requestTabChange('delivery')}
          className={`flex items-center gap-2 px-4 py-2.5 rounded-xl text-xs font-extrabold transition-all ${
            activeTab === 'delivery'
              ? 'bg-amber-400 text-black shadow-xs'
              : 'bg-white dark:bg-zinc-900 text-gray-600 dark:text-zinc-400 hover:bg-gray-100 dark:hover:bg-zinc-800 border border-gray-200 dark:border-zinc-800'
          }`}
        >
          <Truck className="w-4 h-4 shrink-0" />
          <span>Delivery Rates</span>
          {ratesDirty && (
            <span
              className="w-2 h-2 rounded-full bg-red-500 ring-2 ring-white dark:ring-zinc-900"
              title="Unsaved changes"
            />
          )}
        </button>

        <button
          type="button"
          onClick={() => requestTabChange('commission')}
          className={`flex items-center gap-2 px-4 py-2.5 rounded-xl text-xs font-extrabold transition-all ${
            activeTab === 'commission'
              ? 'bg-amber-400 text-black shadow-xs'
              : 'bg-white dark:bg-zinc-900 text-gray-600 dark:text-zinc-400 hover:bg-gray-100 dark:hover:bg-zinc-800 border border-gray-200 dark:border-zinc-800'
          }`}
        >
          <Percent className="w-4 h-4 shrink-0" />
          <span>Commission</span>
          {commissionDirty && (
            <span
              className="w-2 h-2 rounded-full bg-red-500 ring-2 ring-white dark:ring-zinc-900"
              title="Unsaved changes"
            />
          )}
        </button>

        <button
          type="button"
          onClick={() => requestTabChange('simulator')}
          className={`flex items-center gap-2 px-4 py-2.5 rounded-xl text-xs font-extrabold transition-all ${
            activeTab === 'simulator'
              ? 'bg-amber-400 text-black shadow-xs'
              : 'bg-white dark:bg-zinc-900 text-gray-600 dark:text-zinc-400 hover:bg-gray-100 dark:hover:bg-zinc-800 border border-gray-200 dark:border-zinc-800'
          }`}
        >
          <Calculator className="w-4 h-4 shrink-0" />
          <span>Simulator</span>
        </button>
      </div>

      {/* TAB 1: DELIVERY RATES (6 Service Cards) */}
      {activeTab === 'delivery' && (
        <div className="space-y-5">
          {/* City Rates Toolbar */}
          <div className="bg-white dark:bg-zinc-900 border border-gray-200 dark:border-zinc-800 rounded-2xl p-4 sm:p-5 shadow-xs space-y-4">
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
              <div className="space-y-1">
                <div className="flex items-center gap-2 flex-wrap">
                  <h2 className="text-base sm:text-lg font-extrabold text-gray-900 dark:text-white">
                    Delivery Rates for {activeCityName}
                  </h2>
                  {ratesIsSchema2 ? (
                    <span className="px-2.5 py-0.5 rounded-full text-[11px] font-extrabold bg-emerald-100 text-emerald-800 dark:bg-emerald-950/70 dark:text-emerald-300 border border-emerald-300 dark:border-emerald-800">
                      Schema 2 • v{ratesVersion}
                    </span>
                  ) : (
                    <span className="px-2.5 py-0.5 rounded-full text-[11px] font-extrabold bg-amber-100 text-amber-800 dark:bg-amber-950/70 dark:text-amber-300 border border-amber-300 dark:border-amber-800">
                      No Schema 2 saved yet (legacy calculation active)
                    </span>
                  )}
                  {ratesDirty && (
                    <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-amber-50 text-amber-800 dark:bg-amber-950/50 dark:text-amber-300 border border-amber-300 dark:border-amber-800">
                      <span className="w-2 h-2 rounded-full bg-amber-500 animate-pulse" />
                      Unsaved changes
                    </span>
                  )}
                </div>
                <p className="text-xs text-gray-500 dark:text-zinc-400">
                  Saved in <code className="font-mono text-amber-600">deliveryRates/{activeCityId || '{cityId}'}</code>. Customer pays Delivery + Service Fee; Rider earns Delivery + Pick Up Fee (first booking of batch only).
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2 shrink-0">
                {emptyFieldsCount > 0 && (
                  <button
                    type="button"
                    onClick={handleFillEmptyWithDefaults}
                    className="px-3 py-2 rounded-xl text-xs font-bold border border-gray-300 dark:border-zinc-700 text-gray-700 dark:text-zinc-200 hover:bg-gray-50 dark:hover:bg-zinc-800 flex items-center gap-1.5"
                  >
                    <Sparkles className="w-3.5 h-3.5 text-amber-500" />
                    <span>Fill {emptyFieldsCount} empty with defaults</span>
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => setConfirmSaveRatesOpen(true)}
                  disabled={savingRates || loadingRates || !activeCityId}
                  className="delivio-btn-yellow px-4 py-2 rounded-xl text-xs font-extrabold flex items-center gap-1.5 shadow-xs"
                >
                  {savingRates ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}
                  <span>Save Delivery Rates</span>
                </button>
              </div>
            </div>

            {!ratesIsSchema2 && !loadingRates && (
              <div className="p-3.5 rounded-xl bg-amber-50/80 dark:bg-amber-950/20 border border-amber-200 dark:border-amber-800/60 flex items-start gap-2.5 text-xs text-amber-900 dark:text-amber-200">
                <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                <div>
                  This city does not have Schema 2 rates yet, so apps still use the old calculation until you run{' '}
                  <button
                    type="button"
                    onClick={handleOpenMigrationModal}
                    className="underline font-extrabold hover:text-amber-700"
                  >
                    Migrate old rates
                  </button>{' '}
                  or fill in and save Schema 2 rates below.
                </div>
              </div>
            )}

            {/* Quick jump anchor pills */}
            <div className="flex flex-wrap items-center gap-1.5 pt-1">
              <span className="text-[10px] font-bold uppercase tracking-wider text-gray-400 mr-1">
                Jump to:
              </span>
              {SERVICE_META.map((meta) => {
                const Icon = meta.icon;
                return (
                  <button
                    key={meta.key}
                    type="button"
                    onClick={() => {
                      document
                        .getElementById(`rate-card-${meta.key}`)
                        ?.scrollIntoView({ behavior: 'smooth', block: 'start' });
                    }}
                    className="px-2.5 py-1 rounded-lg text-[11px] font-bold bg-gray-100 dark:bg-zinc-800 text-gray-700 dark:text-zinc-300 hover:bg-amber-100 dark:hover:bg-amber-950/40 hover:text-amber-900 dark:hover:text-amber-200 flex items-center gap-1.5 transition-colors"
                  >
                    <Icon className="w-3.5 h-3.5 text-amber-500" />
                    <span>{meta.label}</span>
                  </button>
                );
              })}
            </div>
          </div>

          {loadingRates ? (
            <div className="p-12 bg-white dark:bg-zinc-900 border border-gray-200 dark:border-zinc-800 rounded-2xl flex items-center justify-center gap-2 text-xs text-gray-500">
              <Loader2 className="w-5 h-5 animate-spin text-amber-500" />
              <span>Loading rates for {activeCityName}...</span>
            </div>
          ) : (
            <div className="space-y-5">
              {SERVICE_META.map((meta) => {
                const Icon = meta.icon;

                // Standard service card (Food, Mart, Pabili, Instant)
                if (
                  meta.key === 'food' ||
                  meta.key === 'convenience' ||
                  meta.key === 'pabili' ||
                  meta.key === 'instant'
                ) {
                  const sKey = meta.key;
                  const sDraft = ratesDraft[sKey];
                  const sDefaults = DEFAULT_SCHEMA2_SERVICES[sKey];

                  return (
                    <section
                      key={sKey}
                      id={`rate-card-${sKey}`}
                      className="bg-white dark:bg-zinc-900 border border-gray-200 dark:border-zinc-800 rounded-2xl p-4 sm:p-5 shadow-xs space-y-4"
                    >
                      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-3 border-b border-gray-100 dark:border-zinc-800">
                        <div className="flex items-center gap-3">
                          <div className="p-2.5 rounded-xl bg-amber-100 dark:bg-amber-950/50 text-amber-700 dark:text-amber-400">
                            <Icon className="w-5 h-5" />
                          </div>
                          <div>
                            <h3 className="text-sm sm:text-base font-extrabold text-gray-900 dark:text-white">
                              {meta.label}
                            </h3>
                            <p className="text-xs text-gray-500 dark:text-zinc-400">
                              {meta.subtitle}
                            </p>
                          </div>
                        </div>

                        <span className="text-[11px] font-mono text-gray-400 self-start sm:self-center">
                          services.{sKey}
                        </span>
                      </div>

                      {renderServiceFormSections({
                        svcKey: sKey,
                        draft: sDraft,
                        defaults: sDefaults,
                        pickupTitle: meta.pickupTitle,
                        serviceFeeWho: meta.serviceFeeWho,
                        serviceFeePercentHint: meta.serviceFeePercentHint,
                        supportsFreeDelivery: meta.supportsFreeDelivery,
                        onChange: (updater) => updateStandardServiceDraft(sKey, updater)
                      })}
                    </section>
                  );
                }

                // Parcel Card with Motorcycle & Sedan sub-tabs
                if (meta.key === 'parcel') {
                  const pDraft = ratesDraft.parcel[parcelSubTab];
                  const pDefaults = DEFAULT_SCHEMA2_SERVICES.parcel[parcelSubTab];

                  return (
                    <section
                      key="parcel"
                      id="rate-card-parcel"
                      className="bg-white dark:bg-zinc-900 border border-gray-200 dark:border-zinc-800 rounded-2xl p-4 sm:p-5 shadow-xs space-y-4"
                    >
                      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-3 border-b border-gray-100 dark:border-zinc-800">
                        <div className="flex items-center gap-3">
                          <div className="p-2.5 rounded-xl bg-amber-100 dark:bg-amber-950/50 text-amber-700 dark:text-amber-400">
                            <Icon className="w-5 h-5" />
                          </div>
                          <div>
                            <h3 className="text-sm sm:text-base font-extrabold text-gray-900 dark:text-white">
                              {meta.label}
                            </h3>
                            <p className="text-xs text-gray-500 dark:text-zinc-400">
                              {meta.subtitle}
                            </p>
                          </div>
                        </div>

                        <span className="text-[11px] font-mono text-gray-400 self-start sm:self-center">
                          services.parcel.{parcelSubTab}
                        </span>
                      </div>

                      {/* Parcel Vehicle Sub-Tabs */}
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 p-1.5 rounded-xl bg-gray-100 dark:bg-zinc-800 border border-gray-200 dark:border-zinc-700">
                        <button
                          type="button"
                          onClick={() => setParcelSubTab('motorcycle')}
                          className={`py-2 px-3 rounded-lg text-xs font-extrabold transition-all flex items-center justify-between gap-2 ${
                            parcelSubTab === 'motorcycle'
                              ? 'bg-white dark:bg-zinc-900 text-gray-900 dark:text-white shadow-xs border border-amber-300 dark:border-amber-700'
                              : 'text-gray-600 dark:text-zinc-400 hover:text-gray-900 dark:hover:text-white'
                          }`}
                        >
                          <span className="flex items-center gap-2">
                            <Bike className="w-4 h-4 text-amber-500 shrink-0" />
                            <span>Motorcycle</span>
                          </span>
                          <span
                            className={`px-1.5 py-0.5 rounded text-[9px] font-black shrink-0 ${
                              ratesDraft.parcel.motorcycle.active !== false
                                ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300'
                                : 'bg-gray-200 text-gray-600 dark:bg-zinc-700 dark:text-zinc-300'
                            }`}
                          >
                            {ratesDraft.parcel.motorcycle.active !== false ? 'ON' : 'OFF'}
                          </span>
                        </button>
                        <button
                          type="button"
                          onClick={() => setParcelSubTab('sedan')}
                          className={`py-2 px-3 rounded-lg text-xs font-extrabold transition-all flex items-center justify-between gap-2 ${
                            parcelSubTab === 'sedan'
                              ? 'bg-white dark:bg-zinc-900 text-gray-900 dark:text-white shadow-xs border border-amber-300 dark:border-amber-700'
                              : 'text-gray-600 dark:text-zinc-400 hover:text-gray-900 dark:hover:text-white'
                          }`}
                        >
                          <span className="flex items-center gap-2">
                            <Car className="w-4 h-4 text-blue-500 shrink-0" />
                            <span>Sedan (4 and 8 wheel cars)</span>
                          </span>
                          <span
                            className={`px-1.5 py-0.5 rounded text-[9px] font-black shrink-0 ${
                              ratesDraft.parcel.sedan.active !== false
                                ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300'
                                : 'bg-gray-200 text-gray-600 dark:bg-zinc-700 dark:text-zinc-300'
                            }`}
                          >
                            {ratesDraft.parcel.sedan.active !== false ? 'ON' : 'OFF'}
                          </span>
                        </button>
                      </div>

                      {/* Parcel Active in this city toggle */}
                      <div className="p-3.5 rounded-xl bg-gray-50 dark:bg-zinc-950/60 border border-gray-200 dark:border-zinc-800 flex items-center justify-between gap-3">
                        <div>
                          <span className="text-xs font-extrabold text-gray-900 dark:text-white block">
                            Active in this city ({parcelSubTab === 'motorcycle' ? 'Motorcycle' : 'Sedan'})
                          </span>
                          <span className="text-[11px] text-gray-500 dark:text-zinc-400">
                            Allow customers in {activeCityName} to book Parcel delivery with this vehicle.
                          </span>
                        </div>
                        <button
                          type="button"
                          role="switch"
                          aria-checked={pDraft.active !== false}
                          onClick={() =>
                            updateParcelDraft(parcelSubTab, (prev) => ({
                              ...prev,
                              active: !(prev.active !== false)
                            }))
                          }
                          className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors ${
                            pDraft.active !== false ? 'bg-emerald-500' : 'bg-gray-300 dark:bg-zinc-700'
                          }`}
                        >
                          <span
                            className={`pointer-events-none inline-block h-5 w-5 transform rounded-full bg-white shadow-md transition ${
                              pDraft.active !== false ? 'translate-x-5' : 'translate-x-0'
                            }`}
                          />
                        </button>
                      </div>

                      {renderServiceFormSections({
                        svcKey: 'parcel',
                        draft: pDraft,
                        defaults: pDefaults,
                        pickupTitle: meta.pickupTitle,
                        serviceFeeWho: meta.serviceFeeWho,
                        serviceFeePercentHint: meta.serviceFeePercentHint,
                        supportsFreeDelivery: false,
                        extraDeliveryField: (
                          <RateNumberField
                            label="Max weight (kg)"
                            value={pDraft.maxWeightKg}
                            defaultValue={pDefaults.maxWeightKg}
                            defaultText={`${pDefaults.maxWeightKg} kg`}
                            unitSuffix="kg"
                            onChange={(val) =>
                              updateParcelDraft(parcelSubTab, (prev) => ({
                                ...prev,
                                maxWeightKg: val
                              }))
                            }
                          />
                        ),
                        onChange: (updater) =>
                          updateParcelDraft(parcelSubTab, (prev) => ({
                            ...prev,
                            ...updater(prev)
                          }))
                      })}
                    </section>
                  );
                }

                // Taxi Card with 4 vehicle sub-tabs + "Active in this city" switch
                const tDraft = ratesDraft.taxi[taxiSubTab];
                const tDefaults = DEFAULT_SCHEMA2_SERVICES.taxi[taxiSubTab];

                return (
                  <section
                    key="taxi"
                    id="rate-card-taxi"
                    className="bg-white dark:bg-zinc-900 border border-gray-200 dark:border-zinc-800 rounded-2xl p-4 sm:p-5 shadow-xs space-y-4"
                  >
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-3 border-b border-gray-100 dark:border-zinc-800">
                      <div className="flex items-center gap-3">
                        <div className="p-2.5 rounded-xl bg-amber-100 dark:bg-amber-950/50 text-amber-700 dark:text-amber-400">
                          <Icon className="w-5 h-5" />
                        </div>
                        <div>
                          <h3 className="text-sm sm:text-base font-extrabold text-gray-900 dark:text-white">
                            {meta.label}
                          </h3>
                          <p className="text-xs text-gray-500 dark:text-zinc-400">
                            {meta.subtitle}
                          </p>
                        </div>
                      </div>

                      <span className="text-[11px] font-mono text-gray-400 self-start sm:self-center">
                        services.taxi.{taxiSubTab}
                      </span>
                    </div>

                    {/* Taxi Vehicle Sub-Tabs */}
                    <div className="grid grid-cols-2 lg:grid-cols-4 gap-2 p-1.5 rounded-xl bg-gray-100 dark:bg-zinc-800 border border-gray-200 dark:border-zinc-700">
                      {VEHICLE_TYPES.map((vt) => {
                        const isSelected = taxiSubTab === vt.id;
                        const isActive = ratesDraft.taxi[vt.id].active !== false;
                        return (
                          <button
                            key={vt.id}
                            type="button"
                            onClick={() => setTaxiSubTab(vt.id)}
                            className={`py-2 px-3 rounded-lg text-xs font-extrabold transition-all flex items-center justify-between gap-2 ${
                              isSelected
                                ? 'bg-white dark:bg-zinc-900 text-gray-900 dark:text-white shadow-xs border border-amber-300 dark:border-amber-700'
                                : 'text-gray-600 dark:text-zinc-400 hover:text-gray-900 dark:hover:text-white'
                            }`}
                          >
                            <span className="truncate">{vt.name}</span>
                            <span
                              className={`px-1.5 py-0.5 rounded text-[9px] font-black shrink-0 ${
                                isActive
                                  ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300'
                                  : 'bg-gray-200 text-gray-600 dark:bg-zinc-700 dark:text-zinc-300'
                              }`}
                            >
                              {isActive ? 'ON' : 'OFF'}
                            </span>
                          </button>
                        );
                      })}
                    </div>

                    {/* Active in this city toggle */}
                    <div className="p-3.5 rounded-xl bg-gray-50 dark:bg-zinc-950/60 border border-gray-200 dark:border-zinc-800 flex items-center justify-between gap-3">
                      <div>
                        <span className="text-xs font-extrabold text-gray-900 dark:text-white block">
                          Active in this city ({VEHICLE_TYPES.find((v) => v.id === taxiSubTab)?.name})
                        </span>
                        <span className="text-[11px] text-gray-500 dark:text-zinc-400">
                          Allow customers in {activeCityName} to book this Taxi vehicle type.
                        </span>
                      </div>
                      <button
                        type="button"
                        role="switch"
                        aria-checked={tDraft.active !== false}
                        onClick={() =>
                          updateTaxiDraft(taxiSubTab, (prev) => ({
                            ...prev,
                            active: !(prev.active !== false)
                          }))
                        }
                        className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors ${
                          tDraft.active !== false ? 'bg-emerald-500' : 'bg-gray-300 dark:bg-zinc-700'
                        }`}
                      >
                        <span
                          className={`pointer-events-none inline-block h-5 w-5 transform rounded-full bg-white shadow-md transition ${
                            tDraft.active !== false ? 'translate-x-5' : 'translate-x-0'
                          }`}
                        />
                      </button>
                    </div>

                    {renderServiceFormSections({
                      svcKey: 'taxi',
                      draft: tDraft,
                      defaults: tDefaults,
                      pickupTitle: meta.pickupTitle,
                      serviceFeeWho: meta.serviceFeeWho,
                      serviceFeePercentHint: meta.serviceFeePercentHint,
                      supportsFreeDelivery: false,
                      extraDeliveryField: (
                        <RateNumberField
                          label="Per extra stop fee"
                          value={tDraft.extraStopFee}
                          defaultValue={tDefaults.extraStopFee}
                          defaultText={`₱${tDefaults.extraStopFee}`}
                          unitPrefix="₱"
                          onChange={(val) =>
                            updateTaxiDraft(taxiSubTab, (prev) => ({
                              ...prev,
                              extraStopFee: val
                            }))
                          }
                        />
                      ),
                      onChange: (updater) =>
                        updateTaxiDraft(taxiSubTab, (prev) => ({
                          ...prev,
                          ...updater(prev)
                        }))
                    })}
                  </section>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* TAB 2: COMMISSION (settings/commission) */}
      {activeTab === 'commission' && (
        <div className="bg-white dark:bg-zinc-900 border border-gray-200 dark:border-zinc-800 rounded-2xl p-4 sm:p-6 shadow-xs space-y-6">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-gray-100 dark:border-zinc-800">
            <div className="space-y-1">
              <div className="flex items-center gap-2 flex-wrap">
                <h2 className="text-base sm:text-lg font-extrabold text-gray-900 dark:text-white">
                  Commission Fee Rules
                </h2>
                {!commissionDocExists && !loadingCommission && (
                  <span className="px-2 py-0.5 rounded-full text-[10px] font-extrabold bg-amber-100 text-amber-800 dark:bg-amber-950/70 dark:text-amber-300 border border-amber-300 dark:border-amber-800">
                    Using defaults (not yet saved)
                  </span>
                )}
                {commissionDirty && (
                  <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-50 text-amber-800 dark:bg-amber-950/50 dark:text-amber-300 border border-amber-300">
                    <span className="w-2 h-2 rounded-full bg-amber-500 animate-pulse" />
                    Unsaved changes
                  </span>
                )}
              </div>
              <p className="text-xs text-gray-500 dark:text-zinc-400">
                Platform-wide rider batch commission rates and default merchant commission rate saved in{' '}
                <code className="font-mono text-amber-600">settings/commission</code>.
              </p>
            </div>

            <button
              type="button"
              onClick={() => setConfirmSaveCommissionOpen(true)}
              disabled={savingCommission || loadingCommission}
              className="delivio-btn-yellow px-4 py-2 rounded-xl text-xs font-extrabold flex items-center gap-1.5 shadow-xs self-start sm:self-auto"
            >
              {savingCommission ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <Save className="w-4 h-4" />
              )}
              <span>Save Commission</span>
            </button>
          </div>

          {loadingCommission ? (
            <div className="py-10 flex items-center justify-center gap-2 text-xs text-gray-500">
              <Loader2 className="w-5 h-5 animate-spin text-amber-500" />
              <span>Loading settings/commission...</span>
            </div>
          ) : (
            <div className="space-y-6">
              {/* Rider commission fee */}
              <div className="p-4 sm:p-5 rounded-2xl bg-gray-50/80 dark:bg-zinc-950/60 border border-gray-200 dark:border-zinc-800 space-y-4">
                <div>
                  <h3 className="text-sm font-extrabold text-gray-900 dark:text-white flex items-center gap-2">
                    <Wallet className="w-4 h-4 text-amber-500" />
                    <span>Rider commission fee</span>
                  </h3>
                  <p className="text-xs text-gray-500 dark:text-zinc-400 mt-0.5">
                    Applied to <strong className="text-gray-800 dark:text-zinc-200">(delivery fee + pick up fee)</strong> based on the booking number inside the rider&apos;s batch.
                  </p>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                  <div className="p-3.5 rounded-xl bg-white dark:bg-zinc-900 border border-gray-200 dark:border-zinc-800">
                    <label className="block text-xs font-bold text-gray-700 dark:text-zinc-300 mb-1">
                      Single booking or first booking (%)
                    </label>
                    <input
                      type="number"
                      min="0"
                      max="100"
                      step="0.5"
                      value={commissionForm.rider.single}
                      onChange={(e) =>
                        setCommissionForm((prev) => ({
                          ...prev,
                          rider: { ...prev.rider, single: Math.max(0, Number(e.target.value)) }
                        }))
                      }
                      className="w-full px-3 py-2 rounded-xl border border-gray-300 dark:border-zinc-700 bg-white dark:bg-zinc-800 text-sm font-extrabold text-gray-900 dark:text-white"
                    />
                    <span className="text-[10px] text-gray-400 mt-1 block">
                      Default: 10% (`rider.single`)
                    </span>
                  </div>

                  <div className="p-3.5 rounded-xl bg-white dark:bg-zinc-900 border border-gray-200 dark:border-zinc-800">
                    <label className="block text-xs font-bold text-gray-700 dark:text-zinc-300 mb-1">
                      2nd booking in a batch (%)
                    </label>
                    <input
                      type="number"
                      min="0"
                      max="100"
                      step="0.5"
                      value={commissionForm.rider.second}
                      onChange={(e) =>
                        setCommissionForm((prev) => ({
                          ...prev,
                          rider: { ...prev.rider, second: Math.max(0, Number(e.target.value)) }
                        }))
                      }
                      className="w-full px-3 py-2 rounded-xl border border-gray-300 dark:border-zinc-700 bg-white dark:bg-zinc-800 text-sm font-extrabold text-gray-900 dark:text-white"
                    />
                    <span className="text-[10px] text-gray-400 mt-1 block">
                      Default: 20% (`rider.second`)
                    </span>
                  </div>

                  <div className="p-3.5 rounded-xl bg-white dark:bg-zinc-900 border border-gray-200 dark:border-zinc-800">
                    <label className="block text-xs font-bold text-gray-700 dark:text-zinc-300 mb-1">
                      3rd booking or later (%)
                    </label>
                    <input
                      type="number"
                      min="0"
                      max="100"
                      step="0.5"
                      value={commissionForm.rider.thirdPlus}
                      onChange={(e) =>
                        setCommissionForm((prev) => ({
                          ...prev,
                          rider: { ...prev.rider, thirdPlus: Math.max(0, Number(e.target.value)) }
                        }))
                      }
                      className="w-full px-3 py-2 rounded-xl border border-gray-300 dark:border-zinc-700 bg-white dark:bg-zinc-800 text-sm font-extrabold text-gray-900 dark:text-white"
                    />
                    <span className="text-[10px] text-gray-400 mt-1 block">
                      Default: 30% (`rider.thirdPlus`)
                    </span>
                  </div>
                </div>

                {/* Worked Example */}
                <div className="p-3.5 rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800/60 text-xs text-amber-950 dark:text-amber-200 space-y-1">
                  <div className="font-extrabold">Worked example:</div>
                  <div>
                    Delivery fee ₱60 + pick up ₱10 = ₱70; 2nd booking 20% = ₱14 commission, rider gets ₱56.
                  </div>
                  {commissionForm.rider.second !== 20 && (
                    <div className="text-[11px] text-amber-800 dark:text-amber-300">
                      With your current 2nd booking rate ({commissionForm.rider.second}%): ₱70 ×{' '}
                      {commissionForm.rider.second}% = ₱
                      {((70 * commissionForm.rider.second) / 100).toFixed(2)} commission, rider gets ₱
                      {(70 - (70 * commissionForm.rider.second) / 100).toFixed(2)}.
                    </div>
                  )}
                </div>
              </div>

              {/* Merchant commission fee */}
              <div className="p-4 sm:p-5 rounded-2xl bg-gray-50/80 dark:bg-zinc-950/60 border border-gray-200 dark:border-zinc-800 space-y-3">
                <div>
                  <h3 className="text-sm font-extrabold text-gray-900 dark:text-white flex items-center gap-2">
                    <Store className="w-4 h-4 text-amber-500" />
                    <span>Merchant commission fee</span>
                  </h3>
                  <p className="text-xs text-gray-500 dark:text-zinc-400 mt-0.5">
                    Default rate used by every shop without its own custom rate. Applied to items subtotal after merchant-funded vouchers.
                  </p>
                </div>

                <div className="max-w-xs p-3.5 rounded-xl bg-white dark:bg-zinc-900 border border-gray-200 dark:border-zinc-800">
                  <label className="block text-xs font-bold text-gray-700 dark:text-zinc-300 mb-1">
                    Default merchant rate (%)
                  </label>
                  <input
                    type="number"
                    min="0"
                    max="100"
                    step="0.5"
                    value={commissionForm.merchantDefault}
                    onChange={(e) =>
                      setCommissionForm((prev) => ({
                        ...prev,
                        merchantDefault: Math.max(0, Number(e.target.value))
                      }))
                    }
                    className="w-full px-3 py-2 rounded-xl border border-gray-300 dark:border-zinc-700 bg-white dark:bg-zinc-800 text-sm font-extrabold text-amber-600 dark:text-amber-400"
                  />
                  <span className="text-[10px] text-gray-400 mt-1 block">
                    Default: 15% (`merchantDefault`)
                  </span>
                </div>
              </div>

              {/* Short note explaining Service fee vs Commission fee vs Instant */}
              <div className="p-4 rounded-2xl bg-blue-50/70 dark:bg-blue-950/20 border border-blue-200 dark:border-blue-900/50 text-xs text-blue-950 dark:text-blue-200 space-y-1.5">
                <div className="font-extrabold">How fees &amp; commissions work together</div>
                <ul className="list-disc pl-4 space-y-1 text-[11px] text-blue-900/90 dark:text-blue-300/90">
                  <li>
                    <strong>Service fee (customer):</strong> Charged to the customer on Food, Mart, Pabili, Parcel, and Taxi orders.
                  </li>
                  <li>
                    <strong>Commission fee (merchant and rider):</strong> Merchant commission applies to the shop&apos;s items subtotal after merchant-funded vouchers; rider commission applies to (delivery fee + pick up fee) by batch booking number.
                  </li>
                  <li>
                    <strong>Delivio Instant:</strong> Instant merchants pay both the delivery fee and the service fee directly (no service fee charged to the customer).
                  </li>
                </ul>
              </div>
            </div>
          )}
        </div>
      )}

      {/* TAB 3: SIMULATOR */}
      {activeTab === 'simulator' && (
        <div className="space-y-5">
          {/* Simulator Inputs Card */}
          <div className="bg-white dark:bg-zinc-900 border border-gray-200 dark:border-zinc-800 rounded-2xl p-4 sm:p-5 shadow-xs space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-3 border-b border-gray-100 dark:border-zinc-800">
              <div>
                <h2 className="text-base sm:text-lg font-extrabold text-gray-900 dark:text-white flex items-center gap-2">
                  <Calculator className="w-5 h-5 text-amber-500" />
                  <span>Pricing &amp; Margin Simulator</span>
                </h2>
                <p className="text-xs text-gray-500 dark:text-zinc-400">
                  Test Schema 2 delivery, pick up, service fees, VAT, commissions, and platform margin across every service.
                </p>
              </div>
              {!simCityIsSchema2 && (
                <span className="px-2.5 py-1 rounded-lg text-[11px] font-bold bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300 border border-amber-300 self-start sm:self-center">
                  Previewing with migrated/default values (city not yet Schema 2)
                </span>
              )}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5 text-xs">
              {/* City */}
              <div>
                <label className="block font-bold text-gray-600 dark:text-zinc-400 uppercase text-[10px] mb-1">
                  City
                </label>
                <select
                  value={simCityId}
                  onChange={(e) => setSimCityId(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl border border-gray-300 dark:border-zinc-700 bg-white dark:bg-zinc-800 font-bold text-gray-900 dark:text-white"
                >
                  {cities.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </div>

              {/* Service */}
              <div>
                <label className="block font-bold text-gray-600 dark:text-zinc-400 uppercase text-[10px] mb-1">
                  Service
                </label>
                <select
                  value={simService}
                  onChange={(e) => setSimService(e.target.value as Schema2ServiceKey)}
                  className="w-full px-3 py-2 rounded-xl border border-gray-300 dark:border-zinc-700 bg-white dark:bg-zinc-800 font-bold text-gray-900 dark:text-white"
                >
                  {SERVICE_META.map((s) => (
                    <option key={s.key} value={s.key}>
                      {s.label}
                    </option>
                  ))}
                </select>
              </div>

              {/* Vehicle (Parcel or Taxi) */}
              {simService === 'parcel' && (
                <div>
                  <label className="block font-bold text-gray-600 dark:text-zinc-400 uppercase text-[10px] mb-1">
                    Parcel Vehicle
                  </label>
                  <select
                    value={simParcelVehicle}
                    onChange={(e) => setSimParcelVehicle(e.target.value as ParcelSubVehicle)}
                    className="w-full px-3 py-2 rounded-xl border border-gray-300 dark:border-zinc-700 bg-white dark:bg-zinc-800 font-bold text-gray-900 dark:text-white"
                  >
                    <option value="motorcycle">Motorcycle</option>
                    <option value="sedan">Sedan (4 &amp; 8 wheel)</option>
                  </select>
                </div>
              )}

              {simService === 'taxi' && (
                <div>
                  <label className="block font-bold text-gray-600 dark:text-zinc-400 uppercase text-[10px] mb-1">
                    Taxi Vehicle
                  </label>
                  <select
                    value={simTaxiVehicle}
                    onChange={(e) => setSimTaxiVehicle(e.target.value as VehicleType)}
                    className="w-full px-3 py-2 rounded-xl border border-gray-300 dark:border-zinc-700 bg-white dark:bg-zinc-800 font-bold text-gray-900 dark:text-white"
                  >
                    {VEHICLE_TYPES.map((vt) => (
                      <option key={vt.id} value={vt.id}>
                        {vt.name}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              {/* Booking number in batch */}
              <div>
                <label className="block font-bold text-gray-600 dark:text-zinc-400 uppercase text-[10px] mb-1">
                  Booking # in Batch
                </label>
                <div className="grid grid-cols-3 gap-1.5">
                  {([
                    { id: 1, label: '1st' },
                    { id: 2, label: '2nd' },
                    { id: 3, label: '3rd+' }
                  ] as const).map((b) => (
                    <button
                      key={b.id}
                      type="button"
                      onClick={() => setSimBookingNumber(b.id)}
                      className={`py-2 rounded-xl text-xs font-extrabold border transition-colors ${
                        simBookingNumber === b.id
                          ? 'bg-amber-400 text-black border-amber-400'
                          : 'bg-gray-50 dark:bg-zinc-800 border-gray-200 dark:border-zinc-700 text-gray-700 dark:text-zinc-300'
                      }`}
                    >
                      {b.label}
                    </button>
                  ))}
                </div>
              </div>

              {/* Trip distance */}
              <div>
                <label className="block font-bold text-gray-600 dark:text-zinc-400 uppercase text-[10px] mb-1">
                  Trip Distance (pickup to drop-off, km)
                </label>
                <input
                  type="number"
                  min="0"
                  step="0.5"
                  value={simTripKm}
                  onChange={(e) => setSimTripKm(Math.max(0, Number(e.target.value)))}
                  className="w-full px-3 py-2 rounded-xl border border-gray-300 dark:border-zinc-700 bg-white dark:bg-zinc-800 font-bold text-gray-900 dark:text-white"
                />
              </div>

              {/* Pick up distance */}
              <div>
                <label className="block font-bold text-gray-600 dark:text-zinc-400 uppercase text-[10px] mb-1">
                  Pick Up Distance (rider to pickup, km)
                </label>
                <input
                  type="number"
                  min="0"
                  step="0.2"
                  value={simPickupKm}
                  onChange={(e) => setSimPickupKm(Math.max(0, Number(e.target.value)))}
                  className="w-full px-3 py-2 rounded-xl border border-gray-300 dark:border-zinc-700 bg-white dark:bg-zinc-800 font-bold text-gray-900 dark:text-white"
                />
              </div>

              {/* Cart subtotal (Food, Mart, Pabili) */}
              {(simService === 'food' || simService === 'convenience' || simService === 'pabili') && (
                <div>
                  <label className="block font-bold text-gray-600 dark:text-zinc-400 uppercase text-[10px] mb-1">
                    Cart Subtotal (₱)
                  </label>
                  <input
                    type="number"
                    min="0"
                    step="10"
                    value={simItemsSubtotal}
                    onChange={(e) => setSimItemsSubtotal(Math.max(0, Number(e.target.value)))}
                    className="w-full px-3 py-2 rounded-xl border border-gray-300 dark:border-zinc-700 bg-white dark:bg-zinc-800 font-bold text-gray-900 dark:text-white"
                  />
                </div>
              )}

              {/* Merchant voucher (Food, Mart) */}
              {(simService === 'food' || simService === 'convenience') && (
                <div>
                  <label className="block font-bold text-gray-600 dark:text-zinc-400 uppercase text-[10px] mb-1">
                    Merchant Voucher (₱)
                  </label>
                  <input
                    type="number"
                    min="0"
                    step="5"
                    value={simMerchantVoucher}
                    onChange={(e) => setSimMerchantVoucher(Math.max(0, Number(e.target.value)))}
                    className="w-full px-3 py-2 rounded-xl border border-gray-300 dark:border-zinc-700 bg-white dark:bg-zinc-800 font-bold text-gray-900 dark:text-white"
                  />
                </div>
              )}

              {/* Tip */}
              {simService !== 'instant' && (
                <div>
                  <label className="block font-bold text-gray-600 dark:text-zinc-400 uppercase text-[10px] mb-1">
                    Rider Tip (₱)
                  </label>
                  <input
                    type="number"
                    min="0"
                    step="5"
                    value={simTip}
                    onChange={(e) => setSimTip(Math.max(0, Number(e.target.value)))}
                    className="w-full px-3 py-2 rounded-xl border border-gray-300 dark:border-zinc-700 bg-white dark:bg-zinc-800 font-bold text-gray-900 dark:text-white"
                  />
                </div>
              )}

              {/* Extra stops (Taxi) */}
              {simService === 'taxi' && (
                <div>
                  <label className="block font-bold text-gray-600 dark:text-zinc-400 uppercase text-[10px] mb-1">
                    Extra Stops
                  </label>
                  <input
                    type="number"
                    min="0"
                    max="10"
                    step="1"
                    value={simExtraStops}
                    onChange={(e) => setSimExtraStops(Math.max(0, Number(e.target.value)))}
                    className="w-full px-3 py-2 rounded-xl border border-gray-300 dark:border-zinc-700 bg-white dark:bg-zinc-800 font-bold text-gray-900 dark:text-white"
                  />
                </div>
              )}

              {/* Delivery option (Food & Mart) */}
              {(simService === 'food' || simService === 'convenience') && (
                <div>
                  <label className="block font-bold text-gray-600 dark:text-zinc-400 uppercase text-[10px] mb-1">
                    Delivery Option
                  </label>
                  <div className="grid grid-cols-3 gap-1.5">
                    {(['priority', 'standard', 'saver'] as DeliveryOptionType[]).map((opt) => (
                      <button
                        key={opt}
                        type="button"
                        onClick={() => setSimDeliveryOption(opt)}
                        className={`py-2 rounded-xl text-xs font-extrabold capitalize border transition-colors ${
                          simDeliveryOption === opt
                            ? 'bg-amber-400 text-black border-amber-400'
                            : 'bg-gray-50 dark:bg-zinc-800 border-gray-200 dark:border-zinc-700 text-gray-700 dark:text-zinc-300'
                        }`}
                      >
                        {opt}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {/* Peak & Night toggles */}
              <div className="flex items-end gap-2">
                <button
                  type="button"
                  onClick={() => setSimIsPeak((v) => !v)}
                  className={`flex-1 py-2 px-3 rounded-xl text-xs font-extrabold border transition-colors ${
                    simIsPeak
                      ? 'bg-amber-400 text-black border-amber-400'
                      : 'bg-gray-50 dark:bg-zinc-800 border-gray-200 dark:border-zinc-700 text-gray-700 dark:text-zinc-300'
                  }`}
                >
                  Peak {simIsPeak ? 'ON' : 'OFF'}
                </button>
                <button
                  type="button"
                  onClick={() => setSimIsNight((v) => !v)}
                  className={`flex-1 py-2 px-3 rounded-xl text-xs font-extrabold border transition-colors ${
                    simIsNight
                      ? 'bg-indigo-600 text-white border-indigo-600'
                      : 'bg-gray-50 dark:bg-zinc-800 border-gray-200 dark:border-zinc-700 text-gray-700 dark:text-zinc-300'
                  }`}
                >
                  Night {simIsNight ? 'ON' : 'OFF'}
                </button>
              </div>
            </div>
          </div>

          {/* Negative platform margin warning */}
          {simulation.platformKeeps < 0 && (
            <div className="p-4 rounded-2xl bg-red-50 dark:bg-red-950/40 border-2 border-red-400 dark:border-red-700 flex items-start gap-3 text-xs text-red-900 dark:text-red-200">
              <ShieldAlert className="w-5 h-5 text-red-600 shrink-0 mt-0.5" />
              <div>
                <div className="font-black text-sm text-red-700 dark:text-red-300">
                  Negative Platform Margin Warning (-₱{Math.abs(simulation.platformKeeps).toFixed(2)})
                </div>
                <p className="mt-0.5">
                  The platform pick up fee (₱{simulation.pickupFee.toFixed(2)}) and/or free-delivery subsidy (₱
                  {simulation.freeDeliverySubsidy.toFixed(2)}) exceed service fee + commissions collected on this scenario.
                </p>
              </div>
            </div>
          )}

          {/* 4 Output Columns */}
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-4">
            {/* Column 1: Customer pays */}
            <div className="bg-white dark:bg-zinc-900 border border-gray-200 dark:border-zinc-800 rounded-2xl p-4 shadow-xs flex flex-col justify-between space-y-4">
              <div className="space-y-3">
                <div className="flex items-center justify-between pb-2 border-b border-gray-100 dark:border-zinc-800">
                  <h3 className="font-extrabold text-sm text-gray-900 dark:text-white">
                    Customer pays
                  </h3>
                  <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-blue-100 text-blue-800 dark:bg-blue-950 dark:text-blue-300">
                    {simService === 'instant' ? 'Merchant-paid' : 'Checkout'}
                  </span>
                </div>

                {simService === 'instant' ? (
                  <p className="text-xs text-gray-500 dark:text-zinc-400">
                    For Delivio Instant, delivery fee and service fee are billed to the merchant.
                  </p>
                ) : (
                  <div className="space-y-1.5 text-xs">
                    <div className="flex justify-between text-gray-600 dark:text-zinc-400">
                      <span>Items{simulation.merchantVoucherDeducted > 0 ? ' (after voucher)' : ''}</span>
                      <span className="font-semibold text-gray-900 dark:text-white tabular-nums">
                        ₱{simulation.customerItems.toFixed(2)}
                      </span>
                    </div>
                    <div className="flex justify-between text-gray-600 dark:text-zinc-400">
                      <span>
                        Delivery fee
                        {simulation.freeDeliveryApplied && (
                          <span className="ml-1 text-[10px] font-bold text-emerald-600">(Free)</span>
                        )}
                      </span>
                      <span className="font-semibold text-gray-900 dark:text-white tabular-nums">
                        ₱{simulation.customerDeliveryFee.toFixed(2)}
                      </span>
                    </div>
                    <div className="flex justify-between text-gray-600 dark:text-zinc-400">
                      <span>Service fee</span>
                      <span className="font-semibold text-gray-900 dark:text-white tabular-nums">
                        ₱{simulation.customerServiceFee.toFixed(2)}
                      </span>
                    </div>
                    <div className="flex justify-between text-gray-600 dark:text-zinc-400">
                      <span>Tip</span>
                      <span className="font-semibold text-gray-900 dark:text-white tabular-nums">
                        ₱{simTip.toFixed(2)}
                      </span>
                    </div>
                    <div className="flex justify-between text-gray-600 dark:text-zinc-400">
                      <span>
                        VAT ({vatConfig.enabled ? `${vatConfig.percent}% ${vatConfig.base}` : 'Off'})
                      </span>
                      <span className="font-semibold text-gray-900 dark:text-white tabular-nums">
                        {vatConfig.enabled
                          ? simulation.vatIncludedInPrice
                            ? `₱${simulation.vatAmount.toFixed(2)} (incl.)`
                            : `₱${simulation.vatAmount.toFixed(2)}`
                          : '₱0.00'}
                      </span>
                    </div>
                  </div>
                )}
              </div>

              <div className="pt-3 border-t border-gray-200 dark:border-zinc-800 flex items-baseline justify-between">
                <span className="text-xs font-extrabold text-gray-700 dark:text-zinc-300">
                  Total Paid
                </span>
                <span className="text-lg font-black text-blue-600 dark:text-blue-400 tabular-nums">
                  ₱{simulation.customerTotal.toFixed(2)}
                </span>
              </div>
            </div>

            {/* Column 2: Merchant gets / Merchant pays */}
            <div className="bg-white dark:bg-zinc-900 border border-gray-200 dark:border-zinc-800 rounded-2xl p-4 shadow-xs flex flex-col justify-between space-y-4">
              <div className="space-y-3">
                <div className="flex items-center justify-between pb-2 border-b border-gray-100 dark:border-zinc-800">
                  <h3 className="font-extrabold text-sm text-gray-900 dark:text-white">
                    {simService === 'instant' ? 'Merchant pays' : 'Merchant gets'}
                  </h3>
                  <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300">
                    {simService === 'instant'
                      ? 'Instant Dispatch'
                      : simService === 'food' || simService === 'convenience'
                      ? `${simulation.merchantCommissionRate}% Comm.`
                      : 'No Merchant'}
                  </span>
                </div>

                {simService === 'instant' ? (
                  <div className="space-y-1.5 text-xs">
                    <div className="flex justify-between text-gray-600 dark:text-zinc-400">
                      <span>Delivery fee</span>
                      <span className="font-semibold text-gray-900 dark:text-white tabular-nums">
                        ₱{simulation.computedDeliveryFee.toFixed(2)}
                      </span>
                    </div>
                    <div className="flex justify-between text-gray-600 dark:text-zinc-400">
                      <span>Service fee</span>
                      <span className="font-semibold text-gray-900 dark:text-white tabular-nums">
                        ₱{simulation.serviceFeeAmount.toFixed(2)}
                      </span>
                    </div>
                  </div>
                ) : simService === 'food' || simService === 'convenience' ? (
                  <div className="space-y-1.5 text-xs">
                    <div className="flex justify-between text-gray-600 dark:text-zinc-400">
                      <span>Items subtotal</span>
                      <span className="font-semibold text-gray-900 dark:text-white tabular-nums">
                        ₱{simulation.merchantItemsGross.toFixed(2)}
                      </span>
                    </div>
                    <div className="flex justify-between text-red-600 dark:text-red-400">
                      <span>Merchant voucher</span>
                      <span className="font-semibold tabular-nums">
                        -₱{simulation.merchantVoucherDeducted.toFixed(2)}
                      </span>
                    </div>
                    <div className="flex justify-between text-red-600 dark:text-red-400">
                      <span>Commission ({simulation.merchantCommissionRate}%)</span>
                      <span className="font-semibold tabular-nums">
                        -₱{simulation.merchantCommissionAmount.toFixed(2)}
                      </span>
                    </div>
                  </div>
                ) : (
                  <p className="text-xs text-gray-500 dark:text-zinc-400">
                    No partnered merchant payout for {SERVICE_META.find((m) => m.key === simService)?.label}.
                  </p>
                )}
              </div>

              <div className="pt-3 border-t border-gray-200 dark:border-zinc-800 flex items-baseline justify-between">
                <span className="text-xs font-extrabold text-gray-700 dark:text-zinc-300">
                  {simService === 'instant' ? 'Merchant Pays' : 'Merchant Net'}
                </span>
                <span
                  className={`text-lg font-black tabular-nums ${
                    simService === 'instant'
                      ? 'text-red-600 dark:text-red-400'
                      : 'text-amber-600 dark:text-amber-400'
                  }`}
                >
                  ₱{(simService === 'instant' ? simulation.merchantPaysTotal : simulation.merchantNet).toFixed(2)}
                </span>
              </div>
            </div>

            {/* Column 3: Rider gets */}
            <div className="bg-white dark:bg-zinc-900 border border-gray-200 dark:border-zinc-800 rounded-2xl p-4 shadow-xs flex flex-col justify-between space-y-4">
              <div className="space-y-3">
                <div className="flex items-center justify-between pb-2 border-b border-gray-100 dark:border-zinc-800">
                  <h3 className="font-extrabold text-sm text-gray-900 dark:text-white">
                    Rider gets
                  </h3>
                  <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300">
                    Booking #{simBookingNumber} ({simulation.riderCommissionRate}%)
                  </span>
                </div>

                <div className="space-y-1.5 text-xs">
                  <div className="flex justify-between text-gray-600 dark:text-zinc-400">
                    <span>Delivery fee</span>
                    <span className="font-semibold text-gray-900 dark:text-white tabular-nums">
                      ₱{simulation.computedDeliveryFee.toFixed(2)}
                    </span>
                  </div>
                  <div className="flex justify-between text-gray-600 dark:text-zinc-400">
                    <span>
                      Pick up fee{simBookingNumber > 1 ? ' (2nd+ booking = ₱0)' : ''}
                    </span>
                    <span className="font-semibold text-gray-900 dark:text-white tabular-nums">
                      ₱{simulation.pickupFee.toFixed(2)}
                    </span>
                  </div>
                  <div className="flex justify-between text-red-600 dark:text-red-400">
                    <span>Rider commission ({simulation.riderCommissionRate}%)</span>
                    <span className="font-semibold tabular-nums">
                      -₱{simulation.riderCommissionAmount.toFixed(2)}
                    </span>
                  </div>
                  <div className="flex justify-between text-emerald-600 dark:text-emerald-400">
                    <span>Tip (100% to rider)</span>
                    <span className="font-semibold tabular-nums">
                      +₱{(simService === 'instant' ? 0 : simTip).toFixed(2)}
                    </span>
                  </div>
                </div>
              </div>

              <div className="pt-3 border-t border-gray-200 dark:border-zinc-800 flex items-baseline justify-between">
                <span className="text-xs font-extrabold text-gray-700 dark:text-zinc-300">
                  Rider Net
                </span>
                <span className="text-lg font-black text-emerald-600 dark:text-emerald-400 tabular-nums">
                  ₱{simulation.riderTotalWithTip.toFixed(2)}
                </span>
              </div>
            </div>

            {/* Column 4: Platform keeps */}
            <div
              className={`rounded-2xl p-4 shadow-xs flex flex-col justify-between space-y-4 border ${
                simulation.platformKeeps < 0
                  ? 'bg-red-50/70 dark:bg-red-950/30 border-red-300 dark:border-red-800'
                  : 'bg-white dark:bg-zinc-900 border-gray-200 dark:border-zinc-800'
              }`}
            >
              <div className="space-y-3">
                <div className="flex items-center justify-between pb-2 border-b border-gray-100 dark:border-zinc-800">
                  <h3 className="font-extrabold text-sm text-gray-900 dark:text-white">
                    Platform keeps
                  </h3>
                  <span
                    className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${
                      simulation.platformKeeps < 0
                        ? 'bg-red-100 text-red-800 dark:bg-red-950 dark:text-red-300'
                        : 'bg-purple-100 text-purple-800 dark:bg-purple-950 dark:text-purple-300'
                    }`}
                  >
                    {simulation.platformKeeps < 0 ? 'Negative Margin' : 'Net Margin'}
                  </span>
                </div>

                <div className="space-y-1.5 text-xs">
                  <div className="flex justify-between text-gray-600 dark:text-zinc-400">
                    <span>Service fee</span>
                    <span className="font-semibold text-gray-900 dark:text-white tabular-nums">
                      +₱{simulation.serviceFeeAmount.toFixed(2)}
                    </span>
                  </div>
                  <div className="flex justify-between text-gray-600 dark:text-zinc-400">
                    <span>Merchant commission</span>
                    <span className="font-semibold text-gray-900 dark:text-white tabular-nums">
                      +₱{simulation.merchantCommissionAmount.toFixed(2)}
                    </span>
                  </div>
                  <div className="flex justify-between text-gray-600 dark:text-zinc-400">
                    <span>Rider commission</span>
                    <span className="font-semibold text-gray-900 dark:text-white tabular-nums">
                      +₱{simulation.riderCommissionAmount.toFixed(2)}
                    </span>
                  </div>
                  <div className="flex justify-between text-red-600 dark:text-red-400">
                    <span>Minus pick up fee</span>
                    <span className="font-semibold tabular-nums">
                      -₱{simulation.pickupFee.toFixed(2)}
                    </span>
                  </div>
                  <div className="flex justify-between text-red-600 dark:text-red-400">
                    <span>Minus free-delivery subsidy</span>
                    <span className="font-semibold tabular-nums">
                      -₱{simulation.freeDeliverySubsidy.toFixed(2)}
                    </span>
                  </div>
                </div>
              </div>

              <div className="pt-3 border-t border-gray-200 dark:border-zinc-800 flex items-baseline justify-between">
                <span className="text-xs font-extrabold text-gray-700 dark:text-zinc-300">
                  Platform Net
                </span>
                <span
                  className={`text-lg font-black tabular-nums ${
                    simulation.platformKeeps < 0
                      ? 'text-red-600 dark:text-red-400'
                      : 'text-purple-600 dark:text-purple-400'
                  }`}
                >
                  {simulation.platformKeeps < 0 ? '-' : ''}₱{Math.abs(simulation.platformKeeps).toFixed(2)}
                </span>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* MIGRATE OLD RATES MODAL (Before & After Table + Confirm) */}
      {migrationOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-xs">
          <div className="w-full max-w-4xl max-h-[90vh] flex flex-col bg-white dark:bg-zinc-900 border border-gray-200 dark:border-zinc-800 rounded-2xl shadow-2xl overflow-hidden">
            <div className="p-5 border-b border-gray-200 dark:border-zinc-800 flex items-center justify-between gap-3">
              <div>
                <h3 className="font-extrabold text-base sm:text-lg text-gray-900 dark:text-white flex items-center gap-2">
                  <RefreshCw className="w-5 h-5 text-amber-500" />
                  <span>Migrate Old Rates to Schema 2</span>
                </h3>
                <p className="text-xs text-gray-500 dark:text-zinc-400 mt-0.5">
                  Reads legacy customer delivery, parcel, taxi, and pickup fees into <code className="font-mono text-amber-600">deliveryRates/{'{cityId}'}.services</code> (schema: 2), ignores old rider pay fields, and keeps legacy fields untouched.
                </p>
              </div>
            </div>

            <div className="p-5 overflow-y-auto space-y-4 flex-1">
              {loadingMigrationPreview ? (
                <div className="py-12 flex items-center justify-center gap-2 text-xs text-gray-500">
                  <Loader2 className="w-5 h-5 animate-spin text-amber-500" />
                  <span>Scanning existing city rate documents...</span>
                </div>
              ) : (
                <>
                  {/* Commission status note */}
                  <div
                    className={`p-3 rounded-xl border text-xs flex items-center gap-2.5 ${
                      commissionWillInit
                        ? 'bg-amber-50 dark:bg-amber-950/30 border-amber-300 dark:border-amber-800 text-amber-900 dark:text-amber-200'
                        : 'bg-emerald-50 dark:bg-emerald-950/20 border-emerald-200 dark:border-emerald-800 text-emerald-900 dark:text-emerald-200'
                    }`}
                  >
                    <CheckCircle2 className="w-4 h-4 shrink-0" />
                    <span>
                      {commissionWillInit
                        ? 'settings/commission does not exist yet — migration will initialize defaults (rider: 10% / 20% / 30%, merchantDefault: 15%).'
                        : 'settings/commission already exists (will be kept as-is).'}
                    </span>
                  </div>

                  {/* City selection list */}
                  <div className="space-y-2">
                    <span className="text-[11px] font-extrabold uppercase tracking-wider text-gray-500 block">
                      Select cities to migrate &amp; click a city to inspect Before / After
                    </span>
                    <div className="flex flex-wrap gap-2">
                      {migrationPlans.map((plan) => (
                        <div
                          key={plan.cityId}
                          className={`flex items-center gap-2 px-3 py-2 rounded-xl border text-xs cursor-pointer transition-colors ${
                            migrationPreviewCityId === plan.cityId
                              ? 'border-amber-400 bg-amber-50/70 dark:bg-amber-950/30'
                              : 'border-gray-200 dark:border-zinc-800 bg-gray-50 dark:bg-zinc-950'
                          }`}
                          onClick={() => setMigrationPreviewCityId(plan.cityId)}
                        >
                          <input
                            type="checkbox"
                            checked={plan.selected}
                            onClick={(e) => e.stopPropagation()}
                            onChange={(e) =>
                              setMigrationPlans((prev) =>
                                prev.map((p) =>
                                  p.cityId === plan.cityId ? { ...p, selected: e.target.checked } : p
                                )
                              )
                            }
                            className="w-4 h-4 accent-amber-500 rounded"
                          />
                          <span className="font-bold text-gray-900 dark:text-white">
                            {plan.cityName}
                          </span>
                          <span
                            className={`px-1.5 py-0.5 rounded text-[10px] font-bold ${
                              plan.alreadySchema2
                                ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300'
                                : 'bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300'
                            }`}
                          >
                            {plan.alreadySchema2 ? `Schema 2 (v${plan.currentVersion})` : 'Legacy'}
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>

                  {/* Before and After table for selected preview city */}
                  {(() => {
                    const previewPlan = migrationPlans.find(
                      (p) => p.cityId === migrationPreviewCityId
                    );
                    if (!previewPlan) return null;
                    return (
                      <div className="border border-gray-200 dark:border-zinc-800 rounded-xl overflow-hidden">
                        <div className="px-4 py-2.5 bg-gray-50 dark:bg-zinc-850 border-b border-gray-200 dark:border-zinc-800 text-xs font-extrabold text-gray-800 dark:text-zinc-200 flex items-center justify-between">
                          <span>Before &amp; After Preview: {previewPlan.cityName}</span>
                          <span className="text-[11px] font-normal text-gray-500">
                            Next version: v{(previewPlan.currentVersion || 0) + 1}
                          </span>
                        </div>
                        <div className="overflow-x-auto">
                          <table className="w-full text-left text-xs">
                            <thead className="bg-gray-50/80 dark:bg-zinc-900 uppercase text-[10px] font-bold text-gray-500 border-b border-gray-200 dark:border-zinc-800">
                              <tr>
                                <th className="px-3.5 py-2.5">Service / Vehicle</th>
                                <th className="px-3.5 py-2.5">Before (Old customer rates)</th>
                                <th className="px-3.5 py-2.5">After (Schema 2)</th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-gray-100 dark:divide-zinc-800">
                              {previewPlan.rows.map((row) => (
                                <tr key={row.serviceLabel}>
                                  <td className="px-3.5 py-2.5 font-bold text-gray-900 dark:text-white whitespace-nowrap">
                                    {row.serviceLabel}
                                  </td>
                                  <td className="px-3.5 py-2.5 text-gray-600 dark:text-zinc-400">
                                    {row.beforeSummary}
                                  </td>
                                  <td className="px-3.5 py-2.5 text-emerald-700 dark:text-emerald-300 font-semibold">
                                    <span className="inline-flex items-center gap-1">
                                      <ArrowRight className="w-3 h-3 shrink-0" />
                                      <span>{row.afterSummary}</span>
                                    </span>
                                  </td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      </div>
                    );
                  })()}
                </>
              )}
            </div>

            <div className="p-4 border-t border-gray-200 dark:border-zinc-800 flex items-center justify-end gap-2 bg-gray-50/70 dark:bg-zinc-950/60">
              <button
                type="button"
                disabled={runningMigration}
                onClick={() => setMigrationOpen(false)}
                className="px-4 py-2 rounded-xl text-xs font-bold text-gray-600 dark:text-zinc-300 hover:bg-gray-200 dark:hover:bg-zinc-800"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={loadingMigrationPreview || runningMigration}
                onClick={handleConfirmMigration}
                className="delivio-btn-yellow px-4 py-2 rounded-xl text-xs font-extrabold flex items-center gap-1.5"
              >
                {runningMigration ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <Check className="w-4 h-4" />
                )}
                <span>Confirm &amp; Migrate Selected</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Add / Edit City Modal */}
      {cityModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-xs">
          <div className="w-full max-w-xl bg-white dark:bg-zinc-900 border border-gray-200 dark:border-zinc-800 rounded-2xl p-6 shadow-2xl max-h-[90vh] overflow-y-auto">
            <h3 className="font-bold text-lg text-gray-900 dark:text-white mb-4">
              {editingCity ? `Edit Coverage City: ${editingCity.name}` : 'Add New Operational City'}
            </h3>

            <form onSubmit={handleSaveCity} className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold uppercase text-gray-600 dark:text-zinc-400 mb-1">
                    City Name
                  </label>
                  <input
                    type="text"
                    value={cityName}
                    onChange={(e) => setCityName(e.target.value)}
                    required
                    placeholder="e.g. Puerto Princesa"
                    className="w-full px-3.5 py-2 text-xs rounded-xl border border-gray-300 dark:border-zinc-700 bg-white dark:bg-zinc-800 text-gray-900 dark:text-white"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold uppercase text-gray-600 dark:text-zinc-400 mb-1">
                    Province
                  </label>
                  <input
                    type="text"
                    value={cityProvince}
                    onChange={(e) => setCityProvince(e.target.value)}
                    placeholder="e.g. Palawan"
                    className="w-full px-3.5 py-2 text-xs rounded-xl border border-gray-300 dark:border-zinc-700 bg-white dark:bg-zinc-800 text-gray-900 dark:text-white"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold uppercase text-gray-600 dark:text-zinc-400 mb-1">
                  Delivery Radius ({cityRadiusKm} km)
                </label>
                <input
                  type="range"
                  min="3"
                  max="50"
                  value={cityRadiusKm}
                  onChange={(e) => setCityRadiusKm(Number(e.target.value))}
                  className="w-full accent-amber-500"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold uppercase text-gray-600 dark:text-zinc-400 mb-1">
                  Set City Center on Map (Click or drag pin)
                </label>
                <div
                  ref={cityMapRef}
                  className="h-56 w-full rounded-xl border border-gray-300 dark:border-zinc-700 overflow-hidden"
                />
                <div className="text-[11px] text-gray-400 font-mono mt-1">
                  Center coordinates: {cityLat.toFixed(5)}, {cityLng.toFixed(5)}
                </div>
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setCityModalOpen(false)}
                  className="px-4 py-2 text-xs font-bold text-gray-600 hover:bg-gray-100 dark:hover:bg-zinc-800 rounded-xl"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={savingCity}
                  className="delivio-btn-yellow px-5 py-2 text-xs font-bold rounded-xl flex items-center gap-1.5"
                >
                  {savingCity && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  <span>Save City Configuration</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Confirmation Modal: Save Delivery Rates */}
      {confirmSaveRatesOpen && (
        <ConfirmationModal
          isOpen={confirmSaveRatesOpen}
          onClose={() => setConfirmSaveRatesOpen(false)}
          onConfirm={handleSaveDeliveryRates}
          title={`Save Schema 2 Rates for ${activeCityName}?`}
          message={`This writes deliveryRates/${activeCityId} with schema: 2 and version ${(ratesVersion || 0) + 1}.${
            emptyFieldsCount > 0
              ? ` ${emptyFieldsCount} empty field(s) will be saved with their shown default values.`
              : ''
          } An audit log entry will be recorded.`}
          confirmLabel={savingRates ? 'Saving...' : 'Save Delivery Rates'}
          reasonRequired={false}
          isDestructive={false}
        />
      )}

      {/* Confirmation Modal: Save Commission */}
      {confirmSaveCommissionOpen && (
        <ConfirmationModal
          isOpen={confirmSaveCommissionOpen}
          onClose={() => setConfirmSaveCommissionOpen(false)}
          onConfirm={handleSaveCommission}
          title="Save Commission Settings?"
          message={`Update settings/commission to Rider (1st: ${commissionForm.rider.single}%, 2nd: ${commissionForm.rider.second}%, 3rd+: ${commissionForm.rider.thirdPlus}%) and Merchant default (${commissionForm.merchantDefault}%)?`}
          confirmLabel={savingCommission ? 'Saving...' : 'Save Commission'}
          reasonRequired={false}
          isDestructive={false}
        />
      )}

      {/* Confirmation Modal: Unsaved changes guard */}
      {pendingNavAction && (
        <ConfirmationModal
          isOpen={Boolean(pendingNavAction)}
          onClose={() => setPendingNavAction(null)}
          onConfirm={() => {
            const action = pendingNavAction.run;
            setPendingNavAction(null);
            action();
          }}
          title="Discard unsaved changes?"
          message={`${pendingNavAction.label} Your unsaved changes on the current tab will be lost.`}
          confirmLabel="Discard & Continue"
          reasonRequired={false}
          isDestructive={true}
        />
      )}
    </div>
  );
};
