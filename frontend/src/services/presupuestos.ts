import api from './api';
import { Presupuesto, PresupuestoCreate, PresupuestoSugerencia, Consulta } from '@/types';

export const presupuestosService = {
  async getPresupuestos(params?: { paciente_id?: number; limit?: number }): Promise<Presupuesto[]> {
    const response = await api.get<Presupuesto[]>('/presupuestos/', { params });
    return response.data;
  },

  async getPresupuesto(id: number): Promise<Presupuesto> {
    const response = await api.get<Presupuesto>(`/presupuestos/${id}`);
    return response.data;
  },

  async createPresupuesto(data: PresupuestoCreate): Promise<Presupuesto> {
    const response = await api.post<Presupuesto>('/presupuestos/', data);
    return response.data;
  },

  async updatePresupuesto(id: number, data: Partial<PresupuestoCreate> & { estado?: string }): Promise<Presupuesto> {
    const response = await api.patch<Presupuesto>(`/presupuestos/${id}`, data);
    return response.data;
  },

  async deletePresupuesto(id: number): Promise<void> {
    await api.delete(`/presupuestos/${id}`);
  },

  async getSugerencias(q?: string): Promise<PresupuestoSugerencia[]> {
    const response = await api.get<PresupuestoSugerencia[]>('/presupuestos/sugerencias', { params: { q } });
    return response.data;
  },

  async aceptarPresupuesto(id: number, data: {
    monto_abonado?: number;
    medio_pago?: string;
    fecha_consulta?: string;
  }): Promise<Consulta> {
    const response = await api.post<Consulta>(`/presupuestos/${id}/aceptar`, data);
    return response.data;
  },

  async downloadPdf(id: number, titulo: string): Promise<void> {
    const response = await api.get(`/presupuestos/${id}/pdf`, { responseType: 'blob' });
    const blob = new Blob([response.data], { type: 'application/pdf' });
    const url = window.URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    const safe = titulo.replace(/[^\w\-]+/g, '_').slice(0, 40);
    link.download = `presupuesto-${id}-${safe}.pdf`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.URL.revokeObjectURL(url);
  },
};
