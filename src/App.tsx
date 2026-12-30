import React, { useState, useEffect, useCallback } from 'react';
import {
  Role,
  UserProfile,
  OutpassRequest,
  MessHeadcountEntry,
  StudentLogEntry
} from './types';
import { Navbar } from './components/Navbar';
import { WelcomeRoleSelector } from './components/WelcomeRoleSelector';
import { RoleLoginPage } from './components/RoleLoginPage';
import { RoleRegisterPage } from './components/RoleRegisterPage';
import { StudentDashboard } from './components/StudentDashboard';
import { RCDashboard } from './components/RCDashboard';
import { GatekeeperDashboard } from './components/GatekeeperDashboard';
import { EWDashboard } from './components/EWDashboard';
import { HolidayMessModule } from './components/HolidayMessModule';
import { testConnection } from './firebase/config';
import {
  ensureCleanEmptyDatabase,
  subscribeToOutpasses,
  subscribeToAllMessDatabases,
  subscribeToStudentLogs,
  subscribeToRegisteredStudents,
  fetchOutpassesFromServer,
  resetAllDatabasesToNull
} from './firebase/dbService';

const SESSION_USER_KEY = 'mit_outpass_session_user';
const SESSION_ROLE_KEY = 'mit_outpass_session_role';

export default function App() {
  // Ensure stale demo caches are purged once before reading session
  ensureCleanEmptyDatabase();

  const [currentRole, setCurrentRole] = useState<Role | null>(() => {
    return (localStorage.getItem(SESSION_ROLE_KEY) as Role) || null;
  });

  const [currentUser, setCurrentUser] = useState<UserProfile | null>(() => {
    try {
      const saved = localStorage.getItem(SESSION_USER_KEY);
      return saved ? JSON.parse(saved) : null;
    } catch {
      return null;
    }
  });

  const [authMode, setAuthMode] = useState<'login' | 'register'>('login');
  const [activeView, setActiveView] = useState<'OUTPASS' | 'HOLIDAY_MESS'>('OUTPASS');
  const [requests, setRequests] = useState<OutpassRequest[]>([]);
  const [messEntries, setMessEntries] = useState<MessHeadcountEntry[]>([]);
  const [studentLogs, setStudentLogs] = useState<StudentLogEntry[]>([]);
  const [registeredStudents, setRegisteredStudents] = useState<UserProfile[]>([]);
  const [isDarkMode, setIsDarkMode] = useState<boolean>(true);
  const [syncLatencyMs, setSyncLatencyMs] = useState<number>(0);

  const handleManualSync = useCallback(async () => {
    const start = performance.now();
    try {
      const data = await fetchOutpassesFromServer();
      const elapsed = Math.round(performance.now() - start);
      setSyncLatencyMs(Math.max(8, elapsed));
      setRequests(data);
    } catch {
      // Ignore sync warning
    }
  }, []);

  const handleResetAllDatabases = useCallback(async () => {
    const result = await resetAllDatabasesToNull();
    setRequests([]);
    setMessEntries([]);
    setStudentLogs([]);
    setRegisteredStudents([]);
    return result;
  }, []);

  useEffect(() => {
    ensureCleanEmptyDatabase();
    testConnection().catch(() => {});
  }, []);

  useEffect(() => {
    if (!currentUser) {
      return;
    }

    const unsubs: Array<() => void> = [];
    const role = currentUser.role;

    if (role === 'STUDENT' || role === 'RC' || role === 'GATEKEEPER' || role === 'EW') {
      unsubs.push(
        subscribeToOutpasses(data => {
          setRequests(data);
        })
      );
    }

    if (role === 'RC' || role === 'MESS_STAFF' || role === 'EW') {
      unsubs.push(
        subscribeToAllMessDatabases(entries => {
          setMessEntries(entries);
        })
      );
    }

    if (role === 'GATEKEEPER') {
      unsubs.push(
        subscribeToStudentLogs(logs => {
          setStudentLogs(logs);
        })
      );
    }

    if (role === 'EW') {
      unsubs.push(
        subscribeToRegisteredStudents(students => {
          setRegisteredStudents(students);
        })
      );
    }

    return () => {
      unsubs.forEach(unsub => unsub());
    };
  }, [currentUser?.id, currentUser?.role]);

  useEffect(() => {
    if (currentUser) {
      localStorage.setItem(SESSION_USER_KEY, JSON.stringify(currentUser));
      localStorage.setItem(SESSION_ROLE_KEY, currentUser.role);
    } else {
      localStorage.removeItem(SESSION_USER_KEY);
      if (!currentRole) {
        localStorage.removeItem(SESSION_ROLE_KEY);
      }
    }
  }, [currentUser, currentRole]);

  const handleSelectRoleFromWelcome = (role: Role, action: 'login' | 'register') => {
    setCurrentRole(role);
    setAuthMode(action);
    setCurrentUser(null);
    setActiveView(role === 'MESS_STAFF' ? 'HOLIDAY_MESS' : 'OUTPASS');
  };

  const handleLoginSuccess = (user: UserProfile) => {
    setCurrentUser(user);
    setCurrentRole(user.role);
    setActiveView(user.role === 'MESS_STAFF' ? 'HOLIDAY_MESS' : 'OUTPASS');
  };

  const handleRegisterSuccess = (user: UserProfile) => {
    setCurrentUser(user);
    setCurrentRole(user.role);
    setActiveView(user.role === 'MESS_STAFF' ? 'HOLIDAY_MESS' : 'OUTPASS');
  };

  const handleLogout = () => {
    setCurrentUser(null);
    setCurrentRole(null);
    setAuthMode('login');
    setActiveView('OUTPASS');
    localStorage.removeItem(SESSION_USER_KEY);
    localStorage.removeItem(SESSION_ROLE_KEY);
  };

  const handleSwitchRole = () => {
    handleLogout();
  };

  return (
    <div
      className={`min-h-screen ${
        isDarkMode ? 'bg-zinc-950 text-zinc-100' : 'bg-zinc-50 text-zinc-900'
      } flex flex-col font-sans transition-colors duration-200`}
    >
      <Navbar
        currentUser={currentUser}
        currentRole={currentRole}
        activeView={activeView}
        onSelectView={setActiveView}
        onLogout={handleLogout}
        onSwitchRole={handleSwitchRole}
        isDarkMode={isDarkMode}
        onToggleTheme={() => setIsDarkMode(prev => !prev)}
      />

      <main className="flex-1">
        {!currentRole && (
          <WelcomeRoleSelector onSelectRole={handleSelectRoleFromWelcome} />
        )}

        {currentRole && !currentUser && authMode === 'login' && (
          <RoleLoginPage
            role={currentRole}
            onLoginSuccess={handleLoginSuccess}
            onGoToRegister={() => setAuthMode('register')}
            onBackToRoles={() => setCurrentRole(null)}
          />
        )}

        {currentRole && !currentUser && authMode === 'register' && (
          <RoleRegisterPage
            role={currentRole}
            onRegisterSuccess={handleRegisterSuccess}
            onGoToLogin={() => setAuthMode('login')}
            onBackToRoles={() => setCurrentRole(null)}
          />
        )}

        {currentUser && activeView === 'HOLIDAY_MESS' && (
          <HolidayMessModule
            currentUser={currentUser}
            messEntries={messEntries}
            onNavigateToEW={() => setActiveView('OUTPASS')}
          />
        )}

        {currentUser && activeView === 'OUTPASS' && (
          <>
            {currentUser.role === 'STUDENT' && (
              <StudentDashboard currentUser={currentUser} requests={requests} />
            )}

            {currentUser.role === 'RC' && (
              <RCDashboard
                currentUser={currentUser}
                requests={requests}
                messEntries={messEntries}
                onManualSync={handleManualSync}
                syncLatencyMs={syncLatencyMs}
              />
            )}

            {currentUser.role === 'GATEKEEPER' && (
              <GatekeeperDashboard
                currentUser={currentUser}
                requests={requests}
                studentLogs={studentLogs}
              />
            )}

            {currentUser.role === 'EW' && (
              <EWDashboard
                currentUser={currentUser}
                requests={requests}
                registeredStudents={registeredStudents}
                onNavigateToHolidayMess={() => setActiveView('HOLIDAY_MESS')}
                onResetAllDatabases={handleResetAllDatabases}
              />
            )}

            {currentUser.role === 'MESS_STAFF' && (
              <HolidayMessModule
                currentUser={currentUser}
                messEntries={messEntries}
              />
            )}
          </>
        )}
      </main>

      <footer className="border-t border-zinc-800/80 py-4 px-4 sm:px-6 text-center text-xs text-zinc-400 no-print">
        <div className="max-w-7xl mx-auto flex flex-col sm:flex-row items-center justify-between gap-2">
          <p>© 2026 Madras Institute of Technology (MIT) Hostels, Anna University.</p>
          <div className="flex flex-wrap items-center justify-center gap-3 font-mono text-[11px] text-zinc-400">
            <span>hostel_&lt;block_name&gt;</span>
            <span>•</span>
            <span>hostel_&lt;mess_name&gt;</span>
            <span>•</span>
            <span>log_student</span>
          </div>
        </div>
      </footer>
    </div>
  );
}
