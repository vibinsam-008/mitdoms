import {
  collection,
  doc,
  setDoc,
  getDoc,
  getDocs,
  deleteDoc,
  onSnapshot,
  limit,
  query
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from './config';
import {
  UserProfile,
  OutpassRequest,
  OutpassStatus,
  AuditLogEntry,
  Role,
  MessHeadcountEntry,
  MessPresenceStatus,
  StudentLogEntry,
  HolidayPeriod,
  HolidayDeclaration,
  DailyMealRequirement,
  MessPlanningReport,
  MessDailyReport,
  EWDashboardSummary,
  OperationalSanitationRecord,
  isNativePlaceRequest,
  isApprovedMedicalRequest,
  isOutpassQrApprovedByRC,
  HOSTEL_BLOCKS,
  HOSTEL_MESSES,
  STUDENT_LOG_DB_NAME,
  getBlockDbName,
  getMessDbName,
  getDefaultMessForBlock
} from '../types';

// Normalized key helper to prevent duplicate IDs and ensure valid Firestore document paths
export function normalizeId(id: string): string {
  if (!id) return '';
  return id.trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '');
}

export function getAcademicYear(): string {
  const now = new Date();
  const year = now.getFullYear();
  const month = now.getMonth();
  return month >= 5 ? `${year}-${year + 1}` : `${year - 1}-${year}`;
}

// =========================================================================
// CLEAN LOCAL CACHE KEYS (Starts EMPTY / null — zero pre-seeded mock data)
// =========================================================================
const SCHEMA_VERSION_KEY = 'mit_doms_schema_version';
const CURRENT_SCHEMA_VERSION = 'v7_clean_3db_empty';

const LOCAL_USERS_KEY = 'mit_doms_users_v7';
const LOCAL_OUTPASSES_KEY = 'mit_doms_outpasses_v7';
const LOCAL_MESS_KEY = 'mit_doms_mess_v7';
const LOCAL_STUDENT_LOGS_KEY = 'mit_doms_student_logs_v7';
const LOCAL_AUDIT_KEY = 'mit_doms_audit_v7';
const LOCAL_HOLIDAY_PERIODS_KEY = 'mit_doms_holiday_periods_v7';
const LOCAL_HOLIDAY_DECLARATIONS_KEY = 'mit_doms_holiday_declarations_v7';

type SyncEventType = 'OUTPASS' | 'MESS' | 'LOG' | 'USER' | 'RESET';

// In-process listener registry (BroadcastChannel does NOT deliver messages to the sending tab)
const localSyncListeners = new Set<(type: SyncEventType) => void>();

// BroadcastChannel for sub-millisecond cross-tab sync
let syncChannel: BroadcastChannel | null = null;
if (typeof window !== 'undefined' && 'BroadcastChannel' in window) {
  try {
    syncChannel = new BroadcastChannel('mit_doms_3db_sync');
  } catch {
    syncChannel = null;
  }
}

function broadcastSync(type: SyncEventType) {
  // 1. Notify listeners in the SAME tab synchronously
  localSyncListeners.forEach(listener => {
    try {
      listener(type);
    } catch {
      // Ignore individual listener error
    }
  });
  // 2. Notify OTHER tabs via BroadcastChannel
  try {
    syncChannel?.postMessage({ type, ts: Date.now() });
  } catch {
    // Ignore channel errors
  }
  // 3. Fallback cross-tab notification via localStorage event
  try {
    localStorage.setItem('mit_doms_last_sync', `${type}_${Date.now()}`);
  } catch {
    // Ignore storage errors
  }
}

function onSyncEvent(
  types: SyncEventType[],
  handler: (type: SyncEventType) => void
): () => void {
  const typeSet = new Set<SyncEventType>(types);

  const localHandler = (type: SyncEventType) => {
    if (typeSet.has(type)) handler(type);
  };
  localSyncListeners.add(localHandler);

  const channelHandler = (ev: MessageEvent) => {
    const t = ev.data?.type as SyncEventType | undefined;
    if (t && typeSet.has(t)) handler(t);
  };
  syncChannel?.addEventListener('message', channelHandler);

  const storageHandler = (ev: StorageEvent) => {
    if (ev.key === 'mit_doms_last_sync' && ev.newValue) {
      const prefix = ev.newValue.split('_')[0] as SyncEventType;
      if (typeSet.has(prefix)) handler(prefix);
    }
  };
  if (typeof window !== 'undefined') {
    window.addEventListener('storage', storageHandler);
  }

  return () => {
    localSyncListeners.delete(localHandler);
    syncChannel?.removeEventListener('message', channelHandler);
    if (typeof window !== 'undefined') {
      window.removeEventListener('storage', storageHandler);
    }
  };
}

function stripUndefined<T>(value: T): T {
  if (Array.isArray(value)) {
    return value.map(item => stripUndefined(item)) as unknown as T;
  }
  if (value !== null && typeof value === 'object') {
    const result: Record<string, unknown> = {};
    Object.entries(value as Record<string, unknown>).forEach(([k, v]) => {
      if (v !== undefined) {
        result[k] = stripUndefined(v);
      }
    });
    return result as T;
  }
  return value;
}

/**
 * Clears all stale pre-v7 demo caches once on boot so the app starts cleanly EMPTY.
 * Does NOT seed any mock users, outpasses, or declarations.
 */
export function ensureCleanEmptyDatabase(): void {
  if (typeof localStorage === 'undefined') return;
  try {
    const version = localStorage.getItem(SCHEMA_VERSION_KEY);
    if (version !== CURRENT_SCHEMA_VERSION) {
      const staleKeys = [
        'mit_outpass_users_cache',
        'mit_outpass_requests_cache',
        'mit_outpass_audit_cache',
        'mit_holiday_periods_cache',
        'mit_holiday_declarations_cache',
        'mit_outpass_seeded_v6',
        'mit_outpass_seeded_v5',
        'mit_outpass_session_user',
        'mit_outpass_session_role',
        'mit_last_sync_timestamp',
        LOCAL_USERS_KEY,
        LOCAL_OUTPASSES_KEY,
        LOCAL_MESS_KEY,
        LOCAL_STUDENT_LOGS_KEY,
        LOCAL_AUDIT_KEY,
        LOCAL_HOLIDAY_PERIODS_KEY,
        LOCAL_HOLIDAY_DECLARATIONS_KEY
      ];
      staleKeys.forEach(k => localStorage.removeItem(k));
      localStorage.setItem(SCHEMA_VERSION_KEY, CURRENT_SCHEMA_VERSION);
    }
  } catch {
    // Ignore storage errors
  }
}

/**
 * Backward-compatible no-op stub: never seeds fake/demo data.
 */
export function seedInitialDemoData(): void {
  ensureCleanEmptyDatabase();
}

// =========================================================================
// SAFE LOCAL CACHE READ / WRITE HELPERS
// =========================================================================
function readLocalArray<T>(key: string): T[] {
  if (typeof localStorage === 'undefined') return [];
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T[]) : [];
  } catch {
    return [];
  }
}

function writeLocalArray<T>(key: string, items: T[]): void {
  if (typeof localStorage === 'undefined') return;
  try {
    localStorage.setItem(key, JSON.stringify(items));
  } catch {
    // Ignore storage errors
  }
}

function getLocalUsers(): UserProfile[] {
  return readLocalArray<UserProfile>(LOCAL_USERS_KEY);
}

function saveLocalUser(user: UserProfile): void {
  const updated = getLocalUsers().filter(u => normalizeId(u.uniqueId) !== normalizeId(user.uniqueId));
  updated.push(user);
  writeLocalArray(LOCAL_USERS_KEY, updated);
}

function getLocalOutpasses(): OutpassRequest[] {
  return readLocalArray<OutpassRequest>(LOCAL_OUTPASSES_KEY);
}

function saveLocalOutpass(req: OutpassRequest): void {
  const updated = getLocalOutpasses().filter(r => r.outpassId !== req.outpassId);
  updated.unshift(req);
  writeLocalArray(LOCAL_OUTPASSES_KEY, updated);
}

function getLocalMessEntries(): MessHeadcountEntry[] {
  return readLocalArray<MessHeadcountEntry>(LOCAL_MESS_KEY);
}

function saveLocalMessEntry(entry: MessHeadcountEntry): void {
  const updated = getLocalMessEntries().filter(
    e => !(e.messDbName === entry.messDbName && e.entryId === entry.entryId)
  );
  updated.unshift(entry);
  writeLocalArray(LOCAL_MESS_KEY, updated);
}

function getLocalStudentLogs(): StudentLogEntry[] {
  return readLocalArray<StudentLogEntry>(LOCAL_STUDENT_LOGS_KEY);
}

