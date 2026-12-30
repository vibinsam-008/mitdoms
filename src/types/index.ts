export type Role = 'STUDENT' | 'RC' | 'EW' | 'GATEKEEPER' | 'MESS_STAFF';

export type OutpassStatus =
  | 'PENDING_RC'
  | 'APPROVED'
  | 'REJECTED'
  | 'OUT_OF_CAMPUS'
  | 'RETURNED_TO_CAMPUS'
  | 'CANCELLED'
  | 'EXPIRED';

export type OutpassCategory = 'NATIVE' | 'GENERAL' | 'MEDICAL' | 'OFFICIAL_OD' | 'EMERGENCY';

export type MessPresenceStatus = 'PRESENT' | 'ABSENT';

export interface UserProfile {
  id: string;
  uniqueId: string; // Reg No (Student), Staff ID (RC), Warden ID (EW), Badge ID (Gatekeeper), Staff ID (Mess)
  role: Role;
  name: string;
  email: string;
  phone: string;
  hostelBlock?: string;
  blockDbName?: string; // e.g., hostel_marutham
  messName?: string;
  messDbName?: string; // e.g., hostel_mess_a
  roomNumber?: string;
  branch?: string;
  year?: string;
  parentPhone?: string;
  guardianName?: string;
  gateLocation?: string;
  designation?: string;
  password?: string;
  createdAt: string;
  updatedAt?: string;
}

export interface RCDecision {
  decision: 'APPROVED' | 'REJECTED';
  rcId: string;
  rcName: string;
  remarks: string;
  parentCallVerified: boolean;
  decidedAt: string;
}

export interface EWDecision {
  decision: 'APPROVED' | 'REJECTED';
  ewId: string;
  ewName: string;
  remarks: string;
  decidedAt: string;
}

export interface GateLogs {
  departedAt?: string;
  departedGatekeeperId?: string;
  departedGatekeeperName?: string;
  departedGatePost?: string;
  returnedAt?: string;
  returnedGatekeeperId?: string;
  returnedGatekeeperName?: string;
  returnedGatePost?: string;
  isLate?: boolean;
  securityNote?: string;
}

export interface MedicalDetails {
  diseaseType: string;
  doctorName?: string;
  hospitalClinic?: string;
  symptoms?: string;
  bedRestDays?: number;
  prescriptionUploaded?: boolean;
}

export interface OutpassRequest {
  outpassId: string; // DOMS-ID e.g., DOMS-2026-1042
  domsId?: string; // Explicit alias for DOMS-ID
  studentId: string;
  studentName: string;
  studentRegNo: string;
  hostelBlock: string;
  blockDbName?: string; // Exclusive DB collection: hostel_<block_name>
  messName?: string;
  messDbName?: string; // Linked mess DB collection: hostel_<mess_name>
  messPresence?: MessPresenceStatus; // Whether student will be PRESENT or ABSENT in mess
  roomNumber: string;
  branch: string;
  year: string;
  studentPhone: string;
  parentPhone: string;
  destination: string;
  visitAddress: string;
  purpose: string;
  category?: OutpassCategory;
  isMedicalLeave?: boolean;
  isNativePlace?: boolean;
  diseaseType?: string;
  medicalDetails?: MedicalDetails;
  proposedDays: number;
  departureDateTime: string; // Planned leaving date & time
  returnDateTime: string; // Planned arriving date & time
  status: OutpassStatus;
  rcDecision?: RCDecision;
  ewDecision?: EWDecision;
  gateLogs?: GateLogs;
  qrScanCount?: number; // 0 = unused, 1 = departed (1st scan), 2 = returned (2nd scan / exhausted)
  qrValid?: boolean; // True iff rcDecision.decision === 'APPROVED' and qrScanCount < 2
  verificationToken: string;
  academicYear: string;
  createdAt: string;
  updatedAt: string;
}

// =========================================================================
// DATABASE #2: hostel_<mess_name> — Mess Headcount & Daily Presence
// =========================================================================
export interface MessHeadcountEntry {
  entryId: string; // `${date}_${studentRegNo}`
  domsId?: string; // Optional link to outpass DOMS-ID
  date: string; // YYYY-MM-DD
  studentRegNo: string;
  studentName: string;
  branch: string;
  hostelBlock: string;
  roomNumber: string;
  messName: string;
  messDbName: string; // hostel_<mess_name>
  status: MessPresenceStatus; // 'PRESENT' | 'ABSENT'
  breakfast: boolean;
  lunch: boolean;
  dinner: boolean;
  rcApproved?: boolean;
  source: 'OUTPASS' | 'DAILY_UPDATE' | 'HOLIDAY_DECLARATION';
  notes?: string;
  updatedAt: string;
}

