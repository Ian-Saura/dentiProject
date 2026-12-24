import React from 'react';
import { BrowserRouter as Router, Routes, Route, Navigate, useLocation } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from 'react-query';
import { Toaster } from 'react-hot-toast';
import { GoogleOAuthProvider } from '@react-oauth/google';
import { AuthProvider, useAuth } from '@/contexts/AuthContext';
import { AppModeProvider, useAppMode } from '@/contexts/AppModeContext';

// Components
import OnboardingWrapper from '@/components/OnboardingWrapper';
import ImpersonationBanner from '@/components/ImpersonationBanner';
import HelpButton from '@/components/HelpButton';
import ConfirmDialogHost from '@/components/ConfirmDialog';

// Pages
import LandingPage from '@/pages/LandingPage';
import FAQPage from '@/pages/FAQPage';
import LoginPage from '@/pages/LoginPage';
import RegisterPage from '@/pages/RegisterPage';
import AdminPage from '@/pages/AdminPage';
import DashboardPage from '@/pages/DashboardPage';
import ConsultasPage from '@/pages/ConsultasPage';
import PacientesPage from '@/pages/PacientesPage';
import PatientDashboardPage from '@/pages/PatientDashboardPage';
import CalculadoraPage from '@/pages/CalculadoraPage';
import ConfiguracionPage from '@/pages/ConfiguracionPage';
import ImportPage from '@/pages/ImportPage';
import FinancialReportsPage from '@/pages/FinancialReportsPage';
import TrialExpiredPage from '@/pages/TrialExpiredPage';
import AccountSuspendedPage from '@/pages/AccountSuspendedPage';
import TurnosPage from '@/pages/TurnosPage';
import ReservarTurnoPage from '@/pages/ReservarTurnoPage';
import OperationalDashboard from '@/pages/OperationalDashboard';
import TerminosPage from '@/pages/TerminosPage';
import PrivacidadPage from '@/pages/PrivacidadPage';
import ProfilePage from '@/pages/ProfilePage';
import ForgotPasswordPage from '@/pages/ForgotPasswordPage';
import ResetPasswordPage from '@/pages/ResetPasswordPage';
import SubscriptionPage from '@/pages/SubscriptionPage';

// Google OAuth Client ID
const GOOGLE_CLIENT_ID = '814453800673-39hb3apvtc1d5bdo68k9cq83isn75n2j.apps.googleusercontent.com';

// Components
import AnalyticalLayout from '@/components/AnalyticalLayout';
import OperationalLayout from '@/components/OperationalLayout';
import LoadingSpinner from '@/components/LoadingSpinner';

// Create a client
const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      retry: 1,
      refetchOnWindowFocus: false,
    },
  },
});

// Protected Route Component
const ProtectedRoute: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { isAuthenticated, isLoading, user } = useAuth();
  const location = useLocation();

  if (isLoading) {
    return <LoadingSpinner />;
  }

  if (!isAuthenticated) {
    return <Navigate to="/login" replace />;
  }

  // Check if user is inactive and not already on account-suspended page
  if (user && !user.activo && location.pathname !== '/account-suspended') {
    return <Navigate to="/account-suspended" replace />;
  }

  return (
    <OnboardingWrapper>
      {children}
    </OnboardingWrapper>
  );
};

// Mode Router Component
const ModeRouter: React.FC = () => {
  const { mode } = useAppMode();
  const { isAuthenticated } = useAuth();

  // Redirect based on mode when accessing root
  if (isAuthenticated) {
    if (mode === 'operational') {
      return <Navigate to="/operational/turnos" replace />;
    } else {
      return <Navigate to="/analytical/dashboard" replace />;
    }
  }

  // If not authenticated, this shouldn't be called (handled by routes)
  return <Navigate to="/" replace />;
};

