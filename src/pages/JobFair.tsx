import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import L from 'leaflet';
import {
  db,
  collection,
  doc,
  getDoc,
  setDoc,
  addDoc,
  updateDoc,
  deleteDoc,
  onSnapshot,
  query,
  orderBy,
  writeBatch
} from '../firebase';
import { useAuth } from '../context/AuthContext';
import { useCity } from '../context/CityContext';
import { useToast } from '../context/ToastContext';
import { logAuditEvent } from '../utils/audit';
import { dateToTs, formatTimestamp, nowTs, parseDate } from '../utils/date';
import { isValidHttpsUrl } from '../utils/posUtils';
import {
  DEFAULT_JOB_FAIR_SETTINGS,
  JOB_APPLICATION_STATUSES,
  JOB_CATEGORIES,
  JOB_SALARY_PERIODS,
  JOB_WORK_TYPES
} from '../constants';
import type {
  JobApplication,
  JobApplicationStatus,
  JobApplyMethod,
  JobFairSettings,
  JobPosting,
  JobReach,
  JobReport,
  JobSalaryPeriod,
  JobStatus,
  JobWorkType,
  Merchant
} from '../types';
import {
  Briefcase,
  Clock,
  FileText,
  Flag,
  Settings as SettingsIcon,
  Plus,
  Search,
  MapPin,
  Globe,
  Star,
  CheckCircle2,
  XCircle,
  ShieldCheck,
  Ban,
  Edit3,
  Trash2,
  Eye,
  Users,
  AlertTriangle,
  Save,
  Loader2,
  X,
  ExternalLink,
  Phone,
  Mail,
  Laptop,
  Building2,
  Map as MapIcon
} from 'lucide-react';
import { ConfirmationModal } from '../components/common/ConfirmationModal';

type JobFairTab = 'jobs' | 'pending' | 'applications' | 'reports' | 'settings';

interface JobFormState {
  title: string;
  company: string;
  cityId: string;
  reach: JobReach;
  remote: boolean;
  workType: JobWorkType;
  category: string;
  salaryMin: string;
  salaryMax: string;
  salaryPeriod: JobSalaryPeriod;
  salaryHidden: boolean;
  vacancies: string;
  description: string;
  requirementsText: string;
  benefitsText: string;
  address: string;
  lat: number;
  lng: number;
  applyMethod: JobApplyMethod;
  applyPhone: string;
  applyEmail: string;
  deadlineDate: string;
  startDate: string;
  expiresDate: string;
  status: JobStatus;
  featured: boolean;
}

