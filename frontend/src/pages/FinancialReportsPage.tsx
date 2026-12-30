import React, { useEffect, useState, useMemo } from 'react';
import { useQuery } from 'react-query';
import { TrendingUp, DollarSign, Calendar, PieChart, BarChart3, Download, Sparkles, ArrowUpDown, AlertCircle, RefreshCw } from 'lucide-react';
import LoadingSpinner from '@/components/LoadingSpinner';
import AnimatedCard from '@/components/AnimatedCard';
import { motion } from 'framer-motion';
import { consultasService, analyticsService } from '@/services';
import { gastosService } from '@/services/gastos';
import { fechaLocalISO, hoyLocalISO, parseFechaLocal } from '@/utils/fechas';

interface MonthlyPL {
  month: string;
  monthKey?: string; // For proper chronological sorting
  ingresos: number;
  gastos_fijos: number;
  gastos_equipos: number;
  utilidad_bruta: number;
  margen_porcentaje: number;
  consultas_count: number;
}

interface CashFlowData {
  month: string;
  ingresos: number;
  gastos: number;
  flujo_neto: number;
  acumulado: number;
}

// Máximo que devuelve el backend en un solo pedido.
const LIMITE_PRESTACIONES = 10000;

// Rango del período como fechas YYYY-MM-DD: es lo que recibe la API y se compara como texto.
const getPeriodRange = (periodo: string, custom: { from: string; to: string }): { from?: string; to?: string } => {
  const now = new Date();
  const primerDia = (mesesAtras: number) =>
    fechaLocalISO(new Date(now.getFullYear(), now.getMonth() - mesesAtras, 1));

  switch (periodo) {
    case 'lastmonth':
      return { from: primerDia(1), to: fechaLocalISO(new Date(now.getFullYear(), now.getMonth(), 0)) };
    case 'custom':
      return { from: custom.from || undefined, to: custom.to || undefined };
    case '3months':
      return { from: primerDia(3) };
    case '6months':
      return { from: primerDia(6) };
    case '12months':
      return { from: primerDia(12) };
    default:
      return {};
  }
};

// Claves YYYY-MM de todos los meses entre dos meses, incluidos ambos.
const mesesEntre = (desde: string, hasta: string): string[] => {
  const meses: string[] = [];
  let [anio, mes] = desde.split('-').map(Number);
  let clave = desde;
  while (clave <= hasta) {
    meses.push(clave);
    mes += 1;
    if (mes > 12) {
      mes = 1;
      anio += 1;
    }
    clave = `${String(anio).padStart(4, '0')}-${String(mes).padStart(2, '0')}`;
  }
  return meses;
};

const nombreMes = (clave: string): string =>
  parseFechaLocal(`${clave}-01`)?.toLocaleDateString('es-AR', { year: 'numeric', month: 'long' }) ?? clave;

