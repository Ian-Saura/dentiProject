import React, { Suspense, useEffect, useLayoutEffect } from 'react';
import { BrowserRouter as Router, Routes, Route, Navigate, useLocation } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from 'react-query';
import { Toaster, toast, useToasterStore } from 'react-hot-toast';
import { GoogleOAuthProvider } from '@react-oauth/google';
import { AuthProvider, useAuth } from '@/contexts/AuthContext';
import { AppModeProvider, useAppMode } from '@/contexts/AppModeContext';

// Components
import OnboardingWrapper from '@/components/OnboardingWrapper';
import ImpersonationBanner from '@/components/ImpersonationBanner';
import HelpButton from '@/components/HelpButton';
import ConfirmDialogHost from '@/components/ConfirmDialog';
import ErrorBoundary from '@/components/ErrorBoundary';

// Pages
import LoginPage from '@/pages/LoginPage';

const RECARGA_POR_VERSION_KEY = 'recarga_por_version';

/**
 * Página que se descarga recién cuando se abre.
 * Después de publicar una versión nueva, una pestaña vieja pide archivos que ya no existen:
 * en ese caso se recarga una vez para tomar la versión actual.
 */
const paginaDiferida = (importar: () => Promise<{ default: React.ComponentType }>) =>
  React.lazy(() =>
    importar().catch((error) => {
      const ultimaRecarga = Number(sessionStorage.getItem(RECARGA_POR_VERSION_KEY));
      if (!navigator.onLine || Date.now() - ultimaRecarga < 60000) throw error;
      sessionStorage.setItem(RECARGA_POR_VERSION_KEY, String(Date.now()));
      window.location.reload();
      // Deja el indicador de carga hasta que la página se recargue.
      return new Promise<never>(() => {});
    })
  );

const LandingPage = paginaDiferida(() => import('@/pages/LandingPage'));
const FAQPage = paginaDiferida(() => import('@/pages/FAQPage'));
const RegisterPage = paginaDiferida(() => import('@/pages/RegisterPage'));
const AdminPage = paginaDiferida(() => import('@/pages/AdminPage'));
const DashboardPage = paginaDiferida(() => import('@/pages/DashboardPage'));
const ConsultasPage = paginaDiferida(() => import('@/pages/ConsultasPage'));
const PacientesPage = paginaDiferida(() => import('@/pages/PacientesPage'));
const PatientDashboardPage = paginaDiferida(() => import('@/pages/PatientDashboardPage'));
const CalculadoraPage = paginaDiferida(() => import('@/pages/CalculadoraPage'));
const ConfiguracionPage = paginaDiferida(() => import('@/pages/ConfiguracionPage'));
const ImportPage = paginaDiferida(() => import('@/pages/ImportPage'));
const FinancialReportsPage = paginaDiferida(() => import('@/pages/FinancialReportsPage'));
const TrialExpiredPage = paginaDiferida(() => import('@/pages/TrialExpiredPage'));
const AccountSuspendedPage = paginaDiferida(() => import('@/pages/AccountSuspendedPage'));
const TurnosPage = paginaDiferida(() => import('@/pages/TurnosPage'));
const ReservarTurnoPage = paginaDiferida(() => import('@/pages/ReservarTurnoPage'));
const TerminosPage = paginaDiferida(() => import('@/pages/TerminosPage'));
const PrivacidadPage = paginaDiferida(() => import('@/pages/PrivacidadPage'));
const ProfilePage = paginaDiferida(() => import('@/pages/ProfilePage'));
const ForgotPasswordPage = paginaDiferida(() => import('@/pages/ForgotPasswordPage'));
const ResetPasswordPage = paginaDiferida(() => import('@/pages/ResetPasswordPage'));
const SubscriptionPage = paginaDiferida(() => import('@/pages/SubscriptionPage'));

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
      // Un reintento, salvo que no sirva: pedido rechazado (4xx) o espera agotada (sumaría otros 30 s).
      retry: (intentos, error: any) => {
        const status = error?.response?.status;
        if (status >= 400 && status < 500) return false;
        return error?.code !== 'ECONNABORTED' && intentos < 1;
      },
      refetchOnWindowFocus: false,
    },
  },
});

const CargandoPagina: React.FC = () => <LoadingSpinner size="lg" className="min-h-[60vh]" />;

/** Contenido de una ruta: si la página falla o todavía se está descargando, el menú queda en pantalla. */
const Pagina: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { pathname } = useLocation();
  return (
    <ErrorBoundary resetKey={pathname}>
      <Suspense fallback={<CargandoPagina />}>{children}</Suspense>
    </ErrorBoundary>
  );
};

