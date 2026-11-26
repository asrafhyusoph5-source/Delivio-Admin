import React, { useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  db,
  collection,
  doc,
  getDoc,
  getDocs,
  setDoc,
  updateDoc,
  onSnapshot,
  query,
  where,
  writeBatch
} from '../firebase';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import { logAuditEvent } from '../utils/audit';
import { formatTimestamp, nowTs, dateToTs, parseDate } from '../utils/date';
import { DEFAULT_LOAN_RULES, LOAN_TERM_OPTIONS } from '../constants';
import type {
  LoanApplication,
  LoanOffer,
  LoanRecord,
  LoanRecordStatus,
  LoanRulesSettings,
  Order,
  UserProfile
} from '../types';
import {
  Landmark,
  Users,
  FileText,
  Wallet,
  Settings as SettingsIcon,
  Search,
  RefreshCw,
  CheckCircle2,
  XCircle,
  Clock,
  AlertTriangle,
  Calendar,
  X,
  Plus,
  Loader2,
  ShieldAlert,
  Info,
  Check,
  Ban,
  Save,
  Eye
} from 'lucide-react';

type LoansTab = 'eligible' | 'applications' | 'active' | 'settings';
type PeriodPreset = 'today' | '7d' | 'month' | '3m' | 'year' | 'custom';
type QualificationFilter = 'all' | 'qualified' | 'offered' | 'not_qualified';

const toLocalYmd = (date: Date): string => {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
};

const parseLocalYmd = (ymd: string, endOfDay = false): Date | null => {
  if (!ymd || !/^\d{4}-\d{2}-\d{2}$/.test(ymd)) return null;
  const [y, m, d] = ymd.split('-').map(Number);
  if (endOfDay) {
    return new Date(y, m - 1, d, 23, 59, 59, 999);
  }
  return new Date(y, m - 1, d, 0, 0, 0, 0);
};

const addDaysLocal = (base: Date, days: number): Date => {
  return new Date(base.getFullYear(), base.getMonth(), base.getDate() + days, 0, 0, 0, 0);
};

const addMonthsLocal = (base: Date, months: number): Date => {
  return new Date(base.getFullYear(), base.getMonth() + months, base.getDate(), 23, 59, 59, 0);
};

const getPresetDates = (preset: Exclude<PeriodPreset, 'custom'>): { from: string; to: string } => {
  const now = new Date();
  const todayEnd = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  let start = todayEnd;

  if (preset === 'today') {
    start = todayEnd;
  } else if (preset === '7d') {
    start = addDaysLocal(todayEnd, -6);
  } else if (preset === 'month') {
    start = new Date(now.getFullYear(), now.getMonth(), 1);
  } else if (preset === '3m') {
    start = new Date(now.getFullYear(), now.getMonth() - 2, 1);
  } else if (preset === 'year') {
    start = new Date(now.getFullYear(), 0, 1);
  }

  return {
    from: toLocalYmd(start),
    to: toLocalYmd(todayEnd)
  };
};

const formatCurrency = (val: number): string =>
  `₱${Number(val || 0).toLocaleString('en-PH', {
    minimumFractionDigits: 0,
    maximumFractionDigits: 2
  })}`;

const formatShortDate = (ts: any): string => {
  const d = parseDate(ts);
  if (!d) return '—';
  return new Intl.DateTimeFormat('en-PH', {
    month: 'short',
    day: 'numeric',
    year: 'numeric'
  }).format(d);
};

interface CustomerOrderStats {
  customer: UserProfile;
  completedCount: number;
  totalPurchase: number;
  cancelledCount: number;
  lastOrderDate: Date | null;
  periodOrders: Order[];
  allOrders: Order[];
  isQualified: boolean;
  offer: LoanOffer | null;
}