function saveLocalStudentLog(entry: StudentLogEntry): void {
  const updated = getLocalStudentLogs().filter(l => l.domsId !== entry.domsId);
  updated.unshift(entry);
  writeLocalArray(LOCAL_STUDENT_LOGS_KEY, updated);
}

// =========================================================================
// FULL DATABASE RESET TO NULL / EMPTY (Firestore + Local Cache + Server)
// =========================================================================
async function wipeCollection(collectionName: string): Promise<number> {
  let deleted = 0;
  try {
    const snap = await getDocs(collection(db, collectionName));
    const deletions = snap.docs.map(d => deleteDoc(d.ref).then(() => { deleted++; }).catch(() => {}));
    await Promise.all(deletions);
  } catch {
    // Non-fatal if collection does not exist or rules restrict legacy deletion
  }
  return deleted;
}

/**
 * Deletes every document across all 3 active database families
 * (`hostel_<block_name>`, `hostel_<mess_name>`, `log_student`),
 * registered user collections, legacy collections, and local caches.
 */
export async function resetAllDatabasesToNull(): Promise<{ success: boolean; deletedDocs: number }> {
  let deletedDocs = 0;

  const collectionsToWipe = new Set<string>([
    ...HOSTEL_BLOCKS.map(b => getBlockDbName(b)),
    ...HOSTEL_MESSES.map(m => getMessDbName(m)),
    STUDENT_LOG_DB_NAME,
    'users',
    'students',
    'admins',
    'audit_logs',
    'requests',
    'holiday_declarations',
    'holiday_periods',
    'system_config'
  ]);

  for (const col of collectionsToWipe) {
    deletedDocs += await wipeCollection(col);
  }

  // Clear local storage caches
  if (typeof localStorage !== 'undefined') {
    [
      LOCAL_USERS_KEY,
      LOCAL_OUTPASSES_KEY,
      LOCAL_MESS_KEY,
      LOCAL_STUDENT_LOGS_KEY,
      LOCAL_AUDIT_KEY,
      LOCAL_HOLIDAY_PERIODS_KEY,
      LOCAL_HOLIDAY_DECLARATIONS_KEY
    ].forEach(k => localStorage.removeItem(k));
    localStorage.setItem(SCHEMA_VERSION_KEY, CURRENT_SCHEMA_VERSION);
  }

  // Also reset server in-memory stores if backend is reachable
  try {
    await fetch('/api/admin/reset', { method: 'POST' });
  } catch {
    // Ignore if offline
  }

  broadcastSync('RESET');
  return { success: true, deletedDocs };
}

// =========================================================================
// REGISTERED USERS (EMPTY BY DEFAULT — APPEND ONLY ON REGISTRATION)
// =========================================================================
export async function getAllRegisteredStudents(): Promise<UserProfile[]> {
  try {
    const snap = await getDocs(query(collection(db, 'students'), limit(500)));
    const students: UserProfile[] = snap.docs.map(d => d.data() as UserProfile);
    if (students.length > 0) {
      return students;
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, 'students');
  }
  return getLocalUsers().filter(u => u.role === 'STUDENT');
}

export function subscribeToRegisteredStudents(
  callback: (students: UserProfile[]) => void
): () => void {
  let hasSnapshot = false;
  let lastSnapshot: UserProfile[] = [];

  const emitLocal = () => {
    callback(getLocalUsers().filter(u => u.role === 'STUDENT'));
  };

  emitLocal();

  const unsubSync = onSyncEvent(['USER', 'RESET'], type => {
    if (type === 'RESET') {
      hasSnapshot = false;
      lastSnapshot = [];
      callback([]);
      return;
    }
    if (hasSnapshot) {
      const dedup = new Map<string, UserProfile>();
      lastSnapshot.forEach(s => dedup.set(normalizeId(s.uniqueId), s));
      getLocalUsers()
        .filter(u => u.role === 'STUDENT')
        .forEach(s => dedup.set(normalizeId(s.uniqueId), s));
      callback(Array.from(dedup.values()));
    } else {
      emitLocal();
    }
  });

  let unsubSnap: (() => void) | null = null;
  try {
    unsubSnap = onSnapshot(
      query(collection(db, 'students'), limit(500)),
      snap => {
        hasSnapshot = true;
        const list = snap.docs.map(d => d.data() as UserProfile);
        lastSnapshot = list;
        list.forEach(saveLocalUser);
        callback(list);
      },
      err => {
        handleFirestoreError(err, OperationType.GET, 'students');
      }
    );
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, 'students');
  }

  return () => {
    unsubSync();
    unsubSnap?.();
  };
}

export async function checkIfUniqueIdExists(
  uniqueId: string
): Promise<{ exists: boolean; existingRole?: Role; existingUser?: UserProfile }> {
  const cleanId = normalizeId(uniqueId);
  if (!cleanId) return { exists: false };

  try {
    const studentSnap = await getDoc(doc(db, 'students', cleanId));
    if (studentSnap.exists()) {
      const data = studentSnap.data() as UserProfile;
      return { exists: true, existingRole: 'STUDENT', existingUser: data };
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, `students/${cleanId}`);
  }

  try {
    const adminSnap = await getDoc(doc(db, 'admins', cleanId));
    if (adminSnap.exists()) {
      const data = adminSnap.data() as UserProfile;
      return { exists: true, existingRole: data.role, existingUser: data };
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, `admins/${cleanId}`);
  }

  try {
    const userSnap = await getDoc(doc(db, 'users', cleanId));
    if (userSnap.exists()) {
      const data = userSnap.data() as UserProfile;
      return { exists: true, existingRole: data.role, existingUser: data };
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, `users/${cleanId}`);
  }

  const local = getLocalUsers().find(u => normalizeId(u.uniqueId) === cleanId);
  if (local) {
    return { exists: true, existingRole: local.role, existingUser: local };
  }

  return { exists: false };
}

export async function registerUser(
  profile: Omit<UserProfile, 'id' | 'createdAt'>
): Promise<{ success: boolean; user?: UserProfile; error?: string }> {
  const cleanId = normalizeId(profile.uniqueId);
  if (!cleanId) {
    return { success: false, error: 'A valid Unique ID (Register Number / Staff ID) is required.' };
  }

  const check = await checkIfUniqueIdExists(cleanId);
  if (check.exists) {
    return {
      success: false,
      error: `Duplicate ID Error: An account with ID "${profile.uniqueId}" already exists as ${check.existingRole || 'a user'}.`
    };
  }

  const resolvedBlock = profile.hostelBlock || (profile.role === 'STUDENT' || profile.role === 'RC' ? HOSTEL_BLOCKS[0] : undefined);
  const resolvedMess = profile.messName || (resolvedBlock ? getDefaultMessForBlock(resolvedBlock) : undefined);

  const newProfile: UserProfile = {
    ...profile,
    id: `USR_${cleanId}`,
    uniqueId: profile.uniqueId.trim(),
    hostelBlock: resolvedBlock,
    blockDbName: resolvedBlock && resolvedBlock !== 'All Blocks' ? getBlockDbName(resolvedBlock) : undefined,
    messName: resolvedMess,
    messDbName: resolvedMess ? getMessDbName(resolvedMess, resolvedBlock) : undefined,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString()
  };

  // Strip undefined properties for Firestore compatibility
  const cleanPayload = Object.fromEntries(
    Object.entries(newProfile).filter(([, v]) => v !== undefined)
  ) as UserProfile;

  const targetCol = profile.role === 'STUDENT' ? 'students' : 'admins';
  try {
    await setDoc(doc(db, targetCol, cleanId), cleanPayload);
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `${targetCol}/${cleanId}`);
  }

  try {
    await setDoc(doc(db, 'users', cleanId), cleanPayload);
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `users/${cleanId}`);
  }

  saveLocalUser(cleanPayload);
  broadcastSync('USER');

  recordAuditLog({
    eventId: `LOG_REG_${cleanId}_${Date.now()}`,
    outpassId: 'SYSTEM_USER',
    action: `USER_REGISTERED_${cleanPayload.role}`,
    actorRole: cleanPayload.role,
    actorName: cleanPayload.name,
    actorId: cleanPayload.uniqueId,
    timestamp: new Date().toISOString(),
    remarks: `Registered in ${targetCol}. Block DB: ${cleanPayload.blockDbName || 'ALL'}, Mess DB: ${cleanPayload.messDbName || 'N/A'}`,
    academicYear: getAcademicYear()
  }).catch(() => {});

  return { success: true, user: cleanPayload };
}