// Protected Route Component
const ProtectedRoute: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { isAuthenticated, isLoading, user } = useAuth();
  const location = useLocation();

  if (isLoading) {
    return <CargandoPagina />;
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

/** Menú del modo en el que está trabajando el usuario, para las páginas comunes a los dos modos. */
const ModeLayout: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { mode } = useAppMode();
  const LayoutDelModo = mode === 'operational' ? OperationalLayout : AnalyticalLayout;
  return <LayoutDelModo>{children}</LayoutDelModo>;
};

/** Lleva las direcciones sin modo (/pacientes, /turnos…) a la versión del modo actual. */
const RedirigirSegunModo: React.FC<{ pagina: string }> = ({ pagina }) => {
  const { mode } = useAppMode();
  const { search } = useLocation();
  return <Navigate to={`/${mode}/${pagina}${search}`} replace />;
};

/** Mantiene el modo guardado igual al de la dirección abierta (por ejemplo, desde un favorito). */
const SincronizarModo: React.FC = () => {
  const { pathname } = useLocation();
  const { setMode } = useAppMode();

  useEffect(() => {
    if (pathname.startsWith('/operational/')) setMode('operational');
    else if (pathname.startsWith('/analytical/')) setMode('analytical');
    // eslint-disable-next-line react-hooks/exhaustive-deps -- setMode cambia en cada render
  }, [pathname]);

  return null;
};

