import React, { createContext, useContext, useState, useEffect, ReactNode } from 'react';
import { useQueryClient } from 'react-query';
import { User } from '@/types';
import { adminService, authService } from '@/services';
import { EVENTO_SESION_VENCIDA, errorYaAvisado } from '@/services/api';
import { mensajeDeError } from '@/utils/errores';
import { toast } from 'react-hot-toast';

interface RegisterData {
  username?: string;
  email: string;
  password: string;
  nombre: string;
  apellido?: string;
  telefono?: string;
  especialidad: string;
}

// Sesión del admin mientras usa la app como otro usuario (solo en esta pestaña).
const ADMIN_TOKEN_KEY = 'admin_token';
const ADMIN_USER_KEY = 'admin_user';

const olvidarSesionDeAdmin = () => {
  sessionStorage.removeItem(ADMIN_TOKEN_KEY);
  sessionStorage.removeItem(ADMIN_USER_KEY);
};

/** Usuario guardado, para no mostrar un instante la landing a quien ya tiene la sesión abierta. */
const leerUsuarioGuardado = (): User | null => {
  try {
    return authService.isAuthenticated() ? authService.getUserInfo() : null;
  } catch {
    return null;
  }
};

interface AuthContextType {
  user: User | null;
  isAuthenticated: boolean;
  isLoading: boolean;
  isAdmin: boolean;
  login: (username: string, password: string) => Promise<void>;
  register: (data: RegisterData) => Promise<void>;
  googleLogin: (credential: string) => Promise<void>;
  logout: () => void;
  /** Reemplaza los datos del usuario en pantalla y en el navegador (por ejemplo, al editar el perfil). */
  updateUser: (user: User) => void;
  isImpersonating: boolean;
  impersonate: (userId: number) => Promise<void>;
  exitImpersonation: () => void;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

export const useAuth = () => {
  const context = useContext(AuthContext);
  if (context === undefined) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return context;
};

interface AuthProviderProps {
  children: ReactNode;
}

export const AuthProvider: React.FC<AuthProviderProps> = ({ children }) => {
  const queryClient = useQueryClient();
  const [user, setUser] = useState<User | null>(leerUsuarioGuardado);
  const [isLoading, setIsLoading] = useState(true);
  const [isImpersonating, setIsImpersonating] = useState(() => !!sessionStorage.getItem(ADMIN_TOKEN_KEY));

  // Las consultas en caché no llevan el id del usuario: hay que borrarlas en cada cambio de cuenta.
  useEffect(() => {
    const cerrarSesionVencida = () => {
      olvidarSesionDeAdmin();
      setIsImpersonating(false);
      queryClient.clear();
      setUser(null);
    };
    window.addEventListener(EVENTO_SESION_VENCIDA, cerrarSesionVencida);
    return () => window.removeEventListener(EVENTO_SESION_VENCIDA, cerrarSesionVencida);
  }, [queryClient]);

  useEffect(() => {
    // Check if user is already logged in
    const initAuth = async () => {
      try {
        if (authService.isAuthenticated()) {
          // Try to get user info from localStorage first
          const storedUser = authService.getUserInfo();
          if (storedUser) {
            setUser(storedUser);
            // Los datos guardados pueden estar viejos (por ejemplo, el plan después de un pago):
            // se actualizan en segundo plano sin cerrar la sesión si la consulta falla.
            authService.refreshUserInfoSilently().then((actualizado) => {
              if (actualizado) setUser(actualizado);
            });
          } else {
            // If no stored user info, try to fetch from backend
            try {
              const currentUser = await authService.getCurrentUser();
              setUser(currentUser);
            } catch (error) {
              // If fetch fails, clear auth
              authService.logout();
            }
          }
        }
      } catch (error) {
        console.error('Auth initialization error:', error);
        authService.logout();
        setUser(null);
      } finally {
        setIsLoading(false);
      }
    };

    initAuth();
  }, []);

  const abrirSesion = (nuevoUsuario: User) => {
    olvidarSesionDeAdmin();
    setIsImpersonating(false);
    queryClient.clear();
    localStorage.setItem('user_info', JSON.stringify(nuevoUsuario));
    setUser(nuevoUsuario);
  };

  const login = async (username: string, password: string) => {
    try {
      setIsLoading(true);
      const response = await authService.login(username, password);
      
      abrirSesion(response.user);
      if (response.requires_onboarding) {
        toast('Completá tu perfil para empezar.');
      }
    } catch (error: any) {
      if (!errorYaAvisado(error)) {
        toast.error(mensajeDeError(error, 'No pudimos iniciar sesión. Probá de nuevo.'));
      }
      throw error;
    } finally {
      setIsLoading(false);
    }
  };

  const register = async (data: RegisterData) => {
    try {
      setIsLoading(true);
      const response = await authService.register(data);
      
      abrirSesion(response.user);
      toast.success('Cuenta creada. Te mandamos un correo con los datos.');
    } catch (error: any) {
      if (!errorYaAvisado(error)) {
        toast.error(mensajeDeError(error, 'No pudimos crear la cuenta. Probá de nuevo.'));
      }
      throw error;
    } finally {
      setIsLoading(false);
    }
  };

  const googleLogin = async (credential: string) => {
    try {
      setIsLoading(true);
      const response = await authService.googleLogin(credential);
      
      abrirSesion(response.user);
      if (response.requires_onboarding) {
        toast('Completá tu perfil para empezar.');
      }
    } catch (error: any) {
      if (!errorYaAvisado(error)) {
        const generico = 'No pudimos ingresar con Google. Probá de nuevo.';
        // El 401 trae un detalle técnico; los demás mensajes le sirven a la persona.
        toast.error(error.response?.status === 401 ? generico : mensajeDeError(error, generico));
      }
      throw error;
    } finally {
      setIsLoading(false);
    }
  };

  const logout = () => {
    authService.logout();
    olvidarSesionDeAdmin();
    setIsImpersonating(false);
    queryClient.clear();
    setUser(null);
    // Clear splash screen flag so it shows again on next login
    sessionStorage.removeItem('splash_shown');
    toast.success('Sesión cerrada');
  };

  const updateUser = (datos: User) => {
    const actualizado = { ...user, ...datos };
    localStorage.setItem('user_info', JSON.stringify(actualizado));
    setUser(actualizado);
  };

  const impersonate = async (userId: number) => {
    const adminToken = localStorage.getItem('access_token');
    const adminUser = localStorage.getItem('user_info');
    if (!adminToken || !adminUser) {
      throw new Error('No hay una sesión de administrador para guardar');
    }

    const response = await adminService.impersonateUser(userId);

    sessionStorage.setItem(ADMIN_TOKEN_KEY, adminToken);
    sessionStorage.setItem(ADMIN_USER_KEY, adminUser);
    localStorage.setItem('access_token', response.access_token);
    localStorage.setItem('user_info', JSON.stringify(response.user));
    queryClient.clear();
    // Recarga completa: ninguna pantalla abierta conserva datos de la otra cuenta.
    window.location.href = '/operational/turnos';
  };

  const exitImpersonation = () => {
    const adminToken = sessionStorage.getItem(ADMIN_TOKEN_KEY);
    const adminUser = sessionStorage.getItem(ADMIN_USER_KEY);
    olvidarSesionDeAdmin();
    queryClient.clear();
    if (!adminToken || !adminUser) {
      // Sin la sesión original no hay a dónde volver: se pide ingresar de nuevo.
      authService.logout();
      window.location.href = '/login';
      return;
    }
    localStorage.setItem('access_token', adminToken);
    localStorage.setItem('user_info', adminUser);
    window.location.href = '/analytical/admin';
  };

  // Check if user is admin based on username or role
  const isAdmin = user?.username === 'admin' || user?.role_name === 'admin';

  const value: AuthContextType = {
    user,
    isAuthenticated: !!user,
    isLoading,
    isAdmin,
    login,
    register,
    googleLogin,
    logout,
    updateUser,
    isImpersonating,
    impersonate,
    exitImpersonation,
  };

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
};