// =========================================================================
// DATABASE #3: log_student — Gatekeeper Twice-Scannable QR Movement Log
// =========================================================================
export interface StudentLogEntry {
  domsId: string; // Primary key (matches outpassId)
  outpassId: string;
  blockDbName: string; // Source hostel_<block_name> collection
  hostelBlock: string;
  studentRegNo: string;
  studentName: string;
  branch: string;
  roomNumber: string;
  verificationToken: string;
  rcApprovedAt: string;
  rcApprovedBy: string;
  scanCount: number; // 1 = left hostel, 2 = returned to hostel
  leavingDateTime: string; // EXACT timestamp of 1st QR scan
  leavingGatePost: string;
  leavingGatekeeperId: string;
  leavingGatekeeperName: string;
  arrivingDateTime?: string; // EXACT timestamp of 2nd QR scan
  arrivingGatePost?: string;
  arrivingGatekeeperId?: string;
  arrivingGatekeeperName?: string;
  plannedLeavingDateTime: string;
  plannedArrivingDateTime: string;
  isLate?: boolean;
  status: 'LEFT_HOSTEL' | 'RETURNED_HOSTEL';
  updatedAt: string;
}

export interface AuditLogEntry {
  eventId: string;
  outpassId: string;
  action: string;
  actorRole: Role | 'SYSTEM';
  actorName: string;
  actorId: string;
  timestamp: string;
  remarks?: string;
  academicYear: string;
}

// =========================================================================
// EXECUTIVE WARDEN OPERATIONAL & SANITATION TYPES
// =========================================================================
export interface OperationalSanitationRecord {
  outpassId: string;
  studentName: string;
  studentRegNo: string;
  hostelBlock: string;
  roomNumber: string;
  departureDateTime: string;
  returnDateTime: string;
  status: OutpassStatus;
  gateStatus: 'APPROVED_NOT_DEPARTED' | 'CURRENTLY_AWAY' | 'RETURNED' | 'PENDING';
  departedAt?: string;
  returnedAt?: string;
  emergencyContact: string;
  updatedAt: string;
}

export interface EWNativePlaceStats {
  approvedUnused: number;
  currentlyAway: number;
  returned: number;
  totalApproved: number;
}

export interface EWMedicalLeaveStats {
  approvedUnused: number;
  currentlyAway: number;
  returned: number;
  totalApproved: number;
}

export interface EWHostelStatusStats {
  totalRegistered: number;
  currentlyPresent: number;
  currentlyAway: number;
  approvedUnused: number;
  unverifiedCount: number;
  presencePercentage: number;
  isEstimated: boolean;
}

export interface EWDashboardSummary {
  nativePlace: EWNativePlaceStats;
  medicalLeave: EWMedicalLeaveStats;
  hostelStatus: EWHostelStatusStats;
  blockBreakdown: Record<string, {
    registered: number;
    present: number;
    away: number;
    approvedUnused: number;
    nativeAway: number;
    medicalAway: number;
  }>;
  lastUpdated: string;
}

// =========================================================================
// HOLIDAY HOSTEL OCCUPANCY & MESS COUNT TYPES
// =========================================================================
export interface HolidayPeriod {
  id: string;
  name: string;
  startDate: string;
  endDate: string;
  submissionDeadline: string;
  academicYear: string;
  description?: string;
  isActive: boolean;
}

export interface DailyMealRequirement {
  breakfast: boolean;
  lunch: boolean;
  dinner: boolean;
}

export interface HolidayDeclaration {
  id: string;
  studentId: string;
  studentRegNo: string;
  studentName: string;
  hostelBlock: string;
  messName?: string;
  roomNumber: string;
  periodId: string;
  stayingInHostel: boolean;
  presenceDates: string[];
  mealsByDate: Record<string, DailyMealRequirement>;
  operationalNotes?: string;
  submittedAt: string;
  updatedAt: string;
  academicYear: string;
}

export interface MessDailyReport {
  date: string;
  expectedOccupancy: number;
  breakfastCount: number;
  lunchCount: number;
  dinnerCount: number;
  blockBreakdown: Record<string, {
    occupancy: number;
    breakfast: number;
    lunch: number;
    dinner: number;
  }>;
}

export interface MessPlanningReport {
  period: HolidayPeriod;
  lastUpdated: string;
  totalRegisteredStudents: number;
  totalSubmissions: number;
  submissionRate: number;
  nonRespondentsCount: number;
  nonRespondents: Array<{
    studentRegNo: string;
    studentName: string;
    hostelBlock: string;
    roomNumber: string;
  }>;
  dailyReports: MessDailyReport[];
  disclaimer: string;
}

