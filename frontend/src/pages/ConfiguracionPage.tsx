import React, { useState, useEffect } from 'react';
import { useQuery, useMutation, useQueryClient } from 'react-query';
import { equiposService, gastosService, configService, analyticsService } from '../services';
import LoadingSpinner from '../components/LoadingSpinner';
import AnimatedCard from '../components/AnimatedCard';
import ParametrosTab from '../components/ParametrosTab';
import { motion, AnimatePresence } from 'framer-motion';
import { Settings, Wrench, Building2, Sliders, Sparkles, Plus, X, Clock, Trash2 } from 'lucide-react';
import { toast } from 'react-hot-toast';
import { formatDateToDDMMYYYY } from '../utils/dateFormat';
import { dateInputToISO, isoToDateInput } from '../utils/dateUtils';
import { mensajeDeError } from '@/utils/errores';
import { formatMontoAR, formatPesos, parseMontoAR } from '@/utils/dinero';
import { hoyLocalISO } from '@/utils/fechas';
import type { CostoEquipoCreate, GastoFijo, GastoFijoCreate } from '@/types';
import { confirmDialog } from '@/components/ConfirmDialog';

interface Equipo {
  id: number;
  nombre_equipo: string;
  monto_compra_usd: number;
  anios_vida_util: number;
  fecha_compra: string;
  observaciones?: string;
  activo: boolean;
}

// Los montos se guardan como texto mientras se escriben y se leen con parseMontoAR al guardar.
interface EquipoForm {
  nombre_equipo: string;
  monto_compra_usd: string;
  anios_vida_util: string;
  fecha_compra: string;
  observaciones: string;
}

interface GastoForm {
  concepto: string;
  monto_mensual: string;
  moneda: 'ARS' | 'USD';
}

const EQUIPO_VACIO: EquipoForm = {
  nombre_equipo: '',
  monto_compra_usd: '',
  anios_vida_util: '5',
  fecha_compra: '',
  observaciones: ''
};

const GASTO_VACIO: GastoForm = {
  concepto: '',
  monto_mensual: '',
  moneda: 'ARS'
};

// Solo se usa si falla la cotización del día y no hay ninguna guardada en la configuración.
const COTIZACION_ESTIMADA = 1335;

// Los errores de sesión, de servidor y de red ya los avisa el interceptor de axios.
const avisarError = (error: any, generico: string) => {
  const status = error?.response?.status;
  if (!status || status >= 500 || status === 401) return;
  if (status === 403 && typeof error.response.data?.detail !== 'string') return;
  toast.error(mensajeDeError(error, generico));
};

const mismoContenido = (a: object, b: object) => JSON.stringify(a) === JSON.stringify(b);

const obtenerVenta = async (tipo: 'oficial' | 'blue'): Promise<number> => {
  const res = await fetch(`https://dolarapi.com/v1/dolares/${tipo}`);
  const venta = res.ok ? Number((await res.json())?.venta) : NaN;
  if (!(venta > 0)) throw new Error('Cotización no disponible');
  return venta;
};

const ErrorDeCarga: React.FC<{ texto: string; onReintentar: () => void }> = ({ texto, onReintentar }) => (
  <div role="alert" className="bg-red-50 border border-red-200 rounded-2xl p-6 text-center">
    <p className="text-red-800 font-medium">{texto}</p>
    <button type="button" onClick={onReintentar} className="btn-secondary mt-4">
      Reintentar
    </button>
  </div>
);

