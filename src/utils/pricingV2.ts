import type {
  CommissionSettings,
  DeliveryFeeRatesV2,
  DeliveryOptionType,
  DeliveryRatesV2Services,
  DispatchSettings,
  FreeDeliveryConfigV2,
  NightConfigV2,
  ParcelVehicleRatesV2,
  PeakConfigV2,
  PickupFeeRatesV2,
  PlatformVatConfig,
  ServiceFeeConfigV2,
  ServiceFeeType,
  ServiceRatesV2,
  TaxiVehicleRatesV2
} from '../types';
import {
  DEFAULT_COMMISSION_SETTINGS,
  DEFAULT_DISPATCH_SETTINGS,
  DEFAULT_TAXI_RATES,
  type VehicleType
} from '../constants';

export type Schema2ServiceKey =
  | 'food'
  | 'convenience'
  | 'parcel'
  | 'pabili'
  | 'instant'
  | 'taxi';

export type ParcelSubVehicle = 'motorcycle' | 'sedan';

export type NullableNum = number | null;

export interface DeliveryFeeRatesV2Draft {
  baseFare: NullableNum;
  includedKm: NullableNum;
  perKm: NullableNum;
  minFee: NullableNum;
  maxFee: NullableNum;
}

export interface PickupFeeRatesV2Draft {
  baseFee: NullableNum;
  freeKm: NullableNum;
  perKm: NullableNum;
  maxFee: NullableNum;
}

export interface ServiceFeeConfigV2Draft {
  mode: ServiceFeeType;
  value: NullableNum;
}

export interface PeakConfigV2Draft {
  enabled: boolean;
  multiplier: NullableNum;
}

export interface NightConfigV2Draft {
  enabled: boolean;
  surcharge: NullableNum;
}

export interface FreeDeliveryConfigV2Draft {
  enabled: boolean;
  minSubtotal: NullableNum;
}

export interface ServiceRatesV2Draft {
  delivery: DeliveryFeeRatesV2Draft;
  pickup: PickupFeeRatesV2Draft;
  serviceFee: ServiceFeeConfigV2Draft;
  peak: PeakConfigV2Draft;
  night: NightConfigV2Draft;
  freeDelivery?: FreeDeliveryConfigV2Draft;
}

export interface ParcelVehicleRatesV2Draft extends ServiceRatesV2Draft {
  maxWeightKg: NullableNum;
  active: boolean;
}

export interface TaxiVehicleRatesV2Draft extends ServiceRatesV2Draft {
  extraStopFee: NullableNum;
  active: boolean;
}

export interface DeliveryRatesV2ServicesDraft {
  food: ServiceRatesV2Draft;
  convenience: ServiceRatesV2Draft;
  pabili: ServiceRatesV2Draft;
  instant: ServiceRatesV2Draft;
  parcel: {
    motorcycle: ParcelVehicleRatesV2Draft;
    sedan: ParcelVehicleRatesV2Draft;
  };
  taxi: {
    motorcycle: TaxiVehicleRatesV2Draft;
    tricycle: TaxiVehicleRatesV2Draft;
    car4: TaxiVehicleRatesV2Draft;
    car8: TaxiVehicleRatesV2Draft;
  };
}

export const DEFAULT_PICKUP_V2: PickupFeeRatesV2 = {
  baseFee: 10,
  freeKm: 1,
  perKm: 6,
  maxFee: 100
};

