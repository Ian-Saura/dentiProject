/// <reference types="vite/client" />
import axios, { AxiosInstance, AxiosResponse } from 'axios';
import { toast } from 'react-hot-toast';
import { mensajeDeError } from '@/utils/errores';

// Create axios instance
// In Docker: Use /v1 directly (Nginx proxy handles it)
// In dev: Use /api (Vite proxy handles it)
const api: AxiosInstance = axios.create({
  baseURL: import.meta.env.PROD ? '/v1' : '/api',
  timeout: 30000,
  headers: {
    'Content-Type': 'application/json',
  },
});

// Request interceptor to add auth token
api.interceptors.request.use(
  (config) => {
    const token = localStorage.getItem('access_token');
    if (token) {
      config.headers.Authorization = `Bearer ${token}`;
    }
    return config;
  },
  (error) => {
    return Promise.reject(error);
  }
);

// Track recent error toasts to prevent duplicates
const recentErrors = new Set<string>();
const ERROR_DEBOUNCE_TIME = 2000; // 2 seconds

function showErrorToast(message: string) {
  // Prevent duplicate error messages within debounce time
  if (recentErrors.has(message)) {
    return;
  }
  
  recentErrors.add(message);
  toast.error(message);
  
  // Clear the error from the set after debounce time
  setTimeout(() => {
    recentErrors.delete(message);
  }, ERROR_DEBOUNCE_TIME);
}

/** Aviso que escucha AuthContext para cerrar la sesión en pantalla cuando el token deja de servir. */
export const EVENTO_SESION_VENCIDA = 'manny:sesion-vencida';

// En estos endpoints un 401 significa "datos incorrectos", no "sesión vencida".
const ENDPOINTS_DE_ACCESO = [
  '/auth/login',
  '/auth/register',
  '/auth/google',
  '/auth/forgot-password',
  '/auth/reset-password',
];

const RUTAS_PUBLICAS = [
  '/',
  '/landing',
  '/faq',
  '/login',
  '/register',
  '/terminos',
  '/privacidad',
  '/forgot-password',
  '/reset-password',
];

const esRutaPublica = (ruta: string): boolean =>
  RUTAS_PUBLICAS.includes(ruta) || ruta.startsWith('/reservar-turno/');

/** Muestra el aviso y marca el error, para que la pantalla no repita otro. */
const avisar = (error: any, mensaje: string) => {
  showErrorToast(mensaje);
  error.avisado = true;
};

/** true si el interceptor ya le mostró al usuario un aviso por este error. */
export const errorYaAvisado = (error: unknown): boolean =>
  Boolean((error as { avisado?: boolean } | null | undefined)?.avisado);

const manejarSesionVencida = (error: any) => {
  const tokenActual = localStorage.getItem('access_token');
  // Respuesta tardía de una sesión anterior (se cambió de cuenta): la actual sigue siendo válida.
  if (tokenActual && error.config?.headers?.Authorization !== `Bearer ${tokenActual}`) return;

  localStorage.removeItem('access_token');
  localStorage.removeItem('user_info');
  if (!esRutaPublica(window.location.pathname)) {
    avisar(error, 'Tu sesión venció. Iniciá sesión de nuevo.');
  }
  // AuthContext borra el usuario y ProtectedRoute lleva a /login, sin recargar la página.
  window.dispatchEvent(new Event(EVENTO_SESION_VENCIDA));
};

/** Lleva una sola vez a una página de cuenta bloqueada; si ya está ahí, no hace nada. */
const redirigirUnaVez = (ruta: string) => {
  if (window.location.pathname === ruta || recentErrors.has(ruta)) return;
  recentErrors.add(ruta);
  window.location.href = ruta;
};

// Los 4xx con mensaje (400, 404, 409, 422, 429) los muestra cada pantalla con mensajeDeError.
// Acá se avisa solo lo que es igual en toda la app: sesión, permisos, servidor y conexión.
api.interceptors.response.use(
  (response: AxiosResponse) => {
    return response;
  },
  (error) => {
    // Don't show toast for cancelled requests
    if (axios.isCancel(error)) {
      return Promise.reject(error);
    }

    const status = error.response?.status;

    if (status === 401) {
      const url: string = error.config?.url ?? '';
      if (!ENDPOINTS_DE_ACCESO.some((endpoint) => url.startsWith(endpoint))) {
        manejarSesionVencida(error);
      }
    } else if (status === 403) {
      const motivo = error.response?.data?.detail?.error;
      if (motivo === 'trial_expired') {
        error.avisado = true;
        redirigirUnaVez('/trial-expired');
      } else if (motivo === 'account_inactive') {
        error.avisado = true;
        redirigirUnaVez('/account-suspended');
      } else {
        avisar(error, mensajeDeError(error, 'No tenés permiso para hacer esto.'));
      }
    } else if (status >= 500) {
      avisar(error, 'Error del servidor. Probá de nuevo.');
    } else if (error.code === 'ECONNABORTED' && error.message !== 'Request aborted') {
      // 'Request aborted' es el navegador cortando pedidos al salir de la página: no es un error.
      avisar(error, 'La conexión tardó demasiado. Revisá tu internet y probá de nuevo.');
    } else if (error.message === 'Network Error') {
      avisar(error, 'No hay conexión. Revisá tu internet y probá de nuevo.');
    }

    return Promise.reject(error);
  }
);

export default api;
