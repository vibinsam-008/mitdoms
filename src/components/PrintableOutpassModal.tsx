import React, { useEffect, useState } from 'react';
import QRCode from 'qrcode';
import {
  OutpassRequest,
  getBlockDbName,
  getMessDbName,
  isOutpassQrApprovedByRC
} from '../types';
import { X, Printer, Clock, ShieldAlert, CheckCircle2, QrCode } from 'lucide-react';

interface PrintableOutpassModalProps {
  outpass: OutpassRequest;
  onClose: () => void;
}

export const PrintableOutpassModal: React.FC<PrintableOutpassModalProps> = ({ outpass, onClose }) => {
  const [qrDataUrl, setQrDataUrl] = useState<string>('');
  const domsId = outpass.domsId || outpass.outpassId;
  const blockDbName = outpass.blockDbName || getBlockDbName(outpass.hostelBlock);
  const messDbName = outpass.messDbName || getMessDbName(outpass.messName, outpass.hostelBlock);
  const isRcApproved = isOutpassQrApprovedByRC(outpass);
  const scanCount = outpass.qrScanCount ?? (outpass.gateLogs?.returnedAt ? 2 : outpass.gateLogs?.departedAt ? 1 : 0);

  useEffect(() => {
    const payload = JSON.stringify({
      domsId,
      outpassId: domsId,
      blockDbName,
      hostelBlock: outpass.hostelBlock,
      studentRegNo: outpass.studentRegNo,
      studentName: outpass.studentName,
      branch: outpass.branch,
      token: outpass.verificationToken,
      rcApproved: isRcApproved
    });

    QRCode.toDataURL(payload, {
      width: 240,
      margin: 1,
      color: {
        dark: isRcApproved ? '#000000' : '#71717a',
        light: '#ffffff'
      }
    })
      .then(url => setQrDataUrl(url))
      .catch(err => console.error('QR code generation failed', err));
  }, [outpass, domsId, blockDbName, isRcApproved]);

  const formatDate = (iso?: string) => {
    if (!iso) return '—';
    try {
      return new Date(iso).toLocaleString('en-IN', {
        day: '2-digit',
        month: 'short',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit'
      });
    } catch {
      return iso;
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-3 sm:p-6 overflow-y-auto">
      <div className="relative w-full max-w-2xl bg-zinc-900 border border-zinc-800 rounded-2xl shadow-2xl overflow-hidden my-auto">
        <div className="flex items-center justify-between px-6 py-4 border-b border-zinc-800 bg-zinc-950 no-print">
          <div className="flex items-center gap-2">
            <span className="font-mono text-xs font-semibold px-2 py-0.5 rounded bg-zinc-800 text-zinc-200">
              {domsId}
            </span>
            <span className="text-xs text-zinc-400">Twice-Scannable Digital e-Outpass</span>
          </div>
          <div className="flex items-center gap-2">
            <button
              onClick={() => window.print()}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-zinc-100 hover:bg-white text-zinc-950 font-semibold text-xs transition-colors cursor-pointer"
            >
              <Printer className="w-3.5 h-3.5" />
              <span>Print / PDF</span>
            </button>
            <button
              onClick={onClose}
              className="p-1.5 rounded-lg text-zinc-400 hover:text-zinc-100 hover:bg-zinc-800 transition-colors cursor-pointer"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        <div id="printable-outpass-pass" className="p-6 sm:p-8 bg-white text-zinc-900">
          <div className="border-b-2 border-zinc-900 pb-4 text-center">
            <div className="flex items-center justify-between mb-2">
              <div className="text-left font-mono text-[11px] font-bold text-zinc-700">
                <p>ANNA UNIVERSITY</p>
                <p>MIT CAMPUS HOSTELS</p>
              </div>
              <div className="w-12 h-12 rounded-full border-2 border-zinc-900 flex items-center justify-center font-bold text-xs font-mono">
                MIT
              </div>
              <div className="text-right font-mono text-[11px] font-bold text-zinc-700">
                <p>ACADEMIC YEAR</p>
                <p>{outpass.academicYear}</p>
              </div>
            </div>
            <h1 className="text-xl sm:text-2xl font-black tracking-tight uppercase text-zinc-950">
              Verified Digital e-Outpass
            </h1>
            <p className="text-xs text-zinc-600 font-medium">
              DB: <span className="font-mono font-bold">{blockDbName}</span> • Mess DB:{' '}
              <span className="font-mono font-bold">{messDbName}</span>
            </p>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 my-4 p-3 bg-zinc-100 border border-zinc-300 rounded-lg">
            <div>
              <p className="text-[10px] font-mono text-zinc-500 uppercase">DOMS-ID</p>
              <p className="text-base font-mono font-bold text-zinc-950">{domsId}</p>
            </div>
            <div className="text-center">
              <p className="text-[10px] font-mono text-zinc-500 uppercase">Approval Status</p>
              <span
                className={`inline-block font-mono text-xs font-extrabold px-3 py-1 rounded-full uppercase ${
                  outpass.status === 'APPROVED'
                    ? 'bg-emerald-100 text-emerald-800 border border-emerald-400'
                    : outpass.status === 'OUT_OF_CAMPUS'
                    ? 'bg-blue-100 text-blue-800 border border-blue-400'
                    : outpass.status === 'RETURNED_TO_CAMPUS'
                    ? 'bg-zinc-200 text-zinc-800 border border-zinc-400'
                    : outpass.status === 'REJECTED'
                    ? 'bg-red-100 text-red-800 border border-red-400'
                    : 'bg-amber-100 text-amber-800 border border-amber-400'
                }`}
              >
                {outpass.status.replace(/_/g, ' ')}
              </span>
            </div>
            <div className="text-right">
              <p className="text-[10px] font-mono text-zinc-500 uppercase">QR Scan Counter</p>
              <p className="text-sm font-mono font-black text-zinc-900">{scanCount} / 2 Scans</p>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-6 my-5">
            <div className="sm:col-span-2 space-y-3">
              <div className="grid grid-cols-2 gap-3 text-xs">
                <div>
                  <span className="text-[11px] text-zinc-500 block">Student Name:</span>
                  <span className="font-bold text-zinc-950">{outpass.studentName}</span>
                </div>
                <div>
                  <span className="text-[11px] text-zinc-500 block">Register Number:</span>
                  <span className="font-mono font-bold text-zinc-950">{outpass.studentRegNo}</span>
                </div>
                <div>
                  <span className="text-[11px] text-zinc-500 block">Hostel Block & Room:</span>
                  <span className="font-semibold text-zinc-900">
                    {outpass.hostelBlock} • Rm {outpass.roomNumber}
                  </span>
                </div>
                <div>
                  <span className="text-[11px] text-zinc-500 block">Branch & Year:</span>
                  <span className="font-medium text-zinc-900">
                    {outpass.branch} ({outpass.year} Yr)
                  </span>
                </div>
                <div>
                  <span className="text-[11px] text-zinc-500 block">Mess Presence:</span>
                  <span className="font-mono font-bold text-zinc-900">
                    {outpass.messPresence || 'ABSENT'} ({outpass.messName || 'Assigned Mess'})
                  </span>
                </div>
                <div>
                  <span className="text-[11px] text-zinc-500 block">Parent Contact:</span>
                  <span className="font-mono font-semibold text-zinc-950">{outpass.parentPhone}</span>
                </div>
              </div>

              <div className="border-t border-zinc-200 pt-3 text-xs space-y-1.5">
                <div>
                  <span className="text-[11px] text-zinc-500 block">Destination:</span>
                  <span className="font-bold text-zinc-950">{outpass.destination}</span>
                </div>
                <div>
                  <span className="text-[11px] text-zinc-500 block">Purpose:</span>
                  <span className="text-zinc-800">{outpass.purpose}</span>
                </div>
              </div>
            </div>

            <div className="flex flex-col items-center justify-center p-3 bg-zinc-50 border border-zinc-300 rounded-xl text-center">
              <p className="text-[10px] font-mono text-zinc-500 uppercase mb-2 flex items-center gap-1">
                <QrCode className="w-3 h-3" /> Gate QR (Twice-Scannable)
              </p>
              {qrDataUrl ? (
                <img
                  src={qrDataUrl}
                  alt="Outpass QR"
                  className={`w-36 h-36 border border-zinc-200 p-1 bg-white rounded shadow-sm ${
                    !isRcApproved ? 'opacity-35 grayscale' : ''
                  }`}
                />
              ) : (
                <div className="w-36 h-36 bg-zinc-200 flex items-center justify-center text-xs text-zinc-500">
                  Generating QR...
                </div>
              )}

              {!isRcApproved ? (
                <div className="mt-2 px-2 py-1 rounded bg-red-100 border border-red-300 text-red-800 text-[10px] font-bold flex items-center gap-1">
                  <ShieldAlert className="w-3 h-3 shrink-0" />
                  <span>INVALID UNTIL RC APPROVES</span>
                </div>
              ) : scanCount >= 2 ? (
                <div className="mt-2 px-2 py-1 rounded bg-zinc-200 border border-zinc-400 text-zinc-800 text-[10px] font-bold">
                  COMPLETED (2/2 SCANS USED)
                </div>
              ) : (
                <div className="mt-2 px-2 py-1 rounded bg-emerald-100 border border-emerald-300 text-emerald-800 text-[10px] font-bold flex items-center gap-1">
                  <CheckCircle2 className="w-3 h-3 shrink-0" />
                  <span>{2 - scanCount} SCAN(S) REMAINING</span>
                </div>
              )}
              <p className="text-[9px] font-mono text-zinc-500 mt-1">
                Token: {outpass.verificationToken}
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 p-3 bg-zinc-50 border border-zinc-200 rounded-lg text-xs my-4">
            <div>
              <p className="text-[11px] font-mono text-zinc-500 uppercase flex items-center gap-1">
                <Clock className="w-3.5 h-3.5 text-zinc-700" />
                Planned Leaving & Arriving (Form)
              </p>
              <p className="text-xs font-mono text-zinc-800 mt-1">
                Out: <span className="font-bold">{formatDate(outpass.departureDateTime)}</span>
              </p>
              <p className="text-xs font-mono text-zinc-800">
                In: <span className="font-bold">{formatDate(outpass.returnDateTime)}</span>
              </p>
            </div>
            <div>
              <p className="text-[11px] font-mono text-zinc-500 uppercase flex items-center gap-1">
                <Clock className="w-3.5 h-3.5 text-blue-700" />
                Actual QR Scans (log_student)
              </p>
              <p className="text-xs font-mono text-zinc-800 mt-1">
                Scan 1 (Leave):{' '}
                <span className="font-bold text-blue-800">
                  {formatDate(outpass.gateLogs?.departedAt)}
                </span>
              </p>
              <p className="text-xs font-mono text-zinc-800">
                Scan 2 (Arrive):{' '}
                <span className="font-bold text-emerald-800">
                  {formatDate(outpass.gateLogs?.returnedAt)}
                </span>
              </p>
            </div>
          </div>

          <div className="border-t-2 border-zinc-800 pt-4 mt-4 grid grid-cols-3 gap-4 text-center text-xs">
            <div className="p-2 border border-zinc-200 rounded bg-zinc-50">
              <p className="font-semibold text-zinc-900">Resident Counsellor (RC)</p>
              {outpass.rcDecision ? (
                <div className="mt-1 text-[11px]">
                  <span
                    className={`font-bold block ${
                      outpass.rcDecision.decision === 'APPROVED' ? 'text-emerald-700' : 'text-red-700'
                    }`}
                  >
                    {outpass.rcDecision.decision}
                  </span>
                  <span className="text-zinc-600 text-[10px]">{outpass.rcDecision.rcName}</span>
                </div>
              ) : (
                <p className="text-zinc-400 text-[11px] mt-2 italic">Awaiting Approval</p>
              )}
            </div>
            <div className="p-2 border border-zinc-200 rounded bg-zinc-50">
              <p className="font-semibold text-zinc-900">Gate Scan 1 (Leave)</p>
              <p className="text-[10px] font-mono text-zinc-700 mt-1">
                {outpass.gateLogs?.departedAt ? formatDate(outpass.gateLogs.departedAt) : 'Not scanned'}
              </p>
            </div>
            <div className="p-2 border border-zinc-200 rounded bg-zinc-50">
              <p className="font-semibold text-zinc-900">Gate Scan 2 (Arrive)</p>
              <p className="text-[10px] font-mono text-zinc-700 mt-1">
                {outpass.gateLogs?.returnedAt ? formatDate(outpass.gateLogs.returnedAt) : 'Not scanned'}
              </p>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
