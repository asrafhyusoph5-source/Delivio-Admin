import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import L from 'leaflet';
import { db, doc, getDoc, setDoc, updateDoc } from '../../firebase';
import { useCity } from '../../context/CityContext';
import { useAuth } from '../../context/AuthContext';
import { useToast } from '../../context/ToastContext';
import { logAuditEvent } from '../../utils/audit';
import { nowTs } from '../../utils/date';
import { findMatchingCity, haversineDistanceKm } from '../../utils/cityUtils';
import type { City, PlatformServiceKey } from '../../types';
import { VEHICLE_TYPES, type VehicleType } from '../../constants';
import {
  CheckCircle2,
  XCircle,
  MapPin,
  Map as MapIcon,
  Navigation,
  Wrench,
  Loader2,
  RefreshCw,
  HelpCircle,
  ExternalLink
} from 'lucide-react';

interface ServiceAvailabilityCheckPanelProps {
  platformServices: Record<PlatformServiceKey, boolean>;
  platformTaxiVehicles: Record<VehicleType, boolean>;
  onPlatformServiceEnabled?: (svc: PlatformServiceKey) => void;
  onPlatformTaxiVehicleEnabled?: (vt: VehicleType) => void;
}

type ParcelVehicleChoice = 'motorcycle' | 'sedan';

interface AvailabilityRuleResult {
  key:
    | 'cityActive'
    | 'platformSwitch'
    | 'citySwitch'
    | 'vehicleActive'
    | 'deliveryRates'
    | 'radius'
    | 'cityIdMatch';
  label: string;
  pass: boolean;
  detail: string;
  failReason: string;
  fixLabel?: string;
  onFix?: () => Promise<void> | void;
}

const SERVICE_OPTIONS: { id: PlatformServiceKey; label: string }[] = [
  { id: 'food', label: 'Delivio Food' },
  { id: 'convenience', label: 'Delivio Mart' },
  { id: 'parcel', label: 'Delivio Parcel' },
  { id: 'pabili', label: 'Delivio Pabili' },
  { id: 'request_rider', label: 'Delivio Instant' },
  { id: 'taxi', label: 'Delivio Taxi' },
  { id: 'flight', label: 'Delivio Flight' },
  { id: 'loans', label: 'Delivio Loans' },
  { id: 'jobfair', label: 'Delivio Job Fair' }
];

const PARCEL_VEHICLE_OPTIONS: { id: ParcelVehicleChoice; label: string }[] = [
  { id: 'motorcycle', label: 'Motorcycle' },
  { id: 'sedan', label: 'Sedan (4-wheel / 8-wheel)' }
];

