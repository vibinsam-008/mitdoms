import express, { Request, Response, NextFunction } from 'express';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const PORT = 3000;

app.use(express.json());

// All stores start strictly EMPTY (null/0) — append-only as users register and submit records.
interface ServerHolidayPeriod {
  id: string;
  name: string;
  startDate: string;
  endDate: string;
  submissionDeadline: string;
  academicYear: string;
  description?: string;
  isActive: boolean;
}

interface ServerDeclaration {
  id: string;
  studentId: string;
  studentRegNo: string;
  studentName: string;
  hostelBlock: string;
  roomNumber: string;
  periodId: string;
  stayingInHostel: boolean;
  presenceDates: string[];
  mealsByDate: Record<string, { breakfast: boolean; lunch: boolean; dinner: boolean }>;
  operationalNotes?: string;
  submittedAt: string;
  updatedAt: string;
  academicYear: string;
}

const HOLIDAY_PERIODS: ServerHolidayPeriod[] = [];
const DECLARATIONS_STORE = new Map<string, ServerDeclaration>();
const REGISTERED_STUDENTS: Array<{
  uniqueId: string;
  name: string;
  hostelBlock: string;
  roomNumber: string;
}> = [];

interface AuthUser {
  id: string;
  role: string;
  name: string;
}

function authMiddleware(req: Request, _res: Response, next: NextFunction) {
  const role = (req.headers['x-user-role'] as string) || '';
  const id = (req.headers['x-user-id'] as string) || '';
  const name = (req.headers['x-user-name'] as string) || '';
  (req as Request & { user?: AuthUser }).user = { id, role, name };
  next();
}

app.use(authMiddleware);

// Admin reset endpoint to clear server-side in-memory stores to null/empty
app.post('/api/admin/reset', (_req: Request, res: Response) => {
  HOLIDAY_PERIODS.length = 0;
  DECLARATIONS_STORE.clear();
  REGISTERED_STUDENTS.length = 0;
  res.json({ success: true, message: 'Server stores reset to empty.' });
});

app.get('/api/ew/summary', (req: Request, res: Response) => {
  const user = (req as Request & { user: AuthUser }).user;
  if (!['EW', 'ADMIN'].includes(user.role)) {
    return res.status(403).json({ error: 'Forbidden: Executive Warden authorization required.' });
  }

  const totalRegistered = REGISTERED_STUDENTS.length;
  res.json({
    nativePlace: { approvedUnused: 0, currentlyAway: 0, returned: 0, totalApproved: 0 },
    medicalLeave: { approvedUnused: 0, currentlyAway: 0, returned: 0, totalApproved: 0 },
    hostelStatus: {
      totalRegistered,
      currentlyPresent: totalRegistered,
      currentlyAway: 0,
      approvedUnused: 0,
      unverifiedCount: 0,
      presencePercentage: 0,
      isEstimated: true
    },
    lastUpdated: new Date().toISOString()
  });
});

app.get('/api/ew/records', (req: Request, res: Response) => {
  const user = (req as Request & { user: AuthUser }).user;
  if (!['EW', 'ADMIN'].includes(user.role)) {
    return res.status(403).json({ error: 'Forbidden: Executive Warden authorization required.' });
  }
  res.json({ records: [], count: 0 });
});

app.get('/api/holiday/periods', (_req: Request, res: Response) => {
  res.json({ periods: HOLIDAY_PERIODS });
});

app.get('/api/holiday/declarations', (req: Request, res: Response) => {
  const user = (req as Request & { user: AuthUser }).user;
  const periodId = (req.query.periodId as string) || '';
  const allInPeriod = Array.from(DECLARATIONS_STORE.values()).filter(
    d => !periodId || d.periodId === periodId
  );

  if (user.role === 'STUDENT') {
    const regNoQuery = (req.query.studentRegNo as string) || user.id;
    const mine = allInPeriod.find(d => d.studentRegNo === regNoQuery);
    return res.json({ declaration: mine || null });
  }

  if (['EW', 'RC', 'MESS_STAFF', 'ADMIN'].includes(user.role)) {
    return res.json({ declarations: allInPeriod, count: allInPeriod.length });
  }

  return res.status(403).json({ error: 'Unauthorized role.' });
});

app.post('/api/holiday/declarations', (req: Request, res: Response) => {
  const body = req.body;
  if (!body.periodId || !body.studentRegNo || typeof body.stayingInHostel !== 'boolean') {
    return res.status(400).json({ error: 'Missing required declaration fields.' });
  }

  const cleanRegNo = String(body.studentRegNo).trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '');
  const declarationId = `DEC_${body.periodId}_${cleanRegNo}`;
  const now = new Date().toISOString();
  const existing = DECLARATIONS_STORE.get(declarationId);

  const declaration: ServerDeclaration = {
    id: declarationId,
    studentId: body.studentId || `USR_${cleanRegNo}`,
    studentRegNo: cleanRegNo,
    studentName: body.studentName || '',
    hostelBlock: body.hostelBlock || '',
    roomNumber: body.roomNumber || '',
    periodId: body.periodId,
    stayingInHostel: body.stayingInHostel,
    presenceDates: body.stayingInHostel ? (body.presenceDates || []).sort() : [],
    mealsByDate: body.stayingInHostel ? (body.mealsByDate || {}) : {},
    operationalNotes: String(body.operationalNotes || '').slice(0, 300),
    submittedAt: existing?.submittedAt || now,
    updatedAt: now,
    academicYear: body.academicYear || `${new Date().getFullYear()}-${new Date().getFullYear() + 1}`
  };

  DECLARATIONS_STORE.set(declarationId, declaration);
  res.json({ success: true, declaration, isUpdate: Boolean(existing) });
});

app.get('/api/mess/reports', (req: Request, res: Response) => {
  const user = (req as Request & { user: AuthUser }).user;
  if (!['EW', 'MESS_STAFF', 'RC', 'ADMIN'].includes(user.role)) {
    return res.status(403).json({ error: 'Forbidden: Authorized mess staff or warden only.' });
  }

  const periodId = (req.query.periodId as string) || '';
  const period = HOLIDAY_PERIODS.find(p => p.id === periodId) || null;
  const declarations = Array.from(DECLARATIONS_STORE.values()).filter(
    d => !periodId || d.periodId === periodId
  );

  res.json({
    period,
    lastUpdated: new Date().toISOString(),
    totalRegisteredStudents: REGISTERED_STUDENTS.length,
    totalSubmissions: declarations.length,
    submissionRate: 0,
    nonRespondentsCount: 0,
    nonRespondents: [],
    dailyReports: [],
    disclaimer: 'Database starts empty. All records are appended strictly as users submit them.'
  });
});

async function startServer() {
  const isProd = process.env.NODE_ENV === 'production';

  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa'
    });
    app.use(vite.middlewares);
  } else {
    app.use(express.static(path.resolve(__dirname, 'dist')));
    app.get('*', (_req, res) => {
      res.sendFile(path.resolve(__dirname, 'dist', 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`DOMS-MIT Server running at http://localhost:${PORT}`);
  });
}

startServer();