const FinancialReportsPage: React.FC = () => {
  const [selectedPeriod, setSelectedPeriod] = useState('6months');
  const [customFrom, setCustomFrom] = useState('');
  const [customTo, setCustomTo] = useState('');
  const [customAplicado, setCustomAplicado] = useState({ from: '', to: '' });
  const [reportType, setReportType] = useState<'pl' | 'cashflow' | 'profitability'>('pl');
  const [sortBy, setSortBy] = useState<'month' | 'ingresos' | 'utilidad' | 'margen'>('month');
  const [sortOrder, setSortOrder] = useState<'asc' | 'desc'>('desc');

  // Al escribir una fecha a mano el campo pasa por años incompletos (0002, 0020...):
  // esperar a que termine antes de pedir los datos.
  useEffect(() => {
    const timer = setTimeout(() => setCustomAplicado({ from: customFrom, to: customTo }), 500);
    return () => clearTimeout(timer);
  }, [customFrom, customTo]);

  const { from, to } = getPeriodRange(selectedPeriod, customAplicado);

  // Fetch consultations for financial analysis
  const consultasQuery = useQuery(
    ['consultas-financial', from ?? null, to ?? null],
    () => consultasService.getConsultas({ limit: LIMITE_PRESTACIONES, from, to }),
    { keepPreviousData: true }
  );

  // Primera prestación cargada en la cuenta: los meses anteriores no se cuentan,
  // porque sumarían gastos fijos de cuando todavía no se usaba Manny.
  const primeraQuery = useQuery(['consultas-financial', 'primera'], () =>
    consultasService.getConsultas({ limit: 1, order_by: 'fecha_consulta' })
  );

  // Mismas claves que usan Configuración, Calculadora e Inicio, para compartir los datos
  const costosQuery = useQuery('costos-analisis', analyticsService.getCostosAnalisis);
  const gastosQuery = useQuery('gastos', gastosService.getGastos);

  const consultasData = consultasQuery.data;
  const costAnalysis = costosQuery.data;
  const gastosData = gastosQuery.data;
  const primerMesCuenta = primeraQuery.data?.data[0]?.fecha_consulta.slice(0, 7);

  const consultasPrincipales = [consultasQuery, costosQuery, gastosQuery];
  const isLoading = consultasPrincipales.some((q) => q.isLoading) || primeraQuery.isLoading;
  const hayError = consultasPrincipales.some((q) => q.isError && !q.data);
  // Mientras llega un período nuevo, `consultasData` todavía es la del anterior.
  const cambiandoPeriodo = consultasQuery.isPreviousData;
  const reporteListo = !hayError && !cambiandoPeriodo;
  const truncado = reporteListo && !!consultasData && consultasData.total > consultasData.data.length;

  const reintentar = () => {
    consultasPrincipales.filter((q) => q.isError).forEach((q) => q.refetch());
  };

  // Calculate monthly P&L
  const monthlyPL = useMemo((): MonthlyPL[] => {
    if (!consultasData?.data || !costAnalysis || !gastosData) return [];

    const monthlyData: { [key: string]: MonthlyPL } = {};
    // Calculate real monthly fixed costs from gastos fijos
    const monthlyFixedCost = gastosData
      .filter(g => g.activo)
      .reduce((sum, g) => sum + (g.monto_mensual_ars ?? 0), 0);
    const hourlyEquipmentCost = costAnalysis.costo_hora_ars || 0;

    const agregarMes = (monthKey: string) => {
      if (!monthlyData[monthKey]) {
        monthlyData[monthKey] = {
          month: nombreMes(monthKey),
          monthKey,
          ingresos: 0,
          gastos_fijos: monthlyFixedCost,
          gastos_equipos: 0,
          utilidad_bruta: 0,
          margen_porcentaje: 0,
          consultas_count: 0
        };
      }
      return monthlyData[monthKey];
    };

    consultasData.data.forEach(consulta => {
      const month = agregarMes(consulta.fecha_consulta.slice(0, 7));
      month.ingresos += consulta.monto_abonado ?? consulta.monto_ars;
      month.gastos_equipos += hourlyEquipmentCost * 1; // Assume 1 hour per consultation
      month.consultas_count += 1;
    });

    // Los meses del período sin prestaciones también tienen gastos fijos. Si faltan prestaciones por
    // el límite, se arranca en el primer mes recibido: los anteriores parecerían vacíos sin serlo.
    const primerMesRecibido = Object.keys(monthlyData).sort()[0];
    const incompleto = consultasData.total > consultasData.data.length;
    let primerMes = incompleto ? primerMesRecibido : primerMesCuenta ?? primerMesRecibido;
    // Una fecha mal cargada (año 0202) no tiene que generar miles de meses.
    if (primerMes && primerMes < '2000-01') primerMes = '2000-01';
    if (primerMes) {
      const mesActual = hoyLocalISO().slice(0, 7);
      const desde = from && from.slice(0, 7) > primerMes ? from.slice(0, 7) : primerMes;
      const hasta = to && to.slice(0, 7) < mesActual ? to.slice(0, 7) : mesActual;
      mesesEntre(desde, hasta).forEach(agregarMes);
    }

    // Calculate final metrics
    Object.values(monthlyData).forEach(month => {
      const totalGastos = month.gastos_fijos + month.gastos_equipos;
      month.utilidad_bruta = month.ingresos - totalGastos;
      month.margen_porcentaje = month.ingresos > 0 ? (month.utilidad_bruta / month.ingresos) * 100 : 0;
    });

    // Sort by year-month key (chronological order) - DESCENDING (newest first)
    return Object.entries(monthlyData)
      .sort(([keyA], [keyB]) => keyB.localeCompare(keyA))
      .map(([_, data]) => data);
  }, [consultasData, costAnalysis, gastosData, primerMesCuenta, from, to]);

  // Calculate cash flow
  const cashFlowData = useMemo((): CashFlowData[] => {
    let acumulado = 0;

    // El acumulado se suma del mes más viejo al más nuevo; después se vuelve al orden de la tabla.
    return [...monthlyPL]
      .reverse()
      .map(month => {
        const flujo_neto = month.utilidad_bruta;
        acumulado += flujo_neto;

        return {
          month: month.month,
          ingresos: month.ingresos,
          gastos: month.gastos_fijos + month.gastos_equipos,
          flujo_neto,
          acumulado
        };
      })
      .reverse();
  }, [monthlyPL]);

  // Calculate treatment profitability
  const treatmentProfitability = useMemo(() => {
    if (!consultasData?.data || !costAnalysis) return [];

    const treatmentData: { [key: string]: any } = {};
    const hourlyRate = costAnalysis.costo_hora_ars || 28500;

    consultasData.data.forEach(consulta => {
      const treatment = consulta.prestacion_usuario?.nombre_personalizado || 'Consulta';
      
      if (!treatmentData[treatment]) {
        treatmentData[treatment] = {
          tratamiento: treatment,
          total_revenue: 0,
          total_cost: 0,
          sessions_count: 0,
          avg_revenue: 0,
          profit_margin: null
        };
      }

      treatmentData[treatment].total_revenue += consulta.monto_abonado ?? consulta.monto_ars;
      treatmentData[treatment].total_cost += hourlyRate * 1; // Assume 1 hour per session
      treatmentData[treatment].sessions_count += 1;
    });

    return Object.values(treatmentData).map((treatment: any) => {
      treatment.avg_revenue = treatment.total_revenue / treatment.sessions_count;
      // Sin nada cobrado no hay margen que calcular (daría -Infinity): queda en null y se muestra "-"
      treatment.profit_margin = treatment.total_revenue > 0
        ? ((treatment.total_revenue - treatment.total_cost) / treatment.total_revenue) * 100
        : null;
      return treatment;
    }).sort((a: any, b: any) => (b.profit_margin ?? -Infinity) - (a.profit_margin ?? -Infinity) || 0);
  }, [consultasData, costAnalysis]);

  const masRentables = treatmentProfitability.filter((t: any) => t.profit_margin !== null).slice(0, 3);

  // El promedio cuenta solo los meses con prestaciones; un mes sin ingresos no tiene margen.
  const margenPromedio = useMemo(() => {
    const conPrestaciones = monthlyPL.filter(m => m.consultas_count > 0);
    return conPrestaciones.length
      ? conPrestaciones.reduce((sum, m) => sum + m.margen_porcentaje, 0) / conPrestaciones.length
      : 0;
  }, [monthlyPL]);

  // Sort monthly P&L data
  const sortedMonthlyPL = useMemo(() => {
    if (!monthlyPL.length) return [];
    
    return [...monthlyPL].sort((a, b) => {
      let compareA, compareB;
      
      if (sortBy === 'month') {
        // Use monthKey (YYYY-MM format) for proper chronological sorting
        compareA = a.monthKey || a.month;
        compareB = b.monthKey || b.month;
      } else if (sortBy === 'ingresos') {
        compareA = a.ingresos;
        compareB = b.ingresos;
      } else if (sortBy === 'utilidad') {
        compareA = a.utilidad_bruta;
        compareB = b.utilidad_bruta;
      } else { // margen
        compareA = a.margen_porcentaje;
        compareB = b.margen_porcentaje;
      }
      
      if (compareA < compareB) return sortOrder === 'asc' ? -1 : 1;
      if (compareA > compareB) return sortOrder === 'asc' ? 1 : -1;
      return 0;
    });
  }, [monthlyPL, sortBy, sortOrder]);

  const downloadReport = () => {
    let csvContent = '';
    let filename = '';

    if (reportType === 'pl') {
      csvContent = 'Mes,Ingresos,Gastos Fijos,Gastos Equipos,Utilidad Bruta,Margen %,Prestaciones\n';
      monthlyPL.forEach(row => {
        csvContent += `${row.month},${row.ingresos},${row.gastos_fijos},${row.gastos_equipos},${row.utilidad_bruta},${row.ingresos > 0 ? row.margen_porcentaje.toFixed(2) : ''},${row.consultas_count}\n`;
      });
      filename = 'reporte_pyg.csv';
    } else if (reportType === 'cashflow') {
      csvContent = 'Mes,Ingresos,Gastos,Flujo Neto,Acumulado\n';
      cashFlowData.forEach(row => {
        csvContent += `${row.month},${row.ingresos},${row.gastos},${row.flujo_neto},${row.acumulado}\n`;
      });
      filename = 'flujo_caja.csv';
    } else {
      csvContent = 'Tratamiento,Ingresos Totales,Costos Totales,Prestaciones,Ingreso Promedio,Margen %\n';
      treatmentProfitability.forEach((row: any) => {
        csvContent += `"${row.tratamiento.replace(/"/g, '""')}",${row.total_revenue},${row.total_cost},${row.sessions_count},${row.avg_revenue.toFixed(0)},${row.profit_margin === null ? '' : row.profit_margin.toFixed(2)}\n`;
      });
      filename = 'rentabilidad_tratamientos.csv';
    }

    const blob = new Blob([csvContent], { type: 'text/csv' });
    const url = window.URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.click();
    window.URL.revokeObjectURL(url);
  };

  if (isLoading) {
    return (
      <div className="flex items-center justify-center h-64">
        <LoadingSpinner size="lg" />
      </div>
    );
  }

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
        <div className="relative flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
          <div className="flex items-center space-x-4">
            <div className="bg-white/20 rounded-2xl p-4 backdrop-blur-sm">
              <TrendingUp className="h-8 w-8" />
            </div>
            <div>
              <motion.h1
                initial={{ opacity: 0, x: -20 }}
                animate={{ opacity: 1, x: 0 }}
                transition={{ delay: 0.2 }}
                className="text-3xl sm:text-4xl font-bold flex items-center gap-2"
              >
                <Sparkles className="h-8 w-8 animate-pulse" />
                Reportes Financieros
              </motion.h1>
              <motion.p
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                transition={{ delay: 0.3 }}
                className="text-white/90 mt-1 text-lg"
              >
                Análisis detallado de ingresos, gastos y rentabilidad
              </motion.p>
            </div>
          </div>
          <motion.button
            whileHover={{ scale: 1.01 }}
            whileTap={{ scale: 0.98 }}
            onClick={downloadReport}
            disabled={!reporteListo}
            className="btn-premium flex items-center space-x-2 disabled:opacity-50"
          >
            <Download className="h-5 w-5" />
            <span>Descargar Reporte</span>
          </motion.button>
        </div>
      </motion.div>

      {/* Controls */}
      <AnimatedCard delay={0.1}>
        <div className="glass rounded-2xl p-6 shadow-soft border border-white/20">
        <div className="flex flex-col sm:flex-row gap-6">
          <div className="flex-1">
            <label className="block text-base font-semibold text-gray-800 mb-3 flex items-center gap-2">
              <BarChart3 className="h-5 w-5 text-dental-500" />
              Tipo de Reporte
            </label>
            <div className="flex flex-wrap gap-3">
              <motion.button
                whileHover={{ scale: 1.01 }}
                whileTap={{ scale: 0.98 }}
                onClick={() => setReportType('pl')}
                className={`px-5 py-3 rounded-xl text-sm font-semibold transition-all shadow-md ${
                  reportType === 'pl' 
                    ? 'bg-gradient-dental text-white shadow-lg shadow-dental-500/30' 
                    : 'bg-white text-gray-700 hover:bg-gray-50 border border-gray-200'
                }`}
              >
                Resultados Mensuales
              </motion.button>
              <motion.button
                whileHover={{ scale: 1.01 }}
                whileTap={{ scale: 0.98 }}
                onClick={() => setReportType('cashflow')}
                className={`px-5 py-3 rounded-xl text-sm font-semibold transition-all shadow-md ${
                  reportType === 'cashflow' 
                    ? 'bg-gradient-dental text-white shadow-lg shadow-dental-500/30' 
                    : 'bg-white text-gray-700 hover:bg-gray-50 border border-gray-200'
                }`}
              >
                Flujo de Caja
              </motion.button>
              <motion.button
                whileHover={{ scale: 1.01 }}
                whileTap={{ scale: 0.98 }}
                onClick={() => setReportType('profitability')}
                className={`px-5 py-3 rounded-xl text-sm font-semibold transition-all shadow-md ${
                  reportType === 'profitability' 
                    ? 'bg-gradient-dental text-white shadow-lg shadow-dental-500/30' 
                    : 'bg-white text-gray-700 hover:bg-gray-50 border border-gray-200'
                }`}
              >
                Rentabilidad
              </motion.button>
            </div>
          </div>
          <div className={selectedPeriod === 'custom' ? 'sm:w-auto' : 'sm:w-64'}>
            <label className="block text-base font-semibold text-gray-800 mb-3 flex items-center gap-2">
              <Calendar className="h-5 w-5 text-dental-500" />
              Período
            </label>
            <div className="flex flex-col sm:flex-row gap-3">
              <div className="relative sm:w-64">
                <select
                  value={selectedPeriod}
                  onChange={(e) => {
                    const value = e.target.value;
                    setSelectedPeriod(value);
                    if (value === 'custom' && !customFrom && !customTo) {
                      const now = new Date();
                      const from = new Date(now.getFullYear(), now.getMonth() - 1, 1);
                      const to = new Date(now.getFullYear(), now.getMonth(), 0);
                      setCustomFrom(fechaLocalISO(from));
                      setCustomTo(fechaLocalISO(to));
                      setCustomAplicado({ from: fechaLocalISO(from), to: fechaLocalISO(to) });
                    }
                  }}
                  className="form-input w-full pl-4 pr-10 py-3 text-base font-medium bg-gradient-to-r from-white to-gray-50 border border-gray-200 focus:border-dental-500 focus:ring-2 focus:ring-dental-500/20 rounded-xl shadow-md hover:shadow-lg transition-all cursor-pointer"
                >
                  <option value="lastmonth">Último mes</option>
                  <option value="3months">Últimos 3 meses</option>
                  <option value="6months">Últimos 6 meses</option>
                  <option value="12months">Último año</option>
                  <option value="all">Todo el período</option>
                  <option value="custom">Período personalizado</option>
                </select>
                <div className="absolute right-3 top-1/2 transform -translate-y-1/2 pointer-events-none">
                  <svg className="w-5 h-5 text-dental-500" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
                  </svg>
                </div>
              </div>
              {selectedPeriod === 'custom' && (
                <div className="flex gap-2">
                  <input
                    type="date"
                    value={customFrom}
                    max={customTo || undefined}
                    onChange={(e) => setCustomFrom(e.target.value)}
                    aria-label="Desde"
                    className="form-input px-3 py-3 text-sm font-medium bg-white border border-gray-200 focus:border-dental-500 rounded-xl shadow-md"
                  />
                  <input
                    type="date"
                    value={customTo}
                    min={customFrom || undefined}
                    onChange={(e) => setCustomTo(e.target.value)}
                    aria-label="Hasta"
                    className="form-input px-3 py-3 text-sm font-medium bg-white border border-gray-200 focus:border-dental-500 rounded-xl shadow-md"
                  />
                </div>
              )}
            </div>
          </div>
        </div>
        </div>
      </AnimatedCard>

      {hayError && (
        <div className="glass rounded-2xl p-8 shadow-soft border border-white/20 text-center" role="alert">
          <AlertCircle className="h-12 w-12 mx-auto mb-4 text-red-500" />
          <h3 className="text-xl font-bold text-gray-900 mb-2">No pudimos cargar el reporte</h3>
          <p className="text-gray-600 mb-6">Tus datos están guardados. Revisá la conexión y probá de nuevo.</p>
          <button type="button" onClick={reintentar} className="btn-premium inline-flex items-center gap-2">
            <RefreshCw className="h-5 w-5" />
            Reintentar
          </button>
        </div>
      )}

      {!hayError && cambiandoPeriodo && (
        <div className="flex items-center justify-center h-64">
          <LoadingSpinner size="lg" />
        </div>
      )}

      {truncado && consultasData && (
        <div
          className="flex items-start gap-3 rounded-2xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900"
          role="alert"
        >
          <AlertCircle className="h-5 w-5 flex-shrink-0 text-amber-600" />
          <p>
            Este período tiene {consultasData.total.toLocaleString('es-AR')} prestaciones y el reporte suma solo las{' '}
            {consultasData.data.length.toLocaleString('es-AR')} más recientes. Elegí un período más corto para ver los
            totales completos.
          </p>
        </div>
      )}

      {/* P&L Report */}
      {reporteListo && reportType === 'pl' && (
        <AnimatedCard delay={0.2}>
          <div className="glass rounded-2xl p-6 shadow-soft border border-white/20">
          <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between mb-4 gap-4">
            <div className="flex items-center space-x-2">
              <BarChart3 className="h-6 w-6 text-blue-600" />
              <h3 className="text-lg font-semibold">Estado de Resultados Mensual</h3>
            </div>
            <div className="flex items-center gap-2">
              <label className="text-sm font-medium text-gray-700">Ordenar por:</label>
              <select
                value={sortBy}
                onChange={(e) => setSortBy(e.target.value as 'month' | 'ingresos' | 'utilidad' | 'margen')}
                className="px-3 py-2 border border-gray-300 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-dental-500"
              >
                <option value="month">Mes</option>
                <option value="ingresos">Ingresos</option>
                <option value="utilidad">Utilidad</option>
                <option value="margen">Margen %</option>
              </select>
              <button
                onClick={() => setSortOrder(sortOrder === 'asc' ? 'desc' : 'asc')}
                className="p-2 border border-gray-300 rounded-lg hover:bg-gray-50 transition-colors"
                title={sortOrder === 'asc' ? 'Ascendente' : 'Descendente'}
                aria-label={sortOrder === 'asc' ? 'Orden ascendente' : 'Orden descendente'}
              >
                <ArrowUpDown className={`h-4 w-4 ${sortOrder === 'desc' ? 'rotate-180' : ''} transition-transform`} />
              </button>
            </div>
          </div>
          
          <div className="overflow-x-auto">
            <table className="table">
              <thead>
                <tr>
                  <th>Mes</th>
                  <th>Ingresos</th>
                  <th>Gastos Fijos</th>
                  <th>Gastos Equipos</th>
                  <th>Utilidad Bruta</th>
                  <th>Margen %</th>
                  <th>Prestaciones</th>
                </tr>
              </thead>
              <tbody>
                {sortedMonthlyPL.map((month, index) => (
                  <tr key={index}>
                    <td className="font-medium">{month.month}</td>
                    <td className="text-green-600 font-medium">
                      ${month.ingresos.toLocaleString('es-AR')}
                    </td>
                    <td className="text-red-600">
                      ${month.gastos_fijos.toLocaleString('es-AR')}
                    </td>
                    <td className="text-red-600">
                      ${month.gastos_equipos.toLocaleString('es-AR')}
                    </td>
                    <td className={`font-bold ${month.utilidad_bruta >= 0 ? 'text-green-600' : 'text-red-600'}`}>
                      ${month.utilidad_bruta.toLocaleString('es-AR')}
                    </td>
                    <td className={`font-medium ${month.ingresos > 0 ? (month.margen_porcentaje >= 0 ? 'text-green-600' : 'text-red-600') : 'text-gray-500'}`}>
                      {month.ingresos > 0 ? `${month.margen_porcentaje.toFixed(1)}%` : '-'}
                    </td>
                    <td>{month.consultas_count}</td>
                  </tr>
                ))}
                {sortedMonthlyPL.length === 0 && (
                  <tr>
                    <td colSpan={7} className="text-center text-gray-500">
                      No hay prestaciones en este período
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>

          {/* Instagram-Style Summary */}
          <div className="mt-6 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <motion.div
              whileHover={{ y: -2 }}
              className="relative overflow-hidden rounded-2xl p-6 bg-gradient-to-br from-emerald-500 via-green-600 to-teal-600 text-white shadow-xl"
            >
              <div className="absolute top-0 right-0 w-24 h-24 bg-white/10 rounded-full -mr-8 -mt-8 blur-xl"></div>
              <div className="relative z-10">
                <div className="text-xs font-medium text-white/80 mb-1">Ingresos Totales</div>
                <div className="text-2xl font-bold">
                  ${monthlyPL.reduce((sum, m) => sum + m.ingresos, 0).toLocaleString('es-AR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                </div>
              </div>
            </motion.div>
            <motion.div
              whileHover={{ y: -2 }}
              className="relative overflow-hidden rounded-2xl p-6 bg-gradient-to-br from-rose-500 via-red-600 to-pink-600 text-white shadow-xl"
            >
              <div className="absolute top-0 right-0 w-24 h-24 bg-white/10 rounded-full -mr-8 -mt-8 blur-xl"></div>
              <div className="relative z-10">
                <div className="text-xs font-medium text-white/80 mb-1">Gastos Totales</div>
                <div className="text-2xl font-bold">
                  ${monthlyPL.reduce((sum, m) => sum + m.gastos_fijos + m.gastos_equipos, 0).toLocaleString('es-AR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                </div>
              </div>
            </motion.div>
            <motion.div
              whileHover={{ y: -2 }}
              className="relative overflow-hidden rounded-2xl p-6 bg-gradient-to-br from-blue-500 via-indigo-600 to-purple-600 text-white shadow-xl"
            >
              <div className="absolute top-0 right-0 w-24 h-24 bg-white/10 rounded-full -mr-8 -mt-8 blur-xl"></div>
              <div className="relative z-10">
                <div className="text-xs font-medium text-white/80 mb-1">Utilidad Total</div>
                <div className="text-2xl font-bold">
                  ${monthlyPL.reduce((sum, m) => sum + m.utilidad_bruta, 0).toLocaleString('es-AR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                </div>
              </div>
            </motion.div>
            <motion.div
              whileHover={{ y: -2 }}
              className="relative overflow-hidden rounded-2xl p-6 bg-gradient-to-br from-purple-500 via-violet-600 to-fuchsia-600 text-white shadow-xl"
            >
              <div className="absolute top-0 right-0 w-24 h-24 bg-white/10 rounded-full -mr-8 -mt-8 blur-xl"></div>
              <div className="relative z-10">
                <div className="text-xs font-medium text-white/80 mb-1">Margen Promedio</div>
                <div className="text-3xl font-bold">
                  {margenPromedio.toFixed(1)}%
                </div>
              </div>
            </motion.div>
          </div>
          </div>
        </AnimatedCard>
      )}

      {/* Cash Flow Report */}
      {reporteListo && reportType === 'cashflow' && (
        <AnimatedCard delay={0.2}>
          <div className="glass rounded-2xl p-6 shadow-soft border border-white/20">
          <div className="flex items-center space-x-2 mb-4">
            <DollarSign className="h-6 w-6 text-green-600" />
            <h3 className="text-lg font-semibold">Flujo de Caja Mensual</h3>
          </div>
          
          <div className="overflow-x-auto">
            <table className="table">
              <thead>
                <tr>
                  <th>Mes</th>
                  <th>Ingresos</th>
                  <th>Gastos</th>
                  <th>Flujo Neto</th>
                  <th>Acumulado</th>
                </tr>
              </thead>
              <tbody>
                {cashFlowData.map((month, index) => (
                  <tr key={index}>
                    <td className="font-medium">{month.month}</td>
                    <td className="text-green-600 font-medium">
                      ${month.ingresos.toLocaleString('es-AR')}
                    </td>
                    <td className="text-red-600">
                      ${month.gastos.toLocaleString('es-AR')}
                    </td>
                    <td className={`font-bold ${month.flujo_neto >= 0 ? 'text-green-600' : 'text-red-600'}`}>
                      ${month.flujo_neto.toLocaleString('es-AR')}
                    </td>
                    <td className={`font-bold ${month.acumulado >= 0 ? 'text-green-600' : 'text-red-600'}`}>
                      ${month.acumulado.toLocaleString('es-AR')}
                    </td>
                  </tr>
                ))}
                {cashFlowData.length === 0 && (
                  <tr>
                    <td colSpan={5} className="text-center text-gray-500">
                      No hay prestaciones en este período
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
          </div>
        </AnimatedCard>
      )}

      {/* Treatment Profitability Report */}
      {reporteListo && reportType === 'profitability' && (
        <AnimatedCard delay={0.2}>
          <div className="glass rounded-2xl p-6 shadow-soft border border-white/20">
          <div className="flex items-center justify-between mb-4">
            <div className="flex items-center space-x-2">
              <PieChart className="h-6 w-6 text-purple-600" />
              <h3 className="text-lg font-semibold">Rentabilidad por Tratamiento</h3>
            </div>
            <div className="text-sm text-gray-600 bg-blue-50 px-4 py-2 rounded-lg border border-blue-200">
              <strong>Nota:</strong> Los costos se calculan usando el costo por hora configurado en <strong>Configuración → Parámetros</strong>
            </div>
          </div>
          
          <div className="overflow-x-auto">
            <table className="table">
              <thead>
                <tr>
                  <th>Tratamiento</th>
                  <th>Ingresos Totales</th>
                  <th>Costos Totales</th>
                  <th>Prestaciones</th>
                  <th>Ingreso Promedio</th>
                  <th>Margen %</th>
                </tr>
              </thead>
              <tbody>
                {treatmentProfitability.map((treatment: any, index) => (
                  <tr key={index}>
                    <td className="font-medium">{treatment.tratamiento}</td>
                    <td className="text-green-600 font-medium">
                      ${treatment.total_revenue.toLocaleString('es-AR')}
                    </td>
                    <td className="text-red-600">
                      ${treatment.total_cost.toLocaleString('es-AR')}
                    </td>
                    <td>{treatment.sessions_count}</td>
                    <td className="font-medium">
                      ${treatment.avg_revenue.toLocaleString('es-AR')}
                    </td>
                    <td className={`font-bold ${
                      treatment.profit_margin === null ? 'text-gray-500' : treatment.profit_margin >= 0 ? 'text-green-600' : 'text-red-600'
                    }`}>
                      {treatment.profit_margin === null ? '-' : `${treatment.profit_margin.toFixed(1)}%`}
                    </td>
                  </tr>
                ))}
                {treatmentProfitability.length === 0 && (
                  <tr>
                    <td colSpan={6} className="text-center text-gray-500">
                      No hay prestaciones en este período
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>

          {/* Top Performers */}
          <div className="mt-6">
            <h4 className="text-md font-semibold mb-3">Tratamientos Más Rentables</h4>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              {masRentables.map((treatment: any, index) => (
                <div key={index} className="p-4 bg-gradient-to-r from-green-50 to-blue-50 rounded-lg">
                  <div className="text-lg font-bold text-gray-900">{treatment.tratamiento}</div>
                  <div className="text-2xl font-bold text-green-600">{treatment.profit_margin.toFixed(1)}%</div>
                  <div className="text-sm text-gray-600">
                    ${treatment.avg_revenue.toLocaleString('es-AR')} promedio
                  </div>
                </div>
              ))}
            </div>
          </div>
          </div>
        </AnimatedCard>
      )}
    </div>
  );
};

export default FinancialReportsPage;