export async function loginUser(
  role: Role,
  identifier: string,
  password?: string
): Promise<{ success: boolean; user?: UserProfile; error?: string }> {
  const cleanEmail = identifier.trim().toLowerCase();
  const cleanId = normalizeId(identifier);
  let foundUser: UserProfile | null = null;

  const targetCol = role === 'STUDENT' ? 'students' : 'admins';
  if (cleanId) {
    try {
      const snap = await getDoc(doc(db, targetCol, cleanId));
      if (snap.exists()) {
        foundUser = snap.data() as UserProfile;
      }
    } catch (err) {
      handleFirestoreError(err, OperationType.GET, `${targetCol}/${cleanId}`);
    }
  }

  // Try matching by email in `users` collection if not found by ID
  if (!foundUser) {
    try {
      const snap = await getDocs(query(collection(db, 'users'), limit(300)));
      for (const d of snap.docs) {
        const u = d.data() as UserProfile;
        if (
          normalizeId(u.uniqueId) === cleanId ||
          (u.email && u.email.toLowerCase() === cleanEmail)
        ) {
          foundUser = u;
          break;
        }
      }
    } catch {
      // Non-fatal fallback
    }
  }

  // Local cache fallback
  if (!foundUser) {
    foundUser =
      getLocalUsers().find(
        u =>
          (normalizeId(u.uniqueId) === cleanId ||
            (u.email && u.email.toLowerCase() === cleanEmail)) &&
          u.role === role
      ) || null;
  }

  if (!foundUser) {
    return {
      success: false,
      error: `No ${role} account found for "${identifier}". Please register first.`
    };
  }

  if (foundUser.role !== role) {
    return {
      success: false,
      error: `This account is registered as ${foundUser.role}, not ${role}. Switch to the ${foundUser.role} portal.`
    };
  }

  if (foundUser.password && foundUser.password !== password) {
    return { success: false, error: 'Incorrect password. Please try again.' };
  }

  saveLocalUser(foundUser);
  return { success: true, user: foundUser };
}

// =========================================================================
// DATE RANGE HELPER
// =========================================================================
export function generateDateRangeList(startDateStr: string, endDateStr: string): string[] {
  const dates: string[] = [];
  const start = new Date(startDateStr.slice(0, 10));
  const end = new Date(endDateStr.slice(0, 10));
  if (isNaN(start.getTime()) || isNaN(end.getTime())) return dates;
  const cursor = new Date(start);
  let safety = 0;
  while (cursor <= end && safety < 90) {
    dates.push(cursor.toISOString().split('T')[0]);
    cursor.setDate(cursor.getDate() + 1);
    safety++;
  }
  return dates;
}

// =========================================================================
// DATABASE #1: hostel_<block_name> (OUTPASS ENTRIES PER HOSTEL BLOCK)
// Shared by: Student Portal, RC Portal, Executive Warden (Hostel Office)
// =========================================================================

/**
 * Creates a new outpass entry exclusively inside `hostel_<block_name>`,
 * AND records student's mess presence/absence in `hostel_<mess_name>`.
 */
export async function createOutpass(
  data: Omit<OutpassRequest, 'outpassId' | 'status' | 'verificationToken' | 'academicYear' | 'createdAt' | 'updatedAt'>
): Promise<{ success: boolean; outpass?: OutpassRequest; error?: string }> {
  const blockName = data.hostelBlock || 'Marutham';
  const blockDbName = getBlockDbName(blockName);
  const messName = data.messName || getDefaultMessForBlock(blockName);
  const messDbName = getMessDbName(messName, blockName);
  const messPresence: MessPresenceStatus = data.messPresence || 'ABSENT';

  const randomSuffix = Math.floor(1000 + Math.random() * 9000);
  const domsId = `DOMS-${new Date().getFullYear()}-${randomSuffix}`;
  const verificationToken = `QR-${Math.random().toString(36).substring(2, 10).toUpperCase()}`;
  const now = new Date().toISOString();

  const request: OutpassRequest = {
    ...data,
    outpassId: domsId,
    domsId,
    hostelBlock: blockName,
    blockDbName,
    messName,
    messDbName,
    messPresence,
    status: 'PENDING_RC',
    qrScanCount: 0,
    qrValid: false, // Becomes true ONLY when RC approves!
    verificationToken,
    academicYear: getAcademicYear(),
    createdAt: now,
    updatedAt: now
  };

  const cleanPayload = stripUndefined(request);

  // 1. Write exclusively to `hostel_<block_name>/<domsId>`
  try {
    await setDoc(doc(db, blockDbName, domsId), cleanPayload);
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `${blockDbName}/${domsId}`);
    return { success: false, error: 'Failed to save outpass in hostel block database.' };
  }

  saveLocalOutpass(cleanPayload);

  // 2. Simultaneously write mess presence/absence entries into `hostel_<mess_name>`
  const outpassDates = generateDateRangeList(
    data.departureDateTime,
    data.returnDateTime
  );
  const datesToRecord = outpassDates.length > 0 ? outpassDates : [now.slice(0, 10)];

  await Promise.all(
    datesToRecord.map(async date => {
      const entryId = `${date}_${normalizeId(data.studentRegNo)}`;
      const isPresent = messPresence === 'PRESENT';
      const messEntry: MessHeadcountEntry = {
        entryId,
        domsId,
        date,
        studentRegNo: data.studentRegNo,
        studentName: data.studentName,
        branch: data.branch || 'General',
        hostelBlock: blockName,
        roomNumber: data.roomNumber,
        messName,
        messDbName,
        status: messPresence,
        breakfast: isPresent,
        lunch: isPresent,
        dinner: isPresent,
        rcApproved: false,
        source: 'OUTPASS',
        notes: `Linked to ${domsId} (${data.destination})`,
        updatedAt: now
      };
      try {
        await setDoc(doc(db, messDbName, entryId), messEntry, { merge: true });
      } catch (err) {
        handleFirestoreError(err, OperationType.CREATE, `${messDbName}/${entryId}`);
      }
      saveLocalMessEntry(messEntry);
    })
  );

  broadcastSync('OUTPASS');
  broadcastSync('MESS');

  recordAuditLog({
    eventId: `LOG_CREATE_${domsId}_${Date.now()}`,
    outpassId: domsId,
    action: 'OUTPASS_CREATED',
    actorRole: 'STUDENT',
    actorName: data.studentName,
    actorId: data.studentRegNo,
    timestamp: now,
    remarks: `Saved to ${blockDbName}. Mess status (${messPresence}) saved to ${messDbName}.`,
    academicYear: cleanPayload.academicYear
  }).catch(() => {});

  return { success: true, outpass: cleanPayload };
}

/**
 * Fetch all outpass entries from a specific hostel block database `hostel_<block_name>`.
 */
export async function fetchBlockOutpasses(blockName: string): Promise<OutpassRequest[]> {
  const blockDbName = getBlockDbName(blockName);
  try {
    const snap = await getDocs(query(collection(db, blockDbName), limit(250)));
    const list = snap.docs
      .map(d => d.data() as OutpassRequest)
      .filter(r => r && r.outpassId);
    list.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
    return list;
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, blockDbName);
    return getLocalOutpasses().filter(r => getBlockDbName(r.hostelBlock) === blockDbName);
  }
}

/**
 * Fetch all outpass entries across EVERY `hostel_<block_name>` database.
 * Used by Executive Warden (Hostel Office) and Gatekeeper lookup.
 */