export const DEFAULT_SCHEMA2_SERVICES: DeliveryRatesV2Services = {
  food: {
    delivery: { baseFare: 45, includedKm: 2, perKm: 12, minFee: 45, maxFee: 350 },
    pickup: { ...DEFAULT_PICKUP_V2 },
    serviceFee: { mode: 'flat', value: 10 },
    peak: { enabled: false, multiplier: 1.2 },
    night: { enabled: false, surcharge: 25 },
    freeDelivery: { enabled: false, minSubtotal: 500 }
  },
  convenience: {
    delivery: { baseFare: 45, includedKm: 2, perKm: 12, minFee: 45, maxFee: 350 },
    pickup: { ...DEFAULT_PICKUP_V2 },
    serviceFee: { mode: 'flat', value: 10 },
    peak: { enabled: false, multiplier: 1.2 },
    night: { enabled: false, surcharge: 25 },
    freeDelivery: { enabled: false, minSubtotal: 500 }
  },
  pabili: {
    delivery: { baseFare: 60, includedKm: 2, perKm: 12, minFee: 60, maxFee: 350 },
    pickup: { ...DEFAULT_PICKUP_V2 },
    serviceFee: { mode: 'flat', value: 20 },
    peak: { enabled: false, multiplier: 1.2 },
    night: { enabled: false, surcharge: 25 },
    freeDelivery: { enabled: false, minSubtotal: 800 }
  },
  instant: {
    delivery: { baseFare: 50, includedKm: 2, perKm: 12, minFee: 50, maxFee: 350 },
    pickup: { ...DEFAULT_PICKUP_V2 },
    serviceFee: { mode: 'flat', value: 10 },
    peak: { enabled: false, multiplier: 1.2 },
    night: { enabled: false, surcharge: 25 }
  },
  parcel: {
    motorcycle: {
      delivery: { baseFare: 40, includedKm: 2, perKm: 10, minFee: 40, maxFee: 350 },
      pickup: { ...DEFAULT_PICKUP_V2 },
      serviceFee: { mode: 'flat', value: 10 },
      peak: { enabled: false, multiplier: 1.2 },
      night: { enabled: false, surcharge: 25 },
      maxWeightKg: 20,
      active: true
    },
    sedan: {
      delivery: { baseFare: 120, includedKm: 2, perKm: 18, minFee: 120, maxFee: 1500 },
      pickup: { ...DEFAULT_PICKUP_V2 },
      serviceFee: { mode: 'flat', value: 20 },
      peak: { enabled: false, multiplier: 1.2 },
      night: { enabled: false, surcharge: 25 },
      maxWeightKg: 100,
      active: true
    }
  },
  taxi: {
    motorcycle: {
      delivery: { baseFare: 40, includedKm: 2, perKm: 10, minFee: 50, maxFee: 2000 },
      pickup: { ...DEFAULT_PICKUP_V2 },
      serviceFee: { mode: 'flat', value: 5 },
      peak: { enabled: false, multiplier: 1.2 },
      night: { enabled: false, surcharge: 30 },
      extraStopFee: 15,
      active: true
    },
    tricycle: {
      delivery: { baseFare: 30, includedKm: 2, perKm: 8, minFee: 40, maxFee: 2000 },
      pickup: { ...DEFAULT_PICKUP_V2 },
      serviceFee: { mode: 'flat', value: 5 },
      peak: { enabled: false, multiplier: 1.2 },
      night: { enabled: false, surcharge: 30 },
      extraStopFee: 10,
      active: true
    },
    car4: {
      delivery: { baseFare: 60, includedKm: 2, perKm: 15, minFee: 80, maxFee: 3000 },
      pickup: { ...DEFAULT_PICKUP_V2 },
      serviceFee: { mode: 'flat', value: 10 },
      peak: { enabled: false, multiplier: 1.2 },
      night: { enabled: false, surcharge: 30 },
      extraStopFee: 20,
      active: true
    },
    car8: {
      delivery: { baseFare: 80, includedKm: 2, perKm: 18, minFee: 100, maxFee: 4000 },
      pickup: { ...DEFAULT_PICKUP_V2 },
      serviceFee: { mode: 'flat', value: 10 },
      peak: { enabled: false, multiplier: 1.2 },
      night: { enabled: false, surcharge: 30 },
      extraStopFee: 25,
      active: true
    }
  }
};