/** Evita dos avisos de error iguales a la vez (el general de la API y el de la pantalla). */
const SinAvisosRepetidos: React.FC = () => {
  const { toasts } = useToasterStore();

  useLayoutEffect(() => {
    const vistos = new Set<string>();
    // La lista viene del más nuevo al más viejo: se conserva el que apareció primero.
    [...toasts].reverse().forEach((aviso) => {
      if (!aviso.visible || aviso.type !== 'error' || typeof aviso.message !== 'string') return;
      if (vistos.has(aviso.message)) toast.remove(aviso.id);
      else vistos.add(aviso.message);
    });
  }, [toasts]);

  return null;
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
        element={isAuthenticated ? <ModeRouter /> : <Pagina><LandingPage /></Pagina>} 
      />
      <Route 
        path="/landing" 
        element={isAuthenticated ? <ModeRouter /> : <Pagina><LandingPage /></Pagina>} 
      />
      <Route 
        path="/faq" 
        element={<Pagina><FAQPage /></Pagina>} 
      />
      <Route 
        path="/faqs" 
        element={
          <ProtectedRoute>
            <ModeLayout>
              <Pagina><FAQPage /></Pagina>
            </ModeLayout>
          </ProtectedRoute>
        } 
      />
      <Route 
        path="/subscription" 
        element={
          <ProtectedRoute>
            <ModeLayout>
              <Pagina><SubscriptionPage /></Pagina>
            </ModeLayout>
          </ProtectedRoute>
        } 
      />
      <Route 
        path="/login" 
        element={isAuthenticated ? <ModeRouter /> : <LoginPage />} 
      />
      <Route 
        path="/register" 
        element={isAuthenticated ? <ModeRouter /> : <Pagina><RegisterPage /></Pagina>} 
      />
      <Route 
        path="/terminos" 
        element={<Pagina><TerminosPage /></Pagina>} 
      />
      <Route 
        path="/privacidad" 
        element={<Pagina><PrivacidadPage /></Pagina>} 
      />
      <Route 
        path="/trial-expired" 
        element={
          <ProtectedRoute>
            <Pagina><TrialExpiredPage /></Pagina>
          </ProtectedRoute>
        } 
      />
      
      <Route 
        path="/account-suspended" 
        element={
          <ProtectedRoute>
            <Pagina><AccountSuspendedPage /></Pagina>
          </ProtectedRoute>
        } 
      />

      <Route 
        path="/profile" 
        element={
          <ProtectedRoute>
            <ModeLayout>
              <Pagina><ProfilePage /></Pagina>
            </ModeLayout>
          </ProtectedRoute>
        } 
      />
      
      <Route 
        path="/forgot-password" 
        element={<Pagina><ForgotPasswordPage /></Pagina>} 
      />
      
      <Route 
        path="/reset-password" 
        element={<Pagina><ResetPasswordPage /></Pagina>} 
      />

      {/* Analytical Mode Routes */}
      <Route
        path="/analytical/dashboard"
        element={
          <ProtectedRoute>
            <AnalyticalLayout>
              <Pagina><DashboardPage /></Pagina>
            </AnalyticalLayout>
          </ProtectedRoute>
        }
      />
      <Route
        path="/analytical/admin"
        element={
          <ProtectedRoute>
            <AnalyticalLayout>
              <Pagina><AdminPage /></Pagina>
            </AnalyticalLayout>
          </ProtectedRoute>
        }
      />
      <Route
        path="/analytical/prestaciones"
        element={
          <ProtectedRoute>
            <AnalyticalLayout>
              <Pagina><ConsultasPage /></Pagina>
            </AnalyticalLayout>
          </ProtectedRoute>
        }
      />
      <Route
        path="/analytical/pacientes"
        element={
          <ProtectedRoute>
            <AnalyticalLayout>
              <Pagina><PacientesPage /></Pagina>
            </AnalyticalLayout>
          </ProtectedRoute>
        }
      />
      <Route
        path="/analytical/pacientes/:patientId/dashboard"
        element={
          <ProtectedRoute>
            <AnalyticalLayout>
              <Pagina><PatientDashboardPage /></Pagina>
            </AnalyticalLayout>
          </ProtectedRoute>
        }
      />
      <Route
        path="/analytical/calculadora"
        element={
          <ProtectedRoute>
            <AnalyticalLayout>
              <Pagina><CalculadoraPage /></Pagina>
            </AnalyticalLayout>
          </ProtectedRoute>
        }
      />
      <Route
        path="/analytical/configuracion"
        element={
          <ProtectedRoute>
            <AnalyticalLayout>
              <Pagina><ConfiguracionPage /></Pagina>
            </AnalyticalLayout>
          </ProtectedRoute>
        }
      />
      <Route
        path="/analytical/import"
        element={
          <ProtectedRoute>
            <AnalyticalLayout>
              <Pagina><ImportPage /></Pagina>
            </AnalyticalLayout>
          </ProtectedRoute>
        }
      />
      <Route
        path="/analytical/reportes"
        element={
          <ProtectedRoute>
            <AnalyticalLayout>
              <Pagina><FinancialReportsPage /></Pagina>
            </AnalyticalLayout>
          </ProtectedRoute>
        }
      />
      <Route
        path="/analytical/turnos"
        element={
          <ProtectedRoute>
            <AnalyticalLayout>
              <Pagina><TurnosPage /></Pagina>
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
              <Pagina><TurnosPage /></Pagina>
            </OperationalLayout>
          </ProtectedRoute>
        }
      />
      <Route
        path="/operational/prestaciones"
        element={
          <ProtectedRoute>
            <OperationalLayout>
              <Pagina><ConsultasPage /></Pagina>
            </OperationalLayout>
          </ProtectedRoute>
        }
      />
      <Route
        path="/operational/pacientes"
        element={
          <ProtectedRoute>
            <OperationalLayout>
              <Pagina><PacientesPage /></Pagina>
            </OperationalLayout>
          </ProtectedRoute>
        }
      />
      <Route
        path="/operational/pacientes/:patientId/dashboard"
        element={
          <ProtectedRoute>
            <OperationalLayout>
              <Pagina><PatientDashboardPage /></Pagina>
            </OperationalLayout>
          </ProtectedRoute>
        }
      />

      {/* Direcciones sin modo: las que existen en los dos modos respetan el modo actual */}
      <Route path="/consultas" element={<RedirigirSegunModo pagina="prestaciones" />} />
      <Route path="/prestaciones" element={<RedirigirSegunModo pagina="prestaciones" />} />
      <Route path="/pacientes" element={<RedirigirSegunModo pagina="pacientes" />} />
      <Route path="/turnos" element={<RedirigirSegunModo pagina="turnos" />} />
      <Route path="/admin" element={<Navigate to="/analytical/admin" replace />} />
      <Route path="/calculadora" element={<Navigate to="/analytical/calculadora" replace />} />
      <Route path="/configuracion" element={<Navigate to="/analytical/configuracion" replace />} />
      <Route path="/import" element={<Navigate to="/analytical/import" replace />} />
      <Route path="/reportes" element={<Navigate to="/analytical/reportes" replace />} />

      {/* Ruta pública para reservar turnos */}
      <Route path="/reservar-turno/:token" element={<Pagina><ReservarTurnoPage /></Pagina>} />
      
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
                <SincronizarModo />
                <SinAvisosRepetidos />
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