export const Loans: React.FC = () => {
  const { adminProfile, canAccess } = useAuth();
  const { showSuccess, showError } = useToast();
  const [searchParams, setSearchParams] = useSearchParams();

  const hasAccess = canAccess('finance');

  const validTabs: LoansTab[] = ['eligible', 'applications', 'active', 'settings'];
  const tabParam = searchParams.get('tab') as LoansTab | null;
  const [activeTab, setActiveTab] = useState<LoansTab>(
    tabParam && validTabs.includes(tabParam) ? tabParam : 'eligible'
  );

  useEffect(() => {
    const param = searchParams.get('tab') as LoansTab | null;
    if (param && validTabs.includes(param) && param !== activeTab) {
      setActiveTab(param);
    }
  }, [searchParams]);

  const switchTab = (next: LoansTab) => {
    setActiveTab(next);
    if (next === 'eligible') {
      setSearchParams({}, { replace: true });
    } else {
      setSearchParams({ tab: next }, { replace: true });
    }
  };

  // Core Data State
  const [loadingCore, setLoadingCore] = useState(true);
  const [customers, setCustomers] = useState<UserProfile[]>([]);
  const [orders, setOrders] = useState<Order[]>([]);
  const [loanOffersMap, setLoanOffersMap] = useState<Record<string, LoanOffer>>({});
  const [loanApplications, setLoanApplications] = useState<LoanApplication[]>([]);
  const [loanRecords, setLoanRecords] = useState<LoanRecord[]>([]);

  // Rules State (settings/loanRules)
  const [rules, setRules] = useState<LoanRulesSettings>({ ...DEFAULT_LOAN_RULES });
  const [persistedRules, setPersistedRules] = useState<LoanRulesSettings>({
    ...DEFAULT_LOAN_RULES
  });
  const [savingRules, setSavingRules] = useState(false);

  // Eligible Customers Tab State
  const [periodPreset, setPeriodPreset] = useState<PeriodPreset>('month');
  const initialRange = getPresetDates('month');
  const [fromDate, setFromDate] = useState(initialRange.from);
  const [toDate, setToDate] = useState(initialRange.to);
  const [customerSearch, setCustomerSearch] = useState('');
  const [qualFilter, setQualFilter] = useState<QualificationFilter>('all');
  const [selectedCustomerIds, setSelectedCustomerIds] = useState<Set<string>>(new Set());

  // Customer Detail Drawer
  const [drawerCustomerId, setDrawerCustomerId] = useState<string | null>(null);

  // Offer Modal (single or batch)
  const [offerModalState, setOfferModalState] = useState<{
    open: boolean;
    mode: 'single' | 'batch';
    targetCustomer?: UserProfile;
    targetIds?: string[];
  }>({ open: false, mode: 'single' });
  const [offerMaxAmount, setOfferMaxAmount] = useState<number>(DEFAULT_LOAN_RULES.defaultMaxAmount);
  const [offerTerms, setOfferTerms] = useState<number[]>([...DEFAULT_LOAN_RULES.defaultTerms]);
  const [offerInterestNote, setOfferInterestNote] = useState<string>(
    DEFAULT_LOAN_RULES.defaultInterestNote
  );
  const [submittingOffer, setSubmittingOffer] = useState(false);

  // Applications Tab State
  const [appStatusFilter, setAppStatusFilter] = useState<string>('all');
  const [appSearch, setAppSearch] = useState('');
  const [selectedApp, setSelectedApp] = useState<LoanApplication | null>(null);
  const [reviewMode, setReviewMode] = useState<'approve' | 'decline' | null>(null);
  const [approveAmount, setApproveAmount] = useState<number>(0);
  const [approveTerms, setApproveTerms] = useState<number[]>([1, 3, 6, 12]);
  const [approveInterestNote, setApproveInterestNote] = useState<string>('');
  const [approveAdminNote, setApproveAdminNote] = useState<string>('');
  const [declineReapplyDate, setDeclineReapplyDate] = useState<string>(
    toLocalYmd(addDaysLocal(new Date(), 30))
  );
  const [declineReason, setDeclineReason] = useState<string>('');
  const [submittingReview, setSubmittingReview] = useState(false);

  // Active Loans Tab State
  const [loanStatusFilter, setLoanStatusFilter] = useState<'all' | LoanRecordStatus>('all');
  const [loanSearch, setLoanSearch] = useState('');
  const [createLoanApp, setCreateLoanApp] = useState<LoanApplication | null>(null);
  const [createLoanAmount, setCreateLoanAmount] = useState<number>(0);
  const [createLoanTerm, setCreateLoanTerm] = useState<number>(3);
  const [createLoanInterestNote, setCreateLoanInterestNote] = useState<string>('');
  const [createLoanRef, setCreateLoanRef] = useState<string>('');
  const [createLoanNote, setCreateLoanNote] = useState<string>('');
  const [createLoanDueDate, setCreateLoanDueDate] = useState<string>('');
  const [creatingLoan, setCreatingLoan] = useState(false);
  const [updatingLoanId, setUpdatingLoanId] = useState<string | null>(null);

  const actorName = adminProfile?.name || adminProfile?.email || 'Administrator';
  const actorId = adminProfile?.uid || 'admin';

  // Load rules, customers, orders
  const fetchCoreData = async () => {
    if (!hasAccess) return;
    try {
      setLoadingCore(true);
      const [rulesSnap, custSnap, ordersSnap] = await Promise.all([
        getDoc(doc(db, 'settings', 'loanRules')),
        getDocs(query(collection(db, 'users'), where('role', '==', 'customer'))),
        getDocs(collection(db, 'orders'))
      ]);

      if (rulesSnap.exists()) {
        const d = rulesSnap.data();
        const loaded: LoanRulesSettings = {
          minPurchaseAmount: Number(d.minPurchaseAmount ?? DEFAULT_LOAN_RULES.minPurchaseAmount),
          minCompletedOrders: Number(d.minCompletedOrders ?? DEFAULT_LOAN_RULES.minCompletedOrders),
          maxCancellations: Number(d.maxCancellations ?? DEFAULT_LOAN_RULES.maxCancellations),
          defaultMaxAmount: Number(d.defaultMaxAmount ?? DEFAULT_LOAN_RULES.defaultMaxAmount),
          defaultTerms:
            Array.isArray(d.defaultTerms) && d.defaultTerms.length > 0
              ? d.defaultTerms.map(Number).filter((n: number) => !Number.isNaN(n))
              : [...DEFAULT_LOAN_RULES.defaultTerms],
          defaultInterestNote:
            typeof d.defaultInterestNote === 'string'
              ? d.defaultInterestNote
              : DEFAULT_LOAN_RULES.defaultInterestNote,
          manualReleaseNote:
            typeof d.manualReleaseNote === 'string' && d.manualReleaseNote.trim()
              ? d.manualReleaseNote
              : DEFAULT_LOAN_RULES.manualReleaseNote,
          updatedAt: d.updatedAt,
          updatedBy: d.updatedBy
        };
        setRules(loaded);
        setPersistedRules({ ...loaded, defaultTerms: [...loaded.defaultTerms] });
      } else {
        setRules({ ...DEFAULT_LOAN_RULES });
        setPersistedRules({ ...DEFAULT_LOAN_RULES });
      }

      const custList: UserProfile[] = [];
      custSnap.forEach((docSnap) => {
        const dt = docSnap.data();
        custList.push({
          uid: docSnap.id,
          role: dt.role || 'customer',
          email: dt.email || '',
          name: dt.name || 'Customer',
          phone: dt.phone || '',
          photoUrl: dt.photoUrl || '',
          status: dt.status || 'active',
          walletBalance: Number(dt.walletBalance ?? 0),
          cityId: dt.cityId || '',
          createdAt: dt.createdAt || null
        });
      });
      setCustomers(custList);

      const ordList: Order[] = [];
      ordersSnap.forEach((docSnap) => {
        const dt = docSnap.data();
        ordList.push({
          id: docSnap.id,
          orderNumber: dt.orderNumber,
          serviceType: dt.serviceType || 'food',
          customerId: dt.customerId || '',
          customerName: dt.customerName || '',
          customerPhone: dt.customerPhone || '',
          merchantName: dt.merchantName || '',
          status: dt.status || 'Placed Order',
          statusHistory: Array.isArray(dt.statusHistory) ? dt.statusHistory : [],
          fees: {
            subtotal: Number(dt.fees?.subtotal ?? 0),
            deliveryFee: Number(dt.fees?.deliveryFee ?? 0),
            serviceFee: Number(dt.fees?.serviceFee ?? 0),
            discount: Number(dt.fees?.discount ?? 0),
            total: Number(dt.fees?.total ?? dt.total ?? 0)
          },
          paymentMethod: dt.paymentMethod || 'cod',
          createdAt: dt.createdAt || null
        });
      });
      setOrders(ordList);
    } catch (err: any) {
      showError(err);
    } finally {
      setLoadingCore(false);
    }
  };

  useEffect(() => {
    if (!hasAccess) {
      setLoadingCore(false);
      return;
    }
    fetchCoreData();

    const unsubOffers = onSnapshot(
      collection(db, 'loanOffers'),
      (snap) => {
        const map: Record<string, LoanOffer> = {};
        snap.forEach((d) => {
          const dt = d.data();
          map[d.id] = {
            id: d.id,
            customerId: dt.customerId || d.id,
            customerName: dt.customerName || '',
            customerPhone: dt.customerPhone || '',
            enabled: Boolean(dt.enabled),
            maxAmount: Number(dt.maxAmount ?? 0),
            terms: Array.isArray(dt.terms) ? dt.terms.map(Number) : [],
            interestNote: dt.interestNote || '',
            reapplyAfter: dt.reapplyAfter || null,
            createdAt: dt.createdAt || null,
            updatedAt: dt.updatedAt || null,
            updatedBy: dt.updatedBy || ''
          };
        });
        setLoanOffersMap(map);
      },
      (err) => console.error('loanOffers snapshot error:', err)
    );

    const unsubApps = onSnapshot(
      collection(db, 'loanApplications'),
      (snap) => {
        const list: LoanApplication[] = [];
        snap.forEach((d) => {
          const dt = d.data();
          list.push({
            id: d.id,
            customerId: dt.customerId || '',
            customerName: dt.customerName || 'Customer',
            customerPhone: dt.customerPhone || '',
            customerEmail: dt.customerEmail || '',
            requestedAmount: Number(dt.requestedAmount ?? dt.amount ?? 0),
            preferredTermMonths: dt.preferredTermMonths
              ? Number(dt.preferredTermMonths)
              : dt.termMonths
              ? Number(dt.termMonths)
              : undefined,
            purpose: dt.purpose || '',
            employmentInfo: dt.employmentInfo || dt.occupation || '',
            monthlyIncome: dt.monthlyIncome !== undefined ? Number(dt.monthlyIncome) : null,
            address: dt.address || '',
            idType: dt.idType || '',
            idNumber: dt.idNumber || '',
            notes: dt.notes || dt.note || '',
            status: dt.status || 'pending',
            approvedAmount: dt.approvedAmount !== undefined ? Number(dt.approvedAmount) : null,
            termsOffered: Array.isArray(dt.termsOffered) ? dt.termsOffered.map(Number) : undefined,
            interestNote: dt.interestNote || '',
            adminNote: dt.adminNote || '',
            declineReason: dt.declineReason || '',
            reapplyAfter: dt.reapplyAfter || null,
            acceptedAmount: dt.acceptedAmount !== undefined ? Number(dt.acceptedAmount) : null,
            acceptedTermMonths:
              dt.acceptedTermMonths !== undefined ? Number(dt.acceptedTermMonths) : null,
            loanId: dt.loanId || null,
            reviewedAt: dt.reviewedAt || null,
            reviewedBy: dt.reviewedBy || '',
            createdAt: dt.createdAt || null,
            updatedAt: dt.updatedAt || null
          });
        });
        list.sort((a, b) => {
          const da = parseDate(a.createdAt)?.getTime() || 0;
          const dbTime = parseDate(b.createdAt)?.getTime() || 0;
          return dbTime - da;
        });
        setLoanApplications(list);
      },
      (err) => console.error('loanApplications snapshot error:', err)
    );

    const unsubLoans = onSnapshot(
      collection(db, 'loans'),
      (snap) => {
        const list: LoanRecord[] = [];
        snap.forEach((d) => {
          const dt = d.data();
          list.push({
            id: d.id,
            applicationId: dt.applicationId || null,
            customerId: dt.customerId || '',
            customerName: dt.customerName || 'Customer',
            customerPhone: dt.customerPhone || '',
            amount: Number(dt.amount ?? 0),
            termMonths: Number(dt.termMonths ?? 1),
            interestNote: dt.interestNote || '',
            status: (dt.status as LoanRecordStatus) || 'active',
            disbursementNote: dt.disbursementNote || '',
            referenceNumber: dt.referenceNumber || '',
            disbursedAt: dt.disbursedAt || null,
            dueAt: dt.dueAt || null,
            paidAt: dt.paidAt || null,
            createdAt: dt.createdAt || null,
            createdBy: dt.createdBy || '',
            updatedAt: dt.updatedAt || null,
            updatedBy: dt.updatedBy || ''
          });
        });
        list.sort((a, b) => {
          const da = parseDate(a.createdAt)?.getTime() || 0;
          const dbTime = parseDate(b.createdAt)?.getTime() || 0;
          return dbTime - da;
        });
        setLoanRecords(list);
      },
      (err) => console.error('loans snapshot error:', err)
    );

    return () => {
      unsubOffers();
      unsubApps();
      unsubLoans();
    };
  }, [hasAccess]);

  const rulesHasChanges = useMemo(() => {
    return (
      rules.minPurchaseAmount !== persistedRules.minPurchaseAmount ||
      rules.minCompletedOrders !== persistedRules.minCompletedOrders ||
      rules.maxCancellations !== persistedRules.maxCancellations ||
      rules.defaultMaxAmount !== persistedRules.defaultMaxAmount ||
      rules.defaultInterestNote !== persistedRules.defaultInterestNote ||
      rules.manualReleaseNote !== persistedRules.manualReleaseNote ||
      JSON.stringify([...rules.defaultTerms].sort((a, b) => a - b)) !==
        JSON.stringify([...persistedRules.defaultTerms].sort((a, b) => a - b))
    );
  }, [rules, persistedRules]);

  const handleSaveRules = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    try {
      setSavingRules(true);
      const cleanRules: LoanRulesSettings = {
        minPurchaseAmount: Math.max(0, Number(rules.minPurchaseAmount) || 0),
        minCompletedOrders: Math.max(0, Math.floor(Number(rules.minCompletedOrders) || 0)),
        maxCancellations: Math.max(0, Math.floor(Number(rules.maxCancellations) || 0)),
        defaultMaxAmount: Math.max(100, Number(rules.defaultMaxAmount) || 5000),
        defaultTerms:
          rules.defaultTerms.length > 0 ? [...rules.defaultTerms].sort((a, b) => a - b) : [1, 3, 6],
        defaultInterestNote:
          rules.defaultInterestNote.trim() || DEFAULT_LOAN_RULES.defaultInterestNote,
        manualReleaseNote: rules.manualReleaseNote.trim() || DEFAULT_LOAN_RULES.manualReleaseNote,
        updatedAt: nowTs(),
        updatedBy: actorName
      };

      await setDoc(doc(db, 'settings', 'loanRules'), cleanRules, { merge: true });
      await logAuditEvent({
        adminId: actorId,
        adminName: actorName,
        adminEmail: adminProfile?.email,
        action: 'UPDATE_LOAN_RULES',
        entityType: 'settings',
        entityId: 'loanRules',
        details: `Updated loan rules: minPurchase ₱${cleanRules.minPurchaseAmount}, minOrders ${cleanRules.minCompletedOrders}, maxCancellations ${cleanRules.maxCancellations}`
      });
      setRules(cleanRules);
      setPersistedRules({ ...cleanRules, defaultTerms: [...cleanRules.defaultTerms] });
      showSuccess('Loan qualification rules saved.');
    } catch (err: any) {
      showError(err);
    } finally {
      setSavingRules(false);
    }
  };

  // Period bounds computation
  const periodBounds = useMemo(() => {
    const start = parseLocalYmd(fromDate, false) || new Date(2000, 0, 1);
    const end = parseLocalYmd(toDate, true) || new Date(2099, 11, 31, 23, 59, 59, 999);
    return { startMs: start.getTime(), endMs: end.getTime() };
  }, [fromDate, toDate]);

  // Customer order indexing & metrics
  const customerStatsList = useMemo<CustomerOrderStats[]>(() => {
    const ordersByCustomer = new Map<string, Order[]>();
    orders.forEach((o) => {
      if (!o.customerId) return;
      const list = ordersByCustomer.get(o.customerId) || [];
      list.push(o);
      ordersByCustomer.set(o.customerId, list);
    });

    return customers.map((cust) => {
      const allOrders = (ordersByCustomer.get(cust.uid) || []).sort((a, b) => {
        const ta = parseDate(a.createdAt)?.getTime() || 0;
        const tb = parseDate(b.createdAt)?.getTime() || 0;
        return tb - ta;
      });

      const periodOrders: Order[] = [];
      let completedCount = 0;
      let totalPurchase = 0;
      let cancelledCount = 0;
      let lastOrderDate: Date | null = null;

      allOrders.forEach((o) => {
        const d = parseDate(o.createdAt);
        if (!d) return;
        const t = d.getTime();
        if (t < periodBounds.startMs || t > periodBounds.endMs) return;

        periodOrders.push(o);
        if (!lastOrderDate || t > lastOrderDate.getTime()) {
          lastOrderDate = d;
        }
        if (o.status === 'Completed' || o.status === 'Delivered') {
          completedCount += 1;
          totalPurchase += Number(o.fees?.total ?? 0);
        } else if (o.status === 'Cancelled') {
          cancelledCount += 1;
        }
      });

      const meetsThreshold =
        totalPurchase >= rules.minPurchaseAmount || completedCount >= rules.minCompletedOrders;
      const withinCancels = cancelledCount <= rules.maxCancellations;
      const isQualified = meetsThreshold && withinCancels;

      return {
        customer: cust,
        completedCount,
        totalPurchase,
        cancelledCount,
        lastOrderDate,
        periodOrders,
        allOrders,
        isQualified,
        offer: loanOffersMap[cust.uid] || null
      };
    });
  }, [customers, orders, periodBounds, rules, loanOffersMap]);

  const customerStatsById = useMemo(() => {
    const m = new Map<string, CustomerOrderStats>();
    customerStatsList.forEach((s) => m.set(s.customer.uid, s));
    return m;
  }, [customerStatsList]);

  const filteredCustomers = useMemo(() => {
    const q = customerSearch.trim().toLowerCase();
    return customerStatsList
      .filter((row) => {
        if (qualFilter === 'qualified' && !row.isQualified) return false;
        if (qualFilter === 'offered' && !row.offer?.enabled) return false;
        if (qualFilter === 'not_qualified' && row.isQualified) return false;
        if (q) {
          const matchName = row.customer.name.toLowerCase().includes(q);
          const matchPhone = (row.customer.phone || '').toLowerCase().includes(q);
          const matchEmail = (row.customer.email || '').toLowerCase().includes(q);
          if (!matchName && !matchPhone && !matchEmail) return false;
        }
        return true;
      })
      .sort((a, b) => {
        if (a.isQualified !== b.isQualified) return a.isQualified ? -1 : 1;
        return b.totalPurchase - a.totalPurchase;
      });
  }, [customerStatsList, qualFilter, customerSearch]);

  const eligibleSummary = useMemo(() => {
    let qualified = 0;
    let offered = 0;
    customerStatsList.forEach((c) => {
      if (c.isQualified) qualified += 1;
      if (c.offer?.enabled) offered += 1;
    });
    return { total: customerStatsList.length, qualified, offered };
  }, [customerStatsList]);

  const pendingAppsCount = useMemo(
    () => loanApplications.filter((a) => a.status === 'pending' || a.status === 'submitted').length,
    [loanApplications]
  );

  const acceptedReadyApps = useMemo(
    () => loanApplications.filter((a) => a.status === 'accepted' && !a.loanId),
    [loanApplications]
  );

  // Handlers: Period chips
  const handleSelectPeriodPreset = (preset: Exclude<PeriodPreset, 'custom'>) => {
    setPeriodPreset(preset);
    const { from, to } = getPresetDates(preset);
    setFromDate(from);
    setToDate(to);
  };

  // Handlers: Multi-select
  const toggleSelectCustomer = (uid: string) => {
    setSelectedCustomerIds((prev) => {
      const next = new Set(prev);
      if (next.has(uid)) next.delete(uid);
      else next.add(uid);
      return next;
    });
  };

  const allFilteredSelected =
    filteredCustomers.length > 0 &&
    filteredCustomers.every((c) => selectedCustomerIds.has(c.customer.uid));

  const toggleSelectAllFiltered = () => {
    if (allFilteredSelected) {
      setSelectedCustomerIds(new Set());
    } else {
      setSelectedCustomerIds(new Set(filteredCustomers.map((c) => c.customer.uid)));
    }
  };

  // Handlers: Offer Modal
  const openSingleOfferModal = (cust: UserProfile, existingOffer?: LoanOffer | null) => {
    setOfferMaxAmount(
      existingOffer?.maxAmount && existingOffer.maxAmount > 0
        ? existingOffer.maxAmount
        : rules.defaultMaxAmount
    );
    setOfferTerms(
      existingOffer?.terms && existingOffer.terms.length > 0
        ? [...existingOffer.terms]
        : [...rules.defaultTerms]
    );
    setOfferInterestNote(existingOffer?.interestNote || rules.defaultInterestNote);
    setOfferModalState({ open: true, mode: 'single', targetCustomer: cust });
  };

  const openBatchOfferModal = () => {
    const ids = Array.from(selectedCustomerIds);
    if (ids.length === 0) return;
    setOfferMaxAmount(rules.defaultMaxAmount);
    setOfferTerms([...rules.defaultTerms]);
    setOfferInterestNote(rules.defaultInterestNote);
    setOfferModalState({ open: true, mode: 'batch', targetIds: ids });
  };

  const toggleTermOption = (term: number, list: number[], setter: (v: number[]) => void) => {
    if (list.includes(term)) {
      if (list.length === 1) return; // keep at least one
      setter(list.filter((t) => t !== term));
    } else {
      setter([...list, term].sort((a, b) => a - b));
    }
  };

  const handleConfirmOffer = async (e: React.FormEvent) => {
    e.preventDefault();
    const amount = Number(offerMaxAmount);
    if (!amount || amount <= 0) {
      showError('Please enter a valid maximum loan amount.');
      return;
    }
    if (offerTerms.length === 0) {
      showError('Select at least one loan term.');
      return;
    }

    try {
      setSubmittingOffer(true);
      const tsNow = nowTs();
      const sortedTerms = [...offerTerms].sort((a, b) => a - b);

      if (offerModalState.mode === 'single' && offerModalState.targetCustomer) {
        const cust = offerModalState.targetCustomer;
        const existing = loanOffersMap[cust.uid];
        await setDoc(
          doc(db, 'loanOffers', cust.uid),
          {
            customerId: cust.uid,
            customerName: cust.name,
            customerPhone: cust.phone || '',
            enabled: true,
            maxAmount: amount,
            terms: sortedTerms,
            interestNote: offerInterestNote.trim(),
            ...(existing?.createdAt ? {} : { createdAt: tsNow }),
            updatedAt: tsNow,
            updatedBy: actorName
          },
          { merge: true }
        );

        await logAuditEvent({
          adminId: actorId,
          adminName: actorName,
          adminEmail: adminProfile?.email,
          action: 'OFFER_LOAN',
          entityType: 'loanOffer',
          entityId: cust.uid,
          details: `Enabled loan offer for ${cust.name} (max ₱${amount}, terms: ${sortedTerms.join('/')} mo)`
        });

        showSuccess(`Loan offer enabled for ${cust.name}.`);
      } else if (offerModalState.mode === 'batch' && offerModalState.targetIds?.length) {
        const ids = offerModalState.targetIds;
        const CHUNK = 400;
        for (let i = 0; i < ids.length; i += CHUNK) {
          const slice = ids.slice(i, i + CHUNK);
          const batch = writeBatch(db);
          slice.forEach((uid) => {
            const cust = customerStatsById.get(uid)?.customer;
            const existing = loanOffersMap[uid];
            batch.set(
              doc(db, 'loanOffers', uid),
              {
                customerId: uid,
                customerName: cust?.name || 'Customer',
                customerPhone: cust?.phone || '',
                enabled: true,
                maxAmount: amount,
                terms: sortedTerms,
                interestNote: offerInterestNote.trim(),
                ...(existing?.createdAt ? {} : { createdAt: tsNow }),
                updatedAt: tsNow,
                updatedBy: actorName
              },
              { merge: true }
            );
          });
          await batch.commit();
        }

        await logAuditEvent({
          adminId: actorId,
          adminName: actorName,
          adminEmail: adminProfile?.email,
          action: 'BATCH_OFFER_LOANS',
          entityType: 'loanOffer',
          entityId: 'batch',
          details: `Enabled loan offers for ${ids.length} customer(s) (max ₱${amount}, terms: ${sortedTerms.join('/')} mo)`
        });

        setSelectedCustomerIds(new Set());
        showSuccess(`Loan offers sent to ${ids.length} customer(s).`);
      }

      setOfferModalState({ open: false, mode: 'single' });
    } catch (err: any) {
      showError(err);
    } finally {
      setSubmittingOffer(false);
    }
  };

  const handleRemoveOffer = async (cust: UserProfile) => {
    try {
      await setDoc(
        doc(db, 'loanOffers', cust.uid),
        {
          customerId: cust.uid,
          customerName: cust.name,
          enabled: false,
          updatedAt: nowTs(),
          updatedBy: actorName
        },
        { merge: true }
      );
      await logAuditEvent({
        adminId: actorId,
        adminName: actorName,
        adminEmail: adminProfile?.email,
        action: 'REMOVE_LOAN_OFFER',
        entityType: 'loanOffer',
        entityId: cust.uid,
        details: `Disabled loan offer for ${cust.name} (Loans tile hidden in app)`
      });
      showSuccess(`Removed loan offer for ${cust.name}.`);
    } catch (err: any) {
      showError(err);
    }
  };

  // Handlers: Applications Review (Approve / Decline)
  const openApplicationModal = (app: LoanApplication) => {
    setSelectedApp(app);
    setReviewMode(null);
    setApproveAmount(app.approvedAmount || app.requestedAmount || rules.defaultMaxAmount);
    setApproveTerms(
      app.termsOffered && app.termsOffered.length > 0
        ? [...app.termsOffered]
        : app.preferredTermMonths
        ? [app.preferredTermMonths]
        : [...rules.defaultTerms]
    );
    setApproveInterestNote(app.interestNote || rules.defaultInterestNote);
    setApproveAdminNote(app.adminNote || '');
    const existingReapply = parseDate(app.reapplyAfter);
    setDeclineReapplyDate(
      existingReapply ? toLocalYmd(existingReapply) : toLocalYmd(addDaysLocal(new Date(), 30))
    );
    setDeclineReason(app.declineReason || app.adminNote || '');
  };

  const handleConfirmApprove = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedApp) return;
    const amt = Number(approveAmount);
    if (!amt || amt <= 0) {
      showError('Please enter a valid approved amount.');
      return;
    }
    if (approveTerms.length === 0) {
      showError('Select at least one loan term to offer.');
      return;
    }

    try {
      setSubmittingReview(true);
      const tsNow = nowTs();
      const sortedTerms = [...approveTerms].sort((a, b) => a - b);

      await updateDoc(doc(db, 'loanApplications', selectedApp.id), {
        status: 'approved',
        approvedAmount: amt,
        termsOffered: sortedTerms,
        interestNote: approveInterestNote.trim(),
        adminNote: approveAdminNote.trim(),
        reviewedAt: tsNow,
        reviewedBy: actorName,
        updatedAt: tsNow
      });

      await logAuditEvent({
        adminId: actorId,
        adminName: actorName,
        adminEmail: adminProfile?.email,
        action: 'APPROVE_LOAN_APPLICATION',
        entityType: 'loanApplication',
        entityId: selectedApp.id,
        details: `Approved loan application for ${selectedApp.customerName} (₱${amt}, terms: ${sortedTerms.join('/')} mo)`
      });

      showSuccess(`Approved application for ${selectedApp.customerName}.`);
      setSelectedApp(null);
      setReviewMode(null);
    } catch (err: any) {
      showError(err);
    } finally {
      setSubmittingReview(false);
    }
  };

  const handleConfirmDecline = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedApp) return;
    const reapplyDateObj = parseLocalYmd(declineReapplyDate, false);
    if (!reapplyDateObj) {
      showError('Please pick a valid reapply-after date.');
      return;
    }

    try {
      setSubmittingReview(true);
      const tsNow = nowTs();
      const reapplyTs = dateToTs(reapplyDateObj);
      const existingOffer = loanOffersMap[selectedApp.customerId];

      const batch = writeBatch(db);
      batch.update(doc(db, 'loanApplications', selectedApp.id), {
        status: 'declined',
        reapplyAfter: reapplyTs,
        declineReason: declineReason.trim(),
        adminNote: declineReason.trim(),
        reviewedAt: tsNow,
        reviewedBy: actorName,
        updatedAt: tsNow
      });

      // Keep loanOffers/{uid}.reapplyAfter in sync with the exact same Timestamp
      batch.set(
        doc(db, 'loanOffers', selectedApp.customerId),
        {
          customerId: selectedApp.customerId,
          customerName: selectedApp.customerName,
          customerPhone: selectedApp.customerPhone || '',
          enabled: existingOffer ? existingOffer.enabled : false,
          maxAmount: existingOffer?.maxAmount ?? rules.defaultMaxAmount,
          terms: existingOffer?.terms?.length ? existingOffer.terms : rules.defaultTerms,
          interestNote: existingOffer?.interestNote ?? rules.defaultInterestNote,
          reapplyAfter: reapplyTs,
          updatedAt: tsNow,
          updatedBy: actorName
        },
        { merge: true }
      );

      await batch.commit();

      await logAuditEvent({
        adminId: actorId,
        adminName: actorName,
        adminEmail: adminProfile?.email,
        action: 'DECLINE_LOAN_APPLICATION',
        entityType: 'loanApplication',
        entityId: selectedApp.id,
        details: `Declined application for ${selectedApp.customerName}. Reapply after ${declineReapplyDate}.`
      });

      showSuccess(
        `Declined application for ${selectedApp.customerName}. Reapply date set to ${declineReapplyDate}.`
      );
      setSelectedApp(null);
      setReviewMode(null);
    } catch (err: any) {
      showError(err);
    } finally {
      setSubmittingReview(false);
    }
  };

  // Handlers: Create loan from accepted application
  const openCreateLoanModal = (app: LoanApplication) => {
    const amt = Number(app.acceptedAmount || app.approvedAmount || app.requestedAmount || 0);
    const term = Number(
      app.acceptedTermMonths || app.preferredTermMonths || app.termsOffered?.[0] || 3
    );
    setCreateLoanApp(app);
    setCreateLoanAmount(amt);
    setCreateLoanTerm(term);
    setCreateLoanInterestNote(app.interestNote || rules.defaultInterestNote);
    setCreateLoanRef('');
    setCreateLoanNote('');
    setCreateLoanDueDate(toLocalYmd(addMonthsLocal(new Date(), term)));
  };

  const handleConfirmCreateLoan = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!createLoanApp) return;
    const amt = Number(createLoanAmount);
    if (!amt || amt <= 0) {
      showError('Please enter a valid loan amount.');
      return;
    }

    try {
      setCreatingLoan(true);
      const tsNow = nowTs();
      const dueDateObj = parseLocalYmd(createLoanDueDate, true);
      const newLoanRef = doc(collection(db, 'loans'));

      const batch = writeBatch(db);
      batch.set(newLoanRef, {
        applicationId: createLoanApp.id,
        customerId: createLoanApp.customerId,
        customerName: createLoanApp.customerName,
        customerPhone: createLoanApp.customerPhone || '',
        amount: amt,
        termMonths: Number(createLoanTerm) || 1,
        interestNote: createLoanInterestNote.trim(),
        status: 'active',
        referenceNumber: createLoanRef.trim(),
        disbursementNote: createLoanNote.trim(),
        disbursedAt: tsNow,
        dueAt: dueDateObj ? dateToTs(dueDateObj) : null,
        createdAt: tsNow,
        createdBy: actorName,
        updatedAt: tsNow,
        updatedBy: actorName
      });

      batch.update(doc(db, 'loanApplications', createLoanApp.id), {
        status: 'disbursed',
        loanId: newLoanRef.id,
        updatedAt: tsNow
      });

      await batch.commit();

      await logAuditEvent({
        adminId: actorId,
        adminName: actorName,
        adminEmail: adminProfile?.email,
        action: 'CREATE_LOAN',
        entityType: 'loan',
        entityId: newLoanRef.id,
        details: `Created active loan of ₱${amt} (${createLoanTerm} mo) for ${createLoanApp.customerName} from application ${createLoanApp.id}`
      });

      showSuccess(`Created loan for ${createLoanApp.customerName}.`);
      setCreateLoanApp(null);
    } catch (err: any) {
      showError(err);
    } finally {
      setCreatingLoan(false);
    }
  };

  const handleUpdateLoanStatus = async (loan: LoanRecord, nextStatus: LoanRecordStatus) => {
    try {
      setUpdatingLoanId(loan.id);
      const tsNow = nowTs();
      const patch: Record<string, any> = {
        status: nextStatus,
        updatedAt: tsNow,
        updatedBy: actorName
      };
      if (nextStatus === 'paid') {
        patch.paidAt = tsNow;
      }

      await updateDoc(doc(db, 'loans', loan.id), patch);
      await logAuditEvent({
        adminId: actorId,
        adminName: actorName,
        adminEmail: adminProfile?.email,
        action: `MARK_LOAN_${nextStatus.toUpperCase()}`,
        entityType: 'loan',
        entityId: loan.id,
        details: `Marked loan for ${loan.customerName} (₱${loan.amount}) as ${nextStatus}`
      });

      showSuccess(`Loan marked as ${nextStatus}.`);
    } catch (err: any) {
      showError(err);
    } finally {
      setUpdatingLoanId(null);
    }
  };

  // Filtered Applications & Active Loans
  const filteredApplications = useMemo(() => {
    const q = appSearch.trim().toLowerCase();
    return loanApplications.filter((app) => {
      if (appStatusFilter === 'pending') {
        if (app.status !== 'pending' && app.status !== 'submitted') return false;
      } else if (appStatusFilter !== 'all' && app.status !== appStatusFilter) {
        return false;
      }
      if (q) {
        const hit =
          app.customerName.toLowerCase().includes(q) ||
          (app.customerPhone || '').toLowerCase().includes(q) ||
          (app.purpose || '').toLowerCase().includes(q);
        if (!hit) return false;
      }
      return true;
    });
  }, [loanApplications, appStatusFilter, appSearch]);

  const filteredLoans = useMemo(() => {
    const q = loanSearch.trim().toLowerCase();
    return loanRecords.filter((l) => {
      if (loanStatusFilter !== 'all' && l.status !== loanStatusFilter) return false;
      if (q) {
        const hit =
          l.customerName.toLowerCase().includes(q) ||
          (l.customerPhone || '').toLowerCase().includes(q) ||
          (l.referenceNumber || '').toLowerCase().includes(q);
        if (!hit) return false;
      }
      return true;
    });
  }, [loanRecords, loanStatusFilter, loanSearch]);

  const loanStats = useMemo(() => {
    let activeCount = 0;
    let activeTotal = 0;
    let overdueCount = 0;
    let paidCount = 0;
    loanRecords.forEach((l) => {
      if (l.status === 'active') {
        activeCount += 1;
        activeTotal += l.amount;
      } else if (l.status === 'overdue') {
        overdueCount += 1;
        activeTotal += l.amount;
      } else if (l.status === 'paid') {
        paidCount += 1;
      }
    });
    return { activeCount, activeTotal, overdueCount, paidCount };
  }, [loanRecords]);

  const drawerStats = drawerCustomerId ? customerStatsById.get(drawerCustomerId) || null : null;

  if (!hasAccess) {
    return (
      <div className="max-w-xl mx-auto mt-12 bg-white dark:bg-zinc-900 border border-gray-200 dark:border-zinc-800 rounded-2xl p-8 text-center space-y-3">
        <div className="w-12 h-12 rounded-2xl bg-red-50 dark:bg-red-950/40 text-red-600 dark:text-red-400 flex items-center justify-center mx-auto">
          <ShieldAlert className="w-6 h-6" />
        </div>
        <h1 className="text-lg font-extrabold text-gray-900 dark:text-white">
          Restricted Access
        </h1>
        <p className="text-xs text-gray-500 dark:text-zinc-400 leading-relaxed">
          Customer Loans is restricted to Full Admin and Finance staff accounts only.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-5 min-w-0 max-w-full">
      {/* Page Header & Tabs */}
      <div className="bg-white dark:bg-zinc-900 border border-gray-200 dark:border-zinc-800 rounded-2xl p-4 sm:p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-amber-400 text-black flex items-center justify-center shrink-0">
              <Landmark className="w-5 h-5" />
            </div>
            <div>
              <h1 className="text-xl sm:text-2xl font-extrabold text-gray-900 dark:text-white tracking-tight">
                Customer Loans
              </h1>
              <p className="text-xs text-gray-500 dark:text-zinc-400">
                Track qualified customers, send loan offers, review applications, and manage active loans.
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={fetchCoreData}
            disabled={loadingCore}
            className="px-3.5 py-2 rounded-xl border border-gray-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-xs font-bold text-gray-700 dark:text-zinc-200 hover:bg-gray-50 dark:hover:bg-zinc-800 flex items-center gap-1.5 self-start sm:self-auto"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loadingCore ? 'animate-spin' : ''}`} />
            <span>Refresh Data</span>
          </button>
        </div>

        {/* 4 Tabs */}
        <div className="flex flex-wrap items-center gap-2 pt-3 border-t border-gray-100 dark:border-zinc-800">
          <button
            type="button"
            onClick={() => switchTab('eligible')}
            className={`px-3.5 py-2 rounded-xl text-xs font-bold flex items-center gap-2 transition-colors ${
              activeTab === 'eligible'
                ? 'bg-gray-900 text-white dark:bg-amber-400 dark:text-black'
                : 'text-gray-600 dark:text-zinc-400 hover:bg-gray-100 dark:hover:bg-zinc-800'
            }`}
          >
            <Users className="w-3.5 h-3.5" />
            <span>Eligible customers</span>
            <span className="text-[11px] font-mono tabular-nums opacity-80">
              {eligibleSummary.qualified}
            </span>
          </button>

          <button
            type="button"
            onClick={() => switchTab('applications')}
            className={`px-3.5 py-2 rounded-xl text-xs font-bold flex items-center gap-2 transition-colors ${
              activeTab === 'applications'
                ? 'bg-gray-900 text-white dark:bg-amber-400 dark:text-black'
                : 'text-gray-600 dark:text-zinc-400 hover:bg-gray-100 dark:hover:bg-zinc-800'
            }`}
          >
            <FileText className="w-3.5 h-3.5" />
            <span>Applications</span>
            {pendingAppsCount > 0 && (
              <span className="px-1.5 py-0.5 rounded-full text-[10px] font-extrabold bg-red-500 text-white tabular-nums">
                {pendingAppsCount}
              </span>
            )}
          </button>

          <button
            type="button"
            onClick={() => switchTab('active')}
            className={`px-3.5 py-2 rounded-xl text-xs font-bold flex items-center gap-2 transition-colors ${
              activeTab === 'active'
                ? 'bg-gray-900 text-white dark:bg-amber-400 dark:text-black'
                : 'text-gray-600 dark:text-zinc-400 hover:bg-gray-100 dark:hover:bg-zinc-800'
            }`}
          >
            <Wallet className="w-3.5 h-3.5" />
            <span>Active loans</span>
            {acceptedReadyApps.length > 0 ? (
              <span className="px-1.5 py-0.5 rounded-full text-[10px] font-extrabold bg-amber-500 text-black tabular-nums">
                {acceptedReadyApps.length}
              </span>
            ) : (
              <span className="text-[11px] font-mono tabular-nums opacity-80">
                {loanStats.activeCount + loanStats.overdueCount}
              </span>
            )}
          </button>

          <button
            type="button"
            onClick={() => switchTab('settings')}
            className={`px-3.5 py-2 rounded-xl text-xs font-bold flex items-center gap-2 transition-colors ${
              activeTab === 'settings'
                ? 'bg-gray-900 text-white dark:bg-amber-400 dark:text-black'
                : 'text-gray-600 dark:text-zinc-400 hover:bg-gray-100 dark:hover:bg-zinc-800'
            }`}
          >
            <SettingsIcon className="w-3.5 h-3.5" />
            <span>Settings</span>
          </button>
        </div>
      </div>

      {/* ================= TAB 1: ELIGIBLE CUSTOMERS ================= */}
      {activeTab === 'eligible' && (
        <div className="space-y-4">
          {/* Period Selector + Editable Rules Bar */}
          <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
            {/* Period Selector */}
            <div className="xl:col-span-6 bg-white dark:bg-zinc-900 border border-gray-200 dark:border-zinc-800 rounded-2xl p-4 space-y-3">
              <div className="flex items-center justify-between">
                <span className="text-xs font-extrabold uppercase tracking-wider text-gray-500 dark:text-zinc-400 flex items-center gap-1.5">
                  <Calendar className="w-3.5 h-3.5 text-amber-500" />
                  <span>Tracking Period</span>
                </span>
                <span className="text-[11px] text-gray-500 dark:text-zinc-400 tabular-nums">
                  {fromDate} to {toDate}
                </span>
              </div>

              <div className="flex flex-wrap gap-1.5">
                {(
                  [
                    { id: 'today', label: 'Today' },
                    { id: '7d', label: '7 days' },
                    { id: 'month', label: 'This month' },
                    { id: '3m', label: '3 months' },
                    { id: 'year', label: 'This year' }
                  ] as const
                ).map((chip) => (
                  <button
                    key={chip.id}
                    type="button"
                    onClick={() => handleSelectPeriodPreset(chip.id)}
                    className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-colors ${
                      periodPreset === chip.id
                        ? 'bg-amber-400 text-black'
                        : 'bg-gray-100 dark:bg-zinc-800 text-gray-700 dark:text-zinc-300 hover:bg-gray-200 dark:hover:bg-zinc-700'
                    }`}
                  >
                    {chip.label}
                  </button>
                ))}
              </div>

              <div className="grid grid-cols-2 gap-3 pt-1">
                <div>
                  <label className="block text-[11px] font-semibold text-gray-500 dark:text-zinc-400 mb-1">
                    From date
                  </label>
                  <input
                    type="date"
                    value={fromDate}
                    onChange={(e) => {
                      setPeriodPreset('custom');
                      setFromDate(e.target.value);
                    }}
                    className="w-full px-3 py-1.5 rounded-lg border border-gray-200 dark:border-zinc-700 bg-white dark:bg-zinc-800 text-xs font-semibold text-gray-900 dark:text-white tabular-nums"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-gray-500 dark:text-zinc-400 mb-1">
                    To date
                  </label>
                  <input
                    type="date"
                    value={toDate}
                    onChange={(e) => {
                      setPeriodPreset('custom');
                      setToDate(e.target.value);
                    }}
                    className="w-full px-3 py-1.5 rounded-lg border border-gray-200 dark:border-zinc-700 bg-white dark:bg-zinc-800 text-xs font-semibold text-gray-900 dark:text-white tabular-nums"
                  />
                </div>
              </div>
            </div>

            {/* Editable Qualification Rules Bar */}
            <form
              onSubmit={handleSaveRules}
              className="xl:col-span-6 bg-white dark:bg-zinc-900 border border-gray-200 dark:border-zinc-800 rounded-2xl p-4 space-y-3"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-extrabold uppercase tracking-wider text-gray-500 dark:text-zinc-400">
                  Qualification Rules (settings/loanRules)
                </span>
                <button
                  type="submit"
                  disabled={savingRules || !rulesHasChanges}
                  className="delivio-btn-yellow px-3 py-1.5 rounded-lg text-xs font-bold flex items-center gap-1.5 disabled:opacity-40"
                >
                  {savingRules ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Save className="w-3.5 h-3.5" />
                  )}
                  <span>Save rules</span>
                </button>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-[11px] font-semibold text-gray-500 dark:text-zinc-400 mb-1">
                    Minimum purchases (₱)
                  </label>
                  <input
                    type="number"
                    min={0}
                    step={100}
                    value={rules.minPurchaseAmount}
                    onChange={(e) =>
                      setRules((prev) => ({
                        ...prev,
                        minPurchaseAmount: Number(e.target.value)
                      }))
                    }
                    className="w-full px-3 py-1.5 rounded-lg border border-gray-200 dark:border-zinc-700 bg-white dark:bg-zinc-800 text-xs font-bold text-gray-900 dark:text-white tabular-nums"
                  />
                </div>

                <div>
                  <label className="block text-[11px] font-semibold text-gray-500 dark:text-zinc-400 mb-1">
                    Or min completed orders
                  </label>
                  <input
                    type="number"
                    min={0}
                    step={1}
                    value={rules.minCompletedOrders}
                    onChange={(e) =>
                      setRules((prev) => ({
                        ...prev,
                        minCompletedOrders: Number(e.target.value)
                      }))
                    }
                    className="w-full px-3 py-1.5 rounded-lg border border-gray-200 dark:border-zinc-700 bg-white dark:bg-zinc-800 text-xs font-bold text-gray-900 dark:text-white tabular-nums"
                  />
                </div>

                <div>
                  <label className="block text-[11px] font-semibold text-gray-500 dark:text-zinc-400 mb-1">
                    Max cancellations
                  </label>
                  <input
                    type="number"
                    min={0}
                    step={1}
                    value={rules.maxCancellations}
                    onChange={(e) =>
                      setRules((prev) => ({
                        ...prev,
                        maxCancellations: Number(e.target.value)
                      }))
                    }
                    className="w-full px-3 py-1.5 rounded-lg border border-gray-200 dark:border-zinc-700 bg-white dark:bg-zinc-800 text-xs font-bold text-gray-900 dark:text-white tabular-nums"
                  />
                </div>
              </div>

              <p className="text-[11px] text-gray-500 dark:text-zinc-400">
                Qualifies when purchases ≥{' '}
                <span className="font-bold text-gray-700 dark:text-zinc-200 tabular-nums">
                  {formatCurrency(rules.minPurchaseAmount)}
                </span>{' '}
                or completed orders ≥{' '}
                <span className="font-bold text-gray-700 dark:text-zinc-200 tabular-nums">
                  {rules.minCompletedOrders}
                </span>
                , with cancellations ≤{' '}
                <span className="font-bold text-gray-700 dark:text-zinc-200 tabular-nums">
                  {rules.maxCancellations}
                </span>
                .
              </p>
            </form>
          </div>

          {/* Search, Filter & Batch Action Toolbar */}
          <div className="bg-white dark:bg-zinc-900 border border-gray-200 dark:border-zinc-800 rounded-2xl p-3.5 sm:p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2">
              {(
                [
                  { id: 'all', label: `All (${eligibleSummary.total})` },
                  { id: 'qualified', label: `Qualified (${eligibleSummary.qualified})` },
                  { id: 'offered', label: `Offered (${eligibleSummary.offered})` },
                  {
                    id: 'not_qualified',
                    label: `Not qualified (${eligibleSummary.total - eligibleSummary.qualified})`
                  }
                ] as const
              ).map((f) => (
                <button
                  key={f.id}
                  type="button"
                  onClick={() => setQualFilter(f.id)}
                  className={`px-3 py-1.5 rounded-lg text-xs font-bold tabular-nums transition-colors ${
                    qualFilter === f.id
                      ? 'bg-gray-900 text-white dark:bg-amber-400 dark:text-black'
                      : 'bg-gray-100 dark:bg-zinc-800 text-gray-600 dark:text-zinc-300 hover:bg-gray-200 dark:hover:bg-zinc-700'
                  }`}
                >
                  {f.label}
                </button>
              ))}
            </div>

            <div className="flex flex-wrap items-center gap-2.5">
              <div className="relative flex-1 sm:w-64">
                <Search className="w-3.5 h-3.5 text-gray-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={customerSearch}
                  onChange={(e) => setCustomerSearch(e.target.value)}
                  placeholder="Search name or phone..."
                  className="w-full pl-8 pr-8 py-2 rounded-xl border border-gray-200 dark:border-zinc-700 bg-white dark:bg-zinc-800 text-xs text-gray-900 dark:text-white"
                />
                {customerSearch && (
                  <button
                    type="button"
                    onClick={() => setCustomerSearch('')}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-gray-400 hover:text-gray-600"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>

              {selectedCustomerIds.size > 0 && (
                <button
                  type="button"
                  onClick={openBatchOfferModal}
                  className="delivio-btn-yellow px-3.5 py-2 rounded-xl text-xs font-extrabold flex items-center gap-1.5 whitespace-nowrap"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Offer to selected ({selectedCustomerIds.size})</span>
                </button>
              )}
            </div>
          </div>

          {/* Customers Table */}
          <div className="bg-white dark:bg-zinc-900 border border-gray-200 dark:border-zinc-800 rounded-2xl overflow-hidden">
            {loadingCore ? (
              <div className="p-14 text-center">
                <Loader2 className="w-7 h-7 animate-spin text-amber-500 mx-auto mb-2" />
                <p className="text-xs text-gray-500">Calculating customer order metrics...</p>
              </div>
            ) : filteredCustomers.length === 0 ? (
              <div className="p-12 text-center text-xs text-gray-400">
                No customers match the current filter.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-gray-100 dark:border-zinc-800 bg-gray-50/70 dark:bg-zinc-950/60 text-[11px] font-bold uppercase tracking-wider text-gray-500 dark:text-zinc-400">
                      <th className="py-3 px-3.5 w-10">
                        <input
                          type="checkbox"
                          checked={allFilteredSelected}
                          onChange={toggleSelectAllFiltered}
                          aria-label="Select all customers"
                          className="rounded border-gray-300 text-amber-500 focus:ring-amber-400"
                        />
                      </th>
                      <th className="py-3 px-3">Customer</th>
                      <th className="py-3 px-3 text-right">Completed</th>
                      <th className="py-3 px-3 text-right">Purchases</th>
                      <th className="py-3 px-3 text-right">Cancelled</th>
                      <th className="py-3 px-3">Last Order</th>
                      <th className="py-3 px-3">Qualification & Offer</th>
                      <th className="py-3 px-3.5 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-gray-100 dark:divide-zinc-800 text-xs">
                    {filteredCustomers.map((row) => {
                      const isSelected = selectedCustomerIds.has(row.customer.uid);
                      const hasOffer = Boolean(row.offer?.enabled);
                      return (
                        <tr
                          key={row.customer.uid}
                          className={`hover:bg-gray-50/70 dark:hover:bg-zinc-800/40 transition-colors ${
                            isSelected ? 'bg-amber-50/50 dark:bg-amber-950/20' : ''
                          }`}
                        >
                          <td className="py-3 px-3.5">
                            <input
                              type="checkbox"
                              checked={isSelected}
                              onChange={() => toggleSelectCustomer(row.customer.uid)}
                              aria-label={`Select ${row.customer.name}`}
                              className="rounded border-gray-300 text-amber-500 focus:ring-amber-400"
                            />
                          </td>
                          <td className="py-3 px-3">
                            <button
                              type="button"
                              onClick={() => setDrawerCustomerId(row.customer.uid)}
                              className="text-left group"
                            >
                              <p className="font-bold text-gray-900 dark:text-white group-hover:text-amber-600 dark:group-hover:text-amber-400">
                                {row.customer.name}
                              </p>
                              <p className="text-[11px] text-gray-500 dark:text-zinc-400 tabular-nums">
                                {row.customer.phone || row.customer.email || row.customer.uid}
                              </p>
                            </button>
                          </td>
                          <td className="py-3 px-3 text-right font-bold tabular-nums text-gray-900 dark:text-white">
                            {row.completedCount}
                          </td>
                          <td className="py-3 px-3 text-right font-extrabold tabular-nums text-gray-900 dark:text-white">
                            {formatCurrency(row.totalPurchase)}
                          </td>
                          <td className="py-3 px-3 text-right font-semibold tabular-nums">
                            <span
                              className={
                                row.cancelledCount > rules.maxCancellations
                                  ? 'text-red-600 dark:text-red-400'
                                  : 'text-gray-600 dark:text-zinc-400'
                              }
                            >
                              {row.cancelledCount}
                            </span>
                          </td>
                          <td className="py-3 px-3 text-gray-600 dark:text-zinc-400 tabular-nums whitespace-nowrap">
                            {row.lastOrderDate ? formatShortDate(row.lastOrderDate) : '—'}
                          </td>
                          <td className="py-3 px-3">
                            <div className="flex flex-col gap-1">
                              <div className="flex items-center gap-1.5 flex-wrap">
                                {row.isQualified ? (
                                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-bold bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300">
                                    <CheckCircle2 className="w-3 h-3" />
                                    <span>Qualified</span>
                                  </span>
                                ) : (
                                  <span className="text-[11px] font-medium text-gray-400">
                                    Not qualified
                                  </span>
                                )}
                                {hasOffer && (
                                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-bold bg-amber-100 text-amber-900 dark:bg-amber-950/60 dark:text-amber-300 tabular-nums">
                                    Offer · {formatCurrency(row.offer!.maxAmount)}
                                  </span>
                                )}
                              </div>
                              {row.offer?.reapplyAfter && (
                                <span className="text-[10px] text-gray-400 tabular-nums">
                                  Reapply after {formatShortDate(row.offer.reapplyAfter)}
                                </span>
                              )}
                            </div>
                          </td>
                          <td className="py-3 px-3.5 text-right whitespace-nowrap">
                            <div className="inline-flex items-center gap-1.5">
                              <button
                                type="button"
                                onClick={() => setDrawerCustomerId(row.customer.uid)}
                                className="px-2.5 py-1.5 rounded-lg border border-gray-200 dark:border-zinc-700 text-[11px] font-bold text-gray-700 dark:text-zinc-300 hover:bg-gray-100 dark:hover:bg-zinc-800"
                              >
                                Orders
                              </button>
                              <button
                                type="button"
                                onClick={() => openSingleOfferModal(row.customer, row.offer)}
                                className="px-2.5 py-1.5 rounded-lg bg-amber-400 text-black text-[11px] font-bold hover:bg-amber-300"
                              >
                                {hasOffer ? 'Edit offer' : 'Offer a loan'}
                              </button>
                              {hasOffer && (
                                <button
                                  type="button"
                                  onClick={() => handleRemoveOffer(row.customer)}
                                  className="px-2.5 py-1.5 rounded-lg border border-red-200 dark:border-red-900/50 text-[11px] font-bold text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40"
                                >
                                  Remove offer
                                </button>
                              )}
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {/* ================= TAB 2: APPLICATIONS ================= */}
      {activeTab === 'applications' && (
        <div className="space-y-4">
          <div className="bg-white dark:bg-zinc-900 border border-gray-200 dark:border-zinc-800 rounded-2xl p-3.5 sm:p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2">
              {(
                [
                  { id: 'all', label: `All (${loanApplications.length})` },
                  { id: 'pending', label: `Pending (${pendingAppsCount})` },
                  { id: 'approved', label: 'Approved' },
                  { id: 'accepted', label: 'Accepted' },
                  { id: 'declined', label: 'Declined' },
                  { id: 'disbursed', label: 'Disbursed' }
                ] as const
              ).map((s) => (
                <button
                  key={s.id}
                  type="button"
                  onClick={() => setAppStatusFilter(s.id)}
                  className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-colors ${
                    appStatusFilter === s.id
                      ? 'bg-gray-900 text-white dark:bg-amber-400 dark:text-black'
                      : 'bg-gray-100 dark:bg-zinc-800 text-gray-600 dark:text-zinc-300 hover:bg-gray-200 dark:hover:bg-zinc-700'
                  }`}
                >
                  {s.label}
                </button>
              ))}
            </div>

            <div className="relative w-full lg:w-64">
              <Search className="w-3.5 h-3.5 text-gray-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={appSearch}
                onChange={(e) => setAppSearch(e.target.value)}
                placeholder="Search applicant, phone, purpose..."
                className="w-full pl-8 pr-8 py-2 rounded-xl border border-gray-200 dark:border-zinc-700 bg-white dark:bg-zinc-800 text-xs text-gray-900 dark:text-white"
              />
              {appSearch && (
                <button
                  type="button"
                  onClick={() => setAppSearch('')}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-gray-400 hover:text-gray-600"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          </div>

          <div className="bg-white dark:bg-zinc-900 border border-gray-200 dark:border-zinc-800 rounded-2xl overflow-hidden">
            {filteredApplications.length === 0 ? (
              <div className="p-12 text-center text-xs text-gray-400">
                No loan applications found.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-gray-100 dark:border-zinc-800 bg-gray-50/70 dark:bg-zinc-950/60 text-[11px] font-bold uppercase tracking-wider text-gray-500 dark:text-zinc-400">
                      <th className="py-3 px-4">Applicant</th>
                      <th className="py-3 px-3 text-right">Requested</th>
                      <th className="py-3 px-3">Term / Purpose</th>
                      <th className="py-3 px-3">Status</th>
                      <th className="py-3 px-3">Submitted</th>
                      <th className="py-3 px-4 text-right">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-gray-100 dark:divide-zinc-800 text-xs">
                    {filteredApplications.map((app) => {
                      const statusLower = String(app.status || 'pending').toLowerCase();
                      const statusStyles: Record<string, string> = {
                        pending: 'bg-amber-100 text-amber-900 dark:bg-amber-950/60 dark:text-amber-300',
                        submitted: 'bg-amber-100 text-amber-900 dark:bg-amber-950/60 dark:text-amber-300',
                        approved: 'bg-sky-100 text-sky-800 dark:bg-sky-950/60 dark:text-sky-300',
                        accepted: 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300',
                        disbursed: 'bg-purple-100 text-purple-800 dark:bg-purple-950/60 dark:text-purple-300',
                        declined: 'bg-red-100 text-red-700 dark:bg-red-950/60 dark:text-red-300',
                        cancelled: 'bg-gray-100 text-gray-600 dark:bg-zinc-800 dark:text-zinc-400'
                      };

                      return (
                        <tr
                          key={app.id}
                          className="hover:bg-gray-50/70 dark:hover:bg-zinc-800/40 transition-colors"
                        >
                          <td className="py-3 px-4">
                            <p className="font-bold text-gray-900 dark:text-white">
                              {app.customerName}
                            </p>
                            <p className="text-[11px] text-gray-500 dark:text-zinc-400 tabular-nums">
                              {app.customerPhone || app.customerEmail || app.customerId}
                            </p>
                          </td>
                          <td className="py-3 px-3 text-right tabular-nums">
                            <p className="font-extrabold text-gray-900 dark:text-white">
                              {formatCurrency(app.requestedAmount)}
                            </p>
                            {app.approvedAmount ? (
                              <p className="text-[11px] text-emerald-600 dark:text-emerald-400 font-semibold">
                                Approved {formatCurrency(app.approvedAmount)}
                              </p>
                            ) : null}
                          </td>
                          <td className="py-3 px-3">
                            <p className="font-semibold text-gray-800 dark:text-zinc-200">
                              {app.preferredTermMonths ? `${app.preferredTermMonths} months` : '—'}
                            </p>
                            <p className="text-[11px] text-gray-500 dark:text-zinc-400 line-clamp-1">
                              {app.purpose || app.employmentInfo || 'No purpose provided'}
                            </p>
                          </td>
                          <td className="py-3 px-3">
                            <div className="flex flex-col gap-1 items-start">
                              <span
                                className={`inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-bold capitalize ${
                                  statusStyles[statusLower] || statusStyles.pending
                                }`}
                              >
                                {statusLower}
                              </span>
                              {statusLower === 'declined' && app.reapplyAfter && (
                                <span className="text-[10px] text-gray-500 tabular-nums">
                                  Reapply {formatShortDate(app.reapplyAfter)}
                                </span>
                              )}
                            </div>
                          </td>
                          <td className="py-3 px-3 text-gray-600 dark:text-zinc-400 tabular-nums whitespace-nowrap">
                            {formatTimestamp(app.createdAt)}
                          </td>
                          <td className="py-3 px-4 text-right whitespace-nowrap">
                            <button
                              type="button"
                              onClick={() => openApplicationModal(app)}
                              className="px-3 py-1.5 rounded-lg bg-gray-900 dark:bg-amber-400 text-white dark:text-black text-[11px] font-bold inline-flex items-center gap-1.5 hover:opacity-90"
                            >
                              <Eye className="w-3.5 h-3.5" />
                              <span>Review</span>
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {/* ================= TAB 3: ACTIVE LOANS ================= */}
      {activeTab === 'active' && (
        <div className="space-y-4">
          {/* Manual Release Notice Banner */}
          <div className="bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-900/50 rounded-2xl p-4 flex items-start gap-3">
            <Info className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
            <div className="text-xs space-y-0.5">
              <p className="font-extrabold text-amber-950 dark:text-amber-200">
                {rules.manualReleaseNote || 'Funds are released manually for now'}
              </p>
              <p className="text-amber-800/80 dark:text-amber-300/80">
                When a customer accepts an approved offer, verify your offline/manual release and create the loan record below. Repayments are tracked manually via Mark as Paid or Mark as Overdue.
              </p>
            </div>
          </div>

          {/* Summary Numbers */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <div className="bg-white dark:bg-zinc-900 border border-gray-200 dark:border-zinc-800 rounded-2xl p-4">
              <p className="text-[11px] font-bold uppercase text-gray-500 dark:text-zinc-400">
                Active Loans
              </p>
              <p className="text-xl font-extrabold text-gray-900 dark:text-white mt-1 tabular-nums">
                {loanStats.activeCount}
              </p>
            </div>
            <div className="bg-white dark:bg-zinc-900 border border-gray-200 dark:border-zinc-800 rounded-2xl p-4">
              <p className="text-[11px] font-bold uppercase text-gray-500 dark:text-zinc-400">
                Outstanding Principal
              </p>
              <p className="text-xl font-extrabold text-gray-900 dark:text-white mt-1 tabular-nums">
                {formatCurrency(loanStats.activeTotal)}
              </p>
            </div>
            <div className="bg-white dark:bg-zinc-900 border border-gray-200 dark:border-zinc-800 rounded-2xl p-4">
              <p className="text-[11px] font-bold uppercase text-gray-500 dark:text-zinc-400">
                Overdue
              </p>
              <p className="text-xl font-extrabold text-red-600 dark:text-red-400 mt-1 tabular-nums">
                {loanStats.overdueCount}
              </p>
            </div>
            <div className="bg-white dark:bg-zinc-900 border border-gray-200 dark:border-zinc-800 rounded-2xl p-4">
              <p className="text-[11px] font-bold uppercase text-gray-500 dark:text-zinc-400">
                Paid
              </p>
              <p className="text-xl font-extrabold text-emerald-600 dark:text-emerald-400 mt-1 tabular-nums">
                {loanStats.paidCount}
              </p>
            </div>
          </div>

          {/* Accepted Applications Queue */}
          {acceptedReadyApps.length > 0 && (
            <div className="bg-white dark:bg-zinc-900 border border-amber-300 dark:border-amber-800 rounded-2xl p-4 space-y-3">
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-extrabold text-gray-900 dark:text-white flex items-center gap-2">
                  <Clock className="w-4 h-4 text-amber-500" />
                  <span>Accepted Offers Ready to Release ({acceptedReadyApps.length})</span>
                </h2>
              </div>

              <div className="divide-y divide-gray-100 dark:divide-zinc-800">
                {acceptedReadyApps.map((app) => (
                  <div
                    key={app.id}
                    className="py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                  >
                    <div className="text-xs">
                      <p className="font-bold text-gray-900 dark:text-white">
                        {app.customerName}{' '}
                        <span className="font-normal text-gray-500 tabular-nums">
                          {app.customerPhone ? `· ${app.customerPhone}` : ''}
                        </span>
                      </p>
                      <p className="text-gray-600 dark:text-zinc-400 mt-0.5 tabular-nums">
                        Accepted{' '}
                        <span className="font-extrabold text-gray-900 dark:text-white">
                          {formatCurrency(
                            app.acceptedAmount || app.approvedAmount || app.requestedAmount
                          )}
                        </span>{' '}
                        for{' '}
                        <span className="font-bold">
                          {app.acceptedTermMonths ||
                            app.preferredTermMonths ||
                            app.termsOffered?.[0] ||
                            3}{' '}
                          months
                        </span>
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => openCreateLoanModal(app)}
                      className="delivio-btn-yellow px-3.5 py-2 rounded-xl text-xs font-extrabold whitespace-nowrap self-start sm:self-auto"
                    >
                      Create loan from accepted application
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Filter & Search Bar */}
          <div className="bg-white dark:bg-zinc-900 border border-gray-200 dark:border-zinc-800 rounded-2xl p-3.5 sm:p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2">
              {(
                [
                  { id: 'all', label: `All (${loanRecords.length})` },
                  { id: 'active', label: `Active (${loanStats.activeCount})` },
                  { id: 'overdue', label: `Overdue (${loanStats.overdueCount})` },
                  { id: 'paid', label: `Paid (${loanStats.paidCount})` }
                ] as const
              ).map((f) => (
                <button
                  key={f.id}
                  type="button"
                  onClick={() => setLoanStatusFilter(f.id)}
                  className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-colors ${
                    loanStatusFilter === f.id
                      ? 'bg-gray-900 text-white dark:bg-amber-400 dark:text-black'
                      : 'bg-gray-100 dark:bg-zinc-800 text-gray-600 dark:text-zinc-300 hover:bg-gray-200 dark:hover:bg-zinc-700'
                  }`}
                >
                  {f.label}
                </button>
              ))}
            </div>

            <div className="relative w-full sm:w-64">
              <Search className="w-3.5 h-3.5 text-gray-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={loanSearch}
                onChange={(e) => setLoanSearch(e.target.value)}
                placeholder="Search customer or reference..."
                className="w-full pl-8 pr-8 py-2 rounded-xl border border-gray-200 dark:border-zinc-700 bg-white dark:bg-zinc-800 text-xs text-gray-900 dark:text-white"
              />
            </div>
          </div>

          {/* Loans Table */}
          <div className="bg-white dark:bg-zinc-900 border border-gray-200 dark:border-zinc-800 rounded-2xl overflow-hidden">
            {filteredLoans.length === 0 ? (
              <div className="p-12 text-center text-xs text-gray-400">
                No loan records found.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-gray-100 dark:border-zinc-800 bg-gray-50/70 dark:bg-zinc-950/60 text-[11px] font-bold uppercase tracking-wider text-gray-500 dark:text-zinc-400">
                      <th className="py-3 px-4">Borrower</th>
                      <th className="py-3 px-3 text-right">Amount</th>
                      <th className="py-3 px-3">Term</th>
                      <th className="py-3 px-3">Released / Due</th>
                      <th className="py-3 px-3">Status</th>
                      <th className="py-3 px-4 text-right">Manual Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-gray-100 dark:divide-zinc-800 text-xs">
                    {filteredLoans.map((loan) => {
                      const isUpdating = updatingLoanId === loan.id;
                      return (
                        <tr
                          key={loan.id}
                          className="hover:bg-gray-50/70 dark:hover:bg-zinc-800/40 transition-colors"
                        >
                          <td className="py-3 px-4">
                            <p className="font-bold text-gray-900 dark:text-white">
                              {loan.customerName}
                            </p>
                            <p className="text-[11px] text-gray-500 dark:text-zinc-400 tabular-nums">
                              {loan.customerPhone || loan.customerId}
                              {loan.referenceNumber ? ` · Ref ${loan.referenceNumber}` : ''}
                            </p>
                          </td>
                          <td className="py-3 px-3 text-right font-extrabold tabular-nums text-gray-900 dark:text-white">
                            {formatCurrency(loan.amount)}
                          </td>
                          <td className="py-3 px-3 tabular-nums">
                            <p className="font-semibold text-gray-800 dark:text-zinc-200">
                              {loan.termMonths} {loan.termMonths === 1 ? 'month' : 'months'}
                            </p>
                            {loan.interestNote && (
                              <p className="text-[11px] text-gray-500 dark:text-zinc-400 line-clamp-1">
                                {loan.interestNote}
                              </p>
                            )}
                          </td>
                          <td className="py-3 px-3 text-[11px] text-gray-600 dark:text-zinc-400 tabular-nums">
                            <p>Released: {formatShortDate(loan.disbursedAt || loan.createdAt)}</p>
                            <p>Due: {formatShortDate(loan.dueAt)}</p>
                          </td>
                          <td className="py-3 px-3">
                            {loan.status === 'paid' ? (
                              <div>
                                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-bold bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300">
                                  <CheckCircle2 className="w-3 h-3" />
                                  <span>Paid</span>
                                </span>
                                {loan.paidAt && (
                                  <p className="text-[10px] text-gray-400 mt-0.5 tabular-nums">
                                    {formatShortDate(loan.paidAt)}
                                  </p>
                                )}
                              </div>
                            ) : loan.status === 'overdue' ? (
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-bold bg-red-100 text-red-700 dark:bg-red-950/60 dark:text-red-300">
                                <AlertTriangle className="w-3 h-3" />
                                <span>Overdue</span>
                              </span>
                            ) : (
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-bold bg-sky-100 text-sky-800 dark:bg-sky-950/60 dark:text-sky-300">
                                <Clock className="w-3 h-3" />
                                <span>Active</span>
                              </span>
                            )}
                          </td>
                          <td className="py-3 px-4 text-right whitespace-nowrap">
                            <div className="inline-flex items-center gap-1.5">
                              {loan.status !== 'paid' && (
                                <button
                                  type="button"
                                  disabled={isUpdating}
                                  onClick={() => handleUpdateLoanStatus(loan, 'paid')}
                                  className="px-2.5 py-1.5 rounded-lg bg-emerald-600 text-white text-[11px] font-bold hover:bg-emerald-700 disabled:opacity-50"
                                >
                                  Mark as Paid
                                </button>
                              )}
                              {loan.status === 'active' && (
                                <button
                                  type="button"
                                  disabled={isUpdating}
                                  onClick={() => handleUpdateLoanStatus(loan, 'overdue')}
                                  className="px-2.5 py-1.5 rounded-lg border border-red-200 dark:border-red-900/50 text-red-600 dark:text-red-400 text-[11px] font-bold hover:bg-red-50 dark:hover:bg-red-950/40 disabled:opacity-50"
                                >
                                  Mark as Overdue
                                </button>
                              )}
                              {loan.status !== 'active' && (
                                <button
                                  type="button"
                                  disabled={isUpdating}
                                  onClick={() => handleUpdateLoanStatus(loan, 'active')}
                                  className="px-2.5 py-1.5 rounded-lg border border-gray-200 dark:border-zinc-700 text-gray-700 dark:text-zinc-300 text-[11px] font-bold hover:bg-gray-100 dark:hover:bg-zinc-800 disabled:opacity-50"
                                >
                                  Set Active
                                </button>
                              )}
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {/* ================= TAB 4: SETTINGS ================= */}
      {activeTab === 'settings' && (
        <form
          onSubmit={handleSaveRules}
          className="bg-white dark:bg-zinc-900 border border-gray-200 dark:border-zinc-800 rounded-2xl p-5 sm:p-6 space-y-6 max-w-3xl"
        >
          <div className="flex items-center justify-between border-b border-gray-100 dark:border-zinc-800 pb-4">
            <div>
              <h2 className="text-base font-extrabold text-gray-900 dark:text-white">
                Loan Eligibility & Default Offer Settings
              </h2>
              <p className="text-xs text-gray-500 dark:text-zinc-400 mt-0.5">
                Stored in <code className="font-mono">settings/loanRules</code>
              </p>
            </div>
            <button
              type="submit"
              disabled={savingRules}
              className="delivio-btn-yellow px-4 py-2 rounded-xl text-xs font-extrabold flex items-center gap-1.5"
            >
              {savingRules ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Save className="w-3.5 h-3.5" />
              )}
              <span>Save Settings</span>
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div>
              <label className="block text-xs font-bold text-gray-700 dark:text-zinc-300 mb-1.5">
                Minimum purchases (₱)
              </label>
              <input
                type="number"
                min={0}
                step={100}
                value={rules.minPurchaseAmount}
                onChange={(e) =>
                  setRules((p) => ({ ...p, minPurchaseAmount: Number(e.target.value) }))
                }
                className="w-full px-3.5 py-2 rounded-xl border border-gray-200 dark:border-zinc-700 bg-white dark:bg-zinc-800 text-xs font-bold tabular-nums"
              />
            </div>

            <div>
              <label className="block text-xs font-bold text-gray-700 dark:text-zinc-300 mb-1.5">
                Or min completed orders
              </label>
              <input
                type="number"
                min={0}
                step={1}
                value={rules.minCompletedOrders}
                onChange={(e) =>
                  setRules((p) => ({ ...p, minCompletedOrders: Number(e.target.value) }))
                }
                className="w-full px-3.5 py-2 rounded-xl border border-gray-200 dark:border-zinc-700 bg-white dark:bg-zinc-800 text-xs font-bold tabular-nums"
              />
            </div>

            <div>
              <label className="block text-xs font-bold text-gray-700 dark:text-zinc-300 mb-1.5">
                Maximum cancellations
              </label>
              <input
                type="number"
                min={0}
                step={1}
                value={rules.maxCancellations}
                onChange={(e) =>
                  setRules((p) => ({ ...p, maxCancellations: Number(e.target.value) }))
                }
                className="w-full px-3.5 py-2 rounded-xl border border-gray-200 dark:border-zinc-700 bg-white dark:bg-zinc-800 text-xs font-bold tabular-nums"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-2 border-t border-gray-100 dark:border-zinc-800">
            <div>
              <label className="block text-xs font-bold text-gray-700 dark:text-zinc-300 mb-1.5">
                Default Offer Max Amount (₱)
              </label>
              <input
                type="number"
                min={100}
                step={100}
                value={rules.defaultMaxAmount}
                onChange={(e) =>
                  setRules((p) => ({ ...p, defaultMaxAmount: Number(e.target.value) }))
                }
                className="w-full px-3.5 py-2 rounded-xl border border-gray-200 dark:border-zinc-700 bg-white dark:bg-zinc-800 text-xs font-bold tabular-nums"
              />
            </div>

            <div>
              <label className="block text-xs font-bold text-gray-700 dark:text-zinc-300 mb-1.5">
                Default Loan Terms (months)
              </label>
              <div className="flex flex-wrap gap-2">
                {LOAN_TERM_OPTIONS.map((term) => {
                  const active = rules.defaultTerms.includes(term);
                  return (
                    <button
                      key={term}
                      type="button"
                      onClick={() =>
                        toggleTermOption(term, rules.defaultTerms, (next) =>
                          setRules((p) => ({ ...p, defaultTerms: next }))
                        )
                      }
                      className={`px-3 py-1.5 rounded-lg text-xs font-bold border transition-colors ${
                        active
                          ? 'border-amber-400 bg-amber-400 text-black'
                          : 'border-gray-200 dark:border-zinc-700 text-gray-600 dark:text-zinc-400'
                      }`}
                    >
                      {term} mo
                    </button>
                  );
                })}
              </div>
            </div>
          </div>

          <div>
            <label className="block text-xs font-bold text-gray-700 dark:text-zinc-300 mb-1.5">
              Default Interest / Terms Note
            </label>
            <textarea
              rows={2}
              value={rules.defaultInterestNote}
              onChange={(e) =>
                setRules((p) => ({ ...p, defaultInterestNote: e.target.value }))
              }
              className="w-full px-3.5 py-2 rounded-xl border border-gray-200 dark:border-zinc-700 bg-white dark:bg-zinc-800 text-xs"
            />
          </div>

          <div>
            <label className="block text-xs font-bold text-gray-700 dark:text-zinc-300 mb-1.5">
              Manual Release Notice
            </label>
            <input
              type="text"
              value={rules.manualReleaseNote}
              onChange={(e) => setRules((p) => ({ ...p, manualReleaseNote: e.target.value }))}
              className="w-full px-3.5 py-2 rounded-xl border border-gray-200 dark:border-zinc-700 bg-white dark:bg-zinc-800 text-xs"
            />
          </div>
        </form>
      )}

      {/* ================= CUSTOMER ORDER HISTORY DRAWER ================= */}
      {drawerStats && (
        <div className="fixed inset-0 z-50 flex justify-end bg-black/50 backdrop-blur-xs">
          <div className="w-full max-w-xl bg-white dark:bg-zinc-900 h-full shadow-2xl border-l border-gray-200 dark:border-zinc-800 flex flex-col">
            <div className="p-5 border-b border-gray-100 dark:border-zinc-800 flex items-center justify-between gap-3">
              <div>
                <h3 className="text-base font-extrabold text-gray-900 dark:text-white">
                  {drawerStats.customer.name}
                </h3>
                <p className="text-xs text-gray-500 dark:text-zinc-400 tabular-nums">
                  {drawerStats.customer.phone || drawerStats.customer.email || drawerStats.customer.uid}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setDrawerCustomerId(null)}
                className="p-1.5 rounded-lg text-gray-400 hover:text-gray-700 dark:hover:text-zinc-200"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-5 overflow-y-auto space-y-5 flex-1">
              {/* Period Metrics */}
              <div className="grid grid-cols-3 gap-3">
                <div className="p-3 rounded-xl bg-gray-50 dark:bg-zinc-950 border border-gray-200 dark:border-zinc-800">
                  <p className="text-[11px] font-semibold text-gray-500">Completed ({fromDate}–{toDate})</p>
                  <p className="text-base font-extrabold text-gray-900 dark:text-white tabular-nums mt-0.5">
                    {drawerStats.completedCount}
                  </p>
                </div>
                <div className="p-3 rounded-xl bg-gray-50 dark:bg-zinc-950 border border-gray-200 dark:border-zinc-800">
                  <p className="text-[11px] font-semibold text-gray-500">Total Purchases</p>
                  <p className="text-base font-extrabold text-gray-900 dark:text-white tabular-nums mt-0.5">
                    {formatCurrency(drawerStats.totalPurchase)}
                  </p>
                </div>
                <div className="p-3 rounded-xl bg-gray-50 dark:bg-zinc-950 border border-gray-200 dark:border-zinc-800">
                  <p className="text-[11px] font-semibold text-gray-500">Cancelled</p>
                  <p className="text-base font-extrabold text-gray-900 dark:text-white tabular-nums mt-0.5">
                    {drawerStats.cancelledCount}
                  </p>
                </div>
              </div>

              {/* Quick Loan Offer Status */}
              <div className="p-3.5 rounded-xl border border-gray-200 dark:border-zinc-800 flex items-center justify-between gap-3">
                <div className="text-xs">
                  <p className="font-bold text-gray-900 dark:text-white">
                    {drawerStats.offer?.enabled
                      ? `Active loan offer: up to ${formatCurrency(drawerStats.offer.maxAmount)}`
                      : 'No active loan offer'}
                  </p>
                  {drawerStats.offer?.enabled && (
                    <p className="text-[11px] text-gray-500 dark:text-zinc-400 mt-0.5">
                      Terms: {drawerStats.offer.terms.join(', ')} months
                    </p>
                  )}
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => openSingleOfferModal(drawerStats.customer, drawerStats.offer)}
                    className="px-3 py-1.5 rounded-lg bg-amber-400 text-black text-xs font-bold"
                  >
                    {drawerStats.offer?.enabled ? 'Edit offer' : 'Offer a loan'}
                  </button>
                  {drawerStats.offer?.enabled && (
                    <button
                      type="button"
                      onClick={() => handleRemoveOffer(drawerStats.customer)}
                      className="px-3 py-1.5 rounded-lg border border-red-200 text-red-600 text-xs font-bold"
                    >
                      Remove
                    </button>
                  )}
                </div>
              </div>

              {/* Order History Table */}
              <div className="space-y-2">
                <h4 className="text-xs font-extrabold uppercase tracking-wider text-gray-500 dark:text-zinc-400">
                  Order History ({drawerStats.allOrders.length} total)
                </h4>
                {drawerStats.allOrders.length === 0 ? (
                  <p className="text-xs text-gray-400 py-6 text-center">No orders placed yet.</p>
                ) : (
                  <div className="border border-gray-200 dark:border-zinc-800 rounded-xl divide-y divide-gray-100 dark:divide-zinc-800">
                    {drawerStats.allOrders.map((ord) => (
                      <div key={ord.id} className="p-3 flex items-center justify-between gap-3 text-xs">
                        <div className="min-w-0">
                          <p className="font-bold text-gray-900 dark:text-white truncate">
                            #{ord.orderNumber || ord.id.slice(0, 6)} · {ord.serviceType}
                            {ord.merchantName ? ` (${ord.merchantName})` : ''}
                          </p>
                          <p className="text-[11px] text-gray-500 dark:text-zinc-400 tabular-nums">
                            {formatTimestamp(ord.createdAt)} · {ord.paymentMethod}
                          </p>
                        </div>
                        <div className="text-right shrink-0">
                          <p className="font-extrabold text-gray-900 dark:text-white tabular-nums">
                            {formatCurrency(ord.fees.total)}
                          </p>
                          <span
                            className={`text-[11px] font-bold ${
                              ord.status === 'Completed' || ord.status === 'Delivered'
                                ? 'text-emerald-600 dark:text-emerald-400'
                                : ord.status === 'Cancelled'
                                ? 'text-red-600 dark:text-red-400'
                                : 'text-amber-600 dark:text-amber-400'
                            }`}
                          >
                            {ord.status}
                          </span>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ================= OFFER LOAN MODAL (SINGLE / BATCH) ================= */}
      {offerModalState.open && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-xs">
          <div className="w-full max-w-md bg-white dark:bg-zinc-900 rounded-2xl border border-gray-200 dark:border-zinc-800 shadow-2xl p-6 space-y-4">
            <div className="flex items-center justify-between">
              <div>
                <h3 className="text-base font-extrabold text-gray-900 dark:text-white">
                  {offerModalState.mode === 'batch'
                    ? `Offer a Loan to ${offerModalState.targetIds?.length} Customer(s)`
                    : `Offer a Loan · ${offerModalState.targetCustomer?.name}`}
                </h3>
                <p className="text-xs text-gray-500 mt-0.5">
                  Writes loanOffers/{'{uid}'} with enabled = true
                </p>
              </div>
              <button
                type="button"
                onClick={() => setOfferModalState({ open: false, mode: 'single' })}
                className="p-1.5 text-gray-400 hover:text-gray-600 rounded-lg"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleConfirmOffer} className="space-y-4">
              <div>
                <label className="block text-xs font-bold text-gray-700 dark:text-zinc-300 mb-1">
                  Maximum Loan Amount (₱)
                </label>
                <input
                  type="number"
                  min={100}
                  step={100}
                  required
                  value={offerMaxAmount}
                  onChange={(e) => setOfferMaxAmount(Number(e.target.value))}
                  className="w-full px-3.5 py-2 rounded-xl border border-gray-200 dark:border-zinc-700 bg-white dark:bg-zinc-800 text-xs font-bold tabular-nums"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-gray-700 dark:text-zinc-300 mb-1.5">
                  Available Terms (months)
                </label>
                <div className="flex flex-wrap gap-2">
                  {LOAN_TERM_OPTIONS.map((term) => {
                    const active = offerTerms.includes(term);
                    return (
                      <button
                        key={term}
                        type="button"
                        onClick={() => toggleTermOption(term, offerTerms, setOfferTerms)}
                        className={`px-3 py-1.5 rounded-lg text-xs font-bold border transition-colors ${
                          active
                            ? 'border-amber-400 bg-amber-400 text-black'
                            : 'border-gray-200 dark:border-zinc-700 text-gray-600 dark:text-zinc-400'
                        }`}
                      >
                        {term} {term === 1 ? 'month' : 'months'}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div>
                <label className="block text-xs font-bold text-gray-700 dark:text-zinc-300 mb-1">
                  Interest & Terms Note
                </label>
                <textarea
                  rows={2}
                  value={offerInterestNote}
                  onChange={(e) => setOfferInterestNote(e.target.value)}
                  className="w-full px-3.5 py-2 rounded-xl border border-gray-200 dark:border-zinc-700 bg-white dark:bg-zinc-800 text-xs"
                />
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setOfferModalState({ open: false, mode: 'single' })}
                  className="px-4 py-2 rounded-xl border border-gray-200 dark:border-zinc-700 text-xs font-bold text-gray-700 dark:text-zinc-300"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={submittingOffer}
                  className="delivio-btn-yellow px-4 py-2 rounded-xl text-xs font-extrabold flex items-center gap-1.5"
                >
                  {submittingOffer && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  <span>Send Loan Offer</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ================= APPLICATION REVIEW MODAL ================= */}
      {selectedApp && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-xs">
          <div className="w-full max-w-2xl max-h-[90vh] bg-white dark:bg-zinc-900 rounded-2xl border border-gray-200 dark:border-zinc-800 shadow-2xl flex flex-col overflow-hidden">
            <div className="p-5 border-b border-gray-100 dark:border-zinc-800 flex items-center justify-between">
              <div>
                <h3 className="text-base font-extrabold text-gray-900 dark:text-white">
                  Loan Application · {selectedApp.customerName}
                </h3>
                <p className="text-xs text-gray-500 mt-0.5">
                  Submitted {formatTimestamp(selectedApp.createdAt)} · Status:{' '}
                  <span className="font-bold capitalize">{selectedApp.status}</span>
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  setSelectedApp(null);
                  setReviewMode(null);
                }}
                className="p-1.5 text-gray-400 hover:text-gray-600 rounded-lg"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-5 overflow-y-auto space-y-5 text-xs">
              {/* Customer Purchase Summary */}
              {(() => {
                const st = customerStatsById.get(selectedApp.customerId);
                if (!st) return null;
                return (
                  <div className="p-3.5 rounded-xl bg-gray-50 dark:bg-zinc-950 border border-gray-200 dark:border-zinc-800 flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <p className="font-extrabold text-gray-900 dark:text-white">
                        Period Order Summary ({fromDate} to {toDate})
                      </p>
                      <p className="text-[11px] text-gray-500 dark:text-zinc-400 tabular-nums mt-0.5">
                        Completed: {st.completedCount} · Purchases: {formatCurrency(st.totalPurchase)} · Cancelled: {st.cancelledCount}
                      </p>
                    </div>
                    <span
                      className={`px-2.5 py-0.5 rounded-full text-[11px] font-bold ${
                        st.isQualified
                          ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300'
                          : 'bg-gray-200 text-gray-700 dark:bg-zinc-800 dark:text-zinc-300'
                      }`}
                    >
                      {st.isQualified ? 'Qualified' : 'Not qualified'}
                    </span>
                  </div>
                );
              })()}

              {/* Form Fields */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                <div className="p-3 rounded-xl border border-gray-100 dark:border-zinc-800">
                  <p className="text-[11px] text-gray-500">Requested Amount</p>
                  <p className="font-extrabold text-sm text-gray-900 dark:text-white tabular-nums mt-0.5">
                    {formatCurrency(selectedApp.requestedAmount)}
                  </p>
                </div>
                <div className="p-3 rounded-xl border border-gray-100 dark:border-zinc-800">
                  <p className="text-[11px] text-gray-500">Preferred Term</p>
                  <p className="font-bold text-gray-900 dark:text-white mt-0.5">
                    {selectedApp.preferredTermMonths
                      ? `${selectedApp.preferredTermMonths} months`
                      : 'Not specified'}
                  </p>
                </div>
                <div className="p-3 rounded-xl border border-gray-100 dark:border-zinc-800">
                  <p className="text-[11px] text-gray-500">Phone / Email</p>
                  <p className="font-semibold text-gray-900 dark:text-white mt-0.5 tabular-nums">
                    {selectedApp.customerPhone || '—'} · {selectedApp.customerEmail || '—'}
                  </p>
                </div>
                <div className="p-3 rounded-xl border border-gray-100 dark:border-zinc-800">
                  <p className="text-[11px] text-gray-500">Employment & Monthly Income</p>
                  <p className="font-semibold text-gray-900 dark:text-white mt-0.5">
                    {selectedApp.employmentInfo || '—'}
                    {selectedApp.monthlyIncome
                      ? ` · ${formatCurrency(selectedApp.monthlyIncome)}/mo`
                      : ''}
                  </p>
                </div>
                <div className="p-3 rounded-xl border border-gray-100 dark:border-zinc-800 sm:col-span-2">
                  <p className="text-[11px] text-gray-500">Address & ID</p>
                  <p className="font-semibold text-gray-900 dark:text-white mt-0.5">
                    {selectedApp.address || '—'}
                    {selectedApp.idType || selectedApp.idNumber
                      ? ` · ${selectedApp.idType || 'ID'} ${selectedApp.idNumber || ''}`
                      : ''}
                  </p>
                </div>
                <div className="p-3 rounded-xl border border-gray-100 dark:border-zinc-800 sm:col-span-2">
                  <p className="text-[11px] text-gray-500">Purpose & Applicant Notes</p>
                  <p className="font-semibold text-gray-900 dark:text-white mt-0.5">
                    {selectedApp.purpose || '—'}
                  </p>
                  {selectedApp.notes && (
                    <p className="text-gray-600 dark:text-zinc-400 mt-1">{selectedApp.notes}</p>
                  )}
                </div>
              </div>

              {/* Mode Switch Buttons */}
              {!reviewMode && (
                <div className="flex flex-wrap items-center justify-end gap-2 pt-2 border-t border-gray-100 dark:border-zinc-800">
                  <button
                    type="button"
                    onClick={() => setReviewMode('decline')}
                    className="px-4 py-2 rounded-xl border border-red-200 dark:border-red-900/50 text-red-600 dark:text-red-400 font-bold flex items-center gap-1.5 hover:bg-red-50 dark:hover:bg-red-950/40"
                  >
                    <XCircle className="w-4 h-4" />
                    <span>Decline</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setReviewMode('approve')}
                    className="delivio-btn-yellow px-4 py-2 rounded-xl font-extrabold flex items-center gap-1.5"
                  >
                    <Check className="w-4 h-4" />
                    <span>Approve Application</span>
                  </button>
                </div>
              )}

              {/* Approve Form */}
              {reviewMode === 'approve' && (
                <form
                  onSubmit={handleConfirmApprove}
                  className="p-4 rounded-xl bg-emerald-50/60 dark:bg-emerald-950/20 border border-emerald-200 dark:border-emerald-900/50 space-y-3.5"
                >
                  <h4 className="font-extrabold text-emerald-900 dark:text-emerald-300">
                    Approve Loan Application
                  </h4>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-[11px] font-bold text-gray-700 dark:text-zinc-300 mb-1">
                        Approved Amount (₱)
                      </label>
                      <input
                        type="number"
                        min={100}
                        step={100}
                        required
                        value={approveAmount}
                        onChange={(e) => setApproveAmount(Number(e.target.value))}
                        className="w-full px-3 py-2 rounded-lg border border-gray-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 font-bold tabular-nums"
                      />
                    </div>

                    <div>
                      <label className="block text-[11px] font-bold text-gray-700 dark:text-zinc-300 mb-1">
                        Terms Offered (months)
                      </label>
                      <div className="flex flex-wrap gap-1.5">
                        {LOAN_TERM_OPTIONS.map((term) => {
                          const active = approveTerms.includes(term);
                          return (
                            <button
                              key={term}
                              type="button"
                              onClick={() => toggleTermOption(term, approveTerms, setApproveTerms)}
                              className={`px-2.5 py-1.5 rounded-lg text-xs font-bold border ${
                                active
                                  ? 'border-amber-400 bg-amber-400 text-black'
                                  : 'border-gray-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-gray-600 dark:text-zinc-400'
                              }`}
                            >
                              {term} mo
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  </div>

                  <div>
                    <label className="block text-[11px] font-bold text-gray-700 dark:text-zinc-300 mb-1">
                      Interest / Repayment Note
                    </label>
                    <input
                      type="text"
                      value={approveInterestNote}
                      onChange={(e) => setApproveInterestNote(e.target.value)}
                      className="w-full px-3 py-2 rounded-lg border border-gray-200 dark:border-zinc-700 bg-white dark:bg-zinc-900"
                    />
                  </div>

                  <div>
                    <label className="block text-[11px] font-bold text-gray-700 dark:text-zinc-300 mb-1">
                      Admin Note (optional)
                    </label>
                    <textarea
                      rows={2}
                      value={approveAdminNote}
                      onChange={(e) => setApproveAdminNote(e.target.value)}
                      placeholder="Note for the applicant or team..."
                      className="w-full px-3 py-2 rounded-lg border border-gray-200 dark:border-zinc-700 bg-white dark:bg-zinc-900"
                    />
                  </div>

                  <div className="flex justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => setReviewMode(null)}
                      className="px-3.5 py-1.5 rounded-lg border border-gray-200 dark:border-zinc-700 font-bold"
                    >
                      Back
                    </button>
                    <button
                      type="submit"
                      disabled={submittingReview}
                      className="px-4 py-1.5 rounded-lg bg-emerald-600 text-white font-bold flex items-center gap-1.5 hover:bg-emerald-700"
                    >
                      {submittingReview && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                      <span>Confirm Approval</span>
                    </button>
                  </div>
                </form>
              )}

              {/* Decline Form */}
              {reviewMode === 'decline' && (
                <form
                  onSubmit={handleConfirmDecline}
                  className="p-4 rounded-xl bg-red-50/60 dark:bg-red-950/20 border border-red-200 dark:border-red-900/50 space-y-3.5"
                >
                  <h4 className="font-extrabold text-red-900 dark:text-red-300">
                    Decline Application & Set Reapply Date
                  </h4>

                  <div className="space-y-2">
                    <label className="block text-[11px] font-bold text-gray-700 dark:text-zinc-300">
                      Customer can reapply after (syncs loanOffers/{'{uid}'}.reapplyAfter)
                    </label>
                    <div className="flex flex-wrap items-center gap-2">
                      {[7, 30, 60, 90].map((days) => {
                        const targetYmd = toLocalYmd(addDaysLocal(new Date(), days));
                        return (
                          <button
                            key={days}
                            type="button"
                            onClick={() => setDeclineReapplyDate(targetYmd)}
                            className={`px-2.5 py-1.5 rounded-lg text-xs font-bold border ${
                              declineReapplyDate === targetYmd
                                ? 'border-red-500 bg-red-600 text-white'
                                : 'border-gray-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-gray-700 dark:text-zinc-300'
                            }`}
                          >
                            +{days} days
                          </button>
                        );
                      })}
                      <input
                        type="date"
                        required
                        value={declineReapplyDate}
                        onChange={(e) => setDeclineReapplyDate(e.target.value)}
                        className="px-3 py-1.5 rounded-lg border border-gray-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 font-bold tabular-nums"
                      />
                    </div>
                  </div>

                  <div>
                    <label className="block text-[11px] font-bold text-gray-700 dark:text-zinc-300 mb-1">
                      Message to Applicant (optional)
                    </label>
                    <textarea
                      rows={2}
                      value={declineReason}
                      onChange={(e) => setDeclineReason(e.target.value)}
                      placeholder="Optional reason or guidance before reapplying..."
                      className="w-full px-3 py-2 rounded-lg border border-gray-200 dark:border-zinc-700 bg-white dark:bg-zinc-900"
                    />
                  </div>

                  <div className="flex justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => setReviewMode(null)}
                      className="px-3.5 py-1.5 rounded-lg border border-gray-200 dark:border-zinc-700 font-bold"
                    >
                      Back
                    </button>
                    <button
                      type="submit"
                      disabled={submittingReview}
                      className="px-4 py-1.5 rounded-lg bg-red-600 text-white font-bold flex items-center gap-1.5 hover:bg-red-700"
                    >
                      {submittingReview && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                      <span>Confirm Decline</span>
                    </button>
                  </div>
                </form>
              )}
            </div>
          </div>
        </div>
      )}

      {/* ================= CREATE LOAN FROM ACCEPTED APPLICATION MODAL ================= */}
      {createLoanApp && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-xs">
          <div className="w-full max-w-md bg-white dark:bg-zinc-900 rounded-2xl border border-gray-200 dark:border-zinc-800 shadow-2xl p-6 space-y-4">
            <div className="flex items-center justify-between">
              <div>
                <h3 className="text-base font-extrabold text-gray-900 dark:text-white">
                  Create Loan · {createLoanApp.customerName}
                </h3>
                <p className="text-xs text-gray-500 mt-0.5">
                  {rules.manualReleaseNote || 'Funds are released manually for now'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setCreateLoanApp(null)}
                className="p-1.5 text-gray-400 hover:text-gray-600 rounded-lg"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleConfirmCreateLoan} className="space-y-3.5 text-xs">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-bold text-gray-700 dark:text-zinc-300 mb-1">
                    Principal Amount (₱)
                  </label>
                  <input
                    type="number"
                    min={100}
                    step={50}
                    required
                    value={createLoanAmount}
                    onChange={(e) => setCreateLoanAmount(Number(e.target.value))}
                    className="w-full px-3 py-2 rounded-xl border border-gray-200 dark:border-zinc-700 bg-white dark:bg-zinc-800 font-bold tabular-nums"
                  />
                </div>
                <div>
                  <label className="block font-bold text-gray-700 dark:text-zinc-300 mb-1">
                    Term (months)
                  </label>
                  <select
                    value={createLoanTerm}
                    onChange={(e) => {
                      const nextTerm = Number(e.target.value);
                      setCreateLoanTerm(nextTerm);
                      setCreateLoanDueDate(toLocalYmd(addMonthsLocal(new Date(), nextTerm)));
                    }}
                    className="w-full px-3 py-2 rounded-xl border border-gray-200 dark:border-zinc-700 bg-white dark:bg-zinc-800 font-bold"
                  >
                    {LOAN_TERM_OPTIONS.map((t) => (
                      <option key={t} value={t}>
                        {t} {t === 1 ? 'month' : 'months'}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div>
                <label className="block font-bold text-gray-700 dark:text-zinc-300 mb-1">
                  Due Date
                </label>
                <input
                  type="date"
                  required
                  value={createLoanDueDate}
                  onChange={(e) => setCreateLoanDueDate(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl border border-gray-200 dark:border-zinc-700 bg-white dark:bg-zinc-800 font-bold tabular-nums"
                />
              </div>

              <div>
                <label className="block font-bold text-gray-700 dark:text-zinc-300 mb-1">
                  Manual Release Reference # (optional)
                </label>
                <input
                  type="text"
                  value={createLoanRef}
                  onChange={(e) => setCreateLoanRef(e.target.value)}
                  placeholder="e.g. GCash / Bank Ref #"
                  className="w-full px-3 py-2 rounded-xl border border-gray-200 dark:border-zinc-700 bg-white dark:bg-zinc-800"
                />
              </div>

              <div>
                <label className="block font-bold text-gray-700 dark:text-zinc-300 mb-1">
                  Disbursement Note (optional)
                </label>
                <input
                  type="text"
                  value={createLoanNote}
                  onChange={(e) => setCreateLoanNote(e.target.value)}
                  placeholder="Manual payout notes..."
                  className="w-full px-3 py-2 rounded-xl border border-gray-200 dark:border-zinc-700 bg-white dark:bg-zinc-800"
                />
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setCreateLoanApp(null)}
                  className="px-4 py-2 rounded-xl border border-gray-200 dark:border-zinc-700 font-bold"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={creatingLoan}
                  className="delivio-btn-yellow px-4 py-2 rounded-xl font-extrabold flex items-center gap-1.5"
                >
                  {creatingLoan && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  <span>Create Active Loan</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