export async function fetchAllHostelBlockOutpasses(): Promise<OutpassRequest[]> {
  const results: OutpassRequest[] = [];
  await Promise.all(
    HOSTEL_BLOCKS.map(async block => {
      const list = await fetchBlockOutpasses(block);
      results.push(...list);
    })
  );
  const dedup = new Map<string, OutpassRequest>();
  results.forEach(r => dedup.set(r.outpassId, r));
  const merged = Array.from(dedup.values()).sort(
    (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
  );
  writeLocalArray(LOCAL_OUTPASSES_KEY, merged);
  return merged;
}

/**
 * Real-time subscription across all `hostel_<block_name>` databases.
 * Returns clean empty array when DB is empty.
 */
export function subscribeToOutpasses(
  callback: (requests: OutpassRequest[], isNewArrival?: boolean) => void
): () => void {
  const perBlock = new Map<string, OutpassRequest[]>();
  const loadedBlocks = new Set<string>();
  const knownIds = new Set<string>();

  const emitMerged = (detectNew = false, overlayLocal = false) => {
    const dedup = new Map<string, OutpassRequest>();

    // First, add authoritative Firestore snapshots per block
    perBlock.forEach(list => {
      list.forEach(item => {
        if (item && item.outpassId) {
          dedup.set(item.outpassId, item);
        }
      });
    });

    // Include cached local records for blocks that haven't received a Firestore snapshot yet,
    // or overlay freshly written local updates immediately on same-tab / cross-tab sync events.
    const localItems = getLocalOutpasses();
    localItems.forEach(item => {
      if (!item || !item.outpassId) return;
      const dbName = item.blockDbName || getBlockDbName(item.hostelBlock);
      const existing = dedup.get(item.outpassId);
      if (!loadedBlocks.has(dbName)) {
        if (!existing) dedup.set(item.outpassId, item);
      } else if (overlayLocal) {
        if (
          !existing ||
          new Date(item.updatedAt || item.createdAt).getTime() >=
            new Date(existing.updatedAt || existing.createdAt).getTime()
        ) {
          dedup.set(item.outpassId, item);
        }
      }
    });

    const merged = Array.from(dedup.values()).sort(
      (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
    );

    let hasNew = false;
    if (detectNew) {
      for (const r of merged) {
        if (!knownIds.has(r.outpassId) && r.status === 'PENDING_RC') {
          hasNew = true;
        }
      }
    }
    merged.forEach(r => knownIds.add(r.outpassId));
    writeLocalArray(LOCAL_OUTPASSES_KEY, merged);
    callback(merged, hasNew);
  };

  // Emit current local cache immediately (empty when reset!)
  callback(getLocalOutpasses(), false);

  const unsubSync = onSyncEvent(['OUTPASS', 'RESET'], type => {
    if (type === 'RESET') {
      perBlock.clear();
      loadedBlocks.clear();
      knownIds.clear();
      callback([], false);
      return;
    }
    emitMerged(true, true);
  });

  const unsubs: Array<() => void> = [];
  let initialSnapshotCount = 0;

  HOSTEL_BLOCKS.forEach(block => {
    const dbName = getBlockDbName(block);
    try {
      const unsub = onSnapshot(
        query(collection(db, dbName), limit(200)),
        snap => {
          const list = snap.docs
            .map(d => d.data() as OutpassRequest)
            .filter(r => r && r.outpassId && r.studentRegNo);
          perBlock.set(dbName, list);
          loadedBlocks.add(dbName);
          initialSnapshotCount++;
          emitMerged(initialSnapshotCount > HOSTEL_BLOCKS.length, false);
        },
        err => {
          handleFirestoreError(err, OperationType.GET, dbName);
        }
      );
      unsubs.push(unsub);
    } catch (err) {
      handleFirestoreError(err, OperationType.GET, dbName);
    }
  });

  return () => {
    unsubSync();
    unsubs.forEach(u => u());
  };
}

export async function fetchOutpassesFromServer(): Promise<OutpassRequest[]> {
  return fetchAllHostelBlockOutpasses();
}

/**
 * Finds an outpass by DOMS-ID across all `hostel_<block_name>` collections.
 */
async function findOutpassById(
  domsId: string,
  hintBlockDbName?: string
): Promise<{ outpass: OutpassRequest; blockDbName: string } | null> {
  const cleanId = domsId.trim();
  const tryDbs = hintBlockDbName
    ? [hintBlockDbName, ...HOSTEL_BLOCKS.map(b => getBlockDbName(b)).filter(d => d !== hintBlockDbName)]
    : HOSTEL_BLOCKS.map(b => getBlockDbName(b));

  for (const dbName of tryDbs) {
    try {
      const snap = await getDoc(doc(db, dbName, cleanId));
      if (snap.exists()) {
        return { outpass: snap.data() as OutpassRequest, blockDbName: dbName };
      }
    } catch {
      // Try next block DB
    }
  }

  return null;
}

/**
 * RC Action: Accept or Decline an outpass in `hostel_<block_name>`,
 * activate/revoke the QR e-Outpass flag, and sync `rcApproved` to `hostel_<mess_name>`.
 */
export async function rcReviewOutpass(
  outpassId: string,
  decision: 'APPROVED' | 'REJECTED',
  remarks: string,
  parentCallVerified: boolean,
  rcUser: UserProfile,
  blockHint?: string
): Promise<{ success: boolean; error?: string }> {
  const found = await findOutpassById(outpassId, blockHint ? getBlockDbName(blockHint) : undefined);
  const existingLocal = getLocalOutpasses().find(r => r.outpassId === outpassId);
  const target = found?.outpass || existingLocal;
  const blockDbName = found?.blockDbName || (target?.blockDbName || getBlockDbName(target?.hostelBlock || rcUser.hostelBlock));

  const decidedAt = new Date().toISOString();
  const newStatus: OutpassStatus = decision === 'APPROVED' ? 'APPROVED' : 'REJECTED';
  const rcDecision = {
    decision,
    rcId: rcUser.uniqueId,
    rcName: rcUser.name,
    remarks: remarks || (decision === 'APPROVED' ? 'Approved by Resident Counsellor' : 'Declined by Resident Counsellor'),
    parentCallVerified,
    decidedAt
  };

  const patch = {
    status: newStatus,
    rcDecision,
    qrValid: decision === 'APPROVED',
    updatedAt: decidedAt
  };

  try {
    await setDoc(doc(db, blockDbName, outpassId), patch, { merge: true });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `${blockDbName}/${outpassId}`);
    return { success: false, error: 'Failed to update RC decision in hostel block database.' };
  }

  if (target) {
    const updated: OutpassRequest = { ...target, ...patch };
    saveLocalOutpass(updated);

    // Sync approval status to linked `hostel_<mess_name>` entries
    const messDbName = target.messDbName || getMessDbName(target.messName, target.hostelBlock);
    const outpassDates = generateDateRangeList(target.departureDateTime, target.returnDateTime);
    const dates = outpassDates.length > 0 ? outpassDates : [target.departureDateTime.slice(0, 10)];

    await Promise.all(
      dates.map(async date => {
        const entryId = `${date}_${normalizeId(target.studentRegNo)}`;
        const isPresent = decision === 'REJECTED' ? true : (target.messPresence === 'PRESENT');
        try {
          await setDoc(
            doc(db, messDbName, entryId),
            {
              entryId,
              domsId: outpassId,
              date,
              studentRegNo: target.studentRegNo,
              studentName: target.studentName,
              branch: target.branch || 'General',
              hostelBlock: target.hostelBlock,
              roomNumber: target.roomNumber,
              messName: target.messName || getDefaultMessForBlock(target.hostelBlock),
              messDbName,
              status: isPresent ? 'PRESENT' : 'ABSENT',
              breakfast: isPresent,
              lunch: isPresent,
              dinner: isPresent,
              rcApproved: decision === 'APPROVED',
              source: 'OUTPASS',
              updatedAt: decidedAt
            },
            { merge: true }
          );
        } catch {
          // Non-fatal mess sync warning
        }
      })
    );
  }

  broadcastSync('OUTPASS');
  broadcastSync('MESS');

  recordAuditLog({
    eventId: `LOG_RC_${outpassId}_${Date.now()}`,
    outpassId,
    action: `RC_${decision}`,
    actorRole: 'RC',
    actorName: rcUser.name,
    actorId: rcUser.uniqueId,
    timestamp: decidedAt,
    remarks: `${decision} in ${blockDbName}. QR Valid: ${decision === 'APPROVED' ? 'YES' : 'NO'}. Remarks: ${remarks}`,
    academicYear: getAcademicYear()
  }).catch(() => {});

  return { success: true };
}

/**
 * Executive Warden Endorsement (updates `hostel_<block_name>/{outpassId}`)
 */
export async function ewEndorseOutpass(
  outpassId: string,
  decision: 'APPROVED' | 'REJECTED',
  remarks: string,
  ewUser: UserProfile,
  blockHint?: string
): Promise<boolean> {
  const found = await findOutpassById(outpassId, blockHint ? getBlockDbName(blockHint) : undefined);
  const target = found?.outpass || getLocalOutpasses().find(r => r.outpassId === outpassId);
  const blockDbName = found?.blockDbName || (target?.blockDbName || getBlockDbName(target?.hostelBlock));
  const decidedAt = new Date().toISOString();

  const ewDecision = {
    decision,
    ewId: ewUser.uniqueId,
    ewName: ewUser.name,
    remarks: remarks || (decision === 'APPROVED' ? 'Endorsed by Executive Warden' : 'Declined by Executive Warden'),
    decidedAt
  };

  try {
    await setDoc(
      doc(db, blockDbName, outpassId),
      { ewDecision, updatedAt: decidedAt },
      { merge: true }
    );
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `${blockDbName}/${outpassId}`);
    return false;
  }

  if (target) {
    saveLocalOutpass({ ...target, ewDecision, updatedAt: decidedAt });
  }

  broadcastSync('OUTPASS');
  return true;
}

// =========================================================================
// DATABASE #2: hostel_<mess_name> (DAILY MESS HEADCOUNT & PRESENCE LIST)
// Shared by: Mess Supervisor Portal & RC Portal
// =========================================================================

