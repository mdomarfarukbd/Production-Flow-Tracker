import React, { useState, useEffect, useRef, useMemo } from 'react';
import {
  DeliveryRecord,
  DeliveryPriority,
  DeliveryStatus,
  UserRole,
  ReceiveGrade,
  ReceiveRecord,
  DeliveryStockLink,
} from '../types';
import {
  formatCurrentDateTime,
  formatDateToLocalISO,
  normalizeBatch,
  normalizeDevelopment,
  checkDuplicateBatch,
  getDistinctDevelopments,
} from '../services/storage';
import { allocateDeliveriesToReceives } from '../services/stockService';
import { RECEIVE_GRADES, resolveDeliveryGrade } from '../services/receiveValidation';
import { formatWeightDisplay, round2 } from '../services/formatters';
import { apiFetch } from '../services/apiClient';
import {
  X,
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  Sparkles,
  Loader2,
  Camera,
  Download,
  Image as ImageIcon,
  Trash2,
  RotateCw,
  Clock,
  Eye,
  EyeOff,
  FlipHorizontal,
  Zap,
  ZapOff,
  Upload,
  Link2,
  PackageCheck,
  Search,
  Plus,
  ExternalLink,
  ClipboardPaste,
  Lock,
  Check,
} from 'lucide-react';
import {
  buildPlCreationUrl,
  buildPlPayloadFromRecord,
  IncomingPlImportItem,
  normalizePlTrackerUrl,
  parsePastedPlTransferInput,
} from '../services/plIntegration';

interface NewEntryModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSave: (record: DeliveryRecord) => void;
  existingRecords: DeliveryRecord[];
  receives?: ReceiveRecord[];
  editRecord?: DeliveryRecord | null;
  currentUser?: string;
  currentRole?: UserRole | null;
  plTrackerUrl?: string;
  onSavePlTrackerUrl?: (url: string) => void;
  plDraft?: IncomingPlImportItem | null;
}

const GRADE_ACTIVE_CLASSES: Record<ReceiveGrade, string> = {
  A: 'bg-emerald-700 text-white border-emerald-700 shadow-xs',
  B: 'bg-blue-700 text-white border-blue-700 shadow-xs',
  C: 'bg-amber-600 text-white border-amber-600 shadow-xs',
  D: 'bg-rose-700 text-white border-rose-700 shadow-xs',
  Sample: 'bg-purple-800 text-white border-purple-800 shadow-xs',
};