const ConfiguracionPage: React.FC = () => {
  const [activeTab, setActiveTab] = useState<'equipos' | 'gastos' | 'parametros'>('equipos');
  const [showEquipoForm, setShowEquipoForm] = useState(false);
  const [showGastoForm, setShowGastoForm] = useState(false);
  const [editingEquipo, setEditingEquipo] = useState<Equipo | null>(null);
  const [editingGasto, setEditingGasto] = useState<GastoFijo | null>(null);
  
  // Estados para parámetros
  const [dolarBlue, setDolarBlue] = useState<number | null>(null);
  const [dolarOficialVenta, setDolarOficialVenta] = useState<number | null>(null);
  const [errorCotizacion, setErrorCotizacion] = useState(false);
  const [usarCostoManual, setUsarCostoManual] = useState(false);
  const [verEnMoneda, setVerEnMoneda] = useState<'ARS' | 'USD'>('ARS'); // Toggle para visualización

  const [equipoForm, setEquipoForm] = useState<EquipoForm>(EQUIPO_VACIO);
  const [gastoForm, setGastoForm] = useState<GastoForm>(GASTO_VACIO);

  // Cómo estaba cada formulario al abrirse, para preguntar antes de descartar cambios
  const [equipoInicial, setEquipoInicial] = useState<EquipoForm>(EQUIPO_VACIO);
  const [gastoInicial, setGastoInicial] = useState<GastoForm>(GASTO_VACIO);

  const [errorMontoEquipo, setErrorMontoEquipo] = useState('');
  const [errorMontoGasto, setErrorMontoGasto] = useState('');

  const queryClient = useQueryClient();

  // Si una carga falla, cada pestaña muestra su propio aviso con "Reintentar"
  const { data: equipos, isLoading: loadingEquipos, isError: errorEquipos, refetch: refetchEquipos } = useQuery<Equipo[]>(
    'equipos', 
    equiposService.getEquipos
  );
  
  const { data: gastos, isLoading: loadingGastos, isError: errorGastos, refetch: refetchGastos } = useQuery<GastoFijo[]>(
    'gastos', 
    gastosService.getGastos
  );
  
  const { data: config, isLoading: loadingConfig, isError: errorConfig, refetch: refetchConfig } = useQuery(
    'configuracion', 
    configService.getConfig,
    { retry: 1 }
  );

  const { data: costosAnalisis, isError: errorCostos, refetch: refetchCostos } = useQuery(
    'costos-analisis',
    analyticsService.getCostosAnalisis
  );

  // Fetch dólar oficial venta from API (for conversions)
  useEffect(() => {
    obtenerVenta('oficial')
      .then(setDolarOficialVenta)
      .catch(() => setErrorCotizacion(true));
    obtenerVenta('blue')
      .then(setDolarBlue)
      .catch(() => setDolarBlue(null));
  }, []);

  const cotizacion = dolarOficialVenta || config?.tipo_cambio_usd_ars || COTIZACION_ESTIMADA;
  const formatearEnMoneda = (monto: number) =>
    verEnMoneda === 'USD' ? `USD ${formatMontoAR(monto)}` : formatPesos(monto);

  // Initialize usarCostoManual from config
  useEffect(() => {
    if (config) {
      setUsarCostoManual(config.usar_costo_manual || false);
    }
  }, [config]);

  // El costo por hora y el punto de equilibrio se calculan a partir de equipos y gastos
  const invalidarCostos = () => {
    queryClient.invalidateQueries('costos-analisis');
    queryClient.invalidateQueries('analytics-resumen');
    queryClient.invalidateQueries('analytics-kpis');
    queryClient.invalidateQueries('punto-equilibrio');
  };

  // Equipment mutations
  const createEquipoMutation = useMutation(equiposService.createEquipo, {
    onSuccess: () => {
      queryClient.invalidateQueries('equipos');
      invalidarCostos();
      setShowEquipoForm(false);
      resetEquipoForm();
      toast.success('Equipo creado correctamente');
    },
    onError: (error: any) => {
      avisarError(error, 'No pudimos crear el equipo. Revisá los datos y probá de nuevo.');
    }
  });

  const updateEquipoMutation = useMutation(
    ({ id, data }: { id: number; data: CostoEquipoCreate }) => equiposService.updateEquipo(id, data),
    {
      onSuccess: () => {
        queryClient.invalidateQueries('equipos');
        invalidarCostos();
        setEditingEquipo(null);
        setShowEquipoForm(false);
        resetEquipoForm();
        toast.success('Equipo actualizado correctamente');
      },
      onError: (error: any) => {
        avisarError(error, 'No pudimos actualizar el equipo. Revisá los datos y probá de nuevo.');
      }
    }
  );

  const deleteEquipoMutation = useMutation(equiposService.deleteEquipo, {
    onSuccess: () => {
      queryClient.invalidateQueries('equipos');
      invalidarCostos();
      toast.success('Equipo eliminado');
    },
    onError: (error: any) => {
      avisarError(error, 'No pudimos eliminar el equipo. Probá de nuevo.');
    }
  });

  // Expense mutations
  const createGastoMutation = useMutation(gastosService.createGasto, {
    onSuccess: () => {
      queryClient.invalidateQueries('gastos');
      invalidarCostos();
      setShowGastoForm(false);
      resetGastoForm();
      toast.success('Gasto creado correctamente');
    },
    onError: (error: any) => {
      avisarError(error, 'No pudimos crear el gasto. Revisá los datos y probá de nuevo.');
    }
  });

  const updateGastoMutation = useMutation(
    ({ id, data }: { id: number; data: GastoFijoCreate }) => gastosService.updateGasto(id, data),
    {
      onSuccess: () => {
        queryClient.invalidateQueries('gastos');
        invalidarCostos();
        setEditingGasto(null);
        setShowGastoForm(false);
        resetGastoForm();
        toast.success('Gasto actualizado correctamente');
      },
      onError: (error: any) => {
        avisarError(error, 'No pudimos actualizar el gasto. Revisá los datos y probá de nuevo.');
      }
    }
  );

  const deleteGastoMutation = useMutation(gastosService.deleteGasto, {
    onSuccess: () => {
      queryClient.invalidateQueries('gastos');
      invalidarCostos();
      toast.success('Gasto eliminado');
    },
    onError: (error: any) => {
      avisarError(error, 'No pudimos eliminar el gasto. Probá de nuevo.');
    }
  });

  // Config mutation
  const updateConfigMutation = useMutation(configService.updateConfig, {
    onSuccess: () => {
      queryClient.invalidateQueries('configuracion');
      invalidarCostos();
      toast.success('Parámetros actualizados correctamente');
    },
    onError: (error: any) => {
      avisarError(error, 'No pudimos guardar los parámetros. Probá de nuevo.');
    }
  });

  const resetEquipoForm = () => {
    setEquipoForm(EQUIPO_VACIO);
    setEquipoInicial(EQUIPO_VACIO);
    setErrorMontoEquipo('');
  };

  const resetGastoForm = () => {
    setGastoForm(GASTO_VACIO);
    setGastoInicial(GASTO_VACIO);
    setErrorMontoGasto('');
  };

  const guardandoEquipo = createEquipoMutation.isLoading || updateEquipoMutation.isLoading;
  const guardandoGasto = createGastoMutation.isLoading || updateGastoMutation.isLoading;

  const confirmarDescarte = () =>
    confirmDialog({
      title: '¿Descartar los cambios?',
      message: 'Lo que escribiste no se va a guardar.',
      confirmLabel: 'Descartar',
      cancelLabel: 'Seguir editando',
      tone: 'danger'
    });

  const cerrarEquipoForm = async () => {
    if (guardandoEquipo) return;
    if (!mismoContenido(equipoForm, equipoInicial) && !(await confirmarDescarte())) return;
    setShowEquipoForm(false);
    setEditingEquipo(null);
    resetEquipoForm();
  };

  const cerrarGastoForm = async () => {
    if (guardandoGasto) return;
    if (!mismoContenido(gastoForm, gastoInicial) && !(await confirmarDescarte())) return;
    setShowGastoForm(false);
    setEditingGasto(null);
    resetGastoForm();
  };

  const validarMontoEquipo = (): number | null => {
    const monto = parseMontoAR(equipoForm.monto_compra_usd);
    const valido = monto !== null && monto > 0;
    setErrorMontoEquipo(valido ? '' : 'Ingresá un precio mayor a cero. Ej: 1.500,50');
    return valido ? monto : null;
  };

  const validarMontoGasto = (): number | null => {
    const monto = parseMontoAR(gastoForm.monto_mensual);
    const valido = monto !== null && monto >= 0;
    setErrorMontoGasto(valido ? '' : 'Ingresá un monto válido. Ej: 150.000 o 150.000,50');
    return valido ? monto : null;
  };

  const handleEquipoSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const monto = validarMontoEquipo();
    if (monto === null) return;

    // Fix date timezone issue
    const dataToSubmit = {
      ...equipoForm,
      monto_compra_usd: monto,
      anios_vida_util: Number(equipoForm.anios_vida_util),
      fecha_compra: dateInputToISO(equipoForm.fecha_compra) || equipoForm.fecha_compra
    };
    
    if (editingEquipo) {
      updateEquipoMutation.mutate({ id: editingEquipo.id, data: dataToSubmit });
    } else {
      createEquipoMutation.mutate(dataToSubmit);
    }
  };

  const handleGastoSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const monto = validarMontoGasto();
    if (monto === null) return;

    const dataToSubmit = { ...gastoForm, monto_mensual: monto };
    if (editingGasto) {
      updateGastoMutation.mutate({ id: editingGasto.id, data: dataToSubmit });
    } else {
      createGastoMutation.mutate(dataToSubmit);
    }
  };

  const handleEditEquipo = (equipo: Equipo) => {
    const datos: EquipoForm = {
      nombre_equipo: equipo.nombre_equipo,
      monto_compra_usd: formatMontoAR(equipo.monto_compra_usd),
      anios_vida_util: String(equipo.anios_vida_util),
      fecha_compra: isoToDateInput(equipo.fecha_compra),
      observaciones: equipo.observaciones || ''
    };
    setEditingEquipo(equipo);
    setEquipoForm(datos);
    setEquipoInicial(datos);
    setErrorMontoEquipo('');
    setShowEquipoForm(true);
  };

  const handleEditGasto = (gasto: GastoFijo) => {
    const datos: GastoForm = {
      concepto: gasto.concepto,
      monto_mensual: formatMontoAR(gasto.monto_mensual),
      moneda: gasto.moneda
    };
    setEditingGasto(gasto);
    setGastoForm(datos);
    setGastoInicial(datos);
    setErrorMontoGasto('');
    setShowGastoForm(true);
  };

  const handleDeleteEquipo = async ({ id, nombre_equipo }: Equipo) => {
    if (await confirmDialog({ title: `¿Eliminar "${nombre_equipo}"?`, message: 'Deja de contarse en tus costos.', confirmLabel: 'Eliminar', tone: 'danger' })) {
      deleteEquipoMutation.mutate(id);
    }
  };

  const handleDeleteGasto = async ({ id, concepto }: GastoFijo) => {
    if (await confirmDialog({ title: `¿Eliminar "${concepto}"?`, message: 'Deja de contarse en tus costos fijos.', confirmLabel: 'Eliminar', tone: 'danger' })) {
      deleteGastoMutation.mutate(id);
    }
  };

  // Show loading only if all are loading for the first time
  if (loadingEquipos && loadingGastos && loadingConfig) return <LoadingSpinner />;

  return (
    <div className="space-y-6">
      {/* Premium Header */}
      <motion.div
        initial={{ opacity: 0, y: -20 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.5 }}
        className="relative overflow-hidden bg-gradient-dental rounded-3xl p-8 text-white shadow-glow-dental"
      >
        <div className="absolute top-0 right-0 w-64 h-64 bg-white/10 rounded-full blur-3xl"></div>
        <div className="absolute bottom-0 left-0 w-48 h-48 bg-white/5 rounded-full blur-2xl"></div>
        <div className="relative flex items-center space-x-4">
          <div className="bg-white/20 rounded-2xl p-4 backdrop-blur-sm">
            <Settings className="h-8 w-8" />
          </div>
          <div>
            <motion.h1
              initial={{ opacity: 0, x: -20 }}
              animate={{ opacity: 1, x: 0 }}
              transition={{ delay: 0.2 }}
              className="text-3xl sm:text-4xl font-bold flex items-center gap-2"
            >
              <Sparkles className="h-8 w-8 animate-pulse" />
              Configuración de Costos
            </motion.h1>
            <motion.p
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              transition={{ delay: 0.3 }}
              className="text-white/90 mt-1 text-lg"
            >
              Gestioná equipos y gastos fijos para el análisis de costos
            </motion.p>
          </div>
        </div>
      </motion.div>

      {/* Currency Toggle - Only show on equipos and gastos tabs */}
      {(activeTab === 'equipos' || activeTab === 'gastos') && (
        <AnimatedCard delay={0.05}>
          <div className="glass rounded-2xl p-4 shadow-soft border border-white/20">
            <div className="flex items-center justify-between">
              <div>
                <h3 className="font-semibold text-gray-900">Visualización de Montos</h3>
                <p className="text-sm text-gray-600">Los cálculos siempre se hacen en pesos, con el dólar oficial (venta)</p>
              </div>
              <div className="flex items-center gap-3">
                <span className={`text-sm font-medium ${verEnMoneda === 'ARS' ? 'text-dental-600' : 'text-gray-500'}`}>
                  ARS
                </span>
                <motion.button
                  type="button"
                  role="switch"
                  aria-checked={verEnMoneda === 'USD'}
                  aria-label="Ver los montos en dólares"
                  whileTap={{ scale: 0.9 }}
                  onClick={() => setVerEnMoneda(verEnMoneda === 'ARS' ? 'USD' : 'ARS')}
                  className={`relative w-14 h-7 rounded-full transition-colors ${
                    verEnMoneda === 'USD' ? 'bg-green-500' : 'bg-gray-300'
                  }`}
                >
                  <motion.div
                    layout
                    transition={{ type: "spring", stiffness: 500, damping: 30 }}
                    className="absolute top-0.5 left-0.5 w-6 h-6 bg-white rounded-full shadow-md"
                    style={{
                      x: verEnMoneda === 'USD' ? 28 : 0
                    }}
                  />
                </motion.button>
                <span className={`text-sm font-medium ${verEnMoneda === 'USD' ? 'text-green-600' : 'text-gray-500'}`}>
                  USD
                </span>
              </div>
            </div>
            {dolarOficialVenta && (
              <div className="mt-2 text-xs text-gray-500">
                Tipo de cambio: 1 USD = {formatPesos(dolarOficialVenta)} (oficial, venta)
              </div>
            )}
            {errorCotizacion && (
              <div role="status" className="mt-3 text-sm text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2">
                No pudimos obtener la cotización de hoy. Los montos convertidos son estimados: usamos 1 USD = {formatPesos(cotizacion)}.
              </div>
            )}
          </div>
        </AnimatedCard>
      )}

      {/* Premium Tabs */}
      <AnimatedCard delay={0.1}>
        <div className="glass rounded-2xl p-2 shadow-soft border border-white/20">
          <nav className="flex space-x-2">
            <motion.button
              whileHover={{ scale: 1.01 }}
              whileTap={{ scale: 0.98 }}
              onClick={() => setActiveTab('equipos')}
              className={`flex-1 py-3 px-4 rounded-xl font-semibold text-sm transition-all flex items-center justify-center gap-2 ${
                activeTab === 'equipos'
                  ? 'bg-gradient-dental text-white shadow-lg'
                  : 'text-gray-600 hover:bg-gray-50'
              }`}
            >
              <Wrench className="h-5 w-5" />
              Equipos
            </motion.button>
            <motion.button
              whileHover={{ scale: 1.01 }}
              whileTap={{ scale: 0.98 }}
              onClick={() => setActiveTab('gastos')}
              className={`flex-1 py-3 px-4 rounded-xl font-semibold text-sm transition-all flex items-center justify-center gap-2 ${
                activeTab === 'gastos'
                  ? 'bg-gradient-dental text-white shadow-lg'
                  : 'text-gray-600 hover:bg-gray-50'
              }`}
            >
              <Building2 className="h-5 w-5" />
              Gastos Fijos
            </motion.button>
            <motion.button
              whileHover={{ scale: 1.01 }}
              whileTap={{ scale: 0.98 }}
              onClick={() => setActiveTab('parametros')}
              className={`flex-1 py-3 px-4 rounded-xl font-semibold text-sm transition-all flex items-center justify-center gap-2 ${
                activeTab === 'parametros'
                  ? 'bg-gradient-dental text-white shadow-lg'
                  : 'text-gray-600 hover:bg-gray-50'
              }`}
            >
              <Sliders className="h-5 w-5" />
              Parámetros
            </motion.button>
          </nav>
        </div>
      </AnimatedCard>

      {/* Equipment Tab */}
      {activeTab === 'equipos' && (
        <div className="space-y-6">
          <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4">
            <h2 className="text-xl sm:text-2xl font-bold gradient-text flex items-center gap-2">
              <Wrench className="h-5 w-5 sm:h-6 sm:w-6 text-dental-500" />
              Equipamiento del Consultorio
            </h2>
            <motion.button
              whileHover={{ scale: 1.01 }}
              whileTap={{ scale: 0.98 }}
              onClick={() => setShowEquipoForm(true)}
              className="btn-premium flex items-center gap-2 w-full sm:w-auto justify-center"
            >
              <Plus className="h-5 w-5" />
              Nuevo Equipo
            </motion.button>
          </div>

          {/* Equipment Form Modal */}
          <AnimatePresence>
          {showEquipoForm && (
            <>
              <motion.div
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                onClick={cerrarEquipoForm}
                className="fixed inset-0 bg-gray-900/50 backdrop-blur-sm z-50"
              />
              <motion.div
                initial={{ opacity: 0, scale: 0.95, y: 20 }}
                animate={{ opacity: 1, scale: 1, y: 0 }}
                exit={{ opacity: 0, scale: 0.95, y: 20 }}
                transition={{ type: 'spring', damping: 25 }}
                className="fixed inset-0 flex items-center justify-center z-50 pointer-events-none"
              >
              <div
                role="dialog"
                aria-modal="true"
                aria-label={editingEquipo ? 'Editar equipo' : 'Nuevo equipo'}
                className="glass rounded-3xl p-8 w-full max-w-md mx-4 max-h-[90vh] overflow-y-auto shadow-2xl border border-white/20 pointer-events-auto">
                <div className="flex items-center justify-between mb-6">
                  <h3 className="text-2xl font-bold gradient-text flex items-center gap-2">
                    <Sparkles className="h-6 w-6 text-dental-500" />
                    {editingEquipo ? 'Editar Equipo' : 'Nuevo Equipo'}
                  </h3>
                  <button
                    type="button"
                    onClick={cerrarEquipoForm}
                    aria-label="Cerrar"
                    title="Cerrar"
                    className="text-gray-400 hover:text-gray-600 transition-colors"
                  >
                    <X className="h-6 w-6" />
                  </button>
                </div>
                
                <form onSubmit={handleEquipoSubmit} className="space-y-4">
                  <div>
                    <label htmlFor="equipo-nombre" className="block text-sm font-medium text-gray-700 mb-1">
                      Nombre del Equipo *
                    </label>
                    <input
                      id="equipo-nombre"
                      type="text"
                      value={equipoForm.nombre_equipo}
                      onChange={(e) => setEquipoForm({ ...equipoForm, nombre_equipo: e.target.value })}
                      className="w-full px-3 py-2 border border-gray-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500"
                      placeholder="Ej: Sillón Dental"
                      required
                    />
                  </div>

                  <div>
                    <label htmlFor="equipo-monto" className="block text-sm font-medium text-gray-700 mb-1">
                      Precio pagado (USD) *
                    </label>
                    <input
                      id="equipo-monto"
                      type="text"
                      inputMode="decimal"
                      autoComplete="off"
                      value={equipoForm.monto_compra_usd}
                      onChange={(e) => {
                        setEquipoForm({ ...equipoForm, monto_compra_usd: e.target.value });
                        setErrorMontoEquipo('');
                      }}
                      onBlur={() => {
                        if (!equipoForm.monto_compra_usd.trim()) return;
                        const monto = validarMontoEquipo();
                        if (monto !== null) setEquipoForm((prev) => ({ ...prev, monto_compra_usd: formatMontoAR(monto) }));
                      }}
                      className="w-full px-3 py-2 border border-gray-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500"
                      placeholder="Ej: 1.500"
                      aria-invalid={!!errorMontoEquipo}
                      aria-describedby={errorMontoEquipo ? 'equipo-monto-error' : undefined}
                      required
                    />
                    {errorMontoEquipo && <p id="equipo-monto-error" className="form-error">{errorMontoEquipo}</p>}
                  </div>

                  <div>
                    <label htmlFor="equipo-vida-util" className="block text-sm font-medium text-gray-700 mb-1">
                      Vida Útil (años) *
                    </label>
                    <input
                      id="equipo-vida-util"
                      type="number"
                      value={equipoForm.anios_vida_util}
                      onChange={(e) => setEquipoForm({ ...equipoForm, anios_vida_util: e.target.value })}
                      className="w-full px-3 py-2 border border-gray-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500"
                      min="1"
                      max="50"
                      step="1"
                      required
                    />
                  </div>

                  <div>
                    <label htmlFor="equipo-fecha" className="block text-sm font-medium text-gray-700 mb-1">
                      Fecha de Compra *
                    </label>
                    <input
                      id="equipo-fecha"
                      type="date"
                      value={equipoForm.fecha_compra}
                      onChange={(e) => setEquipoForm({ ...equipoForm, fecha_compra: e.target.value })}
                      min="1900-01-01"
                      max={hoyLocalISO()}
                      lang="es-AR"
                      required
                      className="w-full px-3 py-2 border border-gray-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500"
                    />
                    <p className="text-xs text-gray-500 mt-1">Formato: dd/mm/aaaa</p>
                  </div>

                  <div>
                    <label htmlFor="equipo-observaciones" className="block text-sm font-medium text-gray-700 mb-1">
                      Observaciones
                    </label>
                    <textarea
                      id="equipo-observaciones"
                      value={equipoForm.observaciones}
                      onChange={(e) => setEquipoForm({ ...equipoForm, observaciones: e.target.value })}
                      className="w-full px-3 py-2 border border-gray-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500"
                      rows={3}
                    />
                  </div>

                  <div className="flex gap-3 pt-4">
                    <motion.button
                      whileHover={{ scale: 1.01 }}
                      whileTap={{ scale: 0.98 }}
                      type="submit"
                      disabled={guardandoEquipo}
                      className="flex-1 btn-premium disabled:opacity-50"
                    >
                      {guardandoEquipo ? 'Guardando...' : 'Guardar'}
                    </motion.button>
                    <motion.button
                      whileHover={{ scale: 1.01 }}
                      whileTap={{ scale: 0.98 }}
                      type="button"
                      onClick={cerrarEquipoForm}
                      className="flex-1 bg-gray-200 hover:bg-gray-300 text-gray-700 py-3 px-4 rounded-xl transition-colors font-medium"
                    >
                      Cancelar
                    </motion.button>
                  </div>
                </form>
              </div>
              </motion.div>
            </>
          )}
          </AnimatePresence>

          {/* Equipment List */}
          {loadingEquipos ? (
            <LoadingSpinner className="py-16" />
          ) : errorEquipos && !equipos ? (
            <ErrorDeCarga texto="No pudimos cargar tus equipos." onReintentar={() => refetchEquipos()} />
          ) : (
          <div>
            <div className="mb-6">
              <h3 className="text-2xl font-bold gradient-text mb-2">Equipos Registrados</h3>
              <p className="text-gray-600">Gestioná el equipamiento de tu consultorio ({equipos?.length || 0} {equipos?.length === 1 ? 'equipo' : 'equipos'})</p>
            </div>
            
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
              {equipos?.map((equipo, index) => (
                <AnimatedCard key={equipo.id} delay={Math.min(index, 8) * 0.03}>
                  <motion.div
                    whileHover={{ y: -5, boxShadow: "0 20px 40px rgba(0,0,0,0.1)" }}
                    className="bg-white rounded-2xl shadow-lg overflow-hidden border-2 border-transparent hover:border-dental-400 transition-all duration-300"
                  >
                    {/* Header con gradiente */}
                    <div className="bg-gradient-dental p-4 relative overflow-hidden">
                      <div className="absolute top-0 right-0 w-32 h-32 bg-white opacity-10 rounded-full -mr-16 -mt-16"></div>
                      <div className="relative z-10">
                        <div className="flex items-center justify-between mb-2">
                          <Wrench className="h-6 w-6 text-white" />
                          <span className={`px-3 py-1 rounded-full text-xs font-bold ${
                            equipo.activo 
                              ? 'bg-green-400 text-green-900' 
                              : 'bg-gray-400 text-gray-900'
                          }`}>
                            {equipo.activo ? 'Activo' : 'Inactivo'}
                          </span>
                        </div>
                        <h4 className="text-xl font-bold text-white truncate">{equipo.nombre_equipo}</h4>
                      </div>
                    </div>

                    {/* Contenido */}
                    <div className="p-5">
                      {/* Monto destacado */}
                      <div className="mb-4 text-center py-3 bg-gradient-to-br from-green-50 to-emerald-50 rounded-xl border border-green-200">
                        <div className="text-3xl font-bold text-green-600">
                          {formatearEnMoneda(verEnMoneda === 'USD' ? equipo.monto_compra_usd : equipo.monto_compra_usd * cotizacion)}
                        </div>
                        <div className="text-xs text-green-700 font-medium uppercase tracking-wide">
                          {verEnMoneda === 'USD' ? 'Dólares' : 'Pesos'}
                        </div>
                      </div>

                      {/* Información */}
                      <div className="space-y-2 mb-4">
                        <div className="flex items-center gap-2 text-sm text-gray-600">
                          <Clock className="h-4 w-4 text-dental-500" />
                          <span className="font-medium">{equipo.anios_vida_util} años</span>
                          <span className="text-gray-400">de vida útil</span>
                        </div>
                        <div className="flex items-center gap-2 text-sm text-gray-600">
                          <Settings className="h-4 w-4 text-dental-500" />
                          <span>{formatDateToDDMMYYYY(equipo.fecha_compra)}</span>
                        </div>
                      </div>

                      {equipo.observaciones && (
                        <div className="mb-4 p-3 bg-gray-50 rounded-lg border border-gray-200">
                          <p className="text-xs text-gray-600 line-clamp-2">{equipo.observaciones}</p>
                        </div>
                      )}

                      {/* Acciones */}
                      <div className="flex gap-2">
                        <motion.button
                          whileHover={{ scale: 1.01 }}
                          whileTap={{ scale: 0.98 }}
                          onClick={() => handleEditEquipo(equipo)}
                          className="flex-1 bg-blue-50 text-blue-600 hover:bg-blue-100 font-medium py-2 px-3 rounded-lg transition-colors text-sm"
                        >
                          Editar
                        </motion.button>
                        <motion.button
                          whileHover={{ scale: 1.01 }}
                          whileTap={{ scale: 0.98 }}
                          onClick={() => handleDeleteEquipo(equipo)}
                          disabled={deleteEquipoMutation.isLoading}
                          aria-label={`Eliminar ${equipo.nombre_equipo}`}
                          title="Eliminar"
                          className="bg-red-50 text-red-600 hover:bg-red-100 font-medium py-2 px-3 rounded-lg transition-colors text-sm disabled:opacity-50"
                        >
                          <Trash2 className="h-4 w-4" />
                        </motion.button>
                      </div>
                    </div>
                  </motion.div>
                </AnimatedCard>
              ))}
            </div>

            {/* Total de Equipos */}
            {equipos && equipos.length > 0 && (() => {
              // Calculate total by summing each equipment in the display currency
              const totalEnMoneda = equipos.reduce((sum, equipo) => {
                const montoEnMonedaSeleccionada = verEnMoneda === 'USD' 
                  ? equipo.monto_compra_usd 
                  : equipo.monto_compra_usd * cotizacion;
                return sum + montoEnMonedaSeleccionada;
              }, 0);
              
              return (
                <div className="mt-8 bg-white rounded-2xl shadow-lg overflow-hidden border-2 border-dental-400">
                  <div className="px-6 py-5 bg-gradient-dental">
                    <div className="flex flex-wrap justify-between items-center gap-3">
                      <span className="text-xl font-bold text-white flex items-center gap-2">
                        <Wrench className="h-6 w-6" />
                        Inversión Total en Equipamiento
                      </span>
                      <div className="text-right">
                        <div className="text-3xl font-bold text-white">
                          {formatearEnMoneda(totalEnMoneda)}
                        </div>
                        <div className="text-sm text-white/80 mt-1">
                          {equipos.length} equipo{equipos.length !== 1 ? 's' : ''} registrado{equipos.length !== 1 ? 's' : ''}
                        </div>
                      </div>
                    </div>
                  </div>
                </div>
              );
            })()}

            {equipos?.length === 0 && (
              <AnimatedCard delay={0.3}>
                <motion.div
                  initial={{ opacity: 0, scale: 0.95 }}
                  animate={{ opacity: 1, scale: 1 }}
                  transition={{ duration: 0.5 }}
                  className="text-center py-16 px-6"
                >
                  <div className="w-24 h-24 mx-auto mb-6 bg-gradient-to-br from-dental-400 to-dental-600 rounded-3xl flex items-center justify-center shadow-glow-dental">
                    <Wrench className="h-12 w-12 text-white" />
                  </div>
                  <h3 className="text-2xl font-bold gradient-text mb-3">No hay equipos registrados</h3>
                  <p className="text-gray-600 text-lg mb-6 max-w-md mx-auto">
                    Agregá equipos de tu consultorio para calcular los costos de amortización y tener un análisis financiero preciso.
                  </p>
                  <motion.button
                    whileHover={{ scale: 1.01 }}
                    whileTap={{ scale: 0.98 }}
                    onClick={() => setShowEquipoForm(true)}
                    className="btn-premium inline-flex items-center gap-2"
                  >
                    <Plus className="h-5 w-5" />
                    Agregar Primer Equipo
                  </motion.button>
                </motion.div>
              </AnimatedCard>
            )}
          </div>
          )}
        </div>
      )}

      {/* Expenses Tab */}
      {activeTab === 'gastos' && (
        <div className="space-y-6">
          <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4">
            <h2 className="text-lg sm:text-xl font-semibold">Gastos Fijos Mensuales</h2>
            <button
              onClick={() => setShowGastoForm(true)}
              className="bg-blue-600 hover:bg-blue-700 text-white px-4 py-2 rounded-lg flex items-center gap-2 w-full sm:w-auto justify-center"
            >
              Nuevo Gasto
            </button>
          </div>

          {/* Expense Form Modal */}
          {showGastoForm && (
            <div className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-50">
              <div
                role="dialog"
                aria-modal="true"
                aria-label={editingGasto ? 'Editar gasto' : 'Nuevo gasto fijo'}
                className="bg-white rounded-lg p-6 w-full max-w-md mx-4 max-h-[90vh] overflow-y-auto"
              >
                <h3 className="text-lg font-bold mb-4">
                  {editingGasto ? 'Editar Gasto' : 'Nuevo Gasto Fijo'}
                </h3>
                
                <form onSubmit={handleGastoSubmit} className="space-y-4">
                  <div>
                    <label htmlFor="gasto-concepto" className="block text-sm font-medium text-gray-700 mb-1">
                      Concepto *
                    </label>
                    <input
                      id="gasto-concepto"
                      type="text"
                      value={gastoForm.concepto}
                      onChange={(e) => setGastoForm({ ...gastoForm, concepto: e.target.value })}
                      className="w-full px-3 py-2 border border-gray-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500"
                      placeholder="Ej: Alquiler"
                      required
                    />
                  </div>

                  <div>
                    <label htmlFor="gasto-moneda" className="block text-sm font-medium text-gray-700 mb-1">
                      Moneda *
                    </label>
                    <select
                      id="gasto-moneda"
                      value={gastoForm.moneda}
                      onChange={(e) => setGastoForm({ ...gastoForm, moneda: e.target.value as 'ARS' | 'USD' })}
                      className="w-full px-3 py-2 border border-gray-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500"
                      required
                    >
                      <option value="ARS">Pesos Argentinos (ARS)</option>
                      <option value="USD">Dólares (USD)</option>
                    </select>
                  </div>

                  <div>
                    <label htmlFor="gasto-monto" className="block text-sm font-medium text-gray-700 mb-1">
                      Monto mensual ({gastoForm.moneda}) *
                    </label>
                    <input
                      id="gasto-monto"
                      type="text"
                      inputMode="decimal"
                      autoComplete="off"
                      value={gastoForm.monto_mensual}
                      onChange={(e) => {
                        setGastoForm({ ...gastoForm, monto_mensual: e.target.value });
                        setErrorMontoGasto('');
                      }}
                      onBlur={() => {
                        if (!gastoForm.monto_mensual.trim()) return;
                        const monto = validarMontoGasto();
                        if (monto !== null) setGastoForm((prev) => ({ ...prev, monto_mensual: formatMontoAR(monto) }));
                      }}
                      className="w-full px-3 py-2 border border-gray-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500"
                      placeholder="Ej: 150.000"
                      aria-invalid={!!errorMontoGasto}
                      aria-describedby={errorMontoGasto ? 'gasto-monto-error' : undefined}
                      required
                    />
                    {errorMontoGasto && <p id="gasto-monto-error" className="form-error">{errorMontoGasto}</p>}
                  </div>

                  <div className="flex gap-3 pt-4">
                    <button
                      type="submit"
                      disabled={guardandoGasto}
                      className="flex-1 bg-blue-600 hover:bg-blue-700 text-white py-2 px-4 rounded-md transition-colors disabled:opacity-50"
                    >
                      {guardandoGasto ? 'Guardando...' : 'Guardar'}
                    </button>
                    <button
                      type="button"
                      onClick={cerrarGastoForm}
                      className="flex-1 bg-gray-300 hover:bg-gray-400 text-gray-700 py-2 px-4 rounded-md transition-colors"
                    >
                      Cancelar
                    </button>
                  </div>
                </form>
              </div>
            </div>
          )}

          {/* Expenses List */}
          {loadingGastos ? (
            <LoadingSpinner className="py-16" />
          ) : errorGastos && !gastos ? (
            <ErrorDeCarga texto="No pudimos cargar tus gastos fijos." onReintentar={() => refetchGastos()} />
          ) : (
          <div className="bg-white rounded-lg shadow overflow-hidden">
            <div className="px-6 py-4 border-b border-gray-200">
              <h3 className="text-lg font-semibold">Gastos Fijos Registrados ({gastos?.length || 0})</h3>
            </div>
            
            <div className="divide-y divide-gray-200">
              {gastos?.map((gasto) => {
                // Calculate amount in desired display currency
                let montoEnMonedaSeleccionada: number;
                if (verEnMoneda === gasto.moneda) {
                  // Already in the desired currency
                  montoEnMonedaSeleccionada = gasto.monto_mensual;
                } else if (verEnMoneda === 'USD' && gasto.moneda === 'ARS') {
                  // Convert ARS to USD
                  montoEnMonedaSeleccionada = gasto.monto_mensual / cotizacion;
                } else {
                  // Convert USD to ARS
                  montoEnMonedaSeleccionada = gasto.monto_mensual * cotizacion;
                }
                
                return (
                  <div key={gasto.id} className="p-6 hover:bg-gray-50">
                    <div className="flex justify-between items-center">
                      <div className="flex-1">
                        <h4 className="text-lg font-medium text-gray-900">
                          {gasto.concepto}
                        </h4>
                        <div className="mt-1 text-2xl font-bold text-blue-600">
                          {formatearEnMoneda(montoEnMonedaSeleccionada)}/mes
                        </div>
                        <div className="mt-1 text-sm text-gray-500">
                          Anual: {formatearEnMoneda(montoEnMonedaSeleccionada * 12)}
                        </div>
                      </div>
                      <div className="flex gap-2 ml-4">
                        <button
                          onClick={() => handleEditGasto(gasto)}
                          className="text-blue-600 hover:text-blue-800 text-sm"
                        >
                          Editar
                        </button>
                        <button
                          onClick={() => handleDeleteGasto(gasto)}
                          disabled={deleteGastoMutation.isLoading}
                          className="text-red-600 hover:text-red-800 text-sm disabled:opacity-50"
                        >
                          Eliminar
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>

            {gastos && gastos.length > 0 && (() => {
              // Calculate total by summing each expense in the display currency
              const totalEnMoneda = gastos.reduce((sum, gasto) => {
                let montoEnMonedaSeleccionada: number;
                if (verEnMoneda === gasto.moneda) {
                  // Already in the desired currency
                  montoEnMonedaSeleccionada = gasto.monto_mensual;
                } else if (verEnMoneda === 'USD' && gasto.moneda === 'ARS') {
                  // Convert ARS to USD
                  montoEnMonedaSeleccionada = gasto.monto_mensual / cotizacion;
                } else {
                  // Convert USD to ARS
                  montoEnMonedaSeleccionada = gasto.monto_mensual * cotizacion;
                }
                return sum + montoEnMonedaSeleccionada;
              }, 0);
              
              return (
                <div className="px-6 py-4 bg-gray-50 border-t border-gray-200">
                  <div className="flex justify-between items-center">
                    <span className="text-lg font-semibold text-gray-900">Total Gastos Fijos:</span>
                    <div className="text-right">
                      <div className="text-2xl font-bold text-blue-600">
                        {formatearEnMoneda(totalEnMoneda)}/mes
                      </div>
                      <div className="text-sm text-gray-500">
                        {formatearEnMoneda(totalEnMoneda * 12)}/año
                      </div>
                    </div>
                  </div>
                </div>
              );
            })()}

            {gastos?.length === 0 && (
              <AnimatedCard delay={0.3}>
                <motion.div
                  initial={{ opacity: 0, scale: 0.95 }}
                  animate={{ opacity: 1, scale: 1 }}
                  transition={{ duration: 0.5 }}
                  className="text-center py-16 px-6"
                >
                  <div className="w-24 h-24 mx-auto mb-6 bg-gradient-to-br from-purple-400 to-purple-600 rounded-3xl flex items-center justify-center shadow-lg">
                    <Building2 className="h-12 w-12 text-white" />
                  </div>
                  <h3 className="text-2xl font-bold gradient-text mb-3">No hay gastos fijos registrados</h3>
                  <p className="text-gray-600 text-lg mb-6 max-w-md mx-auto">
                    Registrá tus gastos fijos mensuales (alquiler, servicios, etc.) para calcular los costos operativos reales de tu consultorio.
                  </p>
                  <motion.button
                    whileHover={{ scale: 1.01 }}
                    whileTap={{ scale: 0.98 }}
                    onClick={() => setShowGastoForm(true)}
                    className="btn-premium inline-flex items-center gap-2"
                  >
                    <Plus className="h-5 w-5" />
                    Agregar Primer Gasto
                  </motion.button>
                </motion.div>
              </AnimatedCard>
            )}
          </div>
          )}
        </div>
      )}

      {/* Parameters Tab */}
      {activeTab === 'parametros' && (
        loadingConfig ? (
          <LoadingSpinner className="py-16" />
        ) : errorConfig && !config ? (
          // Sin la configuración real, guardar pisaría lo que ya tenía con valores por defecto
          <ErrorDeCarga texto="No pudimos cargar tus parámetros." onReintentar={() => refetchConfig()} />
        ) : (
          <>
            {errorCostos && !costosAnalisis && (
              <ErrorDeCarga texto="No pudimos calcular tu costo por hora." onReintentar={() => refetchCostos()} />
            )}
            <ParametrosTab
              config={config}
              costosAnalisis={costosAnalisis}
              dolarBlue={dolarBlue}
              usarCostoManual={usarCostoManual}
              setUsarCostoManual={setUsarCostoManual}
              updateConfigMutation={updateConfigMutation}
            />
          </>
        )
      )}
    </div>
  );
};

export default ConfiguracionPage;