export async function upsertMessPresenceEntry(
  entry: Omit<MessHeadcountEntry, 'entryId' | 'messDbName' | 'updatedAt'>
): Promise<{ success: boolean; entry?: MessHeadcountEntry; error?: string }> {
  const messName = entry.messName || getDefaultMessForBlock(entry.hostelBlock);
  const messDbName = getMessDbName(messName, entry.hostelBlock);
  const entryId = `${entry.date}_${normalizeId(entry.studentRegNo)}`;
  const now = new Date().toISOString();

  const fullEntry: MessHeadcountEntry = {
    ...entry,
    entryId,
    messName,
    messDbName,
    updatedAt: now
  };

  const cleanPayload = Object.fromEntries(
    Object.entries(fullEntry).filter(([, v]) => v !== undefined)
  ) as MessHeadcountEntry;

  try {
    await setDoc(doc(db, messDbName, entryId), cleanPayload, { merge: true });
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `${messDbName}/${entryId}`);
    return { success: false, error: 'Failed to save mess presence record.' };
  }

  saveLocalMessEntry(cleanPayload);
  broadcastSync('MESS');
  return { success: true, entry: cleanPayload };
}

export function subscribeToMessDatabase(
  messName: string,
  callback: (entries: MessHeadcountEntry[]) => void
): () => void {
  const messDbName = getMessDbName(messName);
  let lastSnapshot: MessHeadcountEntry[] | null = null;

  const emitLocal = () => {
    callback(getLocalMessEntries().filter(e => e.messDbName === messDbName));
  };
  emitLocal();

  const unsubSync = onSyncEvent(['MESS', 'RESET'], type => {
    if (type === 'RESET') {
      lastSnapshot = null;
      callback([]);
      return;
    }
    const local = getLocalMessEntries().filter(e => e.messDbName === messDbName);
    if (lastSnapshot === null) {
      callback(local);
      return;
    }
    const dedup = new Map<string, MessHeadcountEntry>();
    lastSnapshot.forEach(e => dedup.set(e.entryId, e));
    local.forEach(e => {
      const existing = dedup.get(e.entryId);
      if (!existing || new Date(e.updatedAt).getTime() >= new Date(existing.updatedAt).getTime()) {
        dedup.set(e.entryId, e);
      }
    });
    const merged = Array.from(dedup.values()).sort(
      (a, b) => b.date.localeCompare(a.date) || a.studentName.localeCompare(b.studentName)
    );
    callback(merged);
  });

  let unsubSnap: (() => void) | null = null;
  try {
    unsubSnap = onSnapshot(
      query(collection(db, messDbName), limit(500)),
      snap => {
        const list = snap.docs
          .map(d => d.data() as MessHeadcountEntry)
          .filter(e => e && e.date && e.studentRegNo);
        list.sort((a, b) => b.date.localeCompare(a.date) || a.studentName.localeCompare(b.studentName));
        lastSnapshot = list;
        list.forEach(saveLocalMessEntry);
        callback(list);
      },
      err => {
        handleFirestoreError(err, OperationType.GET, messDbName);
      }
    );
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, messDbName);
  }

  return () => {
    unsubSync();
    unsubSnap?.();
  };
}

export function subscribeToAllMessDatabases(
  callback: (entries: MessHeadcountEntry[]) => void
): () => void {
  const perMess = new Map<string, MessHeadcountEntry[]>();
  const loadedMesses = new Set<string>();

  const emit = (overlayLocal = false) => {
    const dedup = new Map<string, MessHeadcountEntry>();
    perMess.forEach(list => {
      list.forEach(item => dedup.set(`${item.messDbName}:${item.entryId}`, item));
    });
    getLocalMessEntries().forEach(item => {
      if (!item || !item.messDbName || !item.entryId) return;
      const key = `${item.messDbName}:${item.entryId}`;
      const existing = dedup.get(key);
      if (!loadedMesses.has(item.messDbName)) {
        if (!existing) dedup.set(key, item);
      } else if (overlayLocal) {
        if (!existing || new Date(item.updatedAt).getTime() >= new Date(existing.updatedAt).getTime()) {
          dedup.set(key, item);
        }
      }
    });
    const merged = Array.from(dedup.values()).sort(
      (a, b) => b.date.localeCompare(a.date) || a.studentName.localeCompare(b.studentName)
    );
    writeLocalArray(LOCAL_MESS_KEY, merged);
    callback(merged);
  };

  callback(getLocalMessEntries());

  const unsubSync = onSyncEvent(['MESS', 'RESET'], type => {
    if (type === 'RESET') {
      perMess.clear();
      loadedMesses.clear();
      callback([]);
      return;
    }
    emit(true);
  });

  const unsubs: Array<() => void> = [];
  HOSTEL_MESSES.forEach(mess => {
    const dbName = getMessDbName(mess);
    try {
      const unsub = onSnapshot(
        query(collection(db, dbName), limit(400)),
        snap => {
          const list = snap.docs
            .map(d => d.data() as MessHeadcountEntry)
            .filter(e => e && e.date && e.studentRegNo);
          perMess.set(dbName, list);
          loadedMesses.add(dbName);
          emit(false);
        },
        err => {
          handleFirestoreError(err, OperationType.GET, dbName);
        }
      );
      unsubs.push(unsub);
    } catch (err) {
      handleFirestoreError(err, OperationType.GET, dbName);
    }
  });

  return () => {
    unsubSync();
    unsubs.forEach(u => u());
  };
}

// =========================================================================
// DATABASE #3: log_student (GATEKEEPER TWICE-SCANNABLE QR MOVEMENT LOG)
// Exact Rule:
//   - Valid IF AND ONLY IF RC approved the outpass (`rcDecision.decision === 'APPROVED'`).
//   - 1st scan: records EXACT leaving timestamp in `log_student/{domsId}`.
//   - 2nd scan: records EXACT arriving timestamp in `log_student/{domsId}`.
//   - 3rd+ scan: REJECTED (already scanned twice).
// =========================================================================

export interface QrScanResult {
  success: boolean;
  code:
    | 'FIRST_SCAN_DEPARTURE'
    | 'SECOND_SCAN_RETURN'
    | 'NOT_FOUND'
    | 'NOT_RC_APPROVED'
    | 'QR_EXHAUSTED'
    | 'INVALID_PAYLOAD'
    | 'TOKEN_MISMATCH'
    | 'ERROR';
  message: string;
  log?: StudentLogEntry;
  outpass?: OutpassRequest;
}