// App Routes Component
const AppRoutes: React.FC = () => {
  const { isAuthenticated } = useAuth();

  return (
    <Routes>
      <Route 
        path="/" 
        element={isAuthenticated ? <ModeRouter /> : <LandingPage />} 
      />
      <Route 
        path="/landing" 
        element={isAuthenticated ? <ModeRouter /> : <LandingPage />} 
      />
      <Route 
        path="/faq" 
        element={<FAQPage />} 
      />
      <Route 
        path="/faqs" 
        element={
          <ProtectedRoute>
            <AnalyticalLayout>
              <FAQPage />
            </AnalyticalLayout>
          </ProtectedRoute>
        } 
      />
      <Route 
        path="/subscription" 
        element={
          <ProtectedRoute>
            <AnalyticalLayout>
              <SubscriptionPage />
            </AnalyticalLayout>
          </ProtectedRoute>
        } 
      />
      <Route 
        path="/login" 
        element={isAuthenticated ? <ModeRouter /> : <LoginPage />} 
      />
      <Route 
        path="/register" 
        element={isAuthenticated ? <ModeRouter /> : <RegisterPage />} 
      />
      <Route 
        path="/terminos" 
        element={<TerminosPage />} 
      />
      <Route 
        path="/privacidad" 
        element={<PrivacidadPage />} 
      />
      <Route 
        path="/trial-expired" 
        element={
          <ProtectedRoute>
            <TrialExpiredPage />
          </ProtectedRoute>
        } 
      />
      
      <Route 
        path="/account-suspended" 
        element={
          <ProtectedRoute>
            <AccountSuspendedPage />
          </ProtectedRoute>
        } 
      />

      <Route 
        path="/profile" 
        element={
          <ProtectedRoute>
            <ProfilePage />
          </ProtectedRoute>
        } 
      />
      
      <Route 
        path="/forgot-password" 
        element={<ForgotPasswordPage />} 
      />
      
      <Route 
        path="/reset-password" 
        element={<ResetPasswordPage />} 
      />

      {/* Root redirect based on mode */}
      <Route path="/" element={<ProtectedRoute><ModeRouter /></ProtectedRoute>} />

      {/* Analytical Mode Routes */}
      <Route
        path="/analytical/dashboard"
        element={
          <ProtectedRoute>
            <AnalyticalLayout>
              <DashboardPage />
            </AnalyticalLayout>
          </ProtectedRoute>
        }
      />
      <Route
        path="/analytical/admin"
        element={
          <ProtectedRoute>
            <AnalyticalLayout>
              <AdminPage />
            </AnalyticalLayout>
          </ProtectedRoute>
        }
      />
      <Route
        path="/analytical/prestaciones"
        element={
          <ProtectedRoute>
            <AnalyticalLayout>
              <ConsultasPage />
            </AnalyticalLayout>
          </ProtectedRoute>
        }
      />
      <Route
        path="/analytical/pacientes"
        element={
          <ProtectedRoute>
            <AnalyticalLayout>
              <PacientesPage />
            </AnalyticalLayout>
          </ProtectedRoute>
        }
      />
      <Route
        path="/analytical/pacientes/:patientId/dashboard"
        element={
          <ProtectedRoute>
            <AnalyticalLayout>
              <PatientDashboardPage />
            </AnalyticalLayout>
          </ProtectedRoute>
        }
      />
      <Route
        path="/analytical/calculadora"
        element={
          <ProtectedRoute>
            <AnalyticalLayout>
              <CalculadoraPage />
            </AnalyticalLayout>
          </ProtectedRoute>
        }
      />
      <Route
        path="/analytical/configuracion"
        element={
          <ProtectedRoute>
            <AnalyticalLayout>
              <ConfiguracionPage />
            </AnalyticalLayout>
          </ProtectedRoute>
        }
      />
      <Route
        path="/analytical/import"
        element={
          <ProtectedRoute>
            <AnalyticalLayout>
              <ImportPage />
            </AnalyticalLayout>
          </ProtectedRoute>
        }
      />
      <Route
        path="/analytical/reportes"
        element={
          <ProtectedRoute>
            <AnalyticalLayout>
              <FinancialReportsPage />
            </AnalyticalLayout>
          </ProtectedRoute>
        }
      />
      <Route
        path="/analytical/turnos"
        element={
          <ProtectedRoute>
            <AnalyticalLayout>
              <TurnosPage />
            </AnalyticalLayout>
          </ProtectedRoute>
        }
      />

      {/* Operational Mode Routes */}
      <Route
        path="/operational/turnos"
        element={
          <ProtectedRoute>
            <OperationalLayout>
              <TurnosPage />
            </OperationalLayout>
          </ProtectedRoute>
        }
      />
      <Route
        path="/operational/prestaciones"
        element={
          <ProtectedRoute>
            <OperationalLayout>
              <ConsultasPage />
            </OperationalLayout>
          </ProtectedRoute>
        }
      />
      <Route
        path="/operational/pacientes"
        element={
          <ProtectedRoute>
            <OperationalLayout>
              <PacientesPage />
            </OperationalLayout>
          </ProtectedRoute>
        }
      />
      <Route
        path="/operational/pacientes/:patientId/dashboard"
        element={
          <ProtectedRoute>
            <OperationalLayout>
              <PatientDashboardPage />
            </OperationalLayout>
          </ProtectedRoute>
        }
      />

      {/* Legacy redirects */}
      <Route path="/consultas" element={<Navigate to="/analytical/prestaciones" replace />} />
      <Route path="/prestaciones" element={<Navigate to="/analytical/prestaciones" replace />} />
      <Route path="/pacientes" element={<Navigate to="/analytical/pacientes" replace />} />
      <Route path="/turnos" element={<Navigate to="/analytical/turnos" replace />} />
      <Route path="/admin" element={<Navigate to="/analytical/admin" replace />} />
      <Route path="/calculadora" element={<Navigate to="/analytical/calculadora" replace />} />
      <Route path="/configuracion" element={<Navigate to="/analytical/configuracion" replace />} />
      <Route path="/import" element={<Navigate to="/analytical/import" replace />} />
      <Route path="/reportes" element={<Navigate to="/analytical/reportes" replace />} />

      {/* Ruta pública para reservar turnos */}
      <Route path="/reservar-turno/:token" element={<ReservarTurnoPage />} />
      
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
};

const App: React.FC = () => {
  return (
    <GoogleOAuthProvider clientId={GOOGLE_CLIENT_ID}>
      <QueryClientProvider client={queryClient}>
        <AuthProvider>
          <AppModeProvider>
            <Router>
              <div className="min-h-screen bg-gray-50">
                <ImpersonationBanner />
                <AppRoutes />
                <HelpButton />
                <ConfirmDialogHost />
                <Toaster
                  position="top-right"
                  toastOptions={{
                    duration: 4000,
                    style: {
                      background: '#ffffff',
                      color: '#0f172a',
                      fontSize: '14px',
                      fontWeight: 500,
                      lineHeight: 1.45,
                      padding: '12px 16px',
                      borderRadius: '12px',
                      border: '1px solid #e2e8f0',
                      boxShadow: '0 8px 16px -6px rgba(15, 23, 42, 0.08), 0 18px 40px -12px rgba(15, 23, 42, 0.12)',
                      maxWidth: '420px',
                    },
                    success: {
                      duration: 3000,
                      iconTheme: {
                        primary: '#10b981',
                        secondary: '#fff',
                      },
                    },
                    error: {
                      duration: 5000,
                      iconTheme: {
                        primary: '#ef4444',
                        secondary: '#fff',
                      },
                    },
                  }}
                />
              </div>
            </Router>
          </AppModeProvider>
        </AuthProvider>
      </QueryClientProvider>
    </GoogleOAuthProvider>
  );
};

export default App;
