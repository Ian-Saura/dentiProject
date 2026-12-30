import React, { useState, useEffect } from 'react';
import { motion } from 'framer-motion';
import { toast } from 'react-hot-toast';
import { Calculator, Clock, Sparkles } from 'lucide-react';
import { formatMontoAR, formatPesos, parseMontoAR } from '@/utils/dinero';

interface ParametrosTabProps {
  config: any;
  costosAnalisis: any;
  dolarBlue: number | null;
  usarCostoManual: boolean;
  setUsarCostoManual: (value: boolean) => void;
  updateConfigMutation: any;
}

// Solo se usa si falla la cotización del día y no hay ninguna guardada en la configuración.
const COTIZACION_ESTIMADA = 1335;
const COSTO_HORA_MINIMO = 1000;
// Tope que acepta el backend
const HORAS_ANUALES_MAXIMO = 3000;

const ParametrosTab: React.FC<ParametrosTabProps> = ({
  config,
  costosAnalisis,
  usarCostoManual,
  setUsarCostoManual,
  updateConfigMutation
}) => {
  const [diasTrabajo, setDiasTrabajo] = useState(220);
  const [horasPorDia, setHorasPorDia] = useState(5);
  const horasCalculadas = diasTrabajo * horasPorDia;
  
  // Estado para el dólar oficial venta (único tipo usado)
  const [dolarOficialVenta, setDolarOficialVenta] = useState<number | null>(null);
  const [errorCotizacion, setErrorCotizacion] = useState(false);
  const [verCostoEnDolares, setVerCostoEnDolares] = useState(false);

  const safeConfig = config || {
    horas_anuales_trabajadas: 1100,
    tipo_cambio_usd_ars: COTIZACION_ESTIMADA,
    margen_ganancia_porcentaje: 40,
    costo_hora_manual_ars: null,
    usar_costo_manual: false
  };
  const cotizacion = dolarOficialVenta || safeConfig.tipo_cambio_usd_ars || COTIZACION_ESTIMADA;

  const [costoManual, setCostoManual] = useState(() => formatMontoAR(safeConfig.costo_hora_manual_ars));
  const [errorCostoManual, setErrorCostoManual] = useState('');

  const validarCostoManual = (): number | null => {
    const monto = parseMontoAR(costoManual);
    const valido = monto !== null && monto >= COSTO_HORA_MINIMO;
    setErrorCostoManual(valido ? '' : `Ingresá un costo de al menos ${formatPesos(COSTO_HORA_MINIMO)}. Ej: 29.000`);
    return valido ? monto : null;
  };

  // Load saved work hours when config is available
  useEffect(() => {
    if (config?.horas_anuales_trabajadas) {
      // Reverse calculate days and hours from saved annual hours
      // Default to 5 hours per day, calculate days
      const savedHoras = config.horas_anuales_trabajadas;
      // Recién guardado: el total coincide, se dejan los días y las horas que se escribieron
      if (Math.round(horasCalculadas) === savedHoras) return;
      const calculatedDays = Math.round(savedHoras / 5);
      setDiasTrabajo(calculatedDays);
      setHorasPorDia(5);
    }
  }, [config]);

  // Fetch dólar oficial venta from API
  useEffect(() => {
    const fetchDolarOficial = async () => {
      try {
        const response = await fetch('https://dolarapi.com/v1/dolares/oficial');
        const venta = response.ok ? Number((await response.json())?.venta) : NaN;
        if (!(venta > 0)) throw new Error('Cotización no disponible');
        setDolarOficialVenta(venta);
      } catch {
        setErrorCotizacion(true);
      }
    };
    fetchDolarOficial();
  }, []);

  const handleSubmit = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const formData = new FormData(e.currentTarget);

    // El backend guarda horas enteras
    const horasAnuales = Math.round(horasCalculadas);
    if (horasAnuales < 1 || horasAnuales > HORAS_ANUALES_MAXIMO) {
      toast.error(`Revisá los días y las horas: el total anual tiene que estar entre 1 y ${HORAS_ANUALES_MAXIMO.toLocaleString('es-AR')} horas.`);
      return;
    }

    let costoHoraManual: number | null = null;
    if (usarCostoManual) {
      costoHoraManual = validarCostoManual();
      if (costoHoraManual === null) return;
    }
    
    updateConfigMutation.mutate({
      horas_anuales_trabajadas: horasAnuales,
      tipo_cambio_usd_ars: cotizacion,
      margen_ganancia_porcentaje: Number(formData.get('margen_ganancia')) || 40,
      // Con el costo manual apagado no se manda, para no pisar el que ya estaba guardado
      ...(costoHoraManual !== null && { costo_hora_manual_ars: costoHoraManual }),
      usar_costo_manual: usarCostoManual,
    });
  };

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-2xl font-bold gradient-text flex items-center gap-2">
          <Calculator className="h-6 w-6" />
          Parámetros del Negocio
        </h2>
        <p className="text-dental-gray mt-1">
          Configurá los parámetros clave para tus análisis financieros
        </p>
      </div>

      <form onSubmit={handleSubmit} className="space-y-6">
        
        {/* Horas de Trabajo */}
        <div className="glass rounded-2xl p-6 shadow-soft border border-white/20">
          <div className="flex items-center justify-between mb-4">
            <h3 className="text-lg font-bold flex items-center gap-2">
              <Clock className="h-5 w-5 text-dental-600" />
              Horas de Trabajo Anuales
          </h3>
          </div>
          
          <div className="space-y-4">
            <div className="grid grid-cols-2 gap-4">
            <div>
              <label htmlFor="dias-trabajo" className="block text-sm font-medium text-gray-700 mb-2">
                  Días de Trabajo (año)
              </label>
              <input
                id="dias-trabajo"
                type="number"
                value={diasTrabajo}
                onChange={(e) => setDiasTrabajo(Number(e.target.value))}
                  className="w-full px-4 py-2 border border-gray-300 rounded-xl focus:ring-2 focus:ring-dental-600 focus:border-transparent"
                  min={1}
                  max={365}
                />
            </div>

            <div>
              <label htmlFor="horas-por-dia" className="block text-sm font-medium text-gray-700 mb-2">
                  Horas por Día
              </label>
              <input
                id="horas-por-dia"
                type="number"
                value={horasPorDia}
                onChange={(e) => setHorasPorDia(Number(e.target.value))}
                  className="w-full px-4 py-2 border border-gray-300 rounded-xl focus:ring-2 focus:ring-dental-600 focus:border-transparent"
                min={1}
                  max={24}
                step={0.5}
              />
              </div>
            </div>

            <div className="p-4 bg-gradient-to-r from-dental-50 to-dental-100 rounded-xl border border-dental-200">
              <div className="flex items-center justify-between">
                <span className="text-sm font-medium text-dental-800">Total Horas Anuales:</span>
                <span className="text-2xl font-bold text-dental-600">{horasCalculadas.toLocaleString('es-AR')}h</span>
            </div>
          </div>
          </div>
        </div>

        {errorCotizacion && (
          <div role="status" className="text-sm text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2">
            No pudimos obtener la cotización de hoy. Usamos un valor estimado: 1 USD = {formatPesos(cotizacion)}.
          </div>
        )}

        {/* Margen de Ganancia */}
        <div className="glass rounded-2xl p-6 shadow-soft border border-white/20">
          <h3 className="text-lg font-bold mb-4">
            Margen de Ganancia Objetivo
          </h3>
          
          <div>
            <input
              type="range"
              name="margen_ganancia"
              defaultValue={safeConfig.margen_ganancia_porcentaje}
              min={10}
              max={200}
              step={5}
              className="w-full h-3 bg-gradient-to-r from-yellow-200 via-green-200 to-blue-200 rounded-lg appearance-none cursor-pointer"
              id="margen-range"
              aria-label="Margen de ganancia objetivo"
              onChange={(e) => {
                const display = document.getElementById('margen-display');
                if (display) display.textContent = e.target.value + '%';
              }}
            />
            <div className="flex justify-between text-sm text-gray-500 mt-2">
              <span>10% (Supervivencia)</span>
              <span id="margen-display" className="font-bold text-dental-600 text-2xl">
                {safeConfig.margen_ganancia_porcentaje}%
              </span>
              <span>200% (Crecimiento Agresivo)</span>
            </div>
          </div>
        </div>

        {/* Costo Hora Manual */}
        <div className="glass rounded-2xl p-6 shadow-soft border border-white/20">
          <h3 className="text-lg font-bold mb-4">
            <Sparkles className="inline h-5 w-5 mr-2 text-dental-600" />
            Costo por Hora Manual
          </h3>
          
          <div className="space-y-4">
            <div className="flex items-center gap-3">
              <input
                id="usar-costo-manual"
                type="checkbox"
                checked={usarCostoManual}
                onChange={(e) => setUsarCostoManual(e.target.checked)}
                className="w-5 h-5 text-dental-600 rounded focus:ring-dental-500"
              />
              <label htmlFor="usar-costo-manual" className="text-sm font-medium text-gray-700">
                Usar costo manual en lugar del calculado
              </label>
            </div>

            {usarCostoManual && (
              <div>
                <label htmlFor="costo-hora-manual" className="block text-sm font-medium text-gray-700 mb-2">
                  Costo manual por hora (en pesos)
                </label>
                <input
                  id="costo-hora-manual"
                  type="text"
                  inputMode="decimal"
                  autoComplete="off"
                  value={costoManual}
                  onChange={(e) => {
                    setCostoManual(e.target.value);
                    setErrorCostoManual('');
                  }}
                  onBlur={() => {
                    if (!costoManual.trim()) return;
                    const monto = validarCostoManual();
                    if (monto !== null) setCostoManual(formatMontoAR(monto));
                  }}
                  placeholder="Ej: 29.000"
                  aria-invalid={!!errorCostoManual}
                  aria-describedby={errorCostoManual ? 'costo-hora-manual-error' : undefined}
                  className="w-full px-4 py-2 border border-gray-300 rounded-xl focus:ring-2 focus:ring-dental-600 focus:border-transparent"
                />
                {errorCostoManual && <p id="costo-hora-manual-error" className="form-error">{errorCostoManual}</p>}
              </div>
            )}

            {costosAnalisis && (
              <div className="mt-4 space-y-3">
                {/* Currency Toggle */}
                <div className="flex items-center justify-between p-3 bg-white rounded-lg border border-gray-200">
                  <div className="flex items-center gap-3">
                    <span className={`text-sm font-medium ${!verCostoEnDolares ? 'text-dental-600' : 'text-gray-500'}`}>
                      ARS
                    </span>
                    <motion.button
                      type="button"
                      role="switch"
                      aria-checked={verCostoEnDolares}
                      aria-label="Ver el costo en dólares"
                      whileTap={{ scale: 0.9 }}
                      onClick={() => setVerCostoEnDolares(!verCostoEnDolares)}
                      className={`relative w-14 h-7 rounded-full transition-colors ${
                        verCostoEnDolares ? 'bg-green-500' : 'bg-gray-300'
                      }`}
                    >
                      <motion.div
                        layout
                        transition={{ type: "spring", stiffness: 500, damping: 30 }}
                        className="absolute top-0.5 left-0.5 w-6 h-6 bg-white rounded-full shadow-md"
                        style={{
                          x: verCostoEnDolares ? 28 : 0
                        }}
                      />
                    </motion.button>
                    <span className={`text-sm font-medium ${verCostoEnDolares ? 'text-green-600' : 'text-gray-500'}`}>
                      USD
                    </span>
                  </div>
                  {dolarOficialVenta && verCostoEnDolares && (
                    <div className="text-xs text-gray-500">
                      1 USD = {formatPesos(dolarOficialVenta)}
                    </div>
                  )}
                </div>

                {/* Cost Display */}
                <div className="p-4 bg-gradient-to-r from-dental-50 to-dental-100 rounded-xl border border-dental-200">
                  <div className="text-sm font-medium text-dental-800 mb-2">
                    Costo Calculado Automáticamente:
                  </div>
                  <div className="text-2xl font-bold text-dental-600">
                    {verCostoEnDolares
                      ? `USD ${formatMontoAR((costosAnalisis.costo_hora_ars || 0) / cotizacion)}`
                      : formatPesos(costosAnalisis.costo_hora_ars) || 'Sin datos'}
                  </div>
                  {verCostoEnDolares && (
                    <div className="text-xs text-gray-500 mt-1">
                      ≈ {formatPesos(costosAnalisis.costo_hora_ars) || 'Sin datos'}
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>
        </div>

        {/* Submit Button */}
        <div className="flex justify-end">
          <motion.button
            type="submit"
            disabled={updateConfigMutation.isLoading}
            whileHover={{ scale: 1.01 }}
            whileTap={{ scale: 0.98 }}
            className="px-8 py-3 bg-gradient-to-r from-dental-600 to-dental-700 text-white font-semibold rounded-xl shadow-lg hover:shadow-xl transition-all disabled:opacity-50 disabled:cursor-not-allowed"
          >
            {updateConfigMutation.isLoading ? 'Guardando...' : 'Guardar Parámetros'}
          </motion.button>
        </div>
      </form>
    </div>
  );
};

export default ParametrosTab;