export async function processQrGateScan(
  rawQrInput: string,
  gatekeeperUser: UserProfile,
  securityNote?: string
): Promise<QrScanResult> {
  const trimmed = (rawQrInput || '').trim();
  if (!trimmed) {
    return {
      success: false,
      code: 'INVALID_PAYLOAD',
      message: 'QR code payload or DOMS-ID is empty.'
    };
  }

  let domsId = trimmed;
  let tokenFromQr: string | undefined;
  let blockDbHint: string | undefined;

  if (trimmed.startsWith('{')) {
    try {
      const parsed = JSON.parse(trimmed);
      domsId = (parsed.domsId || parsed.outpassId || '').trim();
      tokenFromQr = parsed.token || parsed.verificationToken;
      blockDbHint = parsed.blockDbName || (parsed.hostelBlock ? getBlockDbName(parsed.hostelBlock) : undefined);
    } catch {
      return {
        success: false,
        code: 'INVALID_PAYLOAD',
        message: 'Could not read QR data. Please scan a valid DOMS-MIT e-Outpass QR code.'
      };
    }
  }

  if (!domsId) {
    return {
      success: false,
      code: 'INVALID_PAYLOAD',
      message: 'QR code does not contain a valid DOMS-ID.'
    };
  }

  // 1. Retrieve authoritative outpass record from `hostel_<block_name>`
  const found = await findOutpassById(domsId, blockDbHint);
  if (!found) {
    return {
      success: false,
      code: 'NOT_FOUND',
      message: `No outpass found with DOMS-ID "${domsId}" in any hostel block database.`
    };
  }

  const { outpass, blockDbName } = found;

  // Verify token if QR carried one
  if (tokenFromQr && outpass.verificationToken && tokenFromQr !== outpass.verificationToken) {
    return {
      success: false,
      code: 'TOKEN_MISMATCH',
      message: `Security Alert: Verification token mismatch for ${domsId}. Pass rejected.`,
      outpass
    };
  }

  // 2. CRITICAL RULE: QR is valid IF AND ONLY IF RC approved the outpass!
  if (!isOutpassQrApprovedByRC(outpass)) {
    const statusText =
      outpass.status === 'REJECTED'
        ? 'REJECTED by Resident Counsellor'
        : 'PENDING Resident Counsellor (RC) Approval';
    return {
      success: false,
      code: 'NOT_RC_APPROVED',
      message: `INVALID QR: ${domsId} (${outpass.studentName}) is ${statusText}. Gate scan is ONLY permitted after RC approval.`,
      outpass
    };
  }

  const nowIso = new Date().toISOString();
  const gatePost = gatekeeperUser.gateLocation || 'Main Gate (GST Road)';

  // 3. Check `log_student/{domsId}` for existing scan count
  let existingLog: StudentLogEntry | null = null;
  try {
    const logSnap = await getDoc(doc(db, STUDENT_LOG_DB_NAME, domsId));
    if (logSnap.exists()) {
      existingLog = logSnap.data() as StudentLogEntry;
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, `${STUDENT_LOG_DB_NAME}/${domsId}`);
  }

  // SCAN #1: Student Leaving Hostel
  if (!existingLog) {
    const logEntry: StudentLogEntry = {
      domsId,
      outpassId: domsId,
      blockDbName,
      hostelBlock: outpass.hostelBlock,
      studentRegNo: outpass.studentRegNo,
      studentName: outpass.studentName,
      branch: outpass.branch || 'General',
      roomNumber: outpass.roomNumber,
      verificationToken: outpass.verificationToken,
      rcApprovedAt: outpass.rcDecision?.decidedAt || outpass.updatedAt,
      rcApprovedBy: outpass.rcDecision?.rcName || 'Resident Counsellor',
      scanCount: 1,
      leavingDateTime: nowIso, // Exact 1st QR scan timestamp!
      leavingGatePost: gatePost,
      leavingGatekeeperId: gatekeeperUser.uniqueId,
      leavingGatekeeperName: gatekeeperUser.name,
      plannedLeavingDateTime: outpass.departureDateTime,
      plannedArrivingDateTime: outpass.returnDateTime,
      status: 'LEFT_HOSTEL',
      updatedAt: nowIso
    };

    const gateLogs = {
      ...outpass.gateLogs,
      departedAt: nowIso,
      departedGatekeeperId: gatekeeperUser.uniqueId,
      departedGatekeeperName: gatekeeperUser.name,
      departedGatePost: gatePost,
      securityNote: securityNote || 'Scan 1/2: Verified exit at gate'
    };

    try {
      await setDoc(doc(db, STUDENT_LOG_DB_NAME, domsId), logEntry);
      await setDoc(
        doc(db, blockDbName, domsId),
        {
          status: 'OUT_OF_CAMPUS',
          qrScanCount: 1,
          qrValid: true,
          gateLogs,
          updatedAt: nowIso
        },
        { merge: true }
      );
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, `${STUDENT_LOG_DB_NAME}/${domsId}`);
      return {
        success: false,
        code: 'ERROR',
        message: 'Failed to write departure scan to log_student database.'
      };
    }

    const updatedOutpass: OutpassRequest = {
      ...outpass,
      status: 'OUT_OF_CAMPUS',
      qrScanCount: 1,
      qrValid: true,
      gateLogs,
      updatedAt: nowIso
    };
    saveLocalStudentLog(logEntry);
    saveLocalOutpass(updatedOutpass);
    broadcastSync('LOG');
    broadcastSync('OUTPASS');

    recordAuditLog({
      eventId: `LOG_SCAN1_${domsId}_${Date.now()}`,
      outpassId: domsId,
      action: 'QR_SCAN_1_DEPARTURE',
      actorRole: 'GATEKEEPER',
      actorName: gatekeeperUser.name,
      actorId: gatekeeperUser.uniqueId,
      timestamp: nowIso,
      remarks: `1st QR Scan logged in log_student. Exact leaving time: ${nowIso}`,
      academicYear: getAcademicYear()
    }).catch(() => {});

    return {
      success: true,
      code: 'FIRST_SCAN_DEPARTURE',
      message: `SCAN 1/2 VERIFIED — EXIT LOGGED: ${outpass.studentName} (${outpass.studentRegNo}) left hostel at ${new Date(nowIso).toLocaleString('en-IN')}. 1 return scan remaining.`,
      log: logEntry,
      outpass: updatedOutpass
    };
  }

  // SCAN #2: Student Arriving Back to Hostel
  if (existingLog.scanCount === 1) {
    const isLate = new Date(nowIso).getTime() > new Date(outpass.returnDateTime).getTime();
    const updatedLog: StudentLogEntry = {
      ...existingLog,
      scanCount: 2,
      arrivingDateTime: nowIso, // Exact 2nd QR scan timestamp!
      arrivingGatePost: gatePost,
      arrivingGatekeeperId: gatekeeperUser.uniqueId,
      arrivingGatekeeperName: gatekeeperUser.name,
      isLate,
      status: 'RETURNED_HOSTEL',
      updatedAt: nowIso
    };

    const gateLogs = {
      ...outpass.gateLogs,
      returnedAt: nowIso,
      returnedGatekeeperId: gatekeeperUser.uniqueId,
      returnedGatekeeperName: gatekeeperUser.name,
      returnedGatePost: gatePost,
      isLate,
      securityNote: securityNote || (isLate ? 'Scan 2/2: Returned after planned curfew' : 'Scan 2/2: Returned on time')
    };

    try {
      await setDoc(doc(db, STUDENT_LOG_DB_NAME, domsId), updatedLog);
      await setDoc(
        doc(db, blockDbName, domsId),
        {
          status: 'RETURNED_TO_CAMPUS',
          qrScanCount: 2,
          qrValid: false, // Exhausted after 2 scans!
          gateLogs,
          updatedAt: nowIso
        },
        { merge: true }
      );
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `${STUDENT_LOG_DB_NAME}/${domsId}`);
      return {
        success: false,
        code: 'ERROR',
        message: 'Failed to update return scan in log_student database.'
      };
    }

    const updatedOutpass: OutpassRequest = {
      ...outpass,
      status: 'RETURNED_TO_CAMPUS',
      qrScanCount: 2,
      qrValid: false,
      gateLogs,
      updatedAt: nowIso
    };
    saveLocalStudentLog(updatedLog);
    saveLocalOutpass(updatedOutpass);
    broadcastSync('LOG');
    broadcastSync('OUTPASS');

    recordAuditLog({
      eventId: `LOG_SCAN2_${domsId}_${Date.now()}`,
      outpassId: domsId,
      action: 'QR_SCAN_2_RETURN',
      actorRole: 'GATEKEEPER',
      actorName: gatekeeperUser.name,
      actorId: gatekeeperUser.uniqueId,
      timestamp: nowIso,
      remarks: `2nd QR Scan logged in log_student. Exact arriving time: ${nowIso}. Late: ${isLate ? 'YES' : 'NO'}`,
      academicYear: getAcademicYear()
    }).catch(() => {});

    return {
      success: true,
      code: 'SECOND_SCAN_RETURN',
      message: `SCAN 2/2 VERIFIED — RETURN LOGGED: ${outpass.studentName} (${outpass.studentRegNo}) arrived back at ${new Date(nowIso).toLocaleString('en-IN')}. ${isLate ? '(Late Return Flagged)' : '(On Time)'} Pass is now closed.`,
      log: updatedLog,
      outpass: updatedOutpass
    };
  }

  // SCAN #3+: EXHAUSTED — Strictly rejected!
  return {
    success: false,
    code: 'QR_EXHAUSTED',
    message: `QR EXPIRED: ${domsId} (${outpass.studentName}) has already been scanned TWICE (Exit: ${new Date(existingLog.leavingDateTime).toLocaleString('en-IN')}, Return: ${existingLog.arrivingDateTime ? new Date(existingLog.arrivingDateTime).toLocaleString('en-IN') : 'Completed'}).`,
    log: existingLog,
    outpass
  };
}

/**
 * Convenience wrappers routed through `processQrGateScan` and `log_student`
 */
export async function gateLogDeparture(
  outpassId: string,
  gatekeeperUser: UserProfile,
  securityNote?: string
): Promise<boolean> {
  const res = await processQrGateScan(outpassId, gatekeeperUser, securityNote);
  return res.success;
}

export async function gateLogReturn(
  outpassId: string,
  gatekeeperUser: UserProfile,
  _expectedReturnTime?: string,
  securityNote?: string
): Promise<{ success: boolean; isLate: boolean }> {
  const res = await processQrGateScan(outpassId, gatekeeperUser, securityNote);
  return { success: res.success, isLate: Boolean(res.log?.isLate) };
}

