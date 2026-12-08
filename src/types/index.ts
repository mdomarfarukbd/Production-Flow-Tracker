export type OrderType = 'Bulk' | 'Sample';

export type DeliveryStatus = 'Pending' | 'Delivered';

export type DeliveryPriority = 'Regular' | 'High' | 'Hold';

export interface DeliveryStockLink {
  receiveId: string;
  batch: string;
  knittingPo: string;
  yarnLot: string;
  usedKg: number;
  usedRolls?: number;
  linkedAt?: string;
  linkedBy?: string;
}

export interface DeliveryRecord {
  id: string;
  sl: number; // Serial Number
  orderType: OrderType;
  grade?: ReceiveGrade; // Grade: A, B, C, D, or Sample (legacy rows derive from orderType)
  development: string; // Dev Code (e.g. PVPEEL002D, SVCBI0411C)
  batch: string; // Unique, uppercase
  customerName?: string; // Buyer / Customer / Party Name
  salesOrder?: string; // Sales Order / SO #
  rollQty: number; // Rolls count
  kgQty: number; // Decimal KG weight
  priority: DeliveryPriority; // Regular, High, or Hold
  color?: string; // Shade/color
  remarks?: string; // Remark
  receivedAt: string; // Timestamp (e.g. 2026-10-14 11:42:00)
  receivedBy: string; // e.g. Admin, Kiron, Monjil
  status: DeliveryStatus; // 'Pending' | 'Delivered'
  deliveredAt?: string | null; // e.g. 2026-10-14 09:04:52
  deliveredBy?: string | null; // e.g. Kiron, Monjil
  shortQty?: number; // Short/balance quantity
  linkedReceives?: DeliveryStockLink[]; // Admin-only links to ReceiveRecord knitted lots consumed by this batch
  requisitionImage?: string; // Base64 data URL for captured slip/image (Admin-only access)
  requisitionImageMimeType?: string; // e.g. image/jpeg, image/png
  createdAt: string;
  updatedAt?: string;
  version?: number;
  isCancelled?: boolean; // When true, does not count in pending and cannot be delivered until activated by Admin
  cancelledAt?: string; // Cancellation timestamp
  cancelledBy?: string; // Admin username who cancelled the batch
  cancelReason?: string; // Optional reason for cancellation
}

export type ReceiveGrade = 'A' | 'B' | 'C' | 'D' | 'Sample';

export type ReceiveStatus = 'In Stock' | 'Partial' | 'Delivered';

export interface ReceiveRecord {
  id: string; // rcv-${Date.now()}-${rand}
  sl: number; // Auto-increment, max(sl)+1, base 1
  grade: ReceiveGrade;
  development: string; // Uppercase dev code
  customerName: string; // Blank Sample -> 'R&D Sample'
  batch: string; // Uppercase, "Used Batch". Linked to DeliveryRecord.batch
  batchDeliveryDate: string; // YYYY-MM-DD, planned/committed delivery date
  knittingPo: string; // Uppercase. Starts with 'K' (grades A-D) or 'SK' (Sample)
  yarnLot: string;
  rollQty: number; // Integer
  kgQty: number; // 2 decimals
  receiveDate: string; // YYYY-MM-DD, wall-clock, no timezone shift
  receivedBy: string;
  isOpeningStock: boolean; // True = previous/carry-forward stock
  isPurchasedStock?: boolean; // True = purchased greige stock merged from supplier stock sheet (Lot -> knittingPo, blank yarnLot)
  uploadTransactionId?: string; // Links row to an UploadTransaction when bulk-uploaded via Excel/CSV
  remarks?: string;
  status?: ReceiveStatus; // Derived dynamically; never trust stored value
  deliveredAt?: string | null; // Derived from linked DeliveryRecord
  isCancelled?: boolean; // Excluded from all stock/aging/analytics
  cancelledAt?: string;
  cancelledBy?: string;
  cancelReason?: string;
  createdAt: string;
  updatedAt?: string;
  version?: number;
}