export const ServiceAvailabilityCheckPanel: React.FC<ServiceAvailabilityCheckPanelProps> = ({
  platformServices,
  platformTaxiVehicles,
  onPlatformServiceEnabled,
  onPlatformTaxiVehicleEnabled
}) => {
  const { cities, refreshCities } = useCity();
  const { adminProfile } = useAuth();
  const { showSuccess, showError } = useToast();
  const navigate = useNavigate();

  const [selectedCityId, setSelectedCityId] = useState<string>('');
  const [selectedService, setSelectedService] = useState<PlatformServiceKey>('food');
  const [parcelVehicle, setParcelVehicle] = useState<ParcelVehicleChoice>('motorcycle');
  const [taxiVehicle, setTaxiVehicle] = useState<VehicleType>('motorcycle');
  const [customerCityIdInput, setCustomerCityIdInput] = useState<string>('');

  const [testLat, setTestLat] = useState<number>(9.7392);
  const [testLng, setTestLng] = useState<number>(118.7353);
  const [showMapPicker, setShowMapPicker] = useState<boolean>(false);

  const [rateDocLoading, setRateDocLoading] = useState<boolean>(false);
  const [rateDocExists, setRateDocExists] = useState<boolean>(false);
  const [rateDocData, setRateDocData] = useState<any>(null);
  const [fixingKey, setFixingKey] = useState<string | null>(null);

  const mapContainerRef = useRef<HTMLDivElement>(null);
  const mapInstanceRef = useRef<L.Map | null>(null);
  const testMarkerRef = useRef<L.Marker | null>(null);

  // Initialize selectedCityId once cities load
  useEffect(() => {
    if (cities.length > 0 && !selectedCityId) {
      const firstActive = cities.find((c) => c.status === 'active') || cities[0];
      setSelectedCityId(firstActive.id);
      setCustomerCityIdInput(firstActive.id);
      if (firstActive.center?.lat && firstActive.center?.lng) {
        setTestLat(Number(firstActive.center.lat));
        setTestLng(Number(firstActive.center.lng));
      }
    }
  }, [cities, selectedCityId]);

  const selectedCity: City | undefined = useMemo(
    () => cities.find((c) => c.id === selectedCityId),
    [cities, selectedCityId]
  );

  // Reset test location & customer city id when city selection changes
  const handleSelectCity = (newCityId: string) => {
    setSelectedCityId(newCityId);
    setCustomerCityIdInput(newCityId);
    const c = cities.find((x) => x.id === newCityId);
    if (c?.center?.lat && c?.center?.lng) {
      const lat = Number(c.center.lat);
      const lng = Number(c.center.lng);
      setTestLat(lat);
      setTestLng(lng);
      if (mapInstanceRef.current) {
        mapInstanceRef.current.setView([lat, lng], 12);
      }
    }
  };

  // Load deliveryRates/{cityId}
  const loadCityRates = async (cityId: string) => {
    if (!cityId) {
      setRateDocExists(false);
      setRateDocData(null);
      return;
    }
    try {
      setRateDocLoading(true);
      const snap = await getDoc(doc(db, 'deliveryRates', cityId));
      if (snap.exists()) {
        setRateDocExists(true);
        setRateDocData(snap.data());
      } else {
        setRateDocExists(false);
        setRateDocData(null);
      }
    } catch (err) {
      console.error('Failed to fetch deliveryRates for check:', err);
      setRateDocExists(false);
      setRateDocData(null);
    } finally {
      setRateDocLoading(false);
    }
  };

  useEffect(() => {
    if (selectedCityId) {
      loadCityRates(selectedCityId);
    }
  }, [selectedCityId]);

  // Interactive Leaflet map picker
  useEffect(() => {
    if (!showMapPicker || !mapContainerRef.current) return;

    const map = L.map(mapContainerRef.current, {
      center: [testLat, testLng],
      zoom: 12
    });

    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      attribution: '&copy; OpenStreetMap contributors'
    }).addTo(map);

    if (selectedCity?.center?.lat && selectedCity?.center?.lng) {
      const cLat = Number(selectedCity.center.lat);
      const cLng = Number(selectedCity.center.lng);
      const centerIcon = L.divIcon({
        html: `<div class="w-4 h-4 rounded-full bg-amber-500 border-2 border-white shadow-md"></div>`,
        className: 'city-center-pin',
        iconSize: [16, 16],
        iconAnchor: [8, 8]
      });
      L.marker([cLat, cLng], { icon: centerIcon })
        .bindTooltip(`City center: ${selectedCity.name}`)
        .addTo(map);

      if (Number(selectedCity.radiusKm) > 0) {
        L.circle([cLat, cLng], {
          radius: Number(selectedCity.radiusKm) * 1000,
          color: '#f59e0b',
          fillColor: '#f59e0b',
          fillOpacity: 0.1,
          weight: 1.5
        }).addTo(map);
      }
    }

    const testIcon = L.divIcon({
      html: `<div class="w-5 h-5 rounded-full bg-blue-600 border-2 border-white shadow-lg"></div>`,
      className: 'customer-test-pin',
      iconSize: [20, 20],
      iconAnchor: [10, 10]
    });

    const marker = L.marker([testLat, testLng], { icon: testIcon, draggable: true }).addTo(map);
    marker.bindTooltip('Test Customer Location (click map or drag)');

    marker.on('dragend', () => {
      const pos = marker.getLatLng();
      setTestLat(Number(pos.lat.toFixed(6)));
      setTestLng(Number(pos.lng.toFixed(6)));
    });

    map.on('click', (e: L.LeafletMouseEvent) => {
      const newLat = Number(e.latlng.lat.toFixed(6));
      const newLng = Number(e.latlng.lng.toFixed(6));
      marker.setLatLng([newLat, newLng]);
      setTestLat(newLat);
      setTestLng(newLng);
    });

    mapInstanceRef.current = map;
    testMarkerRef.current = marker;

    return () => {
      map.remove();
      mapInstanceRef.current = null;
      testMarkerRef.current = null;
    };
  }, [showMapPicker, selectedCity?.id, selectedCity?.center?.lat, selectedCity?.center?.lng, selectedCity?.radiusKm]);

  useEffect(() => {
    if (testMarkerRef.current && mapInstanceRef.current) {
      testMarkerRef.current.setLatLng([testLat, testLng]);
    }
  }, [testLat, testLng]);

  const adminName = adminProfile?.name || adminProfile?.email || 'Administrator';

  // Evaluate availability checks matching customer app behavior
  const evaluation = useMemo(() => {
    const svcLabel =
      SERVICE_OPTIONS.find((s) => s.id === selectedService)?.label || selectedService;
    const isParcel = selectedService === 'parcel';
    const isTaxi = selectedService === 'taxi';
    const isNonDeliveryService =
      selectedService === 'jobfair' || selectedService === 'flight' || selectedService === 'loans';
    const activeVehicle = isParcel ? parcelVehicle : taxiVehicle;

    const rules: AvailabilityRuleResult[] = [];

    // 1. City is active
    const cityActivePass = Boolean(selectedCity && selectedCity.status === 'active');
    const cityActiveFail = !selectedCity
      ? 'No coverage city selected or found.'
      : `City "${selectedCity.name}" status is "${selectedCity.status}" (must be active).`;
    rules.push({
      key: 'cityActive',
      label: 'City is active',
      pass: cityActivePass,
      detail: cityActivePass
        ? `${selectedCity!.name} (status: active)`
        : cityActiveFail,
      failReason: cityActiveFail,
      fixLabel: selectedCity && selectedCity.status !== 'active' ? 'Activate city' : undefined,
      onFix:
        selectedCity && selectedCity.status !== 'active'
          ? async () => {
              try {
                setFixingKey('cityActive');
                await updateDoc(doc(db, 'cities', selectedCity.id), {
                  status: 'active',
                  updatedAt: nowTs()
                });
                await logAuditEvent({
                  adminId: adminProfile?.uid || 'admin',
                  adminName,
                  adminEmail: adminProfile?.email,
                  action: 'ACTIVATE_CITY',
                  entityType: 'city',
                  entityId: selectedCity.id,
                  details: `Activated city "${selectedCity.name}" from Service Availability Check.`
                });
                await refreshCities();
                showSuccess(`${selectedCity.name} is now active.`);
              } catch (err: any) {
                showError(err);
              } finally {
                setFixingKey(null);
              }
            }
          : undefined
    });

    // 2. Platform service switch on
    const platformPass = platformServices[selectedService] !== false;
    const platformFail = `Platform switch for ${svcLabel} (settings/platform.services.${selectedService}) is OFF.`;
    rules.push({
      key: 'platformSwitch',
      label: 'Platform service switch is ON',
      pass: platformPass,
      detail: platformPass ? `${svcLabel} is enabled globally` : platformFail,
      failReason: platformFail,
      fixLabel: !platformPass ? `Turn ON ${svcLabel} globally` : undefined,
      onFix: !platformPass
        ? async () => {
            try {
              setFixingKey('platformSwitch');
              await setDoc(
                doc(db, 'settings', 'platform'),
                {
                  services: {
                    ...platformServices,
                    [selectedService]: true
                  },
                  updatedAt: nowTs()
                },
                { merge: true }
              );
              onPlatformServiceEnabled?.(selectedService);
              await logAuditEvent({
                adminId: adminProfile?.uid || 'admin',
                adminName,
                adminEmail: adminProfile?.email,
                action: 'ENABLE_PLATFORM_SERVICE',
                entityType: 'settings',
                entityId: 'platform',
                details: `Enabled global platform switch for ${svcLabel} (${selectedService}) from Availability Check.`
              });
              showSuccess(`${svcLabel} turned ON globally.`);
            } catch (err: any) {
              showError(err);
            } finally {
              setFixingKey(null);
            }
          }
        : undefined
    });

    // 3. City service switch on
    const citySwitchPass = Boolean(selectedCity && selectedCity.services?.[selectedService] !== false);
    const citySwitchFail = !selectedCity
      ? 'No city selected.'
      : `${svcLabel} is turned OFF in ${selectedCity.name} (cities/${selectedCity.id}.services.${selectedService} is false).`;
    rules.push({
      key: 'citySwitch',
      label: 'City service switch is ON',
      pass: citySwitchPass,
      detail: citySwitchPass
        ? `Enabled in ${selectedCity!.name}`
        : citySwitchFail,
      failReason: citySwitchFail,
      fixLabel: selectedCity && !citySwitchPass ? `Turn ON in ${selectedCity.name}` : undefined,
      onFix:
        selectedCity && !citySwitchPass
          ? async () => {
              try {
                setFixingKey('citySwitch');
                await updateDoc(doc(db, 'cities', selectedCity.id), {
                  [`services.${selectedService}`]: true,
                  servicesUpdatedAt: nowTs(),
                  servicesUpdatedBy: adminName
                });
                await logAuditEvent({
                  adminId: adminProfile?.uid || 'admin',
                  adminName,
                  adminEmail: adminProfile?.email,
                  action: 'ENABLE_CITY_SERVICE',
                  entityType: 'city',
                  entityId: selectedCity.id,
                  details: `Enabled ${svcLabel} in ${selectedCity.name} from Service Availability Check.`
                });
                await refreshCities();
                showSuccess(`${svcLabel} turned ON in ${selectedCity.name}.`);
              } catch (err: any) {
                showError(err);
              } finally {
                setFixingKey(null);
              }
            }
          : undefined
    });

    // 4. Vehicle active flag (a missing flag counts as active)
    const isSchema2 = rateDocExists && rateDocData?.schema === 2 && Boolean(rateDocData?.services);
    if (isTaxi || isParcel) {
      const platformVehicleOn = isTaxi ? platformTaxiVehicles[taxiVehicle] !== false : true;
      const schema2VehicleNode = isSchema2
        ? isTaxi
          ? rateDocData.services?.taxi?.[taxiVehicle]
          : rateDocData.services?.parcel?.[parcelVehicle]
        : null;
      const rateActiveFlag =
        schema2VehicleNode && typeof schema2VehicleNode === 'object'
          ? schema2VehicleNode.active !== false
          : true; // Missing flag counts as active

      const vehiclePass = platformVehicleOn && rateActiveFlag;
      const reasons: string[] = [];
      if (!platformVehicleOn) {
        reasons.push(`settings/platform.taxiVehicles.${taxiVehicle} is OFF`);
      }
      if (!rateActiveFlag) {
        reasons.push(
          `deliveryRates/${selectedCityId}.services.${isTaxi ? 'taxi' : 'parcel'}.${activeVehicle}.active is false`
        );
      }
      const vehicleFail = reasons.join(' and ');

      const activeStateNote =
        schema2VehicleNode && schema2VehicleNode.active === undefined
          ? 'Missing active flag (counts as active)'
          : 'Active flag is true';

      rules.push({
        key: 'vehicleActive',
        label: isTaxi
          ? `Taxi vehicle (${taxiVehicle}) is active`
          : `Parcel vehicle (${parcelVehicle}) is active`,
        pass: vehiclePass,
        detail: vehiclePass ? `${activeVehicle}: ${activeStateNote}` : vehicleFail,
        failReason: vehicleFail,
        fixLabel: !vehiclePass ? `Set ${activeVehicle} active = true` : undefined,
        onFix: !vehiclePass
          ? async () => {
              try {
                setFixingKey('vehicleActive');
                if (isTaxi && !platformVehicleOn) {
                  await setDoc(
                    doc(db, 'settings', 'platform'),
                    {
                      taxiVehicles: {
                        ...platformTaxiVehicles,
                        [taxiVehicle]: true
                      },
                      updatedAt: nowTs()
                    },
                    { merge: true }
                  );
                  onPlatformTaxiVehicleEnabled?.(taxiVehicle);
                }
                if (!rateActiveFlag && selectedCityId && isSchema2) {
                  const targetPath = isTaxi
                    ? `services.taxi.${taxiVehicle}.active`
                    : `services.parcel.${parcelVehicle}.active`;
                  await updateDoc(doc(db, 'deliveryRates', selectedCityId), {
                    [targetPath]: true,
                    updatedAt: nowTs()
                  });
                  await loadCityRates(selectedCityId);
                }
                await logAuditEvent({
                  adminId: adminProfile?.uid || 'admin',
                  adminName,
                  adminEmail: adminProfile?.email,
                  action: 'FIX_VEHICLE_ACTIVE_FLAG',
                  entityType: 'deliveryRates',
                  entityId: selectedCityId || 'platform',
                  details: `Set ${selectedService} (${activeVehicle}) active flag to true in ${selectedCity?.name || selectedCityId}.`
                });
                showSuccess(`Activated ${activeVehicle} for ${svcLabel}.`);
              } catch (err: any) {
                showError(err);
              } finally {
                setFixingKey(null);
              }
            }
          : undefined
      });
    } else {
      rules.push({
        key: 'vehicleActive',
        label: 'Vehicle active flag',
        pass: true,
        detail: `Not vehicle-gated for ${svcLabel} (missing flag counts as active)`,
        failReason: ''
      });
    }

    // 5. Delivery rates exist for the service and vehicle (Schema 2 or old format)
    let ratesPass = false;
    let ratesDetail = '';
    let ratesFail = '';

    if (isNonDeliveryService) {
      ratesPass = true;
      ratesDetail = `${svcLabel} does not require local delivery rates`;
    } else if (!rateDocExists || !rateDocData) {
      ratesFail = `No deliveryRates/${selectedCityId || '...'} document exists for this city.`;
    } else if (isSchema2) {
      const svcs = rateDocData.services || {};
      if (isParcel) {
        const node = svcs.parcel?.[parcelVehicle];
        if (node && node.delivery && node.delivery.baseFare !== undefined) {
          ratesPass = true;
          ratesDetail = `Schema 2 (v${rateDocData.version || 1}) · Base ₱${node.delivery.baseFare}, +₱${node.delivery.perKm}/km`;
        } else {
          ratesFail = `Missing Schema 2 rate block at services.parcel.${parcelVehicle}.`;
        }
      } else if (isTaxi) {
        const node = svcs.taxi?.[taxiVehicle];
        if (node && node.delivery && node.delivery.baseFare !== undefined) {
          ratesPass = true;
          ratesDetail = `Schema 2 (v${rateDocData.version || 1}) · Base ₱${node.delivery.baseFare}, +₱${node.delivery.perKm}/km`;
        } else {
          ratesFail = `Missing Schema 2 rate block at services.taxi.${taxiVehicle}.`;
        }
      } else {
        const rateKey = selectedService === 'request_rider' ? 'instant' : selectedService;
        const node = svcs[rateKey];
        if (node && node.delivery && node.delivery.baseFare !== undefined) {
          ratesPass = true;
          ratesDetail = `Schema 2 (v${rateDocData.version || 1}) · Base ₱${node.delivery.baseFare}, +₱${node.delivery.perKm}/km`;
        } else {
          ratesFail = `Missing Schema 2 rate block at services.${rateKey}.`;
        }
      }
    } else {
      // Old / legacy format checks
      const legacySvcs = rateDocData.services || {};
      if (isParcel) {
        const rawParcel = rateDocData.parcel || legacySvcs.parcel || {};
        const node =
          rawParcel[parcelVehicle] ||
          (parcelVehicle === 'motorcycle' && rawParcel.baseFare !== undefined ? rawParcel : null);
        if (node && (node.baseFare !== undefined || node.minFee !== undefined)) {
          ratesPass = true;
          ratesDetail = `Legacy parcel (${parcelVehicle}) rate found · Base ₱${node.baseFare ?? node.minFee ?? 0}`;
        } else {
          ratesFail = `Missing legacy parcel.${parcelVehicle} rate configuration.`;
        }
      } else if (isTaxi) {
        const node = rateDocData.rideRates?.[taxiVehicle];
        if (node && (node.baseFare !== undefined || node.minFare !== undefined)) {
          ratesPass = true;
          ratesDetail = `Legacy rideRates.${taxiVehicle} found · Base ₱${node.baseFare ?? node.minFare ?? 0}`;
        } else {
          ratesFail = `Missing legacy rideRates.${taxiVehicle} rate configuration.`;
        }
      } else {
        const node =
          selectedService === 'request_rider'
            ? legacySvcs.request_rider || rateDocData.request_rider || legacySvcs.instant
            : legacySvcs[selectedService] || rateDocData[selectedService];
        if (node && (node.baseFare !== undefined || node.minFee !== undefined)) {
          ratesPass = true;
          ratesDetail = `Legacy rate found for ${selectedService} · Base ₱${node.baseFare ?? node.minFee ?? 0}`;
        } else {
          ratesFail = `Missing rate block for "${selectedService}" in deliveryRates/${selectedCityId}.`;
        }
      }
    }

    rules.push({
      key: 'deliveryRates',
      label: 'Delivery rates exist (Schema 2 or legacy format)',
      pass: ratesPass,
      detail: ratesPass ? ratesDetail : ratesFail,
      failReason: ratesFail,
      fixLabel: !ratesPass && selectedCityId ? 'Open Rates & Fares' : undefined,
      onFix:
        !ratesPass && selectedCityId
          ? () => navigate(`/rates?city=${encodeURIComponent(selectedCityId)}`)
          : undefined
    });

    // 6. Test location is inside the city radius
    const hasCityCenter =
      Boolean(selectedCity?.center) &&
      Number.isFinite(Number(selectedCity?.center?.lat)) &&
      Number.isFinite(Number(selectedCity?.center?.lng));
    const radiusLimitKm = Number(selectedCity?.radiusKm) || 0;
    const distanceKm = hasCityCenter
      ? haversineDistanceKm(
          testLat,
          testLng,
          Number(selectedCity!.center.lat),
          Number(selectedCity!.center.lng)
        )
      : null;

    const radiusPass = Boolean(
      hasCityCenter && radiusLimitKm > 0 && distanceKm !== null && distanceKm <= radiusLimitKm
    );
    const radiusFail = !selectedCity
      ? 'No city selected.'
      : !hasCityCenter
      ? `City "${selectedCity.name}" does not have valid center coordinates.`
      : radiusLimitKm <= 0
      ? `City "${selectedCity.name}" radiusKm is 0 or missing.`
      : `Test location is ${distanceKm!.toFixed(2)} km from city center (exceeds ${radiusLimitKm} km limit).`;

    rules.push({
      key: 'radius',
      label: 'Test location is inside the city radius',
      pass: radiusPass,
      detail: radiusPass
        ? `${distanceKm!.toFixed(2)} km from center (limit ${radiusLimitKm} km)`
        : radiusFail,
      failReason: radiusFail,
      fixLabel:
        !radiusPass && hasCityCenter && radiusLimitKm > 0 ? 'Reset pin to city center' : undefined,
      onFix:
        !radiusPass && hasCityCenter && radiusLimitKm > 0
          ? () => {
              const cLat = Number(selectedCity!.center.lat);
              const cLng = Number(selectedCity!.center.lng);
              setTestLat(cLat);
              setTestLng(cLng);
              if (mapInstanceRef.current) {
                mapInstanceRef.current.setView([cLat, cLng], 12);
              }
              showSuccess(`Test location moved to ${selectedCity!.name} center.`);
            }
          : undefined
    });

    // 7. Customer city id matches a city document id
    const trimmedCustCityId = customerCityIdInput.trim();
    const matchedDoc = cities.find((c) => c.id === trimmedCustCityId);
    const nameMatchHint = !matchedDoc ? findMatchingCity(trimmedCustCityId, cities) : null;
    const cityIdMatchPass = Boolean(
      trimmedCustCityId && matchedDoc && (!selectedCityId || trimmedCustCityId === selectedCityId)
    );

    let cityIdMatchFail = '';
    if (!trimmedCustCityId) {
      cityIdMatchFail = 'Customer cityId is empty.';
    } else if (!matchedDoc) {
      cityIdMatchFail = nameMatchHint
        ? `Customer cityId "${trimmedCustCityId}" does not match a city document ID (looks like city name for "${nameMatchHint.id}").`
        : `Customer cityId "${trimmedCustCityId}" does not match any document ID in the cities collection.`;
    } else if (selectedCityId && trimmedCustCityId !== selectedCityId) {
      cityIdMatchFail = `Customer cityId "${trimmedCustCityId}" belongs to "${matchedDoc.name}", not selected "${selectedCity?.name || selectedCityId}".`;
    }

    rules.push({
      key: 'cityIdMatch',
      label: 'Customer city id matches a city document id',
      pass: cityIdMatchPass,
      detail: cityIdMatchPass
        ? `Matches cities/${matchedDoc!.id} (${matchedDoc!.name})`
        : cityIdMatchFail,
      failReason: cityIdMatchFail,
      fixLabel:
        !cityIdMatchPass && (nameMatchHint || selectedCityId)
          ? `Use "${nameMatchHint ? nameMatchHint.id : selectedCityId}"`
          : undefined,
      onFix:
        !cityIdMatchPass && (nameMatchHint || selectedCityId)
          ? () => {
              const targetId = nameMatchHint ? nameMatchHint.id : selectedCityId;
              setCustomerCityIdInput(targetId);
              if (nameMatchHint && nameMatchHint.id !== selectedCityId) {
                handleSelectCity(nameMatchHint.id);
              }
              showSuccess(`Set customer cityId to "${targetId}".`);
            }
          : undefined
    });

    const firstFailing = rules.find((r) => !r.pass) || null;
    return {
      rules,
      firstFailing,
      canBook: !firstFailing,
      distanceKm
    };
  }, [
    selectedCity,
    selectedCityId,
    selectedService,
    parcelVehicle,
    taxiVehicle,
    customerCityIdInput,
    testLat,
    testLng,
    platformServices,
    platformTaxiVehicles,
    rateDocExists,
    rateDocData,
    cities
  ]);

  return (
    <div className="pt-6 border-t border-gray-100 dark:border-zinc-800 space-y-4">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-start gap-3">
          <div className="p-2 rounded-xl bg-amber-100 dark:bg-amber-950/60 text-amber-700 dark:text-amber-300 shrink-0">
            <HelpCircle className="w-5 h-5" />
          </div>
          <div>
            <h4 className="text-sm font-extrabold text-gray-900 dark:text-white">
              Why can&apos;t customers book this?
            </h4>
            <p className="text-xs text-gray-500 dark:text-zinc-400">
              Simulate the exact checks the customer app runs for a city, service, vehicle, and test location.
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={() => selectedCityId && loadCityRates(selectedCityId)}
          disabled={rateDocLoading || !selectedCityId}
          className="px-3 py-1.5 rounded-xl text-xs font-bold bg-gray-100 dark:bg-zinc-800 hover:bg-gray-200 dark:hover:bg-zinc-700 text-gray-700 dark:text-zinc-200 flex items-center gap-1.5 self-start sm:self-auto"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${rateDocLoading ? 'animate-spin' : ''}`} />
          <span>Re-run Check</span>
        </button>
      </div>

      {/* Simulation Inputs */}
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-3 bg-gray-50 dark:bg-zinc-950 p-4 rounded-2xl border border-gray-200 dark:border-zinc-800">
        {/* City */}
        <div>
          <label className="block text-[11px] font-bold uppercase tracking-wider text-gray-500 dark:text-zinc-400 mb-1">
            City
          </label>
          <select
            value={selectedCityId}
            onChange={(e) => handleSelectCity(e.target.value)}
            className="w-full px-3 py-2 rounded-xl border border-gray-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-xs font-bold text-gray-900 dark:text-white"
          >
            {cities.length === 0 ? (
              <option value="">No cities loaded</option>
            ) : (
              cities.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name} ({c.id})
                </option>
              ))
            )}
          </select>
        </div>

        {/* Service */}
        <div>
          <label className="block text-[11px] font-bold uppercase tracking-wider text-gray-500 dark:text-zinc-400 mb-1">
            Service
          </label>
          <select
            value={selectedService}
            onChange={(e) => setSelectedService(e.target.value as PlatformServiceKey)}
            className="w-full px-3 py-2 rounded-xl border border-gray-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-xs font-bold text-gray-900 dark:text-white"
          >
            {SERVICE_OPTIONS.map((opt) => (
              <option key={opt.id} value={opt.id}>
                {opt.label}
              </option>
            ))}
          </select>
        </div>

        {/* Vehicle (Parcel or Taxi) */}
        <div>
          <label className="block text-[11px] font-bold uppercase tracking-wider text-gray-500 dark:text-zinc-400 mb-1">
            Vehicle {selectedService === 'parcel' || selectedService === 'taxi' ? '' : '(N/A)'}
          </label>
          {selectedService === 'parcel' ? (
            <select
              value={parcelVehicle}
              onChange={(e) => setParcelVehicle(e.target.value as ParcelVehicleChoice)}
              className="w-full px-3 py-2 rounded-xl border border-gray-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-xs font-bold text-gray-900 dark:text-white"
            >
              {PARCEL_VEHICLE_OPTIONS.map((v) => (
                <option key={v.id} value={v.id}>
                  {v.label}
                </option>
              ))}
            </select>
          ) : selectedService === 'taxi' ? (
            <select
              value={taxiVehicle}
              onChange={(e) => setTaxiVehicle(e.target.value as VehicleType)}
              className="w-full px-3 py-2 rounded-xl border border-gray-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-xs font-bold text-gray-900 dark:text-white"
            >
              {VEHICLE_TYPES.map((v) => (
                <option key={v.id} value={v.id}>
                  {v.name} ({v.id})
                </option>
              ))}
            </select>
          ) : (
            <input
              type="text"
              readOnly
              value="Not vehicle-specific"
              className="w-full px-3 py-2 rounded-xl border border-gray-200 dark:border-zinc-800 bg-gray-100 dark:bg-zinc-900/60 text-xs text-gray-400"
            />
          )}
        </div>

        {/* Customer City ID */}
        <div>
          <label className="block text-[11px] font-bold uppercase tracking-wider text-gray-500 dark:text-zinc-400 mb-1">
            Customer cityId
          </label>
          <input
            type="text"
            value={customerCityIdInput}
            onChange={(e) => setCustomerCityIdInput(e.target.value)}
            placeholder="e.g. puerto-princesa"
            className="w-full px-3 py-2 rounded-xl border border-gray-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-xs font-mono text-gray-900 dark:text-white"
          />
        </div>
      </div>

      {/* Test Location Map Picker */}
      <div className="p-4 rounded-2xl bg-gray-50 dark:bg-zinc-950 border border-gray-200 dark:border-zinc-800 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-xs font-bold text-gray-700 dark:text-zinc-200">
            <Navigation className="w-4 h-4 text-blue-500" />
            <span>Test Location</span>
            {evaluation.distanceKm !== null && (
              <span className="text-[11px] font-mono tabular-nums text-gray-500 dark:text-zinc-400">
                ({evaluation.distanceKm.toFixed(2)} km from {selectedCity?.name || 'city'} center)
              </span>
            )}
          </div>

          <div className="flex items-center gap-2">
            {selectedCity?.center && (
              <button
                type="button"
                onClick={() => {
                  const lat = Number(selectedCity.center.lat);
                  const lng = Number(selectedCity.center.lng);
                  setTestLat(lat);
                  setTestLng(lng);
                  if (mapInstanceRef.current) {
                    mapInstanceRef.current.setView([lat, lng], 12);
                  }
                }}
                className="px-2.5 py-1.5 rounded-lg bg-white dark:bg-zinc-900 border border-gray-200 dark:border-zinc-700 text-[11px] font-bold text-gray-700 dark:text-zinc-300 hover:bg-gray-100 dark:hover:bg-zinc-800"
              >
                City Center
              </button>
            )}
            <button
              type="button"
              onClick={() => setShowMapPicker((v) => !v)}
              className="px-3 py-1.5 rounded-lg bg-amber-100 dark:bg-amber-950/60 border border-amber-300 dark:border-amber-800 text-[11px] font-bold text-amber-900 dark:text-amber-300 flex items-center gap-1.5"
            >
              <MapIcon className="w-3.5 h-3.5" />
              <span>{showMapPicker ? 'Hide Map' : 'Pick on Map'}</span>
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label className="block text-[10px] font-bold uppercase text-gray-400 mb-0.5">
              Test Latitude
            </label>
            <input
              type="number"
              step="0.000001"
              value={testLat}
              onChange={(e) => setTestLat(Number(e.target.value) || 0)}
              className="w-full px-3 py-1.5 rounded-xl border border-gray-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-xs font-mono tabular-nums text-gray-900 dark:text-white"
            />
          </div>
          <div>
            <label className="block text-[10px] font-bold uppercase text-gray-400 mb-0.5">
              Test Longitude
            </label>
            <input
              type="number"
              step="0.000001"
              value={testLng}
              onChange={(e) => setTestLng(Number(e.target.value) || 0)}
              className="w-full px-3 py-1.5 rounded-xl border border-gray-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-xs font-mono tabular-nums text-gray-900 dark:text-white"
            />
          </div>
        </div>

        {showMapPicker && (
          <div className="space-y-1.5">
            <div
              ref={mapContainerRef}
              className="w-full h-56 rounded-xl overflow-hidden border border-gray-200 dark:border-zinc-800 z-0"
            />
            <p className="text-[11px] text-gray-500 flex items-center gap-1.5">
              <MapPin className="w-3.5 h-3.5 text-blue-500" />
              <span>
                Click map or drag the blue pin to move the test location. Amber circle marks{' '}
                {selectedCity?.name || 'city'} radius ({selectedCity?.radiusKm || 0} km).
              </span>
            </p>
          </div>
        )}
      </div>

      {/* First Failing Reason Banner or Success Banner */}
      {evaluation.firstFailing ? (
        <div className="p-3.5 rounded-2xl bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-900/70 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-start gap-2.5 text-xs text-red-700 dark:text-red-400">
            <XCircle className="w-4 h-4 shrink-0 mt-0.5 text-red-600 dark:text-red-400" />
            <div>
              <span className="font-extrabold">Blocked (first failing check): </span>
              <span className="font-semibold">{evaluation.firstFailing.failReason}</span>
            </div>
          </div>

          {evaluation.firstFailing.fixLabel && evaluation.firstFailing.onFix && (
            <button
              type="button"
              disabled={fixingKey !== null}
              onClick={evaluation.firstFailing.onFix}
              className="px-3 py-1.5 rounded-xl bg-red-600 hover:bg-red-700 text-white text-xs font-extrabold flex items-center gap-1.5 shrink-0 self-start sm:self-auto disabled:opacity-50"
            >
              {fixingKey === evaluation.firstFailing.key ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : evaluation.firstFailing.key === 'deliveryRates' ? (
                <ExternalLink className="w-3.5 h-3.5" />
              ) : (
                <Wrench className="w-3.5 h-3.5" />
              )}
              <span>Fix: {evaluation.firstFailing.fixLabel}</span>
            </button>
          )}
        </div>
      ) : (
        <div className="p-3.5 rounded-2xl bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-900/70 flex items-center gap-2.5 text-xs text-emerald-800 dark:text-emerald-300">
          <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
          <span>
            <strong>Available for booking:</strong> All customer-app checks pass for{' '}
            <strong>{SERVICE_OPTIONS.find((s) => s.id === selectedService)?.label}</strong> in{' '}
            <strong>{selectedCity?.name}</strong>.
          </span>
        </div>
      )}

      {/* Checklist Table */}
      <div className="divide-y divide-gray-100 dark:divide-zinc-800 border border-gray-200 dark:border-zinc-800 rounded-2xl overflow-hidden text-xs">
        {evaluation.rules.map((rule) => (
          <div
            key={rule.key}
            className="px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2 bg-white dark:bg-zinc-900"
          >
            <div className="flex items-start gap-2.5 min-w-0">
              {rule.pass ? (
                <CheckCircle2 className="w-4 h-4 text-emerald-500 shrink-0 mt-0.5" />
              ) : (
                <XCircle className="w-4 h-4 text-red-500 shrink-0 mt-0.5" />
              )}
              <div className="min-w-0">
                <span className="font-bold text-gray-900 dark:text-white block">
                  {rule.label}
                </span>
                <span
                  className={`text-[11px] block mt-0.5 ${
                    rule.pass
                      ? 'text-gray-500 dark:text-zinc-400'
                      : 'text-red-600 dark:text-red-400 font-semibold'
                  }`}
                >
                  {rule.detail}
                </span>
              </div>
            </div>

            <div className="flex items-center gap-2.5 shrink-0 self-end sm:self-center">
              {!rule.pass && rule.fixLabel && rule.onFix && (
                <button
                  type="button"
                  disabled={fixingKey !== null}
                  onClick={rule.onFix}
                  className="px-2.5 py-1 rounded-lg bg-amber-400 hover:bg-amber-500 text-black text-[11px] font-extrabold flex items-center gap-1 disabled:opacity-50"
                >
                  {fixingKey === rule.key ? (
                    <Loader2 className="w-3 h-3 animate-spin" />
                  ) : rule.key === 'deliveryRates' ? (
                    <ExternalLink className="w-3 h-3" />
                  ) : (
                    <Wrench className="w-3 h-3" />
                  )}
                  <span>{rule.fixLabel}</span>
                </button>
              )}

              <span
                className={`font-extrabold text-[11px] tracking-wider ${
                  rule.pass
                    ? 'text-emerald-700 dark:text-emerald-400'
                    : 'text-red-600 dark:text-red-400'
                }`}
              >
                {rule.pass ? 'PASS' : 'FAIL'}
              </span>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
};