// Helper: Determine if an outpass is for travel to Native Place
export function isNativePlaceRequest(req: OutpassRequest): boolean {
  if (req.category === 'NATIVE') return true;
  if (req.isNativePlace) return true;
  const text = `${req.purpose || ''} ${req.destination || ''} ${req.visitAddress || ''}`.toLowerCase();
  return (
    text.includes('native') ||
    text.includes('home') ||
    text.includes('parents') ||
    text.includes('family') ||
    text.includes('hometown') ||
    text.includes('village')
  );
}

// Helper: Determine if an outpass is an approved medical leave
export function isApprovedMedicalRequest(req: OutpassRequest): boolean {
  const isMed = req.isMedicalLeave === true ||
    req.category === 'MEDICAL' ||
    Boolean(req.diseaseType && req.diseaseType.trim().length > 0) ||
    /medical|fever|hospital|doctor|clinic|dengue|infection|illness|rest/i.test(`${req.purpose || ''} ${req.destination || ''}`);
  return isMed && ['APPROVED', 'OUT_OF_CAMPUS', 'RETURNED_TO_CAMPUS'].includes(req.status);
}

// Helper: Strict RC Approval validation for twice-scannable QR e-Outpass
export function isOutpassQrApprovedByRC(req: OutpassRequest): boolean {
  return req.rcDecision?.decision === 'APPROVED' &&
    ['APPROVED', 'OUT_OF_CAMPUS', 'RETURNED_TO_CAMPUS'].includes(req.status);
}

export const HOSTEL_BLOCKS = [
  'Marutham',
  'Thamirabarani',
  'Kaveri',
  'Vaigai',
  'Amaravathi',
  'Bhavani',
  'Ponni',
  'Ganga',
  'Kurinji',
  'Orchid',
  'NRI Hostel'
] as const;

export const HOSTEL_MESSES = [
  'Mess A',
  'Mess B',
  'Mess C',
  'NRI Mess'
] as const;

export const DEFAULT_BLOCK_MESS_MAP: Record<string, string> = {
  'Marutham': 'Mess A',
  'Thamirabarani': 'Mess A',
  'Kaveri': 'Mess A',
  'Vaigai': 'Mess B',
  'Amaravathi': 'Mess B',
  'Bhavani': 'Mess B',
  'Ponni': 'Mess C',
  'Ganga': 'Mess C',
  'Kurinji': 'Mess C',
  'Orchid': 'Mess C',
  'NRI Hostel': 'NRI Mess'
};

export function toDbSlug(value: string): string {
  return (value || 'general')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '') || 'general';
}

/**
 * Exclusive database collection name for a hostel block: `hostel_<block_name>`
 */
export function getBlockDbName(blockName?: string): string {
  if (!blockName || blockName === 'ALL' || blockName === 'All Blocks') {
    return 'hostel_marutham';
  }
  return `hostel_${toDbSlug(blockName)}`;
}

/**
 * Exclusive database collection name for a hostel mess: `hostel_<mess_name>`
 */
export function getMessDbName(messName?: string, fallbackBlock?: string): string {
  const resolved = messName && messName.trim()
    ? messName
    : (fallbackBlock && DEFAULT_BLOCK_MESS_MAP[fallbackBlock]) || 'Mess A';
  return `hostel_${toDbSlug(resolved)}`;
}

export function getDefaultMessForBlock(blockName?: string): string {
  if (!blockName) return 'Mess A';
  return DEFAULT_BLOCK_MESS_MAP[blockName] || 'Mess A';
}

export const STUDENT_LOG_DB_NAME = 'log_student';

export const BRANCHES = [
  'Artificial Intelligence & Data Science (AI&DS)',
  'Computer Science & Engineering (CSE)',
  'Electronics & Communication Engineering (ECE)',
  'Information Technology (IT)',
  'Aeronautical Engineering',
  'Automobile Engineering',
  'Mechanical Engineering',
  'Production Technology',
  'Rubber & Plastics Technology'
] as const;

export const GATE_LOCATIONS = [
  'Main Gate (GST Road)',
  'East Gate (MIT Bridge)',
  'Hostel Campus Back Gate'
] as const;

export const COMMON_DISEASES = [
  'Viral Fever / High Temperature',
  'Dengue Fever',
  'Typhoid',
  'Acute Gastroenteritis / Food Poisoning',
  'Chickenpox / Varicella',
  'Orthopedic / Fracture / Ligament Tear',
  'Severe Migraine / Neurological',
  'Asthma / Acute Respiratory Infection',
  'Eye Infection / Viral Conjunctivitis',
  'Jaundice / Viral Hepatitis',
  'Post-Surgical Recovery',
  'Dental Emergency / Surgery',
  'Other Medical Illness'
] as const;