export type UploadTransactionType = 'bulk-stock' | 'opening-stock' | 'purchased-stock';

export interface UploadTransaction {
  id: string;
  uploadedAt: string; // ISO timestamp
  uploadDate: string; // YYYY-MM-DD wall-clock date
  uploadedBy: string;
  fileName: string;
  uploadType: UploadTransactionType;
  sourceRowCount: number;
  expandedLotCount: number;
  addedCount: number;
  mergedCount: number;
  rejectedCount: number;
  autoLinkedCount: number;
  autoLinkedKg: number;
  createdDeliveriesCount?: number;
  updatedDeliveriesCount?: number;
  totalRolls: number;
  totalKg: number;
  receiveIds: string[];
  matchedBatches: string[];
  notes?: string;
}

export interface AllocatedReceiveRecord extends ReceiveRecord {
  deliveredKg: number;
  balanceKg: number;
  status: ReceiveStatus;
  deliveredAt: string | null;
  linkedDeliveryId?: string | null;
  linkedDeliveryStatus?: DeliveryStatus | null;
  linkedDeliveryBatch?: string | null;
}

export interface StockBucketMetrics {
  key: string;
  openingKg: number;
  receivedKg: number;
  deliveredKg: number;
  closingKg: number;
  rolls: number;
  batches: number;
}

export interface StockPositionSummary {
  asOfDate: string;
  openingKg: number;
  receivedKg: number;
  deliveredKg: number;
  closingKg: number;
  rolls: number;
  batches: number;
  inStockCount: number;
  partialCount: number;
  deliveredCount: number;
  byGrade: StockBucketMetrics[];
  byDevelopment: StockBucketMetrics[];
  byCustomer: StockBucketMetrics[];
  byBatch: StockBucketMetrics[];
}

export interface StockMovementPoint {
  period: string; // YYYY-MM-DD for daily, YYYY-MM for monthly
  label: string;
  openingKg: number;
  receivedKg: number;
  deliveredKg: number;
  closingKg: number;
  receivedBatches: number;
  deliveredBatches: number;
}

export type AgingBucketKey = '0-3d' | '4-7d' | '8-15d' | '16-30d' | '31-60d' | '60+d';

export interface AgingRow extends AllocatedReceiveRecord {
  ageDays: number;
  bucket: AgingBucketKey;
}

export interface AgingBucketSummary {
  bucket: AgingBucketKey;
  minDays: number;
  maxDays: number | null;
  kg: number;
  batches: number;
  rolls: number;
  byGrade: Record<ReceiveGrade, number>;
}

export interface AgingGroupSummary {
  key: string;
  kg: number;
  batches: number;
  rolls: number;
  weightedAvgAgeDays: number;
  maxAgeDays: number;
}

export interface ReceiveAgingSummary {
  asOfDate: string;
  totalBalanceKg: number;
  totalBatches: number;
  totalRolls: number;
  weightedAvgAgeDays: number;
  oldestAgeDays: number;
  oldestBatch: string | null;
  olderThan30Kg: number;
  olderThan30Batches: number;
  buckets: AgingBucketSummary[];
  rows: AgingRow[];
  byGrade: AgingGroupSummary[];
  byDevelopment: AgingGroupSummary[];
  byCustomer: AgingGroupSummary[];
  byKnittingPo: AgingGroupSummary[];
  byYarnLot: AgingGroupSummary[];
}

export type PlanStatus = 'Overdue' | 'Due Today' | 'Due Soon' | 'On Track';

export interface OverduePlanRow extends AllocatedReceiveRecord {
  planStatus: PlanStatus;
  daysOverdue: number; // Positive = overdue days, 0 = due today, negative = days remaining
}

export interface OverdueVsPlanSummary {
  asOfDate: string;
  overdueKg: number;
  overdueBatches: number;
  dueTodayKg: number;
  dueTodayBatches: number;
  dueSoonKg: number;
  dueSoonBatches: number;
  overdueRows: OverduePlanRow[];
  dueTodayRows: OverduePlanRow[];
  dueSoonRows: OverduePlanRow[];
  byCustomer: {
    customer: string;
    overdueKg: number;
    overdueBatches: number;
    dueTodayKg: number;
    dueSoonKg: number;
    maxDaysOverdue: number;
  }[];
}