function toNullableNum(v: unknown): NullableNum {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

function emptyServiceDraft(withFreeDelivery: boolean): ServiceRatesV2Draft {
  const base: ServiceRatesV2Draft = {
    delivery: {
      baseFare: null,
      includedKm: null,
      perKm: null,
      minFee: null,
      maxFee: null
    },
    pickup: {
      baseFee: null,
      freeKm: null,
      perKm: null,
      maxFee: null
    },
    serviceFee: {
      mode: 'flat',
      value: null
    },
    peak: {
      enabled: false,
      multiplier: null
    },
    night: {
      enabled: false,
      surcharge: null
    }
  };
  if (withFreeDelivery) {
    base.freeDelivery = {
      enabled: false,
      minSubtotal: null
    };
  }
  return base;
}

export function createEmptyServicesDraft(): DeliveryRatesV2ServicesDraft {
  return {
    food: emptyServiceDraft(true),
    convenience: emptyServiceDraft(true),
    pabili: emptyServiceDraft(true),
    instant: emptyServiceDraft(false),
    parcel: {
      motorcycle: { ...emptyServiceDraft(false), maxWeightKg: null, active: true },
      sedan: { ...emptyServiceDraft(false), maxWeightKg: null, active: true }
    },
    taxi: {
      motorcycle: { ...emptyServiceDraft(false), extraStopFee: null, active: true },
      tricycle: { ...emptyServiceDraft(false), extraStopFee: null, active: true },
      car4: { ...emptyServiceDraft(false), extraStopFee: null, active: true },
      car8: { ...emptyServiceDraft(false), extraStopFee: null, active: true }
    }
  };
}

function parseServiceDraft(raw: any, withFreeDelivery: boolean): ServiceRatesV2Draft {
  if (!raw || typeof raw !== 'object') return emptyServiceDraft(withFreeDelivery);
  const d: ServiceRatesV2Draft = {
    delivery: {
      baseFare: toNullableNum(raw.delivery?.baseFare),
      includedKm: toNullableNum(raw.delivery?.includedKm),
      perKm: toNullableNum(raw.delivery?.perKm),
      minFee: toNullableNum(raw.delivery?.minFee),
      maxFee: toNullableNum(raw.delivery?.maxFee)
    },
    pickup: {
      baseFee: toNullableNum(raw.pickup?.baseFee),
      freeKm: toNullableNum(raw.pickup?.freeKm),
      perKm: toNullableNum(raw.pickup?.perKm),
      maxFee: toNullableNum(raw.pickup?.maxFee)
    },
    serviceFee: {
      mode: raw.serviceFee?.mode === 'percent' ? 'percent' : 'flat',
      value: toNullableNum(raw.serviceFee?.value)
    },
    peak: {
      enabled: Boolean(raw.peak?.enabled),
      multiplier: toNullableNum(raw.peak?.multiplier)
    },
    night: {
      enabled: Boolean(raw.night?.enabled),
      surcharge: toNullableNum(raw.night?.surcharge)
    }
  };
  if (withFreeDelivery) {
    d.freeDelivery = {
      enabled: Boolean(raw.freeDelivery?.enabled),
      minSubtotal: toNullableNum(raw.freeDelivery?.minSubtotal)
    };
  }
  return d;
}

export function parseDocToDraftServices(rawDoc: any): {
  isSchema2: boolean;
  version: number;
  draft: DeliveryRatesV2ServicesDraft;
} {
  if (!rawDoc || rawDoc.schema !== 2 || !rawDoc.services) {
    return {
      isSchema2: false,
      version: Number(rawDoc?.version) || 0,
      draft: createEmptyServicesDraft()
    };
  }

  const svcs = rawDoc.services;
  return {
    isSchema2: true,
    version: Number(rawDoc.version) || 1,
    draft: {
      food: parseServiceDraft(svcs.food, true),
      convenience: parseServiceDraft(svcs.convenience, true),
      pabili: parseServiceDraft(svcs.pabili, true),
      instant: parseServiceDraft(svcs.instant, false),
      parcel: {
        motorcycle: {
          ...parseServiceDraft(svcs.parcel?.motorcycle, false),
          maxWeightKg: toNullableNum(svcs.parcel?.motorcycle?.maxWeightKg),
          active: svcs.parcel?.motorcycle?.active !== false
        },
        sedan: {
          ...parseServiceDraft(svcs.parcel?.sedan, false),
          maxWeightKg: toNullableNum(svcs.parcel?.sedan?.maxWeightKg),
          active: svcs.parcel?.sedan?.active !== false
        }
      },
      taxi: {
        motorcycle: {
          ...parseServiceDraft(svcs.taxi?.motorcycle, false),
          extraStopFee: toNullableNum(svcs.taxi?.motorcycle?.extraStopFee),
          active: svcs.taxi?.motorcycle?.active !== false
        },
        tricycle: {
          ...parseServiceDraft(svcs.taxi?.tricycle, false),
          extraStopFee: toNullableNum(svcs.taxi?.tricycle?.extraStopFee),
          active: svcs.taxi?.tricycle?.active !== false
        },
        car4: {
          ...parseServiceDraft(svcs.taxi?.car4, false),
          extraStopFee: toNullableNum(svcs.taxi?.car4?.extraStopFee),
          active: svcs.taxi?.car4?.active !== false
        },
        car8: {
          ...parseServiceDraft(svcs.taxi?.car8, false),
          extraStopFee: toNullableNum(svcs.taxi?.car8?.extraStopFee),
          active: svcs.taxi?.car8?.active !== false
        }
      }
    }
  };
}

function resolveServiceDraft(
  draft: ServiceRatesV2Draft,
  fallback: ServiceRatesV2,
  withFreeDelivery: boolean
): ServiceRatesV2 {
  const delivery: DeliveryFeeRatesV2 = {
    baseFare: draft.delivery.baseFare ?? fallback.delivery.baseFare,
    includedKm: draft.delivery.includedKm ?? fallback.delivery.includedKm,
    perKm: draft.delivery.perKm ?? fallback.delivery.perKm,
    minFee: draft.delivery.minFee ?? fallback.delivery.minFee,
    maxFee: draft.delivery.maxFee ?? fallback.delivery.maxFee
  };
  const pickup: PickupFeeRatesV2 = {
    baseFee: draft.pickup.baseFee ?? fallback.pickup.baseFee,
    freeKm: draft.pickup.freeKm ?? fallback.pickup.freeKm,
    perKm: draft.pickup.perKm ?? fallback.pickup.perKm,
    maxFee: draft.pickup.maxFee ?? fallback.pickup.maxFee
  };
  const serviceFee: ServiceFeeConfigV2 = {
    mode: draft.serviceFee.mode === 'percent' ? 'percent' : 'flat',
    value: draft.serviceFee.value ?? fallback.serviceFee.value
  };
  const peak: PeakConfigV2 = {
    enabled: Boolean(draft.peak.enabled),
    multiplier: draft.peak.multiplier ?? fallback.peak.multiplier
  };
  const night: NightConfigV2 = {
    enabled: Boolean(draft.night.enabled),
    surcharge: draft.night.surcharge ?? fallback.night.surcharge
  };
  const res: ServiceRatesV2 = { delivery, pickup, serviceFee, peak, night };
  if (withFreeDelivery) {
    const fbFree: FreeDeliveryConfigV2 = fallback.freeDelivery || { enabled: false, minSubtotal: 500 };
    res.freeDelivery = {
      enabled: Boolean(draft.freeDelivery?.enabled),
      minSubtotal: draft.freeDelivery?.minSubtotal ?? fbFree.minSubtotal
    };
  }
  return res;
}

export function resolveDraftToSchema2Services(
  draft: DeliveryRatesV2ServicesDraft
): DeliveryRatesV2Services {
  return {
    food: resolveServiceDraft(draft.food, DEFAULT_SCHEMA2_SERVICES.food, true),
    convenience: resolveServiceDraft(draft.convenience, DEFAULT_SCHEMA2_SERVICES.convenience, true),
    pabili: resolveServiceDraft(draft.pabili, DEFAULT_SCHEMA2_SERVICES.pabili, true),
    instant: resolveServiceDraft(draft.instant, DEFAULT_SCHEMA2_SERVICES.instant, false),
    parcel: {
      motorcycle: {
        ...resolveServiceDraft(draft.parcel.motorcycle, DEFAULT_SCHEMA2_SERVICES.parcel.motorcycle, false),
        maxWeightKg:
          draft.parcel.motorcycle.maxWeightKg ??
          DEFAULT_SCHEMA2_SERVICES.parcel.motorcycle.maxWeightKg,
        active: draft.parcel.motorcycle.active !== false
      },
      sedan: {
        ...resolveServiceDraft(draft.parcel.sedan, DEFAULT_SCHEMA2_SERVICES.parcel.sedan, false),
        maxWeightKg:
          draft.parcel.sedan.maxWeightKg ?? DEFAULT_SCHEMA2_SERVICES.parcel.sedan.maxWeightKg,
        active: draft.parcel.sedan.active !== false
      }
    },
    taxi: {
      motorcycle: {
        ...resolveServiceDraft(draft.taxi.motorcycle, DEFAULT_SCHEMA2_SERVICES.taxi.motorcycle, false),
        extraStopFee:
          draft.taxi.motorcycle.extraStopFee ?? DEFAULT_SCHEMA2_SERVICES.taxi.motorcycle.extraStopFee,
        active: draft.taxi.motorcycle.active !== false
      },
      tricycle: {
        ...resolveServiceDraft(draft.taxi.tricycle, DEFAULT_SCHEMA2_SERVICES.taxi.tricycle, false),
        extraStopFee:
          draft.taxi.tricycle.extraStopFee ?? DEFAULT_SCHEMA2_SERVICES.taxi.tricycle.extraStopFee,
        active: draft.taxi.tricycle.active !== false
      },
      car4: {
        ...resolveServiceDraft(draft.taxi.car4, DEFAULT_SCHEMA2_SERVICES.taxi.car4, false),
        extraStopFee: draft.taxi.car4.extraStopFee ?? DEFAULT_SCHEMA2_SERVICES.taxi.car4.extraStopFee,
        active: draft.taxi.car4.active !== false
      },
      car8: {
        ...resolveServiceDraft(draft.taxi.car8, DEFAULT_SCHEMA2_SERVICES.taxi.car8, false),
        extraStopFee: draft.taxi.car8.extraStopFee ?? DEFAULT_SCHEMA2_SERVICES.taxi.car8.extraStopFee,
        active: draft.taxi.car8.active !== false
      }
    }
  };
}

export function servicesToDraft(services: DeliveryRatesV2Services): DeliveryRatesV2ServicesDraft {
  return parseDocToDraftServices({ schema: 2, version: 1, services }).draft;
}

export function countEmptyDraftFields(draft: DeliveryRatesV2ServicesDraft): number {
  let count = 0;
  const checkService = (s: ServiceRatesV2Draft, checkFree: boolean) => {
    if (s.delivery.baseFare === null) count++;
    if (s.delivery.includedKm === null) count++;
    if (s.delivery.perKm === null) count++;
    if (s.delivery.minFee === null) count++;
    if (s.delivery.maxFee === null) count++;
    if (s.pickup.baseFee === null) count++;
    if (s.pickup.freeKm === null) count++;
    if (s.pickup.perKm === null) count++;
    if (s.pickup.maxFee === null) count++;
    if (s.serviceFee.value === null) count++;
    if (s.peak.multiplier === null) count++;
    if (s.night.surcharge === null) count++;
    if (checkFree && s.freeDelivery && s.freeDelivery.minSubtotal === null) count++;
  };
  checkService(draft.food, true);
  checkService(draft.convenience, true);
  checkService(draft.pabili, true);
  checkService(draft.instant, false);
  checkService(draft.parcel.motorcycle, false);
  if (draft.parcel.motorcycle.maxWeightKg === null) count++;
  checkService(draft.parcel.sedan, false);
  if (draft.parcel.sedan.maxWeightKg === null) count++;
  (['motorcycle', 'tricycle', 'car4', 'car8'] as VehicleType[]).forEach((vt) => {
    checkService(draft.taxi[vt], false);
    if (draft.taxi[vt].extraStopFee === null) count++;
  });
  return count;
}

export interface MigrationPreviewRow {
  serviceLabel: string;
  beforeSummary: string;
  afterSummary: string;
}

export function buildLegacyToV2Migration(rawDoc: any): {
  migratedServices: DeliveryRatesV2Services;
  rows: MigrationPreviewRow[];
} {
  const legacyServices = rawDoc?.services && rawDoc?.schema !== 2 ? rawDoc.services : {};
  const legacySurcharges = rawDoc?.surcharges || {};
  const peakFallback: PeakConfigV2 = {
    enabled: Boolean(legacySurcharges?.peak?.enabled),
    multiplier: Number(legacySurcharges?.peak?.multiplier ?? 1.2) || 1.2
  };
  const nightFallback: NightConfigV2 = {
    enabled: Boolean(legacySurcharges?.night?.enabled),
    surcharge: Number(legacySurcharges?.night?.flat ?? 25) || 0
  };

  // Old batch pickup fee (10, 1 km free, P6 per km)
  const rawPickup = rawDoc?.riderPay?.pickup;
  const pickupV2: PickupFeeRatesV2 = {
    baseFee: Number(rawPickup?.minFare ?? DEFAULT_PICKUP_V2.baseFee) || 0,
    freeKm: Number(rawPickup?.freeKm ?? DEFAULT_PICKUP_V2.freeKm) || 0,
    perKm: Number(rawPickup?.perKmExtra ?? DEFAULT_PICKUP_V2.perKm) || 0,
    maxFee: DEFAULT_PICKUP_V2.maxFee
  };

  const mapOldService = (
    raw: any,
    def: ServiceRatesV2,
    withFreeDelivery: boolean
  ): ServiceRatesV2 => {
    const baseFare = Number(raw?.baseFare ?? def.delivery.baseFare);
    const includedKm = Number(raw?.includedKm ?? def.delivery.includedKm);
    const perKm = Number(raw?.perKm ?? def.delivery.perKm);
    const minFee = Number(raw?.minFee ?? def.delivery.minFee);
    const maxFee = Number(raw?.maxFee ?? def.delivery.maxFee);
    const mode: ServiceFeeType = raw?.serviceFeeType === 'percent' ? 'percent' : 'flat';
    const val = Number(raw?.serviceFee ?? def.serviceFee.value);

    const out: ServiceRatesV2 = {
      delivery: { baseFare, includedKm, perKm, minFee, maxFee },
      pickup: { ...pickupV2 },
      serviceFee: { mode, value: val },
      peak: {
        enabled: Boolean(raw?.peakEnabled ?? raw?.peak?.enabled ?? peakFallback.enabled),
        multiplier: Number(raw?.peakMultiplier ?? raw?.peak?.multiplier ?? peakFallback.multiplier) || 1.2
      },
      night: {
        enabled: Boolean(raw?.nightEnabled ?? raw?.night?.enabled ?? nightFallback.enabled),
        surcharge: Number(raw?.nightFlat ?? raw?.night?.surcharge ?? nightFallback.surcharge) || 0
      }
    };
    if (withFreeDelivery) {
      out.freeDelivery = {
        enabled: Boolean(raw?.freeDelivery?.enabled),
        minSubtotal: Number(raw?.freeDelivery?.minSubtotal ?? def.freeDelivery?.minSubtotal ?? 500)
      };
    }
    return out;
  };

  const oldFood = legacyServices.food || rawDoc?.food;
  const oldConv = legacyServices.convenience || rawDoc?.convenience;
  const oldPabili = legacyServices.pabili || rawDoc?.pabili;
  const oldInstant = legacyServices.request_rider || rawDoc?.request_rider || legacyServices.instant;

  const rawParcel = rawDoc?.parcel || legacyServices.parcel || {};
  const oldParcelMoto = rawParcel.motorcycle || (rawParcel.baseFare !== undefined ? rawParcel : null);
  const oldParcelSedan =
    rawParcel.sedan ||
    (oldParcelMoto ? { ...oldParcelMoto, maxWeightKg: 100 } : null);

  const mapOldParcel = (raw: any, def: ParcelVehicleRatesV2): ParcelVehicleRatesV2 => ({
    ...mapOldService(raw, def, false),
    maxWeightKg: Number(raw?.maxWeightKg ?? def.maxWeightKg) || def.maxWeightKg,
    active: true
  });

  const rawRideRates = rawDoc?.rideRates || {};
  const mapOldTaxi = (vt: VehicleType, def: TaxiVehicleRatesV2): TaxiVehicleRatesV2 => {
    const oldT = rawRideRates[vt] || DEFAULT_TAXI_RATES[vt];
    const minFee = Number(oldT?.minFare ?? def.delivery.minFee);
    return {
      delivery: {
        baseFare: Number(oldT?.baseFare ?? def.delivery.baseFare),
        includedKm: Number(oldT?.includedKm ?? def.delivery.includedKm),
        perKm: Number(oldT?.perKm ?? def.delivery.perKm),
        minFee,
        maxFee: Math.max(minFee, Number(oldT?.maxFee ?? def.delivery.maxFee))
      },
      pickup: { ...pickupV2 },
      serviceFee: {
        mode: oldT?.serviceFeeType === 'percent' ? 'percent' : 'flat',
        value: Number(oldT?.serviceFee ?? def.serviceFee.value)
      },
      peak: { ...peakFallback },
      night: { ...nightFallback },
      extraStopFee: Number(oldT?.perStopFee ?? def.extraStopFee),
      active: true
    };
  };

  const migratedServices: DeliveryRatesV2Services = {
    food: mapOldService(oldFood, DEFAULT_SCHEMA2_SERVICES.food, true),
    convenience: mapOldService(oldConv, DEFAULT_SCHEMA2_SERVICES.convenience, true),
    pabili: mapOldService(oldPabili, DEFAULT_SCHEMA2_SERVICES.pabili, true),
    instant: mapOldService(oldInstant, DEFAULT_SCHEMA2_SERVICES.instant, false),
    parcel: {
      motorcycle: mapOldParcel(oldParcelMoto, DEFAULT_SCHEMA2_SERVICES.parcel.motorcycle),
      sedan: mapOldParcel(oldParcelSedan, DEFAULT_SCHEMA2_SERVICES.parcel.sedan)
    },
    taxi: {
      motorcycle: mapOldTaxi('motorcycle', DEFAULT_SCHEMA2_SERVICES.taxi.motorcycle),
      tricycle: mapOldTaxi('tricycle', DEFAULT_SCHEMA2_SERVICES.taxi.tricycle),
      car4: mapOldTaxi('car4', DEFAULT_SCHEMA2_SERVICES.taxi.car4),
      car8: mapOldTaxi('car8', DEFAULT_SCHEMA2_SERVICES.taxi.car8)
    }
  };

  const fmtFee = (sf: ServiceFeeConfigV2) =>
    sf.mode === 'percent' ? `${sf.value}%` : `₱${sf.value}`;
  const fmtOldServiceFee = (raw: any, def: ServiceFeeConfigV2) => {
    if (!raw) return `Not set (default ${fmtFee(def)})`;
    return raw.serviceFeeType === 'percent'
      ? `${Number(raw.serviceFee ?? 0)}%`
      : `₱${Number(raw.serviceFee ?? 0)}`;
  };
  const fmtOldDelivery = (raw: any) => {
    if (!raw) return 'Not set (uses defaults)';
    return `₱${Number(raw.baseFare ?? 0)} / ${Number(raw.includedKm ?? 0)}km + ₱${Number(raw.perKm ?? 0)}/km (min ₱${Number(raw.minFee ?? 0)}, max ₱${Number(raw.maxFee ?? 0)})`;
  };
  const fmtNewDelivery = (s: ServiceRatesV2) =>
    `₱${s.delivery.baseFare} / ${s.delivery.includedKm}km + ₱${s.delivery.perKm}/km (min ₱${s.delivery.minFee}, max ₱${s.delivery.maxFee}) • Pickup ₱${s.pickup.baseFee} (${s.pickup.freeKm}km free, +₱${s.pickup.perKm}/km) • Fee ${fmtFee(s.serviceFee)}`;

  const rows: MigrationPreviewRow[] = [
    {
      serviceLabel: 'Delivio Food',
      beforeSummary: `${fmtOldDelivery(oldFood)} • Fee ${fmtOldServiceFee(oldFood, DEFAULT_SCHEMA2_SERVICES.food.serviceFee)}`,
      afterSummary: fmtNewDelivery(migratedServices.food)
    },
    {
      serviceLabel: 'Delivio Mart',
      beforeSummary: `${fmtOldDelivery(oldConv)} • Fee ${fmtOldServiceFee(oldConv, DEFAULT_SCHEMA2_SERVICES.convenience.serviceFee)}`,
      afterSummary: fmtNewDelivery(migratedServices.convenience)
    },
    {
      serviceLabel: 'Delivio Pabili',
      beforeSummary: `${fmtOldDelivery(oldPabili)} • Fee ${fmtOldServiceFee(oldPabili, DEFAULT_SCHEMA2_SERVICES.pabili.serviceFee)}`,
      afterSummary: fmtNewDelivery(migratedServices.pabili)
    },
    {
      serviceLabel: 'Delivio Instant',
      beforeSummary: `${fmtOldDelivery(oldInstant)} • Fee ${fmtOldServiceFee(oldInstant, DEFAULT_SCHEMA2_SERVICES.instant.serviceFee)}`,
      afterSummary: `${fmtNewDelivery(migratedServices.instant)} (merchant pays)`
    },
    {
      serviceLabel: 'Parcel (Motorcycle)',
      beforeSummary: `${fmtOldDelivery(oldParcelMoto)} • Fee ${fmtOldServiceFee(oldParcelMoto, DEFAULT_SCHEMA2_SERVICES.parcel.motorcycle.serviceFee)}`,
      afterSummary: `${fmtNewDelivery(migratedServices.parcel.motorcycle)} • Max ${migratedServices.parcel.motorcycle.maxWeightKg}kg • Active`
    },
    {
      serviceLabel: 'Parcel (Sedan)',
      beforeSummary: rawParcel.sedan
        ? `${fmtOldDelivery(rawParcel.sedan)} • Fee ${fmtOldServiceFee(rawParcel.sedan, DEFAULT_SCHEMA2_SERVICES.parcel.sedan.serviceFee)}`
        : 'Copied from Motorcycle (100kg)',
      afterSummary: `${fmtNewDelivery(migratedServices.parcel.sedan)} • Max ${migratedServices.parcel.sedan.maxWeightKg}kg • Active`
    },
    ...(['motorcycle', 'tricycle', 'car4', 'car8'] as VehicleType[]).map((vt) => {
      const oldT = rawRideRates[vt];
      const newT = migratedServices.taxi[vt];
      return {
        serviceLabel: `Taxi (${vt})`,
        beforeSummary: oldT
          ? `₱${Number(oldT.baseFare)} / ${Number(oldT.includedKm)}km + ₱${Number(oldT.perKm)}/km • Stop ₱${Number(oldT.perStopFee)} • Fee ${fmtOldServiceFee(oldT, newT.serviceFee)}`
          : 'Default Taxi rates',
        afterSummary: `${fmtNewDelivery(newT)} • Stop ₱${newT.extraStopFee} • ${newT.active ? 'Active' : 'Off'}`
      };
    })
  ];

  return { migratedServices, rows };
}

export interface SimulationInput {
  services: DeliveryRatesV2Services;
  commission: CommissionSettings;
  dispatch: DispatchSettings;
  vat: PlatformVatConfig;
  service: Schema2ServiceKey;
  parcelVehicle: ParcelSubVehicle;
  taxiVehicle: VehicleType;
  bookingNumber: 1 | 2 | 3;
  tripKm: number;
  pickupKm: number;
  itemsSubtotal: number;
  merchantVoucher: number;
  tip: number;
  isPeak: boolean;
  isNight: boolean;
  deliveryOption: DeliveryOptionType;
  extraStops: number;
}

export interface SimulationResult {
  serviceRates: ServiceRatesV2;
  baseClampedDeliveryFee: number;
  peakAdjustedDeliveryFee: number;
  nightSurchargeAmount: number;
  deliveryOptionAdjustment: number;
  extraStopsFee: number;
  computedDeliveryFee: number;
  freeDeliveryApplied: boolean;
  freeDeliverySubsidy: number;
  pickupFee: number;
  serviceFeeAmount: number;
  serviceFeePayer: 'customer' | 'merchant';
  vatAmount: number;
  vatIncludedInPrice: boolean;
  customerItems: number;
  customerDeliveryFee: number;
  customerServiceFee: number;
  customerTotal: number;
  merchantItemsGross: number;
  merchantVoucherDeducted: number;
  merchantCommissionRate: number;
  merchantCommissionAmount: number;
  merchantNet: number;
  merchantPaysTotal: number;
  riderCommissionRate: number;
  riderGross: number;
  riderCommissionAmount: number;
  riderNetBeforeTip: number;
  riderTotalWithTip: number;
  platformKeeps: number;
}

export function simulatePricingV2(input: SimulationInput): SimulationResult {
  const {
    services,
    commission,
    dispatch,
    vat,
    service,
    parcelVehicle,
    taxiVehicle,
    bookingNumber,
    tripKm,
    pickupKm,
    itemsSubtotal,
    merchantVoucher,
    tip,
    isPeak,
    isNight,
    deliveryOption,
    extraStops
  } = input;

  let rates: ServiceRatesV2;
  let extraStopFeeRate = 0;

  if (service === 'parcel') {
    rates = services.parcel[parcelVehicle] || DEFAULT_SCHEMA2_SERVICES.parcel[parcelVehicle];
  } else if (service === 'taxi') {
    const tRates = services.taxi[taxiVehicle] || DEFAULT_SCHEMA2_SERVICES.taxi[taxiVehicle];
    rates = tRates;
    extraStopFeeRate = Number(tRates.extraStopFee || 0);
  } else {
    rates = services[service] || DEFAULT_SCHEMA2_SERVICES[service];
  }

  // 1. Delivery fee = clamp(baseFare + max(0, km - includedKm) * perKm, minFee, maxFee)
  const extraTripKm = Math.max(0, tripKm - rates.delivery.includedKm);
  const rawDelivery = rates.delivery.baseFare + extraTripKm * rates.delivery.perKm;
  const clampedDelivery =
    rates.delivery.maxFee > 0
      ? Math.min(rates.delivery.maxFee, Math.max(rates.delivery.minFee, rawDelivery))
      : Math.max(rates.delivery.minFee, rawDelivery);

  // Peak & Night
  const peakAdjusted =
    isPeak && rates.peak.enabled
      ? clampedDelivery * Math.max(1, rates.peak.multiplier)
      : clampedDelivery;
  const nightSurchargeAmount = isNight && rates.night.enabled ? Math.max(0, rates.night.surcharge) : 0;
  let deliveryAfterTime = peakAdjusted + nightSurchargeAmount;

  // Delivery option adjustment (food and convenience only)
  let deliveryOptionAdjustment = 0;
  if (service === 'food' || service === 'convenience') {
    const optCfg =
      dispatch?.options?.[deliveryOption] || DEFAULT_DISPATCH_SETTINGS.options[deliveryOption];
    if (optCfg) {
      if (optCfg.feeAdjustType === 'percent') {
        deliveryOptionAdjustment = (deliveryAfterTime * (Number(optCfg.feeAdjustValue) || 0)) / 100;
      } else {
        deliveryOptionAdjustment = Number(optCfg.feeAdjustValue) || 0;
      }
      deliveryAfterTime = Math.max(0, deliveryAfterTime + deliveryOptionAdjustment);
    }
  }

  // Taxi extra stop fee
  const extraStopsFee = service === 'taxi' ? Math.max(0, extraStops) * extraStopFeeRate : 0;
  const computedDeliveryFee = Math.max(0, deliveryAfterTime + extraStopsFee);

  // 2. Free delivery (food, convenience, pabili only; platform pays rider)
  const hasFreeDeliverySupport =
    service === 'food' || service === 'convenience' || service === 'pabili';
  const freeDeliveryApplied = Boolean(
    hasFreeDeliverySupport &&
      rates.freeDelivery?.enabled &&
      itemsSubtotal >= (rates.freeDelivery?.minSubtotal ?? 0)
  );
  const freeDeliverySubsidy = freeDeliveryApplied ? computedDeliveryFee : 0;
  const customerDeliveryFee = freeDeliveryApplied ? 0 : computedDeliveryFee;

  // 3. Pick Up fee (first booking of a batch only; paid by platform)
  let pickupFee = 0;
  if (bookingNumber === 1) {
    const rawPickup =
      rates.pickup.baseFee + Math.max(0, pickupKm - rates.pickup.freeKm) * rates.pickup.perKm;
    pickupFee =
      rates.pickup.maxFee > 0
        ? Math.min(rates.pickup.maxFee, Math.max(0, rawPickup))
        : Math.max(0, rawPickup);
  }

  // 4. Service fee
  const isMerchantServiceFee = service === 'instant';
  let serviceFeeAmount = 0;
  if (rates.serviceFee.mode === 'percent') {
    if (service === 'food' || service === 'convenience' || service === 'pabili') {
      serviceFeeAmount = ((itemsSubtotal + computedDeliveryFee) * rates.serviceFee.value) / 100;
    } else {
      serviceFeeAmount = (computedDeliveryFee * rates.serviceFee.value) / 100;
    }
  } else {
    serviceFeeAmount = Math.max(0, rates.serviceFee.value);
  }

  // 5. Merchant figures
  const isCatalogMerchant = service === 'food' || service === 'convenience';
  const merchantItemsGross = isCatalogMerchant ? itemsSubtotal : 0;
  const merchantVoucherDeducted = isCatalogMerchant
    ? Math.min(itemsSubtotal, Math.max(0, merchantVoucher))
    : 0;
  const netItemsAfterVoucher = Math.max(0, merchantItemsGross - merchantVoucherDeducted);
  const merchantCommissionRate = Number(
    commission?.merchantDefault ?? DEFAULT_COMMISSION_SETTINGS.merchantDefault
  );
  const merchantCommissionAmount = isCatalogMerchant
    ? (netItemsAfterVoucher * merchantCommissionRate) / 100
    : 0;
  const merchantNet = isCatalogMerchant ? netItemsAfterVoucher - merchantCommissionAmount : 0;
  const merchantPaysTotal = service === 'instant' ? computedDeliveryFee + serviceFeeAmount : 0;

  // 6. Customer figures & VAT
  const customerItems = isCatalogMerchant
    ? netItemsAfterVoucher
    : service === 'pabili'
    ? itemsSubtotal
    : 0;
  const customerServiceFee = isMerchantServiceFee ? 0 : serviceFeeAmount;
  const customerFinalDeliveryFee = service === 'instant' ? 0 : customerDeliveryFee;
  const customerTip = service === 'instant' ? 0 : tip;

  const vatRate = vat?.enabled ? Math.max(0, Number(vat.percent) || 0) : 0;
  const vatBase = vat?.base || 'serviceFee';
  const vatMode = vat?.mode || 'added';

  let vatAmount = 0;
  if (vatRate > 0 && service !== 'instant') {
    const taxableBase =
      vatBase === 'total'
        ? customerItems + customerFinalDeliveryFee + customerServiceFee
        : vatBase === 'fees'
        ? customerFinalDeliveryFee + customerServiceFee
        : customerServiceFee;

    if (vatMode === 'added') {
      vatAmount = (taxableBase * vatRate) / 100;
    } else {
      vatAmount = taxableBase - taxableBase / (1 + vatRate / 100);
    }
  }

  const customerTotal =
    service === 'instant'
      ? 0
      : customerItems +
        customerFinalDeliveryFee +
        customerServiceFee +
        customerTip +
        (vatMode === 'added' ? vatAmount : 0);

  // 7. Rider figures
  const riderCommissionRate =
    bookingNumber === 1
      ? Number(commission?.rider?.single ?? DEFAULT_COMMISSION_SETTINGS.rider.single)
      : bookingNumber === 2
      ? Number(commission?.rider?.second ?? DEFAULT_COMMISSION_SETTINGS.rider.second)
      : Number(commission?.rider?.thirdPlus ?? DEFAULT_COMMISSION_SETTINGS.rider.thirdPlus);

  const riderGross = computedDeliveryFee + pickupFee;
  const riderCommissionAmount = (riderGross * riderCommissionRate) / 100;
  const riderNetBeforeTip = riderGross - riderCommissionAmount;
  const riderTotalWithTip = riderNetBeforeTip + Math.max(0, tip);

  // 8. Platform keeps
  const platformKeeps =
    serviceFeeAmount +
    merchantCommissionAmount +
    riderCommissionAmount -
    pickupFee -
    freeDeliverySubsidy;

  return {
    serviceRates: rates,
    baseClampedDeliveryFee: clampedDelivery,
    peakAdjustedDeliveryFee: peakAdjusted,
    nightSurchargeAmount,
    deliveryOptionAdjustment,
    extraStopsFee,
    computedDeliveryFee,
    freeDeliveryApplied,
    freeDeliverySubsidy,
    pickupFee,
    serviceFeeAmount,
    serviceFeePayer: isMerchantServiceFee ? 'merchant' : 'customer',
    vatAmount,
    vatIncludedInPrice: vatMode === 'included',
    customerItems,
    customerDeliveryFee: customerFinalDeliveryFee,
    customerServiceFee,
    customerTotal,
    merchantItemsGross,
    merchantVoucherDeducted,
    merchantCommissionRate,
    merchantCommissionAmount,
    merchantNet,
    merchantPaysTotal,
    riderCommissionRate,
    riderGross,
    riderCommissionAmount,
    riderNetBeforeTip,
    riderTotalWithTip,
    platformKeeps
  };
}
