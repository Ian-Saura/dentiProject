import React, { useState, useEffect } from 'react';
import { useMutation, useQueryClient } from 'react-query';
import { Upload, FileText, CheckCircle, AlertCircle, X, Download, Sparkles, Zap } from 'lucide-react';
import { importService } from '@/services';
import type { ResultadoImportacion } from '@/services/import';
import LoadingSpinner from '@/components/LoadingSpinner';
import AnimatedCard from '@/components/AnimatedCard';
import { confirmDialog } from '@/components/ConfirmDialog';
import { mensajeDeError } from '@/utils/errores';
import { formatPesos } from '@/utils/dinero';
import { motion } from 'framer-motion';
import toast from 'react-hot-toast';

interface ColumnMapping {
  col_paciente: string;
  col_tratamiento: string;
  col_monto: string;
  col_fecha?: string;
  col_medio_pago?: string;
}

interface ImportError {
  mensaje: string;
  /** true si no sabemos cómo terminó: el servidor puede seguir importando. */
  incierto: boolean;
}

const TAMANO_MAXIMO = 10 * 1024 * 1024; // El mismo límite que el backend
const FILAS_VISTA_PREVIA = 5;

/** Separador según el encabezado: `;` si lo usa (Excel en español), si no `,`. */
const detectarSeparador = (texto: string): string => {
  let comas = 0;
  let puntosYComa = 0;
  let entreComillas = false;
  for (const c of texto) {
    if (c === '"') entreComillas = !entreComillas;
    else if (entreComillas) continue;
    else if (c === ',') comas++;
    else if (c === ';') puntosYComa++;
    else if ((c === '\n' || c === '\r') && (comas || puntosYComa)) break;
  }
  return puntosYComa > 0 && puntosYComa >= comas ? ';' : ',';
};

/**
 * Lee un CSV respetando comillas: dentro de un campo entre comillas puede haber
 * separadores, saltos de línea y comillas escapadas (""). Saltea las filas vacías
 * y corta al llegar a `maxFilas`.
 */
const parsearCSV = (texto: string, separador: string, maxFilas: number): string[][] => {
  const filas: string[][] = [];
  let fila: string[] = [];
  let campo = '';
  let entreComillas = false;

  const cerrarFila = () => {
    fila.push(campo.trim());
    if (fila.some((celda) => celda !== '')) filas.push(fila);
    fila = [];
    campo = '';
  };

  for (let i = 0; i < texto.length && filas.length < maxFilas; i++) {
    const c = texto[i];
    if (entreComillas) {
      if (c !== '"') campo += c;
      else if (texto[i + 1] === '"') {
        campo += '"';
        i++;
      } else entreComillas = false;
    } else if (c === '"' && campo.trim() === '') {
      entreComillas = true;
      campo = '';
    } else if (c === separador) {
      fila.push(campo.trim());
      campo = '';
    } else if (c === '\n' || c === '\r') {
      cerrarFila();
    } else {
      campo += c;
    }
  }
  if (filas.length < maxFilas) cerrarFila();

  return filas;
};

/** Encabezado y primeras filas del archivo. */
const leerVistaPrevia = (contenido: string): string[][] => {
  const texto = contenido.replace(/^\uFEFF/, '');
  const separador = detectarSeparador(texto);
  const [encabezado = [], ...filas] = parsearCSV(texto, separador, FILAS_VISTA_PREVIA + 1);
  return [
    encabezado,
    // Algunos programas ponen la fila entera entre comillas; el backend también la acepta así
    ...filas.map((fila) =>
      fila.length === 1 && encabezado.length > 1 ? parsearCSV(fila[0], separador, 1)[0] ?? fila : fila
    ),
  ];
};

/** Texto del archivo: UTF-8 o, si no lo es, el formato que usa Excel en Windows. */
const leerTexto = async (file: File): Promise<string> => {
  const datos = await file.arrayBuffer();
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(datos);
  } catch {
    return new TextDecoder('windows-1252').decode(datos);
  }
};