export interface GradeMixItem {
  grade: ReceiveGrade;
  kg: number;
  rolls: number;
  batches: number;
  sharePct: number;
}

export interface GradeMixSummary {
  startDate: string;
  endDate: string;
  totalKg: number;
  totalRolls: number;
  totalBatches: number;
  aGradeKg: number;
  aGradeYieldPct: number;
  byGrade: GradeMixItem[];
  monthlyYieldTrend: {
    month: string;
    totalKg: number;
    aGradeKg: number;
    aGradeYieldPct: number;
  }[];
}

export type UserRole = 'admin' | 'editor';

export interface UserAccount {
  id: string;
  username: string;
  role: UserRole;
  fullName: string;
  password?: string; // Optional stored password
  mustChangePassword?: boolean;
  lastActive?: string;
}

export type HeaderTheme = 'noras-green' | 'white';
export type LogoPlacement = 'left' | 'center' | 'both';
export type LogoChoice = 'logo1' | 'logo2' | 'default';

export type DashboardSectionId =
  | 'summary_cards'
  | 'trend_chart'
  | 'customer_short_pie'
  | 'calendar'
  | 'data_table';

export type WorkTimeOption =
  | '8am-5pm (Regular)'
  | '8am-8pm (Regular + OT to 8pm)'
  | '5pm-8pm (OT only)'
  | 'Custom';

export interface ManpowerActivity {
  id: string;
  date: string; // YYYY-MM-DD
  permanentManpowerQty: number; // Permanent manpower qty
  minRequiredExternalQty: number; // Minimum required external manpower qty
  actualExternalQty: number; // Actual external manpower qty
  workTime: WorkTimeOption; // 8am to 5pm regular, after that to 8 pm OT
  customWorkTime?: string; // Custom time if selected
  customUsesAndNote?: string; // Custom uses and note
  loggedBy?: string; // Admin username
  createdAt: string;

  // Optional legacy fields for backward compatibility
  workerType?: string;
  workerName?: string;
  workerCount?: number;
  shift?: string;
  activityType?: string;
  handledKg?: number;
  remarks?: string;
}

export interface AppSettings {
  companyName?: string; // e.g. "TPL Textile Mills Ltd"
  headerTheme: HeaderTheme;
  logoPlacement: LogoPlacement;
  customLogo1?: string; // Base64 data URL for Logo 1 (e.g. Dark/Green)
  customLogo2?: string; // Base64 data URL for Logo 2 (e.g. White)
  publicLogoChoice: LogoChoice;
  loginLogoChoice: LogoChoice;
  reportLogoChoice: LogoChoice;
  dashboardSectionOrder?: DashboardSectionId[]; // Configurable order of public dashboard sections
  holidays?: Record<string, string>; // Map of YYYY-MM-DD -> short comment (e.g. "Eid Holiday", "Victory Day")
  showStockOnPublic?: boolean; // Optional read-only Current Stock KG KPI card on public dashboard (default false)
  plTrackerUrl?: string; // External PL Creation / PL Tracker app URL for bi-directional handoff
}

export interface DateFilter {
  startDate: string; // YYYY-MM-DD
  endDate: string; // YYYY-MM-DD
  isFiltered: boolean;
}

export interface DeliverySummaryStats {
  deliveredBatches: number;
  deliveredRolls: number;
  deliveredKg: number;
  pendingBatches: number;
  pendingRolls: number;
  pendingKg: number;
  receivedBatches: number;
  receivedRolls: number;
  receivedKg: number;
  totalBatches: number;
  totalRolls: number;
  totalKg: number;
}

export type AdminExportType =
  | 'all'
  | 'previous-day'
  | 'selected-date'
  | 'pending'
  | 'aging'
  | 'development-wise'
  | 'batch-wise'
  | 'receiving-delivery-summary';
