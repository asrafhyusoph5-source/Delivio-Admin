import React, { useState, useEffect, useMemo, useRef } from 'react';
import { useSearchParams, useNavigate } from 'react-router-dom';
import L from 'leaflet';
import {
  db,
  collection,
  query,
  limit,
  onSnapshot,
  doc,
  updateDoc,
  getDoc,
  getDocs,
  arrayUnion,
  Timestamp,
  runTransaction,
  increment
} from '../firebase';
import { useCity } from '../context/CityContext';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import { logAuditEvent } from '../utils/audit';
import { exportToCsv } from '../utils/exportCsv';
import { ExportDateModal } from '../components/common/ExportDateModal';
import { formatTimestamp, formatRelativeTime, nowTs, arrayNowTs } from '../utils/date';
import { formatOrderNumber, matchesOrderSearch } from '../utils/orderNumber';
import { getChainOptions, resolveOrderChainId, resolveOrderMerchantDisplay } from '../utils/outletUtils';
import {
  PARCEL_STATUS_ORDER,
  getNextParcelStatus,
  normalizeParcelVehicle,
  getParcelVehicleLabel,
  getParcelFeePayer,
  getParcelCashRuleSummary,
  getOrderCashCollectedAmount
} from '../utils/parcel';
import type { Order, OrderStatus, OrderServiceType, Merchant } from '../types';
import {
  VEHICLE_TYPES,
  VEHICLE_LABELS,
  SERVICE_LABELS,
  type VehicleType
} from '../constants';
import {
  Search,
  Filter,
  Download,
  LayoutGrid,
  List,
  Clock,
  Phone,
  User,
  Store,
  Car,
  AlertTriangle,
  RotateCcw,
  Ban,
  CheckCircle2,
  X,
  MapPin,
  ExternalLink,
  Loader2,
  ChevronRight,
  Wallet,
  CreditCard,
  Banknote,
  Truck,
  ChevronDown,
  Calendar,
  Navigation,
  Edit,
  Zap,
  Layers,
  Split,
  Route,
  MessageSquare,
  ShoppingBag,
  Building2,
  HelpCircle,
  UserCheck
} from 'lucide-react';
import { ConfirmationModal } from '../components/common/ConfirmationModal';
import { OrderChatsViewer } from '../components/chat/OrderChatsViewer';
import { WhyNoRiderModal } from '../components/orders/WhyNoRiderModal';
import { AssignRiderModal } from '../components/orders/AssignRiderModal';

export const FulfillmentChip: React.FC<{ order: Order }> = ({ order }) => {
  const isScheduled = Boolean(
    order.scheduledFor ||
    (order as any).isScheduled ||
    order.fulfillmentType === 'scheduled' ||
    (order as any).scheduled === true
  );

  if (isScheduled) {
    const formatted = order.scheduledFor ? formatTimestamp(order.scheduledFor) : 'Scheduled';
    return (
      <span
        title={`Scheduled for ${formatted}. Admin can view and manage before release.`}
        className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-purple-100 text-purple-900 dark:bg-purple-950/70 dark:text-purple-300 border border-purple-300 dark:border-purple-800 whitespace-nowrap shadow-2xs"
      >
        <Clock className="w-3 h-3 text-purple-600 dark:text-purple-400 shrink-0" />
        <span>Scheduled: {formatted}</span>
      </span>
    );
  }

  if (order.serviceType === 'taxi') {
    return (
      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-100 text-amber-900 dark:bg-amber-950/70 dark:text-amber-300 border border-amber-300 dark:border-amber-700 whitespace-nowrap">
        <Car className="w-3 h-3 text-amber-600 shrink-0" />
        <span>Taxi</span>
      </span>
    );
  }

  const isPickup = Boolean(order.isPickup || order.fulfillmentType === 'pickup' || (order.serviceType as any) === 'pickup');

  if (isPickup) {
    return (
      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-100 text-amber-900 dark:bg-amber-950/70 dark:text-amber-300 border border-amber-300 dark:border-amber-700 whitespace-nowrap">
        <Store className="w-3 h-3 text-amber-700 shrink-0" />
        <span>Pick Up</span>
      </span>
    );
  }

  return (
    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-blue-50 text-blue-800 dark:bg-blue-950/60 dark:text-blue-300 border border-blue-200 dark:border-blue-800 whitespace-nowrap">
      <Truck className="w-3 h-3 text-blue-600 shrink-0" />
      <span>Delivery</span>
    </span>
  );
};

export const ServiceChips: React.FC<{ order: Order }> = ({ order }) => {
  if (order.serviceType === 'taxi') {
    const vType = (order.vehicleType || order.riderVehicle?.vehicleType || 'motorcycle') as VehicleType;
    const vConfig = VEHICLE_TYPES.find((v) => v.id === vType);

    return (
      <div className="flex flex-wrap items-center gap-1">
        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-extrabold bg-blue-600 text-white shadow-xs">
          <Car className="w-3 h-3" />
          <span>Delivio Taxi</span>
        </span>
        <span className={`inline-flex items-center px-1.5 py-0.5 rounded-md text-[10px] font-bold border ${vConfig?.badgeColor || 'bg-gray-100 text-gray-800'}`}>
          {vConfig?.shortLabel || VEHICLE_LABELS[vType] || vType}
        </span>
      </div>
    );
  }

  const label = SERVICE_LABELS[order.serviceType] || order.serviceType.replace('_', ' ');
  const isInstant = order.serviceType === 'request_rider';
  const reqStatus = order.riderRequest?.status;

  if (isInstant) {
    return (
      <div className="flex flex-wrap items-center gap-1">
        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-extrabold bg-amber-100 text-amber-950 dark:bg-amber-950/70 dark:text-amber-300 border border-amber-300 dark:border-amber-700">
          <Zap className="w-3 h-3 text-amber-600 shrink-0" />
          <span>{label}</span>
        </span>
        {reqStatus && (
          <span
            className={`inline-flex items-center px-1.5 py-0.5 rounded-md text-[10px] font-bold border ${
              reqStatus.toLowerCase() === 'searching'
                ? 'bg-red-50 text-red-700 border-red-200 dark:bg-red-950/50 dark:text-red-300 dark:border-red-800'
                : 'bg-gray-100 text-gray-700 border-gray-200 dark:bg-zinc-800 dark:text-zinc-300 dark:border-zinc-700'
            }`}
          >
            {reqStatus}
          </span>
        )}
      </div>
    );
  }

  if (order.serviceType === 'parcel') {
    const parcelVehicle = getParcelVehicleLabel(order.vehicleType);
    const feePayer = getParcelFeePayer(order);
    return (
      <div className="flex flex-wrap items-center gap-1">
        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-extrabold bg-purple-100 text-purple-900 dark:bg-purple-950/70 dark:text-purple-200 border border-purple-300 dark:border-purple-800">
          <span>{label}</span>
        </span>
        <span className="inline-flex items-center px-1.5 py-0.5 rounded-md text-[10px] font-bold bg-blue-50 text-blue-800 dark:bg-blue-950/60 dark:text-blue-300 border border-blue-200 dark:border-blue-800">
          {parcelVehicle}
        </span>
        {feePayer && (
          <span className="inline-flex items-center px-1.5 py-0.5 rounded-md text-[10px] font-semibold bg-gray-100 text-gray-700 dark:bg-zinc-800 dark:text-zinc-300 border border-gray-200 dark:border-zinc-700 capitalize">
            Fee: {feePayer}
          </span>
        )}
      </div>
    );
  }

  return (
    <span className="px-2 py-0.5 rounded-md text-[10px] font-bold bg-gray-100 dark:bg-zinc-800 text-gray-800 dark:text-zinc-200">
      {label}
    </span>
  );
};

export const PaymentChip: React.FC<{ order: Order }> = ({ order }) => {
  const method = (order.paymentMethod || order.payment?.method || 'cod').toLowerCase();
  const provider = order.paymentProvider || order.payment?.provider;
  const status =
    order.paymentStatus ||
    order.payment?.status ||
    (order.walletRefunded ? 'Refunded' : method === 'wallet' ? 'Paid' : 'Pending');
  const isRefunded = order.walletRefunded;

  if (method === 'wallet') {
    return (
      <div className="inline-flex flex-col gap-0.5 items-start">
        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-100 text-amber-900 dark:bg-amber-950/70 dark:text-amber-300 border border-amber-300 dark:border-amber-700">
          <Wallet className="w-3 h-3 text-amber-600 shrink-0" />
          <span>Delivio Wallet</span>
        </span>
        <span
          className={`text-[9px] font-semibold px-1 rounded ${
            isRefunded
              ? 'bg-blue-100 text-blue-700 dark:bg-blue-950 dark:text-blue-300 font-bold'
              : 'text-gray-500 dark:text-zinc-400'
          }`}
        >
          {isRefunded ? 'Refunded' : status || 'Paid'}
        </span>
      </div>
    );
  }

  if (method === 'online') {
    return (
      <div className="inline-flex flex-col gap-0.5 items-start">
        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-blue-100 text-blue-900 dark:bg-blue-950/70 dark:text-blue-300 border border-blue-300 dark:border-blue-700">
          <CreditCard className="w-3 h-3 text-blue-600 shrink-0" />
          <span>Paid Online{provider ? ` (${provider})` : ''}</span>
        </span>
        <span className="text-[9px] font-semibold text-gray-500 dark:text-zinc-400 px-1">
          {status || 'Paid'}
        </span>
      </div>
    );
  }

  const collectedAmt = getOrderCashCollectedAmount(order);

  return (
    <div className="inline-flex flex-col gap-0.5 items-start">
      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-50 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300 border border-emerald-300 dark:border-emerald-800">
        <Banknote className="w-3 h-3 text-emerald-600 shrink-0" />
        <span>COD</span>
      </span>
      <span className="text-[9px] font-semibold text-gray-500 dark:text-zinc-400 px-1">
        {collectedAmt > 0 || order.cashCollected === true
          ? order.cashCollectedStage
            ? `Collected (${order.cashCollectedStage})`
            : 'Collected'
          : status || 'To Collect'}
      </span>
    </div>
  );
};

export const EditedByMerchantBadge: React.FC<{ order: Order }> = ({ order }) => {
  const isEdited = Boolean(
    order.editedByMerchant ||
    order.isEditedByMerchant ||
    (order.originalItems && order.originalItems.length > 0) ||
    (order.originalTotal !== undefined && order.originalTotal !== null && order.originalTotal !== order.fees?.total)
  );

  if (!isEdited) return null;

  return (
    <span
      title={order.editNote ? `Merchant Edit Note: ${order.editNote}` : 'Order was modified by the merchant'}
      className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-extrabold bg-amber-100 text-amber-900 dark:bg-amber-950/80 dark:text-amber-300 border border-amber-400 dark:border-amber-700 shadow-2xs whitespace-nowrap"
    >
      <Edit className="w-3 h-3 text-amber-600 dark:text-amber-400 shrink-0" />
      <span>Edited by merchant</span>
    </span>
  );
};

export const OrderItemSelectionsView: React.FC<{ item: any }> = ({ item }) => {
  const selections: Array<{ label: string; price?: number }> = [];

  if (Array.isArray(item.selections)) {
    item.selections.forEach((s: any) => {
      if (typeof s === 'string') {
        selections.push({ label: s });
      } else if (s && typeof s === 'object') {
        const choiceName = s.choiceName || s.name || s.label || s.title || '';
        const setName = s.setName || s.group || s.set || '';
        const label = setName && choiceName && setName !== choiceName ? `${setName}: ${choiceName}` : choiceName || setName;
        const p = typeof s.price === 'number' ? s.price : undefined;
        if (label) selections.push({ label, price: p });
      }
    });
  } else if (Array.isArray(item.selectedSets)) {
    item.selectedSets.forEach((s: any) => {
      if (s && typeof s === 'object') {
        const choiceName = s.choiceName || s.name || s.choice || '';
        const setName = s.setName || s.name || '';
        const label = setName && choiceName && setName !== choiceName ? `${setName}: ${choiceName}` : choiceName || setName;
        const p = typeof s.price === 'number' ? s.price : undefined;
        if (label) selections.push({ label, price: p });
      }
    });
  } else if (item.selectedSets && typeof item.selectedSets === 'object') {
    Object.entries(item.selectedSets).forEach(([key, val]: [string, any]) => {
      if (Array.isArray(val)) {
        val.forEach((v: any) => {
          if (typeof v === 'string') selections.push({ label: `${key}: ${v}` });
          else if (v && typeof v === 'object') {
            const cName = v.choiceName || v.name || v.label || '';
            selections.push({ label: `${key}: ${cName}`, price: typeof v.price === 'number' ? v.price : undefined });
          }
        });
      } else if (typeof val === 'string') {
        selections.push({ label: `${key}: ${val}` });
      } else if (val && typeof val === 'object') {
        const cName = val.choiceName || val.name || '';
        selections.push({ label: `${key}: ${cName}`, price: typeof val.price === 'number' ? val.price : undefined });
      }
    });
  } else if (Array.isArray(item.choices)) {
    item.choices.forEach((c: any) => {
      if (typeof c === 'string') selections.push({ label: c });
      else if (c && typeof c === 'object') {
        selections.push({ label: c.name || c.choiceName || '', price: typeof c.price === 'number' ? c.price : undefined });
      }
    });
  }

  const hasBasePrice = typeof item.basePrice === 'number' && item.basePrice > 0;
  const unitPrice = Number(item.unitPrice ?? item.price ?? 0);

  if (selections.length === 0 && !hasBasePrice) return null;

  return (
    <div className="mt-1 pl-2 border-l-2 border-amber-300 dark:border-amber-600/70 space-y-0.5 text-[11px]">
      {hasBasePrice && (
        <div className="text-gray-500 dark:text-zinc-400 font-medium">
          Base: <span className="font-mono text-gray-800 dark:text-zinc-200">₱{Number(item.basePrice).toFixed(2)}</span>
          {unitPrice !== Number(item.basePrice) && (
            <span className="ml-1.5 text-gray-400 dark:text-zinc-500">
              (Item price: <span className="font-mono text-gray-800 dark:text-zinc-200 font-semibold">₱{unitPrice.toFixed(2)}</span>)
            </span>
          )}
        </div>
      )}
      {selections.map((sel, sIdx) => (
        <div key={sIdx} className="text-gray-700 dark:text-zinc-300 flex items-center gap-1.5 flex-wrap">
          <span className="w-1 h-1 rounded-full bg-amber-500 shrink-0" />
          <span className="font-medium">{sel.label}</span>
          {typeof sel.price === 'number' && (
            <span className="font-mono text-[10px] text-amber-700 dark:text-amber-400 font-bold">
              {sel.price === 0 ? '(Free)' : `(+₱${sel.price.toFixed(2)})`}
            </span>
          )}
        </div>
      ))}
    </div>
  );
};