const interpretarError = (error: any): ImportError => {
  const status = error?.response?.status;
  // Sin respuesta, o cortado por el proxy: el servidor pudo haber recibido el archivo y seguir trabajando
  if (!status || status === 502 || status === 504) {
    return {
      mensaje:
        'Se cortó la espera antes de recibir la respuesta. La importación puede seguir en curso: esperá unos minutos y revisá en Prestaciones si ya se cargaron los datos antes de volver a subir el mismo archivo.',
      incierto: true,
    };
  }
  if (status === 413) {
    return {
      mensaje: mensajeDeError(error, 'El archivo es demasiado grande. Dividilo en partes más chicas y probá de nuevo.'),
      incierto: false,
    };
  }
  return {
    mensaje: mensajeDeError(error, 'No pudimos importar el archivo. Revisá el formato y probá de nuevo.'),
    incierto: false,
  };
};

const ImportPage: React.FC = () => {
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [csvColumns, setCsvColumns] = useState<string[]>([]);
  const [columnMapping, setColumnMapping] = useState<ColumnMapping>({
    col_paciente: '',
    col_tratamiento: '',
    col_monto: '',
    col_fecha: '',
    col_medio_pago: ''
  });
  const [importResult, setImportResult] = useState<ResultadoImportacion | null>(null);
  const [importError, setImportError] = useState<ImportError | null>(null);
  const [arrastrando, setArrastrando] = useState(false);
  const [showPreview, setShowPreview] = useState(false);
  const [csvPreview, setCsvPreview] = useState<string[][]>([]);
  const queryClient = useQueryClient();

  const importMutation = useMutation(
    (data: { file: File; mapping: ColumnMapping }) => 
      importService.importCSV(data.file, data.mapping),
    {
      onSuccess: (result) => {
        if (result.error) {
          const mensaje = typeof result.error === 'string' ? result.error : 'No pudimos importar el archivo.';
          setImportError({ mensaje, incierto: false });
          toast.error(mensaje);
        } else {
          setImportResult(result);
          if (result.migrados > 0) {
            toast.success(`Listo: se importaron ${result.migrados} prestaciones`);
          } else {
            toast('No se importaron prestaciones nuevas');
          }
          // Invalidate ALL queries to refresh dashboard data
          queryClient.invalidateQueries('consultas');
          queryClient.invalidateQueries('analytics-resumen');
          queryClient.invalidateQueries('analytics-kpis');
          queryClient.invalidateQueries('costos-analisis');
          queryClient.invalidateQueries('punto-equilibrio');
          queryClient.invalidateQueries('pacientes');
        }
      },
      onError: (error: any) => {
        const detalle = interpretarError(error);
        setImportError(detalle);
        // Los errores de sesión, de servidor y de red ya los avisa el interceptor de axios
        const status = error?.response?.status;
        if (status && status < 500 && status !== 401 && status !== 403) {
          toast.error(detalle.mensaje);
        }
      }
    }
  );

  // Si el archivo se suelta fuera del recuadro, el navegador lo abriría y se perdería la pantalla
  useEffect(() => {
    const evitarApertura = (event: DragEvent) => event.preventDefault();
    window.addEventListener('dragover', evitarApertura);
    window.addEventListener('drop', evitarApertura);
    return () => {
      window.removeEventListener('dragover', evitarApertura);
      window.removeEventListener('drop', evitarApertura);
    };
  }, []);

  const cargarArchivo = async (file: File) => {
    const fileName = file.name.toLowerCase();
    if (fileName.endsWith('.xlsx') || fileName.endsWith('.xls')) {
      toast.error('Es un archivo de Excel. Guardalo como CSV y volvé a subirlo.');
      toast('En Excel: Archivo → Guardar como → CSV (delimitado por comas)', { duration: 5000 });
      return;
    }
    if (!fileName.endsWith('.csv')) {
      toast.error('Ese archivo no es un CSV. Elegí uno que termine en .csv');
      return;
    }
    if (file.size > TAMANO_MAXIMO) {
      toast.error('El archivo pesa más de 10 MB. Dividilo en partes más chicas y subilas de a una.');
      return;
    }

    try {
      const [encabezado, ...filas] = leerVistaPrevia(await leerTexto(file));
      const headers = [...new Set(encabezado.filter(Boolean))];
      if (headers.length < 3) {
        toast.error('No encontramos las columnas de paciente, tratamiento y monto. Revisá que la primera fila tenga los títulos.');
        return;
      }
      if (filas.length === 0) {
        toast.error('El archivo solo tiene los títulos: no hay filas para importar.');
        return;
      }

      setSelectedFile(file);
      setImportResult(null);
      setImportError(null);
      setCsvColumns(headers);
      setCsvPreview([encabezado, ...filas]);

      // Set default mappings if columns match common patterns
      setColumnMapping({
        col_paciente: findColumn(headers, ['paciente', 'patient', 'nombre', 'name']),
        col_tratamiento: findColumn(headers, ['tratamiento', 'treatment', 'servicio', 'service', 'prestacion', 'prestación']),
        col_monto: findColumn(headers, ['monto', 'amount', 'precio', 'price', 'total', 'importe']),
        col_fecha: findColumn(headers, ['fecha', 'date']),
        col_medio_pago: findColumn(headers, ['medio', 'pago', 'payment', 'metodo', 'método', 'forma_pago'])
      });

      toast.success(`Archivo cargado: ${headers.length} columnas detectadas`);
    } catch {
      toast.error('No pudimos leer el archivo. Revisá que sea un CSV válido.');
    }
  };

  const handleFileSelect = (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    // Permite volver a elegir el mismo archivo después de corregirlo
    event.target.value = '';
    if (file) cargarArchivo(file);
  };

  const handleDragOver = (event: React.DragEvent) => {
    event.preventDefault();
    if (importMutation.isLoading) return;
    event.dataTransfer.dropEffect = 'copy';
    setArrastrando(true);
  };

  const handleDragLeave = (event: React.DragEvent) => {
    // Pasar por encima del texto o del ícono del recuadro también dispara dragleave
    if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setArrastrando(false);
  };

  const handleDrop = (event: React.DragEvent) => {
    event.preventDefault();
    setArrastrando(false);
    if (importMutation.isLoading) return;
    const files = event.dataTransfer.files;
    if (files.length > 1) {
      toast.error('Subí un solo archivo por vez.');
    } else if (files.length === 1) {
      cargarArchivo(files[0]);
    }
  };

  const findColumn = (headers: string[], patterns: string[]): string => {
    for (const pattern of patterns) {
      const found = headers.find(h => h.toLowerCase().includes(pattern.toLowerCase()));
      if (found) return found;
    }
    return '';
  };

  const handleImport = async () => {
    if (importMutation.isLoading) return;

    if (!selectedFile) {
      toast.error('Elegí un archivo CSV');
      return;
    }

    if (!columnMapping.col_paciente || !columnMapping.col_tratamiento || !columnMapping.col_monto) {
      toast.error('Los campos Paciente, Tratamiento y Monto son obligatorios');
      return;
    }

    if (
      importError?.incierto &&
      !(await confirmDialog({
        title: '¿Volver a importar el mismo archivo?',
        message: 'La importación anterior puede seguir en curso. Antes de repetirla, revisá en Prestaciones si los datos ya se cargaron.',
        confirmLabel: 'Importar de nuevo',
      }))
    ) {
      return;
    }

    setImportError(null);
    importMutation.mutate({ file: selectedFile, mapping: columnMapping });
  };

  const resetImport = () => {
    setSelectedFile(null);
    setCsvColumns([]);
    setColumnMapping({
      col_paciente: '',
      col_tratamiento: '',
      col_monto: '',
      col_fecha: '',
      col_medio_pago: ''
    });
    setImportResult(null);
    setImportError(null);
    setShowPreview(false);
    setCsvPreview([]);
  };

  const downloadTemplate = () => {
    const template = `Fecha,Paciente,Tratamiento,Monto Total,Medio de Pago
01-03-2025,"Pérez, Juan",Consulta,"$30.000",EFECTIVO
02-03-2025,"García, María",Limpieza,"$40.000",TRANSFERENCIA
03-03-2025,"López, Carlos",Operatoria,"$60.000",TARJETA DE CREDITO
04-03-2025,Ana Martínez,Endodoncia,"$80.000",TRANSFERENCIA`;
    
    // Con BOM, Excel reconoce las tildes
    const blob = new Blob(['\uFEFF', template], { type: 'text/csv;charset=utf-8' });
    const url = window.URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'plantilla_consultas.csv';
    a.click();
    window.URL.revokeObjectURL(url);
  };

  const filasConError = importResult?.filas_con_error ?? [];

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
              <Upload className="h-8 w-8" />
            </div>
            <div>
              <motion.h1
                initial={{ opacity: 0, x: -20 }}
                animate={{ opacity: 1, x: 0 }}
                transition={{ delay: 0.2 }}
                className="text-3xl sm:text-4xl font-bold flex items-center gap-2"
              >
                <Sparkles className="h-8 w-8 animate-pulse" />
                Importar Datos CSV
              </motion.h1>
              <motion.p
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                transition={{ delay: 0.3 }}
                className="text-white/90 mt-1 text-lg"
              >
                Subí tus prestaciones anteriores y las ordenamos automáticamente
              </motion.p>
            </div>
          </div>
          <motion.button
            whileHover={{ scale: 1.01 }}
            whileTap={{ scale: 0.98 }}
            onClick={downloadTemplate}
            className="btn-premium flex items-center space-x-2 text-base"
          >
            <Download className="h-5 w-5" />
            <span>Descargar Plantilla</span>
          </motion.button>
        </div>
      </motion.div>

      {/* Premium Instructions */}
      <AnimatedCard delay={0.1}>
        <div className="glass rounded-2xl shadow-soft p-8 bg-gradient-to-br from-blue-50 via-dental-50 to-purple-50 border border-blue-200/50">
          <div className="flex items-start gap-4 mb-6">
            <div className="bg-gradient-dental rounded-2xl p-4 shadow-lg">
              <Zap className="h-8 w-8 text-white" />
            </div>
            <div>
              <h3 className="text-2xl font-bold gradient-text mb-2">
                ¡Importá tus prestaciones fácilmente!
              </h3>
              <p className="text-gray-600 text-lg">
                Subimos tu archivo CSV y lo procesamos automáticamente. Sin complicaciones.
              </p>
            </div>
          </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
          <motion.div
            initial={{ opacity: 0, x: -20 }}
            animate={{ opacity: 1, x: 0 }}
            className="bg-white/80 backdrop-blur-sm rounded-xl p-5 border border-blue-200/50 shadow-sm"
          >
            <div className="flex items-center gap-2 mb-4">
              <CheckCircle className="h-5 w-5 text-green-600" />
              <h4 className="font-bold text-gray-900 text-lg">Formatos Aceptados</h4>
            </div>
            <ul className="space-y-3 text-gray-700">
              <li className="flex items-start gap-2">
                <span className="text-dental-500 font-bold mt-0.5">•</span>
                <span><strong className="text-gray-900">Archivos:</strong> CSV, hasta 10 MB</span>
              </li>
              <li className="flex items-start gap-2">
                <span className="text-dental-500 font-bold mt-0.5">•</span>
                <span><strong className="text-gray-900">Nombres:</strong> "García, Juan" (usar comillas si tiene comas)</span>
              </li>
              <li className="flex items-start gap-2">
                <span className="text-dental-500 font-bold mt-0.5">•</span>
                <span><strong className="text-gray-900">Montos:</strong> $30.000 · 30000 · 30.000,50</span>
              </li>
              <li className="flex items-start gap-2">
                <span className="text-dental-500 font-bold mt-0.5">•</span>
                <span><strong className="text-gray-900">Fechas:</strong> DD-MM-AAAA o DD/MM/AAAA</span>
              </li>
              <li className="flex items-start gap-2">
                <span className="text-dental-500 font-bold mt-0.5">•</span>
                <span><strong className="text-gray-900">Pagos:</strong> Efectivo, Transferencia, etc.</span>
              </li>
            </ul>
          </motion.div>

          <motion.div
            initial={{ opacity: 0, x: 20 }}
            animate={{ opacity: 1, x: 0 }}
            className="bg-white/80 backdrop-blur-sm rounded-xl p-5 border border-purple-200/50 shadow-sm"
          >
            <div className="flex items-center gap-2 mb-4">
              <Sparkles className="h-5 w-5 text-blue-600" />
              <h4 className="font-bold text-gray-900 text-lg">Procesamiento Inteligente</h4>
            </div>
            <ul className="space-y-3 text-gray-700">
              <li className="flex items-start gap-2">
                <span className="text-purple-500 font-bold mt-0.5">•</span>
                <span><strong className="text-gray-900">Nombres:</strong> Normalización automática</span>
              </li>
              <li className="flex items-start gap-2">
                <span className="text-purple-500 font-bold mt-0.5">•</span>
                <span><strong className="text-gray-900">Tratamientos:</strong> Capitalización inteligente</span>
              </li>
              <li className="flex items-start gap-2">
                <span className="text-purple-500 font-bold mt-0.5">•</span>
                <span><strong className="text-gray-900">Montos:</strong> Extracción numérica</span>
              </li>
              <li className="flex items-start gap-2">
                <span className="text-purple-500 font-bold mt-0.5">•</span>
                <span><strong className="text-gray-900">Fechas:</strong> Detección automática</span>
              </li>
            </ul>
          </motion.div>
        </div>

        <motion.div
          initial={{ opacity: 0, y: 20 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ delay: 0.2 }}
          className="mt-6 bg-gradient-to-r from-green-50 to-emerald-50 border border-green-200/50 rounded-xl p-4"
        >
          <div className="flex items-start gap-3">
            <CheckCircle className="h-5 w-5 text-green-600 flex-shrink-0 mt-0.5" />
            <div>
              <p className="text-green-900 font-semibold text-base mb-1">
                ¡No te preocupes por el formato!
              </p>
              <p className="text-green-700">
                Nuestro sistema detecta y corrige automáticamente los datos. Subí tu archivo y listo.
              </p>
            </div>
          </div>
        </motion.div>
        </div>
      </AnimatedCard>

      {/* Premium File Upload */}
      <AnimatedCard delay={0.2}>
        <div className="glass rounded-2xl shadow-soft p-6 border border-white/20">
        <div className="flex items-center gap-3 mb-6">
          <div className="bg-gradient-to-br from-blue-500 to-indigo-600 p-3 rounded-xl shadow-lg">
            <FileText className="h-6 w-6 text-white" />
          </div>
          <h3 className="text-2xl font-bold gradient-text">1️⃣ Seleccionar Archivo CSV</h3>
        </div>
        
        <div
          onDragEnter={handleDragOver}
          onDragOver={handleDragOver}
          onDragLeave={handleDragLeave}
          onDrop={handleDrop}
          className={`relative border-2 border-dashed rounded-2xl p-8 text-center bg-gradient-to-br transition-all focus-within:ring-4 focus-within:ring-primary-500/30 ${
            arrastrando
              ? 'border-dental-600 from-blue-100 to-cyan-100 ring-4 ring-dental-500/30'
              : 'border-dental-300 from-blue-50 to-cyan-50 hover:from-blue-100 hover:to-cyan-100'
          }`}
        >
          <input
            type="file"
            accept=".csv"
            onChange={handleFileSelect}
            disabled={importMutation.isLoading}
            className="sr-only"
            id="csv-upload"
          />
          <label htmlFor="csv-upload" className={importMutation.isLoading ? 'cursor-not-allowed' : 'cursor-pointer'}>
            <FileText className="h-12 w-12 text-gray-400 mx-auto mb-4" />
            <p className="text-lg font-medium text-gray-900 mb-2">
              {arrastrando ? 'Soltá el archivo acá' : selectedFile ? selectedFile.name : 'Elegir archivo CSV'}
            </p>
            <p className="text-gray-600">
              {selectedFile ? 
                `Archivo cargado (${(selectedFile.size / 1024).toLocaleString('es-AR', { maximumFractionDigits: 1 })} KB)` :
                'Arrastrá y soltá tu archivo CSV acá, o hacé clic para elegirlo (hasta 10 MB)'
              }
            </p>
          </label>
        </div>

        {selectedFile && (
          <div className="mt-4 flex justify-between items-center">
            <div className="flex items-center space-x-2 text-green-600">
              <CheckCircle className="h-5 w-5" />
              <span>Archivo cargado correctamente</span>
            </div>
            <button
              type="button"
              onClick={resetImport}
              disabled={importMutation.isLoading}
              className="text-red-600 hover:text-red-800 flex items-center space-x-1 disabled:opacity-50"
            >
              <X className="h-4 w-4" />
              <span>Limpiar</span>
            </button>
          </div>
        )}
        </div>
      </AnimatedCard>

      {/* Column Mapping */}
      {csvColumns.length > 0 && (
        <AnimatedCard delay={0.3}>
          <div className="glass rounded-2xl shadow-soft p-6 border border-white/20">
          <div className="flex items-center gap-3 mb-6">
            <div className="bg-gradient-to-br from-purple-500 to-pink-600 p-3 rounded-xl shadow-lg">
              <Sparkles className="h-6 w-6 text-white" />
            </div>
            <h3 className="text-2xl font-bold gradient-text">2️⃣ Indicar qué es cada columna</h3>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            <div>
              <label htmlFor="col_paciente" className="block text-sm font-medium text-gray-700 mb-2">
                Paciente * <span className="text-red-500">obligatorio</span>
              </label>
              <select
                id="col_paciente"
                value={columnMapping.col_paciente}
                onChange={(e) => setColumnMapping({...columnMapping, col_paciente: e.target.value})}
                className="form-input"
                required
              >
                <option value="">Elegí una columna...</option>
                {csvColumns.map(col => (
                  <option key={col} value={col}>{col}</option>
                ))}
              </select>
            </div>

            <div>
              <label htmlFor="col_tratamiento" className="block text-sm font-medium text-gray-700 mb-2">
                Tratamiento * <span className="text-red-500">obligatorio</span>
              </label>
              <select
                id="col_tratamiento"
                value={columnMapping.col_tratamiento}
                onChange={(e) => setColumnMapping({...columnMapping, col_tratamiento: e.target.value})}
                className="form-input"
                required
              >
                <option value="">Elegí una columna...</option>
                {csvColumns.map(col => (
                  <option key={col} value={col}>{col}</option>
                ))}
              </select>
            </div>

            <div>
              <label htmlFor="col_monto" className="block text-sm font-medium text-gray-700 mb-2">
                Monto * <span className="text-red-500">obligatorio</span>
              </label>
              <select
                id="col_monto"
                value={columnMapping.col_monto}
                onChange={(e) => setColumnMapping({...columnMapping, col_monto: e.target.value})}
                className="form-input"
                required
              >
                <option value="">Elegí una columna...</option>
                {csvColumns.map(col => (
                  <option key={col} value={col}>{col}</option>
                ))}
              </select>
            </div>

            <div>
              <label htmlFor="col_fecha" className="block text-sm font-medium text-gray-700 mb-2">
                Fecha <span className="text-gray-500">opcional</span>
              </label>
              <select
                id="col_fecha"
                value={columnMapping.col_fecha || ''}
                onChange={(e) => setColumnMapping({...columnMapping, col_fecha: e.target.value})}
                className="form-input"
              >
                <option value="">Elegí una columna...</option>
                {csvColumns.map(col => (
                  <option key={col} value={col}>{col}</option>
                ))}
              </select>
            </div>

            <div>
              <label htmlFor="col_medio_pago" className="block text-sm font-medium text-gray-700 mb-2">
                Medio de Pago <span className="text-gray-500">opcional</span>
              </label>
              <select
                id="col_medio_pago"
                value={columnMapping.col_medio_pago || ''}
                onChange={(e) => setColumnMapping({...columnMapping, col_medio_pago: e.target.value})}
                className="form-input"
              >
                <option value="">Elegí una columna...</option>
                {csvColumns.map(col => (
                  <option key={col} value={col}>{col}</option>
                ))}
              </select>
            </div>
          </div>

          {/* Preview Toggle */}
          <div className="mt-4">
            <motion.button
              whileHover={{ scale: 1.01 }}
              whileTap={{ scale: 0.98 }}
              onClick={() => setShowPreview(!showPreview)}
              className="btn-secondary"
            >
              {showPreview ? 'Ocultar' : 'Mostrar'} Vista Previa
            </motion.button>
          </div>
          </div>
        </AnimatedCard>
      )}

      {/* CSV Preview */}
      {showPreview && csvPreview.length > 0 && (
        <AnimatedCard delay={0.4}>
        <div className="glass rounded-2xl shadow-soft p-6 border border-white/20">
          <div className="flex items-center gap-3 mb-6">
            <FileText className="h-6 w-6 text-blue-600" />
            <h3 className="text-2xl font-bold gradient-text">Vista Previa del CSV</h3>
          </div>
          <div className="overflow-x-auto">
            <table className="table text-sm">
              <thead>
                <tr>
                  {csvPreview[0]?.map((header, index) => (
                    <th key={index} className="text-xs">{header}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {csvPreview.slice(1).map((row, rowIndex) => (
                  <tr key={rowIndex}>
                    {row.map((cell, cellIndex) => (
                      <td key={cellIndex} className="text-xs">{cell}</td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
        </AnimatedCard>
      )}

      {/* Premium Import Button */}
      {csvColumns.length > 0 && (
        <AnimatedCard delay={0.5}>
          <div className="glass rounded-2xl shadow-soft p-6 border border-white/20">
            <div className="flex items-center gap-3 mb-6">
              <div className="bg-gradient-to-br from-green-500 to-emerald-600 p-3 rounded-xl shadow-lg">
                <Upload className="h-6 w-6 text-white" />
              </div>
              <h3 className="text-2xl font-bold gradient-text">3️⃣ Ejecutar Importación</h3>
            </div>
          <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
            <div className="text-sm text-gray-600 space-y-1">
              <p>• Se normalizarán automáticamente nombres, tratamientos y montos</p>
              <p>• Los datos se validarán antes de la importación</p>
              <p>• Se mostrarán estadísticas detalladas del proceso</p>
              <p className="text-blue-600 font-medium">Los pacientes nuevos recibirán un DNI temporal (formato CSV-xxxxx) que podés actualizar después</p>
            </div>
            <button
              type="button"
              onClick={handleImport}
              disabled={importMutation.isLoading || !!importResult || !columnMapping.col_paciente || !columnMapping.col_tratamiento || !columnMapping.col_monto}
              className="btn-primary flex items-center space-x-2 disabled:opacity-50"
            >
              {importMutation.isLoading ? (
                <>
                  <LoadingSpinner size="sm" />
                  <span>Importando…</span>
                </>
              ) : (
                <>
                  <Upload className="h-5 w-5" />
                  <span>Importar Datos</span>
                </>
              )}
            </button>
          </div>
          {importMutation.isLoading && (
            <p role="status" className="mt-4 text-sm text-blue-700 bg-blue-50 border border-blue-200 rounded-lg px-3 py-2">
              Estamos importando tu archivo. Puede tardar unos minutos si es grande: no cierres esta página.
            </p>
          )}
          </div>
        </AnimatedCard>
      )}

      {/* Import Error */}
      {importError && (
        <AnimatedCard>
          <div
            role="alert"
            className={`glass rounded-2xl shadow-soft p-6 border-2 ${importError.incierto ? 'bg-amber-50 border-amber-300' : 'bg-red-50 border-red-300'}`}
          >
            <div className="flex items-start space-x-3">
              <AlertCircle className={`h-8 w-8 flex-shrink-0 ${importError.incierto ? 'text-amber-600' : 'text-red-600'}`} />
              <div>
                <h3 className={`text-lg font-semibold ${importError.incierto ? 'text-amber-900' : 'text-red-900'}`}>
                  {importError.incierto ? 'No sabemos si la importación terminó' : 'No se pudo importar'}
                </h3>
                <p className={importError.incierto ? 'text-amber-800' : 'text-red-700'}>{importError.mensaje}</p>
              </div>
            </div>
          </div>
        </AnimatedCard>
      )}

      {/* Import Results */}
      {importResult && (
        <AnimatedCard>
        <div className="glass rounded-2xl shadow-soft p-6 border-2 bg-green-50 border-green-300">
          <div className="flex items-center space-x-3 mb-4">
            <CheckCircle className="h-8 w-8 text-green-600" />
            <div>
              <h3 className="text-lg font-semibold text-green-900">Importación completada</h3>
              <p className="text-green-700">
                {importResult.message ||
                  (importResult.migrados > 0
                    ? 'Tus prestaciones ya están cargadas.'
                    : 'No había prestaciones nuevas para cargar.')}
              </p>
            </div>
          </div>

            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4 mt-6">
              <motion.div
                whileHover={{ y: -2 }}
                className="relative overflow-hidden rounded-2xl p-6 bg-gradient-to-br from-emerald-500 via-green-600 to-teal-600 text-white shadow-xl"
              >
                <div className="absolute top-0 right-0 w-24 h-24 bg-white/10 rounded-full -mr-8 -mt-8 blur-xl"></div>
                <div className="relative z-10">
                  <div className="text-xs font-medium text-white/80 mb-1">Prestaciones importadas</div>
                  <div className="text-4xl font-bold">{importResult.migrados}</div>
                </div>
              </motion.div>
              
              {importResult.duplicados !== undefined && importResult.duplicados > 0 && (
                <motion.div
                  whileHover={{ y: -2 }}
                  className="relative overflow-hidden rounded-2xl p-6 bg-gradient-to-br from-purple-500 via-violet-600 to-fuchsia-600 text-white shadow-xl"
                >
                  <div className="absolute top-0 right-0 w-24 h-24 bg-white/10 rounded-full -mr-8 -mt-8 blur-xl"></div>
                  <div className="relative z-10">
                    <div className="text-xs font-medium text-white/80 mb-1">Duplicados Omitidos</div>
                    <div className="text-4xl font-bold">{importResult.duplicados}</div>
                  </div>
                </motion.div>
              )}
              
              <motion.div
                whileHover={{ y: -2 }}
                className="relative overflow-hidden rounded-2xl p-6 bg-gradient-to-br from-orange-500 via-amber-600 to-yellow-600 text-white shadow-xl"
              >
                <div className="absolute top-0 right-0 w-24 h-24 bg-white/10 rounded-full -mr-8 -mt-8 blur-xl"></div>
                <div className="relative z-10">
                  <div className="text-xs font-medium text-white/80 mb-1">Filas con error</div>
                  <div className="text-4xl font-bold">{importResult.errores}</div>
                </div>
              </motion.div>
              
              <motion.div
                whileHover={{ y: -2 }}
                className="relative overflow-hidden rounded-2xl p-6 bg-gradient-to-br from-blue-500 via-indigo-600 to-purple-600 text-white shadow-xl"
              >
                <div className="absolute top-0 right-0 w-24 h-24 bg-white/10 rounded-full -mr-8 -mt-8 blur-xl"></div>
                <div className="relative z-10">
                  <div className="text-xs font-medium text-white/80 mb-1">Total importado</div>
                  <div className="text-2xl font-bold">{formatPesos(importResult.total_ars)}</div>
                </div>
              </motion.div>
            </div>

          {filasConError.length > 0 && (
            <div className="mt-6 bg-white rounded-xl border border-orange-200 p-4">
              <h4 className="font-semibold text-gray-900">Filas que no se importaron</h4>
              <p className="text-sm text-gray-600 mt-1">
                {importResult.errores > filasConError.length
                  ? `Te mostramos las primeras ${filasConError.length} de ${importResult.errores}. `
                  : ''}
                Corregilas y volvé a subir un archivo solo con esas filas.
              </p>
              <ul className="mt-3 max-h-64 overflow-y-auto divide-y divide-gray-100 text-sm" tabIndex={0} aria-label="Filas que no se importaron">
                {filasConError.map(({ fila, motivo }, index) => (
                  <li key={index} className="py-2 flex gap-3">
                    <span className="font-medium text-gray-900 whitespace-nowrap">Fila {fila}</span>
                    <span className="text-gray-700">{motivo}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}

          <div className="mt-4 flex justify-end">
            <motion.button
              whileHover={{ scale: 1.01 }}
              whileTap={{ scale: 0.98 }}
              onClick={resetImport}
              className="btn-premium"
            >
              Nueva Importación
            </motion.button>
          </div>
        </div>
        </AnimatedCard>
      )}
    </div>
  );
};

export default ImportPage;