export function subscribeToStudentLogs(
  callback: (logs: StudentLogEntry[]) => void
): () => void {
  let lastSnapshot: StudentLogEntry[] | null = null;
  callback(getLocalStudentLogs());

  const unsubSync = onSyncEvent(['LOG', 'RESET'], type => {
    if (type === 'RESET') {
      lastSnapshot = null;
      callback([]);
      return;
    }
    const local = getLocalStudentLogs();
    if (lastSnapshot === null) {
      callback(local);
      return;
    }
    const dedup = new Map<string, StudentLogEntry>();
    lastSnapshot.forEach(l => dedup.set(l.domsId, l));
    local.forEach(l => {
      const existing = dedup.get(l.domsId);
      if (!existing || new Date(l.updatedAt).getTime() >= new Date(existing.updatedAt).getTime()) {
        dedup.set(l.domsId, l);
      }
    });
    const merged = Array.from(dedup.values()).sort(
      (a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime()
    );
    callback(merged);
  });

  let unsubSnap: (() => void) | null = null;
  try {
    unsubSnap = onSnapshot(
      query(collection(db, STUDENT_LOG_DB_NAME), limit(400)),
      snap => {
        const list = snap.docs
          .map(d => d.data() as StudentLogEntry)
          .filter(l => l && l.domsId);
        list.sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime());
        lastSnapshot = list;
        writeLocalArray(LOCAL_STUDENT_LOGS_KEY, list);
        callback(list);
      },
      err => {
        handleFirestoreError(err, OperationType.GET, STUDENT_LOG_DB_NAME);
      }
    );
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, STUDENT_LOG_DB_NAME);
  }

  return () => {
    unsubSync();
    unsubSnap?.();
  };
}

// =========================================================================
// AUDIT LOGS (EMPTY INITIALLY — APPEND ONLY)
// =========================================================================
export async function recordAuditLog(entry: AuditLogEntry): Promise<void> {
  try {
    await setDoc(doc(db, 'audit_logs', entry.eventId), entry);
  } catch {
    // Non-fatal background audit write
  }
  const existing = readLocalArray<AuditLogEntry>(LOCAL_AUDIT_KEY);
  existing.unshift(entry);
  writeLocalArray(LOCAL_AUDIT_KEY, existing.slice(0, 500));
}

export async function getAuditLogs(): Promise<AuditLogEntry[]> {
  try {
    const snap = await getDocs(query(collection(db, 'audit_logs'), limit(200)));
    const logs = snap.docs.map(d => d.data() as AuditLogEntry);
    logs.sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime());
    if (logs.length > 0) return logs;
  } catch {
    // Fallback to local
  }
  return readLocalArray<AuditLogEntry>(LOCAL_AUDIT_KEY);
}

// =========================================================================
// AUDIO CHIME
// =========================================================================
export function playNotificationChime(): void {
  if (typeof window === 'undefined') return;
  try {
    const AudioContextClass =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioContextClass) return;
    const ctx = new AudioContextClass();
    const playTone = (freq: number, start: number, duration: number) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, ctx.currentTime + start);
      gain.gain.setValueAtTime(0.001, ctx.currentTime + start);
      gain.gain.exponentialRampToValueAtTime(0.15, ctx.currentTime + start + 0.04);
      gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + start + duration);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(ctx.currentTime + start);
      osc.stop(ctx.currentTime + start + duration);
    };
    playTone(587.33, 0, 0.15);
    playTone(880.0, 0.12, 0.25);
  } catch {
    // Ignore audio gesture restrictions
  }
}

// =========================================================================
// EXECUTIVE WARDEN STATISTICS (PURELY DERIVED FROM ACTUAL DB RECORDS)
// Zero hardcoded fake capacities or seeded counts!
// =========================================================================
export const BASELINE_BLOCK_CAPACITIES: Record<string, number> = HOSTEL_BLOCKS.reduce(
  (acc, b) => ({ ...acc, [b]: 0 }),
  {} as Record<string, number>
);
export const TOTAL_CAMPUS_CAPACITY = 0;

export function getEWSummaryStats(
  requests: OutpassRequest[],
  blockFilter: string = 'ALL',
  dateRange?: { start?: string; end?: string },
  registeredStudents: UserProfile[] = []
): EWDashboardSummary {
  let filtered = requests;
  if (blockFilter !== 'ALL') {
    filtered = filtered.filter(r => r.hostelBlock === blockFilter);
  }
  if (dateRange?.start) {
    const s = new Date(dateRange.start).getTime();
    filtered = filtered.filter(r => new Date(r.departureDateTime).getTime() >= s);
  }
  if (dateRange?.end) {
    const e = new Date(dateRange.end).getTime();
    filtered = filtered.filter(r => new Date(r.departureDateTime).getTime() <= e);
  }

  const nativeRequests = filtered.filter(r => isNativePlaceRequest(r));
  const nativeApprovedUnused = nativeRequests.filter(
    r => r.status === 'APPROVED' && !r.gateLogs?.departedAt
  ).length;
  const nativeCurrentlyAway = nativeRequests.filter(
    r => r.status === 'OUT_OF_CAMPUS' && Boolean(r.gateLogs?.departedAt)
  ).length;
  const nativeReturned = nativeRequests.filter(r => r.status === 'RETURNED_TO_CAMPUS').length;

  const medicalApprovedReqs = filtered.filter(r => isApprovedMedicalRequest(r));
  const medicalApprovedUnused = medicalApprovedReqs.filter(
    r => r.status === 'APPROVED' && !r.gateLogs?.departedAt
  ).length;
  const medicalCurrentlyAway = medicalApprovedReqs.filter(
    r => r.status === 'OUT_OF_CAMPUS' && Boolean(r.gateLogs?.departedAt)
  ).length;
  const medicalReturned = medicalApprovedReqs.filter(r => r.status === 'RETURNED_TO_CAMPUS').length;

  const matchingStudents =
    blockFilter !== 'ALL'
      ? registeredStudents.filter(s => s.hostelBlock === blockFilter)
      : registeredStudents;
  const totalRegistered = matchingStudents.length;

  const allVerifiedAway = filtered.filter(
    r => r.status === 'OUT_OF_CAMPUS' && Boolean(r.gateLogs?.departedAt)
  ).length;
  const allApprovedUnused = filtered.filter(
    r => r.status === 'APPROVED' && !r.gateLogs?.departedAt
  ).length;
  const currentlyPresent = Math.max(0, totalRegistered - allVerifiedAway);
  const unverifiedCount = filtered.filter(
    r => r.status === 'PENDING_RC' || (r.status === 'OUT_OF_CAMPUS' && !r.gateLogs?.departedAt)
  ).length;
  const presencePercentage =
    totalRegistered > 0
      ? Number(((currentlyPresent / totalRegistered) * 100).toFixed(1))
      : 0;

  const blockBreakdown: EWDashboardSummary['blockBreakdown'] = {};
  HOSTEL_BLOCKS.forEach(b => {
    const reg = registeredStudents.filter(s => s.hostelBlock === b).length;
    const bReqs = requests.filter(r => r.hostelBlock === b);
    const bAway = bReqs.filter(r => r.status === 'OUT_OF_CAMPUS' && Boolean(r.gateLogs?.departedAt)).length;
    const bPresent = Math.max(0, reg - bAway);
    const bAppUnused = bReqs.filter(r => r.status === 'APPROVED' && !r.gateLogs?.departedAt).length;
    const bNatAway = bReqs.filter(
      r => isNativePlaceRequest(r) && r.status === 'OUT_OF_CAMPUS' && Boolean(r.gateLogs?.departedAt)
    ).length;
    const bMedAway = bReqs.filter(
      r => isApprovedMedicalRequest(r) && r.status === 'OUT_OF_CAMPUS' && Boolean(r.gateLogs?.departedAt)
    ).length;

    blockBreakdown[b] = {
      registered: reg,
      present: bPresent,
      away: bAway,
      approvedUnused: bAppUnused,
      nativeAway: bNatAway,
      medicalAway: bMedAway
    };
  });

  return {
    nativePlace: {
      approvedUnused: nativeApprovedUnused,
      currentlyAway: nativeCurrentlyAway,
      returned: nativeReturned,
      totalApproved: nativeApprovedUnused + nativeCurrentlyAway
    },
    medicalLeave: {
      approvedUnused: medicalApprovedUnused,
      currentlyAway: medicalCurrentlyAway,
      returned: medicalReturned,
      totalApproved: medicalApprovedUnused + medicalCurrentlyAway
    },
    hostelStatus: {
      totalRegistered,
      currentlyPresent,
      currentlyAway: allVerifiedAway,
      approvedUnused: allApprovedUnused,
      unverifiedCount,
      presencePercentage,
      isEstimated: true
    },
    blockBreakdown,
    lastUpdated: new Date().toISOString()
  };
}