export const NewEntryModal: React.FC<NewEntryModalProps> = ({
  isOpen,
  onClose,
  onSave,
  existingRecords,
  receives = [],
  editRecord = null,
  currentUser = 'Admin',
  currentRole = 'admin',
  plTrackerUrl = '',
  onSavePlTrackerUrl,
  plDraft = null,
}) => {
  const isAdmin = currentRole === 'admin';
  const [grade, setGrade] = useState<ReceiveGrade>('A');
  const orderType = grade === 'Sample' ? 'Sample' : 'Bulk';
  const [development, setDevelopment] = useState('');
  const [batch, setBatch] = useState('');
  const [salesOrder, setSalesOrder] = useState('');
  const [customerName, setCustomerName] = useState('');
  const [color, setColor] = useState('');
  const [priority, setPriority] = useState<DeliveryPriority>('Regular');
  const [rollQty, setRollQty] = useState('');
  const [kgQty, setKgQty] = useState('');
  const [dateTime, setDateTime] = useState('');
  const [deliveredDateTime, setDeliveredDateTime] = useState('');
  const [entryStatus, setEntryStatus] = useState<DeliveryStatus>('Pending');
  const [remarks, setRemarks] = useState('');

  // PL Tracker quick-paste & Entry PL setup state
  const [showPlPasteBox, setShowPlPasteBox] = useState(false);
  const [plPasteRaw, setPlPasteRaw] = useState('');
  const [plPasteFeedback, setPlPasteFeedback] = useState<string | null>(null);
  const [showPlUrlSetup, setShowPlUrlSetup] = useState(false);
  const [plUrlInput, setPlUrlInput] = useState('');
  const [plCopiedSuccess, setPlCopiedSuccess] = useState(false);

  // Admin-only Knitted / Received Stock linking state
  const [linkedReceives, setLinkedReceives] = useState<DeliveryStockLink[]>([]);
  const [stockSearch, setStockSearch] = useState('');
  const [showStockPicker, setShowStockPicker] = useState(false);

  // Requisition Image state (best quality, admin-only access)
  const [requisitionImage, setRequisitionImage] = useState<string | null>(null);
  const [requisitionImageMimeType, setRequisitionImageMimeType] = useState<string>('image/jpeg');
  const [lastUploadedBase64, setLastUploadedBase64] = useState<string | null>(null);

  // Autocomplete state for Development, Customer, Sales Order, and Color
  const [showDevSuggestions, setShowDevSuggestions] = useState(false);
  const devContainerRef = useRef<HTMLDivElement>(null);

  const [showCustomerSuggestions, setShowCustomerSuggestions] = useState(false);
  const customerContainerRef = useRef<HTMLDivElement>(null);

  const [showSoSuggestions, setShowSoSuggestions] = useState(false);
  const soContainerRef = useRef<HTMLDivElement>(null);

  const [showColorSuggestions, setShowColorSuggestions] = useState(false);
  const colorContainerRef = useRef<HTMLDivElement>(null);

  // Dedicated Direct Camera vs Gallery File Pickers
  const directCameraInputRef = useRef<HTMLInputElement>(null);
  const galleryInputRef = useRef<HTMLInputElement>(null);

  // In-App Live Camera Viewfinder State
  const [isLiveCameraOpen, setIsLiveCameraOpen] = useState(false);
  const [cameraFacingMode, setCameraFacingMode] = useState<'environment' | 'user'>('environment');
  const [cameraTorchOn, setCameraTorchOn] = useState(false);
  const videoRef = useRef<HTMLVideoElement>(null);
  const cameraStreamRef = useRef<MediaStream | null>(null);

  // Rate Limit 429 Cooldown countdown (in seconds)
  const [rateLimitCooldown, setRateLimitCooldown] = useState<number>(0);
  const cooldownTimerRef = useRef<NodeJS.Timeout | null>(null);

  // AI OCR Scanning state with 60s timer and status tracking
  const [isScanning, setIsScanning] = useState(false);
  const [scanSeconds, setScanSeconds] = useState(0);
  const [scanStatus, setScanStatus] = useState<'idle' | 'processing' | 'success' | 'error' | 'timeout'>('idle');
  const [scanMessage, setScanMessage] = useState<string | null>(null);
  const [scanIsDemandSpike, setScanIsDemandSpike] = useState(false);
  const [showFullImagePreview, setShowFullImagePreview] = useState(false);
  const scanTimerRef = useRef<NodeJS.Timeout | null>(null);
  const scanAbortRef = useRef<AbortController | null>(null);

  // Validation state
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [saveSuccessMessage, setSaveSuccessMessage] = useState<string | null>(null);

  // Gemini API Key state for custom key support
  const [showApiKeyInput, setShowApiKeyInput] = useState(false);
  const [customApiKey, setCustomApiKey] = useState<string>(() => {
    try {
      return localStorage.getItem('user_gemini_api_key') || '';
    } catch (_) {
      return '';
    }
  });

  // Distinct lists from existing records for autocomplete
  const existingDevs = getDistinctDevelopments(existingRecords);

  const existingCustomers: string[] = useMemo<string[]>(() => {
    const set = new Set<string>();
    existingRecords.forEach(r => {
      const c = (r.customerName || '').trim();
      if (c) set.add(c);
    });
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [existingRecords]);

  const existingSalesOrders: string[] = useMemo<string[]>(() => {
    const set = new Set<string>();
    existingRecords.forEach(r => {
      const s = (r.salesOrder || '').trim();
      if (s) set.add(s);
    });
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [existingRecords]);

  const existingColors: string[] = useMemo<string[]>(() => {
    const set = new Set<string>();
    existingRecords.forEach(r => {
      const c = (r.color || '').trim();
      if (c) set.add(c);
    });
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [existingRecords]);

  // Dynamic current year 2-digit suffix (e.g. 26 for 2026, 27 for 2027)
  const getYearSuffix = () => new Date().getFullYear().toString().slice(-2);

  // Cleanup timers, camera streams, and abort requests on unmount
  useEffect(() => {
    return () => {
      if (scanTimerRef.current) clearInterval(scanTimerRef.current);
      if (scanAbortRef.current) scanAbortRef.current.abort();
      if (cooldownTimerRef.current) clearInterval(cooldownTimerRef.current);
      if (cameraStreamRef.current) {
        cameraStreamRef.current.getTracks().forEach(t => t.stop());
      }
    };
  }, []);

  // Countdown timer for 429 rate limit cooldown
  useEffect(() => {
    if (rateLimitCooldown > 0) {
      if (cooldownTimerRef.current) clearInterval(cooldownTimerRef.current);
      cooldownTimerRef.current = setInterval(() => {
        setRateLimitCooldown(prev => {
          if (prev <= 1) {
            if (cooldownTimerRef.current) clearInterval(cooldownTimerRef.current);
            return 0;
          }
          return prev - 1;
        });
      }, 1000);
    }
    return () => {
      if (cooldownTimerRef.current) clearInterval(cooldownTimerRef.current);
    };
  }, [rateLimitCooldown]);

  const applyPlDraftFields = (item: IncomingPlImportItem) => {
    const yy = getYearSuffix();
    const resolvedGrade =
      item.grade ||
      (item.batch?.toUpperCase().startsWith('SF') || item.orderType === 'Sample' ? 'Sample' : 'A');
    setGrade(resolvedGrade);
    if (item.batch) setBatch(item.batch.toUpperCase());
    else setBatch(resolvedGrade === 'Sample' ? `SF${yy}` : `F${yy}`);
    if (item.development) setDevelopment(item.development.toUpperCase());
    if (item.salesOrder) setSalesOrder(item.salesOrder.toUpperCase());
    if (item.customerName) setCustomerName(item.customerName);
    else if (resolvedGrade === 'Sample') setCustomerName('R&D Sample');
    if (item.color) setColor(item.color);
    if (item.priority) setPriority(item.priority);
    if (item.rollQty) setRollQty(String(item.rollQty));
    if (item.kgQty) setKgQty(String(item.kgQty));
    if (item.remarks) setRemarks(item.remarks);
    if (isAdmin && item.receivedAt) {
      setDateTime(item.receivedAt.length === 10 ? `${item.receivedAt} 09:00:00` : item.receivedAt);
    }
    if (isAdmin && item.deliveredAt) {
      setDeliveredDateTime(item.deliveredAt.length === 10 ? `${item.deliveredAt} 12:00:00` : item.deliveredAt);
      setEntryStatus('Delivered');
    }
  };

  // Initialize or reset form when modal opens or editRecord changes
  useEffect(() => {
    if (isOpen) {
      if (scanTimerRef.current) clearInterval(scanTimerRef.current);
      if (scanAbortRef.current) scanAbortRef.current.abort();
      setScanSeconds(0);
      setScanStatus('idle');
      setShowFullImagePreview(false);
      setShowPlPasteBox(false);
      setPlPasteRaw('');
      setPlPasteFeedback(null);
      setShowPlUrlSetup(false);
      setPlUrlInput(plTrackerUrl || '');
      setPlCopiedSuccess(false);

      if (editRecord) {
        setGrade(resolveDeliveryGrade(editRecord));
        setDevelopment(editRecord.development);
        setBatch(editRecord.batch);
        setSalesOrder(editRecord.salesOrder || '');
        setCustomerName(editRecord.customerName || '');
        setColor(editRecord.color || '');
        setPriority(editRecord.priority || 'Regular');
        setRollQty(String(editRecord.rollQty || ''));
        setKgQty(String(editRecord.kgQty || ''));
        setDateTime(editRecord.receivedAt || formatDateToLocalISO(new Date()));
        setDeliveredDateTime(editRecord.deliveredAt || '');
        setEntryStatus(editRecord.status || 'Pending');
        setRemarks(editRecord.remarks || '');
        setRequisitionImage(editRecord.requisitionImage || null);
        setRequisitionImageMimeType(editRecord.requisitionImageMimeType || 'image/jpeg');
        setLastUploadedBase64(null);
        const existingLinks = Array.isArray(editRecord.linkedReceives) ? editRecord.linkedReceives : [];
        setLinkedReceives(existingLinks);
        setStockSearch('');
        setShowStockPicker(existingLinks.length > 0);
      } else {
        const yy = getYearSuffix();
        setGrade('A');
        setDevelopment('');
        // Automatically place "F26" when Bulk grade (A-D) is selected initially for new entry
        setBatch(`F${yy}`);
        setSalesOrder('');
        setCustomerName('');
        setColor('');
        setPriority('Regular');
        setRollQty('');
        setKgQty('');
        setDateTime(formatDateToLocalISO(new Date()));
        setDeliveredDateTime('');
        setEntryStatus('Pending');
        setRemarks('');
        setRequisitionImage(null);
        setRequisitionImageMimeType('image/jpeg');
        setLastUploadedBase64(null);
        setLinkedReceives([]);
        setStockSearch('');
        setShowStockPicker(false);
        if (plDraft) {
          applyPlDraftFields(plDraft);
          setPlPasteFeedback(`Auto-loaded batch information from PL Tracker (${plDraft.batch || plDraft.development || 'Draft'}).`);
        }
      }
      setErrors({});
      setIsSubmitting(false);
      setSaveSuccessMessage(null);
      setScanMessage(null);
      setScanIsDemandSpike(false);
    }
  }, [isOpen, editRecord, plDraft, plTrackerUrl]);

  // Click outside listener for all autocomplete suggestions (Development, Customer, SO, Color)
  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      const target = event.target as Node;
      if (devContainerRef.current && !devContainerRef.current.contains(target)) {
        setShowDevSuggestions(false);
      }
      if (customerContainerRef.current && !customerContainerRef.current.contains(target)) {
        setShowCustomerSuggestions(false);
      }
      if (soContainerRef.current && !soContainerRef.current.contains(target)) {
        setShowSoSuggestions(false);
      }
      if (colorContainerRef.current && !colorContainerRef.current.contains(target)) {
        setShowColorSuggestions(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  // Compute available knitted stock lots (excluding current editRecord so its own existing allocation stays visible)
  const allocatedStockLots = useMemo(() => {
    if (currentRole !== 'admin' || !receives || receives.length === 0) return [];
    const otherDeliveries = editRecord
      ? existingRecords.filter(r => r.id !== editRecord.id)
      : existingRecords;
    const allocated = allocateDeliveriesToReceives(receives, otherDeliveries);
    const linkedIds = new Set(linkedReceives.map(l => l.receiveId));
    const normDev = normalizeDevelopment(development);
    const normCust = customerName.trim().toLowerCase();
    const normBatch = normalizeBatch(batch);

    return allocated
      .filter(lot => !lot.isCancelled && (lot.balanceKg > 0.005 || linkedIds.has(lot.id)))
      .sort((a, b) => {
        const score = (lot: typeof a) => {
          let s = 0;
          if (normBatch && lot.batch.toUpperCase() === normBatch) s += 4;
          if (normDev && lot.development.toUpperCase() === normDev) s += 2;
          if (normCust && lot.customerName.trim().toLowerCase() === normCust) s += 1;
          return s;
        };
        const diff = score(b) - score(a);
        if (diff !== 0) return diff;
        return a.receiveDate.localeCompare(b.receiveDate);
      });
  }, [currentRole, receives, existingRecords, editRecord, linkedReceives, development, customerName, batch]);

  const lotByIdMap = useMemo(() => {
    const map = new Map<string, (typeof allocatedStockLots)[number]>();
    allocatedStockLots.forEach(lot => map.set(lot.id, lot));
    return map;
  }, [allocatedStockLots]);

  const filteredStockLots = useMemo(() => {
    const q = stockSearch.trim().toLowerCase();
    const linkedIds = new Set(linkedReceives.map(l => l.receiveId));
    return allocatedStockLots.filter(lot => {
      if (linkedIds.has(lot.id)) return false;
      if (!q) return true;
      return (
        lot.knittingPo.toLowerCase().includes(q) ||
        lot.batch.toLowerCase().includes(q) ||
        lot.yarnLot.toLowerCase().includes(q) ||
        lot.development.toLowerCase().includes(q) ||
        lot.customerName.toLowerCase().includes(q) ||
        lot.grade.toLowerCase().includes(q)
      );
    });
  }, [allocatedStockLots, stockSearch, linkedReceives]);

  const totalLinkedKg = useMemo(
    () => round2(linkedReceives.reduce((s, l) => s + (Number(l.usedKg) || 0), 0)),
    [linkedReceives]
  );

  if (!isOpen) return null;

  // Real-time batch duplicate check (excludes self if editing)
  const normalizedBatchInput = normalizeBatch(batch);
  const isDuplicateBatch =
    normalizedBatchInput.length > 0 &&
    checkDuplicateBatch(normalizedBatchInput, existingRecords, editRecord?.id);

  // Filter development suggestions based on user input
  const filteredDevSuggestions = existingDevs.filter(d =>
    d.toLowerCase().includes(development.trim().toLowerCase())
  );

  // Filter customer suggestions based on user input
  const filteredCustomerSuggestions = existingCustomers.filter(c =>
    c.toLowerCase().includes(customerName.trim().toLowerCase())
  );

  // Filter sales order suggestions based on user input
  const filteredSoSuggestions = existingSalesOrders.filter(s =>
    s.toLowerCase().includes(salesOrder.trim().toLowerCase())
  );

  // Filter color suggestions based on user input
  const filteredColorSuggestions = existingColors.filter(c =>
    c.toLowerCase().includes(color.trim().toLowerCase())
  );

  // Auto-find customer name associated with a development code
  const lookupCustomerForDev = (devVal: string): string => {
    const cleanDev = devVal.trim().toUpperCase();
    if (!cleanDev) return '';
    const match = existingRecords.find(
      r => (r.development || '').trim().toUpperCase() === cleanDev && r.customerName && r.customerName.trim()
    );
    return match?.customerName ? match.customerName.trim() : '';
  };

  const handleSelectDevSuggestion = (devValue: string) => {
    const upper = devValue.toUpperCase();
    setDevelopment(upper);
    setShowDevSuggestions(false);
    if (errors.development) setErrors(prev => ({ ...prev, development: '' }));

    // Auto-populate customer name based on same development
    const autoCustomer = lookupCustomerForDev(upper);
    if (autoCustomer) {
      setCustomerName(autoCustomer);
    }
  };

  const handleSelectCustomerSuggestion = (customerVal: string) => {
    setCustomerName(customerVal.trim());
    setShowCustomerSuggestions(false);
  };

  const handleSelectSoSuggestion = (soVal: string) => {
    setSalesOrder(soVal.trim());
    setShowSoSuggestions(false);
  };

  const handleSelectColorSuggestion = (colorVal: string) => {
    setColor(colorVal.trim());
    setShowColorSuggestions(false);
  };

  const handleDevelopmentChange = (val: string) => {
    const upper = val.toUpperCase();
    setDevelopment(upper);
    setShowDevSuggestions(true);
    if (errors.development) setErrors(prev => ({ ...prev, development: '' }));

    // Auto-populate customer name if empty or user typed an existing development
    const autoCustomer = lookupCustomerForDev(upper);
    if (autoCustomer && (!customerName || customerName.trim() === '')) {
      setCustomerName(autoCustomer);
    }
  };

  /**
   * Auto-adjust batch prefix and customer according to Grade:
   * - Grades A, B, C, D -> Bulk ('F<yy>')
   * - Grade Sample -> Sample ('SF<yy>' & 'R&D Sample')
   */
  const handleGradeSelect = (newGrade: ReceiveGrade) => {
    setGrade(newGrade);
    const isNowSample = newGrade === 'Sample';
    if (isNowSample) {
      if (!customerName || customerName.trim() === '' || customerName.trim().toLowerCase() === 'other customer') {
        setCustomerName('R&D Sample');
      }
    } else if (customerName === 'R&D Sample') {
      setCustomerName('');
    }
    const yy = getYearSuffix();
    const bulkPrefix = `F${yy}`;
    const samplePrefix = `SF${yy}`;
    const targetPrefix = isNowSample ? samplePrefix : bulkPrefix;
    const oldPrefix = isNowSample ? bulkPrefix : samplePrefix;

    setBatch(prev => {
      const clean = prev.trim().toUpperCase();
      if (!clean || clean === oldPrefix || clean === bulkPrefix || clean === samplePrefix) {
        return targetPrefix;
      }
      if (clean.startsWith(oldPrefix)) {
        return targetPrefix + clean.slice(oldPrefix.length);
      }
      if (!isNowSample && clean.startsWith('SF')) {
        return bulkPrefix + clean.replace(/^SF\d*/, '');
      }
      if (isNowSample && clean.startsWith('F') && !clean.startsWith('SF')) {
        return samplePrefix + clean.replace(/^F\d*/, '');
      }
      return prev;
    });
  };

  const handleLinkStockLot = (lot: (typeof allocatedStockLots)[number]) => {
    const enteredKgNum = parseFloat(kgQty) || 0;
    const remainingNeeded = enteredKgNum > totalLinkedKg ? round2(enteredKgNum - totalLinkedKg) : lot.balanceKg;
    const suggestedKg = round2(Math.min(lot.balanceKg, Math.max(0.01, remainingNeeded)));
    const newLink: DeliveryStockLink = {
      receiveId: lot.id,
      batch: lot.batch,
      knittingPo: lot.knittingPo,
      yarnLot: lot.yarnLot,
      usedKg: suggestedKg,
      usedRolls: lot.rollQty,
      linkedAt: formatCurrentDateTime(),
      linkedBy: currentUser || 'Admin',
    };
    setLinkedReceives(prev => [...prev, newLink]);
  };

  const handleUpdateLinkKg = (receiveId: string, nextKg: number) => {
    setLinkedReceives(prev =>
      prev.map(l => (l.receiveId === receiveId ? { ...l, usedKg: Math.max(0, round2(nextKg)) } : l))
    );
  };

  const handleUpdateLinkRolls = (receiveId: string, nextRolls: number) => {
    setLinkedReceives(prev =>
      prev.map(l => (l.receiveId === receiveId ? { ...l, usedRolls: Math.max(0, Math.round(nextRolls)) } : l))
    );
  };

  const handleRemoveLink = (receiveId: string) => {
    setLinkedReceives(prev => prev.filter(l => l.receiveId !== receiveId));
  };

  const handleFillEntryFromLinkedStock = () => {
    if (linkedReceives.length === 0) return;
    const firstLot = lotByIdMap.get(linkedReceives[0].receiveId);
    const totalRolls = linkedReceives.reduce((s, l) => s + (Number(l.usedRolls) || 0), 0);
    if (totalLinkedKg > 0) setKgQty(String(totalLinkedKg));
    if (totalRolls > 0) setRollQty(String(totalRolls));
    if (firstLot) {
      if (!development.trim()) setDevelopment(firstLot.development);
      if (!customerName.trim() && firstLot.customerName) setCustomerName(firstLot.customerName);
      setGrade(firstLot.grade);
    }
  };

  // Manual cancel scan handler
  const handleCancelScan = () => {
    if (scanAbortRef.current) {
      scanAbortRef.current.abort();
    }
    if (scanTimerRef.current) {
      clearInterval(scanTimerRef.current);
      scanTimerRef.current = null;
    }
    setIsScanning(false);
    setScanStatus('error');
    setScanMessage('Scan cancelled by user.');
  };

  // AI OCR Worker function with 60-second timeout and live timer
  const runAiScan = async (base64Data: string, mime: string) => {
    setIsScanning(true);
    setScanStatus('processing');
    setScanSeconds(0);
    setScanMessage('Scanning requisition with AI vision model...');
    setScanIsDemandSpike(false);

    // Clear previous timer and controller
    if (scanTimerRef.current) clearInterval(scanTimerRef.current);
    if (scanAbortRef.current) scanAbortRef.current.abort();

    const controller = new AbortController();
    scanAbortRef.current = controller;

    // Start 1-second elapsed timer
    scanTimerRef.current = setInterval(() => {
      setScanSeconds(prev => {
        if (prev >= 59) {
          controller.abort();
          return 60;
        }
        return prev + 1;
      });
    }, 1000);

    const startTime = Date.now();

    try {
      const activeKey = customApiKey.trim() || undefined;
      const res = await apiFetch('/api/scan-document', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          imageBase64: base64Data,
          mimeType: mime,
          clientApiKey: activeKey,
        }),
        signal: controller.signal,
      });

      const elapsed = Math.max(1, Math.round((Date.now() - startTime) / 1000));

      const result = await res.json();
      if (!res.ok || !result.success) {
        if (result.needsKey || (result.error && (result.error.toLowerCase().includes('key') || result.error.includes('403') || result.error.includes('API_KEY')))) {
          setShowApiKeyInput(true);
        }

        const isRateLimit =
          res.status === 429 ||
          result.isRateLimit ||
          (result.error &&
            (result.error.includes('429') ||
              result.error.includes('quota') ||
              result.error.includes('RESOURCE_EXHAUSTED') ||
              result.error.includes('rate-limit') ||
              result.error.includes('Rate limit')));

        if (isRateLimit) {
          const waitTime = result.retrySeconds || 35;
          setRateLimitCooldown(waitTime);
          setScanStatus('error');
          throw new Error(
            `⏳ Gemini Free Tier rate limit reached. Please wait ${waitTime}s before scanning another slip, or enter slip details manually below.`
          );
        }

        const isSpike =
          res.status === 503 ||
          result.isDemandSpike ||
          (result.error &&
            (result.error.includes('demand') ||
              result.error.includes('503') ||
              result.error.includes('UNAVAILABLE')));

        if (isSpike) {
          setScanIsDemandSpike(true);
          setScanStatus('error');
          throw new Error(
            'The AI model is experiencing temporary high demand. Your photo is saved! Click "Retry Scan" in a few moments, or enter values manually.'
          );
        }
        setScanStatus('error');
        throw new Error(result.error || 'Failed to extract text from requisition slip.');
      }

      const rawData = result.data;
      let extracted: any = {};
      if (Array.isArray(rawData)) {
        extracted = rawData.reduce((acc: any, curr: any) => ({
          batch: curr.batch || acc.batch,
          salesOrder: curr.salesOrder || acc.salesOrder,
          development: curr.development || acc.development,
          customerName: curr.customerName || acc.customerName,
          buyerName: curr.buyerName || acc.buyerName,
          color: curr.color || acc.color,
          orderType: curr.orderType || acc.orderType,
          priority: curr.priority || acc.priority,
          rollQty: curr.rollQty !== null && curr.rollQty !== undefined ? curr.rollQty : acc.rollQty,
          kgQty: curr.kgQty !== null && curr.kgQty !== undefined ? curr.kgQty : acc.kgQty,
          remarks: curr.remarks || acc.remarks,
        }), {});
      } else if (rawData && typeof rawData === 'object') {
        extracted = rawData;
      }

      const extractedBatch = (extracted.batch || '').toUpperCase().trim();
      const isSamplePrefix = extractedBatch.startsWith('SF');

      if (extractedBatch) setBatch(extractedBatch);
      if (extracted.salesOrder) setSalesOrder(extracted.salesOrder.trim());
      if (extracted.development) {
        const cleanDev = extracted.development.toUpperCase().trim();
        setDevelopment(cleanDev);
        if (!extracted.customerName) {
          const autoCust = lookupCustomerForDev(cleanDev);
          if (autoCust) setCustomerName(autoCust);
        }
      }
      if (extracted.customerName) setCustomerName(extracted.customerName.trim());
      if (extracted.color) setColor(extracted.color);

      // If buyerName was separately identified, preserve it
      if (extracted.buyerName && extracted.buyerName.trim()) {
        const cleanBuyer = extracted.buyerName.trim();
        if (!extracted.remarks) {
          setRemarks(`Buyer: ${cleanBuyer}`);
        } else if (!extracted.remarks.toLowerCase().includes(cleanBuyer.toLowerCase())) {
          setRemarks(`${extracted.remarks} | Buyer: ${cleanBuyer}`);
        } else {
          setRemarks(extracted.remarks);
        }
      } else if (extracted.remarks) {
        setRemarks(extracted.remarks);
      }

      // If batch number prefix is SF, auto change grade to Sample!
      if (isSamplePrefix || extracted.orderType === 'Sample') {
        setGrade('Sample');
        if (!extracted.customerName || extracted.customerName.trim() === '' || extracted.customerName.trim().toLowerCase() === 'other customer') {
          setCustomerName('R&D Sample');
        }
      } else if (
        extracted.grade === 'A' ||
        extracted.grade === 'B' ||
        extracted.grade === 'C' ||
        extracted.grade === 'D' ||
        extracted.grade === 'Sample'
      ) {
        setGrade(extracted.grade);
      } else if (extracted.orderType === 'Bulk') {
        setGrade('A');
      }

      if (extracted.priority) {
        const p = extracted.priority;
        if (p === 'High' || p === 'Hold' || p === 'Regular') setPriority(p);
      }

      if (extracted.rollQty !== null && extracted.rollQty !== undefined) {
        setRollQty(String(extracted.rollQty));
      } else {
        setRollQty('');
      }

      if (extracted.kgQty !== null && extracted.kgQty !== undefined) {
        setKgQty(String(extracted.kgQty));
      } else {
        setKgQty('');
      }

      // Compute extracted fields count
      let extractedCount = 0;
      if (extractedBatch) extractedCount++;
      if (extracted.development) extractedCount++;
      if (extracted.customerName) extractedCount++;
      if (extracted.salesOrder) extractedCount++;
      if (extracted.color) extractedCount++;
      if (extracted.rollQty !== null && extracted.rollQty !== undefined) extractedCount++;
      if (extracted.kgQty !== null && extracted.kgQty !== undefined) extractedCount++;

      setScanStatus('success');
      setScanMessage(
        `✓ Requisition scanned in ${elapsed}s! Extracted ${extractedCount} fields (Batch: ${extractedBatch || '-'}, Dev: ${extracted.development || '-'}, Customer: ${extracted.customerName || '-'}).`
      );
    } catch (err: any) {
      console.error('Scan error:', err);
      if (err.name === 'AbortError' || scanSeconds >= 60) {
        setScanStatus('timeout');
        setScanMessage(
          '⏱️ Process timed out after 60 seconds. The photo may be blurry, dark, or network connection is slow. Please retry with a closer, well-lit photo or enter details manually.'
        );
      } else {
        setScanStatus('error');
        setScanMessage(
          err.message || 'Could not parse document. You may enter values manually.'
        );
      }
    } finally {
      setIsScanning(false);
      if (scanTimerRef.current) {
        clearInterval(scanTimerRef.current);
        scanTimerRef.current = null;
      }
    }
  };

  // Client-side phone image preprocessor:
  // 1. Resizes with aspect ratio preservation (high resolution max 2048px for micro text & dot-matrix font)
  // 2. High-fidelity bicubic smoothing so numbers and letters stay razor sharp
  // 3. High quality JPEG encoding (0.92) without destructive pixel clipping
  const preprocessPhoneImage = (file: File): Promise<{ dataUrl: string; base64Data: string; mimeType: string }> => {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onerror = reject;
      reader.onload = () => {
        const rawDataUrl = reader.result as string;
        const img = new Image();
        img.onerror = () => {
          const base64 = rawDataUrl.split(',')[1] || '';
          resolve({ dataUrl: rawDataUrl, base64Data: base64, mimeType: file.type || 'image/jpeg' });
        };
        img.onload = () => {
          // Increase max dimension to 2048 to prevent downsampling small printed text into illegible blur
          const maxDim = 2048;
          let w = img.naturalWidth || img.width;
          let h = img.naturalHeight || img.height;
          if (w > maxDim || h > maxDim) {
            if (w > h) {
              h = Math.round((h * maxDim) / w);
              w = maxDim;
            } else {
              w = Math.round((w * maxDim) / h);
              h = maxDim;
            }
          }
          const canvas = document.createElement('canvas');
          canvas.width = w;
          canvas.height = h;
          const ctx = canvas.getContext('2d');
          if (!ctx) {
            const base64 = rawDataUrl.split(',')[1] || '';
            resolve({ dataUrl: rawDataUrl, base64Data: base64, mimeType: file.type || 'image/jpeg' });
            return;
          }

          // Enable high-quality image smoothing for clean text downsampling
          ctx.imageSmoothingEnabled = true;
          ctx.imageSmoothingQuality = 'high';

          // White background backing to avoid transparent PNG blackouts
          ctx.fillStyle = '#ffffff';
          ctx.fillRect(0, 0, w, h);
          ctx.drawImage(img, 0, 0, w, h);

          // Use high quality 0.92 to preserve crisp text edges and eliminate JPEG blocking artifacts
          const optimizedDataUrl = canvas.toDataURL('image/jpeg', 0.92);
          const optimizedBase64 = optimizedDataUrl.split(',')[1];
          resolve({
            dataUrl: optimizedDataUrl,
            base64Data: optimizedBase64,
            mimeType: 'image/jpeg',
          });
        };
        img.src = rawDataUrl;
      };
      reader.readAsDataURL(file);
    });
  };

  // AI Document OCR / Extraction Handler (Smartphone camera optimized)
  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    // Reset file input target value so user can upload again or re-take
    e.target.value = '';

    setIsScanning(true);
    setScanStatus('processing');
    setScanSeconds(0);
    setScanMessage('Optimizing camera photo for text clarity...');

    try {
      const { dataUrl, base64Data, mimeType } = await preprocessPhoneImage(file);

      // Store high-resolution image data URL
      setRequisitionImage(dataUrl);
      setRequisitionImageMimeType(mimeType);
      setLastUploadedBase64(base64Data);

      await runAiScan(base64Data, mimeType);
    } catch (err: any) {
      console.error('File preprocessing/scan error:', err);
      setIsScanning(false);
      setScanStatus('error');
      setScanMessage('Failed to process image file. Please try again or enter details manually.');
    } finally {
      if (directCameraInputRef.current) directCameraInputRef.current.value = '';
      if (galleryInputRef.current) galleryInputRef.current.value = '';
    }
  };

  // Live Camera Viewfinder functions for instant camera access
  const startLiveCamera = async (facing: 'environment' | 'user' = cameraFacingMode) => {
    stopLiveCamera();
    try {
      if (!navigator.mediaDevices || typeof navigator.mediaDevices.getUserMedia !== 'function') {
        // Fall back directly to native camera (accept="image/*" capture="environment")
        directCameraInputRef.current?.click();
        return;
      }
      const stream = await navigator.mediaDevices.getUserMedia({
        video: {
          facingMode: { ideal: facing },
          width: { ideal: 1920 },
          height: { ideal: 1080 },
        },
        audio: false,
      });
      cameraStreamRef.current = stream;
      setIsLiveCameraOpen(true);
      setTimeout(() => {
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          videoRef.current.play().catch(e => console.warn('Video play error:', e));
        }
      }, 80);
    } catch (err: any) {
      console.warn('Live camera stream error, falling back to direct native camera input:', err);
      stopLiveCamera();
      directCameraInputRef.current?.click();
    }
  };

  const stopLiveCamera = () => {
    if (cameraStreamRef.current) {
      cameraStreamRef.current.getTracks().forEach(t => t.stop());
      cameraStreamRef.current = null;
    }
    setIsLiveCameraOpen(false);
    setCameraTorchOn(false);
  };

  const toggleCameraTorch = async () => {
    if (!cameraStreamRef.current) return;
    const track = cameraStreamRef.current.getVideoTracks()[0];
    if (track) {
      const caps = (track.getCapabilities && track.getCapabilities()) as any;
      if (caps && caps.torch) {
        try {
          const nextTorch = !cameraTorchOn;
          await (track.applyConstraints as any)({
            advanced: [{ torch: nextTorch }],
          });
          setCameraTorchOn(nextTorch);
        } catch (e) {
          console.warn('Torch toggle failed:', e);
        }
      }
    }
  };

  const switchCameraFacing = async () => {
    const nextFacing = cameraFacingMode === 'environment' ? 'user' : 'environment';
    setCameraFacingMode(nextFacing);
    await startLiveCamera(nextFacing);
  };

  const captureLiveCameraFrame = async () => {
    if (!videoRef.current) return;
    const video = videoRef.current;
    const canvas = document.createElement('canvas');
    canvas.width = video.videoWidth || 1920;
    canvas.height = video.videoHeight || 1080;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
    const dataUrl = canvas.toDataURL('image/jpeg', 0.92);
    const base64Data = dataUrl.split(',')[1] || '';

    // Stop camera & close viewfinder
    stopLiveCamera();

    // Set preview image & trigger AI OCR scan
    setRequisitionImage(dataUrl);
    setRequisitionImageMimeType('image/jpeg');
    setLastUploadedBase64(base64Data);

    await runAiScan(base64Data, 'image/jpeg');
  };

  const handleScanButtonClick = () => {
    if (rateLimitCooldown > 0 || isScanning) return;
    // Check if secure context and getUserMedia is supported
    if (navigator.mediaDevices && typeof navigator.mediaDevices.getUserMedia === 'function' && window.isSecureContext) {
      startLiveCamera('environment');
    } else {
      // Direct native device camera launch (no gallery dialog)
      directCameraInputRef.current?.click();
    }
  };

  // Retry scan using previously uploaded base64 data
  const handleRetryScan = () => {
    if (lastUploadedBase64) {
      runAiScan(lastUploadedBase64, requisitionImageMimeType);
    } else if (requisitionImage) {
      const base64 = requisitionImage.split(',')[1];
      runAiScan(base64, requisitionImageMimeType);
    }
  };

  // Best quality image download with naming: [Batch]_[Development]_[Delivery Date].[file type]
  const handleDownloadRequisitionImage = () => {
    if (!requisitionImage) return;
    const fileExt = (requisitionImageMimeType.split('/')[1] || 'jpg').replace('jpeg', 'jpg');
    const safeDate = (dateTime || new Date().toISOString()).split(' ')[0].split('T')[0];
    const safeBatch = (batch || 'BATCH').trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '');
    const safeDev = (development || 'DEV').trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '');
    const downloadFileName = `${safeBatch}_${safeDev}_${safeDate}.${fileExt}`;

    const link = document.createElement('a');
    link.href = requisitionImage;
    link.download = downloadFileName;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  const handleSave = (e: React.FormEvent) => {
    e.preventDefault();
    if (isSubmitting) return;

    const newErrors: Record<string, string> = {};

    // 1. Development Validation (Mandatory Uppercase)
    const cleanDev = normalizeDevelopment(development);
    if (!cleanDev) {
      newErrors.development = 'Development code is required.';
    }

    // 2. Batch Validation & Duplicate Check (Mandatory Uppercase)
    const cleanBatch = normalizeBatch(batch);
    if (!cleanBatch) {
      newErrors.batch = 'Batch identifier is required.';
    } else if (checkDuplicateBatch(cleanBatch, existingRecords, editRecord?.id)) {
      newErrors.batch = 'Duplicate Batch Number — This Batch already exists. Please enter a unique Batch number.';
    }

    // 3. Roll Qty Validation
    const numRolls = parseInt(rollQty, 10);
    if (isNaN(numRolls) || numRolls <= 0) {
      newErrors.rollQty = 'Enter a valid positive number of rolls.';
    }

    // 4. KG Qty Validation
    const numKg = parseFloat(kgQty);
    if (isNaN(numKg) || numKg <= 0) {
      newErrors.kgQty = 'Enter a valid positive kilogram quantity.';
    }

    setErrors(newErrors);
    if (Object.keys(newErrors).length > 0) return;

    setIsSubmitting(true);

    try {
      const nowISO = formatDateToLocalISO(new Date());
      const recordSL = editRecord ? editRecord.sl : (existingRecords.length > 0 ? Math.max(...existingRecords.map(r => r.sl || 0)) + 1 : 1534);

      const validLinks = isAdmin
        ? linkedReceives
            .filter(l => (Number(l.usedKg) || 0) > 0)
            .map(l => ({
              ...l,
              usedKg: round2(Number(l.usedKg)),
              usedRolls: l.usedRolls !== undefined ? Math.max(0, Math.round(Number(l.usedRolls))) : undefined,
            }))
        : editRecord?.linkedReceives;

      const effectiveReceivedAt = isAdmin
        ? (dateTime || nowISO)
        : editRecord
        ? editRecord.receivedAt
        : nowISO;

      const cleanDeliveredInput = (deliveredDateTime || '').trim();
      const effectiveStatus: DeliveryStatus = isAdmin
        ? cleanDeliveredInput
          ? 'Delivered'
          : entryStatus
        : editRecord
        ? editRecord.status
        : 'Pending';

      const effectiveDeliveredAt: string | null | undefined = isAdmin
        ? effectiveStatus === 'Delivered'
          ? cleanDeliveredInput || editRecord?.deliveredAt || formatCurrentDateTime()
          : null
        : editRecord?.deliveredAt;

      const effectiveDeliveredBy: string | null | undefined = isAdmin
        ? effectiveStatus === 'Delivered'
          ? editRecord?.deliveredBy || currentUser
          : null
        : editRecord?.deliveredBy;

      const recordToSave: DeliveryRecord = {
        id: editRecord ? editRecord.id : `tpl-rec-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`,
        sl: recordSL,
        orderType,
        grade,
        development: cleanDev,
        batch: cleanBatch,
        salesOrder: (salesOrder || '').trim() || undefined,
        customerName: (customerName || '').trim() || undefined,
        rollQty: numRolls,
        kgQty: Number(numKg.toFixed(2)),
        priority,
        color: (color || '').trim() || undefined,
        remarks: (remarks || '').trim() || '-',
        receivedAt: effectiveReceivedAt,
        receivedBy: editRecord ? editRecord.receivedBy : currentUser,
        status: effectiveStatus,
        deliveredAt: effectiveDeliveredAt,
        deliveredBy: effectiveDeliveredBy,
        requisitionImage: requisitionImage || undefined,
        requisitionImageMimeType: requisitionImage ? requisitionImageMimeType : undefined,
        linkedReceives: validLinks,
        createdAt: editRecord ? editRecord.createdAt : nowISO,
      };

      onSave(recordToSave);

      setSaveSuccessMessage(`Batch ${cleanBatch} ${editRecord ? 'updated' : 'saved'} successfully.`);
      setTimeout(() => {
        onClose();
      }, 600);
    } catch (err) {
      console.error('Error saving record:', err);
      setErrors({ form: 'An unexpected error occurred while saving the record.' });
      setIsSubmitting(false);
    }
  };

  const handlePasteFromPl = () => {
    const parsed = parsePastedPlTransferInput(plPasteRaw);
    if (parsed.length === 0) {
      setPlPasteFeedback('Could not detect PL Tracker fields. Paste a PL link, JSON, or key:value lines.');
      return;
    }
    applyPlDraftFields(parsed[0]);
    setShowPlPasteBox(false);
    setPlPasteFeedback(`Grabbed ${parsed[0].batch || parsed[0].development || 'PL'} fields into form.`);
  };

  const plRecordDraft: Partial<DeliveryRecord> = {
    ...(editRecord || {}),
    batch: normalizeBatch(batch),
    development: normalizeDevelopment(development),
    customerName: customerName.trim(),
    salesOrder: salesOrder.trim(),
    color: color.trim(),
    grade,
    orderType,
    rollQty: parseInt(rollQty, 10) || editRecord?.rollQty || 0,
    kgQty: parseFloat(kgQty) || editRecord?.kgQty || 0,
    receivedAt: dateTime || editRecord?.receivedAt,
    deliveredAt: deliveredDateTime || editRecord?.deliveredAt,
    status: entryStatus,
    priority,
    remarks,
  };

  const plCreationHref = buildPlCreationUrl(plTrackerUrl || '', plRecordDraft, linkedReceives);

  const handleCopyPlPayload = async () => {
    try {
      const payload = buildPlPayloadFromRecord(plRecordDraft, linkedReceives);
      await navigator.clipboard.writeText(JSON.stringify(payload, null, 2));
      setPlCopiedSuccess(true);
      setTimeout(() => setPlCopiedSuccess(false), 2000);
    } catch {
      // ignore clipboard restrictions
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 backdrop-blur-xs p-0 sm:p-4 overflow-y-auto">
      <div className="bg-white w-full sm:max-w-xl h-[100dvh] sm:h-auto sm:max-h-[92vh] flex flex-col rounded-none sm:rounded-xl shadow-2xl overflow-hidden animate-in fade-in zoom-in-95 duration-150">
        {/* Header - Fixed & Compact */}
        <div className="bg-[#04342c] text-white px-3.5 py-2.5 sm:px-5 sm:py-3 flex items-center justify-between shrink-0">
          <div>
            <h2 className="text-sm sm:text-base font-bold tracking-wide">
              {editRecord ? 'Edit Delivery Record' : 'New Greige Fabric Entry'}
            </h2>
            <p className="text-[10px] sm:text-xs text-emerald-200 mt-0.5">
              Production Flow Tracker • Fabric Delivery
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setShowPlPasteBox(prev => !prev)}
              className="px-2.5 py-1 rounded bg-white/10 hover:bg-white/20 text-emerald-100 text-[11px] font-bold flex items-center gap-1 transition-colors cursor-pointer whitespace-nowrap shrink-0"
              title="Paste or grab batch details exported from PL Tracker"
            >
              <ClipboardPaste className="w-3.5 h-3.5" />
              <span>Grab PL</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              disabled={isSubmitting}
              className="text-white/70 hover:text-white rounded-md p-1 transition-colors cursor-pointer"
              title="Close"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Form Container (Scrollable body + Fixed sticky bottom action bar) */}
        <form onSubmit={handleSave} className="flex-1 flex flex-col min-h-0 overflow-hidden">
          {/* Scrollable Body */}
          <div className="flex-1 overflow-y-auto p-3 sm:p-4 space-y-2.5 sm:space-y-3 min-h-0">
            {/* Feedback Alerts */}
            {saveSuccessMessage && (
              <div className="p-2.5 bg-emerald-50 border border-emerald-200 text-emerald-800 rounded-md text-xs font-semibold flex items-center gap-2">
                <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                <span>{saveSuccessMessage}</span>
              </div>
            )}

            {errors.form && (
              <div className="p-2.5 bg-red-50 border border-red-200 text-red-800 rounded-md text-xs font-semibold flex items-center gap-2">
                <AlertCircle className="w-4 h-4 text-red-600 shrink-0" />
                <span>{errors.form}</span>
              </div>
            )}

            {plPasteFeedback && (
              <div className="p-2.5 bg-indigo-50 border border-indigo-200 text-indigo-900 rounded-md text-xs font-semibold flex items-center justify-between gap-2">
                <span className="flex items-center gap-1.5">
                  <CheckCircle2 className="w-4 h-4 text-indigo-600 shrink-0" />
                  <span>{plPasteFeedback}</span>
                </span>
                <button
                  type="button"
                  onClick={() => setPlPasteFeedback(null)}
                  className="text-indigo-500 hover:text-indigo-900 cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            )}

            {showPlPasteBox && (
              <div className="p-2.5 bg-indigo-50/70 border border-indigo-200 rounded-lg space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold text-indigo-950 flex items-center gap-1.5">
                    <ClipboardPaste className="w-3.5 h-3.5 text-indigo-700" />
                    <span>Grab Batch Data from PL Tracker</span>
                  </span>
                  <button
                    type="button"
                    onClick={() => setShowPlPasteBox(false)}
                    className="text-indigo-600 hover:text-indigo-950 cursor-pointer"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
                <textarea
                  value={plPasteRaw}
                  onChange={e => setPlPasteRaw(e.target.value)}
                  placeholder="Paste PL Tracker link (?batch=F26...), JSON object, or table text..."
                  className="w-full h-16 p-2 text-xs font-mono bg-white border border-indigo-200 rounded focus:outline-hidden focus:ring-1 focus:ring-indigo-600"
                />
                <div className="flex justify-end gap-2">
                  <button
                    type="button"
                    onClick={handlePasteFromPl}
                    disabled={!plPasteRaw.trim()}
                    className="px-3 py-1 rounded bg-indigo-700 hover:bg-indigo-800 disabled:opacity-40 text-white text-xs font-bold cursor-pointer"
                  >
                    Fill Fields from PL
                  </button>
                </div>
              </div>
            )}

            {/* AI Requisition Document Scanner Section (Mobile & Android Optimized) */}
            <div className="bg-emerald-50/70 border border-emerald-200 rounded-lg p-2.5 sm:p-3">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 min-w-0">
                  <Sparkles className="w-3.5 h-3.5 text-emerald-700 shrink-0" />
                  <span className="text-xs font-bold text-[#04342c] truncate">
                    Requisition Slip Scanner
                  </span>
                </div>

                <div className="flex items-center gap-1.5 shrink-0">
                  {scanIsDemandSpike && !isScanning && rateLimitCooldown === 0 && (
                    <button
                      type="button"
                      onClick={handleRetryScan}
                      className="px-2 py-1 text-[11px] font-bold rounded-md bg-amber-600 text-white hover:bg-amber-700 transition-all flex items-center gap-1 shadow-xs cursor-pointer"
                      title="Retry scanning with fallback AI model"
                    >
                      <RotateCw className="w-3 h-3" />
                      <span>Retry</span>
                    </button>
                  )}

                  {/* DIRECT CAMERA ON: Direct rear camera launch, strictly NO gallery chooser */}
                  <button
                    type="button"
                    onClick={handleScanButtonClick}
                    disabled={isScanning || rateLimitCooldown > 0}
                    className="px-2.5 py-1 text-xs font-bold rounded-md bg-[#04342c] text-white hover:bg-[#032620] disabled:opacity-50 transition-all flex items-center gap-1.5 shadow-xs cursor-pointer"
                    title="Direct Camera: Launches rear camera directly with zero gallery prompt"
                  >
                    {isScanning ? (
                      <>
                        <Loader2 className="w-3 h-3 animate-spin" />
                        <span>Processing...</span>
                      </>
                    ) : rateLimitCooldown > 0 ? (
                      <>
                        <Clock className="w-3 h-3 text-amber-300 animate-pulse" />
                        <span>Wait {rateLimitCooldown}s</span>
                      </>
                    ) : (
                      <>
                        <Camera className="w-3.5 h-3.5 text-emerald-300" />
                        <span>Direct Camera</span>
                      </>
                    )}
                  </button>
                </div>

                {/* 1. Direct Native Rear Camera Input (capture="environment", strictly accept="image/*" - no .pdf to prevent gallery popup) */}
                <input
                  type="file"
                  ref={directCameraInputRef}
                  onChange={handleFileUpload}
                  accept="image/*"
                  capture="environment"
                  className="hidden"
                />

                {/* 2. Optional file upload only if deliberately triggered */}
                <input
                  type="file"
                  ref={galleryInputRef}
                  onChange={handleFileUpload}
                  accept="image/*,.pdf"
                  className="hidden"
                />
              </div>

              {/* Sub-bar with subtle Gallery/File upload option */}
              <div className="flex items-center justify-between mt-1 pt-1 border-t border-emerald-100 text-[10px] text-emerald-800">
                <span>Direct camera enabled • No gallery popup</span>
                <button
                  type="button"
                  onClick={() => galleryInputRef.current?.click()}
                  className="hover:text-emerald-950 underline font-semibold flex items-center gap-1 cursor-pointer"
                  title="Pick existing picture from device storage"
                >
                  <Upload className="w-2.5 h-2.5" />
                  <span>Choose from Gallery</span>
                </button>
              </div>

              {/* 60-Second Process Timer & Progress Bar */}
              {isScanning && (
                <div className="mt-2 p-2 bg-white rounded-md border border-emerald-300 shadow-2xs space-y-1.5 animate-in fade-in duration-150">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-semibold text-emerald-900 flex items-center gap-1.5">
                      <Clock className="w-3.5 h-3.5 text-emerald-600 animate-pulse" />
                      <span>Analyzing slip with AI vision</span>
                    </span>
                    <span className="font-mono font-bold text-emerald-800 bg-emerald-100 px-1.5 py-0.2 rounded text-[11px]">
                      {scanSeconds}s / 60s
                    </span>
                  </div>

                  {/* Progress bar (0% to 100% over 60 seconds) */}
                  <div className="w-full bg-slate-100 rounded-full h-1.5 overflow-hidden">
                    <div
                      className="bg-emerald-600 h-1.5 rounded-full transition-all duration-300 ease-out"
                      style={{ width: `${Math.min(100, Math.max(5, (scanSeconds / 60) * 100))}%` }}
                    />
                  </div>

                  <div className="flex items-center justify-between text-[10px] text-slate-500">
                    <span>Deciphering blurred, dim, or tilted phone photo</span>
                    <button
                      type="button"
                      onClick={handleCancelScan}
                      className="text-rose-600 hover:text-rose-800 font-bold cursor-pointer"
                    >
                      Cancel
                    </button>
                  </div>
                </div>
              )}

              {/* Rate Limit Active Notice with Live Seconds Countdown */}
              {rateLimitCooldown > 0 && (
                <div className="mt-2 p-2.5 rounded-md border text-xs font-medium flex items-start gap-2 bg-amber-50 border-amber-300 text-amber-900 animate-in fade-in">
                  <Clock className="w-4 h-4 text-amber-600 shrink-0 mt-0.5 animate-pulse" />
                  <div className="flex-1 min-w-0">
                    <div className="font-bold flex items-center justify-between">
                      <span>Rate Limit Active ({rateLimitCooldown}s remaining)</span>
                      <span className="font-mono bg-amber-200/80 text-amber-950 font-bold px-1.5 py-0.5 rounded text-[10.5px]">
                        {rateLimitCooldown}s
                      </span>
                    </div>
                    <div className="mt-0.5 text-[11px] text-amber-800 leading-snug">
                      Gemini Free Tier has a quota rate limit (5 scans/min on 3.8-flash, 15/min on 3.1-flash-lite). The camera will automatically unlock when cooldown completes. You can also enter values manually below!
                    </div>
                    {!showApiKeyInput && (
                      <button
                        type="button"
                        onClick={() => setShowApiKeyInput(true)}
                        className="mt-1 text-[10.5px] text-amber-950 font-bold underline cursor-pointer"
                      >
                        API Key Setting (Use Custom / Paid Key)
                      </button>
                    )}
                  </div>
                </div>
              )}

              {/* Scan Status / Complete / Timeout Notification Banner */}
              {scanMessage && !isScanning && rateLimitCooldown === 0 && (
                <div
                  className={`mt-2 p-2 rounded-md border text-xs font-medium flex items-start gap-1.5 leading-snug animate-in fade-in ${
                    scanStatus === 'success'
                      ? 'bg-emerald-100/70 border-emerald-300 text-emerald-900'
                      : scanStatus === 'timeout'
                      ? 'bg-amber-100/80 border-amber-300 text-amber-900'
                      : scanIsDemandSpike
                      ? 'bg-amber-50 border-amber-300 text-amber-800'
                      : 'bg-rose-50 border-rose-200 text-rose-800'
                  }`}
                >
                  {scanStatus === 'success' ? (
                    <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0 mt-0.5" />
                  ) : scanStatus === 'timeout' ? (
                    <Clock className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
                  ) : (
                    <AlertCircle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                  )}
                  <div className="flex-1 min-w-0">
                    <span>{scanMessage}</span>
                    {scanStatus !== 'success' && (lastUploadedBase64 || requisitionImage) && (
                      <button
                        type="button"
                        onClick={handleRetryScan}
                        className="ml-2 font-bold underline text-[#04342c] hover:text-[#032620] cursor-pointer"
                      >
                        Try Again
                      </button>
                    )}
                    {!showApiKeyInput && (
                      <button
                        type="button"
                        onClick={() => setShowApiKeyInput(true)}
                        className="ml-2 text-[10px] text-slate-500 hover:text-slate-800 underline cursor-pointer"
                      >
                        API Key Setting
                      </button>
                    )}
                  </div>
                </div>
              )}

              {/* Optional Gemini API Key configuration card */}
              {showApiKeyInput && (
                <div className="mt-2 p-3 bg-amber-50 border border-amber-300 rounded-md text-xs space-y-2 animate-in fade-in">
                  <div className="flex items-center justify-between">
                    <span className="font-bold text-amber-950 flex items-center gap-1.5">
                      <Sparkles className="w-3.5 h-3.5 text-amber-700" />
                      Gemini API Key Setup
                    </span>
                    <button
                      type="button"
                      onClick={() => setShowApiKeyInput(false)}
                      className="text-amber-700 hover:text-amber-950 p-0.5 cursor-pointer"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                  <p className="text-[11px] text-amber-900 leading-tight">
                    Optional: Enter your custom Google Gemini API key if you want to use your personal quota. Otherwise, leave blank to use the system default:
                  </p>
                  <div className="flex items-center gap-2">
                    <input
                      type="password"
                      value={customApiKey}
                      onChange={e => {
                        setCustomApiKey(e.target.value);
                        try {
                          localStorage.setItem('user_gemini_api_key', e.target.value);
                        } catch (_) {}
                      }}
                      placeholder="AIzaSy... (leave blank for system default)"
                      className="flex-1 px-2.5 py-1.5 text-xs bg-white border border-amber-300 rounded font-mono text-slate-800 focus:outline-hidden focus:ring-1 focus:ring-[#04342c]"
                    />
                    <button
                      type="button"
                      onClick={() => {
                        try {
                          localStorage.setItem('user_gemini_api_key', customApiKey.trim());
                        } catch (_) {}
                        setShowApiKeyInput(false);
                        if (lastUploadedBase64) {
                          handleRetryScan();
                        }
                      }}
                      className="px-3 py-1.5 bg-[#04342c] hover:bg-[#032620] text-white text-[11px] font-bold rounded cursor-pointer shrink-0"
                    >
                      Save & Scan
                    </button>
                    {customApiKey && (
                      <button
                        type="button"
                        onClick={() => {
                          setCustomApiKey('');
                          try {
                            localStorage.removeItem('user_gemini_api_key');
                          } catch (_) {}
                          setShowApiKeyInput(false);
                          if (lastUploadedBase64) {
                            handleRetryScan();
                          }
                        }}
                        className="px-2 py-1.5 border border-amber-300 hover:bg-amber-100 text-amber-900 text-[11px] font-semibold rounded cursor-pointer shrink-0"
                        title="Clear custom key and use server default"
                      >
                        Reset Default
                      </button>
                    )}
                  </div>
                </div>
              )}

              {/* Compact Captured Image Bar with Expandable Preview */}
              {requisitionImage && (
                <div className="mt-2 p-2 rounded-md border border-slate-200 bg-white flex flex-col gap-2">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      <img
                        src={requisitionImage}
                        alt="Requisition"
                        className="w-8 h-8 object-cover rounded border border-slate-200 shrink-0 bg-slate-100"
                      />
                      <div className="min-w-0">
                        <div className="text-[11px] font-bold text-slate-800 truncate">
                          Requisition Slip Photo
                        </div>
                        <div className="text-[9.5px] text-slate-400 font-mono truncate">
                          {batch || 'Batch'} • {development || 'Dev'}
                        </div>
                      </div>
                    </div>

                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        onClick={() => setShowFullImagePreview(!showFullImagePreview)}
                        className="px-2 py-1 text-[10px] font-semibold rounded bg-slate-100 hover:bg-slate-200 text-slate-700 flex items-center gap-1 cursor-pointer"
                        title={showFullImagePreview ? 'Hide preview' : 'View slip photo'}
                      >
                        {showFullImagePreview ? (
                          <>
                            <EyeOff className="w-3 h-3" />
                            <span>Hide</span>
                          </>
                        ) : (
                          <>
                            <Eye className="w-3 h-3" />
                            <span>View</span>
                          </>
                        )}
                      </button>

                      {isAdmin && (
                        <button
                          type="button"
                          onClick={handleDownloadRequisitionImage}
                          className="p-1 rounded text-emerald-800 bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 cursor-pointer"
                          title="Download photo"
                        >
                          <Download className="w-3 h-3" />
                        </button>
                      )}

                      <button
                        type="button"
                        onClick={() => {
                          setRequisitionImage(null);
                          setLastUploadedBase64(null);
                          setShowFullImagePreview(false);
                        }}
                        className="p-1 rounded text-rose-600 hover:bg-rose-50 cursor-pointer"
                        title="Remove photo"
                      >
                        <Trash2 className="w-3 h-3" />
                      </button>
                    </div>
                  </div>

                  {/* Expandable in-modal photo preview */}
                  {showFullImagePreview && (
                    <div className="mt-1 p-1 bg-slate-900 rounded border border-slate-700 flex justify-center max-h-48 overflow-auto animate-in fade-in duration-100">
                      <img
                        src={requisitionImage}
                        alt="Requisition Full"
                        className="max-h-44 max-w-full object-contain rounded"
                      />
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* Form Fields: Super Compact Grid Optimized for Android Single-Screen View */}
            
            {/* Row 1: Grade (A / B / C / D / Sample) & Priority */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 sm:gap-3">
              <div>
                <div className="flex items-center justify-between mb-0.5">
                  <label className="block text-[10.5px] sm:text-xs font-bold text-slate-700 uppercase tracking-wider">
                    Grade <span className="text-red-500">*</span>
                  </label>
                  <span className="text-[9.5px] font-semibold text-slate-500">
                    {grade === 'Sample' ? 'Consolidated as Sample' : `Bulk · ${development.trim() || 'By Dev'}`}
                  </span>
                </div>
                <div className="grid grid-cols-5 gap-1">
                  {RECEIVE_GRADES.map(g => (
                    <button
                      key={g}
                      type="button"
                      onClick={() => handleGradeSelect(g)}
                      className={`py-1 px-1 text-[11px] font-bold rounded border text-center transition-all cursor-pointer ${
                        grade === g
                          ? GRADE_ACTIVE_CLASSES[g]
                          : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                      }`}
                    >
                      {g}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <label className="block text-[10.5px] sm:text-xs font-bold text-slate-700 uppercase tracking-wider mb-0.5">
                  Priority
                </label>
                <div className="grid grid-cols-3 gap-1">
                  <button
                    type="button"
                    onClick={() => setPriority('Regular')}
                    className={`py-1 px-1 text-[11px] font-bold rounded border text-center transition-all cursor-pointer ${
                      priority === 'Regular'
                        ? 'bg-blue-700 text-white border-blue-700 shadow-xs'
                        : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                    }`}
                  >
                    Regular
                  </button>
                  <button
                    type="button"
                    onClick={() => setPriority('High')}
                    className={`py-1 px-1 text-[11px] font-bold rounded border text-center transition-all cursor-pointer ${
                      priority === 'High'
                        ? 'bg-red-600 text-white border-red-600 shadow-xs'
                        : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                    }`}
                  >
                    High
                  </button>
                  <button
                    type="button"
                    onClick={() => setPriority('Hold')}
                    className={`py-1 px-1 text-[11px] font-bold rounded border text-center transition-all cursor-pointer ${
                      priority === 'Hold'
                        ? 'bg-amber-600 text-white border-amber-600 shadow-xs'
                        : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                    }`}
                  >
                    Hold
                  </button>
                </div>
              </div>
            </div>

            {/* Row 2: Development & Batch (2 Columns on All Viewports) */}
            <div className="grid grid-cols-2 gap-2 sm:gap-3">
              {/* Development */}
              <div ref={devContainerRef} className="relative">
                <label className="block text-[10.5px] sm:text-xs font-bold text-slate-700 uppercase tracking-wider mb-0.5 truncate">
                  Development <span className="text-red-500">*</span>
                </label>
                <input
                  type="text"
                  value={development}
                  onChange={e => handleDevelopmentChange(e.target.value)}
                  onFocus={() => setShowDevSuggestions(true)}
                  placeholder="e.g. PVPEEL002D"
                  className={`w-full px-2.5 py-1.5 text-xs uppercase font-mono font-bold rounded-md border focus:outline-hidden focus:ring-1 focus:ring-[#04342c] ${
                    errors.development ? 'border-red-500 bg-red-50/30' : 'border-slate-300'
                  }`}
                />
                {errors.development && (
                  <p className="text-[10px] text-red-600 mt-0.5 font-medium">{errors.development}</p>
                )}

                {/* Suggestions list */}
                {showDevSuggestions && filteredDevSuggestions.length > 0 && (
                  <div className="absolute left-0 right-0 mt-1 max-h-36 overflow-y-auto bg-white border border-slate-200 rounded-md shadow-lg z-50 text-xs divide-y divide-slate-100">
                    <div className="px-2.5 py-1 bg-slate-50 text-[9.5px] font-bold text-slate-400 uppercase tracking-wider">
                      Existing Developments
                    </div>
                    {filteredDevSuggestions.map(devSuggestion => (
                      <button
                        key={devSuggestion}
                        type="button"
                        onClick={() => handleSelectDevSuggestion(devSuggestion)}
                        className="w-full text-left px-2.5 py-1 hover:bg-emerald-50 hover:text-[#04342c] transition-colors font-mono font-medium"
                      >
                        {devSuggestion}
                      </button>
                    ))}
                  </div>
                )}
              </div>

              {/* Batch */}
              <div>
                <label className="block text-[10.5px] sm:text-xs font-bold text-slate-700 uppercase tracking-wider mb-0.5 truncate">
                  Batch <span className="text-red-500">*</span>
                </label>
                <input
                  type="text"
                  value={batch}
                  onChange={e => {
                    const val = e.target.value.toUpperCase();
                    setBatch(val);
                    if (val.startsWith('SF')) {
                      setGrade('Sample');
                      if (!customerName || customerName.trim() === '' || customerName.trim().toLowerCase() === 'other customer') {
                        setCustomerName('R&D Sample');
                      }
                    }
                    if (errors.batch) setErrors(prev => ({ ...prev, batch: '' }));
                  }}
                  placeholder="e.g. F2603878"
                  className={`w-full px-2.5 py-1.5 text-xs font-mono font-bold uppercase rounded-md border focus:outline-hidden focus:ring-1 focus:ring-[#04342c] ${
                    isDuplicateBatch || errors.batch ? 'border-red-500 bg-red-50/40 text-red-900' : 'border-slate-300'
                  }`}
                />
                {isDuplicateBatch && (
                  <p className="text-[9.5px] text-red-600 mt-0.5 font-medium leading-tight">
                    Duplicate batch exists!
                  </p>
                )}
                {!isDuplicateBatch && errors.batch && (
                  <p className="text-[10px] text-red-600 mt-0.5 font-medium">{errors.batch}</p>
                )}
              </div>
            </div>

            {/* Row 3: Customer Name & Sales Order (2 Columns with Autosuggest) */}
            <div className="grid grid-cols-2 gap-2 sm:gap-3">
              {/* Customer / Party with Autosuggest */}
              <div ref={customerContainerRef} className="relative">
                <label className="block text-[10.5px] sm:text-xs font-bold text-slate-700 uppercase tracking-wider mb-0.5 truncate">
                  Customer / Party
                </label>
                <input
                  type="text"
                  value={customerName}
                  onChange={e => {
                    setCustomerName(e.target.value);
                    setShowCustomerSuggestions(true);
                  }}
                  onFocus={() => setShowCustomerSuggestions(true)}
                  placeholder="e.g. Apex Fashion Wear"
                  className="w-full px-2.5 py-1.5 text-xs font-medium rounded-md border border-slate-300 focus:outline-hidden focus:ring-1 focus:ring-[#04342c]"
                />
                {/* Customer suggestions list */}
                {showCustomerSuggestions && filteredCustomerSuggestions.length > 0 && (
                  <div className="absolute left-0 right-0 mt-1 max-h-36 overflow-y-auto bg-white border border-slate-200 rounded-md shadow-lg z-50 text-xs divide-y divide-slate-100">
                    <div className="px-2.5 py-1 bg-slate-50 text-[9.5px] font-bold text-slate-400 uppercase tracking-wider">
                      Existing Customers ({filteredCustomerSuggestions.length})
                    </div>
                    {filteredCustomerSuggestions.map(custSuggestion => (
                      <button
                        key={custSuggestion}
                        type="button"
                        onClick={() => handleSelectCustomerSuggestion(custSuggestion)}
                        className="w-full text-left px-2.5 py-1 hover:bg-emerald-50 hover:text-[#04342c] transition-colors font-medium cursor-pointer"
                      >
                        {custSuggestion}
                      </button>
                    ))}
                  </div>
                )}
              </div>

              {/* Sales Order (SO) with Autosuggest */}
              <div ref={soContainerRef} className="relative">
                <label className="block text-[10.5px] sm:text-xs font-bold text-slate-700 uppercase tracking-wider mb-0.5 truncate">
                  Sales Order (SO)
                </label>
                <input
                  type="text"
                  value={salesOrder}
                  onChange={e => {
                    setSalesOrder(e.target.value);
                    setShowSoSuggestions(true);
                  }}
                  onFocus={() => setShowSoSuggestions(true)}
                  placeholder="e.g. SO-9401"
                  className="w-full px-2.5 py-1.5 text-xs font-medium rounded-md border border-slate-300 focus:outline-hidden focus:ring-1 focus:ring-[#04342c]"
                />
                {/* Sales Order suggestions list */}
                {showSoSuggestions && filteredSoSuggestions.length > 0 && (
                  <div className="absolute left-0 right-0 mt-1 max-h-36 overflow-y-auto bg-white border border-slate-200 rounded-md shadow-lg z-50 text-xs divide-y divide-slate-100">
                    <div className="px-2.5 py-1 bg-slate-50 text-[9.5px] font-bold text-slate-400 uppercase tracking-wider">
                      Existing Sales Orders ({filteredSoSuggestions.length})
                    </div>
                    {filteredSoSuggestions.map(soSuggestion => (
                      <button
                        key={soSuggestion}
                        type="button"
                        onClick={() => handleSelectSoSuggestion(soSuggestion)}
                        className="w-full text-left px-2.5 py-1 hover:bg-emerald-50 hover:text-[#04342c] transition-colors font-mono font-medium cursor-pointer"
                      >
                        {soSuggestion}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            </div>

            {/* Row 4: Color, Roll Qty, and KG Qty (3 Columns) */}
            <div className="grid grid-cols-3 gap-2 sm:gap-3">
              {/* Color / Shade with Autosuggest */}
              <div ref={colorContainerRef} className="relative">
                <label className="block text-[10.5px] sm:text-xs font-bold text-slate-700 uppercase tracking-wider mb-0.5 truncate">
                  Color / Shade
                </label>
                <input
                  type="text"
                  value={color}
                  onChange={e => {
                    setColor(e.target.value);
                    setShowColorSuggestions(true);
                  }}
                  onFocus={() => setShowColorSuggestions(true)}
                  placeholder="e.g. Black"
                  className="w-full px-2.5 py-1.5 text-xs font-medium rounded-md border border-slate-300 focus:outline-hidden focus:ring-1 focus:ring-[#04342c]"
                />
                {/* Color suggestions list */}
                {showColorSuggestions && filteredColorSuggestions.length > 0 && (
                  <div className="absolute left-0 right-0 mt-1 max-h-36 overflow-y-auto bg-white border border-slate-200 rounded-md shadow-lg z-50 text-xs divide-y divide-slate-100">
                    <div className="px-2.5 py-1 bg-slate-50 text-[9.5px] font-bold text-slate-400 uppercase tracking-wider">
                      Existing Colors ({filteredColorSuggestions.length})
                    </div>
                    {filteredColorSuggestions.map(colorSuggestion => (
                      <button
                        key={colorSuggestion}
                        type="button"
                        onClick={() => handleSelectColorSuggestion(colorSuggestion)}
                        className="w-full text-left px-2.5 py-1 hover:bg-emerald-50 hover:text-[#04342c] transition-colors font-medium cursor-pointer"
                      >
                        {colorSuggestion}
                      </button>
                    ))}
                  </div>
                )}
              </div>

              <div>
                <label className="block text-[10.5px] sm:text-xs font-bold text-slate-700 uppercase tracking-wider mb-0.5 truncate">
                  Roll Qty <span className="text-red-500">*</span>
                </label>
                <input
                  type="number"
                  min="1"
                  step="1"
                  value={rollQty}
                  onChange={e => {
                    setRollQty(e.target.value);
                    if (errors.rollQty) setErrors(prev => ({ ...prev, rollQty: '' }));
                  }}
                  placeholder="e.g. 24"
                  className={`w-full px-2.5 py-1.5 text-xs font-mono font-medium rounded-md border focus:outline-hidden focus:ring-1 focus:ring-[#04342c] ${
                    errors.rollQty ? 'border-red-500 bg-red-50/30' : 'border-slate-300'
                  }`}
                />
                {errors.rollQty && (
                  <p className="text-[10px] text-red-600 mt-0.5 font-medium">{errors.rollQty}</p>
                )}
              </div>

              <div>
                <label className="block text-[10.5px] sm:text-xs font-bold text-slate-700 uppercase tracking-wider mb-0.5 truncate">
                  KG Qty <span className="text-red-500">*</span>
                </label>
                <input
                  type="number"
                  min="0.1"
                  step="0.01"
                  value={kgQty}
                  onChange={e => {
                    setKgQty(e.target.value);
                    if (errors.kgQty) setErrors(prev => ({ ...prev, kgQty: '' }));
                  }}
                  placeholder="e.g. 648.5"
                  className={`w-full px-2.5 py-1.5 text-xs font-mono font-medium rounded-md border focus:outline-hidden focus:ring-1 focus:ring-[#04342c] ${
                    errors.kgQty ? 'border-red-500 bg-red-50/30' : 'border-slate-300'
                  }`}
                />
                {errors.kgQty && (
                  <p className="text-[10px] text-red-600 mt-0.5 font-medium">{errors.kgQty}</p>
                )}
              </div>
            </div>

            {/* Roll Weight Warning (Max 30 KG/roll standard, non-blocking warning) */}
            {(() => {
              const parsedRolls = parseFloat(rollQty) || 0;
              const parsedKg = parseFloat(kgQty) || 0;
              const maxExpectedKg = parsedRolls > 0 ? parsedRolls * 30 : 0;
              if (parsedRolls > 0 && parsedKg > 0 && parsedKg > maxExpectedKg) {
                return (
                  <div className="p-2 bg-amber-50 border border-amber-300 rounded-md text-amber-900 text-xs flex items-start gap-2 animate-in fade-in">
                    <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                    <div className="flex-1 text-[11px] leading-tight">
                      <span className="font-bold text-amber-800">Roll Weight Warning: </span>
                      Standard weight is max 30 KG per roll. For {parsedRolls} roll{parsedRolls > 1 ? 's' : ''}, expected maximum is {maxExpectedKg} KG (entered: {parsedKg} KG). You can still proceed and save.
                    </div>
                  </div>
                );
              }
              return null;
            })()}

            {/* Row 5: Admin-Only Receive Date & Delivery Date + Status */}
            <div className="bg-slate-50/80 border border-slate-200 rounded-lg p-2.5 space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-[10.5px] font-bold text-slate-700 uppercase tracking-wider flex items-center gap-1.5">
                  <Clock className="w-3.5 h-3.5 text-[#04342c]" />
                  <span>Receive &amp; Delivery Dates</span>
                </span>
                {!isAdmin && (
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-slate-200/80 text-slate-700 text-[10px] font-bold">
                    <Lock className="w-2.5 h-2.5" />
                    <span>Admin Only</span>
                  </span>
                )}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                {/* Receive Date & Time (Admin editable; read-only for Editor) */}
                <div>
                  <div className="flex items-center justify-between mb-0.5">
                    <label className="text-[10px] font-bold text-slate-600 uppercase">
                      Receive Date &amp; Time
                    </label>
                    {isAdmin && (
                      <button
                        type="button"
                        onClick={() => setDateTime(formatDateToLocalISO(new Date()))}
                        className="text-[10px] font-bold text-[#04342c] hover:underline cursor-pointer"
                      >
                        Now
                      </button>
                    )}
                  </div>
                  <div className="flex items-center gap-1.5">
                    {isAdmin && (
                      <input
                        type="date"
                        value={(dateTime || '').slice(0, 10)}
                        onChange={e => {
                          const d = e.target.value;
                          if (!d) return;
                          const timePart = (dateTime || '').split(' ')[1] || '09:00:00';
                          setDateTime(`${d} ${timePart}`);
                        }}
                        className="w-32 shrink-0 px-1.5 py-1.5 text-[11px] font-mono rounded-md border border-slate-300 bg-white focus:outline-hidden focus:ring-1 focus:ring-[#04342c]"
                        title="Pick Receive Date (Admin only)"
                      />
                    )}
                    <input
                      type="text"
                      value={dateTime}
                      readOnly={!isAdmin}
                      onChange={e => {
                        if (isAdmin) setDateTime(e.target.value);
                      }}
                      placeholder="YYYY-MM-DD HH:mm:ss"
                      className={`w-full px-2 py-1.5 text-xs font-mono rounded-md border focus:outline-hidden ${
                        isAdmin
                          ? 'bg-white border-slate-300 focus:ring-1 focus:ring-[#04342c]'
                          : 'bg-slate-100 border-slate-200 text-slate-500 cursor-not-allowed'
                      }`}
                    />
                  </div>
                </div>

                {/* Delivery Date & Time (Admin editable; read-only for Editor) */}
                <div>
                  <div className="flex items-center justify-between mb-0.5">
                    <label className="text-[10px] font-bold text-slate-600 uppercase">
                      Delivery Date &amp; Time
                    </label>
                    {isAdmin && (
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => {
                            setDeliveredDateTime(formatCurrentDateTime());
                            setEntryStatus('Delivered');
                          }}
                          className="text-[10px] font-bold text-[#04342c] hover:underline cursor-pointer"
                        >
                          Now
                        </button>
                        {deliveredDateTime && (
                          <button
                            type="button"
                            onClick={() => {
                              setDeliveredDateTime('');
                              setEntryStatus('Pending');
                            }}
                            className="text-[10px] font-bold text-rose-600 hover:underline cursor-pointer"
                          >
                            Clear
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                  <div className="flex items-center gap-1.5">
                    {isAdmin && (
                      <input
                        type="date"
                        value={(deliveredDateTime || '').slice(0, 10)}
                        onChange={e => {
                          const d = e.target.value;
                          if (!d) {
                            setDeliveredDateTime('');
                            setEntryStatus('Pending');
                            return;
                          }
                          const timePart = (deliveredDateTime || '').split(' ')[1] || '12:00:00';
                          setDeliveredDateTime(`${d} ${timePart}`);
                          setEntryStatus('Delivered');
                        }}
                        className="w-32 shrink-0 px-1.5 py-1.5 text-[11px] font-mono rounded-md border border-slate-300 bg-white focus:outline-hidden focus:ring-1 focus:ring-[#04342c]"
                        title="Pick Delivery Date (Admin only)"
                      />
                    )}
                    <input
                      type="text"
                      value={deliveredDateTime}
                      readOnly={!isAdmin}
                      onChange={e => {
                        if (!isAdmin) return;
                        const val = e.target.value;
                        setDeliveredDateTime(val);
                        setEntryStatus(val.trim() ? 'Delivered' : 'Pending');
                      }}
                      placeholder={isAdmin ? 'Pending (or YYYY-MM-DD HH:mm:ss)' : 'Pending — Admin sets date'}
                      className={`w-full px-2 py-1.5 text-xs font-mono rounded-md border focus:outline-hidden ${
                        isAdmin
                          ? 'bg-white border-slate-300 focus:ring-1 focus:ring-[#04342c]'
                          : 'bg-slate-100 border-slate-200 text-slate-500 cursor-not-allowed'
                      }`}
                    />
                  </div>
                </div>
              </div>
            </div>

            {/* Remarks / Buyer */}
            <div>
              <label className="block text-[10.5px] sm:text-xs font-bold text-slate-700 uppercase tracking-wider mb-0.5 truncate">
                Remarks / Buyer
              </label>
              <input
                type="text"
                value={remarks}
                onChange={e => setRemarks(e.target.value)}
                placeholder="e.g. Buyer: Target"
                className="w-full px-2.5 py-1.5 text-xs rounded-md border border-slate-300 focus:outline-hidden focus:ring-1 focus:ring-[#04342c]"
              />
            </div>

            {/* Admin-only Knitted / Received Stock Linker */}
            {isAdmin && receives.length > 0 && (
              <div className="bg-slate-50 border border-slate-200 rounded-lg p-2.5 sm:p-3 space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5">
                    <Link2 className="w-3.5 h-3.5 text-[#04342c]" />
                    <span className="text-xs font-bold text-[#04342c]">
                      Link Knitted Stock (Deducts from Stock)
                    </span>
                    {linkedReceives.length > 0 && (
                      <span className="px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-900 border border-emerald-200 text-[10px] font-mono font-bold">
                        {linkedReceives.length} lot{linkedReceives.length > 1 ? 's' : ''} · {formatWeightDisplay(totalLinkedKg)}
                      </span>
                    )}
                  </div>
                  <div className="flex items-center gap-1.5">
                    {linkedReceives.length > 0 && (
                      <button
                        type="button"
                        onClick={handleFillEntryFromLinkedStock}
                        className="px-2 py-0.5 rounded bg-white border border-emerald-300 text-emerald-800 hover:bg-emerald-50 text-[10px] font-bold cursor-pointer"
                        title="Populate empty Dev/Customer and update KG/Rolls from linked stock lots"
                      >
                        Fill Qty/Dev from Stock
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => setShowStockPicker(prev => !prev)}
                      className="px-2.5 py-1 rounded bg-[#04342c] text-white hover:bg-[#032620] text-[10.5px] font-bold flex items-center gap-1 cursor-pointer"
                    >
                      <PackageCheck className="w-3 h-3 text-emerald-300" />
                      <span>{showStockPicker ? 'Hide Stock Picker' : 'Select Received Stock'}</span>
                    </button>
                  </div>
                </div>

                {/* Selected Stock Lots */}
                {linkedReceives.length > 0 && (
                  <div className="space-y-1.5">
                    {linkedReceives.map(link => {
                      const lot = lotByIdMap.get(link.receiveId);
                      const availKg = lot ? lot.balanceKg : undefined;
                      const exceedsAvail = availKg !== undefined && link.usedKg > availKg + 0.01;
                      return (
                        <div
                          key={link.receiveId}
                          className={`bg-white rounded border p-2 flex flex-wrap items-center justify-between gap-2 text-xs ${
                            exceedsAvail ? 'border-amber-400 bg-amber-50/40' : 'border-slate-200'
                          }`}
                        >
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-1.5 flex-wrap">
                              <span className="font-mono font-bold text-[#04342c]">{link.knittingPo}</span>
                              <span className="text-slate-400">·</span>
                              <span className="font-mono text-[11px] font-semibold text-slate-700">{link.batch}</span>
                              {link.yarnLot && (
                                <span className="text-[10px] text-slate-500 font-mono">YL:{link.yarnLot}</span>
                              )}
                              {lot && (
                                <span className="text-[10px] px-1.5 py-0.2 rounded bg-slate-100 text-slate-700 font-bold">
                                  Gr {lot.grade} · Avail {formatWeightDisplay(lot.balanceKg)}
                                </span>
                              )}
                            </div>
                            {lot && (
                              <div className="text-[10px] text-slate-500 truncate">
                                {lot.development} · {lot.customerName || '-'} · Rcv {lot.receiveDate}
                              </div>
                            )}
                          </div>

                          <div className="flex items-center gap-1.5 shrink-0">
                            <label className="text-[10px] font-bold text-slate-500">Used KG:</label>
                            <input
                              type="number"
                              min="0.01"
                              step="0.01"
                              value={link.usedKg}
                              onChange={e => handleUpdateLinkKg(link.receiveId, parseFloat(e.target.value) || 0)}
                              className="w-20 px-1.5 py-1 text-xs font-mono font-bold text-right rounded border border-slate-300 focus:outline-hidden focus:ring-1 focus:ring-[#04342c]"
                            />
                            <label className="text-[10px] font-bold text-slate-500">Rolls:</label>
                            <input
                              type="number"
                              min="0"
                              step="1"
                              value={link.usedRolls ?? ''}
                              onChange={e => handleUpdateLinkRolls(link.receiveId, parseInt(e.target.value, 10) || 0)}
                              className="w-12 px-1.5 py-1 text-xs font-mono text-center rounded border border-slate-300 focus:outline-hidden focus:ring-1 focus:ring-[#04342c]"
                            />
                            <button
                              type="button"
                              onClick={() => handleRemoveLink(link.receiveId)}
                              className="p-1 rounded text-slate-400 hover:text-rose-600 hover:bg-rose-50 cursor-pointer"
                              title="Unlink stock lot"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}

                {/* Non-blocking mismatch warnings */}
                {(() => {
                  const enteredKgNum = parseFloat(kgQty) || 0;
                  const anyOverBalance = linkedReceives.some(l => {
                    const lot = lotByIdMap.get(l.receiveId);
                    return lot && l.usedKg > lot.balanceKg + 0.01;
                  });
                  if (anyOverBalance || (enteredKgNum > 0 && totalLinkedKg > enteredKgNum + 0.01)) {
                    return (
                      <div className="p-1.5 rounded bg-amber-50 border border-amber-300 text-[10.5px] text-amber-900 flex items-center gap-1.5">
                        <AlertTriangle className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                        <span>
                          {anyOverBalance
                            ? 'Linked KG exceeds available lot balance (deduction will cap at lot balance). '
                            : ''}
                          {enteredKgNum > 0 && totalLinkedKg > enteredKgNum + 0.01
                            ? `Total linked stock (${totalLinkedKg} KG) exceeds delivery KG (${enteredKgNum} KG).`
                            : ''}
                        </span>
                      </div>
                    );
                  }
                  return null;
                })()}

                {/* Available Received Stock Picker */}
                {showStockPicker && (
                  <div className="bg-white border border-slate-200 rounded-md p-2 space-y-2">
                    <div className="relative">
                      <Search className="w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400" />
                      <input
                        type="text"
                        value={stockSearch}
                        onChange={e => setStockSearch(e.target.value)}
                        placeholder="Search available knitted lots by Knitting PO, Batch, Yarn Lot, Dev, Grade..."
                        className="w-full pl-8 pr-3 py-1 text-xs rounded border border-slate-300 focus:outline-hidden focus:ring-1 focus:ring-[#04342c]"
                      />
                    </div>
                    <div className="max-h-36 overflow-y-auto divide-y divide-slate-100">
                      {filteredStockLots.length === 0 ? (
                        <div className="py-3 text-center text-[11px] text-slate-400">
                          No remaining in-stock received lots match "{stockSearch}".
                        </div>
                      ) : (
                        filteredStockLots.slice(0, 25).map(lot => (
                          <div
                            key={lot.id}
                            className="py-1.5 px-2 hover:bg-emerald-50/60 flex items-center justify-between gap-2 text-[11px]"
                          >
                            <div className="min-w-0 flex-1">
                              <div className="flex items-center gap-1.5 font-mono">
                                <span className="font-bold text-[#04342c]">{lot.knittingPo}</span>
                                <span className="text-slate-400">·</span>
                                <span className="font-semibold text-slate-800">{lot.batch}</span>
                                {lot.yarnLot && <span className="text-slate-500">({lot.yarnLot})</span>}
                                <span className="px-1 rounded bg-slate-100 text-slate-700 font-bold text-[9.5px]">
                                  Gr {lot.grade}
                                </span>
                              </div>
                              <div className="text-[10px] text-slate-500 truncate">
                                {lot.development} · {lot.customerName || '-'} · {lot.rollQty} rolls · Rcv {lot.receiveDate}
                              </div>
                            </div>
                            <div className="flex items-center gap-2 shrink-0">
                              <span className="font-mono font-bold text-emerald-800">
                                {formatWeightDisplay(lot.balanceKg)}
                              </span>
                              <button
                                type="button"
                                onClick={() => handleLinkStockLot(lot)}
                                className="px-2 py-0.5 rounded bg-emerald-700 hover:bg-emerald-800 text-white font-bold text-[10px] flex items-center gap-0.5 cursor-pointer"
                              >
                                <Plus className="w-3 h-3" />
                                <span>Use</span>
                              </button>
                            </div>
                          </div>
                        ))
                      )}
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Inline PL Tracker URL setup banner when Entry PL is clicked without configured URL */}
          {showPlUrlSetup && (
            <div className="shrink-0 bg-indigo-50 border-t border-indigo-200 px-3 sm:px-5 py-2.5 space-y-2 text-xs">
              <div className="flex items-center justify-between gap-2">
                <span className="font-bold text-indigo-950">
                  Set PL Creation App URL (or copy batch payload)
                </span>
                <button
                  type="button"
                  onClick={() => setShowPlUrlSetup(false)}
                  className="text-indigo-500 hover:text-indigo-900 cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <input
                  type="url"
                  value={plUrlInput}
                  onChange={e => setPlUrlInput(e.target.value)}
                  placeholder="https://your-pl-tracker-app.example.com"
                  className="flex-1 min-w-[200px] px-2.5 py-1.5 text-xs font-mono bg-white border border-indigo-300 rounded focus:outline-hidden focus:ring-1 focus:ring-indigo-600"
                />
                {isAdmin && onSavePlTrackerUrl && (
                  <button
                    type="button"
                    onClick={() => {
                      const clean = normalizePlTrackerUrl(plUrlInput);
                      if (!clean) return;
                      onSavePlTrackerUrl(clean);
                      setShowPlUrlSetup(false);
                    }}
                    disabled={!plUrlInput.trim()}
                    className="px-3 py-1.5 rounded bg-indigo-700 hover:bg-indigo-800 disabled:opacity-40 text-white font-bold cursor-pointer whitespace-nowrap shrink-0"
                  >
                    Save URL
                  </button>
                )}
                {plUrlInput.trim() && (
                  <a
                    href={buildPlCreationUrl(plUrlInput, plRecordDraft, linkedReceives)}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="px-3 py-1.5 rounded bg-[#04342c] hover:bg-[#032620] text-white font-bold inline-flex items-center gap-1 whitespace-nowrap shrink-0"
                  >
                    <span>Open PL App</span>
                    <ExternalLink className="w-3 h-3" />
                  </a>
                )}
                <button
                  type="button"
                  onClick={handleCopyPlPayload}
                  className="px-3 py-1.5 rounded border border-indigo-300 bg-white hover:bg-indigo-100 text-indigo-900 font-bold inline-flex items-center gap-1 cursor-pointer whitespace-nowrap shrink-0"
                >
                  {plCopiedSuccess ? <Check className="w-3 h-3 text-emerald-600" /> : null}
                  <span>{plCopiedSuccess ? 'Copied' : 'Copy Payload'}</span>
                </button>
              </div>
            </div>
          )}

          {/* Sticky Bottom Action Bar (Guaranteed visible on single screen on Android) */}
          <div className="shrink-0 bg-white border-t border-slate-200 px-3 sm:px-5 py-2.5 sm:py-3 flex flex-wrap items-center justify-between gap-2 shadow-xs">
            <div className="text-[11px] font-mono font-semibold text-slate-500 truncate max-w-[140px] sm:max-w-none">
              {batch ? (
                <span>
                  Batch: <strong className="text-[#04342c]">{batch}</strong>
                </span>
              ) : (
                <span className="text-slate-400">Ready to save</span>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {(editRecord || batch.trim().length > 2) && (
                plCreationHref ? (
                  <a
                    href={plCreationHref}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="px-3 py-1.5 text-xs font-bold rounded-md border border-indigo-300 bg-indigo-50 text-indigo-900 hover:bg-indigo-100 inline-flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0"
                    title="Open PL Creation App with this batch's fields pre-filled"
                  >
                    <ExternalLink className="w-3.5 h-3.5 text-indigo-700" />
                    <span>Entry PL</span>
                  </a>
                ) : (
                  <button
                    type="button"
                    onClick={() => setShowPlUrlSetup(prev => !prev)}
                    className="px-3 py-1.5 text-xs font-bold rounded-md border border-indigo-300 bg-indigo-50 text-indigo-900 hover:bg-indigo-100 inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap shrink-0"
                    title="Open PL Creation App with this batch's fields pre-filled"
                  >
                    <ExternalLink className="w-3.5 h-3.5 text-indigo-700" />
                    <span>Entry PL</span>
                  </button>
                )
              )}

              <button
                type="button"
                onClick={onClose}
                disabled={isSubmitting}
                className="px-3.5 py-1.5 text-xs font-semibold rounded-md border border-slate-300 text-slate-700 hover:bg-slate-100 transition-colors cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={isSubmitting || isDuplicateBatch}
                className="px-4 py-1.5 text-xs font-bold rounded-md bg-[#04342c] text-white hover:bg-[#032620] disabled:opacity-50 disabled:cursor-not-allowed transition-all shadow-xs flex items-center gap-1.5 cursor-pointer"
              >
                {isSubmitting ? (
                  <>
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    <span>Saving...</span>
                  </>
                ) : editRecord ? (
                  'Update Record'
                ) : (
                  'Save Entry'
                )}
              </button>
            </div>
          </div>
        </form>
      </div>

      {/* Live Direct Camera Viewfinder Modal (Full view on mobile & desktop) */}
      {isLiveCameraOpen && (
        <div className="fixed inset-0 z-60 bg-black/95 flex flex-col items-center justify-between p-3 sm:p-5 animate-in fade-in duration-200">
          {/* Viewfinder Header */}
          <div className="w-full max-w-lg flex items-center justify-between text-white py-2 px-1 shrink-0">
            <div className="flex items-center gap-2">
              <Camera className="w-5 h-5 text-emerald-400" />
              <span className="text-sm font-bold tracking-wide">Direct Requisition Camera</span>
            </div>
            <div className="flex items-center gap-2.5">
              <button
                type="button"
                onClick={toggleCameraTorch}
                className={`p-2 rounded-full transition-colors cursor-pointer ${
                  cameraTorchOn ? 'bg-amber-400 text-slate-900' : 'bg-white/20 text-white hover:bg-white/30'
                }`}
                title="Toggle Torch / Flashlight"
              >
                {cameraTorchOn ? <Zap className="w-4 h-4" /> : <ZapOff className="w-4 h-4" />}
              </button>
              <button
                type="button"
                onClick={switchCameraFacing}
                className="p-2 rounded-full bg-white/20 hover:bg-white/30 text-white transition-colors cursor-pointer"
                title="Switch Camera (Rear / Front)"
              >
                <FlipHorizontal className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={stopLiveCamera}
                className="p-2 rounded-full bg-white/20 hover:bg-white/30 text-white transition-colors cursor-pointer"
                title="Close Camera"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>

          {/* Viewfinder Feed & Guide Frame */}
          <div className="relative w-full max-w-lg flex-1 min-h-[320px] flex items-center justify-center overflow-hidden rounded-xl bg-black border border-white/20 shadow-2xl">
            <video
              ref={videoRef}
              autoPlay
              playsInline
              muted
              className="w-full h-full object-cover"
            />

            {/* Document Guide Overlay */}
            <div className="absolute inset-4 sm:inset-8 border-2 border-dashed border-emerald-400/80 rounded-lg pointer-events-none flex flex-col justify-between p-3">
              <div className="flex justify-between">
                <span className="w-5 h-5 border-t-2 border-l-2 border-emerald-400" />
                <span className="w-5 h-5 border-t-2 border-r-2 border-emerald-400" />
              </div>
              <div className="text-center">
                <span className="bg-black/60 text-emerald-300 text-[11px] font-semibold px-2.5 py-1 rounded backdrop-blur-xs">
                  Center requisition slip inside frame
                </span>
              </div>
              <div className="flex justify-between">
                <span className="w-5 h-5 border-b-2 border-l-2 border-emerald-400" />
                <span className="w-5 h-5 border-b-2 border-r-2 border-emerald-400" />
              </div>
            </div>
          </div>

          {/* Viewfinder Footer & Shutter */}
          <div className="w-full max-w-lg flex flex-col items-center gap-1.5 pt-3 shrink-0">
            <button
              type="button"
              onClick={captureLiveCameraFrame}
              className="w-16 h-16 rounded-full bg-white border-4 border-emerald-600 flex items-center justify-center shadow-2xl active:scale-95 transition-all cursor-pointer"
              title="Snap & Extract Requisition"
            >
              <div className="w-12 h-12 rounded-full bg-[#04342c] flex items-center justify-center">
                <Camera className="w-6 h-6 text-emerald-300" />
              </div>
            </button>
            <span className="text-[11px] text-white/80 font-medium">Tap button to snap photo</span>

            <button
              type="button"
              onClick={() => {
                stopLiveCamera();
                directCameraInputRef.current?.click();
              }}
              className="text-[11px] text-emerald-300 hover:text-white underline mt-0.5 cursor-pointer"
            >
              Switch to native Android camera app
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
