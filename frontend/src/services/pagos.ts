import api from './api';
import { DeudaResumen, Pago, PagoCreate } from '@/types';

export const pagosService = {
  async getPagos(params?: {
    paciente_id?: number;
    consulta_id?: number;
    presupuesto_id?: number;
    limit?: number;
  }): Promise<Pago[]> {
    const response = await api.get<Pago[]>('/pagos/', { params });
    return response.data;
  },

  async createPago(data: PagoCreate): Promise<Pago> {
    const response = await api.post<Pago>('/pagos/', data);
    return response.data;
  },

  async getResumen(paciente_id?: number): Promise<DeudaResumen> {
    const response = await api.get<DeudaResumen>('/pagos/resumen', {
      params: paciente_id ? { paciente_id } : undefined,
    });
    return response.data;
  },
};