export function getSanitizedOperationalSanitationRecords(
  requests: OutpassRequest[],
  blockFilter: string = 'ALL'
): OperationalSanitationRecord[] {
  return requests
    .filter(r => (blockFilter === 'ALL' || r.hostelBlock === blockFilter) && isApprovedMedicalRequest(r))
    .map(r => {
      let gateStatus: OperationalSanitationRecord['gateStatus'] = 'PENDING';
      if (r.status === 'APPROVED' && !r.gateLogs?.departedAt) {
        gateStatus = 'APPROVED_NOT_DEPARTED';
      } else if (r.status === 'OUT_OF_CAMPUS') {
        gateStatus = 'CURRENTLY_AWAY';
      } else if (r.status === 'RETURNED_TO_CAMPUS') {
        gateStatus = 'RETURNED';
      }
      return {
        outpassId: r.outpassId,
        studentName: r.studentName,
        studentRegNo: r.studentRegNo,
        hostelBlock: r.hostelBlock,
        roomNumber: r.roomNumber,
        departureDateTime: r.departureDateTime,
        returnDateTime: r.returnDateTime,
        status: r.status,
        gateStatus,
        departedAt: r.gateLogs?.departedAt,
        returnedAt: r.gateLogs?.returnedAt,
        emergencyContact: r.parentPhone || r.studentPhone,
        updatedAt: r.updatedAt
      };
    });
}

// =========================================================================
// HOLIDAY PERIODS & DECLARATIONS (Synced with `hostel_<mess_name>`)
// =========================================================================
export const DEFAULT_HOLIDAY_PERIODS: HolidayPeriod[] = [];

export async function getHolidayPeriods(): Promise<HolidayPeriod[]> {
  try {
    const snap = await getDocs(collection(db, 'holiday_periods'));
    const list = snap.docs.map(d => d.data() as HolidayPeriod);
    if (list.length > 0) {
      writeLocalArray(LOCAL_HOLIDAY_PERIODS_KEY, list);
      return list;
    }
  } catch {
    // Fallback
  }
  return readLocalArray<HolidayPeriod>(LOCAL_HOLIDAY_PERIODS_KEY);
}

export async function createHolidayPeriod(period: HolidayPeriod): Promise<void> {
  try {
    await setDoc(doc(db, 'holiday_periods', period.id), period);
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `holiday_periods/${period.id}`);
  }
  const existing = readLocalArray<HolidayPeriod>(LOCAL_HOLIDAY_PERIODS_KEY).filter(
    p => p.id !== period.id
  );
  existing.unshift(period);
  writeLocalArray(LOCAL_HOLIDAY_PERIODS_KEY, existing);
}

export async function getStudentHolidayDeclaration(
  studentRegNo: string,
  periodId: string
): Promise<HolidayDeclaration | null> {
  const declarationId = `DEC_${periodId}_${normalizeId(studentRegNo)}`;
  try {
    const snap = await getDoc(doc(db, 'holiday_declarations', declarationId));
    if (snap.exists()) return snap.data() as HolidayDeclaration;
  } catch {
    // Fallback
  }
  return (
    readLocalArray<HolidayDeclaration>(LOCAL_HOLIDAY_DECLARATIONS_KEY).find(
      d => d.id === declarationId
    ) || null
  );
}

export async function submitHolidayDeclaration(
  data: {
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
  },
  actorUser: UserProfile
): Promise<{ success: boolean; declaration?: HolidayDeclaration; error?: string }> {
  const cleanReg = normalizeId(data.studentRegNo);
  const messName = data.messName || actorUser.messName || getDefaultMessForBlock(data.hostelBlock);
  const now = new Date().toISOString();
  const declarationId = `DEC_${data.periodId}_${cleanReg}`;

  const dec: HolidayDeclaration = {
    id: declarationId,
    studentId: data.studentId,
    studentRegNo: data.studentRegNo,
    studentName: data.studentName,
    hostelBlock: data.hostelBlock,
    messName,
    roomNumber: data.roomNumber,
    periodId: data.periodId,
    stayingInHostel: data.stayingInHostel,
    presenceDates: data.stayingInHostel ? [...data.presenceDates].sort() : [],
    mealsByDate: data.stayingInHostel ? data.mealsByDate : {},
    operationalNotes: data.operationalNotes || '',
    submittedAt: now,
    updatedAt: now,
    academicYear: getAcademicYear()
  };

  try {
    await setDoc(doc(db, 'holiday_declarations', declarationId), dec, { merge: true });
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `holiday_declarations/${declarationId}`);
  }

  // Also mirror daily meal status directly into `hostel_<mess_name>`
  if (data.stayingInHostel) {
    await Promise.all(
      dec.presenceDates.map(date => {
        const meals = dec.mealsByDate[date] || { breakfast: true, lunch: true, dinner: true };
        return upsertMessPresenceEntry({
          date,
          studentRegNo: dec.studentRegNo,
          studentName: dec.studentName,
          branch: actorUser.branch || 'General',
          hostelBlock: dec.hostelBlock,
          roomNumber: dec.roomNumber,
          messName,
          status: 'PRESENT',
          breakfast: meals.breakfast,
          lunch: meals.lunch,
          dinner: meals.dinner,
          source: 'HOLIDAY_DECLARATION',
          notes: dec.operationalNotes
        });
      })
    );
  }

  const local = readLocalArray<HolidayDeclaration>(LOCAL_HOLIDAY_DECLARATIONS_KEY).filter(
    d => d.id !== declarationId
  );
  local.unshift(dec);
  writeLocalArray(LOCAL_HOLIDAY_DECLARATIONS_KEY, local);
  broadcastSync('MESS');

  return { success: true, declaration: dec };
}

export async function calculateMessPlanningReport(
  periodId: string
): Promise<MessPlanningReport> {
  const periods = await getHolidayPeriods();
  const period = periods.find(p => p.id === periodId) || {
    id: periodId,
    name: 'No Period Defined',
    startDate: new Date().toISOString().slice(0, 10),
    endDate: new Date().toISOString().slice(0, 10),
    submissionDeadline: new Date().toISOString(),
    academicYear: getAcademicYear(),
    isActive: true
  };

  const students = await getAllRegisteredStudents();
  const decls: HolidayDeclaration[] = [];
  try {
    const snap = await getDocs(collection(db, 'holiday_declarations'));
    snap.docs.forEach(d => {
      const dec = d.data() as HolidayDeclaration;
      if (dec.periodId === period.id) decls.push(dec);
    });
  } catch {
    readLocalArray<HolidayDeclaration>(LOCAL_HOLIDAY_DECLARATIONS_KEY)
      .filter(d => d.periodId === period.id)
      .forEach(d => decls.push(d));
  }

  const responded = new Set(decls.map(d => normalizeId(d.studentRegNo)));
  const nonRespondents = students
    .filter(s => !responded.has(normalizeId(s.uniqueId)))
    .map(s => ({
      studentRegNo: s.uniqueId,
      studentName: s.name,
      hostelBlock: s.hostelBlock || 'Unassigned',
      roomNumber: s.roomNumber || 'N/A'
    }));

  const dates = generateDateRangeList(period.startDate, period.endDate);
  const dailyReports: MessDailyReport[] = dates.map(date => {
    let expectedOccupancy = 0;
    let breakfastCount = 0;
    let lunchCount = 0;
    let dinnerCount = 0;
    const blockBreakdown: MessDailyReport['blockBreakdown'] = {};
    HOSTEL_BLOCKS.forEach(b => {
      blockBreakdown[b] = { occupancy: 0, breakfast: 0, lunch: 0, dinner: 0 };
    });

    decls.forEach(dec => {
      if (dec.stayingInHostel && dec.presenceDates.includes(date)) {
        expectedOccupancy++;
        const meals = dec.mealsByDate[date] || { breakfast: true, lunch: true, dinner: true };
        if (meals.breakfast) breakfastCount++;
        if (meals.lunch) lunchCount++;
        if (meals.dinner) dinnerCount++;
        const b = dec.hostelBlock || HOSTEL_BLOCKS[0];
        if (!blockBreakdown[b]) {
          blockBreakdown[b] = { occupancy: 0, breakfast: 0, lunch: 0, dinner: 0 };
        }
        blockBreakdown[b].occupancy++;
        if (meals.breakfast) blockBreakdown[b].breakfast++;
        if (meals.lunch) blockBreakdown[b].lunch++;
        if (meals.dinner) blockBreakdown[b].dinner++;
      }
    });

    return { date, expectedOccupancy, breakfastCount, lunchCount, dinnerCount, blockBreakdown };
  });

  const totalSubmissions = decls.length;
  const totalRegisteredStudents = students.length;
  const submissionRate =
    totalRegisteredStudents > 0
      ? Number(((totalSubmissions / totalRegisteredStudents) * 100).toFixed(1))
      : 0;

  return {
    period,
    lastUpdated: new Date().toISOString(),
    totalRegisteredStudents,
    totalSubmissions,
    submissionRate,
    nonRespondentsCount: nonRespondents.length,
    nonRespondents,
    dailyReports,
    disclaimer:
      'Derived strictly from appended declarations and live hostel_<mess_name> records. Zero mock or pre-seeded entries.'
  };
}
