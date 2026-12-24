import React, { createContext, useContext, useState, useEffect, ReactNode } from 'react';
import { User } from '@/types';
import { authService } from '@/services';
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

/** Devuelve el mensaje del backend solo si es un texto legible; si no, el genérico. */
const mensajeDeError = (error: any, generico: string): string => {
  const detail = error?.response?.data?.detail;
  return typeof detail === 'string' && detail.trim() ? detail : generico;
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
  const [user, setUser] = useState<User | null>(null);
  const [isLoading, setIsLoading] = useState(true);

  useEffect(() => {
    // Check if user is already logged in
    const initAuth = async () => {
      try {
        if (authService.isAuthenticated()) {
          // Try to get user info from localStorage first
          const storedUser = authService.getUserInfo();
          if (storedUser) {
            console.log('🔍 DEBUG Stored User on init:', {
              username: storedUser.username,
              role_name: storedUser.role_name,
              hasRoleName: !!storedUser.role_name
            });
            setUser(storedUser);
            // Check if user is active
            if (!storedUser.activo) {
              console.log('User is inactive, will redirect to suspended page');
            }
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
              // Check if user is active
              if (!currentUser.activo) {
                console.log('User is inactive, will redirect to suspended page');
              }
            } catch (error) {
              // If fetch fails, clear auth
              authService.logout();
            }
          }
        }
      } catch (error) {
        console.error('Auth initialization error:', error);
        authService.logout();
      } finally {
        setIsLoading(false);
      }
    };

    initAuth();
  }, []);

  const login = async (username: string, password: string) => {
    try {
      setIsLoading(true);
      const response = await authService.login(username, password);
      
      setUser(response.user);
      localStorage.setItem('user_info', JSON.stringify(response.user));
      if (response.requires_onboarding) {
        toast('Completá tu perfil para empezar.');
      }
    } catch (error: any) {
      toast.error(mensajeDeError(error, 'No pudimos iniciar sesión. Probá de nuevo.'));
      throw error;
    } finally {
      setIsLoading(false);
    }
  };

  const register = async (data: RegisterData) => {
    try {
      setIsLoading(true);
      const response = await authService.register(data);
      
      setUser(response.user);
      localStorage.setItem('user_info', JSON.stringify(response.user));
      toast.success('Cuenta creada. Te mandamos un correo con los datos.');
    } catch (error: any) {
      toast.error(mensajeDeError(error, 'No pudimos crear la cuenta. Probá de nuevo.'));
      throw error;
    } finally {
      setIsLoading(false);
    }
  };

  const googleLogin = async (credential: string) => {
    try {
      setIsLoading(true);
      const response = await authService.googleLogin(credential);
      
      setUser(response.user);
      localStorage.setItem('user_info', JSON.stringify(response.user));
      if (response.requires_onboarding) {
        toast('Completá tu perfil para empezar.');
      }
    } catch (error) {
      toast.error('No pudimos ingresar con Google. Probá de nuevo.');
      throw error;
    } finally {
      setIsLoading(false);
    }
  };

  const logout = () => {
    authService.logout();
    setUser(null);
    // Clear splash screen flag so it shows again on next login
    sessionStorage.removeItem('splash_shown');
    toast.success('Sesión cerrada');
  };

  // Check if user is admin based on username or role
  const isAdmin = user?.username === 'admin' || user?.role_name === 'admin';
  
  // DEBUG: Log user info for troubleshooting
  React.useEffect(() => {
    if (user) {
      console.log('🔍 DEBUG AuthContext:', {
        username: user.username,
        role_name: user.role_name,
        isAdmin,
        fullUser: user
      });
    }
  }, [user, isAdmin]);

  const value: AuthContextType = {
    user,
    isAuthenticated: !!user,
    isLoading,
    isAdmin,
    login,
    register,
    googleLogin,
    logout,
  };

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
};
