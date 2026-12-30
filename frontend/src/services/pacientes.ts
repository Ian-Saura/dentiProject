import toast from 'react-hot-toast';
import api, { errorYaAvisado } from './api';
import { Paciente, PacienteCreate, TratamientoPrevio } from '@/types';
import { mensajeDeError } from '@/utils/errores';

/** Cambios de un paciente: `null` borra el dato y lo que no se manda queda como está. */
export type PacienteCambios = { [K in keyof PacienteCreate]?: PacienteCreate[K] | null } & { activo?: boolean };

export const pacientesService = {
  async getPacientes(params?: {
    limit?: number;
    offset?: number;
    search?: string;
  }): Promise<Paciente[]> {
    const response = await api.get<Paciente[]>('/pacientes/', { params });
    return response.data;
  },

  async getPaciente(id: number): Promise<Paciente> {
    const response = await api.get<Paciente>(`/pacientes/${id}`);
    return response.data;
  },

  async createPaciente(paciente: PacienteCreate): Promise<Paciente> {
    const response = await api.post<Paciente>('/pacientes/', paciente);
    return response.data;
  },

  async updatePaciente(id: number, paciente: PacienteCambios): Promise<Paciente> {
    const response = await api.patch<Paciente>(`/pacientes/${id}`, paciente);
    return response.data;
  },

  async updateTratamientosPrevios(id: number, tratamientos: TratamientoPrevio[]): Promise<Paciente> {
    const response = await api.patch<Paciente>(`/pacientes/${id}`, { tratamientos_previos: tratamientos });
    return response.data;
  },

  async deletePaciente(id: number): Promise<void> {
    await api.delete(`/pacientes/${id}`);
  },

  async mergePacientes(pacientePrincipalId: number, pacienteDuplicadoId: number): Promise<Paciente> {
    const response = await api.post<Paciente>(`/pacientes/${pacientePrincipalId}/merge/${pacienteDuplicadoId}`);
    return response.data;
  },
};

/**
 * Muestra el error de un pedido a la API, sin repetir los avisos que ya da el
 * interceptor (sesión vencida, errores del servidor, falta de conexión).
 */
export const mostrarErrorDeApi = (error: unknown, generico: string): void => {
  if (errorYaAvisado(error)) return;
  const { response, isAxiosError } = (error ?? {}) as { response?: { status: number }; isAxiosError?: boolean };
  // Pedido cortado al salir de la página, o respuesta tardía de otra sesión: no hay nada que avisar.
  if ((isAxiosError && !response) || response?.status === 401) return;
  toast.error(mensajeDeError(error, generico));
};

/** Texto sin tildes ni mayúsculas, para comparar lo que se escribe en una búsqueda. */
export const normalizarTexto = (texto: string): string =>
  texto
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\s+/g, ' ')
    .trim();

type DatosBuscables = Pick<Paciente, 'nombre' | 'apellido' | 'dni' | 'email' | 'telefono'>;

/** Texto en el que se busca a un paciente. DNI y teléfono van también solo con números. */
export const textoDeBusqueda = (p: DatosBuscables): string =>
  normalizarTexto(
    [p.nombre, p.apellido, p.dni, p.dni?.replace(/\D/g, ''), p.email, p.telefono, p.telefono?.replace(/\D/g, '')]
      .filter(Boolean)
      .join(' ')
  );

/** Coincide si están todas las palabras buscadas, en cualquier orden ("Pérez Juan" = "juan perez"). */
export const coincideBusqueda = (textoPaciente: string, busqueda: string): boolean =>
  normalizarTexto(busqueda)
    .split(' ')
    .every((palabra) => {
      if (textoPaciente.includes(palabra)) return true;
      // "12.345.678" o "2345-6789": se comparan solo los números.
      return /^[\d.\-()+]*\d[\d.\-()+]*$/.test(palabra) && textoPaciente.includes(palabra.replace(/\D/g, ''));
    });
