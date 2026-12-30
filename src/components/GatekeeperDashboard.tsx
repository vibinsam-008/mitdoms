import React, { useState, useRef, useEffect, useMemo } from 'react';
import jsQR from 'jsqr';
import {
  UserProfile,
  OutpassRequest,
  StudentLogEntry,
  STUDENT_LOG_DB_NAME,
  isOutpassQrApprovedByRC
} from '../types';
import { processQrGateScan, QrScanResult } from '../firebase/dbService';
import {
  KeyRound,
  QrCode,
  Camera,
  CameraOff,
  Upload,
  Search,
  CheckCircle2,
  XCircle,
  AlertTriangle,
  Clock,
  Download,
  ClipboardList,
  ShieldAlert,
  Calendar
} from 'lucide-react';

interface GatekeeperDashboardProps {
  currentUser: UserProfile;
  requests: OutpassRequest[];
  studentLogs: StudentLogEntry[];
}

export const GatekeeperDashboard: React.FC<GatekeeperDashboardProps> = ({
  currentUser,
  requests,
  studentLogs
}) => {
  const [activeTab, setActiveTab] = useState<'STUDENT_LOG' | 'QR_SCANNER'>('STUDENT_LOG');
  const [qrInput, setQrInput] = useState('');
  const [securityNote, setSecurityNote] = useState('');
  const [isScanning, setIsScanning] = useState(false);
  const [lastResult, setLastResult] = useState<QrScanResult | null>(null);
  const [isCameraActive, setIsCameraActive] = useState(false);
  const [cameraError, setCameraError] = useState<string | null>(null);

  // Filters for Student Log Dashboard
  const [searchQuery, setSearchQuery] = useState('');
  const [dateFilter, setDateFilter] = useState('');
  const [statusFilter, setStatusFilter] = useState<'ALL' | 'LEFT_HOSTEL' | 'RETURNED_HOSTEL'>('ALL');

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const rafRef = useRef<number | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const isHandlingScanRef = useRef(false);

  const stopCamera = () => {
    if (rafRef.current) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach(t => t.stop());
      streamRef.current = null;
    }
    setIsCameraActive(false);
  };

  useEffect(() => {
    return () => stopCamera();
  }, []);

  const executeScan = async (rawPayload: string) => {
    if (isHandlingScanRef.current) return;
    isHandlingScanRef.current = true;
    setIsScanning(true);
    setCameraError(null);
    try {
      const result = await processQrGateScan(rawPayload, currentUser, securityNote.trim() || undefined);
      setLastResult(result);
      setSecurityNote('');
      if (result.success) {
        setQrInput('');
      }
    } finally {
      setIsScanning(false);
      setTimeout(() => {
        isHandlingScanRef.current = false;
      }, 1500);
    }
  };

  const scanFrame = () => {
    const video = videoRef.current;
    const canvas = canvasRef.current;
    if (!video || !canvas || !streamRef.current) return;

    if (video.readyState === video.HAVE_ENOUGH_DATA) {
      canvas.width = video.videoWidth;
      canvas.height = video.videoHeight;
      const ctx = canvas.getContext('2d');
      if (ctx) {
        ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
        const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height);
        const code = jsQR(imageData.data, imageData.width, imageData.height, {
          inversionAttempts: 'dontInvert'
        });
        if (code?.data) {
          stopCamera();
          setQrInput(code.data);
          executeScan(code.data);
          return;
        }
      }
    }
    rafRef.current = requestAnimationFrame(scanFrame);
  };

  const startCamera = async () => {
    setCameraError(null);
    setLastResult(null);
    try {
      if (!navigator.mediaDevices?.getUserMedia) {
        setCameraError('Camera access is not supported in this browser. Upload a QR image or paste DOMS-ID below.');
        return;
      }
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: 'environment' }
      });
      streamRef.current = stream;
      setIsCameraActive(true);
      setTimeout(() => {
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          videoRef.current.play().catch(() => {});
          rafRef.current = requestAnimationFrame(scanFrame);
        }
      }, 100);
    } catch {
      setCameraError('Unable to access camera. You can upload a QR screenshot or type the DOMS-ID below.');
    }
  };

  const handleImageUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setCameraError(null);
    const reader = new FileReader();
    reader.onload = () => {
      const img = new Image();
      img.onload = () => {
        const canvas = document.createElement('canvas');
        canvas.width = img.width;
        canvas.height = img.height;
        const ctx = canvas.getContext('2d');
        if (!ctx) return;
        ctx.drawImage(img, 0, 0);
        const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height);
        const code = jsQR(imageData.data, imageData.width, imageData.height);
        if (code?.data) {
          setQrInput(code.data);
          executeScan(code.data);
        } else {
          setCameraError('No readable QR code found in the uploaded image.');
        }
      };
      img.src = String(reader.result);
    };
    reader.readAsDataURL(file);
    e.target.value = '';
  };

  const filteredLogs = useMemo(() => {
    return studentLogs.filter(log => {
      if (statusFilter !== 'ALL' && log.status !== statusFilter) return false;
      if (dateFilter) {
        const leaveDate = (log.leavingDateTime || '').slice(0, 10);
        const arriveDate = (log.arrivingDateTime || '').slice(0, 10);
        if (leaveDate !== dateFilter && arriveDate !== dateFilter) return false;
      }
      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase();
        if (
          !log.domsId.toLowerCase().includes(q) &&
          !log.studentName.toLowerCase().includes(q) &&
          !log.studentRegNo.toLowerCase().includes(q) &&
          !(log.branch || '').toLowerCase().includes(q)
        ) {
          return false;
        }
      }
      return true;
    });
  }, [studentLogs, statusFilter, dateFilter, searchQuery]);

  const approvedActivePasses = useMemo(
    () =>
      requests.filter(
        r => isOutpassQrApprovedByRC(r) && (r.qrScanCount ?? 0) < 2
      ),
    [requests]
  );

  const leftCount = studentLogs.filter(l => l.status === 'LEFT_HOSTEL').length;
  const returnedCount = studentLogs.filter(l => l.status === 'RETURNED_HOSTEL').length;

  const formatTimestamp = (iso?: string) => {
    if (!iso) return '— Pending Scan 2 —';
    try {
      return new Date(iso).toLocaleString('en-IN', {
        day: '2-digit',
        month: 'short',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit'
      });
    } catch {
      return iso;
    }
  };

  const handleExportCSV = () => {
    const header = [
      'DOMS-ID',
      'Name',
      'Reg no',
      'Branch',
      'Leaving Date & Time (Scan 1)',
      'Arriving Date & Time (Scan 2)',
      'Status'
    ];
    const rows = filteredLogs.map(l => [
      l.domsId,
      `"${l.studentName}"`,
      l.studentRegNo,
      `"${l.branch}"`,
      `"${l.leavingDateTime}"`,
      `"${l.arrivingDateTime || ''}"`,
      l.status
    ]);
    const csv = [header.join(','), ...rows.map(r => r.join(','))].join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `log_student_${Date.now()}.csv`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-6 space-y-6">
      {/* Header Banner */}
      <div className="bg-zinc-900 border border-zinc-800 rounded-2xl p-5 sm:p-6 shadow-xl">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div className="flex items-start sm:items-center gap-3.5">
            <div className="w-12 h-12 rounded-2xl bg-amber-950/80 border border-amber-700/80 flex items-center justify-center text-amber-400 shrink-0">
              <KeyRound className="w-6 h-6" />
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h1 className="text-xl sm:text-2xl font-black text-white tracking-tight">
                  Student Log Dashboard
                </h1>
                <span className="px-2.5 py-0.5 rounded-full text-xs font-mono font-bold bg-amber-950 text-amber-300 border border-amber-800">
                  DB: {STUDENT_LOG_DB_NAME}
                </span>
              </div>
              <p className="text-xs sm:text-sm text-zinc-400 mt-0.5">
                {currentUser.name} • {currentUser.gateLocation || 'Main Gate'} • Twice-scannable QR valid ONLY after RC approval
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              onClick={() => setActiveTab('QR_SCANNER')}
              className={`flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-bold transition cursor-pointer ${
                activeTab === 'QR_SCANNER'
                  ? 'bg-amber-500 text-zinc-950 shadow'
                  : 'bg-zinc-800 text-zinc-200 hover:bg-zinc-700'
              }`}
            >
              <QrCode className="w-4 h-4" />
              <span>Scan e-Outpass QR</span>
            </button>
            <button
              onClick={() => setActiveTab('STUDENT_LOG')}
              className={`flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-bold transition cursor-pointer ${
                activeTab === 'STUDENT_LOG'
                  ? 'bg-white text-zinc-950 shadow'
                  : 'bg-zinc-800 text-zinc-200 hover:bg-zinc-700'
              }`}
            >
              <ClipboardList className="w-4 h-4" />
              <span>Student Log Table ({studentLogs.length})</span>
            </button>
            <button
              onClick={handleExportCSV}
              className="flex items-center gap-1.5 px-3 py-2 rounded-xl bg-zinc-950 hover:bg-zinc-800 border border-zinc-700 text-xs font-bold text-zinc-200 cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              <span>CSV</span>
            </button>
          </div>
        </div>

        {/* Summary Counters */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 mt-5 pt-4 border-t border-zinc-800">
          <div className="p-3 rounded-xl bg-zinc-950 border border-zinc-800">
            <span className="text-[10px] uppercase font-mono text-zinc-400 block">Total QR Logs</span>
            <span className="text-2xl font-black font-mono text-white">{studentLogs.length}</span>
          </div>
          <div className="p-3 rounded-xl bg-blue-950/30 border border-blue-900/60">
            <span className="text-[10px] uppercase font-mono text-blue-300 block">Currently Out (Scan 1/2)</span>
            <span className="text-2xl font-black font-mono text-blue-400">{leftCount}</span>
          </div>
          <div className="p-3 rounded-xl bg-emerald-950/30 border border-emerald-900/60">
            <span className="text-[10px] uppercase font-mono text-emerald-300 block">Returned (Scan 2/2)</span>
            <span className="text-2xl font-black font-mono text-emerald-400">{returnedCount}</span>
          </div>
          <div className="p-3 rounded-xl bg-amber-950/30 border border-amber-900/60">
            <span className="text-[10px] uppercase font-mono text-amber-300 block">RC-Approved Active QR</span>
            <span className="text-2xl font-black font-mono text-amber-400">{approvedActivePasses.length}</span>
          </div>
        </div>
      </div>

      {/* Verification Banner */}
      {lastResult && (
        <div
          className={`p-4 rounded-2xl border flex items-start gap-3 shadow-lg ${
            lastResult.success
              ? 'bg-emerald-950/70 border-emerald-600 text-emerald-100'
              : 'bg-red-950/70 border-red-600 text-red-100'
          }`}
        >
          {lastResult.success ? (
            <CheckCircle2 className="w-6 h-6 text-emerald-400 shrink-0 mt-0.5" />
          ) : (
            <ShieldAlert className="w-6 h-6 text-red-400 shrink-0 mt-0.5" />
          )}
          <div className="flex-1 text-xs sm:text-sm">
            <p className="font-bold">{lastResult.code.replace(/_/g, ' ')}</p>
            <p className="mt-0.5 text-zinc-200">{lastResult.message}</p>
          </div>
          <button
            onClick={() => setLastResult(null)}
            className="text-xs font-mono text-zinc-300 hover:text-white cursor-pointer"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* QR SCANNER PANEL (Always accessible in QR_SCANNER tab) */}
      {activeTab === 'QR_SCANNER' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <div className="bg-zinc-900 border border-zinc-800 rounded-2xl p-5 space-y-4">
            <div>
              <h2 className="text-base font-bold text-white flex items-center gap-2">
                <Camera className="w-5 h-5 text-amber-400" />
                <span>Live QR Code Scanner (Twice-Scannable)</span>
              </h2>
              <p className="text-xs text-zinc-400 mt-1">
                1st Scan logs exact <strong className="text-blue-300">Leaving Time</strong>. 2nd Scan logs exact{' '}
                <strong className="text-emerald-300">Arriving Time</strong>. 3rd scan is rejected.
              </p>
            </div>

            {cameraError && (
              <div className="p-3 rounded-lg bg-amber-950/60 border border-amber-800 text-amber-200 text-xs flex items-center gap-2">
                <AlertTriangle className="w-4 h-4 shrink-0" />
                <span>{cameraError}</span>
              </div>
            )}

            <div className="relative rounded-xl bg-zinc-950 border border-zinc-800 overflow-hidden aspect-video flex items-center justify-center">
              {isCameraActive ? (
                <video ref={videoRef} className="w-full h-full object-cover" playsInline muted />
              ) : (
                <div className="text-center p-6">
                  <QrCode className="w-12 h-12 text-zinc-600 mx-auto mb-2" />
                  <p className="text-xs text-zinc-400">
                    Camera preview inactive. Start camera or upload QR code image.
                  </p>
                </div>
              )}
              <canvas ref={canvasRef} className="hidden" />
            </div>

            <div className="flex flex-wrap gap-2">
              {!isCameraActive ? (
                <button
                  onClick={startCamera}
                  className="flex-1 flex items-center justify-center gap-2 py-2.5 px-4 rounded-xl bg-amber-500 hover:bg-amber-400 text-zinc-950 font-bold text-xs cursor-pointer"
                >
                  <Camera className="w-4 h-4" />
                  <span>Start Camera Scan</span>
                </button>
              ) : (
                <button
                  onClick={stopCamera}
                  className="flex-1 flex items-center justify-center gap-2 py-2.5 px-4 rounded-xl bg-red-600 hover:bg-red-500 text-white font-bold text-xs cursor-pointer"
                >
                  <CameraOff className="w-4 h-4" />
                  <span>Stop Camera</span>
                </button>
              )}

              <button
                onClick={() => fileInputRef.current?.click()}
                className="flex items-center justify-center gap-2 py-2.5 px-4 rounded-xl bg-zinc-800 hover:bg-zinc-700 text-zinc-100 font-bold text-xs border border-zinc-700 cursor-pointer"
              >
                <Upload className="w-4 h-4" />
                <span>Upload QR Image</span>
              </button>
              <input
                ref={fileInputRef}
                type="file"
                accept="image/*"
                onChange={handleImageUpload}
                className="hidden"
              />
            </div>

            <div className="pt-4 border-t border-zinc-800 space-y-3">
              <label className="text-xs font-bold text-zinc-200 block">
                Manual DOMS-ID or QR Payload Entry
              </label>
              <input
                type="text"
                value={qrInput}
                onChange={(e) => setQrInput(e.target.value)}
                placeholder="Paste QR JSON payload or enter DOMS-ID (e.g., DOMS-2026-1234)"
                className="w-full px-3.5 py-2.5 rounded-xl bg-zinc-950 border border-zinc-800 text-xs sm:text-sm font-mono text-white placeholder-zinc-500 focus:outline-none focus:border-amber-500"
              />
              <input
                type="text"
                value={securityNote}
                onChange={(e) => setSecurityNote(e.target.value)}
                placeholder="Optional gate security remark"
                className="w-full px-3.5 py-2 rounded-xl bg-zinc-950 border border-zinc-800 text-xs text-zinc-200 placeholder-zinc-500 focus:outline-none"
              />
              <button
                disabled={isScanning || !qrInput.trim()}
                onClick={() => executeScan(qrInput)}
                className="w-full py-2.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 disabled:bg-zinc-800 disabled:text-zinc-500 text-zinc-950 font-black text-xs sm:text-sm cursor-pointer transition"
              >
                {isScanning ? 'Validating against hostel_<block_name> & RC Approval...' : 'Verify QR & Record Timestamp in log_student'}
              </button>
            </div>
          </div>

          {/* Right Panel: Quick queue of RC-Approved Passes */}
          <div className="bg-zinc-900 border border-zinc-800 rounded-2xl p-5 space-y-4">
            <div>
              <h2 className="text-base font-bold text-white flex items-center gap-2">
                <CheckCircle2 className="w-5 h-5 text-emerald-400" />
                <span>RC-Approved Active e-Outpasses ({approvedActivePasses.length})</span>
              </h2>
              <p className="text-xs text-zinc-400 mt-1">
                Only outpasses approved by the Resident Counsellor (RC) with fewer than 2 scans appear as valid.
              </p>
            </div>

            {approvedActivePasses.length === 0 ? (
              <div className="p-8 text-center rounded-xl bg-zinc-950 border border-zinc-800 text-xs text-zinc-400">
                No active RC-approved e-Outpasses waiting for gate scan.
              </div>
            ) : (
              <div className="space-y-2.5 max-h-[420px] overflow-y-auto pr-1">
                {approvedActivePasses.map(r => {
                  const count = r.qrScanCount ?? 0;
                  return (
                    <div
                      key={r.outpassId}
                      className="p-3.5 rounded-xl bg-zinc-950 border border-zinc-800 flex items-center justify-between gap-3"
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <span className="font-mono text-xs font-bold text-amber-300">{r.outpassId}</span>
                          <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-zinc-800 text-zinc-300">
                            Scan {count}/2
                          </span>
                        </div>
                        <p className="text-xs font-bold text-white truncate mt-0.5">
                          {r.studentName} ({r.studentRegNo})
                        </p>
                        <p className="text-[11px] text-zinc-400 truncate">
                          {r.hostelBlock} • {r.branch}
                        </p>
                      </div>
                      <button
                        disabled={isScanning}
                        onClick={() => executeScan(r.outpassId)}
                        className={`shrink-0 px-3 py-1.5 rounded-lg text-xs font-bold cursor-pointer ${
                          count === 0
                            ? 'bg-blue-500 hover:bg-blue-400 text-zinc-950'
                            : 'bg-emerald-500 hover:bg-emerald-400 text-zinc-950'
                        }`}
                      >
                        {count === 0 ? 'Scan 1: Exit' : 'Scan 2: Return'}
                      </button>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}

      {/* STUDENT LOG DASHBOARD TABLE (Exact columns per Diagram 2) */}
      {activeTab === 'STUDENT_LOG' && (
        <div className="space-y-4">
          {/* Filter Bar */}
          <div className="bg-zinc-900 border border-zinc-800 rounded-2xl p-4 grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-zinc-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search DOMS-ID, Name, Reg No, Branch..."
                className="w-full pl-8 pr-3 py-2 rounded-xl bg-zinc-950 border border-zinc-800 text-xs text-white placeholder-zinc-500 focus:outline-none focus:border-amber-500"
              />
            </div>
            <div className="relative flex items-center gap-2">
              <Calendar className="w-3.5 h-3.5 text-zinc-400 absolute left-3 pointer-events-none" />
              <input
                type="date"
                value={dateFilter}
                onChange={(e) => setDateFilter(e.target.value)}
                className="w-full pl-8 pr-3 py-2 rounded-xl bg-zinc-950 border border-zinc-800 text-xs text-zinc-200 focus:outline-none focus:border-amber-500"
              />
            </div>
            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value as 'ALL' | 'LEFT_HOSTEL' | 'RETURNED_HOSTEL')}
              className="px-3 py-2 rounded-xl bg-zinc-950 border border-zinc-800 text-xs text-zinc-200 focus:outline-none focus:border-amber-500 cursor-pointer"
            >
              <option value="ALL">All Scan Statuses</option>
              <option value="LEFT_HOSTEL">Left Hostel (Scan 1/2)</option>
              <option value="RETURNED_HOSTEL">Returned to Hostel (Scan 2/2)</option>
            </select>
          </div>

          <div className="bg-zinc-900 border border-zinc-800 rounded-2xl overflow-hidden shadow-xl">
            <div className="px-5 py-3.5 bg-zinc-950 border-b border-zinc-800 flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-sm font-bold text-white flex items-center gap-2">
                  <Clock className="w-4 h-4 text-amber-400" />
                  <span>Student Log Dashboard — Exact QR Scan Timestamps</span>
                </h2>
                <p className="text-[11px] text-zinc-400">
                  Values shown below are the exact timestamps of the 1st QR scan (leaving) and 2nd QR scan (arriving) stored in <span className="font-mono text-amber-300">log_student</span>.
                </p>
              </div>
              <span className="text-xs font-mono text-zinc-400">
                {filteredLogs.length} record(s)
              </span>
            </div>

            {filteredLogs.length === 0 ? (
              <div className="p-10 text-center">
                <ClipboardList className="w-10 h-10 text-zinc-600 mx-auto mb-2" />
                <p className="text-sm font-semibold text-zinc-300">log_student database is empty</p>
                <p className="text-xs text-zinc-500 mt-1">
                  Scan an RC-approved student e-Outpass QR code to append leaving and arriving timestamps.
                </p>
                <button
                  onClick={() => setActiveTab('QR_SCANNER')}
                  className="mt-4 inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-amber-500 hover:bg-amber-400 text-zinc-950 font-bold text-xs cursor-pointer"
                >
                  <QrCode className="w-3.5 h-3.5" />
                  <span>Open QR Scanner</span>
                </button>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="bg-zinc-950/90 text-zinc-400 font-mono border-b border-zinc-800">
                    <tr>
                      <th className="py-3 px-4">DOMS-ID</th>
                      <th className="py-3 px-4">Name</th>
                      <th className="py-3 px-4">Reg no</th>
                      <th className="py-3 px-4">Branch</th>
                      <th className="py-3 px-4">Leaving Date & Time (Scan 1)</th>
                      <th className="py-3 px-4">Arriving Date & Time (Scan 2)</th>
                      <th className="py-3 px-4">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-zinc-800/60 text-zinc-200">
                    {filteredLogs.map(log => (
                      <tr key={log.domsId} className="hover:bg-zinc-800/40">
                        <td className="py-3 px-4 font-mono font-bold text-amber-300">{log.domsId}</td>
                        <td className="py-3 px-4 font-bold text-white">{log.studentName}</td>
                        <td className="py-3 px-4 font-mono text-blue-300 font-semibold">{log.studentRegNo}</td>
                        <td className="py-3 px-4 text-zinc-300">{log.branch}</td>
                        <td className="py-3 px-4 font-mono text-[11px] text-blue-200">
                          {formatTimestamp(log.leavingDateTime)}
                        </td>
                        <td className="py-3 px-4 font-mono text-[11px] text-emerald-200">
                          {formatTimestamp(log.arrivingDateTime)}
                        </td>
                        <td className="py-3 px-4">
                          {log.status === 'RETURNED_HOSTEL' ? (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-mono font-bold bg-emerald-950 text-emerald-300 border border-emerald-800">
                              <CheckCircle2 className="w-3 h-3" /> Returned (2/2)
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-mono font-bold bg-blue-950 text-blue-300 border border-blue-800">
                              <XCircle className="w-3 h-3" /> Out (1/2)
                            </span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
