import React, { useState, useMemo } from 'react';
import {
  UserProfile,
  MessHeadcountEntry,
  MessPresenceStatus,
  HOSTEL_MESSES,
  getMessDbName,
  getDefaultMessForBlock
} from '../types';
import { upsertMessPresenceEntry, playNotificationChime } from '../firebase/dbService';
import {
  Utensils,
  Calendar,
  CheckCircle2,
  AlertCircle,
  Users,
  Download,
  Coffee,
  Sun,
  Moon,
  Search
} from 'lucide-react';

interface HolidayMessModuleProps {
  currentUser: UserProfile;
  messEntries?: MessHeadcountEntry[];
  onNavigateToEW?: () => void;
}

export const HolidayMessModule: React.FC<HolidayMessModuleProps> = ({
  currentUser,
  messEntries = []
}) => {
  const isStaff = ['MESS_STAFF', 'RC', 'EW'].includes(currentUser.role);
  const defaultMess =
    currentUser.messName || getDefaultMessForBlock(currentUser.hostelBlock) || HOSTEL_MESSES[0];

  const [selectedMess, setSelectedMess] = useState<string>(defaultMess);
  const [selectedDate, setSelectedDate] = useState<string>(new Date().toISOString().slice(0, 10));
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<'ALL' | 'PRESENT' | 'ABSENT'>('ALL');

  // Student daily mess entry state
  const [myStatus, setMyStatus] = useState<MessPresenceStatus>('PRESENT');
  const [breakfast, setBreakfast] = useState(true);
  const [lunch, setLunch] = useState(true);
  const [dinner, setDinner] = useState(true);
  const [notes, setNotes] = useState('');
  const [isSaving, setIsSaving] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const selectedMessDb = getMessDbName(selectedMess, currentUser.hostelBlock);

  const dayEntries = useMemo(() => {
    return messEntries.filter(e => {
      if (selectedMess !== 'ALL' && e.messDbName !== selectedMessDb) return false;
      if (e.date !== selectedDate) return false;
      if (statusFilter !== 'ALL' && e.status !== statusFilter) return false;
      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase();
        if (
          !e.studentName.toLowerCase().includes(q) &&
          !e.studentRegNo.toLowerCase().includes(q) &&
          !e.hostelBlock.toLowerCase().includes(q)
        ) {
          return false;
        }
      }
      return true;
    });
  }, [messEntries, selectedMess, selectedMessDb, selectedDate, statusFilter, searchQuery]);

  const allEntriesForDateAndMess = useMemo(() => {
    return messEntries.filter(e => {
      if (selectedMess !== 'ALL' && e.messDbName !== selectedMessDb) return false;
      return e.date === selectedDate;
    });
  }, [messEntries, selectedMess, selectedMessDb, selectedDate]);

  const presentCount = allEntriesForDateAndMess.filter(e => e.status === 'PRESENT').length;
  const absentCount = allEntriesForDateAndMess.filter(e => e.status === 'ABSENT').length;
  const breakfastCount = allEntriesForDateAndMess.filter(e => e.status === 'PRESENT' && e.breakfast).length;
  const lunchCount = allEntriesForDateAndMess.filter(e => e.status === 'PRESENT' && e.lunch).length;
  const dinnerCount = allEntriesForDateAndMess.filter(e => e.status === 'PRESENT' && e.dinner).length;

  const myExistingEntry = useMemo(() => {
    return messEntries.find(
      e =>
        e.date === selectedDate &&
        e.studentRegNo.toUpperCase() === currentUser.uniqueId.toUpperCase()
    );
  }, [messEntries, selectedDate, currentUser.uniqueId]);

  const handleStudentSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsSaving(true);
    setFeedback(null);
    try {
      const res = await upsertMessPresenceEntry({
        date: selectedDate,
        studentRegNo: currentUser.uniqueId,
        studentName: currentUser.name,
        branch: currentUser.branch || 'General',
        hostelBlock: currentUser.hostelBlock || 'Marutham',
        roomNumber: currentUser.roomNumber || 'N/A',
        messName: selectedMess === 'ALL' ? defaultMess : selectedMess,
        status: myStatus,
        breakfast: myStatus === 'PRESENT' ? breakfast : false,
        lunch: myStatus === 'PRESENT' ? lunch : false,
        dinner: myStatus === 'PRESENT' ? dinner : false,
        source: 'DAILY_UPDATE',
        notes: notes.trim()
      });

      if (res.success) {
        setFeedback({
          type: 'ok',
          text: `Saved to ${selectedMessDb}: Marked ${myStatus} for ${selectedDate}.`
        });
        playNotificationChime();
      } else {
        setFeedback({ type: 'err', text: res.error || 'Failed to save mess status.' });
      }
    } finally {
      setIsSaving(false);
    }
  };

  const handleExportCSV = () => {
    const header = [
      'Date',
      'Mess DB',
      'Student Name',
      'Reg No',
      'Branch',
      'Hostel Block',
      'Room',
      'Status',
      'Breakfast',
      'Lunch',
      'Dinner',
      'Source'
    ];
    const rows = dayEntries.map(e => [
      e.date,
      e.messDbName,
      `"${e.studentName}"`,
      e.studentRegNo,
      `"${e.branch}"`,
      e.hostelBlock,
      e.roomNumber,
      e.status,
      e.breakfast ? 'YES' : 'NO',
      e.lunch ? 'YES' : 'NO',
      e.dinner ? 'YES' : 'NO',
      e.domsId || e.source
    ]);
    const csv = [header.join(','), ...rows.map(r => r.join(','))].join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${selectedMess === 'ALL' ? 'all_hostel_messes' : selectedMessDb}_${selectedDate}.csv`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-6 space-y-6">
      {/* Header */}
      <div className="bg-zinc-900 border border-zinc-800 rounded-2xl p-5 sm:p-6 shadow-xl">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div className="flex items-start sm:items-center gap-3.5">
            <div className="w-12 h-12 rounded-2xl bg-amber-950/80 border border-amber-700/80 flex items-center justify-center text-amber-400 shrink-0">
              <Utensils className="w-6 h-6" />
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h1 className="text-xl sm:text-2xl font-black text-white tracking-tight">
                  Hostel Mess Headcount Database
                </h1>
                <span className="px-2.5 py-0.5 rounded-full text-xs font-mono font-bold bg-amber-950 text-amber-300 border border-amber-800">
                  DB: {selectedMess === 'ALL' ? 'hostel_mess_*' : selectedMessDb}
                </span>
              </div>
              <p className="text-xs sm:text-sm text-zinc-400 mt-0.5">
                Shared by Mess Supervisor & Resident Counsellor (RC) to minimize daily food wastage.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-zinc-950 border border-zinc-800 text-xs">
              <Utensils className="w-3.5 h-3.5 text-amber-400" />
              <select
                value={selectedMess}
                onChange={(e) => setSelectedMess(e.target.value)}
                className="bg-transparent text-white font-mono font-bold focus:outline-none cursor-pointer"
              >
                {isStaff && (
                  <option value="ALL" className="bg-zinc-900">
                    All Mess Databases
                  </option>
                )}
                {HOSTEL_MESSES.map(m => (
                  <option key={m} value={m} className="bg-zinc-900">
                    {m} ({getMessDbName(m)})
                  </option>
                ))}
              </select>
            </div>

            <div className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-zinc-950 border border-zinc-800 text-xs">
              <Calendar className="w-3.5 h-3.5 text-amber-400" />
              <input
                type="date"
                value={selectedDate}
                onChange={(e) => setSelectedDate(e.target.value)}
                className="bg-transparent text-white font-mono font-bold focus:outline-none"
              />
            </div>

            {isStaff && (
              <button
                onClick={handleExportCSV}
                className="flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl bg-amber-500 hover:bg-amber-400 text-zinc-950 font-bold text-xs cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Export CSV</span>
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Feedback Banner */}
      {feedback && (
        <div
          className={`p-3.5 rounded-xl border text-xs flex items-center gap-2 ${
            feedback.type === 'ok'
              ? 'bg-emerald-950/70 border-emerald-700 text-emerald-200'
              : 'bg-red-950/70 border-red-700 text-red-200'
          }`}
        >
          {feedback.type === 'ok' ? (
            <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
          ) : (
            <AlertCircle className="w-4 h-4 text-red-400 shrink-0" />
          )}
          <span>{feedback.text}</span>
        </div>
      )}

      {/* STUDENT VIEW: Mark Daily Mess Presence/Absence */}
      {currentUser.role === 'STUDENT' && (
        <div className="bg-zinc-900 border border-zinc-800 rounded-2xl p-6 space-y-5 shadow-xl">
          <div>
            <h2 className="text-base font-bold text-white">
              Update Your Mess Presence for {selectedDate}
            </h2>
            <p className="text-xs text-zinc-400">
              Writes directly to <span className="font-mono text-amber-300">{selectedMessDb}</span> so kitchen staff prepare exact food quantities.
            </p>
          </div>

          {myExistingEntry && (
            <div className="p-3 rounded-xl bg-zinc-950 border border-zinc-800 text-xs flex flex-wrap items-center justify-between gap-2">
              <span>
                Current recorded status for <strong>{selectedDate}</strong>:{' '}
                <strong
                  className={
                    myExistingEntry.status === 'PRESENT' ? 'text-emerald-400' : 'text-amber-400'
                  }
                >
                  {myExistingEntry.status}
                </strong>{' '}
                (Source: <span className="font-mono">{myExistingEntry.domsId || myExistingEntry.source}</span>)
              </span>
              <span className="font-mono text-zinc-400">
                Meals: {myExistingEntry.breakfast ? 'B' : '-'} / {myExistingEntry.lunch ? 'L' : '-'} /{' '}
                {myExistingEntry.dinner ? 'D' : '-'}
              </span>
            </div>
          )}

          <form onSubmit={handleStudentSubmit} className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <button
                type="button"
                onClick={() => setMyStatus('PRESENT')}
                className={`p-4 rounded-xl border text-left transition cursor-pointer ${
                  myStatus === 'PRESENT'
                    ? 'bg-emerald-950/60 border-emerald-500 ring-1 ring-emerald-500'
                    : 'bg-zinc-950 border-zinc-800 hover:border-zinc-700'
                }`}
              >
                <p className="font-bold text-sm text-white">Present at Mess</p>
                <p className="text-xs text-zinc-400 mt-1">
                  Include me in the daily meal headcount.
                </p>
              </button>
              <button
                type="button"
                onClick={() => setMyStatus('ABSENT')}
                className={`p-4 rounded-xl border text-left transition cursor-pointer ${
                  myStatus === 'ABSENT'
                    ? 'bg-amber-950/60 border-amber-500 ring-1 ring-amber-500'
                    : 'bg-zinc-950 border-zinc-800 hover:border-zinc-700'
                }`}
              >
                <p className="font-bold text-sm text-white">Absent from Mess</p>
                <p className="text-xs text-zinc-400 mt-1">
                  Exclude me from kitchen cooking count to save food.
                </p>
              </button>
            </div>

            {myStatus === 'PRESENT' && (
              <div className="flex flex-wrap gap-3">
                <label className="flex items-center gap-2 px-3 py-2 rounded-lg bg-zinc-950 border border-zinc-800 text-xs cursor-pointer">
                  <input
                    type="checkbox"
                    checked={breakfast}
                    onChange={(e) => setBreakfast(e.target.checked)}
                    className="accent-amber-500"
                  />
                  <Coffee className="w-3.5 h-3.5 text-amber-400" />
                  <span>Breakfast</span>
                </label>
                <label className="flex items-center gap-2 px-3 py-2 rounded-lg bg-zinc-950 border border-zinc-800 text-xs cursor-pointer">
                  <input
                    type="checkbox"
                    checked={lunch}
                    onChange={(e) => setLunch(e.target.checked)}
                    className="accent-amber-500"
                  />
                  <Sun className="w-3.5 h-3.5 text-orange-400" />
                  <span>Lunch</span>
                </label>
                <label className="flex items-center gap-2 px-3 py-2 rounded-lg bg-zinc-950 border border-zinc-800 text-xs cursor-pointer">
                  <input
                    type="checkbox"
                    checked={dinner}
                    onChange={(e) => setDinner(e.target.checked)}
                    className="accent-amber-500"
                  />
                  <Moon className="w-3.5 h-3.5 text-indigo-400" />
                  <span>Dinner</span>
                </label>
              </div>
            )}

            <input
              type="text"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Optional note (e.g., arriving late for lunch)"
              className="w-full px-3.5 py-2.5 rounded-xl bg-zinc-950 border border-zinc-800 text-xs text-white placeholder-zinc-500 focus:outline-none focus:border-amber-500"
            />

            <div className="flex justify-end">
              <button
                type="submit"
                disabled={isSaving}
                className="px-5 py-2.5 rounded-xl bg-amber-500 hover:bg-amber-400 disabled:opacity-50 text-zinc-950 font-black text-xs sm:text-sm cursor-pointer"
              >
                {isSaving ? 'Saving...' : `Save to ${selectedMessDb}`}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* STAFF / RC / EW VIEW: Live Daily Headcount & Student Roster */}
      {isStaff && (
        <div className="space-y-5">
          {/* Metric Cards */}
          <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
            <div className="p-4 rounded-xl bg-emerald-950/30 border border-emerald-800/60">
              <span className="text-[10px] uppercase font-mono text-emerald-300 flex items-center gap-1">
                <Users className="w-3.5 h-3.5" /> Present Headcount
              </span>
              <p className="text-3xl font-black font-mono text-emerald-400 mt-1">{presentCount}</p>
            </div>
            <div className="p-4 rounded-xl bg-amber-950/30 border border-amber-800/60">
              <span className="text-[10px] uppercase font-mono text-amber-300">Absent (Outpass/Leave)</span>
              <p className="text-3xl font-black font-mono text-amber-400 mt-1">{absentCount}</p>
            </div>
            <div className="p-4 rounded-xl bg-zinc-950 border border-zinc-800">
              <span className="text-[10px] uppercase font-mono text-zinc-400 flex items-center gap-1">
                <Coffee className="w-3.5 h-3.5 text-amber-400" /> Breakfast
              </span>
              <p className="text-3xl font-black font-mono text-white mt-1">{breakfastCount}</p>
            </div>
            <div className="p-4 rounded-xl bg-zinc-950 border border-zinc-800">
              <span className="text-[10px] uppercase font-mono text-zinc-400 flex items-center gap-1">
                <Sun className="w-3.5 h-3.5 text-orange-400" /> Lunch
              </span>
              <p className="text-3xl font-black font-mono text-white mt-1">{lunchCount}</p>
            </div>
            <div className="p-4 rounded-xl bg-zinc-950 border border-zinc-800">
              <span className="text-[10px] uppercase font-mono text-zinc-400 flex items-center gap-1">
                <Moon className="w-3.5 h-3.5 text-indigo-400" /> Dinner
              </span>
              <p className="text-3xl font-black font-mono text-white mt-1">{dinnerCount}</p>
            </div>
          </div>

          {/* Search & Status Filter */}
          <div className="bg-zinc-900 border border-zinc-800 rounded-2xl p-4 grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className="sm:col-span-2 relative">
              <Search className="w-3.5 h-3.5 text-zinc-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search student name, reg no, or hostel block..."
                className="w-full pl-8 pr-3 py-2 rounded-xl bg-zinc-950 border border-zinc-800 text-xs text-white placeholder-zinc-500 focus:outline-none focus:border-amber-500"
              />
            </div>
            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value as 'ALL' | 'PRESENT' | 'ABSENT')}
              className="px-3 py-2 rounded-xl bg-zinc-950 border border-zinc-800 text-xs text-zinc-200 focus:outline-none cursor-pointer"
            >
              <option value="ALL">All Students ({allEntriesForDateAndMess.length})</option>
              <option value="PRESENT">Present at Mess ({presentCount})</option>
              <option value="ABSENT">Absent from Mess ({absentCount})</option>
            </select>
          </div>

          {/* Roster Table */}
          <div className="bg-zinc-900 border border-zinc-800 rounded-2xl overflow-hidden shadow-xl">
            <div className="px-5 py-3.5 bg-zinc-950 border-b border-zinc-800 flex items-center justify-between">
              <h2 className="text-sm font-bold text-white">
                Students List for {selectedDate} ({selectedMess === 'ALL' ? 'All Messes' : selectedMessDb})
              </h2>
              <span className="text-xs font-mono text-zinc-400">{dayEntries.length} entry(ies)</span>
            </div>

            {dayEntries.length === 0 ? (
              <div className="p-10 text-center text-xs text-zinc-400">
                No mess records found for {selectedDate}. Entries appear automatically when students apply for outpasses or update daily mess presence.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="bg-zinc-950/90 text-zinc-400 font-mono border-b border-zinc-800">
                    <tr>
                      <th className="py-3 px-4">Student Name</th>
                      <th className="py-3 px-4">Reg No</th>
                      <th className="py-3 px-4">Branch</th>
                      <th className="py-3 px-4">Block / Room</th>
                      <th className="py-3 px-4">Mess Status</th>
                      <th className="py-3 px-4">Meals (B/L/D)</th>
                      <th className="py-3 px-4">RC Approved</th>
                      <th className="py-3 px-4">Source / DOMS-ID</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-zinc-800/60 text-zinc-200">
                    {dayEntries.map(entry => (
                      <tr key={`${entry.messDbName}_${entry.entryId}`} className="hover:bg-zinc-800/40">
                        <td className="py-3 px-4 font-bold text-white">{entry.studentName}</td>
                        <td className="py-3 px-4 font-mono text-blue-300 font-semibold">{entry.studentRegNo}</td>
                        <td className="py-3 px-4 text-zinc-300">{entry.branch}</td>
                        <td className="py-3 px-4">{entry.hostelBlock} • Rm {entry.roomNumber}</td>
                        <td className="py-3 px-4">
                          <span
                            className={`px-2 py-0.5 rounded text-[10px] font-mono font-bold ${
                              entry.status === 'PRESENT'
                                ? 'bg-emerald-950 text-emerald-300 border border-emerald-800'
                                : 'bg-amber-950 text-amber-300 border border-amber-800'
                            }`}
                          >
                            {entry.status}
                          </span>
                        </td>
                        <td className="py-3 px-4 font-mono text-[11px]">
                          {entry.breakfast ? 'B' : '-'} / {entry.lunch ? 'L' : '-'} /{' '}
                          {entry.dinner ? 'D' : '-'}
                        </td>
                        <td className="py-3 px-4 font-mono text-[11px]">
                          {entry.source === 'OUTPASS' ? (
                            entry.rcApproved ? (
                              <span className="text-emerald-400 font-bold">YES</span>
                            ) : (
                              <span className="text-amber-400">Pending</span>
                            )
                          ) : (
                            <span className="text-zinc-500">N/A</span>
                          )}
                        </td>
                        <td className="py-3 px-4 font-mono text-[11px] text-zinc-400">
                          {entry.domsId || entry.source}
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