function toDateInputValue(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function addDaysToDate(base: Date, days: number): Date {
  const next = new Date(base.getTime());
  next.setDate(next.getDate() + days);
  return next;
}

function parseDateInputToEndOfDay(val: string): Date | null {
  if (!val || !val.trim()) return null;
  const parts = val.split('-').map(Number);
  if (parts.length !== 3 || parts.some((n) => !Number.isFinite(n))) return null;
  return new Date(parts[0], parts[1] - 1, parts[2], 23, 59, 59, 0);
}

function parseDateInputToStartOfDay(val: string): Date | null {
  if (!val || !val.trim()) return null;
  const parts = val.split('-').map(Number);
  if (parts.length !== 3 || parts.some((n) => !Number.isFinite(n))) return null;
  return new Date(parts[0], parts[1] - 1, parts[2], 9, 0, 0, 0);
}

function findBannedWordMatches(text: string, bannedWords: string[]): string[] {
  if (!text || !bannedWords.length) return [];
  const lower = text.toLowerCase();
  return bannedWords.filter((w) => {
    const clean = w.trim().toLowerCase();
    return clean.length > 0 && lower.includes(clean);
  });
}

function formatSalaryLabel(job: JobPosting): string {
  if (job.salary?.hidden) return 'Hidden / Confidential';
  const min = Number(job.salary?.min || 0);
  const max = Number(job.salary?.max || 0);
  const period = job.salary?.period || 'month';
  if (!min && !max) return 'Not specified';
  const fmt = (n: number) => `₱${n.toLocaleString('en-PH')}`;
  if (min && max && min !== max) return `${fmt(min)} – ${fmt(max)} / ${period}`;
  return `${fmt(max || min)} / ${period}`;
}

export const JobFair: React.FC = () => {
  const { adminProfile } = useAuth();
  const { cities } = useCity();
  const { showSuccess, showError } = useToast();
  const [searchParams, setSearchParams] = useSearchParams();

  const validTabs: JobFairTab[] = ['jobs', 'pending', 'applications', 'reports', 'settings'];
  const paramTab = searchParams.get('tab') as JobFairTab | null;
  const [activeTab, setActiveTab] = useState<JobFairTab>(
    paramTab && validTabs.includes(paramTab) ? paramTab : 'jobs'
  );

  useEffect(() => {
    const t = searchParams.get('tab') as JobFairTab | null;
    if (t && validTabs.includes(t) && t !== activeTab) {
      setActiveTab(t);
    }
  }, [searchParams]);

  const switchTab = (tab: JobFairTab) => {
    setActiveTab(tab);
    if (tab === 'jobs') {
      setSearchParams({}, { replace: true });
    } else {
      setSearchParams({ tab }, { replace: true });
    }
  };

  // Firestore live collections
  const [jobs, setJobs] = useState<JobPosting[]>([]);
  const [applications, setApplications] = useState<JobApplication[]>([]);
  const [reports, setReports] = useState<JobReport[]>([]);
  const [merchantsMap, setMerchantsMap] = useState<Record<string, Merchant>>({});
  const [jobFairSettings, setJobFairSettings] = useState<JobFairSettings>(DEFAULT_JOB_FAIR_SETTINGS);
  const [settingsLoaded, setSettingsLoaded] = useState(false);
  const [loading, setLoading] = useState(true);

  // Jobs tab filters
  const [jobSearch, setJobSearch] = useState('');
  const [jobStatusFilter, setJobStatusFilter] = useState<'all' | JobStatus>('all');
  const [jobReachFilter, setJobReachFilter] = useState<'all' | JobReach>('all');
  const [jobWorkTypeFilter, setJobWorkTypeFilter] = useState<'all' | JobWorkType>('all');
  const [jobCityFilter, setJobCityFilter] = useState<string>('all');

  // Applications tab filters
  const [appSearch, setAppSearch] = useState('');
  const [appStatusFilter, setAppStatusFilter] = useState<'all' | JobApplicationStatus>('all');
  const [appJobFilter, setAppJobFilter] = useState<string>('all');

  // Reports tab filters
  const [reportStatusFilter, setReportStatusFilter] = useState<'open' | 'closed' | 'all'>('open');

  // Settings form state
  const [draftSettings, setDraftSettings] = useState<JobFairSettings>(DEFAULT_JOB_FAIR_SETTINGS);
  const [newBannedWord, setNewBannedWord] = useState('');
  const [savingSettings, setSavingSettings] = useState(false);

  // Create / Edit Job modal
  const [jobModalOpen, setJobModalOpen] = useState(false);
  const [editingJob, setEditingJob] = useState<JobPosting | null>(null);
  const [jobForm, setJobForm] = useState<JobFormState | null>(null);
  const [showJobMap, setShowJobMap] = useState(false);
  const [savingJob, setSavingJob] = useState(false);

  // Detail inspection modals
  const [inspectJob, setInspectJob] = useState<JobPosting | null>(null);
  const [inspectApp, setInspectApp] = useState<JobApplication | null>(null);

  // Confirmation modal state for reject / block / delete
  const [confirmAction, setConfirmAction] = useState<{
    title: string;
    message: string;
    confirmLabel: string;
    reasonRequired?: boolean;
    reasonPlaceholder?: string;
    isDestructive?: boolean;
    onConfirm: (reason: string) => Promise<void>;
  } | null>(null);

  const [busyId, setBusyId] = useState<string | null>(null);
  const autoClosedBatchRanRef = useRef(false);

  // Job location Leaflet map refs
  const jobMapContainerRef = useRef<HTMLDivElement>(null);
  const jobMapRef = useRef<L.Map | null>(null);
  const jobMarkerRef = useRef<L.Marker | null>(null);

  const adminName = adminProfile?.name || adminProfile?.email || 'Administrator';
  const adminId = adminProfile?.uid || 'admin';

  // Load jobs, applications, reports, merchants, and settings/jobFair
  useEffect(() => {
    setLoading(true);

    const qJobs = query(collection(db, 'jobs'), orderBy('createdAt', 'desc'));
    const unsubJobs = onSnapshot(
      qJobs,
      (snap) => {
        const list: JobPosting[] = snap.docs.map((d) => {
          const dt = d.data();
          return {
            id: d.id,
            title: dt.title || 'Untitled Role',
            company: dt.company || '',
            merchantId: dt.merchantId ?? null,
            postedBy: dt.postedBy === 'merchant' ? 'merchant' : 'admin',
            postedByName: dt.postedByName || '',
            cityId: dt.cityId || '',
            cityName: dt.cityName || '',
            reach: dt.reach === 'global' ? 'global' : 'local',
            remote: Boolean(dt.remote),
            workType: dt.workType || 'full-time',
            category: dt.category || 'Operations & Admin',
            salary: {
              min: Number(dt.salary?.min ?? 0),
              max: Number(dt.salary?.max ?? 0),
              period: dt.salary?.period || 'month',
              hidden: Boolean(dt.salary?.hidden)
            },
            vacancies: Number(dt.vacancies ?? 1),
            description: dt.description || '',
            requirements: Array.isArray(dt.requirements) ? dt.requirements : [],
            benefits: Array.isArray(dt.benefits) ? dt.benefits : [],
            address: dt.address || '',
            lat: Number(dt.lat ?? 0),
            lng: Number(dt.lng ?? 0),
            apply: {
              method: dt.apply?.method || 'in_app',
              phone: dt.apply?.phone || '',
              email: dt.apply?.email || ''
            },
            deadline: dt.deadline ?? null,
            startDate: dt.startDate ?? null,
            expiresAt: dt.expiresAt ?? null,
            status: dt.status || 'pending',
            rejectReason: dt.rejectReason || null,
            featured: Boolean(dt.featured),
            createdAt: dt.createdAt,
            updatedAt: dt.updatedAt
          };
        });
        setJobs(list);
        setLoading(false);
      },
      (err) => {
        console.error('Failed to listen to jobs:', err);
        setLoading(false);
      }
    );

    const qApps = query(collection(db, 'jobApplications'), orderBy('createdAt', 'desc'));
    const unsubApps = onSnapshot(
      qApps,
      (snap) => {
        const list: JobApplication[] = snap.docs.map((d) => {
          const dt = d.data();
          return {
            id: d.id,
            jobId: dt.jobId || '',
            jobTitle: dt.jobTitle || '',
            jobMerchantId: dt.jobMerchantId ?? null,
            applicantId: dt.applicantId || '',
            name: dt.name || 'Applicant',
            phone: dt.phone || '',
            email: dt.email || '',
            message: dt.message || '',
            skills: Array.isArray(dt.skills) ? dt.skills : [],
            experience: dt.experience || '',
            resumeUrl: dt.resumeUrl || '',
            status: dt.status || 'new',
            employerNote: dt.employerNote || '',
            createdAt: dt.createdAt,
            updatedAt: dt.updatedAt
          };
        });
        setApplications(list);
      },
      (err) => console.error('Failed to listen to jobApplications:', err)
    );

    const qReports = query(collection(db, 'jobReports'), orderBy('createdAt', 'desc'));
    const unsubReports = onSnapshot(
      qReports,
      (snap) => {
        const list: JobReport[] = snap.docs.map((d) => {
          const dt = d.data();
          return {
            id: d.id,
            jobId: dt.jobId || '',
            reporterId: dt.reporterId || '',
            reason: dt.reason || '',
            details: dt.details || '',
            status: dt.status === 'closed' ? 'closed' : 'open',
            createdAt: dt.createdAt
          };
        });
        setReports(list);
      },
      (err) => console.error('Failed to listen to jobReports:', err)
    );

    const unsubMerchants = onSnapshot(
      collection(db, 'merchants'),
      (snap) => {
        const map: Record<string, Merchant> = {};
        snap.forEach((d) => {
          map[d.id] = { id: d.id, ...d.data() } as Merchant;
        });
        setMerchantsMap(map);
      },
      (err) => console.error('Failed to listen to merchants:', err)
    );

    const loadSettings = async () => {
      try {
        const sSnap = await getDoc(doc(db, 'settings', 'jobFair'));
        if (sSnap.exists()) {
          const dt = sSnap.data();
          const parsed: JobFairSettings = {
            defaultExpiryDays: Number(dt.defaultExpiryDays ?? DEFAULT_JOB_FAIR_SETTINGS.defaultExpiryDays),
            maxOpenJobsPerShop: Number(dt.maxOpenJobsPerShop ?? DEFAULT_JOB_FAIR_SETTINGS.maxOpenJobsPerShop),
            autoCloseExpired: dt.autoCloseExpired !== false,
            bannedWords: Array.isArray(dt.bannedWords) ? dt.bannedWords : [],
            privacyNotice: typeof dt.privacyNotice === 'string' ? dt.privacyNotice : DEFAULT_JOB_FAIR_SETTINGS.privacyNotice,
            updatedAt: dt.updatedAt
          };
          setJobFairSettings(parsed);
          setDraftSettings(parsed);
        } else {
          setJobFairSettings(DEFAULT_JOB_FAIR_SETTINGS);
          setDraftSettings(DEFAULT_JOB_FAIR_SETTINGS);
        }
      } catch (err) {
        console.error('Failed to load settings/jobFair:', err);
      } finally {
        setSettingsLoaded(true);
      }
    };
    loadSettings();

    return () => {
      unsubJobs();
      unsubApps();
      unsubReports();
      unsubMerchants();
    };
  }, []);

  // Auto-close expired open jobs if settings/jobFair.autoCloseExpired is true
  useEffect(() => {
    if (!settingsLoaded || !jobFairSettings.autoCloseExpired || jobs.length === 0) return;
    if (autoClosedBatchRanRef.current) return;

    const now = new Date();
    const expiredOpen = jobs.filter((j) => {
      if (j.status !== 'open' || !j.expiresAt) return false;
      const expDate = parseDate(j.expiresAt);
      return expDate !== null && expDate < now;
    });

    if (expiredOpen.length === 0) return;

    autoClosedBatchRanRef.current = true;
    (async () => {
      try {
        const batch = writeBatch(db);
        expiredOpen.forEach((j) => {
          batch.update(doc(db, 'jobs', j.id), {
            status: 'closed',
            updatedAt: nowTs()
          });
        });
        await batch.commit();
        await logAuditEvent({
          adminId,
          adminName,
          adminEmail: adminProfile?.email,
          action: 'AUTO_CLOSE_EXPIRED_JOBS',
          entityType: 'jobs',
          entityId: 'auto_close',
          details: `Auto-closed ${expiredOpen.length} expired open job(s): ${expiredOpen.map((j) => j.title).join(', ')}`
        });
      } catch (err) {
        console.error('Failed to auto-close expired jobs:', err);
      }
    })();
  }, [settingsLoaded, jobFairSettings.autoCloseExpired, jobs]);

  // Interactive Leaflet map inside Create/Edit Job modal
  useEffect(() => {
    if (!jobModalOpen || !showJobMap || !jobModalRefReady() || !jobForm) return;

    function jobModalRefReady() {
      return Boolean(jobMapContainerRef.current);
    }

    const map = L.map(jobMapContainerRef.current!, {
      center: [jobForm.lat || 9.7392, jobForm.lng || 118.7353],
      zoom: 13
    });

    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      attribution: '&copy; OpenStreetMap contributors'
    }).addTo(map);

    const pinIcon = L.divIcon({
      html: `<div class="w-5 h-5 rounded-full bg-amber-500 border-2 border-white shadow-lg"></div>`,
      className: 'job-pin-marker',
      iconSize: [20, 20],
      iconAnchor: [10, 10]
    });

    const marker = L.marker([jobForm.lat || 9.7392, jobForm.lng || 118.7353], {
      icon: pinIcon,
      draggable: true
    }).addTo(map);

    marker.on('dragend', () => {
      const pos = marker.getLatLng();
      setJobForm((prev) =>
        prev
          ? {
              ...prev,
              lat: Number(pos.lat.toFixed(6)),
              lng: Number(pos.lng.toFixed(6))
            }
          : null
      );
    });

    map.on('click', (e: L.LeafletMouseEvent) => {
      const lat = Number(e.latlng.lat.toFixed(6));
      const lng = Number(e.latlng.lng.toFixed(6));
      marker.setLatLng([lat, lng]);
      setJobForm((prev) => (prev ? { ...prev, lat, lng } : null));
    });

    jobMapRef.current = map;
    jobMarkerRef.current = marker;

    return () => {
      map.remove();
      jobMapRef.current = null;
      jobMarkerRef.current = null;
    };
  }, [jobModalOpen, showJobMap, editingJob?.id]);

  // Derived maps and counts
  const jobsById = useMemo(() => {
    const map: Record<string, JobPosting> = {};
    jobs.forEach((j) => {
      map[j.id] = j;
    });
    return map;
  }, [jobs]);

  const appCountsByJobId = useMemo(() => {
    const counts: Record<string, number> = {};
    applications.forEach((a) => {
      counts[a.jobId] = (counts[a.jobId] || 0) + 1;
    });
    return counts;
  }, [applications]);

  const openJobsCountByMerchant = useMemo(() => {
    const counts: Record<string, number> = {};
    jobs.forEach((j) => {
      if (j.merchantId && j.status === 'open') {
        counts[j.merchantId] = (counts[j.merchantId] || 0) + 1;
      }
    });
    return counts;
  }, [jobs]);

  const pendingJobs = useMemo(
    () => jobs.filter((j) => j.status === 'pending'),
    [jobs]
  );

  const openReportsCount = useMemo(
    () => reports.filter((r) => r.status === 'open').length,
    [reports]
  );

  const filteredJobs = useMemo(() => {
    return jobs.filter((j) => {
      if (jobStatusFilter !== 'all' && j.status !== jobStatusFilter) return false;
      if (jobReachFilter !== 'all' && j.reach !== jobReachFilter) return false;
      if (jobWorkTypeFilter !== 'all' && j.workType !== jobWorkTypeFilter) return false;
      if (jobCityFilter !== 'all' && j.cityId !== jobCityFilter) return false;
      if (jobSearch.trim()) {
        const q = jobSearch.toLowerCase();
        const hay = `${j.title} ${j.company} ${j.cityName} ${j.category}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [jobs, jobStatusFilter, jobReachFilter, jobWorkTypeFilter, jobCityFilter, jobSearch]);

  const filteredApplications = useMemo(() => {
    return applications.filter((a) => {
      if (appStatusFilter !== 'all' && a.status !== appStatusFilter) return false;
      if (appJobFilter !== 'all' && a.jobId !== appJobFilter) return false;
      if (appSearch.trim()) {
        const q = appSearch.toLowerCase();
        const hay = `${a.name} ${a.email} ${a.phone} ${a.jobTitle} ${a.skills.join(' ')}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [applications, appStatusFilter, appJobFilter, appSearch]);

  const filteredReports = useMemo(() => {
    if (reportStatusFilter === 'all') return reports;
    return reports.filter((r) => r.status === reportStatusFilter);
  }, [reports, reportStatusFilter]);

  // Open Create Job Modal
  const openCreateJobModal = () => {
    const defaultCity = cities.find((c) => c.status === 'active') || cities[0];
    const defaultExpiry = addDaysToDate(new Date(), jobFairSettings.defaultExpiryDays || 30);
    setEditingJob(null);
    setShowJobMap(false);
    setJobForm({
      title: '',
      company: 'Delivio',
      cityId: defaultCity?.id || '',
      reach: 'local',
      remote: false,
      workType: 'full-time',
      category: JOB_CATEGORIES[0],
      salaryMin: '',
      salaryMax: '',
      salaryPeriod: 'month',
      salaryHidden: false,
      vacancies: '1',
      description: '',
      requirementsText: '',
      benefitsText: '',
      address: defaultCity ? `${defaultCity.name}${defaultCity.province ? `, ${defaultCity.province}` : ''}` : '',
      lat: Number(defaultCity?.center?.lat ?? 9.7392),
      lng: Number(defaultCity?.center?.lng ?? 118.7353),
      applyMethod: 'in_app',
      applyPhone: '',
      applyEmail: '',
      deadlineDate: '',
      startDate: '',
      expiresDate: toDateInputValue(defaultExpiry),
      status: 'open',
      featured: false
    });
    setJobModalOpen(true);
  };

  // Open Edit Job Modal
  const openEditJobModal = (job: JobPosting) => {
    const exp = parseDate(job.expiresAt);
    const dl = parseDate(job.deadline);
    const sd = parseDate(job.startDate);
    setEditingJob(job);
    setShowJobMap(false);
    setJobForm({
      title: job.title,
      company: job.company,
      cityId: job.cityId,
      reach: job.reach,
      remote: Boolean(job.remote),
      workType: (JOB_WORK_TYPES.some((w) => w.id === job.workType)
        ? job.workType
        : 'full-time') as JobWorkType,
      category: job.category || JOB_CATEGORIES[0],
      salaryMin: job.salary?.min ? String(job.salary.min) : '',
      salaryMax: job.salary?.max ? String(job.salary.max) : '',
      salaryPeriod: job.salary?.period || 'month',
      salaryHidden: Boolean(job.salary?.hidden),
      vacancies: String(job.vacancies || 1),
      description: job.description,
      requirementsText: (job.requirements || []).join('\n'),
      benefitsText: (job.benefits || []).join('\n'),
      address: job.address || '',
      lat: Number(job.lat || 9.7392),
      lng: Number(job.lng || 118.7353),
      applyMethod: job.apply?.method || 'in_app',
      applyPhone: job.apply?.phone || '',
      applyEmail: job.apply?.email || '',
      deadlineDate: dl ? toDateInputValue(dl) : '',
      startDate: sd ? toDateInputValue(sd) : '',
      expiresDate: exp ? toDateInputValue(exp) : toDateInputValue(addDaysToDate(new Date(), jobFairSettings.defaultExpiryDays || 30)),
      status: job.status,
      featured: Boolean(job.featured)
    });
    setJobModalOpen(true);
  };

  const handleSaveJob = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!jobForm) return;
    if (!jobForm.title.trim()) {
      showError('Job title is required.');
      return;
    }
    if (!jobForm.company.trim()) {
      showError('Company name is required.');
      return;
    }
    if (jobForm.reach === 'local' && !jobForm.cityId) {
      showError('Select a coverage city for a local job.');
      return;
    }
    if (jobForm.applyMethod === 'phone' && !jobForm.applyPhone.trim()) {
      showError('Phone number is required when application method is Phone.');
      return;
    }
    if (jobForm.applyMethod === 'email' && !jobForm.applyEmail.trim()) {
      showError('Email address is required when application method is Email.');
      return;
    }

    try {
      setSavingJob(true);
      const cityObj = cities.find((c) => c.id === jobForm.cityId);
      const expiresParsed =
        parseDateInputToEndOfDay(jobForm.expiresDate) ||
        addDaysToDate(new Date(), jobFairSettings.defaultExpiryDays || 30);
      const deadlineParsed = parseDateInputToEndOfDay(jobForm.deadlineDate);
      const startParsed = parseDateInputToStartOfDay(jobForm.startDate);

      const requirements = jobForm.requirementsText
        .split('\n')
        .map((s) => s.trim())
        .filter(Boolean);
      const benefits = jobForm.benefitsText
        .split('\n')
        .map((s) => s.trim())
        .filter(Boolean);

      const basePayload = {
        title: jobForm.title.trim(),
        company: jobForm.company.trim(),
        merchantId: editingJob ? editingJob.merchantId : null,
        postedBy: editingJob ? editingJob.postedBy : ('admin' as const),
        postedByName: editingJob ? editingJob.postedByName || adminName : adminName,
        cityId: jobForm.cityId || '',
        cityName: cityObj?.name || (jobForm.reach === 'global' ? 'Global' : ''),
        reach: jobForm.reach,
        remote: Boolean(jobForm.remote),
        workType: jobForm.workType,
        category: jobForm.category.trim() || 'Operations & Admin',
        salary: {
          min: Number(jobForm.salaryMin) || 0,
          max: Number(jobForm.salaryMax) || 0,
          period: jobForm.salaryPeriod,
          hidden: Boolean(jobForm.salaryHidden)
        },
        vacancies: Math.max(1, Number(jobForm.vacancies) || 1),
        description: jobForm.description.trim(),
        requirements,
        benefits,
        address: jobForm.address.trim(),
        lat: Number(jobForm.lat) || 0,
        lng: Number(jobForm.lng) || 0,
        apply: {
          method: jobForm.applyMethod,
          phone: jobForm.applyPhone.trim() || null,
          email: jobForm.applyEmail.trim() || null
        },
        deadline: deadlineParsed ? dateToTs(deadlineParsed) : null,
        startDate: startParsed ? dateToTs(startParsed) : null,
        expiresAt: dateToTs(expiresParsed),
        status: jobForm.status,
        rejectReason: jobForm.status === 'rejected' ? editingJob?.rejectReason || null : null,
        featured: Boolean(jobForm.featured),
        updatedAt: nowTs()
      };

      if (editingJob) {
        await updateDoc(doc(db, 'jobs', editingJob.id), basePayload);
        await logAuditEvent({
          adminId,
          adminName,
          adminEmail: adminProfile?.email,
          action: 'UPDATE_JOB_POSTING',
          entityType: 'jobs',
          entityId: editingJob.id,
          details: `Updated job "${basePayload.title}" (${basePayload.company}) · Status: ${basePayload.status}`
        });
        showSuccess(`Updated job "${basePayload.title}".`);
      } else {
        const docRef = await addDoc(collection(db, 'jobs'), {
          ...basePayload,
          createdAt: nowTs()
        });
        await logAuditEvent({
          adminId,
          adminName,
          adminEmail: adminProfile?.email,
          action: 'CREATE_JOB_POSTING',
          entityType: 'jobs',
          entityId: docRef.id,
          details: `Created admin job "${basePayload.title}" (${basePayload.company}) in ${basePayload.cityName || 'Global'}`
        });
        showSuccess(`Created job "${basePayload.title}".`);
      }

      setJobModalOpen(false);
    } catch (err: any) {
      showError(err);
    } finally {
      setSavingJob(false);
    }
  };

  // Toggle featured
  const handleToggleFeatured = async (job: JobPosting) => {
    try {
      setBusyId(job.id);
      const nextVal = !job.featured;
      await updateDoc(doc(db, 'jobs', job.id), {
        featured: nextVal,
        updatedAt: nowTs()
      });
      await logAuditEvent({
        adminId,
        adminName,
        adminEmail: adminProfile?.email,
        action: nextVal ? 'FEATURE_JOB_POSTING' : 'UNFEATURE_JOB_POSTING',
        entityType: 'jobs',
        entityId: job.id,
        details: `${nextVal ? 'Featured' : 'Unfeatured'} job "${job.title}".`
      });
      showSuccess(nextVal ? `"${job.title}" marked featured.` : `Removed featured flag from "${job.title}".`);
    } catch (err: any) {
      showError(err);
    } finally {
      setBusyId(null);
    }
  };

  // Close or reopen job
  const handleChangeJobStatus = async (job: JobPosting, nextStatus: JobStatus) => {
    try {
      setBusyId(job.id);
      await updateDoc(doc(db, 'jobs', job.id), {
        status: nextStatus,
        ...(nextStatus === 'open' ? { rejectReason: null } : {}),
        updatedAt: nowTs()
      });
      await logAuditEvent({
        adminId,
        adminName,
        adminEmail: adminProfile?.email,
        action: 'UPDATE_JOB_STATUS',
        entityType: 'jobs',
        entityId: job.id,
        details: `Changed job "${job.title}" status from ${job.status} to ${nextStatus}.`
      });
      showSuccess(`Job "${job.title}" is now ${nextStatus}.`);
    } catch (err: any) {
      showError(err);
    } finally {
      setBusyId(null);
    }
  };

  // Pending approval actions
  const handleApproveJob = async (job: JobPosting, trustMerchant: boolean) => {
    try {
      setBusyId(job.id);
      const batch = writeBatch(db);
      batch.update(doc(db, 'jobs', job.id), {
        status: 'open',
        rejectReason: null,
        updatedAt: nowTs()
      });
      if (trustMerchant && job.merchantId) {
        batch.update(doc(db, 'merchants', job.merchantId), {
          jobsTrusted: true,
          jobsBlocked: false,
          updatedAt: nowTs()
        });
      }
      await batch.commit();

      await logAuditEvent({
        adminId,
        adminName,
        adminEmail: adminProfile?.email,
        action: trustMerchant ? 'APPROVE_JOB_AND_TRUST_SHOP' : 'APPROVE_JOB_POSTING',
        entityType: 'jobs',
        entityId: job.id,
        details: trustMerchant
          ? `Approved job "${job.title}" and marked merchant ${job.company || job.merchantId} as jobsTrusted.`
          : `Approved pending job "${job.title}" (${job.company}).`
      });

      showSuccess(
        trustMerchant
          ? `Approved "${job.title}" and trusted this shop for future postings.`
          : `Approved "${job.title}".`
      );
    } catch (err: any) {
      showError(err);
    } finally {
      setBusyId(null);
    }
  };

  const handleRejectJobModal = (job: JobPosting) => {
    setConfirmAction({
      title: 'Reject Job Posting',
      message: `Reject "${job.title}" posted by ${job.company || 'merchant'}? The shop will see your rejection reason.`,
      confirmLabel: 'Reject Job',
      reasonRequired: true,
      reasonPlaceholder: 'Explain why this job posting was rejected...',
      isDestructive: true,
      onConfirm: async (reason) => {
        await updateDoc(doc(db, 'jobs', job.id), {
          status: 'rejected',
          rejectReason: reason,
          updatedAt: nowTs()
        });
        await logAuditEvent({
          adminId,
          adminName,
          adminEmail: adminProfile?.email,
          action: 'REJECT_JOB_POSTING',
          entityType: 'jobs',
          entityId: job.id,
          details: `Rejected job "${job.title}" (${job.company}). Reason: ${reason}`,
          reason
        });
        showSuccess(`Rejected "${job.title}".`);
      }
    });
  };

  const handleBlockMerchantPostingModal = (job: JobPosting) => {
    if (!job.merchantId) {
      showError('This job is not linked to a merchant account.');
      return;
    }
    const targetMerchantId = job.merchantId;
    setConfirmAction({
      title: 'Block Shop from Job Posting',
      message: `Block "${job.company || targetMerchantId}" from posting jobs on Delivio Job Fair (merchants/${targetMerchantId}.jobsBlocked = true) and reject "${job.title}"?`,
      confirmLabel: 'Block Posting',
      reasonRequired: true,
      reasonPlaceholder: 'Reason for blocking this merchant from Job Fair...',
      isDestructive: true,
      onConfirm: async (reason) => {
        const batch = writeBatch(db);
        batch.update(doc(db, 'merchants', targetMerchantId), {
          jobsBlocked: true,
          jobsTrusted: false,
          updatedAt: nowTs()
        });
        batch.update(doc(db, 'jobs', job.id), {
          status: 'rejected',
          rejectReason: reason,
          updatedAt: nowTs()
        });
        await batch.commit();
        await logAuditEvent({
          adminId,
          adminName,
          adminEmail: adminProfile?.email,
          action: 'BLOCK_MERCHANT_JOB_POSTING',
          entityType: 'merchant',
          entityId: targetMerchantId,
          details: `Blocked shop "${job.company || targetMerchantId}" from Job Fair and rejected job "${job.title}". Reason: ${reason}`,
          reason
        });
        showSuccess(`Blocked "${job.company || targetMerchantId}" from Job Fair.`);
      }
    });
  };

  // Delete job
  const handleDeleteJobModal = (job: JobPosting) => {
    setConfirmAction({
      title: 'Delete Job Listing',
      message: `Permanently delete "${job.title}" (${job.company})? Existing jobApplications referencing this job will remain for audit/history.`,
      confirmLabel: 'Delete Job',
      reasonRequired: false,
      isDestructive: true,
      onConfirm: async () => {
        await deleteDoc(doc(db, 'jobs', job.id));
        await logAuditEvent({
          adminId,
          adminName,
          adminEmail: adminProfile?.email,
          action: 'DELETE_JOB_POSTING',
          entityType: 'jobs',
          entityId: job.id,
          details: `Deleted job "${job.title}" (${job.company}).`
        });
        showSuccess(`Deleted job "${job.title}".`);
      }
    });
  };

  // Applications tab: admin can ONLY change status
  const handleApplicationStatusChange = async (app: JobApplication, nextStatus: JobApplicationStatus) => {
    if (app.status === nextStatus) return;
    try {
      setBusyId(app.id);
      await updateDoc(doc(db, 'jobApplications', app.id), {
        status: nextStatus,
        updatedAt: nowTs()
      });
      await logAuditEvent({
        adminId,
        adminName,
        adminEmail: adminProfile?.email,
        action: 'UPDATE_JOB_APPLICATION_STATUS',
        entityType: 'jobApplications',
        entityId: app.id,
        details: `Updated application for "${app.jobTitle}" (${app.name}) status: ${app.status} -> ${nextStatus}`
      });
      if (inspectApp?.id === app.id) {
        setInspectApp((prev) => (prev ? { ...prev, status: nextStatus } : null));
      }
      showSuccess(`Application status updated to "${nextStatus}".`);
    } catch (err: any) {
      showError(err);
    } finally {
      setBusyId(null);
    }
  };

  // Reports tab actions: Close job, Block shop, Dismiss
  const handleCloseReportedJob = async (report: JobReport) => {
    try {
      setBusyId(report.id);
      const batch = writeBatch(db);
      const linkedJob = jobsById[report.jobId];
      if (linkedJob) {
        batch.update(doc(db, 'jobs', linkedJob.id), {
          status: 'closed',
          updatedAt: nowTs()
        });
      }
      batch.update(doc(db, 'jobReports', report.id), {
        status: 'closed',
        updatedAt: nowTs()
      });
      await batch.commit();
      await logAuditEvent({
        adminId,
        adminName,
        adminEmail: adminProfile?.email,
        action: 'CLOSE_REPORTED_JOB',
        entityType: 'jobReports',
        entityId: report.id,
        details: `Closed job ${linkedJob ? `"${linkedJob.title}"` : report.jobId} from report (${report.reason}).`
      });
      showSuccess('Reported job closed and report resolved.');
    } catch (err: any) {
      showError(err);
    } finally {
      setBusyId(null);
    }
  };

  const handleBlockShopFromReport = (report: JobReport) => {
    const linkedJob = jobsById[report.jobId];
    const targetMerchantId = linkedJob?.merchantId;
    if (!targetMerchantId) {
      showError('This reported job is not linked to a merchant shop.');
      return;
    }
    setConfirmAction({
      title: 'Block Shop from Job Fair',
      message: `Set merchants/${targetMerchantId}.jobsBlocked = true, close "${linkedJob?.title || report.jobId}", and close this report?`,
      confirmLabel: 'Block Shop',
      reasonRequired: true,
      reasonPlaceholder: 'Enter moderation reason...',
      isDestructive: true,
      onConfirm: async (reason) => {
        const batch = writeBatch(db);
        batch.update(doc(db, 'merchants', targetMerchantId), {
          jobsBlocked: true,
          jobsTrusted: false,
          updatedAt: nowTs()
        });
        if (linkedJob) {
          batch.update(doc(db, 'jobs', linkedJob.id), {
            status: 'closed',
            updatedAt: nowTs()
          });
        }
        batch.update(doc(db, 'jobReports', report.id), {
          status: 'closed',
          updatedAt: nowTs()
        });
        await batch.commit();
        await logAuditEvent({
          adminId,
          adminName,
          adminEmail: adminProfile?.email,
          action: 'BLOCK_SHOP_FROM_JOB_REPORT',
          entityType: 'merchant',
          entityId: targetMerchantId,
          details: `Blocked shop "${linkedJob?.company || targetMerchantId}" from Job Fair following report ${report.id}. Reason: ${reason}`,
          reason
        });
        showSuccess('Shop blocked and report resolved.');
      }
    });
  };

  const handleDismissReport = async (report: JobReport) => {
    try {
      setBusyId(report.id);
      await updateDoc(doc(db, 'jobReports', report.id), {
        status: 'closed',
        updatedAt: nowTs()
      });
      await logAuditEvent({
        adminId,
        adminName,
        adminEmail: adminProfile?.email,
        action: 'DISMISS_JOB_REPORT',
        entityType: 'jobReports',
        entityId: report.id,
        details: `Dismissed job report ${report.id} for job ${report.jobId}.`
      });
      showSuccess('Report dismissed.');
    } catch (err: any) {
      showError(err);
    } finally {
      setBusyId(null);
    }
  };

  // Save settings/jobFair
  const handleSaveJobFairSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      setSavingSettings(true);
      const cleanWords = Array.from(
        new Set(draftSettings.bannedWords.map((w) => w.trim()).filter(Boolean))
      );
      const payload = {
        defaultExpiryDays: Math.max(1, Number(draftSettings.defaultExpiryDays) || 30),
        maxOpenJobsPerShop: Math.max(1, Number(draftSettings.maxOpenJobsPerShop) || 5),
        autoCloseExpired: Boolean(draftSettings.autoCloseExpired),
        bannedWords: cleanWords,
        privacyNotice: draftSettings.privacyNotice.trim(),
        updatedAt: nowTs()
      };
      await setDoc(doc(db, 'settings', 'jobFair'), payload, { merge: true });
      const nextState: JobFairSettings = { ...payload };
      setJobFairSettings(nextState);
      setDraftSettings(nextState);
      autoClosedBatchRanRef.current = false;

      await logAuditEvent({
        adminId,
        adminName,
        adminEmail: adminProfile?.email,
        action: 'UPDATE_JOB_FAIR_SETTINGS',
        entityType: 'settings',
        entityId: 'jobFair',
        details: `Saved Job Fair settings: defaultExpiryDays=${payload.defaultExpiryDays}, maxOpenJobsPerShop=${payload.maxOpenJobsPerShop}, autoCloseExpired=${payload.autoCloseExpired}, bannedWords=${cleanWords.length}`
      });
      showSuccess('Job Fair settings saved.');
    } catch (err: any) {
      showError(err);
    } finally {
      setSavingSettings(false);
    }
  };

  const addBannedWordChip = () => {
    const tokens = newBannedWord
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    if (!tokens.length) return;
    setDraftSettings((prev) => ({
      ...prev,
      bannedWords: Array.from(new Set([...prev.bannedWords, ...tokens]))
    }));
    setNewBannedWord('');
  };

  const statusTextColor = (status: JobStatus) => {
    switch (status) {
      case 'open':
        return 'text-emerald-700 dark:text-emerald-400 bg-emerald-50 dark:bg-emerald-950/30 border-emerald-200 dark:border-emerald-900';
      case 'pending':
        return 'text-amber-700 dark:text-amber-400 bg-amber-50 dark:bg-amber-950/30 border-amber-200 dark:border-amber-900';
      case 'rejected':
        return 'text-red-700 dark:text-red-400 bg-red-50 dark:bg-red-950/30 border-red-200 dark:border-red-900';
      case 'closed':
      default:
        return 'text-gray-600 dark:text-zinc-400 bg-gray-100 dark:bg-zinc-800 border-gray-200 dark:border-zinc-700';
    }
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl md:text-3xl font-extrabold text-gray-900 dark:text-white tracking-tight flex items-center gap-2.5">
            <Briefcase className="w-7 h-7 text-amber-500" />
            <span>Delivio Job Fair</span>
          </h1>
          <p className="text-sm text-gray-500 dark:text-zinc-400 mt-0.5">
            Moderate merchant job postings, publish official listings, review applicants, and manage safety rules.
          </p>
        </div>

        <button
          type="button"
          onClick={openCreateJobModal}
          className="delivio-btn-yellow px-4 py-2.5 rounded-xl text-xs font-extrabold flex items-center gap-2 self-start sm:self-auto"
        >
          <Plus className="w-4 h-4" />
          <span>Post Admin Job</span>
        </button>
      </div>

      {/* Tabs Navigation */}
      <div className="flex items-center gap-1.5 overflow-x-auto pb-1 border-b border-gray-200 dark:border-zinc-800">
        {[
          { id: 'jobs' as const, label: 'Jobs', icon: Briefcase, count: jobs.length },
          {
            id: 'pending' as const,
            label: 'Pending approval',
            icon: Clock,
            badge: pendingJobs.length
          },
          {
            id: 'applications' as const,
            label: 'Applications',
            icon: FileText,
            count: applications.length
          },
          {
            id: 'reports' as const,
            label: 'Reports',
            icon: Flag,
            badge: openReportsCount
          },
          { id: 'settings' as const, label: 'Settings', icon: SettingsIcon }
        ].map((t) => {
          const Icon = t.icon;
          const isActive = activeTab === t.id;
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => switchTab(t.id)}
              className={`flex items-center gap-2 px-4 py-2.5 rounded-2xl text-xs font-extrabold whitespace-nowrap transition-all ${
                isActive
                  ? 'bg-amber-400 text-black shadow-xs'
                  : 'text-gray-600 dark:text-zinc-400 hover:text-black dark:hover:text-white hover:bg-gray-100 dark:hover:bg-zinc-800'
              }`}
            >
              <Icon className="w-4 h-4" />
              <span>{t.label}</span>
              {t.badge !== undefined && t.badge > 0 && (
                <span
                  className={`px-1.5 py-0.5 rounded-md text-[10px] font-black tabular-nums ${
                    isActive ? 'bg-black text-amber-400' : 'bg-red-500 text-white'
                  }`}
                >
                  {t.badge}
                </span>
              )}
              {t.count !== undefined && (
                <span className="text-[11px] opacity-70 tabular-nums">({t.count})</span>
              )}
            </button>
          );
        })}
      </div>

      {/* TAB 1: JOBS */}
      {activeTab === 'jobs' && (
        <div className="space-y-4">
          {/* Filters */}
          <div className="bg-white dark:bg-zinc-900 border border-gray-200 dark:border-zinc-800 rounded-2xl p-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
            <div className="relative lg:col-span-2">
              <Search className="w-4 h-4 text-gray-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                placeholder="Search title, company, category, or city..."
                value={jobSearch}
                onChange={(e) => setJobSearch(e.target.value)}
                className="w-full pl-9 pr-3 py-2 rounded-xl border border-gray-200 dark:border-zinc-800 bg-gray-50 dark:bg-zinc-950 text-xs text-gray-900 dark:text-white"
              />
            </div>

            <select
              value={jobStatusFilter}
              onChange={(e) => setJobStatusFilter(e.target.value as 'all' | JobStatus)}
              className="px-3 py-2 rounded-xl border border-gray-200 dark:border-zinc-800 bg-gray-50 dark:bg-zinc-950 text-xs font-bold text-gray-900 dark:text-white"
            >
              <option value="all">All Statuses</option>
              <option value="open">Open</option>
              <option value="pending">Pending</option>
              <option value="closed">Closed</option>
              <option value="rejected">Rejected</option>
            </select>

            <select
              value={jobReachFilter}
              onChange={(e) => setJobReachFilter(e.target.value as 'all' | JobReach)}
              className="px-3 py-2 rounded-xl border border-gray-200 dark:border-zinc-800 bg-gray-50 dark:bg-zinc-950 text-xs font-bold text-gray-900 dark:text-white"
            >
              <option value="all">All Reach</option>
              <option value="local">Local City</option>
              <option value="global">Global</option>
            </select>

            <select
              value={jobCityFilter}
              onChange={(e) => setJobCityFilter(e.target.value)}
              className="px-3 py-2 rounded-xl border border-gray-200 dark:border-zinc-800 bg-gray-50 dark:bg-zinc-950 text-xs font-bold text-gray-900 dark:text-white"
            >
              <option value="all">All Cities</option>
              {cities.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>

            <div className="sm:col-span-2 lg:col-span-5 flex flex-wrap items-center justify-between gap-2 pt-1 text-xs">
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setJobWorkTypeFilter('all')}
                  className={`px-2.5 py-1 rounded-lg font-bold ${
                    jobWorkTypeFilter === 'all'
                      ? 'bg-amber-400 text-black'
                      : 'bg-gray-100 dark:bg-zinc-800 text-gray-600 dark:text-zinc-400'
                  }`}
                >
                  All Types
                </button>
                {JOB_WORK_TYPES.map((wt) => (
                  <button
                    key={wt.id}
                    type="button"
                    onClick={() => setJobWorkTypeFilter(wt.id)}
                    className={`px-2.5 py-1 rounded-lg font-bold ${
                      jobWorkTypeFilter === wt.id
                        ? 'bg-amber-400 text-black'
                        : 'bg-gray-100 dark:bg-zinc-800 text-gray-600 dark:text-zinc-400'
                    }`}
                  >
                    {wt.label}
                  </button>
                ))}
              </div>
              <span className="text-gray-400 tabular-nums">
                Showing {filteredJobs.length} of {jobs.length} listings
              </span>
            </div>
          </div>

          {/* Jobs Table */}
          <div className="bg-white dark:bg-zinc-900 border border-gray-200 dark:border-zinc-800 rounded-2xl overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-gray-50 dark:bg-zinc-950 border-b border-gray-200 dark:border-zinc-800 text-[11px] font-extrabold uppercase tracking-wider text-gray-500 dark:text-zinc-400">
                    <th className="py-3.5 px-4">Role &amp; Company</th>
                    <th className="py-3.5 px-4">Location / Reach</th>
                    <th className="py-3.5 px-4">Type &amp; Pay</th>
                    <th className="py-3.5 px-4">Applicants</th>
                    <th className="py-3.5 px-4">Expires</th>
                    <th className="py-3.5 px-4">Status</th>
                    <th className="py-3.5 px-4 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100 dark:divide-zinc-800">
                  {loading ? (
                    <tr>
                      <td colSpan={7} className="py-12 text-center text-gray-400">
                        <Loader2 className="w-5 h-5 animate-spin inline mr-2 text-amber-500" />
                        Loading Job Fair listings...
                      </td>
                    </tr>
                  ) : filteredJobs.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="py-12 text-center text-gray-400">
                        No job postings match the current filters.
                      </td>
                    </tr>
                  ) : (
                    filteredJobs.map((job) => {
                      const appCount = appCountsByJobId[job.id] || 0;
                      const isExpired =
                        job.expiresAt &&
                        parseDate(job.expiresAt) !== null &&
                        parseDate(job.expiresAt)! < new Date();
                      const bannedHits = findBannedWordMatches(
                        `${job.title} ${job.description}`,
                        jobFairSettings.bannedWords
                      );

                      return (
                        <tr
                          key={job.id}
                          className="hover:bg-gray-50/70 dark:hover:bg-zinc-850/40 transition-colors"
                        >
                          <td className="py-3.5 px-4">
                            <div className="flex items-start gap-2">
                              <button
                                type="button"
                                onClick={() => handleToggleFeatured(job)}
                                disabled={busyId === job.id}
                                title={job.featured ? 'Remove featured' : 'Mark featured'}
                                className="mt-0.5 shrink-0"
                              >
                                <Star
                                  className={`w-4 h-4 ${
                                    job.featured
                                      ? 'fill-amber-400 text-amber-500'
                                      : 'text-gray-300 dark:text-zinc-600 hover:text-amber-400'
                                  }`}
                                />
                              </button>
                              <div>
                                <div className="font-extrabold text-gray-900 dark:text-white flex items-center gap-1.5 flex-wrap">
                                  <span>{job.title}</span>
                                  {bannedHits.length > 0 && (
                                    <span
                                      className="text-[10px] font-bold text-red-600 dark:text-red-400 flex items-center gap-0.5"
                                      title={`Matches banned words: ${bannedHits.join(', ')}`}
                                    >
                                      <AlertTriangle className="w-3 h-3" /> Flagged
                                    </span>
                                  )}
                                </div>
                                <div className="text-[11px] text-gray-500 dark:text-zinc-400 flex items-center gap-1.5 mt-0.5">
                                  <span>{job.company}</span>
                                  <span>·</span>
                                  <span className="font-semibold">
                                    {job.postedBy === 'admin' ? 'Admin Post' : 'Merchant'}
                                  </span>
                                </div>
                              </div>
                            </div>
                          </td>

                          <td className="py-3.5 px-4">
                            <div className="flex items-center gap-1.5 font-semibold text-gray-800 dark:text-zinc-200">
                              {job.reach === 'global' ? (
                                <Globe className="w-3.5 h-3.5 text-blue-500" />
                              ) : (
                                <MapPin className="w-3.5 h-3.5 text-amber-500" />
                              )}
                              <span>
                                {job.reach === 'global'
                                  ? 'Global'
                                  : job.cityName || job.cityId || 'Local'}
                              </span>
                            </div>
                            {job.remote && (
                              <span className="text-[10px] text-emerald-700 dark:text-emerald-400 font-semibold inline-flex items-center gap-1 mt-0.5">
                                <Laptop className="w-3 h-3" /> Remote OK
                              </span>
                            )}
                          </td>

                          <td className="py-3.5 px-4">
                            <div className="font-bold text-gray-900 dark:text-white">
                              {JOB_WORK_TYPES.find((w) => w.id === job.workType)?.label || job.workType}{' '}
                              · {job.vacancies} slot{job.vacancies > 1 ? 's' : ''}
                            </div>
                            <div className="text-[11px] text-gray-500 dark:text-zinc-400 tabular-nums mt-0.5">
                              {formatSalaryLabel(job)}
                            </div>
                          </td>

                          <td className="py-3.5 px-4">
                            <button
                              type="button"
                              onClick={() => {
                                setAppJobFilter(job.id);
                                switchTab('applications');
                              }}
                              className="inline-flex items-center gap-1.5 font-extrabold text-amber-700 dark:text-amber-400 hover:underline tabular-nums"
                            >
                              <Users className="w-3.5 h-3.5" />
                              <span>{appCount}</span>
                            </button>
                          </td>

                          <td className="py-3.5 px-4">
                            <span
                              className={`tabular-nums ${
                                isExpired ? 'text-red-600 dark:text-red-400 font-bold' : 'text-gray-600 dark:text-zinc-400'
                              }`}
                            >
                              {job.expiresAt ? formatTimestamp(job.expiresAt) : '—'}
                            </span>
                          </td>

                          <td className="py-3.5 px-4">
                            <span
                              className={`inline-block px-2 py-0.5 rounded-md border text-[11px] font-extrabold uppercase ${statusTextColor(
                                job.status
                              )}`}
                            >
                              {job.status}
                            </span>
                          </td>

                          <td className="py-3.5 px-4 text-right">
                            <div className="inline-flex items-center gap-1">
                              <button
                                type="button"
                                onClick={() => setInspectJob(job)}
                                title="View full details"
                                className="p-1.5 rounded-lg text-gray-500 hover:bg-gray-100 dark:hover:bg-zinc-800 hover:text-gray-900 dark:hover:text-white"
                              >
                                <Eye className="w-4 h-4" />
                              </button>
                              <button
                                type="button"
                                onClick={() => openEditJobModal(job)}
                                title="Edit job"
                                className="p-1.5 rounded-lg text-gray-500 hover:bg-gray-100 dark:hover:bg-zinc-800 hover:text-gray-900 dark:hover:text-white"
                              >
                                <Edit3 className="w-4 h-4" />
                              </button>
                              {job.status === 'open' ? (
                                <button
                                  type="button"
                                  disabled={busyId === job.id}
                                  onClick={() => handleChangeJobStatus(job, 'closed')}
                                  className="px-2 py-1 rounded-lg border border-gray-200 dark:border-zinc-700 text-[11px] font-bold text-gray-700 dark:text-zinc-300 hover:bg-gray-100 dark:hover:bg-zinc-800"
                                >
                                  Close
                                </button>
                              ) : (
                                <button
                                  type="button"
                                  disabled={busyId === job.id}
                                  onClick={() => handleChangeJobStatus(job, 'open')}
                                  className="px-2 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-bold"
                                >
                                  Reopen
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={() => handleDeleteJobModal(job)}
                                title="Delete job"
                                className="p-1.5 rounded-lg text-red-500 hover:bg-red-50 dark:hover:bg-red-950/30"
                              >
                                <Trash2 className="w-4 h-4" />
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* TAB 2: PENDING APPROVAL */}
      {activeTab === 'pending' && (
        <div className="space-y-4">
          {pendingJobs.length === 0 ? (
            <div className="bg-white dark:bg-zinc-900 border border-gray-200 dark:border-zinc-800 rounded-2xl p-12 text-center space-y-2">
              <CheckCircle2 className="w-10 h-10 text-emerald-500 mx-auto" />
              <h3 className="font-extrabold text-base text-gray-900 dark:text-white">
                No pending job approvals
              </h3>
              <p className="text-xs text-gray-500 dark:text-zinc-400">
                New merchant job listings awaiting moderation will appear here.
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-4">
              {pendingJobs.map((job) => {
                const merchant = job.merchantId ? merchantsMap[job.merchantId] : undefined;
                const openByShop = job.merchantId ? openJobsCountByMerchant[job.merchantId] || 0 : 0;
                const overLimit = openByShop >= jobFairSettings.maxOpenJobsPerShop;
                const bannedHits = findBannedWordMatches(
                  `${job.title} ${job.description} ${job.requirements.join(' ')}`,
                  jobFairSettings.bannedWords
                );

                return (
                  <div
                    key={job.id}
                    className="bg-white dark:bg-zinc-900 border border-gray-200 dark:border-zinc-800 rounded-2xl p-5 space-y-4"
                  >
                    <div className="flex flex-col lg:flex-row lg:items-start justify-between gap-4">
                      <div className="space-y-2">
                        <div className="flex flex-wrap items-center gap-2">
                          <h3 className="text-base font-extrabold text-gray-900 dark:text-white">
                            {job.title}
                          </h3>
                          <span className="text-xs font-bold text-amber-700 dark:text-amber-400">
                            {job.company}
                          </span>
                          {merchant?.jobsTrusted && (
                            <span className="inline-flex items-center gap-1 text-[11px] font-bold text-emerald-700 dark:text-emerald-400">
                              <ShieldCheck className="w-3.5 h-3.5" /> Trusted Shop
                            </span>
                          )}
                          {merchant?.jobsBlocked && (
                            <span className="inline-flex items-center gap-1 text-[11px] font-bold text-red-600 dark:text-red-400">
                              <Ban className="w-3.5 h-3.5" /> Shop Blocked
                            </span>
                          )}
                        </div>

                        <div className="flex flex-wrap items-center gap-3 text-xs text-gray-600 dark:text-zinc-400">
                          <span className="inline-flex items-center gap-1">
                            {job.reach === 'global' ? (
                              <Globe className="w-3.5 h-3.5 text-blue-500" />
                            ) : (
                              <MapPin className="w-3.5 h-3.5 text-amber-500" />
                            )}
                            {job.reach === 'global' ? 'Global' : job.cityName || job.cityId}
                          </span>
                          <span>·</span>
                          <span>
                            {JOB_WORK_TYPES.find((w) => w.id === job.workType)?.label || job.workType}
                          </span>
                          <span>·</span>
                          <span>{job.category}</span>
                          <span>·</span>
                          <span className="font-bold text-gray-900 dark:text-white tabular-nums">
                            {formatSalaryLabel(job)}
                          </span>
                          <span>·</span>
                          <span className="tabular-nums">{job.vacancies} vacancies</span>
                          <span>·</span>
                          <span>Submitted {formatTimestamp(job.createdAt)}</span>
                        </div>

                        {(bannedHits.length > 0 || overLimit) && (
                          <div className="flex flex-wrap gap-2 pt-1">
                            {bannedHits.length > 0 && (
                              <div className="px-3 py-1.5 rounded-xl bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-400 font-semibold flex items-center gap-1.5">
                                <AlertTriangle className="w-4 h-4 shrink-0" />
                                <span>Banned keyword match: {bannedHits.join(', ')}</span>
                              </div>
                            )}
                            {overLimit && (
                              <div className="px-3 py-1.5 rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-900 text-xs text-amber-800 dark:text-amber-300 font-semibold flex items-center gap-1.5">
                                <AlertTriangle className="w-4 h-4 shrink-0" />
                                <span>
                                  Shop already has {openByShop} open jobs (limit{' '}
                                  {jobFairSettings.maxOpenJobsPerShop})
                                </span>
                              </div>
                            )}
                          </div>
                        )}

                        <p className="text-xs text-gray-700 dark:text-zinc-300 leading-relaxed whitespace-pre-line">
                          {job.description || 'No description provided.'}
                        </p>
                      </div>

                      <div className="flex flex-wrap lg:flex-col items-stretch sm:items-end gap-2 shrink-0">
                        <button
                          type="button"
                          disabled={busyId === job.id}
                          onClick={() => handleApproveJob(job, false)}
                          className="px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-extrabold flex items-center justify-center gap-1.5 disabled:opacity-50"
                        >
                          <CheckCircle2 className="w-4 h-4" />
                          <span>Approve</span>
                        </button>

                        {job.merchantId && (
                          <button
                            type="button"
                            disabled={busyId === job.id}
                            onClick={() => handleApproveJob(job, true)}
                            className="px-3.5 py-2 rounded-xl bg-amber-400 hover:bg-amber-500 text-black text-xs font-extrabold flex items-center justify-center gap-1.5 disabled:opacity-50"
                          >
                            <ShieldCheck className="w-4 h-4" />
                            <span>Approve and trust this shop</span>
                          </button>
                        )}

                        <button
                          type="button"
                          disabled={busyId === job.id}
                          onClick={() => handleRejectJobModal(job)}
                          className="px-3.5 py-2 rounded-xl bg-red-600 hover:bg-red-700 text-white text-xs font-extrabold flex items-center justify-center gap-1.5 disabled:opacity-50"
                        >
                          <XCircle className="w-4 h-4" />
                          <span>Reject</span>
                        </button>

                        {job.merchantId && (
                          <button
                            type="button"
                            disabled={busyId === job.id}
                            onClick={() => handleBlockMerchantPostingModal(job)}
                            className="px-3.5 py-2 rounded-xl border border-red-300 dark:border-red-900 text-red-700 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/30 text-xs font-bold flex items-center justify-center gap-1.5 disabled:opacity-50"
                          >
                            <Ban className="w-4 h-4" />
                            <span>Block posting</span>
                          </button>
                        )}

                        <button
                          type="button"
                          onClick={() => setInspectJob(job)}
                          className="px-3 py-1.5 rounded-xl border border-gray-200 dark:border-zinc-700 text-gray-600 dark:text-zinc-300 text-xs font-bold flex items-center justify-center gap-1.5 hover:bg-gray-50 dark:hover:bg-zinc-800"
                        >
                          <Eye className="w-3.5 h-3.5" />
                          <span>Full Details</span>
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* TAB 3: APPLICATIONS */}
      {activeTab === 'applications' && (
        <div className="space-y-4">
          <div className="bg-white dark:bg-zinc-900 border border-gray-200 dark:border-zinc-800 rounded-2xl p-4 grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className="relative">
              <Search className="w-4 h-4 text-gray-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                placeholder="Search applicant name, email, phone, skills..."
                value={appSearch}
                onChange={(e) => setAppSearch(e.target.value)}
                className="w-full pl-9 pr-3 py-2 rounded-xl border border-gray-200 dark:border-zinc-800 bg-gray-50 dark:bg-zinc-950 text-xs text-gray-900 dark:text-white"
              />
            </div>

            <select
              value={appJobFilter}
              onChange={(e) => setAppJobFilter(e.target.value)}
              className="px-3 py-2 rounded-xl border border-gray-200 dark:border-zinc-800 bg-gray-50 dark:bg-zinc-950 text-xs font-bold text-gray-900 dark:text-white"
            >
              <option value="all">All Job Postings</option>
              {jobs.map((j) => (
                <option key={j.id} value={j.id}>
                  {j.title} ({j.company})
                </option>
              ))}
            </select>

            <select
              value={appStatusFilter}
              onChange={(e) =>
                setAppStatusFilter(e.target.value as 'all' | JobApplicationStatus)
              }
              className="px-3 py-2 rounded-xl border border-gray-200 dark:border-zinc-800 bg-gray-50 dark:bg-zinc-950 text-xs font-bold text-gray-900 dark:text-white"
            >
              <option value="all">All Application Statuses</option>
              {JOB_APPLICATION_STATUSES.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.label}
                </option>
              ))}
            </select>
          </div>

          <div className="bg-white dark:bg-zinc-900 border border-gray-200 dark:border-zinc-800 rounded-2xl overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-gray-50 dark:bg-zinc-950 border-b border-gray-200 dark:border-zinc-800 text-[11px] font-extrabold uppercase tracking-wider text-gray-500 dark:text-zinc-400">
                    <th className="py-3.5 px-4">Applicant (Read-only)</th>
                    <th className="py-3.5 px-4">Job Applied</th>
                    <th className="py-3.5 px-4">Skills &amp; Experience</th>
                    <th className="py-3.5 px-4">Submitted</th>
                    <th className="py-3.5 px-4">Status (Admin editable)</th>
                    <th className="py-3.5 px-4 text-right">Details</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100 dark:divide-zinc-800">
                  {filteredApplications.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="py-12 text-center text-gray-400">
                        No job applications match your filters.
                      </td>
                    </tr>
                  ) : (
                    filteredApplications.map((app) => (
                      <tr
                        key={app.id}
                        className="hover:bg-gray-50/70 dark:hover:bg-zinc-850/40 transition-colors"
                      >
                        <td className="py-3.5 px-4">
                          <div className="font-extrabold text-gray-900 dark:text-white">
                            {app.name}
                          </div>
                          <div className="text-[11px] text-gray-500 dark:text-zinc-400 mt-0.5">
                            {app.phone || '—'} · {app.email || '—'}
                          </div>
                        </td>

                        <td className="py-3.5 px-4">
                          <div className="font-bold text-gray-900 dark:text-white">
                            {app.jobTitle || jobsById[app.jobId]?.title || app.jobId}
                          </div>
                          <div className="text-[11px] text-gray-400 font-mono">
                            {app.jobMerchantId ? `Shop: ${app.jobMerchantId}` : 'Admin Post'}
                          </div>
                        </td>

                        <td className="py-3.5 px-4 max-w-xs">
                          <div className="text-gray-700 dark:text-zinc-300 truncate">
                            {app.skills.length > 0 ? app.skills.join(', ') : 'No skills listed'}
                          </div>
                          <div className="text-[11px] text-gray-400 truncate mt-0.5">
                            {app.experience || 'No experience summary'}
                          </div>
                        </td>

                        <td className="py-3.5 px-4 text-gray-600 dark:text-zinc-400 tabular-nums">
                          {formatTimestamp(app.createdAt)}
                        </td>

                        <td className="py-3.5 px-4">
                          <select
                            value={app.status}
                            disabled={busyId === app.id}
                            onChange={(e) =>
                              handleApplicationStatusChange(
                                app,
                                e.target.value as JobApplicationStatus
                              )
                            }
                            className="px-2.5 py-1.5 rounded-lg border border-gray-300 dark:border-zinc-700 bg-white dark:bg-zinc-950 text-xs font-bold text-gray-900 dark:text-white"
                          >
                            {JOB_APPLICATION_STATUSES.map((s) => (
                              <option key={s.id} value={s.id}>
                                {s.label}
                              </option>
                            ))}
                          </select>
                        </td>

                        <td className="py-3.5 px-4 text-right">
                          <button
                            type="button"
                            onClick={() => setInspectApp(app)}
                            className="px-2.5 py-1.5 rounded-lg border border-gray-200 dark:border-zinc-700 text-xs font-bold text-gray-700 dark:text-zinc-300 hover:bg-gray-100 dark:hover:bg-zinc-800 inline-flex items-center gap-1"
                          >
                            <Eye className="w-3.5 h-3.5" />
                            <span>Inspect</span>
                          </button>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* TAB 4: REPORTS */}
      {activeTab === 'reports' && (
        <div className="space-y-4">
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-1.5">
              {(['open', 'closed', 'all'] as const).map((st) => (
                <button
                  key={st}
                  type="button"
                  onClick={() => setReportStatusFilter(st)}
                  className={`px-3 py-1.5 rounded-xl text-xs font-extrabold capitalize ${
                    reportStatusFilter === st
                      ? 'bg-amber-400 text-black'
                      : 'bg-white dark:bg-zinc-900 border border-gray-200 dark:border-zinc-800 text-gray-600 dark:text-zinc-400'
                  }`}
                >
                  {st} Reports
                </button>
              ))}
            </div>
            <span className="text-xs text-gray-400 tabular-nums">
              {filteredReports.length} report(s)
            </span>
          </div>

          {filteredReports.length === 0 ? (
            <div className="bg-white dark:bg-zinc-900 border border-gray-200 dark:border-zinc-800 rounded-2xl p-12 text-center text-xs text-gray-400">
              No job reports in this view.
            </div>
          ) : (
            <div className="space-y-3">
              {filteredReports.map((rep) => {
                const linkedJob = jobsById[rep.jobId];
                return (
                  <div
                    key={rep.id}
                    className="bg-white dark:bg-zinc-900 border border-gray-200 dark:border-zinc-800 rounded-2xl p-5 flex flex-col md:flex-row md:items-start justify-between gap-4"
                  >
                    <div className="space-y-1.5 text-xs">
                      <div className="flex flex-wrap items-center gap-2">
                        <span
                          className={`px-2 py-0.5 rounded-md text-[10px] font-black uppercase ${
                            rep.status === 'open'
                              ? 'bg-red-100 text-red-700 dark:bg-red-950/40 dark:text-red-400'
                              : 'bg-gray-100 text-gray-600 dark:bg-zinc-800 dark:text-zinc-400'
                          }`}
                        >
                          {rep.status}
                        </span>
                        <span className="font-extrabold text-sm text-gray-900 dark:text-white">
                          {rep.reason || 'Reported Job'}
                        </span>
                        <span className="text-gray-400 tabular-nums">
                          · {formatTimestamp(rep.createdAt)}
                        </span>
                      </div>

                      <p className="text-gray-700 dark:text-zinc-300">
                        {rep.details || 'No additional details provided.'}
                      </p>

                      <div className="text-[11px] text-gray-500 dark:text-zinc-400 flex flex-wrap items-center gap-2 pt-1">
                        <span>
                          Job:{' '}
                          <strong className="text-gray-900 dark:text-white">
                            {linkedJob ? `${linkedJob.title} (${linkedJob.company})` : rep.jobId}
                          </strong>
                        </span>
                        {linkedJob && (
                          <span>
                            (Current status: <strong>{linkedJob.status}</strong>)
                          </span>
                        )}
                        <span>·</span>
                        <span className="font-mono">Reporter: {rep.reporterId}</span>
                      </div>
                    </div>

                    {rep.status === 'open' && (
                      <div className="flex flex-wrap items-center gap-2 shrink-0">
                        <button
                          type="button"
                          disabled={busyId === rep.id}
                          onClick={() => handleCloseReportedJob(rep)}
                          className="px-3 py-1.5 rounded-xl bg-amber-400 hover:bg-amber-500 text-black text-xs font-extrabold disabled:opacity-50"
                        >
                          Close job
                        </button>

                        {linkedJob?.merchantId && (
                          <button
                            type="button"
                            disabled={busyId === rep.id}
                            onClick={() => handleBlockShopFromReport(rep)}
                            className="px-3 py-1.5 rounded-xl bg-red-600 hover:bg-red-700 text-white text-xs font-extrabold disabled:opacity-50"
                          >
                            Block shop
                          </button>
                        )}

                        <button
                          type="button"
                          disabled={busyId === rep.id}
                          onClick={() => handleDismissReport(rep)}
                          className="px-3 py-1.5 rounded-xl border border-gray-200 dark:border-zinc-700 text-gray-600 dark:text-zinc-300 hover:bg-gray-50 dark:hover:bg-zinc-800 text-xs font-bold disabled:opacity-50"
                        >
                          Dismiss
                        </button>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* TAB 5: SETTINGS (settings/jobFair) */}
      {activeTab === 'settings' && (
        <form
          onSubmit={handleSaveJobFairSettings}
          className="bg-white dark:bg-zinc-900 border border-gray-200 dark:border-zinc-800 rounded-2xl p-6 space-y-6 max-w-3xl"
        >
          <div>
            <h3 className="text-base font-extrabold text-gray-900 dark:text-white">
              Job Fair Settings (<code className="font-mono text-amber-600">settings/jobFair</code>)
            </h3>
            <p className="text-xs text-gray-500 dark:text-zinc-400 mt-0.5">
              Default expiration window, shop open-listing caps, moderation keywords, and privacy disclaimer.
            </p>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-bold uppercase text-gray-500 dark:text-zinc-400 mb-1">
                Default Expiry Days
              </label>
              <input
                type="number"
                min={1}
                max={365}
                value={draftSettings.defaultExpiryDays}
                onChange={(e) =>
                  setDraftSettings((p) => ({
                    ...p,
                    defaultExpiryDays: Math.max(1, Number(e.target.value) || 30)
                  }))
                }
                className="w-full px-3.5 py-2.5 rounded-xl border border-gray-300 dark:border-zinc-700 bg-white dark:bg-zinc-950 text-xs font-bold tabular-nums text-gray-900 dark:text-white"
              />
            </div>

            <div>
              <label className="block text-xs font-bold uppercase text-gray-500 dark:text-zinc-400 mb-1">
                Max Open Jobs Per Shop
              </label>
              <input
                type="number"
                min={1}
                max={100}
                value={draftSettings.maxOpenJobsPerShop}
                onChange={(e) =>
                  setDraftSettings((p) => ({
                    ...p,
                    maxOpenJobsPerShop: Math.max(1, Number(e.target.value) || 5)
                  }))
                }
                className="w-full px-3.5 py-2.5 rounded-xl border border-gray-300 dark:border-zinc-700 bg-white dark:bg-zinc-950 text-xs font-bold tabular-nums text-gray-900 dark:text-white"
              />
            </div>
          </div>

          <label className="flex items-start gap-3 p-3.5 rounded-xl bg-gray-50 dark:bg-zinc-950 border border-gray-200 dark:border-zinc-800 cursor-pointer">
            <input
              type="checkbox"
              checked={draftSettings.autoCloseExpired}
              onChange={(e) =>
                setDraftSettings((p) => ({ ...p, autoCloseExpired: e.target.checked }))
              }
              className="mt-0.5 w-4 h-4 accent-amber-500"
            />
            <div className="text-xs">
              <span className="font-extrabold text-gray-900 dark:text-white block">
                Auto-close expired listings
              </span>
              <span className="text-gray-500 dark:text-zinc-400">
                Automatically marks open jobs whose expiresAt timestamp has passed as closed.
              </span>
            </div>
          </label>

          <div className="space-y-2">
            <label className="block text-xs font-bold uppercase text-gray-500 dark:text-zinc-400">
              Banned Words
            </label>
            <div className="flex gap-2">
              <input
                type="text"
                value={newBannedWord}
                onChange={(e) => setNewBannedWord(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    addBannedWordChip();
                  }
                }}
                placeholder="Type word(s) separated by commas and click Add..."
                className="flex-1 px-3.5 py-2 rounded-xl border border-gray-300 dark:border-zinc-700 bg-white dark:bg-zinc-950 text-xs text-gray-900 dark:text-white"
              />
              <button
                type="button"
                onClick={addBannedWordChip}
                className="px-4 py-2 rounded-xl bg-gray-100 dark:bg-zinc-800 hover:bg-gray-200 dark:hover:bg-zinc-700 text-xs font-bold text-gray-800 dark:text-white"
              >
                Add
              </button>
            </div>

            {draftSettings.bannedWords.length > 0 ? (
              <div className="flex flex-wrap gap-1.5 pt-1">
                {draftSettings.bannedWords.map((word) => (
                  <span
                    key={word}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-xs font-semibold text-red-700 dark:text-red-300"
                  >
                    <span>{word}</span>
                    <button
                      type="button"
                      onClick={() =>
                        setDraftSettings((p) => ({
                          ...p,
                          bannedWords: p.bannedWords.filter((w) => w !== word)
                        }))
                      }
                      className="hover:text-red-900 dark:hover:text-white"
                    >
                      <X className="w-3 h-3" />
                    </button>
                  </span>
                ))}
              </div>
            ) : (
              <p className="text-[11px] text-gray-400">No banned words configured.</p>
            )}
          </div>

          <div className="space-y-1.5">
            <label className="block text-xs font-bold uppercase text-gray-500 dark:text-zinc-400">
              Applicant Privacy Notice
            </label>
            <textarea
              rows={3}
              value={draftSettings.privacyNotice}
              onChange={(e) =>
                setDraftSettings((p) => ({ ...p, privacyNotice: e.target.value }))
              }
              className="w-full px-3.5 py-2.5 rounded-xl border border-gray-300 dark:border-zinc-700 bg-white dark:bg-zinc-950 text-xs text-gray-900 dark:text-white"
            />
          </div>

          <div className="flex justify-end">
            <button
              type="submit"
              disabled={savingSettings}
              className="delivio-btn-yellow px-5 py-2.5 rounded-xl text-xs font-extrabold flex items-center gap-2 disabled:opacity-50"
            >
              {savingSettings ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <Save className="w-4 h-4" />
              )}
              <span>Save Job Fair Settings</span>
            </button>
          </div>
        </form>
      )}

      {/* CREATE / EDIT JOB MODAL */}
      {jobModalOpen && jobForm && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white dark:bg-zinc-900 border border-gray-200 dark:border-zinc-800 rounded-3xl max-w-3xl w-full max-h-[92vh] overflow-y-auto p-6 shadow-2xl space-y-5">
            <div className="flex items-center justify-between gap-3 pb-3 border-b border-gray-100 dark:border-zinc-800">
              <div className="flex items-center gap-2.5">
                <Briefcase className="w-5 h-5 text-amber-500" />
                <h2 className="text-lg font-extrabold text-gray-900 dark:text-white">
                  {editingJob ? `Edit Job: ${editingJob.title}` : 'Post Admin Job Listing'}
                </h2>
              </div>
              <button
                type="button"
                onClick={() => !savingJob && setJobModalOpen(false)}
                className="p-1.5 rounded-xl text-gray-400 hover:bg-gray-100 dark:hover:bg-zinc-800"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {findBannedWordMatches(
              `${jobForm.title} ${jobForm.description}`,
              jobFairSettings.bannedWords
            ).length > 0 && (
              <div className="p-3 rounded-xl bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-400 font-semibold flex items-center gap-2">
                <AlertTriangle className="w-4 h-4 shrink-0" />
                <span>
                  Matches configured banned words:{' '}
                  {findBannedWordMatches(
                    `${jobForm.title} ${jobForm.description}`,
                    jobFairSettings.bannedWords
                  ).join(', ')}
                </span>
              </div>
            )}

            <form onSubmit={handleSaveJob} className="space-y-4 text-xs">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-bold uppercase text-gray-500 mb-1">Job Title *</label>
                  <input
                    type="text"
                    required
                    value={jobForm.title}
                    onChange={(e) => setJobForm((p) => (p ? { ...p, title: e.target.value } : null))}
                    placeholder="e.g. Store Cashier / Operations Lead"
                    className="w-full px-3 py-2 rounded-xl border border-gray-300 dark:border-zinc-700 bg-white dark:bg-zinc-950 text-gray-900 dark:text-white font-bold"
                  />
                </div>

                <div>
                  <label className="block font-bold uppercase text-gray-500 mb-1">Company *</label>
                  <input
                    type="text"
                    required
                    value={jobForm.company}
                    onChange={(e) => setJobForm((p) => (p ? { ...p, company: e.target.value } : null))}
                    className="w-full px-3 py-2 rounded-xl border border-gray-300 dark:border-zinc-700 bg-white dark:bg-zinc-950 text-gray-900 dark:text-white font-bold"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block font-bold uppercase text-gray-500 mb-1">Reach</label>
                  <select
                    value={jobForm.reach}
                    onChange={(e) =>
                      setJobForm((p) => (p ? { ...p, reach: e.target.value as JobReach } : null))
                    }
                    className="w-full px-3 py-2 rounded-xl border border-gray-300 dark:border-zinc-700 bg-white dark:bg-zinc-950 font-bold text-gray-900 dark:text-white"
                  >
                    <option value="local">Local City</option>
                    <option value="global">Global (All Cities)</option>
                  </select>
                </div>

                <div>
                  <label className="block font-bold uppercase text-gray-500 mb-1">City</label>
                  <select
                    value={jobForm.cityId}
                    onChange={(e) => {
                      const nextId = e.target.value;
                      const cityObj = cities.find((c) => c.id === nextId);
                      setJobForm((p) =>
                        p
                          ? {
                              ...p,
                              cityId: nextId,
                              lat: cityObj?.center?.lat ? Number(cityObj.center.lat) : p.lat,
                              lng: cityObj?.center?.lng ? Number(cityObj.center.lng) : p.lng
                            }
                          : null
                      );
                    }}
                    className="w-full px-3 py-2 rounded-xl border border-gray-300 dark:border-zinc-700 bg-white dark:bg-zinc-950 font-bold text-gray-900 dark:text-white"
                  >
                    <option value="">-- Global / Unassigned --</option>
                    {cities.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block font-bold uppercase text-gray-500 mb-1">Work Type</label>
                  <select
                    value={jobForm.workType}
                    onChange={(e) =>
                      setJobForm((p) => (p ? { ...p, workType: e.target.value as JobWorkType } : null))
                    }
                    className="w-full px-3 py-2 rounded-xl border border-gray-300 dark:border-zinc-700 bg-white dark:bg-zinc-950 font-bold text-gray-900 dark:text-white"
                  >
                    {JOB_WORK_TYPES.map((w) => (
                      <option key={w.id} value={w.id}>
                        {w.label}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block font-bold uppercase text-gray-500 mb-1">Category</label>
                  <select
                    value={jobForm.category}
                    onChange={(e) => setJobForm((p) => (p ? { ...p, category: e.target.value } : null))}
                    className="w-full px-3 py-2 rounded-xl border border-gray-300 dark:border-zinc-700 bg-white dark:bg-zinc-950 font-bold text-gray-900 dark:text-white"
                  >
                    {JOB_CATEGORIES.map((cat) => (
                      <option key={cat} value={cat}>
                        {cat}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block font-bold uppercase text-gray-500 mb-1">Vacancies</label>
                  <input
                    type="number"
                    min={1}
                    value={jobForm.vacancies}
                    onChange={(e) => setJobForm((p) => (p ? { ...p, vacancies: e.target.value } : null))}
                    className="w-full px-3 py-2 rounded-xl border border-gray-300 dark:border-zinc-700 bg-white dark:bg-zinc-950 font-bold tabular-nums text-gray-900 dark:text-white"
                  />
                </div>

                <div>
                  <label className="block font-bold uppercase text-gray-500 mb-1">Status</label>
                  <select
                    value={jobForm.status}
                    onChange={(e) =>
                      setJobForm((p) => (p ? { ...p, status: e.target.value as JobStatus } : null))
                    }
                    className="w-full px-3 py-2 rounded-xl border border-gray-300 dark:border-zinc-700 bg-white dark:bg-zinc-950 font-bold text-gray-900 dark:text-white"
                  >
                    <option value="open">Open</option>
                    <option value="pending">Pending</option>
                    <option value="closed">Closed</option>
                    <option value="rejected">Rejected</option>
                  </select>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-6 p-3 rounded-xl bg-gray-50 dark:bg-zinc-950 border border-gray-200 dark:border-zinc-800">
                <label className="flex items-center gap-2 font-bold cursor-pointer">
                  <input
                    type="checkbox"
                    checked={jobForm.remote}
                    onChange={(e) => setJobForm((p) => (p ? { ...p, remote: e.target.checked } : null))}
                    className="w-4 h-4 accent-amber-500"
                  />
                  <span>Remote eligible</span>
                </label>

                <label className="flex items-center gap-2 font-bold cursor-pointer">
                  <input
                    type="checkbox"
                    checked={jobForm.featured}
                    onChange={(e) =>
                      setJobForm((p) => (p ? { ...p, featured: e.target.checked } : null))
                    }
                    className="w-4 h-4 accent-amber-500"
                  />
                  <span>Featured listing</span>
                </label>

                <label className="flex items-center gap-2 font-bold cursor-pointer">
                  <input
                    type="checkbox"
                    checked={jobForm.salaryHidden}
                    onChange={(e) =>
                      setJobForm((p) => (p ? { ...p, salaryHidden: e.target.checked } : null))
                    }
                    className="w-4 h-4 accent-amber-500"
                  />
                  <span>Hide salary</span>
                </label>
              </div>

              {/* Salary */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block font-bold uppercase text-gray-500 mb-1">Salary Min (₱)</label>
                  <input
                    type="number"
                    min={0}
                    disabled={jobForm.salaryHidden}
                    value={jobForm.salaryMin}
                    onChange={(e) => setJobForm((p) => (p ? { ...p, salaryMin: e.target.value } : null))}
                    className="w-full px-3 py-2 rounded-xl border border-gray-300 dark:border-zinc-700 bg-white dark:bg-zinc-950 tabular-nums text-gray-900 dark:text-white disabled:opacity-50"
                  />
                </div>
                <div>
                  <label className="block font-bold uppercase text-gray-500 mb-1">Salary Max (₱)</label>
                  <input
                    type="number"
                    min={0}
                    disabled={jobForm.salaryHidden}
                    value={jobForm.salaryMax}
                    onChange={(e) => setJobForm((p) => (p ? { ...p, salaryMax: e.target.value } : null))}
                    className="w-full px-3 py-2 rounded-xl border border-gray-300 dark:border-zinc-700 bg-white dark:bg-zinc-950 tabular-nums text-gray-900 dark:text-white disabled:opacity-50"
                  />
                </div>
                <div>
                  <label className="block font-bold uppercase text-gray-500 mb-1">Pay Period</label>
                  <select
                    value={jobForm.salaryPeriod}
                    onChange={(e) =>
                      setJobForm((p) =>
                        p ? { ...p, salaryPeriod: e.target.value as JobSalaryPeriod } : null
                      )
                    }
                    className="w-full px-3 py-2 rounded-xl border border-gray-300 dark:border-zinc-700 bg-white dark:bg-zinc-950 font-bold text-gray-900 dark:text-white"
                  >
                    {JOB_SALARY_PERIODS.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.label}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {/* Dates */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block font-bold uppercase text-gray-500 mb-1">Application Deadline</label>
                  <input
                    type="date"
                    value={jobForm.deadlineDate}
                    onChange={(e) =>
                      setJobForm((p) => (p ? { ...p, deadlineDate: e.target.value } : null))
                    }
                    className="w-full px-3 py-2 rounded-xl border border-gray-300 dark:border-zinc-700 bg-white dark:bg-zinc-950 text-gray-900 dark:text-white"
                  />
                </div>
                <div>
                  <label className="block font-bold uppercase text-gray-500 mb-1">Target Start Date</label>
                  <input
                    type="date"
                    value={jobForm.startDate}
                    onChange={(e) => setJobForm((p) => (p ? { ...p, startDate: e.target.value } : null))}
                    className="w-full px-3 py-2 rounded-xl border border-gray-300 dark:border-zinc-700 bg-white dark:bg-zinc-950 text-gray-900 dark:text-white"
                  />
                </div>
                <div>
                  <label className="block font-bold uppercase text-gray-500 mb-1">Listing Expires At *</label>
                  <input
                    type="date"
                    required
                    value={jobForm.expiresDate}
                    onChange={(e) =>
                      setJobForm((p) => (p ? { ...p, expiresDate: e.target.value } : null))
                    }
                    className="w-full px-3 py-2 rounded-xl border border-gray-300 dark:border-zinc-700 bg-white dark:bg-zinc-950 text-gray-900 dark:text-white"
                  />
                </div>
              </div>

              {/* Apply Method */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block font-bold uppercase text-gray-500 mb-1">Apply Method</label>
                  <select
                    value={jobForm.applyMethod}
                    onChange={(e) =>
                      setJobForm((p) =>
                        p ? { ...p, applyMethod: e.target.value as JobApplyMethod } : null
                      )
                    }
                    className="w-full px-3 py-2 rounded-xl border border-gray-300 dark:border-zinc-700 bg-white dark:bg-zinc-950 font-bold text-gray-900 dark:text-white"
                  >
                    <option value="in_app">In-App Form</option>
                    <option value="phone">Phone Call / SMS</option>
                    <option value="email">Email</option>
                  </select>
                </div>
                <div>
                  <label className="block font-bold uppercase text-gray-500 mb-1">Apply Phone</label>
                  <input
                    type="text"
                    value={jobForm.applyPhone}
                    onChange={(e) =>
                      setJobForm((p) => (p ? { ...p, applyPhone: e.target.value } : null))
                    }
                    placeholder="+63 9..."
                    className="w-full px-3 py-2 rounded-xl border border-gray-300 dark:border-zinc-700 bg-white dark:bg-zinc-950 text-gray-900 dark:text-white"
                  />
                </div>
                <div>
                  <label className="block font-bold uppercase text-gray-500 mb-1">Apply Email</label>
                  <input
                    type="email"
                    value={jobForm.applyEmail}
                    onChange={(e) =>
                      setJobForm((p) => (p ? { ...p, applyEmail: e.target.value } : null))
                    }
                    placeholder="jobs@company.com"
                    className="w-full px-3 py-2 rounded-xl border border-gray-300 dark:border-zinc-700 bg-white dark:bg-zinc-950 text-gray-900 dark:text-white"
                  />
                </div>
              </div>

              {/* Description / Requirements / Benefits */}
              <div>
                <label className="block font-bold uppercase text-gray-500 mb-1">Description</label>
                <textarea
                  rows={3}
                  value={jobForm.description}
                  onChange={(e) =>
                    setJobForm((p) => (p ? { ...p, description: e.target.value } : null))
                  }
                  className="w-full px-3 py-2 rounded-xl border border-gray-300 dark:border-zinc-700 bg-white dark:bg-zinc-950 text-gray-900 dark:text-white"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-bold uppercase text-gray-500 mb-1">
                    Requirements (one per line)
                  </label>
                  <textarea
                    rows={3}
                    value={jobForm.requirementsText}
                    onChange={(e) =>
                      setJobForm((p) => (p ? { ...p, requirementsText: e.target.value } : null))
                    }
                    placeholder="Valid driver's license&#10;At least 1 year experience"
                    className="w-full px-3 py-2 rounded-xl border border-gray-300 dark:border-zinc-700 bg-white dark:bg-zinc-950 text-gray-900 dark:text-white"
                  />
                </div>

                <div>
                  <label className="block font-bold uppercase text-gray-500 mb-1">
                    Benefits (one per line)
                  </label>
                  <textarea
                    rows={3}
                    value={jobForm.benefitsText}
                    onChange={(e) =>
                      setJobForm((p) => (p ? { ...p, benefitsText: e.target.value } : null))
                    }
                    placeholder="Free staff meal&#10;SSS / PhilHealth"
                    className="w-full px-3 py-2 rounded-xl border border-gray-300 dark:border-zinc-700 bg-white dark:bg-zinc-950 text-gray-900 dark:text-white"
                  />
                </div>
              </div>

              {/* Address + Coordinates */}
              <div className="p-3.5 rounded-2xl bg-gray-50 dark:bg-zinc-950 border border-gray-200 dark:border-zinc-800 space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-bold text-gray-700 dark:text-zinc-200 flex items-center gap-1.5">
                    <MapPin className="w-4 h-4 text-amber-500" /> Work Location
                  </span>
                  <button
                    type="button"
                    onClick={() => setShowJobMap((v) => !v)}
                    className="px-2.5 py-1 rounded-lg bg-amber-100 dark:bg-amber-950/60 text-amber-900 dark:text-amber-300 font-bold flex items-center gap-1"
                  >
                    <MapIcon className="w-3.5 h-3.5" />
                    <span>{showJobMap ? 'Hide Map' : 'Pin on Map'}</span>
                  </button>
                </div>

                <input
                  type="text"
                  value={jobForm.address}
                  onChange={(e) => setJobForm((p) => (p ? { ...p, address: e.target.value } : null))}
                  placeholder="Workplace street address"
                  className="w-full px-3 py-2 rounded-xl border border-gray-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-gray-900 dark:text-white"
                />

                <div className="grid grid-cols-2 gap-2.5">
                  <input
                    type="number"
                    step="0.000001"
                    value={jobForm.lat}
                    onChange={(e) =>
                      setJobForm((p) => (p ? { ...p, lat: Number(e.target.value) || 0 } : null))
                    }
                    className="px-3 py-1.5 rounded-lg border border-gray-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 font-mono tabular-nums text-gray-900 dark:text-white"
                  />
                  <input
                    type="number"
                    step="0.000001"
                    value={jobForm.lng}
                    onChange={(e) =>
                      setJobForm((p) => (p ? { ...p, lng: Number(e.target.value) || 0 } : null))
                    }
                    className="px-3 py-1.5 rounded-lg border border-gray-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 font-mono tabular-nums text-gray-900 dark:text-white"
                  />
                </div>

                {showJobMap && (
                  <div
                    ref={jobMapContainerRef}
                    className="w-full h-48 rounded-xl overflow-hidden border border-gray-200 dark:border-zinc-800 z-0"
                  />
                )}
              </div>

              <div className="flex items-center justify-end gap-3 pt-2">
                <button
                  type="button"
                  disabled={savingJob}
                  onClick={() => setJobModalOpen(false)}
                  className="px-4 py-2 rounded-xl border border-gray-200 dark:border-zinc-700 font-bold text-gray-700 dark:text-zinc-300"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={savingJob}
                  className="delivio-btn-yellow px-5 py-2 rounded-xl font-extrabold flex items-center gap-2 disabled:opacity-50"
                >
                  {savingJob ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <Save className="w-4 h-4" />
                  )}
                  <span>{editingJob ? 'Save Changes' : 'Publish Job'}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* INSPECT JOB MODAL */}
      {inspectJob && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white dark:bg-zinc-900 border border-gray-200 dark:border-zinc-800 rounded-3xl max-w-2xl w-full max-h-[90vh] overflow-y-auto p-6 space-y-4 shadow-2xl text-xs">
            <div className="flex items-start justify-between gap-3 pb-3 border-b border-gray-100 dark:border-zinc-800">
              <div>
                <h3 className="text-lg font-extrabold text-gray-900 dark:text-white">
                  {inspectJob.title}
                </h3>
                <p className="text-gray-500 dark:text-zinc-400 flex items-center gap-2 mt-0.5">
                  <Building2 className="w-3.5 h-3.5" />
                  <span>{inspectJob.company}</span>
                  <span>·</span>
                  <span>{inspectJob.postedBy === 'admin' ? 'Admin Post' : `Merchant ${inspectJob.merchantId}`}</span>
                </p>
              </div>
              <button
                type="button"
                onClick={() => setInspectJob(null)}
                className="p-1.5 rounded-xl text-gray-400 hover:bg-gray-100 dark:hover:bg-zinc-800"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 bg-gray-50 dark:bg-zinc-950 p-3.5 rounded-2xl border border-gray-200 dark:border-zinc-800">
              <div>
                <span className="text-[10px] uppercase text-gray-400 font-bold block">Reach &amp; City</span>
                <span className="font-bold text-gray-900 dark:text-white">
                  {inspectJob.reach} {inspectJob.cityName ? `(${inspectJob.cityName})` : ''}
                </span>
              </div>
              <div>
                <span className="text-[10px] uppercase text-gray-400 font-bold block">Work Type</span>
                <span className="font-bold text-gray-900 dark:text-white">{inspectJob.workType}</span>
              </div>
              <div>
                <span className="text-[10px] uppercase text-gray-400 font-bold block">Salary</span>
                <span className="font-bold text-gray-900 dark:text-white tabular-nums">
                  {formatSalaryLabel(inspectJob)}
                </span>
              </div>
              <div>
                <span className="text-[10px] uppercase text-gray-400 font-bold block">Vacancies</span>
                <span className="font-bold text-gray-900 dark:text-white tabular-nums">{inspectJob.vacancies}</span>
              </div>
              <div>
                <span className="text-[10px] uppercase text-gray-400 font-bold block">Apply Method</span>
                <span className="font-bold text-gray-900 dark:text-white">{inspectJob.apply?.method}</span>
              </div>
              <div>
                <span className="text-[10px] uppercase text-gray-400 font-bold block">Expires At</span>
                <span className="font-bold text-gray-900 dark:text-white">
                  {formatTimestamp(inspectJob.expiresAt)}
                </span>
              </div>
            </div>

            {inspectJob.rejectReason && (
              <div className="p-3 rounded-xl bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-900 text-red-700 dark:text-red-400">
                <strong>Rejection Reason: </strong>
                {inspectJob.rejectReason}
              </div>
            )}

            <div>
              <h4 className="font-extrabold uppercase text-[11px] text-gray-500 mb-1">Description</h4>
              <p className="text-gray-800 dark:text-zinc-200 whitespace-pre-line leading-relaxed">
                {inspectJob.description || '—'}
              </p>
            </div>

            {inspectJob.requirements.length > 0 && (
              <div>
                <h4 className="font-extrabold uppercase text-[11px] text-gray-500 mb-1">Requirements</h4>
                <ul className="list-disc pl-5 space-y-1 text-gray-700 dark:text-zinc-300">
                  {inspectJob.requirements.map((r, i) => (
                    <li key={i}>{r}</li>
                  ))}
                </ul>
              </div>
            )}

            {inspectJob.benefits.length > 0 && (
              <div>
                <h4 className="font-extrabold uppercase text-[11px] text-gray-500 mb-1">Benefits</h4>
                <ul className="list-disc pl-5 space-y-1 text-gray-700 dark:text-zinc-300">
                  {inspectJob.benefits.map((b, i) => (
                    <li key={i}>{b}</li>
                  ))}
                </ul>
              </div>
            )}

            {(inspectJob.apply?.phone || inspectJob.apply?.email || inspectJob.address) && (
              <div className="pt-2 border-t border-gray-100 dark:border-zinc-800 flex flex-wrap gap-4 text-gray-600 dark:text-zinc-300">
                {inspectJob.address && (
                  <span className="inline-flex items-center gap-1">
                    <MapPin className="w-3.5 h-3.5 text-amber-500" /> {inspectJob.address}
                  </span>
                )}
                {inspectJob.apply?.phone && (
                  <span className="inline-flex items-center gap-1">
                    <Phone className="w-3.5 h-3.5 text-emerald-500" /> {inspectJob.apply.phone}
                  </span>
                )}
                {inspectJob.apply?.email && (
                  <span className="inline-flex items-center gap-1">
                    <Mail className="w-3.5 h-3.5 text-blue-500" /> {inspectJob.apply.email}
                  </span>
                )}
              </div>
            )}
          </div>
        </div>
      )}

      {/* INSPECT APPLICATION MODAL (Read-only details; Admin can only update status) */}
      {inspectApp && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white dark:bg-zinc-900 border border-gray-200 dark:border-zinc-800 rounded-3xl max-w-xl w-full max-h-[90vh] overflow-y-auto p-6 space-y-4 shadow-2xl text-xs">
            <div className="flex items-start justify-between gap-3 pb-3 border-b border-gray-100 dark:border-zinc-800">
              <div>
                <h3 className="text-lg font-extrabold text-gray-900 dark:text-white">
                  {inspectApp.name}
                </h3>
                <p className="text-gray-500 dark:text-zinc-400">
                  Applied for <strong>{inspectApp.jobTitle}</strong> · {formatTimestamp(inspectApp.createdAt)}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setInspectApp(null)}
                className="p-1.5 rounded-xl text-gray-400 hover:bg-gray-100 dark:hover:bg-zinc-800"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-3.5 rounded-2xl bg-gray-50 dark:bg-zinc-950 border border-gray-200 dark:border-zinc-800 flex items-center justify-between gap-3">
              <div>
                <span className="font-extrabold text-gray-900 dark:text-white block">
                  Application Status
                </span>
                <span className="text-[11px] text-gray-500">
                  Admin can only change status; applicant details are read-only.
                </span>
              </div>
              <select
                value={inspectApp.status}
                disabled={busyId === inspectApp.id}
                onChange={(e) =>
                  handleApplicationStatusChange(inspectApp, e.target.value as JobApplicationStatus)
                }
                className="px-3 py-1.5 rounded-xl border border-gray-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 font-bold text-gray-900 dark:text-white"
              >
                {JOB_APPLICATION_STATUSES.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.label}
                  </option>
                ))}
              </select>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <span className="text-[10px] font-bold uppercase text-gray-400 block">Phone</span>
                <span className="font-bold text-gray-900 dark:text-white">{inspectApp.phone || '—'}</span>
              </div>
              <div>
                <span className="text-[10px] font-bold uppercase text-gray-400 block">Email</span>
                <span className="font-bold text-gray-900 dark:text-white">{inspectApp.email || '—'}</span>
              </div>
            </div>

            <div>
              <span className="text-[10px] font-bold uppercase text-gray-400 block mb-1">Skills</span>
              {inspectApp.skills.length > 0 ? (
                <div className="flex flex-wrap gap-1.5">
                  {inspectApp.skills.map((s, idx) => (
                    <span
                      key={idx}
                      className="px-2 py-0.5 rounded-md bg-gray-100 dark:bg-zinc-800 font-semibold text-gray-800 dark:text-zinc-200"
                    >
                      {s}
                    </span>
                  ))}
                </div>
              ) : (
                <span className="text-gray-400">None provided</span>
              )}
            </div>

            <div>
              <span className="text-[10px] font-bold uppercase text-gray-400 block mb-1">Experience</span>
              <p className="text-gray-800 dark:text-zinc-200 whitespace-pre-line">
                {inspectApp.experience || '—'}
              </p>
            </div>

            <div>
              <span className="text-[10px] font-bold uppercase text-gray-400 block mb-1">Message</span>
              <p className="text-gray-800 dark:text-zinc-200 whitespace-pre-line">
                {inspectApp.message || '—'}
              </p>
            </div>

            {inspectApp.resumeUrl && (
              <div>
                <span className="text-[10px] font-bold uppercase text-gray-400 block mb-1">Resume</span>
                {isValidHttpsUrl(inspectApp.resumeUrl) ? (
                  <a
                    href={inspectApp.resumeUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1.5 text-amber-600 dark:text-amber-400 font-bold hover:underline"
                  >
                    <ExternalLink className="w-3.5 h-3.5" />
                    <span>Open Resume Link</span>
                  </a>
                ) : (
                  <span className="text-gray-400 font-mono">{inspectApp.resumeUrl}</span>
                )}
              </div>
            )}

            {inspectApp.employerNote && (
              <div className="p-3 rounded-xl bg-amber-50/70 dark:bg-amber-950/20 border border-amber-200 dark:border-amber-900">
                <span className="text-[10px] font-bold uppercase text-amber-700 dark:text-amber-400 block mb-0.5">
                  Employer Note (Read-only)
                </span>
                <p className="text-gray-800 dark:text-zinc-200">{inspectApp.employerNote}</p>
              </div>
            )}
          </div>
        </div>
      )}

      {/* CONFIRMATION MODAL */}
      <ConfirmationModal
        isOpen={Boolean(confirmAction)}
        onClose={() => setConfirmAction(null)}
        onConfirm={async (reason) => {
          if (confirmAction) {
            await confirmAction.onConfirm(reason);
          }
        }}
        title={confirmAction?.title || 'Confirm'}
        message={confirmAction?.message || ''}
        confirmLabel={confirmAction?.confirmLabel || 'Confirm'}
        reasonRequired={confirmAction?.reasonRequired}
        reasonPlaceholder={confirmAction?.reasonPlaceholder}
        isDestructive={confirmAction?.isDestructive ?? true}
      />
    </div>
  );
};
