import api from './api';
import { ImportResult } from '@/types';

export interface FilaConError {
  fila: number;
  motivo: string;
}

export interface ResultadoImportacion extends ImportResult {
  duplicados?: number;
  message?: string;
  /** Forma vieja del backend: respondía 200 con el error adentro. */
  error?: string;
  /** Hasta 200 filas; `fila` es el número de fila en el archivo, desde 1. */
  filas_con_error?: FilaConError[];
}

// Un archivo grande puede tardar varios minutos en procesarse
const TIEMPO_MAXIMO_IMPORTACION = 5 * 60 * 1000;

export const importService = {
  async importCSV(
    file: File,
    mapping: {
      col_paciente: string;
      col_tratamiento: string;
      col_monto: string;
      col_fecha?: string;
      col_medio_pago?: string;
    }
  ): Promise<ResultadoImportacion> {
    const formData = new FormData();
    // El backend compara la extensión en minúsculas
    formData.append('file', file, file.name.replace(/\.csv$/i, '.csv'));
    formData.append('col_paciente', mapping.col_paciente);
    formData.append('col_tratamiento', mapping.col_tratamiento);
    formData.append('col_monto', mapping.col_monto);
    
    if (mapping.col_fecha) {
      formData.append('col_fecha', mapping.col_fecha);
    }
    if (mapping.col_medio_pago) {
      formData.append('col_medio_pago', mapping.col_medio_pago);
    }

    const response = await api.post<ResultadoImportacion>('/import/', formData, {
      timeout: TIEMPO_MAXIMO_IMPORTACION,
      headers: {
        'Content-Type': 'multipart/form-data',
      },
    });
    
    return response.data;
  },

  async clearMyImportHashes(): Promise<{ message: string; cleared_count: number }> {
    const response = await api.post('/import/clear-hashes');
    return response.data;
  },
};