export const DeliveryOptionChip: React.FC<{ option?: string }> = ({ option }) => {
  if (!option) return null;
  const opt = option.toLowerCase();
  if (opt === 'priority') {
    return (
      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-black uppercase tracking-wider bg-rose-100 text-rose-800 dark:bg-rose-950/70 dark:text-rose-300 border border-rose-300 dark:border-rose-800 shadow-2xs">
        <Zap className="w-3 h-3 text-rose-600 fill-rose-500 shrink-0" />
        <span>Priority</span>
      </span>
    );
  }
  if (opt === 'saver') {
    return (
      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wider bg-emerald-100 text-emerald-800 dark:bg-emerald-950/70 dark:text-emerald-300 border border-emerald-300 dark:border-emerald-800 shadow-2xs">
        <Clock className="w-3 h-3 text-emerald-600 shrink-0" />
        <span>Saver</span>
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wider bg-blue-100 text-blue-800 dark:bg-blue-950/70 dark:text-blue-300 border border-blue-300 dark:border-blue-800 shadow-2xs">
      <span>Standard</span>
    </span>
  );
};

export const HoldCountdown: React.FC<{ order: Order }> = ({ order }) => {
  const [secondsLeft, setSecondsLeft] = useState<number | null>(null);

  useEffect(() => {
    if (!order.holdUntil?.seconds) {
      setSecondsLeft(null);
      return;
    }
    const update = () => {
      const diff = Math.floor(order.holdUntil!.seconds - Date.now() / 1000);
      setSecondsLeft(Math.max(0, diff));
    };
    update();
    const iv = setInterval(update, 1000);
    return () => clearInterval(iv);
  }, [order.holdUntil]);

  const opt = (order.deliveryOption || 'standard').toLowerCase();
  if (opt === 'priority') {
    return null;
  }

  const isSaver = opt === 'saver';
  const isStandard = opt === 'standard';

  // For Standard delivery, hold ends early if merchant marks order as Ready
  const isReady =
    order.status === 'Ready' ||
    order.status?.toLowerCase() === 'ready' ||
    Boolean(order.isReady);

  if (isStandard && isReady) {
    return (
      <span
        title="Standard: Hold released early because merchant marked order Ready"
        className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-50 dark:bg-emerald-950/60 text-emerald-800 dark:text-emerald-300 border border-emerald-300 dark:border-emerald-800"
      >
        <Clock className="w-3 h-3 text-emerald-600 shrink-0" />
        <span>Hold released (Ready)</span>
      </span>
    );
  }

  if (secondsLeft === null) return null;

  if (secondsLeft <= 0) {
    return (
      <span
        title={isSaver ? 'Saver: exact hold time ended' : 'Standard: hold time ended'}
        className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-medium bg-gray-100 dark:bg-zinc-800 text-gray-500 dark:text-zinc-400"
      >
        <Clock className="w-2.5 h-2.5" /> Hold released
      </span>
    );
  }

  const m = Math.floor(secondsLeft / 60);
  const s = secondsLeft % 60;
  const ruleText = isSaver ? 'Exact hold time' : 'Ends at Ready or hold time';
  const ruleTooltip = isSaver
    ? 'Saver: the order is held for the exact hold time, even if the merchant marks it Ready'
    : 'Standard: the order is held for up to the hold time, and the hold ends early if the merchant marks it Ready';

  return (
    <span
      title={`Hold countdown: ${m}:${s.toString().padStart(2, '0')} • Rule: ${ruleTooltip}`}
      className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-100 dark:bg-amber-950/70 text-amber-900 dark:text-amber-200 border border-amber-300 dark:border-amber-700 animate-pulse whitespace-nowrap"
    >
      <Clock className="w-3 h-3 text-amber-600 shrink-0" />
      <span>Hold {m}:{s.toString().padStart(2, '0')}</span>
      <span className="opacity-80 font-medium text-[9px]">({ruleText})</span>
    </span>
  );
};

export const BatchInfoBadge: React.FC<{
  order: Order;
  onClickBatch?: (batchId: string) => void;
}> = ({ order, onClickBatch }) => {
  if (!order.batchId) return null;
  return (
    <button
      type="button"
      onClick={(e) => {
        if (onClickBatch) {
          e.stopPropagation();
          onClickBatch(order.batchId!);
        }
      }}
      className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-mono font-bold bg-purple-100 dark:bg-purple-950/70 text-purple-900 dark:text-purple-200 border border-purple-300 dark:border-purple-800 hover:bg-purple-200 dark:hover:bg-purple-900 transition-colors shadow-2xs"
      title={`Batch ID: ${order.batchId}`}
    >
      <Layers className="w-3 h-3 text-purple-600 shrink-0" />
      <span>Batch #{order.batchId.slice(-6)}</span>
      {order.bookingRank && (
        <span className="px-1 py-0.2 rounded bg-purple-200 dark:bg-purple-900 text-purple-950 dark:text-purple-100 font-extrabold text-[9px]">
          #{order.bookingRank}{order.batchTotalBookings ? ` of ${order.batchTotalBookings}` : ''}
        </span>
      )}
    </button>
  );
};

export const SplitLinksView: React.FC<{
  order: Order;
  onSelectOrderById?: (orderId: string) => void;
}> = ({ order, onSelectOrderById }) => {
  if (!order.splitOf && !order.splitOut) return null;

  const splitOutObj = typeof order.splitOut === 'object' && order.splitOut !== null ? order.splitOut : null;
  const childEntries: Array<{ orderId: string; seq?: number }> = [];
  if (typeof order.splitOut === 'string') {
    childEntries.push({ orderId: order.splitOut });
  } else if (splitOutObj) {
    if (Array.isArray(splitOutObj.children) && splitOutObj.children.length > 0) {
      splitOutObj.children.forEach((c: any) => {
        if (c?.orderId) childEntries.push({ orderId: c.orderId, seq: c.seq });
      });
    } else if (splitOutObj.childOrderId) {
      childEntries.push({ orderId: splitOutObj.childOrderId });
    }
  }

  return (
    <div className="flex flex-wrap items-center gap-1.5 text-[10px]">
      {order.splitOf && (
        <button
          type="button"
          onClick={(e) => {
            if (onSelectOrderById) {
              e.stopPropagation();
              onSelectOrderById(order.splitOf!);
            }
          }}
          className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full font-mono font-bold bg-orange-100 dark:bg-orange-950/70 text-orange-900 dark:text-orange-200 border border-orange-300 dark:border-orange-800 hover:bg-orange-200 transition-colors cursor-pointer"
          title={`Split from parent order #${order.splitOf}`}
        >
          <Split className="w-3 h-3 text-orange-600 shrink-0" />
          <span>Split of{order.seq ? ` (R${order.seq})` : ''}: #{order.splitOf.slice(-6)}</span>
        </button>
      )}
      {childEntries.map((child) => (
        <button
          key={child.orderId}
          type="button"
          onClick={(e) => {
            if (onSelectOrderById) {
              e.stopPropagation();
              onSelectOrderById(child.orderId);
            }
          }}
          className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full font-mono font-bold bg-teal-100 dark:bg-teal-950/70 text-teal-900 dark:text-teal-200 border border-teal-300 dark:border-teal-800 hover:bg-teal-200 transition-colors cursor-pointer"
          title={`Split out into order #${child.orderId}`}
        >
          <Split className="w-3 h-3 text-teal-600 shrink-0" />
          <span>Split out{child.seq ? ` R${child.seq}` : ''}: #{child.orderId.slice(-6)}</span>
        </button>
      ))}
    </div>
  );
};

export const RiderPayBreakdownCard: React.FC<{ order: Order }> = ({ order }) => {
  const quote = order.riderQuote;
  const earning = order.riderEarning;
  const estimate = order.riderFeeEstimate;

  if (quote) {
    const pickupKm = Number(quote.pickupKm || 0);
    const pickupFee = Number(quote.pickupFee || 0);
    const deliveryFee = Number(quote.deliveryFee || 0);
    const batchIndex = Number(quote.batchIndex || 1);
    const commissionRate = Number(quote.commissionRate || 0);
    const commissionAmount = Number(quote.commissionAmount || 0);
    const gross = Number(quote.gross || 0);
    const net = Number(quote.net || 0);
    const tip = Number(order.fees?.tip || order.pricing?.tip || 0);
    const lateTip = Number(order.lateTip || order.fees?.lateTip || 0);

    return (
      <div className="p-4 rounded-2xl bg-amber-50/70 dark:bg-amber-950/20 border border-amber-200 dark:border-amber-800/60 space-y-2.5 text-xs">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 font-bold text-amber-950 dark:text-amber-200">
            <Car className="w-4 h-4 text-amber-600" />
            <span>Rider Quote Breakdown</span>
          </div>
          <div className="flex items-center gap-1.5">
            <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-indigo-100 text-indigo-800 dark:bg-indigo-950 dark:text-indigo-300">
              Batch #{batchIndex}
            </span>
            <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300">
              riderQuote
            </span>
          </div>
        </div>

        <div className="space-y-1.5 text-gray-600 dark:text-zinc-300 pt-1">
          <div className="flex justify-between">
            <span className="text-gray-500">
              Pick Up Fee ({pickupKm.toFixed(2)} km{batchIndex > 1 ? ' · Batch #2+ ₱0' : ''})
            </span>
            <span className="font-semibold text-gray-900 dark:text-white">₱{pickupFee.toFixed(2)}</span>
          </div>
          <div className="flex justify-between">
            <span className="text-gray-500">Delivery Fee</span>
            <span className="font-semibold text-gray-900 dark:text-white">₱{deliveryFee.toFixed(2)}</span>
          </div>
          <div className="flex justify-between pt-1 border-t border-amber-200/60 dark:border-amber-800/40 font-semibold text-gray-800 dark:text-zinc-200">
            <span>Gross Rider Pay</span>
            <span>₱{gross.toFixed(2)}</span>
          </div>
          <div className="flex justify-between text-rose-600 dark:text-rose-400 font-semibold">
            <span>Platform Commission ({commissionRate}%)</span>
            <span>-₱{commissionAmount.toFixed(2)}</span>
          </div>
          {tip > 0 && (
            <div className="flex justify-between text-emerald-600 font-semibold">
              <span>Customer Tip (100% to rider)</span>
              <span>+₱{tip.toFixed(2)}</span>
            </div>
          )}
          {lateTip > 0 && (
            <div className="flex justify-between text-amber-600 font-semibold">
              <span>Late Tip</span>
              <span>+₱{lateTip.toFixed(2)}</span>
            </div>
          )}
        </div>

        <div className="pt-2 border-t border-amber-200 dark:border-amber-800/60 flex justify-between items-center font-bold text-sm">
          <span className="text-gray-900 dark:text-white">Net Rider Payout (ex. tip)</span>
          <span className="text-amber-700 dark:text-amber-300 text-base font-extrabold">
            ₱{net.toFixed(2)}
          </span>
        </div>
        {quote.calculatedAt && (
          <div className="text-[10px] text-gray-500 dark:text-zinc-400">
            Quoted at: {formatTimestamp(quote.calculatedAt)}
          </div>
        )}
      </div>
    );
  }

  const isFinal = Boolean(earning && (earning.total || earning.bookingFee || earning.pickupFee));
  const data = isFinal ? earning : estimate;

  if (!data && !order.riderName) {
    return null;
  }

  const pickupFee = Number(data?.pickupFee || 0);
  const bookingFee = Number(data?.bookingFee || 0);
  const specialRadiusExtra = Number(data?.specialRadiusExtra || 0);
  const tip = Number(order.fees?.tip || 0);
  const lateTip = Number(order.lateTip || order.fees?.lateTip || 0);
  const totalRiderPay = Number(data?.total || (pickupFee + bookingFee + specialRadiusExtra + tip + lateTip));

  return (
    <div className="p-4 rounded-2xl bg-amber-50/70 dark:bg-amber-950/20 border border-amber-200 dark:border-amber-800/60 space-y-2.5 text-xs">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-1.5 font-bold text-amber-950 dark:text-amber-200">
          <Car className="w-4 h-4 text-amber-600" />
          <span>Rider Pay Breakdown</span>
        </div>
        <span
          className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${
            isFinal
              ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300'
              : 'bg-amber-100 text-amber-800 dark:bg-amber-900/60 dark:text-amber-300'
          }`}
        >
          {isFinal ? 'Settled Earnings' : 'Estimated Pay'}
        </span>
      </div>

      <div className="space-y-1.5 text-gray-600 dark:text-zinc-300 pt-1">
        <div className="flex justify-between">
          <span className="text-gray-500">Pickup Fee (Rider to First Merchant)</span>
          <span className="font-semibold text-gray-900 dark:text-white">₱{pickupFee.toFixed(2)}</span>
        </div>
        <div className="flex justify-between">
          <span className="text-gray-500">Booking Fee (Road Distance)</span>
          <span className="font-semibold text-gray-900 dark:text-white">₱{bookingFee.toFixed(2)}</span>
        </div>
        {specialRadiusExtra > 0 && (
          <div className="flex justify-between text-indigo-600 dark:text-indigo-400 font-semibold">
            <span>Special Radius Extra Pay</span>
            <span>+₱{specialRadiusExtra.toFixed(2)}</span>
          </div>
        )}
        {tip > 0 && (
          <div className="flex justify-between text-emerald-600 font-semibold">
            <span>Customer Tip</span>
            <span>+₱{tip.toFixed(2)}</span>
          </div>
        )}
        {lateTip > 0 && (
          <div className="flex justify-between text-amber-600 font-semibold">
            <span>Late Tip</span>
            <span>+₱{lateTip.toFixed(2)}</span>
          </div>
        )}
      </div>

      <div className="pt-2 border-t border-amber-200 dark:border-amber-800/60 flex justify-between items-center font-bold text-sm">
        <span className="text-gray-900 dark:text-white">Total Rider Payout</span>
        <span className="text-amber-700 dark:text-amber-300 text-base font-extrabold">
          ₱{totalRiderPay.toFixed(2)}
        </span>
      </div>
      <p className="text-[10px] text-gray-400 dark:text-zinc-500 italic">
        *Rider receives 100% of customer tips. The pickup fee is paid once per batch.
      </p>
    </div>
  );
};

export const OrderMerchantEditComparison: React.FC<{ order: Order }> = ({ order }) => {
  const isEdited = Boolean(
    order.editedByMerchant ||
    order.isEditedByMerchant ||
    (order.originalItems && order.originalItems.length > 0) ||
    (order.originalTotal !== undefined && order.originalTotal !== null && order.originalTotal !== order.fees?.total)
  );

  if (!isEdited) return null;

  const origTotal = order.originalTotal ?? order.originalFees?.total ?? order.fees?.total ?? 0;
  const currentTotal = order.fees?.total ?? 0;
  const diff = currentTotal - origTotal;

  return (
    <div className="rounded-2xl border-2 border-amber-400 dark:border-amber-600/70 bg-amber-50/60 dark:bg-amber-950/20 p-4 space-y-4">
      <div className="flex items-center justify-between flex-wrap gap-2 pb-3 border-b border-amber-200 dark:border-amber-900/60">
        <div className="flex items-center gap-2">
          <span className="p-1.5 rounded-lg bg-amber-500 text-white">
            <Edit className="w-4 h-4" />
          </span>
          <div>
            <h4 className="text-xs font-black uppercase tracking-wider text-amber-950 dark:text-amber-200">
              Edited by Merchant
            </h4>
            <p className="text-[11px] text-amber-800 dark:text-amber-300">
              {order.editNote ? (
                <span><strong className="font-bold">Note:</strong> {order.editNote}</span>
              ) : (
                <span className="italic">Items or pricing were updated by the merchant after order placement.</span>
              )}
            </p>
          </div>
        </div>

        {/* Wallet Adjustment Status */}
        <div className="flex items-center gap-2">
          {order.walletAdjustDue !== undefined && order.walletAdjustDue !== 0 && (
            <span className="text-[11px] font-bold px-2 py-0.5 rounded-md bg-amber-200/80 dark:bg-amber-900/60 text-amber-950 dark:text-amber-200">
              Adjust Due: ₱{Number(order.walletAdjustDue).toFixed(2)}
            </span>
          )}
          {order.walletAdjustApplied !== undefined && (
            <span
              className={`text-[11px] font-extrabold px-2.5 py-0.5 rounded-full border ${
                order.walletAdjustApplied
                  ? 'bg-emerald-100 text-emerald-800 border-emerald-300 dark:bg-emerald-950/60 dark:text-emerald-300 dark:border-emerald-700'
                  : 'bg-red-100 text-red-800 border-red-300 dark:bg-red-950/60 dark:text-red-300 dark:border-red-700'
              }`}
            >
              {order.walletAdjustApplied ? '✓ Wallet Adjust Applied' : '⏳ Wallet Adjust Pending'}
            </span>
          )}
        </div>
      </div>

      {/* Totals Comparison Card */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
        <div className="p-2.5 rounded-xl bg-white dark:bg-zinc-900 border border-amber-200/80 dark:border-zinc-800">
          <span className="text-[10px] font-bold uppercase text-gray-500 dark:text-zinc-400 block">Original Total</span>
          <span className="text-sm font-black text-gray-700 dark:text-zinc-300 line-through">
            ₱{Number(origTotal).toFixed(2)}
          </span>
        </div>
        <div className="p-2.5 rounded-xl bg-white dark:bg-zinc-900 border border-amber-400 dark:border-amber-700">
          <span className="text-[10px] font-bold uppercase text-amber-700 dark:text-amber-400 block">New Total</span>
          <span className="text-sm font-black text-amber-600 dark:text-amber-400">
            ₱{Number(currentTotal).toFixed(2)}
          </span>
        </div>
        <div className="p-2.5 rounded-xl bg-white dark:bg-zinc-900 border border-amber-200/80 dark:border-zinc-800">
          <span className="text-[10px] font-bold uppercase text-gray-500 dark:text-zinc-400 block">Difference</span>
          <span
            className={`text-sm font-black ${
              diff > 0 ? 'text-red-600' : diff < 0 ? 'text-emerald-600' : 'text-gray-600'
            }`}
          >
            {diff > 0 ? `+₱${diff.toFixed(2)}` : diff < 0 ? `-₱${Math.abs(diff).toFixed(2)}` : '₱0.00'}
          </span>
        </div>
      </div>

      {/* Original Items vs New Items Comparison */}
      {order.originalItems && order.originalItems.length > 0 && (
        <div className="space-y-2">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {/* Left: Original Items */}
            <div className="border border-gray-200 dark:border-zinc-800 rounded-xl bg-white dark:bg-zinc-900 overflow-hidden">
              <div className="px-3 py-2 bg-gray-100 dark:bg-zinc-800 font-bold text-[11px] text-gray-700 dark:text-zinc-300 flex justify-between items-center">
                <span>Original Order Items</span>
                <span className="text-[10px] font-normal text-gray-500">({order.originalItems.length} items)</span>
              </div>
              <div className="divide-y divide-gray-100 dark:divide-zinc-800 text-xs">
                {order.originalItems.map((item, idx) => {
                  const origUnit = Number(item.unitPrice ?? item.price ?? 0);
                  return (
                    <div key={idx} className="p-2.5 flex items-start justify-between">
                      <div>
                        <div className="font-semibold text-gray-800 dark:text-zinc-200">
                          {item.qty}x {item.name}
                        </div>
                        {item.variantLabel && (
                          <div className="text-[11px] font-medium text-gray-500 dark:text-zinc-400 mt-0.5">
                            {item.variantLabel}
                          </div>
                        )}
                        {item.notes && <p className="text-[10px] text-gray-400 italic">Note: {item.notes}</p>}
                        <OrderItemSelectionsView item={item} />
                      </div>
                      <span className="font-bold text-gray-600 dark:text-zinc-400 ml-2 tabular-nums">
                        ₱{(origUnit * Number(item.qty || 1)).toFixed(2)}
                      </span>
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Right: Updated Items */}
            <div className="border border-amber-300 dark:border-amber-700 rounded-xl bg-white dark:bg-zinc-900 overflow-hidden">
              <div className="px-3 py-2 bg-amber-100/70 dark:bg-amber-950/40 font-bold text-[11px] text-amber-900 dark:text-amber-200 flex justify-between items-center">
                <span>Updated Order Items</span>
                <span className="text-[10px] font-normal text-amber-700 dark:text-amber-400">({(order.items || []).length} items)</span>
              </div>
              <div className="divide-y divide-gray-100 dark:divide-zinc-800 text-xs">
                {(order.items || []).map((item, idx) => {
                  const origMatch = order.originalItems?.find(
                    (oi) =>
                      ((oi.id && oi.id === item.id) || oi.name.toLowerCase() === item.name.toLowerCase()) &&
                      (oi.variantKey || null) === (item.variantKey || null)
                  );
                  const curUnit = Number(item.unitPrice ?? item.price ?? 0);
                  const origMatchUnit = origMatch ? Number(origMatch.unitPrice ?? origMatch.price ?? 0) : 0;
                  const isModified = !origMatch || origMatch.qty !== item.qty || origMatchUnit !== curUnit;

                  return (
                    <div
                      key={idx}
                      className={`p-2.5 flex items-start justify-between ${
                        isModified ? 'bg-amber-50/50 dark:bg-amber-950/20' : ''
                      }`}
                    >
                      <div>
                        <div className="font-semibold text-gray-900 dark:text-white flex items-center gap-1.5 flex-wrap">
                          <span>{item.qty}x {item.name}</span>
                          {isModified && (
                            <span className="text-[9px] font-extrabold uppercase px-1.5 py-0.2 rounded bg-amber-200 text-amber-900 dark:bg-amber-900 dark:text-amber-200">
                              Modified
                            </span>
                          )}
                        </div>
                        {item.variantLabel && (
                          <div className="text-[11px] font-medium text-gray-500 dark:text-zinc-400 mt-0.5">
                            {item.variantLabel}
                          </div>
                        )}
                        {item.notes && <p className="text-[10px] text-gray-400 italic">Note: {item.notes}</p>}
                        <OrderItemSelectionsView item={item} />
                      </div>
                      <span className="font-bold text-gray-900 dark:text-white ml-2 tabular-nums">
                        ₱{(curUnit * Number(item.qty || 1)).toFixed(2)}
                      </span>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

const EXACT_STATUSES: OrderStatus[] = [
  'Placed Order',
  'Preparing',
  'Ready',
  'Rider is on the way',
  'On another delivery',
  'Driver is on the way',
  'Driver arrived',
  'On trip',
  'Rider is on the way to sender',
  'Arrived at sender',
  'Rider is on the way to vendor',
  'Arrived at vendor',
  'Rider is on the way to recipient',
  'Arrived at recipient',
  'Delivered',
  'Completed',
  'Cancelled',
  'Rejected'
];

export const LiveOrders: React.FC = () => {
  const [searchParams] = useSearchParams();
  const initialSearch = searchParams.get('search') || '';

  const { selectedCityId, cities } = useCity();
  const { adminProfile, isFullAdmin } = useAuth();
  const { showSuccess, showError } = useToast();

  const navigate = useNavigate();
  const [orders, setOrders] = useState<Order[]>([]);
  const [loading, setLoading] = useState(true);
  const [viewMode, setViewMode] = useState<'kanban' | 'table' | 'batches'>('table');

  // Filters
  const [searchQuery, setSearchQuery] = useState(initialSearch);
  const [serviceFilter, setServiceFilter] = useState<string>('all');
  const [statusFilter, setStatusFilter] = useState<string>('all');
  const [paymentFilter, setPaymentFilter] = useState<string>('all');
  const [dateFilter, setDateFilter] = useState<'all' | 'today' | '7days'>('all');
  const [chainFilter, setChainFilter] = useState<string>('all');
  const [merchantsById, setMerchantsById] = useState<Record<string, Merchant>>({});

  // Selected Order for Detail Drawer/Modal
  const [selectedOrder, setSelectedOrder] = useState<Order | null>(null);
  const [orderModalTab, setOrderModalTab] = useState<'details' | 'chats'>('details');

  // Cancellation Modal State
  const [cancelModalOpen, setCancelModalOpen] = useState(false);
  const [cancelFault, setCancelFault] = useState<'customer' | 'merchant' | 'rider' | 'platform'>('customer');
  const [cancelReasonPicker, setCancelReasonPicker] = useState('Customer changed mind');
  const [cancelNote, setCancelNote] = useState('');
  const [refundToWallet, setRefundToWallet] = useState(true);
  const [cancelling, setCancelling] = useState(false);

  // Reassign Modal State
  const [reassignModalOpen, setReassignModalOpen] = useState(false);
  const [reassignReason, setReassignReason] = useState('');
  const [reassigning, setReassigning] = useState(false);

  // "Why no rider?" Diagnostic Modal State
  const [whyNoRiderOrder, setWhyNoRiderOrder] = useState<Order | null>(null);
  const canDiagnoseNoRider = (ord: Order) => {
    if (ord.isPickup || ord.fulfillmentType === 'pickup') return false;
    if (['Delivered', 'Completed', 'Cancelled', 'Rejected'].includes(ord.status)) return false;
    return !ord.riderId || (ord.riderRequest?.status || '').trim().toLowerCase() === 'searching';
  };

  // Manual Rider Assignment Modal State
  const [assignRiderOrder, setAssignRiderOrder] = useState<Order | null>(null);
  const canManualAssignRider = (ord: Order) => {
    if (ord.onHold) return false;
    if (ord.riderId) return false;
    if (ord.isPickup || ord.fulfillmentType === 'pickup' || (ord.serviceType as any) === 'pickup') {
      return false;
    }
    if (['Delivered', 'Completed', 'Cancelled', 'Rejected'].includes(ord.status)) return false;
    return true;
  };

  // Mini map reference for order detail modal
  const miniMapContainerRef = useRef<HTMLDivElement>(null);
  const miniMapInstanceRef = useRef<L.Map | null>(null);

  // Live order snapshot
  useEffect(() => {
    setLoading(true);
    const q = query(collection(db, 'orders'), limit(300));
    const unsubscribe = onSnapshot(
      q,
      (snapshot) => {
        const list: Order[] = [];
        snapshot.forEach((d) => {
          const data = d.data();
          list.push({
            id: d.id,
            orderNumber: data.orderNumber || d.id.substring(0, 8).toUpperCase(),
            serviceType: data.serviceType || 'food',
            vehicleType: data.vehicleType,
            customerId: data.customerId || '',
            customerName: data.customerName || 'Customer',
            customerPhone: data.customerPhone,
            merchantId: data.merchantId,
            merchantName: data.merchantName,
            branchName: data.branchName,
            branchCode: data.branchCode,
            chainId: data.chainId,
            merchantPhone: data.merchantPhone,
            merchantAddress: data.merchantAddress,
            riderId: data.riderId,
            riderName: data.riderName,
            riderPhone: data.riderPhone,
            riderPhotoUrl: data.riderPhotoUrl,
            riderLocation: data.riderLocation,
            riderStep: data.riderStep,
            riderRequest: data.riderRequest,
            riderEarning: data.riderEarning,
            riderVehicle: data.riderVehicle,
            status: data.status || 'Placed Order',
            statusHistory: data.statusHistory || [],
            items: data.items || [],
            pickup: data.pickup,
            dropoff: data.dropoff,
            stops: data.stops,
            parcel: data.parcel,
            pabili: data.pabili,
            finalReceiptTotal: data.finalReceiptTotal,
            lateTip: Number(data.lateTip || data.fees?.lateTip || data.riderEarning?.lateTip || 0),
            fees: {
              subtotal: data.fees?.subtotal || 0,
              deliveryFee: data.fees?.deliveryFee || 0,
              serviceFee: data.fees?.serviceFee || 0,
              discount: data.fees?.discount || 0,
              tip: data.fees?.tip || 0,
              lateTip: Number(data.fees?.lateTip || data.lateTip || 0),
              total: data.fees?.total || 0
            },
            fulfillmentType: data.fulfillmentType,
            isPickup: Boolean(data.isPickup || data.fulfillmentType === 'pickup' || data.serviceType === 'pickup'),
            scheduledFor: data.scheduledFor,
            paymentMethod: data.paymentMethod || 'cod',
            paymentStatus: data.paymentStatus,
            paymentProvider: data.paymentProvider,
            payment: data.payment,
            feePayer: data.feePayer || data.parcel?.feePayer,
            cashToCollect: data.cashToCollect,
            cashCollected: data.cashCollected,
            cashCollectedStage: data.cashCollectedStage,
            codAmount: data.codAmount,
            codCollected: data.codCollected,
            walletRefunded: data.walletRefunded,
            cityId: data.cityId,
            cancelReason: data.cancelReason,
            cancelFault: data.cancelFault,
            cancelledBy: data.cancelledBy,
            rejectReason: data.rejectReason,
            editedByMerchant: Boolean(data.editedByMerchant || data.isEditedByMerchant),
            isEditedByMerchant: Boolean(data.isEditedByMerchant || data.editedByMerchant),
            editNote: data.editNote || data.merchantEditNote || '',
            originalItems: data.originalItems || [],
            originalTotal: data.originalTotal ?? data.originalFees?.total,
            originalFees: data.originalFees,
            walletAdjustDue: data.walletAdjustDue,
            walletAdjustApplied: data.walletAdjustApplied,
            walletAdjustAppliedAt: data.walletAdjustAppliedAt,
            deliveryOption: data.deliveryOption,
            holdUntil: data.holdUntil,
            holdMinutes: data.holdMinutes,
            batchId: data.batchId,
            bookingRank: data.bookingRank,
            batchTotalBookings: data.batchTotalBookings,
            splitOf: data.splitOf,
            splitOut: data.splitOut,
            isSplitChild: Boolean(data.isSplitChild),
            seq: data.seq,
            sourceCustomerId: data.sourceCustomerId,
            sourceMerchantId: data.sourceMerchantId,
            excludeRiderIds: data.excludeRiderIds,
            onHold: Boolean(data.onHold),
            holdReason: data.holdReason || null,
            holdReportId: data.holdReportId || null,
            searchRadiusKm: data.searchRadiusKm ?? data.dispatch?.searchRadiusKm,
            riderFeeFixed: data.riderFeeFixed,
            noCash: Boolean(data.noCash),
            riderFeeEstimate: data.riderFeeEstimate,
            pricing: data.pricing || null,
            riderQuote: data.riderQuote || null,
            createdAt: data.createdAt,
            updatedAt: data.updatedAt,
            pickedUpAt: data.pickedUpAt,
            deliveredAt: data.deliveredAt
          });
        });

        // Sort in JavaScript newest first
        list.sort((a, b) => {
          const tA = a.createdAt?.seconds ? a.createdAt.seconds * 1000 : 0;
          const tB = b.createdAt?.seconds ? b.createdAt.seconds * 1000 : 0;
          return tB - tA;
        });

        setOrders(list);
        setLoading(false);

        // Keep selectedOrder in sync if open
        if (selectedOrder) {
          const updated = list.find((o) => o.id === selectedOrder.id);
          if (updated) setSelectedOrder(updated);
        }
      },
      (err) => {
        showError(err);
        setLoading(false);
      }
    );

    return () => unsubscribe();
  }, [selectedOrder?.id]);

  // Fetch merchants directory for chain filtering and branch/code display
  useEffect(() => {
    const loadMerchants = async () => {
      try {
        const snap = await getDocs(query(collection(db, 'merchants'), limit(300)));
        const map: Record<string, Merchant> = {};
        snap.forEach((d) => {
          const dt = d.data();
          map[d.id] = {
            id: d.id,
            name: dt.name || 'Store',
            ownerName: dt.ownerName || '',
            email: dt.email || '',
            phone: dt.phone || '',
            type: dt.type || 'food',
            status: dt.status || 'active',
            isOpen: Boolean(dt.isOpen),
            cityId: dt.cityId,
            address: dt.address || '',
            lat: Number(dt.lat) || 0,
            lng: Number(dt.lng) || 0,
            commissionRate: dt.commissionRate ?? 15,
            specialRadius: dt.specialRadius,
            chainId: dt.chainId,
            chainName: dt.chainName,
            isBranch: dt.isBranch,
            branchName: dt.branchName,
            branchCode: dt.branchCode
          };
        });
        setMerchantsById(map);
      } catch (err) {
        console.warn('Could not load merchants lookup:', err);
      }
    };
    loadMerchants();
  }, []);

  const chainOptions = useMemo(() => getChainOptions(Object.values(merchantsById)), [merchantsById]);

  // Set search if navigated with ?search=...
  useEffect(() => {
    if (initialSearch) {
      setSearchQuery(initialSearch);
    }
  }, [initialSearch]);

  const [fulfillmentFilter, setFulfillmentFilter] = useState<'all' | 'delivery' | 'pickup' | 'scheduled'>('all');

  // Upcoming scheduled orders
  const upcomingScheduledOrders = useMemo(() => {
    return orders
      .filter((o) => {
        const isSched = Boolean(o.scheduledFor || (o as any).isScheduled || o.fulfillmentType === 'scheduled');
        const isNotDone =
          o.status !== 'Delivered' &&
          o.status !== 'Completed' &&
          o.status !== 'Cancelled' &&
          o.status !== 'Rejected';
        return isSched && isNotDone;
      })
      .sort((a, b) => {
        const tA = a.scheduledFor?.seconds ? a.scheduledFor.seconds * 1000 : 0;
        const tB = b.scheduledFor?.seconds ? b.scheduledFor.seconds * 1000 : 0;
        return tA - tB;
      });
  }, [orders]);

  const scheduledCount = useMemo(() => {
    return orders.filter(
      (o) => Boolean(o.scheduledFor || (o as any).isScheduled || o.fulfillmentType === 'scheduled')
    ).length;
  }, [orders]);

  const activeCount = useMemo(() => {
    return orders.filter(
      (o) =>
        o.status !== 'Delivered' &&
        o.status !== 'Completed' &&
        o.status !== 'Cancelled' &&
        o.status !== 'Rejected'
    ).length;
  }, [orders]);

  const completedCount = useMemo(() => {
    return orders.filter((o) => o.status === 'Delivered' || o.status === 'Completed').length;
  }, [orders]);

  const cancelledCount = useMemo(() => {
    return orders.filter((o) => o.status === 'Cancelled').length;
  }, [orders]);

  // Filtered Orders
  const filteredOrders = useMemo(() => {
    return orders.filter((order) => {
      // 1. City Filter
      if (selectedCityId !== 'all' && order.cityId && order.cityId !== selectedCityId) {
        return false;
      }
      // 2. Service Type Filter
      if (serviceFilter !== 'all' && order.serviceType !== serviceFilter) {
        return false;
      }
      // 3. Status Filter
      if (statusFilter !== 'all') {
        if (statusFilter === 'Scheduled') {
          const isSched = Boolean(order.scheduledFor || (order as any).isScheduled || order.fulfillmentType === 'scheduled');
          if (!isSched) return false;
        } else if (statusFilter === 'Active') {
          const isDone =
            order.status === 'Delivered' ||
            order.status === 'Completed' ||
            order.status === 'Cancelled' ||
            order.status === 'Rejected';
          if (isDone) return false;
        } else if (statusFilter === 'Completed' || statusFilter === 'Delivered') {
          if (order.status !== 'Completed' && order.status !== 'Delivered') {
            return false;
          }
        } else if (order.status !== statusFilter) {
          return false;
        }
      }
      // 4. Fulfillment Filter
      if (fulfillmentFilter !== 'all') {
        const isSched = Boolean(order.scheduledFor || (order as any).isScheduled || order.fulfillmentType === 'scheduled');
        const isPick = Boolean(order.isPickup || order.fulfillmentType === 'pickup' || (order.serviceType as any) === 'pickup');
        if (fulfillmentFilter === 'scheduled' && !isSched) return false;
        if (fulfillmentFilter === 'pickup' && !isPick) return false;
        if (fulfillmentFilter === 'delivery' && (isSched || isPick)) return false;
      }
      // 5. Payment Method Filter
      if (paymentFilter !== 'all') {
        const pm = (order.paymentMethod || order.payment?.method || 'cod').toLowerCase();
        if (pm !== paymentFilter) {
          return false;
        }
      }
      // 6. Date Filter
      if (dateFilter !== 'all') {
        const orderTime = order.createdAt?.seconds ? order.createdAt.seconds * 1000 : 0;
        const now = Date.now();
        if (dateFilter === 'today') {
          const startOfDay = new Date().setHours(0, 0, 0, 0);
          if (orderTime < startOfDay) return false;
        } else if (dateFilter === '7days') {
          if (now - orderTime > 7 * 24 * 60 * 60 * 1000) return false;
        }
      }
      // 6b. Chain Filter
      if (chainFilter !== 'all') {
        const orderChainId = resolveOrderChainId(order, merchantsById);
        if (orderChainId !== chainFilter) return false;
      }
      // 7. Search Query
      if (searchQuery.trim()) {
        const matchesNumOrId = matchesOrderSearch(order, searchQuery);
        if (!matchesNumOrId) {
          const q = searchQuery.toLowerCase().trim();
          const cName = (order.customerName || '').toLowerCase();
          const cPhone = (order.customerPhone || '').toLowerCase();
          const mDisplay = resolveOrderMerchantDisplay(order, merchantsById, true).toLowerCase();
          const mName = (order.merchantName || '').toLowerCase();
          const rName = (order.riderName || '').toLowerCase();
          if (
            !cName.includes(q) &&
            !cPhone.includes(q) &&
            !mDisplay.includes(q) &&
            !mName.includes(q) &&
            !rName.includes(q)
          ) {
            return false;
          }
        }
      }
      return true;
    });
  }, [orders, selectedCityId, serviceFilter, statusFilter, fulfillmentFilter, paymentFilter, dateFilter, chainFilter, merchantsById, searchQuery]);

  // Combined Chain Totals & Per-Outlet Breakdown
  const selectedChainBreakdown = useMemo(() => {
    if (chainFilter === 'all') return null;
    const chain = chainOptions.find((c) => c.chainId === chainFilter);
    const byOutlet = new Map<string, { label: string; orders: number; delivered: number; revenue: number }>();

    if (chain) {
      chain.outlets.forEach((o) => {
        byOutlet.set(o.id, {
          label: o.branchName ? `${o.branchName}${o.branchCode ? ` (${o.branchCode})` : ''}` : o.name,
          orders: 0,
          delivered: 0,
          revenue: 0
        });
      });
    }

    let totalOrders = 0;
    let totalDelivered = 0;
    let totalRevenue = 0;

    filteredOrders.forEach((o) => {
      totalOrders += 1;
      const isDeliv = o.status === 'Delivered' || o.status === 'Completed';
      const rev = isDeliv ? Number(o.fees?.total || 0) : 0;
      if (isDeliv) {
        totalDelivered += 1;
        totalRevenue += rev;
      }

      const key = o.merchantId || 'unknown';
      if (!byOutlet.has(key)) {
        byOutlet.set(key, {
          label: resolveOrderMerchantDisplay(o, merchantsById, true) || key,
          orders: 0,
          delivered: 0,
          revenue: 0
        });
      }
      const cur = byOutlet.get(key)!;
      cur.orders += 1;
      if (isDeliv) {
        cur.delivered += 1;
        cur.revenue += rev;
      }
    });

    return {
      chainName: chain?.chainName || 'Chain',
      totalOrders,
      totalDelivered,
      totalRevenue,
      outlets: Array.from(byOutlet.values())
    };
  }, [chainFilter, chainOptions, filteredOrders, merchantsById]);

  // Grouped batches for Batches view
  const batchedGroups = useMemo(() => {
    const map = new Map<string, Order[]>();
    const unbatched: Order[] = [];

    filteredOrders.forEach((o) => {
      if (o.batchId) {
        const arr = map.get(o.batchId) || [];
        arr.push(o);
        map.set(o.batchId, arr);
      } else {
        unbatched.push(o);
      }
    });

    const batches = Array.from(map.entries()).map(([batchId, batchOrders]) => {
      batchOrders.sort((a, b) => Number(a.bookingRank || 1) - Number(b.bookingRank || 1));
      return {
        batchId,
        orders: batchOrders,
        riderName: batchOrders[0]?.riderName,
        riderPhone: batchOrders[0]?.riderPhone,
        riderVehicle: batchOrders[0]?.riderVehicle || batchOrders[0]?.vehicleType,
        riderId: batchOrders[0]?.riderId,
        cityId: batchOrders[0]?.cityId
      };
    });

    return { batches, unbatched };
  }, [filteredOrders]);

  // Mini map rendering inside detail drawer
  useEffect(() => {
    if (!selectedOrder || !miniMapContainerRef.current) return;

    if (miniMapInstanceRef.current) {
      miniMapInstanceRef.current.remove();
      miniMapInstanceRef.current = null;
    }

    const pickupLat = selectedOrder.pickup?.lat;
    const pickupLng = selectedOrder.pickup?.lng;
    const dropoffLat = selectedOrder.dropoff?.lat;
    const dropoffLng = selectedOrder.dropoff?.lng;

    const centerLat = pickupLat || dropoffLat || 9.7392;
    const centerLng = pickupLng || dropoffLng || 118.7353;

    const map = L.map(miniMapContainerRef.current, {
      center: [centerLat, centerLng],
      zoom: 13,
      zoomControl: false
    });

    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      attribution: '&copy; OpenStreetMap'
    }).addTo(map);

    const bounds: L.LatLngExpression[] = [];

    // Stop 1: Pickup pin in GREEN
    if (pickupLat && pickupLng) {
      bounds.push([pickupLat, pickupLng]);

      const greenPickupIcon = L.divIcon({
        html: `
          <div class="flex items-center justify-center w-7 h-7 rounded-full bg-emerald-600 text-white font-black text-xs border-2 border-white shadow-lg cursor-pointer">
            1
          </div>
        `,
        className: 'delivio-pickup-pin',
        iconSize: [28, 28],
        iconAnchor: [14, 14]
      });

      L.marker([pickupLat, pickupLng], { icon: greenPickupIcon })
        .bindTooltip(`Pickup (Stop 1): ${selectedOrder.pickup?.address || 'Pickup Point'}`, { permanent: false })
        .addTo(map);
    }

    // Stop 2+: Red pins numbered 2, 3, 4...
    if (selectedOrder.stops && selectedOrder.stops.length > 0) {
      selectedOrder.stops.forEach((st, idx) => {
        if (st.lat && st.lng) {
          bounds.push([st.lat, st.lng]);
          const stopNum = idx + 2;
          const redStopIcon = L.divIcon({
            html: `
              <div class="flex items-center justify-center w-7 h-7 rounded-full bg-red-600 text-white font-black text-xs border-2 border-white shadow-lg cursor-pointer">
                ${stopNum}
              </div>
            `,
            className: `delivio-stop-pin-${stopNum}`,
            iconSize: [28, 28],
            iconAnchor: [14, 14]
          });

          L.marker([st.lat, st.lng], { icon: redStopIcon })
            .bindTooltip(`Stop ${stopNum}: ${st.address || 'Stop Location'}`, { permanent: false })
            .addTo(map);
        }
      });
    } else if (dropoffLat && dropoffLng) {
      // Default single dropoff is Stop 2
      bounds.push([dropoffLat, dropoffLng]);
      const redDropoffIcon = L.divIcon({
        html: `
          <div class="flex items-center justify-center w-7 h-7 rounded-full bg-red-600 text-white font-black text-xs border-2 border-white shadow-lg cursor-pointer">
            2
          </div>
        `,
        className: 'delivio-dropoff-pin',
        iconSize: [28, 28],
        iconAnchor: [14, 14]
      });

      L.marker([dropoffLat, dropoffLng], { icon: redDropoffIcon })
        .bindTooltip(`Drop-off (Stop 2): ${selectedOrder.dropoff?.address || 'Destination'}`, { permanent: false })
        .addTo(map);
    }

    // Driver location if online & assigned
    if (selectedOrder.riderLocation?.lat && selectedOrder.riderLocation?.lng) {
      bounds.push([selectedOrder.riderLocation.lat, selectedOrder.riderLocation.lng]);
      const driverMarkerHtml = `
        <div class="flex items-center justify-center w-8 h-8 rounded-full bg-amber-500 text-black font-extrabold border-2 border-white shadow-lg">
          <svg class="w-4 h-4 fill-none stroke-current" stroke-width="2.5" viewBox="0 0 24 24">
            <path stroke-linecap="round" stroke-linejoin="round" d="M8.25 18.75a1.5 1.5 0 0 1-3 0m3 0a1.5 1.5 0 0 0-3 0m3 0h6m-9 0H3.375a1.125 1.125 0 0 1-1.125-1.125V14.25m17.25 4.5a1.5 1.5 0 0 1-3 0m3 0a1.5 1.5 0 0 0-3 0m3 0h1.125c.621 0 1.129-.504 1.09-1.124a17.902 17.902 0 0 0-3.213-9.193 2.056 2.056 0 0 0-1.58-.86H14.25M16.5 18.75h-2.25m0-11.25H4.125c-.621 0-1.125.504-1.125 1.125v7.5c0 .621.504 1.125 1.125 1.125h1.125m9.75-9.75h-7.5" />
          </svg>
        </div>
      `;
      const driverDivIcon = L.divIcon({
        html: driverMarkerHtml,
        className: 'delivio-driver-live-pin',
        iconSize: [32, 32],
        iconAnchor: [16, 16]
      });

      L.marker([selectedOrder.riderLocation.lat, selectedOrder.riderLocation.lng], { icon: driverDivIcon })
        .bindTooltip(`Driver: ${selectedOrder.riderName || 'Assigned Driver'}`, { permanent: true })
        .addTo(map);
    }

    if (bounds.length > 1) {
      map.fitBounds(L.latLngBounds(bounds), { padding: [30, 30] });
      L.polyline(bounds, {
        color: selectedOrder.serviceType === 'taxi' ? '#3b82f6' : '#FFC107',
        weight: 3.5,
        dashArray: '5, 8'
      }).addTo(map);
    }

    miniMapInstanceRef.current = map;

    return () => {
      if (miniMapInstanceRef.current) {
        miniMapInstanceRef.current.remove();
        miniMapInstanceRef.current = null;
      }
    };
  }, [selectedOrder]);

  // Action 1: Cancel Order (supports taxi and all services)
  const handleCancelOrder = async () => {
    if (!selectedOrder) return;
    try {
      setCancelling(true);
      const fullReason = cancelNote.trim()
        ? `${cancelReasonPicker}: ${cancelNote.trim()}`
        : cancelReasonPicker;

      const willRefund =
        refundToWallet &&
        (selectedOrder.paymentMethod || selectedOrder.payment?.method || '').toLowerCase() === 'wallet' &&
        !selectedOrder.walletRefunded;

      const orderRef = doc(db, 'orders', selectedOrder.id);
      const customerId = selectedOrder.customerId;
      const userRef = doc(db, 'users', customerId);
      const now = nowTs();
      const histAt = arrayNowTs();

      await runTransaction(db, async (transaction) => {
        const orderSnap = await transaction.get(orderRef);
        if (!orderSnap.exists()) {
          throw new Error('Order not found');
        }
        const orderData = orderSnap.data();

        if (willRefund) {
          const userSnap = await transaction.get(userRef);
          const currentBal = userSnap.exists() ? userSnap.data().walletBalance || 0 : 0;
          const refundAmount = Number(orderData.fees?.total || selectedOrder.fees?.total || 0);
          const newBal = currentBal + refundAmount;

          transaction.update(orderRef, {
            status: 'Cancelled',
            cancelReason: fullReason,
            cancelFault: cancelFault,
            cancelledBy: 'admin',
            cancelledAt: now,
            walletRefunded: true,
            paymentStatus: 'Refunded',
            refundedAt: now,
            walletRefundedAt: now,
            statusHistory: arrayUnion({
              status: 'Cancelled',
              at: histAt,
              note: `Cancelled by Admin (${adminProfile?.name || 'Operations'}): ${fullReason} (Fault: ${cancelFault}). Refunded ₱${refundAmount.toFixed(2)} to customer wallet.`
            }),
            updatedAt: now
          });

          if (userSnap.exists()) {
            transaction.update(userRef, {
              walletBalance: increment(refundAmount),
              updatedAt: now
            });
          } else {
            transaction.set(
              userRef,
              {
                walletBalance: refundAmount,
                updatedAt: now
              },
              { merge: true }
            );
          }

          const txnRef = doc(collection(db, 'walletTransactions'));
          transaction.set(txnRef, {
            customerId,
            orderId: selectedOrder.id,
            orderNumber: orderData.orderNumber || selectedOrder.orderNumber,
            type: 'refund',
            amount: refundAmount,
            note: `Refund for cancelled order #${orderData.orderNumber || selectedOrder.orderNumber}`,
            reason: fullReason,
            adminId: adminProfile?.uid || 'admin',
            adminName: adminProfile?.name || 'Administrator',
            balanceAfter: newBal,
            refundedAt: now,
            createdAt: now
          });
        } else {
          transaction.update(orderRef, {
            status: 'Cancelled',
            cancelReason: fullReason,
            cancelFault: cancelFault,
            cancelledBy: 'admin',
            cancelledAt: now,
            statusHistory: arrayUnion({
              status: 'Cancelled',
              at: histAt,
              note: `Cancelled by Admin (${adminProfile?.name || 'Operations'}): ${fullReason} (Fault: ${cancelFault})`
            }),
            updatedAt: now
          });
        }
      });

      await logAuditEvent({
        adminId: adminProfile?.uid || 'admin',
        adminName: adminProfile?.name || 'Administrator',
        adminEmail: adminProfile?.email,
        action: 'CANCEL_ORDER',
        entityType: 'order',
        entityId: selectedOrder.id,
        details: `Cancelled order #${selectedOrder.orderNumber}. Fault: ${cancelFault}. Reason: ${fullReason}${
          willRefund ? ' (Refunded to customer wallet)' : ''
        }`,
        oldValue: { status: selectedOrder.status },
        newValue: {
          status: 'Cancelled',
          cancelReason: fullReason,
          cancelFault,
          walletRefunded: willRefund
        }
      });

      showSuccess(
        `Order #${selectedOrder.orderNumber} successfully cancelled.${
          willRefund ? ' Refunded to customer wallet.' : ''
        }`
      );
      setCancelModalOpen(false);
      setSelectedOrder((prev) =>
        prev
          ? {
              ...prev,
              status: 'Cancelled',
              cancelReason: fullReason,
              walletRefunded: willRefund ? true : prev.walletRefunded
            }
          : null
      );
    } catch (err: any) {
      showError(err);
    } finally {
      setCancelling(false);
    }
  };

  // Action 2: Reassign Driver: Clears riderId, riderName, riderPhone, riderPhotoUrl, riderStep, and riderVehicle and sets status to "Placed Order"
  const handleReassignDriver = async () => {
    if (!selectedOrder) return;
    try {
      setReassigning(true);
      const orderRef = doc(db, 'orders', selectedOrder.id);
      const now = nowTs();

      const updatePayload: Record<string, any> = {
        riderId: null,
        riderName: null,
        riderPhone: null,
        riderPhotoUrl: null,
        riderStep: null,
        riderVehicle: null,
        batchId: null,
        status: 'Placed Order',
        statusHistory: arrayUnion({
          status: 'Placed Order',
          at: arrayNowTs(),
          note: `Driver unassigned & order reset to Placed Order by Admin (${adminProfile?.name || 'Operations'}): ${reassignReason || 'Manual dispatch unassignment'}`
        }),
        updatedAt: now
      };

      if (selectedOrder.serviceType === 'request_rider') {
        updatePayload['riderRequest.status'] = 'Searching';
      }

      await updateDoc(orderRef, updatePayload);

      await logAuditEvent({
        adminId: adminProfile?.uid || 'admin',
        adminName: adminProfile?.name || 'Administrator',
        adminEmail: adminProfile?.email,
        action: 'REASSIGN_DRIVER',
        entityType: 'order',
        entityId: selectedOrder.id,
        details: `Reassigned driver for order #${selectedOrder.orderNumber}. Previous driver: ${selectedOrder.riderName || 'None'}. Reason: ${reassignReason}`,
        oldValue: { riderId: selectedOrder.riderId, riderName: selectedOrder.riderName },
        newValue: { riderId: null, status: 'Placed Order' }
      });

      showSuccess(`Driver removed from Order #${selectedOrder.orderNumber}. Order reset to Placed Order.`);
      setReassignModalOpen(false);
    } catch (err: any) {
      showError(err);
    } finally {
      setReassigning(false);
    }
  };

  // Action 3: Mark Order Completed
  const handleMarkCompleted = async () => {
    if (!selectedOrder) return;
    try {
      const orderRef = doc(db, 'orders', selectedOrder.id);
      const now = nowTs();
      const localNow = Timestamp.now();
      await updateDoc(orderRef, {
        status: 'Completed',
        statusHistory: arrayUnion({
          status: 'Completed',
          at: arrayNowTs(),
          note: `Marked as Completed by Admin (${adminProfile?.name || 'Operations'})`
        }),
        updatedAt: now,
        deliveredAt: now,
        completedAt: now
      });

      await logAuditEvent({
        adminId: adminProfile?.uid || 'admin',
        adminName: adminProfile?.name || 'Administrator',
        adminEmail: adminProfile?.email,
        action: 'UPDATE_ORDER_STATUS',
        entityType: 'order',
        entityId: selectedOrder.id,
        details: `Marked order #${selectedOrder.orderNumber} as Completed.`,
        oldValue: { status: selectedOrder.status },
        newValue: { status: 'Completed' }
      });

      showSuccess(`Order #${selectedOrder.orderNumber} marked as Completed.`);
      setSelectedOrder((prev) => (prev ? { ...prev, status: 'Completed', deliveredAt: localNow } : null));
    } catch (err: any) {
      showError(err);
    }
  };

  // Action: Mark On another delivery
  const handleSetOnAnotherDelivery = async () => {
    if (!selectedOrder) return;
    try {
      const orderRef = doc(db, 'orders', selectedOrder.id);
      const now = nowTs();
      await updateDoc(orderRef, {
        status: 'On another delivery',
        statusHistory: arrayUnion({
          status: 'On another delivery',
          at: arrayNowTs(),
          note: `Marked as On another delivery by Admin (${adminProfile?.name || 'Operations'})`
        }),
        updatedAt: now
      });

      await logAuditEvent({
        adminId: adminProfile?.uid || 'admin',
        adminName: adminProfile?.name || 'Administrator',
        adminEmail: adminProfile?.email,
        action: 'UPDATE_ORDER_STATUS',
        entityType: 'order',
        entityId: selectedOrder.id,
        details: `Marked order #${selectedOrder.orderNumber} as On another delivery.`,
        oldValue: { status: selectedOrder.status },
        newValue: { status: 'On another delivery' }
      });

      setSelectedOrder((prev) => (prev ? { ...prev, status: 'On another delivery' } : null));
      showSuccess(`Order #${selectedOrder.orderNumber} set to 'On another delivery'.`);
    } catch (err: any) {
      showError(err);
    }
  };

  // Action: Advance Parcel step (strictly forward-only, one step at a time)
  const handleAdvanceParcelStep = async () => {
    if (!selectedOrder || selectedOrder.serviceType !== 'parcel') return;
    const nextStatus = getNextParcelStatus(selectedOrder.status);
    if (!nextStatus) return;

    try {
      const orderRef = doc(db, 'orders', selectedOrder.id);
      const now = nowTs();
      const localNow = Timestamp.now();
      const updatePayload: Record<string, any> = {
        status: nextStatus,
        statusHistory: arrayUnion({
          status: nextStatus,
          at: arrayNowTs(),
          note: `Parcel step advanced to "${nextStatus}" by Admin (${adminProfile?.name || 'Operations'})`
        }),
        updatedAt: now
      };
      if (nextStatus === 'Rider is on the way to recipient') {
        updatePayload.pickedUpAt = now;
      }
      if (nextStatus === 'Delivered') {
        updatePayload.deliveredAt = now;
      }

      await updateDoc(orderRef, updatePayload);

      await logAuditEvent({
        adminId: adminProfile?.uid || 'admin',
        adminName: adminProfile?.name || 'Administrator',
        adminEmail: adminProfile?.email,
        action: 'UPDATE_ORDER_STATUS',
        entityType: 'order',
        entityId: selectedOrder.id,
        details: `Advanced parcel order #${selectedOrder.orderNumber} from "${selectedOrder.status}" to "${nextStatus}".`,
        oldValue: { status: selectedOrder.status },
        newValue: { status: nextStatus }
      });

      setSelectedOrder((prev) =>
        prev
          ? {
              ...prev,
              status: nextStatus,
              ...(nextStatus === 'Rider is on the way to recipient' ? { pickedUpAt: localNow } : {}),
              ...(nextStatus === 'Delivered' ? { deliveredAt: localNow } : {})
            }
          : null
      );
      showSuccess(`Parcel order #${selectedOrder.orderNumber} moved to "${nextStatus}".`);
    } catch (err: any) {
      showError(err);
    }
  };

  // CSV Export Modal state
  const [exportModalOpen, setExportModalOpen] = useState(false);

  // CSV Export with optional date range
  const handleExportCsvWithDateFilter = (startDate?: string, endDate?: string) => {
    let list = [...filteredOrders];
    if (startDate) {
      const startMs = new Date(`${startDate}T00:00:00`).getTime();
      list = list.filter((o) => {
        const t = o.createdAt?.toMillis ? o.createdAt.toMillis() : new Date(o.createdAt || 0).getTime();
        return t >= startMs;
      });
    }
    if (endDate) {
      const endMs = new Date(`${endDate}T23:59:59`).getTime();
      list = list.filter((o) => {
        const t = o.createdAt?.toMillis ? o.createdAt.toMillis() : new Date(o.createdAt || 0).getTime();
        return t <= endMs;
      });
    }

    const rows = list.map((o) => ({
      OrderNumber: o.orderNumber,
      Fulfillment: o.serviceType === 'taxi' ? 'Delivio Taxi Ride' : o.isPickup ? 'Pick Up' : o.scheduledFor ? 'Scheduled' : 'Delivery',
      ScheduledFor: o.scheduledFor ? formatTimestamp(o.scheduledFor) : '',
      Service: SERVICE_LABELS[o.serviceType] || o.serviceType,
      VehicleType:
        o.serviceType === 'parcel'
          ? getParcelVehicleLabel(o.vehicleType)
          : o.vehicleType || o.riderVehicle?.vehicleType || '',
      FeePayer: o.serviceType === 'parcel' ? getParcelFeePayer(o) || '' : '',
      Status: o.status,
      Customer: o.customerName,
      CustomerPhone: o.customerPhone || '',
      Merchant: resolveOrderMerchantDisplay(o, merchantsById, true) || o.merchantName || '',
      BranchName: o.branchName || merchantsById[o.merchantId || '']?.branchName || '',
      BranchCode: o.branchCode || merchantsById[o.merchantId || '']?.branchCode || '',
      ChainId: resolveOrderChainId(o, merchantsById) || '',
      Driver: o.isPickup ? 'No driver (Pick Up)' : o.riderName || 'Unassigned',
      DriverPhone: o.riderPhone || '',
      Tip: o.fees?.tip || 0,
      TotalFee: o.fees?.total || 0,
      Subtotal: o.fees?.subtotal || 0,
      DeliveryOrRideFee: o.fees?.deliveryFee || 0,
      PaymentMethod: o.paymentMethod || 'cod',
      PaymentStatus:
        o.paymentStatus ||
        (o.walletRefunded
          ? 'Refunded'
          : (o.paymentMethod || '').toLowerCase() === 'wallet'
          ? 'Paid'
          : 'Pending'),
      PaymentProvider: o.paymentProvider || o.payment?.provider || '',
      CashToCollect: o.cashToCollect ?? o.codAmount ?? 0,
      CODCollected: getOrderCashCollectedAmount(o),
      CashCollectedStage: o.cashCollectedStage || '',
      WalletRefunded: o.walletRefunded ? 'Yes' : 'No',
      City: cities.find((c) => c.id === o.cityId)?.name || o.cityId || '',
      Created: formatTimestamp(o.createdAt)
    }));
    exportToCsv(`delivio_orders_${new Date().toISOString().slice(0, 10)}`, rows);
  };

  const getStatusBadge = (st: string) => {
    switch (st) {
      case 'Delivered':
      case 'Completed':
        return 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300 border-emerald-300';
      case 'Cancelled':
      case 'Rejected':
        return 'bg-red-100 text-red-800 dark:bg-red-950/60 dark:text-red-300 border-red-300';
      case 'Placed Order':
        return 'bg-blue-100 text-blue-800 dark:bg-blue-950/60 dark:text-blue-300 border-blue-300';
      case 'Preparing':
      case 'Ready':
        return 'bg-purple-100 text-purple-800 dark:bg-purple-950/60 dark:text-purple-300 border-purple-300';
      case 'On another delivery':
        return 'bg-indigo-100 text-indigo-800 dark:bg-indigo-950/60 dark:text-indigo-300 border-indigo-300';
      case 'On trip':
        return 'bg-cyan-100 text-cyan-800 dark:bg-cyan-950/60 dark:text-cyan-300 border-cyan-300';
      case 'Driver arrived':
      case 'Arrived at sender':
      case 'Arrived at vendor':
      case 'Arrived at recipient':
        return 'bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300 border-amber-300';
      default:
        return 'bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300 border-amber-300';
    }
  };

  return (
    <div className="space-y-6">
      {/* Top Controls Header */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl md:text-3xl font-extrabold text-gray-900 dark:text-white tracking-tight">
            Live Orders Management
          </h1>
          <p className="text-sm text-gray-500 dark:text-zinc-400 mt-0.5">
            Realtime monitoring, customer/driver dispatch coordination, Taxi rides, and exception handling.
          </p>
        </div>

        <div className="flex items-center gap-3 self-start md:self-auto">
          {/* View Mode Toggle */}
          <div className="flex items-center p-1 rounded-xl bg-gray-200 dark:bg-zinc-800">
            <button
              onClick={() => setViewMode('table')}
              className={`p-1.5 rounded-lg text-xs font-bold flex items-center gap-1 transition-all ${
                viewMode === 'table'
                  ? 'bg-white dark:bg-zinc-900 text-gray-900 dark:text-white shadow-xs'
                  : 'text-gray-500 hover:text-gray-900 dark:hover:text-white'
              }`}
            >
              <List className="w-4 h-4" />
              <span>Table</span>
            </button>
            <button
              onClick={() => setViewMode('kanban')}
              className={`p-1.5 rounded-lg text-xs font-bold flex items-center gap-1 transition-all ${
                viewMode === 'kanban'
                  ? 'bg-white dark:bg-zinc-900 text-gray-900 dark:text-white shadow-xs'
                  : 'text-gray-500 hover:text-gray-900 dark:hover:text-white'
              }`}
            >
              <LayoutGrid className="w-4 h-4" />
              <span>Kanban</span>
            </button>
            <button
              onClick={() => setViewMode('batches')}
              className={`p-1.5 rounded-lg text-xs font-bold flex items-center gap-1 transition-all ${
                viewMode === 'batches'
                  ? 'bg-white dark:bg-zinc-900 text-gray-900 dark:text-white shadow-xs'
                  : 'text-gray-500 hover:text-gray-900 dark:hover:text-white'
              }`}
            >
              <Layers className="w-4 h-4 text-purple-600" />
              <span>Batches</span>
            </button>
          </div>

          {/* CSV Export */}
          <button
            onClick={() => setExportModalOpen(true)}
            className="flex items-center gap-2 px-3.5 py-2 rounded-xl border border-gray-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 text-gray-700 dark:text-zinc-300 hover:bg-gray-50 text-xs font-bold shadow-xs transition-colors"
          >
            <Download className="w-4 h-4" />
            <span>Export Orders (CSV)</span>
          </button>
        </div>
      </div>

      {/* Upcoming Scheduled Orders Alert / Panel */}
      {upcomingScheduledOrders.length > 0 && (
        <div className="bg-purple-50/70 dark:bg-purple-950/30 border border-purple-200 dark:border-purple-800/60 rounded-2xl p-4 shadow-xs">
          <div className="flex items-center justify-between mb-3">
            <div className="flex items-center gap-2">
              <div className="p-1.5 rounded-lg bg-purple-600 text-white">
                <Calendar className="w-4 h-4" />
              </div>
              <h3 className="font-extrabold text-sm text-purple-950 dark:text-purple-200">
                Upcoming Scheduled Orders ({upcomingScheduledOrders.length})
              </h3>
            </div>
            <button
              type="button"
              onClick={() => {
                setFulfillmentFilter('scheduled');
                setStatusFilter('all');
              }}
              className="text-xs font-bold text-purple-700 dark:text-purple-300 hover:underline flex items-center gap-1"
            >
              <span>View all scheduled in table &rarr;</span>
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
            {upcomingScheduledOrders.slice(0, 6).map((schedOrder) => (
              <div
                key={schedOrder.id}
                onClick={() => setSelectedOrder(schedOrder)}
                className="bg-white dark:bg-zinc-900 p-3 rounded-xl border border-purple-200 dark:border-purple-900/50 shadow-xs hover:border-purple-400 dark:hover:border-purple-600 cursor-pointer transition-all flex flex-col justify-between"
              >
                <div>
                  <div className="flex items-center justify-between mb-1.5">
                    <span className="font-mono font-bold text-xs text-purple-900 dark:text-purple-300">
                      #{schedOrder.orderNumber}
                    </span>
                    <FulfillmentChip order={schedOrder} />
                  </div>
                  <div className="text-xs font-semibold text-gray-900 dark:text-white truncate">
                    {schedOrder.customerName}
                  </div>
                  <div className="text-[11px] text-gray-500 dark:text-zinc-400 truncate">
                    {resolveOrderMerchantDisplay(schedOrder, merchantsById, true) || schedOrder.serviceType}
                  </div>
                </div>
                <div className="mt-2.5 pt-2 border-t border-gray-100 dark:border-zinc-800 flex items-center justify-between text-xs">
                  <span className="font-bold text-purple-700 dark:text-purple-400">
                    ₱{Number(schedOrder.fees?.total || 0).toFixed(2)}
                  </span>
                  <div className="flex items-center gap-2">
                    {schedOrder.status !== 'Cancelled' && (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          setSelectedOrder(schedOrder);
                          const isWalletPaid =
                            (schedOrder.paymentMethod || schedOrder.payment?.method || '').toLowerCase() === 'wallet';
                          setRefundToWallet(isWalletPaid);
                          setCancelModalOpen(true);
                        }}
                        className="text-[11px] font-bold text-red-600 dark:text-red-400 hover:underline"
                        title="Cancel this scheduled order"
                      >
                        Cancel
                      </button>
                    )}
                    <span className="text-[10px] text-gray-400">
                      {schedOrder.scheduledFor ? formatTimestamp(schedOrder.scheduledFor) : 'Scheduled'}
                    </span>
                  </div>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Filter Toolbar */}
      <div className="bg-white dark:bg-zinc-900 border border-gray-200 dark:border-zinc-800 rounded-2xl p-4 shadow-xs space-y-3">
        {/* Quick Filter Pills */}
        <div className="flex items-center gap-2 overflow-x-auto pb-1 text-xs">
          <button
            type="button"
            onClick={() => {
              setFulfillmentFilter('all');
              setStatusFilter('all');
            }}
            className={`px-3 py-1.5 rounded-xl font-bold transition-all shrink-0 ${
              fulfillmentFilter === 'all' && statusFilter === 'all'
                ? 'bg-amber-400 text-black shadow-xs'
                : 'bg-gray-100 dark:bg-zinc-800 text-gray-700 dark:text-zinc-300 hover:bg-gray-200 dark:hover:bg-zinc-700'
            }`}
          >
            All Orders ({orders.length})
          </button>

          <button
            type="button"
            onClick={() => {
              setFulfillmentFilter('scheduled');
              setStatusFilter('all');
            }}
            className={`px-3 py-1.5 rounded-xl font-bold flex items-center gap-1.5 transition-all shrink-0 ${
              fulfillmentFilter === 'scheduled' || statusFilter === 'Scheduled'
                ? 'bg-purple-600 text-white shadow-xs'
                : 'bg-purple-50 dark:bg-purple-950/40 text-purple-800 dark:text-purple-300 border border-purple-200 dark:border-purple-800/60 hover:bg-purple-100'
            }`}
          >
            <Clock className="w-3.5 h-3.5" />
            <span>Scheduled ({scheduledCount})</span>
          </button>

          <button
            type="button"
            onClick={() => {
              setFulfillmentFilter('all');
              setStatusFilter('Active');
            }}
            className={`px-3 py-1.5 rounded-xl font-bold transition-all shrink-0 ${
              statusFilter === 'Active'
                ? 'bg-blue-600 text-white shadow-xs'
                : 'bg-gray-100 dark:bg-zinc-800 text-gray-700 dark:text-zinc-300 hover:bg-gray-200 dark:hover:bg-zinc-700'
            }`}
          >
            Active / In Progress ({activeCount})
          </button>

          <button
            type="button"
            onClick={() => {
              setFulfillmentFilter('all');
              setStatusFilter('Completed');
            }}
            className={`px-3 py-1.5 rounded-xl font-bold transition-all shrink-0 ${
              statusFilter === 'Completed' || statusFilter === 'Delivered'
                ? 'bg-emerald-600 text-white shadow-xs'
                : 'bg-gray-100 dark:bg-zinc-800 text-gray-700 dark:text-zinc-300 hover:bg-gray-200 dark:hover:bg-zinc-700'
            }`}
          >
            Delivered / Completed ({completedCount})
          </button>

          <button
            type="button"
            onClick={() => {
              setFulfillmentFilter('all');
              setStatusFilter('Cancelled');
            }}
            className={`px-3 py-1.5 rounded-xl font-bold transition-all shrink-0 ${
              statusFilter === 'Cancelled'
                ? 'bg-red-600 text-white shadow-xs'
                : 'bg-gray-100 dark:bg-zinc-800 text-gray-700 dark:text-zinc-300 hover:bg-gray-200 dark:hover:bg-zinc-700'
            }`}
          >
            Cancelled ({cancelledCount})
          </button>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-8 gap-3">
          {/* Search bar */}
          <div className="lg:col-span-2 relative">
            <Search className="w-4 h-4 absolute left-3.5 top-3 text-gray-400" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search order #, customer, merchant/branch/code..."
              className="w-full pl-9 pr-4 py-2 text-xs rounded-xl border border-gray-300 dark:border-zinc-700 bg-white dark:bg-zinc-800 text-gray-900 dark:text-white focus:outline-hidden focus:ring-2 focus:ring-amber-400"
            />
          </div>

          {/* Chain Filter */}
          <div>
            <select
              value={chainFilter}
              onChange={(e) => setChainFilter(e.target.value)}
              className="w-full px-3 py-2 text-xs rounded-xl border border-gray-300 dark:border-zinc-700 bg-white dark:bg-zinc-800 text-gray-900 dark:text-white focus:outline-hidden focus:ring-2 focus:ring-amber-400 font-semibold"
            >
              <option value="all">All Chains</option>
              {chainOptions.map((c) => (
                <option key={c.chainId} value={c.chainId}>
                  {c.chainName} ({c.outlets.length})
                </option>
              ))}
            </select>
          </div>

          {/* Fulfillment Filter */}
          <div>
            <select
              value={fulfillmentFilter}
              onChange={(e) => setFulfillmentFilter(e.target.value as any)}
              className="w-full px-3 py-2 text-xs rounded-xl border border-gray-300 dark:border-zinc-700 bg-white dark:bg-zinc-800 text-gray-900 dark:text-white focus:outline-hidden focus:ring-2 focus:ring-amber-400 font-semibold"
            >
              <option value="all">All Fulfillments</option>
              <option value="scheduled">Scheduled (Pre-release & Upcoming)</option>
              <option value="delivery">Delivery</option>
              <option value="pickup">Pick Up</option>
            </select>
          </div>

          {/* Service Filter */}
          <div>
            <select
              value={serviceFilter}
              onChange={(e) => setServiceFilter(e.target.value)}
              className="w-full px-3 py-2 text-xs rounded-xl border border-gray-300 dark:border-zinc-700 bg-white dark:bg-zinc-800 text-gray-900 dark:text-white focus:outline-hidden focus:ring-2 focus:ring-amber-400 font-semibold"
            >
              <option value="all">All Services</option>
              <option value="food">Delivio Food</option>
              <option value="convenience">Delivio Mart</option>
              <option value="parcel">Delivio Parcel</option>
              <option value="pabili">Delivio Pabili</option>
              <option value="request_rider">Delivio Instant</option>
              <option value="taxi">Delivio Taxi</option>
            </select>
          </div>

          {/* Status Filter */}
          <div>
            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              className="w-full px-3 py-2 text-xs rounded-xl border border-gray-300 dark:border-zinc-700 bg-white dark:bg-zinc-800 text-gray-900 dark:text-white focus:outline-hidden focus:ring-2 focus:ring-amber-400 font-semibold"
            >
              <option value="all">All Statuses</option>
              <option value="Scheduled">Scheduled (Upcoming Orders)</option>
              <option value="Active">Active / In Progress</option>
              {EXACT_STATUSES.map((st) => (
                <option key={st} value={st}>
                  {st}
                </option>
              ))}
            </select>
          </div>

          {/* Payment Method Filter */}
          <div>
            <select
              value={paymentFilter}
              onChange={(e) => setPaymentFilter(e.target.value)}
              className="w-full px-3 py-2 text-xs rounded-xl border border-gray-300 dark:border-zinc-700 bg-white dark:bg-zinc-800 text-gray-900 dark:text-white focus:outline-hidden focus:ring-2 focus:ring-amber-400"
            >
              <option value="all">All Payment Methods</option>
              <option value="cod">COD (Cash on Delivery)</option>
              <option value="wallet">Delivio Wallet</option>
              <option value="online">Paid Online</option>
            </select>
          </div>

          {/* Date Filter */}
          <div>
            <select
              value={dateFilter}
              onChange={(e) => setDateFilter(e.target.value as any)}
              className="w-full px-3 py-2 text-xs rounded-xl border border-gray-300 dark:border-zinc-700 bg-white dark:bg-zinc-800 text-gray-900 dark:text-white focus:outline-hidden focus:ring-2 focus:ring-amber-400"
            >
              <option value="all">All Time</option>
              <option value="today">Today Only</option>
              <option value="7days">Last 7 Days</option>
            </select>
          </div>
        </div>

        {/* Combined Chain Totals & Per-Outlet Breakdown */}
        {selectedChainBreakdown && (
          <div className="p-4 rounded-2xl bg-amber-50/70 dark:bg-amber-950/20 border border-amber-200 dark:border-amber-900/50 space-y-3">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-xs font-extrabold text-amber-900 dark:text-amber-200">
                <Building2 className="w-4 h-4 text-amber-600" />
                <span>Chain Totals: {selectedChainBreakdown.chainName}</span>
              </div>
              <div className="flex items-center gap-4 text-xs font-bold text-gray-800 dark:text-zinc-200">
                <span>Orders: <strong>{selectedChainBreakdown.totalOrders}</strong></span>
                <span>Delivered: <strong>{selectedChainBreakdown.totalDelivered}</strong></span>
                <span>Gross Revenue: <strong className="text-emerald-600">₱{selectedChainBreakdown.totalRevenue.toFixed(2)}</strong></span>
              </div>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2">
              {selectedChainBreakdown.outlets.map((ob, idx) => (
                <div
                  key={idx}
                  className="p-2.5 rounded-xl bg-white dark:bg-zinc-900 border border-amber-200/70 dark:border-zinc-800 text-xs flex items-center justify-between"
                >
                  <span className="font-bold text-gray-900 dark:text-white truncate pr-2">{ob.label}</span>
                  <div className="text-right shrink-0">
                    <div className="font-extrabold text-gray-900 dark:text-white">{ob.orders} orders</div>
                    <div className="text-[10px] text-emerald-600 font-bold">₱{ob.revenue.toFixed(0)}</div>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* Main Content: Table or Kanban */}
      {viewMode === 'table' ? (
        <div className="bg-white dark:bg-zinc-900 border border-gray-200 dark:border-zinc-800 rounded-2xl overflow-hidden shadow-xs">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-gray-50 dark:bg-zinc-850/60 uppercase font-bold text-gray-500 dark:text-zinc-400 border-b border-gray-200 dark:border-zinc-800">
                <tr>
                  <th className="px-4 py-3.5">Order #</th>
                  <th className="px-4 py-3.5">Fulfillment</th>
                  <th className="px-4 py-3.5">Option</th>
                  <th className="px-4 py-3.5">Service</th>
                  <th className="px-4 py-3.5">Status</th>
                  <th className="px-4 py-3.5">Customer</th>
                  <th className="px-4 py-3.5">Pickup / Start</th>
                  <th className="px-4 py-3.5">Driver / Batch</th>
                  <th className="px-4 py-3.5">Payment</th>
                  <th className="px-4 py-3.5">Tip</th>
                  <th className="px-4 py-3.5">Total Amount</th>
                  <th className="px-4 py-3.5">Created</th>
                  <th className="px-4 py-3.5 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100 dark:divide-zinc-800 font-medium">
                {filteredOrders.length === 0 ? (
                  <tr>
                    <td colSpan={13} className="text-center py-12 text-gray-400 text-xs">
                      No matching orders found.
                    </td>
                  </tr>
                ) : (
                  filteredOrders.map((order) => (
                    <tr
                      key={order.id}
                      onClick={() => setSelectedOrder(order)}
                      className="hover:bg-amber-50/50 dark:hover:bg-zinc-800/50 cursor-pointer transition-colors"
                    >
                      <td className="px-4 py-3 font-mono font-bold text-gray-900 dark:text-white">
                        <div className="flex flex-col gap-1 items-start">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <span>{formatOrderNumber(order)}</span>
                            <EditedByMerchantBadge order={order} />
                          </div>
                          <SplitLinksView
                            order={order}
                            onSelectOrderById={(targetId) => {
                              const found = orders.find(
                                (o) => o.id === targetId || o.orderNumber === targetId
                              );
                              if (found) setSelectedOrder(found);
                            }}
                          />
                        </div>
                      </td>
                      <td className="px-4 py-3">
                        <FulfillmentChip order={order} />
                      </td>
                      <td className="px-4 py-3">
                        <div className="flex flex-col gap-1 items-start">
                          <DeliveryOptionChip option={order.deliveryOption} />
                          <HoldCountdown order={order} />
                        </div>
                      </td>
                      <td className="px-4 py-3">
                        <ServiceChips order={order} />
                      </td>
                      <td className="px-4 py-3">
                        <div className="flex flex-col gap-1 items-start">
                          <span
                            className={`inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-bold border ${getStatusBadge(
                              order.status
                            )}`}
                          >
                            {order.status}
                          </span>
                          {order.onHold && (
                            <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-extrabold bg-amber-100 text-amber-900 dark:bg-amber-950/70 dark:text-amber-300 border border-amber-300 dark:border-amber-800">
                              On Hold{order.holdReason ? ` (${order.holdReason})` : ''}
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="px-4 py-3">
                        <div className="font-semibold text-gray-900 dark:text-white">
                          {order.customerName}
                        </div>
                        {order.customerPhone && (
                          <div className="text-[10px] text-gray-400">{order.customerPhone}</div>
                        )}
                      </td>
                      <td className="px-4 py-3">
                        <div className="font-semibold text-gray-900 dark:text-white">
                          {order.serviceType === 'taxi'
                            ? (order.pickup?.address || 'Pickup Pin')
                            : (resolveOrderMerchantDisplay(order, merchantsById, true) || order.pickup?.label || 'Direct Pickup')}
                        </div>
                        <div className="text-[10px] text-gray-400 truncate max-w-[150px]">
                          {order.pickup?.address || '—'}
                        </div>
                      </td>
                      <td className="px-4 py-3">
                        {order.isPickup || order.fulfillmentType === 'pickup' ? (
                          <span className="text-gray-400 dark:text-zinc-500 text-[11px] font-medium italic">
                            No driver (Pick Up)
                          </span>
                        ) : order.riderName ? (
                          <div className="space-y-1">
                            <div className="flex items-center gap-1.5 font-semibold text-gray-900 dark:text-white">
                              <Car className="w-3.5 h-3.5 text-amber-500 shrink-0" />
                              <span>{order.riderName}</span>
                            </div>
                            <BatchInfoBadge
                              order={order}
                              onClickBatch={() => setViewMode('batches')}
                            />
                            {order.riderQuote && (
                              <span className="inline-flex items-center px-1.5 py-0.5 rounded bg-amber-100 dark:bg-amber-950/70 text-amber-900 dark:text-amber-300 text-[10px] font-bold">
                                Quote net ₱{Number(order.riderQuote.net || 0).toFixed(2)} (#{order.riderQuote.batchIndex || 1})
                              </span>
                            )}
                          </div>
                        ) : (
                          <div className="space-y-1">
                            <span className="text-amber-600 dark:text-amber-400 text-[11px] font-bold animate-pulse block">
                              Unassigned
                            </span>
                            <BatchInfoBadge
                              order={order}
                              onClickBatch={() => setViewMode('batches')}
                            />
                          </div>
                        )}
                      </td>
                      <td className="px-4 py-3">
                        <PaymentChip order={order} />
                      </td>
                      <td className="px-4 py-3 font-semibold text-gray-700 dark:text-zinc-300">
                        {Number(order.fees?.tip || 0) > 0 || Number(order.lateTip || order.fees?.lateTip || 0) > 0 ? (
                          <div className="flex flex-col">
                            {Number(order.fees?.tip || 0) > 0 && (
                              <span className="text-emerald-600 dark:text-emerald-400 font-bold">
                                ₱{Number(order.fees?.tip).toFixed(2)}
                              </span>
                            )}
                            {Number(order.lateTip || order.fees?.lateTip || 0) > 0 && (
                              <span className="text-[10px] text-amber-600 dark:text-amber-400 font-bold">
                                +₱{Number(order.lateTip || order.fees?.lateTip).toFixed(2)} late tip
                              </span>
                            )}
                          </div>
                        ) : (
                          <span className="text-gray-400">₱0.00</span>
                        )}
                      </td>
                      <td className="px-4 py-3 font-bold text-gray-900 dark:text-white">
                        <div>₱{Number(order.fees?.total || 0).toFixed(2)}</div>
                        {order.pricing && (
                          <div className="text-[10px] font-semibold text-gray-500 dark:text-zinc-400 whitespace-nowrap">
                            v{order.pricing.ratesVersion ?? 0} &bull;{' '}
                            {order.pricing.payer === 'merchant' ? 'Merchant pays' : 'Customer pays'}
                          </div>
                        )}
                      </td>
                      <td className="px-4 py-3 text-gray-500 dark:text-zinc-400 whitespace-nowrap">
                        {formatRelativeTime(order.createdAt)}
                      </td>
                      <td className="px-4 py-3 text-right">
                        <div className="flex items-center justify-end gap-1.5">
                          {canManualAssignRider(order) && (
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                setAssignRiderOrder(order);
                              }}
                              className="px-2.5 py-1 rounded-lg text-xs font-bold bg-emerald-100 text-emerald-900 dark:bg-emerald-950/70 dark:text-emerald-300 border border-emerald-300 dark:border-emerald-700 hover:bg-emerald-200 dark:hover:bg-emerald-900/70 transition-colors inline-flex items-center gap-1 whitespace-nowrap"
                              title="Pick an eligible online rider for this order"
                            >
                              <UserCheck className="w-3.5 h-3.5 shrink-0" />
                              <span>Assign rider manually</span>
                            </button>
                          )}
                          {canDiagnoseNoRider(order) && (
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                setWhyNoRiderOrder(order);
                              }}
                              className="px-2.5 py-1 rounded-lg text-xs font-bold bg-amber-100 text-amber-900 dark:bg-amber-950/70 dark:text-amber-300 border border-amber-300 dark:border-amber-700 hover:bg-amber-200 dark:hover:bg-amber-900/70 transition-colors inline-flex items-center gap-1 whitespace-nowrap"
                              title="Inspect driver dispatch checks for this unassigned order"
                            >
                              <HelpCircle className="w-3.5 h-3.5 shrink-0" />
                              <span>Why no rider?</span>
                            </button>
                          )}
                          {order.status !== 'Cancelled' && (
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                setSelectedOrder(order);
                                const isWalletPaid =
                                  (order.paymentMethod || order.payment?.method || '').toLowerCase() ===
                                  'wallet';
                                setRefundToWallet(isWalletPaid);
                                setCancelModalOpen(true);
                              }}
                              className="px-2 py-1 rounded-lg text-xs font-bold text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40 transition-colors"
                              title="Cancel this order at any time"
                            >
                              Cancel
                            </button>
                          )}
                          <button
                            onClick={(e) => {
                              e.stopPropagation();
                              setSelectedOrder(order);
                            }}
                            className="px-2.5 py-1 rounded-lg text-xs font-bold text-amber-600 dark:text-amber-400 hover:bg-amber-50 dark:hover:bg-amber-950/40 transition-colors"
                          >
                            Details &rarr;
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      ) : viewMode === 'kanban' ? (
        /* Kanban View */
        <div className="flex gap-4 overflow-x-auto pb-4 pt-1">
          {['Placed Order', 'Preparing', 'Ready', 'Driver is on the way / Trip', 'Delivered / Completed', 'Cancelled'].map(
            (colStatus) => {
              const colOrders = filteredOrders.filter((o) => {
                if (colStatus === 'Delivered / Completed') {
                  return o.status === 'Delivered' || o.status === 'Completed';
                }
                if (colStatus === 'Driver is on the way / Trip') {
                  return (
                    o.status === 'Driver is on the way' ||
                    o.status === 'Driver arrived' ||
                    o.status === 'On trip' ||
                    o.status === 'Rider is on the way' ||
                    o.status === 'On another delivery' ||
                    o.status.startsWith('Rider is on the way') ||
                    o.status.startsWith('Arrived')
                  );
                }
                if (colStatus === 'Placed Order') {
                  const st = String(o.status || '');
                  return (
                    st === 'Placed Order' ||
                    st === 'Searching' ||
                    st === 'Merchant accepted' ||
                    st === 'Waiting for rider'
                  );
                }
                return o.status === colStatus;
              });

              return (
                <div
                  key={colStatus}
                  className="w-80 shrink-0 bg-gray-100/70 dark:bg-zinc-900/70 rounded-2xl p-3 border border-gray-200 dark:border-zinc-800 flex flex-col max-h-[750px]"
                >
                  <div className="flex items-center justify-between pb-2 mb-2 border-b border-gray-200 dark:border-zinc-800">
                    <span className="font-bold text-xs uppercase tracking-wider text-gray-700 dark:text-zinc-300">
                      {colStatus}
                    </span>
                    <span className="px-2 py-0.5 rounded-full text-xs font-bold bg-white dark:bg-zinc-800 text-gray-800 dark:text-zinc-200">
                      {colOrders.length}
                    </span>
                  </div>

                  <div className="flex-1 overflow-y-auto space-y-2.5 pr-1">
                    {colOrders.map((ord) => (
                      <div
                        key={ord.id}
                        onClick={() => setSelectedOrder(ord)}
                        className="bg-white dark:bg-zinc-850 p-3.5 rounded-xl border border-gray-200 dark:border-zinc-750 shadow-xs hover:border-amber-400 dark:hover:border-amber-500 cursor-pointer transition-all"
                      >
                        <div className="flex items-center justify-between mb-1.5 gap-2">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <span className="font-mono font-bold text-xs text-gray-900 dark:text-white">
                              {formatOrderNumber(ord)}
                            </span>
                            <EditedByMerchantBadge order={ord} />
                          </div>
                          <div className="flex items-center gap-1 shrink-0">
                            <FulfillmentChip order={ord} />
                            <ServiceChips order={ord} />
                          </div>
                        </div>

                        <div className="flex items-center gap-1.5 mb-2 flex-wrap">
                          <DeliveryOptionChip option={ord.deliveryOption} />
                          <HoldCountdown order={ord} />
                          <BatchInfoBadge
                            order={ord}
                            onClickBatch={() => setViewMode('batches')}
                          />
                        </div>

                        <div className="mb-2">
                          <SplitLinksView
                            order={ord}
                            onSelectOrderById={(targetId) => {
                              const found = orders.find(
                                (o) => o.id === targetId || o.orderNumber === targetId
                              );
                              if (found) setSelectedOrder(found);
                            }}
                          />
                        </div>

                        <p className="text-xs font-semibold text-gray-900 dark:text-zinc-100">
                          {ord.serviceType === 'taxi' ? `Taxi: ${ord.pickup?.address || 'Pickup'}` : resolveOrderMerchantDisplay(ord, merchantsById, true) || ord.serviceType}
                        </p>
                        <p className="text-[11px] text-gray-500 dark:text-zinc-400 mb-2">
                          Customer: {ord.customerName}
                        </p>
                        <div className="pt-2 border-t border-gray-100 dark:border-zinc-800 space-y-1.5">
                          <div className="flex items-center justify-between">
                            <PaymentChip order={ord} />
                            <div className="text-right">
                              <span className="font-black text-amber-600 text-xs">
                                ₱{Number(ord.fees?.total || 0).toFixed(2)}
                              </span>
                              {Number(ord.fees?.tip || 0) > 0 && (
                                <div className="text-[10px] text-emerald-600 font-semibold">
                                  +₱{Number(ord.fees?.tip).toFixed(2)} tip
                                </div>
                              )}
                            </div>
                          </div>
                          <div className="text-[10px] text-gray-500 flex justify-between">
                            <span>Driver:</span>
                            <span className="font-semibold text-gray-700 dark:text-zinc-300 truncate max-w-[120px]">
                              {ord.isPickup || ord.fulfillmentType === 'pickup'
                                ? 'No driver (Pick Up)'
                                : ord.riderName || 'Unassigned'}
                            </span>
                          </div>
                          <div className="pt-1.5 flex items-center justify-between gap-2 text-[10px] border-t border-gray-100 dark:border-zinc-800">
                            <div className="flex items-center gap-2 flex-wrap">
                              {canManualAssignRider(ord) && (
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    setAssignRiderOrder(ord);
                                  }}
                                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md font-bold bg-emerald-100 text-emerald-900 dark:bg-emerald-950/70 dark:text-emerald-300 border border-emerald-300 dark:border-emerald-700 hover:bg-emerald-200"
                                >
                                  <UserCheck className="w-3 h-3" />
                                  <span>Assign rider manually</span>
                                </button>
                              )}
                              {canDiagnoseNoRider(ord) && (
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    setWhyNoRiderOrder(ord);
                                  }}
                                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md font-bold bg-amber-100 text-amber-900 dark:bg-amber-950/70 dark:text-amber-300 border border-amber-300 dark:border-amber-700 hover:bg-amber-200"
                                >
                                  <HelpCircle className="w-3 h-3" />
                                  <span>Why no rider?</span>
                                </button>
                              )}
                              {ord.status !== 'Cancelled' ? (
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    setSelectedOrder(ord);
                                    const isWalletPaid =
                                      (ord.paymentMethod || ord.payment?.method || '').toLowerCase() ===
                                      'wallet';
                                    setRefundToWallet(isWalletPaid);
                                    setCancelModalOpen(true);
                                  }}
                                  className="text-red-600 dark:text-red-400 font-bold hover:underline"
                                >
                                  Cancel Order
                                </button>
                              ) : (
                                <span className="text-gray-400 font-semibold">Cancelled</span>
                              )}
                            </div>
                            <span className="text-gray-400 shrink-0">{formatRelativeTime(ord.createdAt)}</span>
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              );
            }
          )}
        </div>
      ) : (
        /* Batches View */
        <div className="space-y-6">
          {/* Batches Overview Stats */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div className="p-4 rounded-2xl bg-white dark:bg-zinc-900 border border-gray-200 dark:border-zinc-800 shadow-xs">
              <div className="flex items-center gap-2 text-purple-600 dark:text-purple-400 mb-1">
                <Layers className="w-4 h-4" />
                <span className="text-xs font-bold uppercase tracking-wider">Active Batches</span>
              </div>
              <div className="text-2xl font-black text-gray-900 dark:text-white">
                {batchedGroups.batches.length}
              </div>
              <p className="text-[11px] text-gray-400 mt-0.5">
                Multi-order combined rider runs
              </p>
            </div>

            <div className="p-4 rounded-2xl bg-white dark:bg-zinc-900 border border-gray-200 dark:border-zinc-800 shadow-xs">
              <div className="flex items-center gap-2 text-blue-600 dark:text-blue-400 mb-1">
                <Truck className="w-4 h-4" />
                <span className="text-xs font-bold uppercase tracking-wider">Batched Bookings</span>
              </div>
              <div className="text-2xl font-black text-gray-900 dark:text-white">
                {batchedGroups.batches.reduce((sum, b) => sum + b.orders.length, 0)}
              </div>
              <p className="text-[11px] text-gray-400 mt-0.5">
                Orders pooled into shared driver batches
              </p>
            </div>

            <div className="p-4 rounded-2xl bg-white dark:bg-zinc-900 border border-gray-200 dark:border-zinc-800 shadow-xs">
              <div className="flex items-center gap-2 text-emerald-600 dark:text-emerald-400 mb-1">
                <CheckCircle2 className="w-4 h-4" />
                <span className="text-xs font-bold uppercase tracking-wider">Single Orders</span>
              </div>
              <div className="text-2xl font-black text-gray-900 dark:text-white">
                {batchedGroups.unbatched.length}
              </div>
              <p className="text-[11px] text-gray-400 mt-0.5">
                Direct single-booking runs
              </p>
            </div>
          </div>

          {/* Batches Cards */}
          {batchedGroups.batches.length === 0 ? (
            <div className="bg-white dark:bg-zinc-900 border border-gray-200 dark:border-zinc-800 rounded-2xl p-12 text-center shadow-xs">
              <div className="w-12 h-12 rounded-2xl bg-purple-50 dark:bg-purple-950/50 text-purple-600 mx-auto flex items-center justify-center mb-3">
                <Layers className="w-6 h-6" />
              </div>
              <h3 className="font-bold text-gray-900 dark:text-white text-base">No active batches</h3>
              <p className="text-xs text-gray-500 max-w-sm mx-auto mt-1">
                When multiple orders are combined for a rider within the pool pickup/dropoff radius, their combined stops and route will appear here.
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
              {batchedGroups.batches.map((batch) => {
                const totalStops = batch.orders.length * 2;
                const totalFees = batch.orders.reduce((sum, o) => sum + Number(o.fees?.total || 0), 0);

                return (
                  <div
                    key={batch.batchId}
                    className="bg-white dark:bg-zinc-900 border border-purple-200/80 dark:border-purple-900/60 rounded-2xl p-5 shadow-xs space-y-4 hover:border-purple-400 transition-all"
                  >
                    {/* Batch Header */}
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-gray-100 dark:border-zinc-800">
                      <div>
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs font-mono font-black bg-purple-100 dark:bg-purple-950 text-purple-900 dark:text-purple-200 border border-purple-300 dark:border-purple-800">
                            <Layers className="w-3.5 h-3.5 text-purple-600" />
                            Batch #{batch.batchId}
                          </span>
                          <span className="px-2 py-0.5 rounded-full text-[11px] font-bold bg-gray-100 dark:bg-zinc-800 text-gray-700 dark:text-zinc-300">
                            {batch.orders.length} bookings • {totalStops} stops
                          </span>
                        </div>
                        <div className="flex items-center gap-2 mt-1.5 text-xs text-gray-500 dark:text-zinc-400">
                          <Car className="w-3.5 h-3.5 text-amber-500" />
                          <span className="font-semibold text-gray-900 dark:text-white">
                            {batch.riderName || 'Rider Unassigned'}
                          </span>
                          {batch.riderPhone && <span>• {batch.riderPhone}</span>}
                        </div>
                      </div>

                      {/* Live Map Link */}
                      <button
                        type="button"
                        onClick={() => navigate(`/map?batchId=${batch.batchId}`)}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-purple-600 hover:bg-purple-700 text-white text-xs font-bold shadow-xs transition-colors self-start sm:self-auto shrink-0"
                      >
                        <Route className="w-3.5 h-3.5" />
                        <span>View Route on Live Map</span>
                      </button>
                    </div>

                    {/* Planned Stops Sequence */}
                    <div className="bg-gray-50/70 dark:bg-zinc-850/60 rounded-xl p-3 space-y-2 border border-gray-100 dark:border-zinc-800">
                      <div className="text-[10px] font-bold uppercase tracking-wider text-gray-400 flex items-center gap-1">
                        <Navigation className="w-3 h-3 text-emerald-500" />
                        <span>Planned Multi-Stop Sequence</span>
                      </div>
                      <div className="space-y-1.5 text-xs">
                        {/* Pickups first */}
                        {batch.orders.map((ord, idx) => (
                          <div key={`p-${ord.id}`} className="flex items-start gap-2">
                            <span className="w-5 h-5 rounded-full bg-emerald-600 text-white font-black text-[10px] flex items-center justify-center shrink-0 mt-0.5 shadow-2xs">
                              {idx + 1}
                            </span>
                            <div className="flex-1 min-w-0">
                              <span className="text-[10px] uppercase font-bold text-emerald-600">
                                Pickup {idx + 1} ({formatOrderNumber(ord)})
                              </span>
                              <p className="font-medium text-gray-900 dark:text-zinc-100 truncate">
                                {resolveOrderMerchantDisplay(ord, merchantsById, true) || ord.pickup?.address || 'Pickup Point'}
                              </p>
                            </div>
                          </div>
                        ))}
                        {/* Drop-offs next */}
                        {batch.orders.map((ord, idx) => (
                          <div key={`d-${ord.id}`} className="flex items-start gap-2">
                            <span className="w-5 h-5 rounded-full bg-red-600 text-white font-black text-[10px] flex items-center justify-center shrink-0 mt-0.5 shadow-2xs">
                              {batch.orders.length + idx + 1}
                            </span>
                            <div className="flex-1 min-w-0">
                              <span className="text-[10px] uppercase font-bold text-red-600">
                                Drop-off {idx + 1} ({formatOrderNumber(ord)})
                              </span>
                              <p className="font-medium text-gray-900 dark:text-zinc-100 truncate">
                                {ord.dropoff?.address || 'Customer destination'} ({ord.customerName})
                              </p>
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>

                    {/* Bookings inside batch */}
                    <div className="space-y-2">
                      <div className="text-xs font-bold text-gray-700 dark:text-zinc-300">
                        Bookings in this Batch:
                      </div>
                      <div className="divide-y divide-gray-100 dark:divide-zinc-800 border border-gray-200 dark:border-zinc-800 rounded-xl overflow-hidden">
                        {batch.orders.map((ord) => (
                          <div
                            key={ord.id}
                            onClick={() => setSelectedOrder(ord)}
                            className="p-3 bg-white dark:bg-zinc-900 hover:bg-amber-50/50 dark:hover:bg-zinc-800/50 cursor-pointer flex items-center justify-between gap-3 text-xs transition-colors"
                          >
                            <div className="space-y-1 min-w-0">
                              <div className="flex items-center gap-1.5 flex-wrap">
                                <span className="font-mono font-bold text-gray-900 dark:text-white">
                                  {formatOrderNumber(ord)}
                                </span>
                                <span className="px-1.5 py-0.2 rounded bg-purple-100 dark:bg-purple-950 text-purple-900 dark:text-purple-300 font-extrabold text-[10px]">
                                  Rank #{ord.bookingRank || 1}
                                </span>
                                <DeliveryOptionChip option={ord.deliveryOption} />
                                <HoldCountdown order={ord} />
                              </div>
                              <div className="text-gray-500 truncate text-[11px]">
                                {ord.customerName} • {resolveOrderMerchantDisplay(ord, merchantsById, true) || ord.serviceType}
                              </div>
                            </div>
                            <div className="text-right shrink-0">
                              <div className="font-bold text-gray-900 dark:text-white">
                                ₱{Number(ord.fees?.total || 0).toFixed(2)}
                              </div>
                              <span className="text-[10px] text-amber-600 dark:text-amber-400 font-bold">
                                {ord.status}
                              </span>
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>

                    {/* Total customer value */}
                    <div className="pt-3 border-t border-gray-100 dark:border-zinc-800 flex items-center justify-between text-xs font-medium text-gray-500">
                      <span>Total Customer Value:</span>
                      <span className="font-bold text-gray-900 dark:text-white">
                        ₱{totalFees.toFixed(2)}
                      </span>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* Selected Order Detail Modal / Drawer */}
      {selectedOrder && (
        <div className="fixed inset-0 z-50 flex items-center justify-end bg-black/60 backdrop-blur-xs">
          <div className="h-full w-full max-w-2xl bg-white dark:bg-zinc-950 border-l border-gray-200 dark:border-zinc-800 shadow-2xl flex flex-col animate-in slide-in-from-right duration-200 overflow-hidden">
            {/* Modal Header */}
            <div className="p-4 sm:p-5 border-b border-gray-200 dark:border-zinc-800 flex items-center justify-between bg-white dark:bg-zinc-950">
              <div className="flex items-center gap-2.5 flex-wrap">
                <span className="font-mono font-black text-lg text-gray-900 dark:text-white">
                  {formatOrderNumber(selectedOrder)}
                </span>
                <FulfillmentChip order={selectedOrder} />
                <ServiceChips order={selectedOrder} />
                <EditedByMerchantBadge order={selectedOrder} />
                <span
                  className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-bold border ${getStatusBadge(
                    selectedOrder.status
                  )}`}
                >
                  {selectedOrder.status}
                </span>
                <DeliveryOptionChip option={selectedOrder.deliveryOption} />
                <HoldCountdown order={selectedOrder} />
                <BatchInfoBadge
                  order={selectedOrder}
                  onClickBatch={() => {
                    setViewMode('batches');
                    setSelectedOrder(null);
                  }}
                />
                <SplitLinksView
                  order={selectedOrder}
                  onSelectOrderById={(targetId) => {
                    const found = orders.find(
                      (o) => o.id === targetId || o.orderNumber === targetId
                    );
                    if (found) setSelectedOrder(found);
                  }}
                />
                {selectedOrder.batchId && (
                  <button
                    type="button"
                    onClick={() => navigate(`/map?batchId=${selectedOrder.batchId}`)}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-purple-600 hover:bg-purple-700 text-white text-[11px] font-bold shadow-xs transition-colors"
                  >
                    <Route className="w-3.5 h-3.5" />
                    <span>View Batch Route on Live Map</span>
                  </button>
                )}
              </div>

              <button
                onClick={() => setSelectedOrder(null)}
                className="p-2 text-gray-400 hover:text-gray-600 dark:hover:text-zinc-200 rounded-lg"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Modal Navigation Tabs: Order Details | Chats */}
            <div className="flex border-b border-gray-200 dark:border-zinc-800 px-5 pt-2 bg-gray-50/50 dark:bg-zinc-900/50">
              <button
                type="button"
                onClick={() => setOrderModalTab('details')}
                className={`pb-2.5 text-xs font-bold border-b-2 mr-6 transition-colors flex items-center gap-1.5 ${
                  orderModalTab === 'details'
                    ? 'border-amber-500 text-amber-600 dark:text-amber-400'
                    : 'border-transparent text-gray-500 hover:text-gray-900 dark:hover:text-white'
                }`}
              >
                <ShoppingBag className="w-4 h-4" />
                <span>Order Details</span>
              </button>

              <button
                type="button"
                onClick={() => setOrderModalTab('chats')}
                className={`pb-2.5 text-xs font-bold border-b-2 mr-6 transition-colors flex items-center gap-1.5 ${
                  orderModalTab === 'chats'
                    ? 'border-amber-500 text-amber-600 dark:text-amber-400'
                    : 'border-transparent text-gray-500 hover:text-gray-900 dark:hover:text-white'
                }`}
              >
                <MessageSquare className="w-4 h-4" />
                <span>Chats</span>
              </button>
            </div>

            {/* Modal Scrollable Body */}
            <div className="flex-1 overflow-y-auto p-5 sm:p-6 space-y-6">
              {orderModalTab === 'chats' ? (
                <OrderChatsViewer
                  order={selectedOrder}
                  isFullAdmin={isFullAdmin}
                  adminProfile={adminProfile}
                />
              ) : (
                <>
                  {/* Order Status & Actions Bar */}
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-4 rounded-2xl bg-amber-50/60 dark:bg-amber-950/20 border border-amber-200/80 dark:border-amber-900/50">
                <div>
                  <span className="text-[10px] uppercase font-bold text-amber-700 dark:text-amber-400">
                    Current Dispatch Status
                  </span>
                  <div className="font-bold text-sm text-gray-900 dark:text-white">
                    {selectedOrder.status}
                  </div>
                  {selectedOrder.cancelReason && (
                    <p className="text-xs text-red-600 dark:text-red-400 mt-1">
                      Reason: {selectedOrder.cancelReason}
                    </p>
                  )}
                </div>

                {/* Dispatch Actions buttons */}
                <div className="flex items-center gap-2 flex-wrap">
                  {canManualAssignRider(selectedOrder) && (
                    <button
                      type="button"
                      onClick={() => setAssignRiderOrder(selectedOrder)}
                      className="flex items-center gap-1 px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-extrabold shadow-xs transition-colors"
                    >
                      <UserCheck className="w-3.5 h-3.5" />
                      <span>Assign rider manually</span>
                    </button>
                  )}
                  {canDiagnoseNoRider(selectedOrder) && (
                    <button
                      type="button"
                      onClick={() => setWhyNoRiderOrder(selectedOrder)}
                      className="flex items-center gap-1 px-3 py-1.5 rounded-xl bg-amber-400 hover:bg-amber-300 text-black text-xs font-extrabold shadow-xs transition-colors"
                    >
                      <HelpCircle className="w-3.5 h-3.5" />
                      <span>Why no rider?</span>
                    </button>
                  )}
                  {selectedOrder.status !== 'Delivered' &&
                    selectedOrder.status !== 'Completed' &&
                    selectedOrder.status !== 'Cancelled' &&
                    selectedOrder.status !== 'Rejected' && (
                      <>
                        {selectedOrder.status !== 'On another delivery' && selectedOrder.riderId && (
                          <button
                            onClick={handleSetOnAnotherDelivery}
                            className="flex items-center gap-1 px-3 py-1.5 rounded-xl bg-indigo-600 text-white text-xs font-bold hover:bg-indigo-700 shadow-xs transition-colors"
                          >
                            <Car className="w-3.5 h-3.5" /> On another delivery
                          </button>
                        )}
                        {selectedOrder.serviceType === 'parcel' ? (
                          (() => {
                            const nextParcelStep = getNextParcelStatus(selectedOrder.status);
                            return nextParcelStep ? (
                              <button
                                onClick={handleAdvanceParcelStep}
                                className="flex items-center gap-1 px-3 py-1.5 rounded-xl bg-emerald-600 text-white text-xs font-bold hover:bg-emerald-700 shadow-xs transition-colors"
                              >
                                <ChevronRight className="w-3.5 h-3.5" /> Next Step: {nextParcelStep}
                              </button>
                            ) : null;
                          })()
                        ) : (
                          <button
                            onClick={handleMarkCompleted}
                            className="flex items-center gap-1 px-3 py-1.5 rounded-xl bg-emerald-600 text-white text-xs font-bold hover:bg-emerald-700 shadow-xs transition-colors"
                          >
                            <CheckCircle2 className="w-3.5 h-3.5" /> Mark Completed
                          </button>
                        )}
                        {!selectedOrder.isPickup && selectedOrder.fulfillmentType !== 'pickup' && (
                          <button
                            onClick={() => setReassignModalOpen(true)}
                            className="flex items-center gap-1 px-3 py-1.5 rounded-xl bg-white/90 text-gray-800 text-xs font-bold hover:bg-white shadow-xs transition-colors border border-gray-300 dark:border-zinc-700"
                          >
                            <RotateCcw className="w-3.5 h-3.5" /> Reassign Driver
                          </button>
                        )}
                      </>
                    )}

                  {/* The admin can cancel any order at any time */}
                  {selectedOrder.status !== 'Cancelled' && (
                    <button
                      onClick={() => {
                        const isWalletPaid =
                          (selectedOrder.paymentMethod || selectedOrder.payment?.method || '').toLowerCase() ===
                          'wallet';
                        setRefundToWallet(isWalletPaid);
                        setCancelModalOpen(true);
                      }}
                      className="flex items-center gap-1 px-3 py-1.5 rounded-xl bg-red-600 text-white text-xs font-bold hover:bg-red-700 shadow-xs transition-colors"
                    >
                      <Ban className="w-3.5 h-3.5" /> Cancel Order
                    </button>
                  )}
                </div>
              </div>

              {/* On-Hold Dispatch Guard Banner */}
              {selectedOrder.onHold && (
                <div className="p-3.5 rounded-2xl bg-amber-50 dark:bg-amber-950/40 border border-amber-300 dark:border-amber-800 flex items-start gap-2.5 text-xs shadow-2xs">
                  <AlertTriangle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
                  <div>
                    <span className="font-extrabold text-amber-950 dark:text-amber-200 block">
                      Order is currently ON HOLD{selectedOrder.holdReason ? ` (${selectedOrder.holdReason})` : ''}
                    </span>
                    <span className="text-[11px] text-amber-800 dark:text-amber-300/90">
                      Dispatch is paused and will not offer this order to riders until the Rider Report is resolved (Cancel or Redispatch).
                      {selectedOrder.holdReportId ? ` Report ID: ${selectedOrder.holdReportId}` : ''}
                    </span>
                  </div>
                </div>
              )}

              {/* Parcel 6-Step Progress Bar & Cash Collection Rule */}
              {selectedOrder.serviceType === 'parcel' &&
                (() => {
                  const cashRule = getParcelCashRuleSummary(selectedOrder);
                  const currentIdx = PARCEL_STATUS_ORDER.indexOf(selectedOrder.status as OrderStatus);
                  const nextStep = getNextParcelStatus(selectedOrder.status);
                  const parcelVehicleLabel = getParcelVehicleLabel(selectedOrder.vehicleType);
                  const isSedan = normalizeParcelVehicle(selectedOrder.vehicleType) === 'sedan';

                  return (
                    <div className="p-4 rounded-2xl bg-purple-50/60 dark:bg-purple-950/20 border border-purple-200 dark:border-purple-900/50 space-y-3 text-xs">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div>
                          <span className="text-[10px] uppercase font-bold tracking-wider text-purple-800 dark:text-purple-300 block">
                            Parcel Step Progression (Forward-Only)
                          </span>
                          <span className="font-bold text-gray-900 dark:text-white">
                            Vehicle: {parcelVehicleLabel}
                            {isSedan ? ' (4- or 8-wheel car)' : ''}
                            {cashRule.feePayer ? ` • Fee Payer: ${cashRule.feePayer === 'sender' ? 'Sender' : 'Recipient'}` : ''}
                          </span>
                        </div>
                        {nextStep && selectedOrder.status !== 'Cancelled' && selectedOrder.status !== 'Rejected' && (
                          <span className="px-2 py-0.5 rounded-md bg-white dark:bg-zinc-900 border border-purple-200 dark:border-purple-800 text-[11px] font-bold text-purple-800 dark:text-purple-200">
                            Next: {nextStep}
                          </span>
                        )}
                      </div>

                      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-1.5">
                        {PARCEL_STATUS_ORDER.map((step, idx) => {
                          const isCompleted = currentIdx > idx || (currentIdx === PARCEL_STATUS_ORDER.length - 1 && idx === currentIdx);
                          const isCurrent = currentIdx === idx;
                          return (
                            <div
                              key={step}
                              className={`p-2 rounded-xl border text-[10px] leading-tight ${
                                isCurrent
                                  ? 'bg-amber-100/80 dark:bg-amber-950/50 border-amber-400 text-amber-950 dark:text-amber-200 font-extrabold'
                                  : isCompleted
                                  ? 'bg-emerald-50 dark:bg-emerald-950/30 border-emerald-300 dark:border-emerald-800 text-emerald-800 dark:text-emerald-300 font-semibold'
                                  : 'bg-white dark:bg-zinc-900 border-gray-200 dark:border-zinc-800 text-gray-500 dark:text-zinc-400'
                              }`}
                            >
                              <div className="font-black text-[9px] opacity-75 mb-0.5">Step {idx + 1}</div>
                              <div>{step}</div>
                            </div>
                          );
                        })}
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 pt-1">
                        <div className="p-2.5 rounded-xl bg-white dark:bg-zinc-900 border border-gray-200 dark:border-zinc-800">
                          <span className="text-[10px] uppercase font-bold text-gray-400 block">Cash to Collect (Total)</span>
                          <span className="font-extrabold text-gray-900 dark:text-white">
                            {cashRule.isCashless ? '₱0.00 (Paid Online / Wallet)' : `₱${cashRule.cashToCollect.toFixed(2)}`}
                          </span>
                        </div>
                        <div className="p-2.5 rounded-xl bg-white dark:bg-zinc-900 border border-gray-200 dark:border-zinc-800">
                          <span className="text-[10px] uppercase font-bold text-gray-400 block">At Pickup (Sender)</span>
                          <span
                            className={`font-bold ${
                              cashRule.expectedStage === 'pickup'
                                ? 'text-amber-700 dark:text-amber-400'
                                : 'text-gray-500 dark:text-zinc-400'
                            }`}
                          >
                            {cashRule.pickupStepLabel}
                          </span>
                        </div>
                        <div className="p-2.5 rounded-xl bg-white dark:bg-zinc-900 border border-gray-200 dark:border-zinc-800">
                          <span className="text-[10px] uppercase font-bold text-gray-400 block">At Drop-off (Recipient)</span>
                          <span
                            className={`font-bold ${
                              cashRule.expectedStage === 'dropoff'
                                ? 'text-amber-700 dark:text-amber-400'
                                : 'text-gray-500 dark:text-zinc-400'
                            }`}
                          >
                            {cashRule.dropoffStepLabel}
                          </span>
                        </div>
                      </div>
                    </div>
                  );
                })()}

              {/* Scheduled Order Pre-Release Notice */}
              {Boolean(selectedOrder.scheduledFor || selectedOrder.fulfillmentType === 'scheduled' || (selectedOrder as any).isScheduled) && (
                <div className="p-3.5 rounded-2xl bg-purple-50 dark:bg-purple-950/30 border border-purple-200 dark:border-purple-800/60 flex items-center justify-between gap-3 text-xs shadow-2xs">
                  <div className="flex items-center gap-2.5">
                    <div className="p-2 rounded-xl bg-purple-600 text-white shrink-0">
                      <Clock className="w-4 h-4" />
                    </div>
                    <div>
                      <span className="font-extrabold text-purple-950 dark:text-purple-200 block">
                        Scheduled Fulfillment: {selectedOrder.scheduledFor ? formatTimestamp(selectedOrder.scheduledFor) : 'Scheduled'}
                      </span>
                      <span className="text-[11px] text-purple-700 dark:text-purple-400">
                        Admin view before release. Release to merchant is governed by platform dispatch lead time. The admin can cancel this order at any time.
                      </span>
                    </div>
                  </div>
                </div>
              )}

              {/* Delivery Option & Dispatch Hold Rules Banner */}
              {selectedOrder.deliveryOption && (
                <div className="p-3.5 rounded-2xl bg-white dark:bg-zinc-850 border border-gray-200 dark:border-zinc-750 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs shadow-2xs">
                  <div className="flex items-center gap-2 flex-wrap">
                    <DeliveryOptionChip option={selectedOrder.deliveryOption} />
                    <span className="font-bold text-gray-800 dark:text-zinc-200">
                      {selectedOrder.deliveryOption.toLowerCase() === 'priority'
                        ? 'Priority Booking: single rider, immediate dispatch (0 hold)'
                        : selectedOrder.deliveryOption.toLowerCase() === 'saver'
                        ? 'Saver: held for exact hold time to pair orders, even if marked Ready'
                        : 'Standard: held up to hold time; ends early if marked Ready'}
                    </span>
                  </div>
                  <HoldCountdown order={selectedOrder} />
                </div>
              )}

              {/* Stakeholders Contact Cards: Customer, Merchant/Service, Driver */}
              <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                {/* Customer */}
                <div className="p-3.5 rounded-xl bg-gray-50 dark:bg-zinc-900 border border-gray-100 dark:border-zinc-800 text-xs space-y-1">
                  <div className="flex items-center gap-1.5 text-gray-400 font-bold uppercase text-[10px]">
                    <User className="w-3.5 h-3.5 text-blue-500" /> Customer
                  </div>
                  <div className="font-bold text-gray-900 dark:text-white truncate">
                    {selectedOrder.customerName}
                  </div>
                  {selectedOrder.customerPhone ? (
                    <a
                      href={`tel:${selectedOrder.customerPhone}`}
                      className="text-amber-600 dark:text-amber-400 font-semibold hover:underline flex items-center gap-1 text-[11px]"
                    >
                      <Phone className="w-3 h-3" /> {selectedOrder.customerPhone}
                    </a>
                  ) : (
                    <div className="text-gray-400 text-[11px]">No phone listed</div>
                  )}
                </div>

                {/* Merchant or Service / Parcel Parties */}
                <div className="p-3.5 rounded-xl bg-gray-50 dark:bg-zinc-900 border border-gray-100 dark:border-zinc-800 text-xs space-y-1">
                  <div className="flex items-center gap-1.5 text-gray-400 font-bold uppercase text-[10px]">
                    <Store className="w-3.5 h-3.5 text-amber-500" />
                    <span>
                      {selectedOrder.serviceType === 'taxi'
                        ? 'Delivio Taxi'
                        : selectedOrder.serviceType === 'parcel'
                        ? 'Parcel Parties'
                        : 'Merchant'}
                    </span>
                  </div>
                  {selectedOrder.serviceType === 'parcel' ? (
                    <div className="space-y-1 text-[11px]">
                      <div className="text-gray-800 dark:text-zinc-200 truncate">
                        <span className="font-bold">Sender:</span>{' '}
                        {selectedOrder.pickup?.name ||
                          selectedOrder.pickup?.contactName ||
                          selectedOrder.pickup?.label ||
                          selectedOrder.customerName ||
                          'Sender'}
                        {(selectedOrder.pickup?.phone || selectedOrder.pickup?.contactPhone) && (
                          <span className="text-gray-500 ml-1">
                            ({selectedOrder.pickup?.phone || selectedOrder.pickup?.contactPhone})
                          </span>
                        )}
                      </div>
                      <div className="text-gray-800 dark:text-zinc-200 truncate">
                        <span className="font-bold">Recipient:</span>{' '}
                        {selectedOrder.dropoff?.name ||
                          selectedOrder.dropoff?.contactName ||
                          selectedOrder.parcel?.recipientName ||
                          'Recipient'}
                        {(selectedOrder.dropoff?.phone ||
                          selectedOrder.dropoff?.contactPhone ||
                          selectedOrder.parcel?.recipientPhone) && (
                          <span className="text-gray-500 ml-1">
                            (
                            {selectedOrder.dropoff?.phone ||
                              selectedOrder.dropoff?.contactPhone ||
                              selectedOrder.parcel?.recipientPhone}
                            )
                          </span>
                        )}
                      </div>
                    </div>
                  ) : (
                    <>
                      <div className="font-bold text-gray-900 dark:text-white truncate">
                        {selectedOrder.serviceType === 'taxi'
                          ? 'Passenger Ride-Hailing'
                          : resolveOrderMerchantDisplay(selectedOrder, merchantsById, true) || 'Direct Service'}
                      </div>
                      {selectedOrder.merchantPhone ? (
                        <a
                          href={`tel:${selectedOrder.merchantPhone}`}
                          className="text-amber-600 dark:text-amber-400 font-semibold hover:underline flex items-center gap-1 text-[11px]"
                        >
                          <Phone className="w-3 h-3" /> {selectedOrder.merchantPhone}
                        </a>
                      ) : (
                        <div className="text-gray-400 text-[11px]">
                          {selectedOrder.serviceType === 'taxi' ? 'Point-to-point transit' : 'No phone listed'}
                        </div>
                      )}
                    </>
                  )}
                </div>

                {/* Driver & Vehicle */}
                <div className="p-3.5 rounded-xl bg-gray-50 dark:bg-zinc-900 border border-gray-100 dark:border-zinc-800 text-xs space-y-1">
                  <div className="flex items-center gap-1.5 text-gray-400 font-bold uppercase text-[10px]">
                    <Car className="w-3.5 h-3.5 text-emerald-500" /> Assigned Driver
                  </div>
                  {selectedOrder.isPickup || selectedOrder.fulfillmentType === 'pickup' ? (
                    <div>
                      <div className="font-bold text-gray-900 dark:text-white">Store Pick Up</div>
                      <div className="text-gray-400 text-[11px]">No driver needed (Customer pickup)</div>
                    </div>
                  ) : (
                    <>
                      <div className="font-bold text-gray-900 dark:text-white truncate">
                        {selectedOrder.riderName || 'Unassigned'}
                      </div>
                      {selectedOrder.riderPhone ? (
                        <a
                          href={`tel:${selectedOrder.riderPhone}`}
                          className="text-amber-600 dark:text-amber-400 font-semibold hover:underline flex items-center gap-1 text-[11px]"
                        >
                          <Phone className="w-3 h-3" /> {selectedOrder.riderPhone}
                        </a>
                      ) : (
                        <div className="space-y-1">
                          <div className="text-amber-600 text-[11px]">Searching for driver...</div>
                          <div className="flex items-center gap-1.5 flex-wrap">
                            {canManualAssignRider(selectedOrder) && (
                              <button
                                type="button"
                                onClick={() => setAssignRiderOrder(selectedOrder)}
                                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-bold bg-emerald-100 text-emerald-900 dark:bg-emerald-950/70 dark:text-emerald-300 border border-emerald-300 dark:border-emerald-700 hover:bg-emerald-200"
                              >
                                <UserCheck className="w-3 h-3" />
                                <span>Assign rider manually</span>
                              </button>
                            )}
                            {canDiagnoseNoRider(selectedOrder) && (
                              <button
                                type="button"
                                onClick={() => setWhyNoRiderOrder(selectedOrder)}
                                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-bold bg-amber-100 text-amber-900 dark:bg-amber-950/70 dark:text-amber-300 border border-amber-300 dark:border-amber-700 hover:bg-amber-200"
                              >
                                <HelpCircle className="w-3 h-3" />
                                <span>Why no rider?</span>
                              </button>
                            )}
                          </div>
                        </div>
                      )}
                      {(selectedOrder.riderVehicle || selectedOrder.vehicleType) && (
                        <div className="text-[10px] text-gray-500 dark:text-zinc-400 pt-0.5">
                          Vehicle:{' '}
                          <strong className="text-gray-800 dark:text-zinc-200">
                            {selectedOrder.serviceType === 'parcel'
                              ? getParcelVehicleLabel(
                                  selectedOrder.vehicleType || selectedOrder.riderVehicle?.vehicleType
                                )
                              : VEHICLE_LABELS[
                                  (selectedOrder.vehicleType ||
                                    selectedOrder.riderVehicle?.vehicleType) as VehicleType
                                ] || 'Motorcycle'}
                          </strong>
                          {selectedOrder.riderVehicle?.plate && ` • ${selectedOrder.riderVehicle.plate}`}
                        </div>
                      )}
                    </>
                  )}
                </div>
              </div>

              {/* Route Map (Pickup = Green 1, Drop-off / Next Stops = Red 2, 3, 4...) */}
              <div>
                <label className="block text-xs font-bold uppercase tracking-wider text-gray-500 dark:text-zinc-400 mb-2">
                  Trip Route Map
                </label>
                <div
                  ref={miniMapContainerRef}
                  className="h-60 w-full rounded-2xl border border-gray-200 dark:border-zinc-800 overflow-hidden shadow-xs"
                />

                {/* Route stops list */}
                <div className="mt-3 space-y-2">
                  {/* Stop 1: Pickup / Sender */}
                  <div className="p-3 rounded-xl bg-gray-50 dark:bg-zinc-900 flex items-start gap-3 border border-gray-200/60 dark:border-zinc-800">
                    <div className="w-6 h-6 rounded-full bg-emerald-600 text-white font-black text-xs flex items-center justify-center shrink-0 mt-0.5 shadow-xs">
                      1
                    </div>
                    <div className="flex-1 text-xs space-y-0.5">
                      <div className="flex items-center justify-between gap-2 flex-wrap">
                        <span className="text-[10px] uppercase font-bold text-emerald-600">
                          {selectedOrder.serviceType === 'parcel' ? 'Sender (Pickup)' : 'Pickup Location'}
                        </span>
                        {selectedOrder.serviceType === 'parcel' && (
                          <span className="text-[10px] font-bold px-2 py-0.5 rounded bg-white dark:bg-zinc-800 border border-gray-200 dark:border-zinc-700 text-gray-700 dark:text-zinc-200">
                            {getParcelCashRuleSummary(selectedOrder).pickupStepLabel}
                          </span>
                        )}
                      </div>
                      {selectedOrder.serviceType === 'parcel' && (
                        <p className="text-gray-800 dark:text-zinc-200 font-bold">
                          {selectedOrder.pickup?.name ||
                            selectedOrder.pickup?.contactName ||
                            selectedOrder.pickup?.label ||
                            selectedOrder.customerName ||
                            'Sender'}
                          {(selectedOrder.pickup?.phone || selectedOrder.pickup?.contactPhone) && (
                            <span className="ml-1.5 font-mono text-[11px] font-normal text-gray-500">
                              • {selectedOrder.pickup?.phone || selectedOrder.pickup?.contactPhone}
                            </span>
                          )}
                        </p>
                      )}
                      <p className="text-gray-900 dark:text-white font-medium">
                        {selectedOrder.pickup?.address || 'Pickup Point'}
                      </p>
                      {selectedOrder.pickup?.note && (
                        <p className="text-[11px] text-gray-500 dark:text-zinc-400 italic">
                          Note: {selectedOrder.pickup.note}
                        </p>
                      )}
                    </div>
                  </div>

                  {/* Stop 2: Dropoff (or multi-stop) */}
                  {selectedOrder.stops && selectedOrder.stops.length > 0 ? (
                    selectedOrder.stops.map((st, idx) => (
                      <div
                        key={idx}
                        className="p-3 rounded-xl bg-gray-50 dark:bg-zinc-900 flex items-start gap-3 border border-gray-200/60 dark:border-zinc-800"
                      >
                        <div className="w-6 h-6 rounded-full bg-red-600 text-white font-black text-xs flex items-center justify-center shrink-0 mt-0.5 shadow-xs">
                          {idx + 2}
                        </div>
                        <div className="flex-1 text-xs">
                          <span className="text-[10px] uppercase font-bold text-red-600 block">
                            {idx === selectedOrder.stops!.length - 1 ? 'Final Destination' : `Stop ${idx + 2}`}
                          </span>
                          <p className="text-gray-900 dark:text-white font-medium">
                            {st.address || `Stop ${idx + 2}`}
                          </p>
                        </div>
                      </div>
                    ))
                  ) : (
                    <div className="p-3 rounded-xl bg-gray-50 dark:bg-zinc-900 flex items-start gap-3 border border-gray-200/60 dark:border-zinc-800">
                      <div className="w-6 h-6 rounded-full bg-red-600 text-white font-black text-xs flex items-center justify-center shrink-0 mt-0.5 shadow-xs">
                        2
                      </div>
                      <div className="flex-1 text-xs space-y-0.5">
                        <div className="flex items-center justify-between gap-2 flex-wrap">
                          <span className="text-[10px] uppercase font-bold text-red-600">
                            {selectedOrder.serviceType === 'parcel'
                              ? 'Recipient (Drop-off)'
                              : 'Drop-Off Destination'}
                          </span>
                          {selectedOrder.serviceType === 'parcel' && (
                            <span className="text-[10px] font-bold px-2 py-0.5 rounded bg-white dark:bg-zinc-800 border border-gray-200 dark:border-zinc-700 text-gray-700 dark:text-zinc-200">
                              {getParcelCashRuleSummary(selectedOrder).dropoffStepLabel}
                            </span>
                          )}
                        </div>
                        {selectedOrder.serviceType === 'parcel' && (
                          <p className="text-gray-800 dark:text-zinc-200 font-bold">
                            {selectedOrder.dropoff?.name ||
                              selectedOrder.dropoff?.contactName ||
                              selectedOrder.parcel?.recipientName ||
                              'Recipient'}
                            {(selectedOrder.dropoff?.phone ||
                              selectedOrder.dropoff?.contactPhone ||
                              selectedOrder.parcel?.recipientPhone) && (
                              <span className="ml-1.5 font-mono text-[11px] font-normal text-gray-500">
                                •{' '}
                                {selectedOrder.dropoff?.phone ||
                                  selectedOrder.dropoff?.contactPhone ||
                                  selectedOrder.parcel?.recipientPhone}
                              </span>
                            )}
                          </p>
                        )}
                        <p className="text-gray-900 dark:text-white font-medium">
                          {selectedOrder.dropoff?.address || 'Customer destination'}
                        </p>
                        {selectedOrder.dropoff?.note && (
                          <p className="text-[11px] text-gray-500 dark:text-zinc-400 italic">
                            Note: {selectedOrder.dropoff.note}
                          </p>
                        )}
                      </div>
                    </div>
                  )}
                </div>
              </div>

              {/* Order Modified by Merchant Comparison */}
              <OrderMerchantEditComparison order={selectedOrder} />

              {/* Items / Goods / Specifications */}
              {selectedOrder.serviceType !== 'taxi' && (
                <div>
                  <label className="block text-xs font-bold uppercase tracking-wider text-gray-500 dark:text-zinc-400 mb-2">
                    Order Items & Goods
                  </label>
                  <div className="border border-gray-200 dark:border-zinc-800 rounded-xl overflow-hidden divide-y divide-gray-100 dark:divide-zinc-800">
                    {(selectedOrder.items || []).map((it, idx) => {
                      const unitPrice = Number(it.unitPrice ?? it.price ?? 0);
                      const regularUnitPrice = Number(it.regularUnitPrice ?? 0);
                      const hasVariantDiscount =
                        Number.isFinite(regularUnitPrice) && regularUnitPrice > unitPrice && unitPrice > 0;
                      const qty = Number(it.qty || 1);

                      return (
                        <div
                          key={idx}
                          className="p-3 flex items-start justify-between text-xs bg-white dark:bg-zinc-900"
                        >
                          <div className="flex items-start gap-2.5 flex-1 pr-3 min-w-0">
                            {it.variantImageUrl && (
                              <img
                                src={it.variantImageUrl}
                                alt={it.variantLabel || it.name}
                                referrerPolicy="no-referrer"
                                className="w-9 h-9 rounded-lg object-cover border border-gray-200 dark:border-zinc-700 shrink-0 mt-0.5"
                              />
                            )}
                            <div className="min-w-0 flex-1">
                              <span className="font-bold text-gray-900 dark:text-white block">
                                {qty}x {it.name}
                              </span>
                              {it.variantLabel && (
                                <p className="text-[11px] font-medium text-gray-500 dark:text-zinc-400 mt-0.5">
                                  {it.variantLabel}
                                </p>
                              )}
                              {it.notes && (
                                <p className="text-[11px] text-gray-400 italic mt-0.5">Note: {it.notes}</p>
                              )}
                              <OrderItemSelectionsView item={it} />
                            </div>
                          </div>
                          <div className="text-right shrink-0 tabular-nums">
                            <span className="font-bold text-gray-900 dark:text-white block">
                              ₱{(unitPrice * qty).toFixed(2)}
                            </span>
                            {hasVariantDiscount && (
                              <span className="text-[10px] text-gray-400 line-through block">
                                ₱{(regularUnitPrice * qty).toFixed(2)}
                              </span>
                            )}
                            {qty > 1 && (
                              <span className="text-[10px] text-gray-400 block">
                                @ ₱{unitPrice.toFixed(2)}
                              </span>
                            )}
                          </div>
                        </div>
                      );
                    })}

                    {/* Parcel Details */}
                    {(selectedOrder.parcel || selectedOrder.serviceType === 'parcel') && (
                      <div className="p-3.5 bg-purple-50/50 dark:bg-purple-950/20 text-xs space-y-2">
                        <div className="flex items-center justify-between gap-2 flex-wrap">
                          <span className="font-bold text-purple-900 dark:text-purple-300">
                            Parcel Specifications
                          </span>
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <span className="px-2 py-0.5 rounded bg-blue-100 dark:bg-blue-950 text-blue-800 dark:text-blue-300 font-bold text-[10px]">
                              Vehicle: {getParcelVehicleLabel(selectedOrder.vehicleType)}
                              {normalizeParcelVehicle(selectedOrder.vehicleType) === 'sedan'
                                ? ' (4- or 8-wheel car)'
                                : ''}
                            </span>
                            {selectedOrder.parcel?.fragile && (
                              <span className="px-2 py-0.5 rounded bg-red-100 dark:bg-red-950 text-red-800 dark:text-red-300 font-bold text-[10px]">
                                Fragile
                              </span>
                            )}
                          </div>
                        </div>

                        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-[11px]">
                          <div>
                            <span className="text-gray-500 dark:text-zinc-400 block text-[10px]">Size</span>
                            <span className="font-semibold text-gray-900 dark:text-white">
                              {selectedOrder.parcel?.size || '—'}
                            </span>
                          </div>
                          <div>
                            <span className="text-gray-500 dark:text-zinc-400 block text-[10px]">Weight</span>
                            <span className="font-semibold text-gray-900 dark:text-white">
                              {selectedOrder.parcel?.weightKg !== undefined
                                ? `${selectedOrder.parcel.weightKg} kg`
                                : '—'}
                            </span>
                          </div>
                          <div>
                            <span className="text-gray-500 dark:text-zinc-400 block text-[10px]">
                              Delivery Fee Payer
                            </span>
                            <span className="font-semibold text-gray-900 dark:text-white capitalize">
                              {getParcelFeePayer(selectedOrder) || '—'}
                            </span>
                          </div>
                          <div>
                            <span className="text-gray-500 dark:text-zinc-400 block text-[10px]">
                              Description / Item
                            </span>
                            <span className="font-semibold text-gray-900 dark:text-white">
                              {selectedOrder.parcel?.description ||
                                selectedOrder.parcel?.itemType ||
                                'Package'}
                            </span>
                          </div>
                        </div>

                        {selectedOrder.parcel?.notes && (
                          <p className="text-purple-700 dark:text-purple-400 italic text-[11px]">
                            Notes: {selectedOrder.parcel.notes}
                          </p>
                        )}
                      </div>
                    )}

                    {/* Pabili Details */}
                    {selectedOrder.pabili && (
                      <div className="p-3 bg-pink-50/50 dark:bg-pink-950/20 text-xs space-y-1">
                        <div className="font-bold text-pink-900 dark:text-pink-300">
                          Pabili Shopping List:
                        </div>
                        <p className="text-pink-800 dark:text-pink-400">
                          Store: {selectedOrder.pabili.storeName || 'Any store'} • Estimated Budget: ₱
                          {selectedOrder.pabili.estimatedCost || 0}
                        </p>
                        <p className="text-pink-700 dark:text-pink-400 whitespace-pre-wrap">
                          {selectedOrder.pabili.shoppingList}
                        </p>
                      </div>
                    )}
                  </div>
                </div>
              )}

              {/* Financials & Payment Breakdown */}
              <div className="p-4 rounded-2xl bg-gray-50 dark:bg-zinc-900 border border-gray-200 dark:border-zinc-800 space-y-2 text-xs">
                {selectedOrder.serviceType !== 'taxi' && (
                  <div className="flex justify-between text-gray-500">
                    <span>Subtotal Goods</span>
                    <span>₱{Number(selectedOrder.fees?.subtotal || 0).toFixed(2)}</span>
                  </div>
                )}
                <div className="flex justify-between text-gray-500">
                  <span>{selectedOrder.serviceType === 'taxi' ? 'Ride Distance Fare' : 'Delivery Fee'}</span>
                  <span>₱{Number(selectedOrder.fees?.deliveryFee || 0).toFixed(2)}</span>
                </div>
                <div className="flex justify-between text-gray-500">
                  <span>Platform Service Fee</span>
                  <span>₱{Number(selectedOrder.fees?.serviceFee || 0).toFixed(2)}</span>
                </div>
                {Number(selectedOrder.fees?.discount || 0) > 0 && (
                  <div className="flex justify-between text-emerald-600 font-semibold">
                    <span>Voucher Discount</span>
                    <span>-₱{Number(selectedOrder.fees?.discount).toFixed(2)}</span>
                  </div>
                )}
                {Number(selectedOrder.fees?.tip || 0) > 0 && (
                  <div className="flex justify-between text-emerald-600 font-semibold">
                    <span>Driver Tip (Direct to Driver)</span>
                    <span>+₱{Number(selectedOrder.fees?.tip).toFixed(2)}</span>
                  </div>
                )}
                {Number(selectedOrder.lateTip || selectedOrder.fees?.lateTip || 0) > 0 && (
                  <div className="flex justify-between text-amber-600 font-semibold">
                    <span>Late Tip (Post-Delivery Tip)</span>
                    <span>+₱{Number(selectedOrder.lateTip || selectedOrder.fees?.lateTip).toFixed(2)}</span>
                  </div>
                )}
                <div className="pt-2 border-t border-gray-200 dark:border-zinc-800 flex justify-between text-base font-black text-gray-900 dark:text-white">
                  <span>Total Due</span>
                  <span className="text-amber-600">
                    ₱{Number(selectedOrder.fees?.total || 0).toFixed(2)}
                  </span>
                </div>
                <div className="pt-2 border-t border-gray-200 dark:border-zinc-800 space-y-1.5 text-xs">
                  <div className="flex items-center justify-between">
                    <span className="text-gray-500">Payment Method:</span>
                    <span className="font-bold uppercase text-gray-800 dark:text-zinc-200 flex items-center gap-1.5">
                      {selectedOrder.paymentMethod || 'COD'}
                      {selectedOrder.paymentProvider && (
                        <span className="text-[10px] lowercase text-gray-400 font-normal">
                          ({selectedOrder.paymentProvider})
                        </span>
                      )}
                    </span>
                  </div>

                  <div className="flex items-center justify-between">
                    <span className="text-gray-500">Payment Status:</span>
                    <span
                      className={`font-bold px-2 py-0.5 rounded text-[10px] uppercase ${
                        selectedOrder.walletRefunded
                          ? 'bg-blue-100 text-blue-800 dark:bg-blue-950 dark:text-blue-300'
                          : selectedOrder.paymentStatus === 'Paid' ||
                            ((selectedOrder.paymentMethod || '').toLowerCase() === 'wallet' &&
                              !selectedOrder.walletRefunded)
                          ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300'
                          : 'bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300'
                      }`}
                    >
                      {selectedOrder.walletRefunded
                        ? 'Refunded'
                        : selectedOrder.paymentStatus ||
                          ((selectedOrder.paymentMethod || '').toLowerCase() === 'wallet'
                            ? 'Paid'
                            : 'Pending')}
                    </span>
                  </div>

                  {(selectedOrder.cashToCollect !== undefined ||
                    selectedOrder.codAmount !== undefined) && (
                    <div className="flex items-center justify-between">
                      <span className="text-gray-500">Cash to Collect:</span>
                      <span className="font-extrabold text-amber-600">
                        ₱{Number(selectedOrder.cashToCollect ?? selectedOrder.codAmount ?? 0).toFixed(2)}
                      </span>
                    </div>
                  )}

                  {selectedOrder.serviceType === 'parcel' && (
                    <div className="flex items-center justify-between">
                      <span className="text-gray-500">Delivery Fee Payer:</span>
                      <span className="font-bold capitalize text-gray-800 dark:text-zinc-200">
                        {getParcelFeePayer(selectedOrder) || '—'}
                      </span>
                    </div>
                  )}

                  {(() => {
                    const cashCollectedAmount = getOrderCashCollectedAmount(selectedOrder);
                    return (
                      <div className="flex items-center justify-between">
                        <span className="text-gray-500">COD / Cash Collected:</span>
                        <span
                          className={`font-bold text-xs ${
                            cashCollectedAmount > 0
                              ? 'text-emerald-600 dark:text-emerald-400'
                              : 'text-gray-400'
                          }`}
                        >
                          ₱{cashCollectedAmount.toFixed(2)}
                          {selectedOrder.cashCollectedStage
                            ? ` (at ${selectedOrder.cashCollectedStage})`
                            : ''}
                        </span>
                      </div>
                    );
                  })()}

                  <div className="flex items-center justify-between">
                    <span className="text-gray-500">Wallet Refunded:</span>
                    <span
                      className={`font-bold px-2 py-0.5 rounded text-[10px] uppercase ${
                        selectedOrder.walletRefunded
                          ? 'bg-blue-100 text-blue-800 dark:bg-blue-950 dark:text-blue-300'
                          : 'bg-gray-100 text-gray-600 dark:bg-zinc-800 dark:text-zinc-400'
                      }`}
                    >
                      {selectedOrder.walletRefunded ? 'Yes (Refunded)' : 'No'}
                    </span>
                  </div>
                </div>
              </div>

              {/* Schema 2 Pricing Snapshot & Rates Version */}
              {selectedOrder.pricing && (
                <div className="p-4 rounded-2xl bg-slate-50 dark:bg-zinc-900 border border-slate-200 dark:border-zinc-800 space-y-2 text-xs">
                  <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-slate-200 dark:border-zinc-800">
                    <span className="font-extrabold text-gray-900 dark:text-white uppercase tracking-wider text-[11px]">
                      Pricing Snapshot
                    </span>
                    <div className="flex items-center gap-1.5">
                      <span className="px-2 py-0.5 rounded-full bg-indigo-100 dark:bg-indigo-950 text-indigo-800 dark:text-indigo-300 text-[10px] font-bold">
                        Rates v{selectedOrder.pricing.ratesVersion ?? 0}
                      </span>
                      <span className="px-2 py-0.5 rounded-full bg-gray-200 dark:bg-zinc-800 text-gray-700 dark:text-zinc-300 text-[10px] font-bold">
                        Schema {selectedOrder.pricing.schema ?? 2}
                      </span>
                    </div>
                  </div>
                  <div className="grid grid-cols-2 gap-x-4 gap-y-1.5 text-gray-600 dark:text-zinc-300">
                    <div className="flex justify-between">
                      <span className="text-gray-500">Service key:</span>
                      <span className="font-mono font-bold text-gray-900 dark:text-white">
                        {selectedOrder.pricing.serviceKey || selectedOrder.serviceType}
                      </span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-gray-500">Vehicle:</span>
                      <span className="font-bold text-gray-900 dark:text-white">
                        {selectedOrder.pricing.vehicle || '—'}
                      </span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-gray-500">Fee payer:</span>
                      <span className="font-bold capitalize text-gray-900 dark:text-white">
                        {selectedOrder.pricing.payer || 'customer'}
                      </span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-gray-500">Merchant comm.:</span>
                      <span className="font-bold text-amber-600">
                        {selectedOrder.pricing.merchantCommissionRate ?? 0}%
                      </span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-gray-500">Items subtotal:</span>
                      <span className="font-semibold">
                        ₱{Number(selectedOrder.pricing.itemsSubtotal || 0).toFixed(2)}
                      </span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-gray-500">Delivery fee:</span>
                      <span className="font-semibold">
                        ₱{Number(selectedOrder.pricing.deliveryFee || 0).toFixed(2)}
                      </span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-gray-500">Service fee:</span>
                      <span className="font-semibold">
                        ₱{Number(selectedOrder.pricing.serviceFee || 0).toFixed(2)}
                      </span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-gray-500">VAT:</span>
                      <span className="font-semibold">
                        ₱{Number(selectedOrder.pricing.vat || 0).toFixed(2)}
                      </span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-gray-500">Tip:</span>
                      <span className="font-semibold">
                        ₱{Number(selectedOrder.pricing.tip || 0).toFixed(2)}
                      </span>
                    </div>
                    <div className="flex justify-between font-extrabold text-gray-900 dark:text-white">
                      <span>Snapshot total:</span>
                      <span>₱{Number(selectedOrder.pricing.total || 0).toFixed(2)}</span>
                    </div>
                  </div>
                </div>
              )}

              {/* Rider Pay Breakdown / Rider Quote (Pickup fee, Delivery fee, Commission, Tips) */}
              <RiderPayBreakdownCard order={selectedOrder} />

              {/* Timeline from statusHistory */}
              <div>
                <label className="block text-xs font-bold uppercase tracking-wider text-gray-500 dark:text-zinc-400 mb-2">
                  Full Order Timeline
                </label>
                <div className="space-y-3 relative pl-4 border-l-2 border-amber-300 dark:border-zinc-800 ml-2">
                  {(selectedOrder.statusHistory || []).map((sh, idx) => (
                    <div key={idx} className="relative">
                      <div
                        className={`absolute -left-[21px] top-1 w-2.5 h-2.5 rounded-full border border-white ${
                          sh.status === 'On another delivery'
                            ? 'bg-indigo-600 ring-2 ring-indigo-300'
                            : sh.status === 'Delivered' || sh.status === 'Completed'
                            ? 'bg-emerald-500'
                            : sh.status === 'Cancelled'
                            ? 'bg-red-500'
                            : 'bg-amber-500'
                        }`}
                      />
                      <div className="flex items-center gap-2">
                        <span className="text-xs font-bold text-gray-900 dark:text-white">
                          {sh.status}
                        </span>
                        {sh.status === 'On another delivery' && (
                          <span className="px-2 py-0.2 rounded-full text-[10px] font-bold bg-indigo-100 text-indigo-800 dark:bg-indigo-950 dark:text-indigo-300 border border-indigo-200">
                            Multi-Drop In Flight
                          </span>
                        )}
                      </div>
                      <div className="text-[11px] text-gray-400">{formatTimestamp(sh.at)}</div>
                      {sh.note && (
                        <p className="text-[11px] text-gray-600 dark:text-zinc-300 mt-0.5">
                          {sh.note}
                        </p>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  )}

      {/* Cancel Order Confirmation Modal */}
      {cancelModalOpen && selectedOrder && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-xs">
          <div className="w-full max-w-md bg-white dark:bg-zinc-900 border border-gray-200 dark:border-zinc-800 rounded-2xl p-6 shadow-2xl">
            <div className="flex items-center gap-3 mb-4">
              <div className="p-2.5 rounded-xl bg-red-100 text-red-600 dark:bg-red-950 dark:text-red-400">
                <Ban className="w-5 h-5" />
              </div>
              <h3 className="font-bold text-lg text-gray-900 dark:text-white">
                Cancel Order #{selectedOrder.orderNumber}
              </h3>
            </div>

            <div className="space-y-4">
              <div>
                <label className="block text-xs font-semibold uppercase text-gray-600 dark:text-zinc-400 mb-1">
                  Responsible Party (Fault) <span className="text-red-500">*</span>
                </label>
                <select
                  value={cancelFault}
                  onChange={(e) => setCancelFault(e.target.value as any)}
                  className="w-full px-3.5 py-2.5 rounded-xl border border-gray-300 dark:border-zinc-700 bg-white dark:bg-zinc-800 text-xs text-gray-900 dark:text-white font-medium"
                >
                  <option value="customer">Customer Fault</option>
                  <option value="merchant">Merchant Fault (Out of stock, closed)</option>
                  <option value="rider">Driver Fault (Vehicle breakdown, unresponsive)</option>
                  <option value="platform">Platform System Error</option>
                </select>
              </div>

              <div>
                <label className="block text-xs font-semibold uppercase text-gray-600 dark:text-zinc-400 mb-1">
                  Cancellation Reason Preset
                </label>
                <select
                  value={cancelReasonPicker}
                  onChange={(e) => setCancelReasonPicker(e.target.value)}
                  className="w-full px-3.5 py-2.5 rounded-xl border border-gray-300 dark:border-zinc-700 bg-white dark:bg-zinc-800 text-xs text-gray-900 dark:text-white font-medium"
                >
                  <option value="Customer requested cancellation">Customer requested cancellation</option>
                  <option value="Merchant unable to fulfill items">Merchant unable to fulfill items</option>
                  <option value="No drivers available in delivery zone">No drivers available in area</option>
                  <option value="Customer unreachable at address">Customer unreachable at address</option>
                  <option value="Suspected fraudulent order">Suspected fraudulent order</option>
                  <option value="Other">Other / Custom Reason</option>
                </select>
              </div>

              <div>
                <label className="block text-xs font-semibold uppercase text-gray-600 dark:text-zinc-400 mb-1">
                  Additional Internal Note
                </label>
                <textarea
                  rows={2}
                  value={cancelNote}
                  onChange={(e) => setCancelNote(e.target.value)}
                  placeholder="Provide supporting details for customer support records..."
                  className="w-full px-3.5 py-2 text-xs rounded-xl border border-gray-300 dark:border-zinc-700 bg-white dark:bg-zinc-800 text-gray-900 dark:text-white"
                />
              </div>

              {/* Wallet Refund Checkbox (for wallet-paid orders) */}
              {(selectedOrder.paymentMethod || selectedOrder.payment?.method || '').toLowerCase() ===
                'wallet' && (
                <div className="p-3.5 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-300 dark:border-amber-800">
                  <label className="flex items-start gap-2.5 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={refundToWallet}
                      onChange={(e) => setRefundToWallet(e.target.checked)}
                      disabled={selectedOrder.walletRefunded}
                      className="mt-0.5 rounded border-gray-300 text-amber-500 focus:ring-amber-400"
                    />
                    <div>
                      <span className="font-bold text-xs text-amber-900 dark:text-amber-200 block">
                        Refund to customer's wallet
                      </span>
                      <span className="text-[11px] text-amber-800/80 dark:text-amber-300/80">
                        {selectedOrder.walletRefunded
                          ? 'This order has already been refunded to the customer wallet.'
                          : `Automatically refund ₱${Number(
                              selectedOrder.fees?.total || 0
                            ).toFixed(2)} back to customer's Delivio Wallet.`}
                      </span>
                    </div>
                  </label>
                </div>
              )}

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setCancelModalOpen(false)}
                  disabled={cancelling}
                  className="px-4 py-2 text-xs font-bold text-gray-600 dark:text-zinc-400 hover:bg-gray-100 rounded-xl"
                >
                  Keep Order Active
                </button>
                <button
                  type="button"
                  onClick={handleCancelOrder}
                  disabled={cancelling}
                  className="px-5 py-2 text-xs font-bold rounded-xl bg-red-600 hover:bg-red-700 text-white flex items-center gap-2"
                >
                  {cancelling && <Loader2 className="w-4 h-4 animate-spin" />}
                  Confirm Cancellation
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Reassign Driver Modal */}
      {reassignModalOpen && selectedOrder && (
        <ConfirmationModal
          isOpen={reassignModalOpen}
          onClose={() => setReassignModalOpen(false)}
          onConfirm={handleReassignDriver}
          title={`Reassign Driver for #${selectedOrder.orderNumber}`}
          message={`This will clear ${selectedOrder.riderName || 'the assigned driver'} and vehicle details from this order and return it to 'Placed Order' for dispatch.`}
          confirmLabel="Unassign & Dispatch Again"
          reasonRequired={true}
          reasonPlaceholder="Specify reason for driver reassignment (e.g., driver idle, vehicle breakdown, wrong route)..."
          isDestructive={false}
        />
      )}

      {/* Export Orders Date Filter Modal */}
      {exportModalOpen && (
        <ExportDateModal
          isOpen={exportModalOpen}
          onClose={() => setExportModalOpen(false)}
          title="Export Orders to CSV"
          description="Filter orders by placement date or leave blank to export all matching records."
          totalRecords={filteredOrders.length}
          onExport={handleExportCsvWithDateFilter}
        />
      )}

      {/* Why No Rider Diagnostic Modal */}
      {whyNoRiderOrder && (
        <WhyNoRiderModal
          isOpen={Boolean(whyNoRiderOrder)}
          onClose={() => setWhyNoRiderOrder(null)}
          order={whyNoRiderOrder}
          merchantsById={merchantsById}
          cities={cities}
        />
      )}

      {/* Assign Rider Manually Modal */}
      {assignRiderOrder && (
        <AssignRiderModal
          isOpen={Boolean(assignRiderOrder)}
          onClose={() => setAssignRiderOrder(null)}
          order={assignRiderOrder}
          merchantsById={merchantsById}
          cities={cities}
          onAssigned={(updatedFields) => {
            setSelectedOrder((prev) =>
              prev && prev.id === assignRiderOrder.id ? { ...prev, ...updatedFields } : prev
            );
          }}
        />
      )}
    </div>
  );
};
