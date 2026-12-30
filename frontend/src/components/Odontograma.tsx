import React, { useState, useRef } from 'react';
import { createPortal } from 'react-dom';
import { motion } from 'framer-motion';
import { TratamientoPrevio } from '@/types';
import { parseFechaLocal } from '@/utils/fechas';

interface OdontogramaProps {
  highlightedTeeth?: number[];
  treatedTeeth?: number[]; // Dientes con tratamientos (verde)
  selectedTeeth?: number[]; // Dientes seleccionados (azul)
  consultations?: any[]; // Consultas completas para mostrar historial
  preexistingTreatments?: TratamientoPrevio[]; // Lo que el paciente ya traía al llegar (rojo)
  onToothClick?: (toothNumber: number) => void;
  selectable?: boolean;
  showTooltip?: boolean;
}

const Odontograma: React.FC<OdontogramaProps> = ({ 
  highlightedTeeth = [], 
  treatedTeeth = [],
  selectedTeeth = [],
  consultations = [],
  preexistingTreatments = [],
  onToothClick,
  selectable = false,
  showTooltip = true
}) => {
  const [hoveredTooth, setHoveredTooth] = useState<number | null>(null);
  const [tooltipPosition, setTooltipPosition] = useState<{ x: number; y: number } | null>(null);
  const toothRefs = useRef<{ [key: number]: HTMLDivElement | null }>({});
  
  // Obtener tratamientos de un diente específico
  const getToothTreatments = (toothNumber: number) => {
    return consultations
      .filter(c => c.dientes_tratados?.includes(toothNumber))
      .sort((a, b) => new Date(b.fecha_consulta).getTime() - new Date(a.fecha_consulta).getTime());
  };

  const getToothPreexisting = (toothNumber: number) =>
    preexistingTreatments.filter(t => t.diente === toothNumber);

  const handleToothHover = (toothNumber: number, event: React.SyntheticEvent<HTMLDivElement>) => {
    const rect = event.currentTarget.getBoundingClientRect();
    setTooltipPosition({
      x: rect.left + rect.width / 2,
      y: rect.top - 10
    });
    setHoveredTooth(toothNumber);
  };

  const handleToothLeave = () => {
    setHoveredTooth(null);
    setTooltipPosition(null);
  };
  // Numeración dental universal (18 al 48)
  const teethTop = [18, 17, 16, 15, 14, 13, 12, 11, 21, 22, 23, 24, 25, 26, 27, 28];
  const teethBottom = [48, 47, 46, 45, 44, 43, 42, 41, 31, 32, 33, 34, 35, 36, 37, 38];

  // Lo mismo que muestra el tooltip, para lectores de pantalla.
  const getToothLabel = (toothNumber: number) => {
    const partes = [`Diente ${toothNumber}`];
    if (selectedTeeth.includes(toothNumber)) partes.push('seleccionado');
    const previos = getToothPreexisting(toothNumber).map(t => t.descripcion);
    if (previos.length > 0) partes.push(`ya tenía al llegar: ${previos.join(', ')}`);
    const tratamientos = getToothTreatments(toothNumber)
      .map(t => t.prestacion_usuario?.nombre_personalizado || 'Tratamiento');
    if (tratamientos.length > 0) partes.push(`tratado en el consultorio: ${tratamientos.join(', ')}`);
    else if (treatedTeeth.includes(toothNumber)) partes.push('con tratamientos');
    else if (previos.length === 0 && !selectable) partes.push('sin tratamientos registrados');
    return partes.join('. ');
  };

  const renderTooth = (number: number) => {
    const isHighlighted = highlightedTeeth.includes(number);
    const isTreated = treatedTeeth.includes(number);
    const isSelected = selectedTeeth.includes(number);
    const isPreexisting = preexistingTreatments.some(t => t.diente === number);
    
    // Determinar color según estado
    let colorClass = 'bg-gradient-to-b from-white to-gray-100 border border-gray-300';
    let textClass = 'text-gray-600';
    let shadowClass = '';
    
    if (isSelected) {
      colorClass = 'bg-gradient-to-b from-blue-400 to-blue-600 border-2 border-blue-700';
      textClass = 'text-white';
      shadowClass = 'shadow-lg shadow-blue-500/50';
    } else if (isPreexisting) {
      colorClass = 'bg-gradient-to-b from-red-400 to-red-600 border-2 border-red-700';
      textClass = 'text-white';
      shadowClass = 'shadow-lg shadow-red-500/50';
    } else if (isTreated) {
      colorClass = 'bg-gradient-to-b from-green-400 to-green-600 border-2 border-green-700';
      textClass = 'text-white';
      shadowClass = 'shadow-lg shadow-green-500/50';
    } else if (isHighlighted) {
      colorClass = 'bg-gradient-to-b from-cyan-400 to-cyan-600 border-2 border-cyan-700';
      textClass = 'text-white';
      shadowClass = 'shadow-lg shadow-cyan-500/50';
    }
    
    return (
      <motion.div
        key={number}
        ref={(el) => { toothRefs.current[number] = el; }}
        whileHover={{ scale: 1.2, y: -5 }}
        whileTap={selectable ? { scale: 0.9 } : undefined}
        onClick={() => selectable && onToothClick?.(number)}
        role={selectable ? 'button' : 'img'}
        aria-label={getToothLabel(number)}
        aria-pressed={selectable ? isSelected : undefined}
        // Si no se pueden elegir, el teclado se detiene solo en los dientes que tienen algo para mostrar.
        tabIndex={selectable || (showTooltip && (isTreated || isPreexisting)) ? 0 : -1}
        onKeyDown={(e) => {
          if (selectable && (e.key === 'Enter' || e.key === ' ')) {
            e.preventDefault();
            onToothClick?.(number);
          }
        }}
        className={`relative group rounded-b-full focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:ring-offset-2 ${selectable ? 'cursor-pointer' : 'cursor-default'}`}
        style={{ zIndex: hoveredTooth === number ? 10000 : 10 }}
        onMouseEnter={(e) => showTooltip && handleToothHover(number, e)}
        onMouseLeave={handleToothLeave}
        onFocus={(e) => showTooltip && handleToothHover(number, e)}
        onBlur={handleToothLeave}
      >
        <motion.div
          whileHover={{ rotate: [0, -5, 5, 0] }}
          transition={{ duration: 0.3 }}
          className={`w-8 h-10 rounded-b-full ${colorClass} ${shadowClass} flex items-center justify-center transition-all duration-300`}
        >
          <span className={`text-[10px] font-bold ${textClass}`}>
            {number}
          </span>
        </motion.div>
        {isPreexisting && isTreated && !isSelected && (
          <span
            className="absolute -top-1 -right-1 w-3 h-3 rounded-full bg-green-500 border-2 border-white"
            title="También tratado en el consultorio"
          />
        )}
      </motion.div>
    );
  };

  return (
    <div className="space-y-8">
      {/* Superior */}
      <div>
        <div className="text-center mb-2">
          <span className="text-xs font-semibold text-gray-500 uppercase tracking-wide">Superior</span>
        </div>
        <div className="overflow-x-auto px-2 sm:px-4">
          <div className="flex w-max mx-auto gap-0.5 sm:gap-1">
            {teethTop.map(tooth => renderTooth(tooth))}
          </div>
        </div>
      </div>

      {/* Línea divisoria */}
      <div className="relative">
        <div className="absolute inset-0 flex items-center">
          <div className="w-full border-t-2 border-dashed border-gray-300"></div>
        </div>
        <div className="relative flex justify-center">
          <span className="bg-gradient-to-r from-blue-50 to-cyan-50 px-4 py-1 rounded-full text-xs font-bold text-gray-600 border border-gray-200">
            LÍNEA MEDIA
          </span>
        </div>
      </div>

      {/* Inferior */}
      <div>
        <div className="overflow-x-auto px-2 sm:px-4">
          <div className="flex w-max mx-auto gap-0.5 sm:gap-1">
            {teethBottom.map(tooth => renderTooth(tooth))}
          </div>
        </div>
        <div className="text-center mt-2">
          <span className="text-xs font-semibold text-gray-500 uppercase tracking-wide">Inferior</span>
        </div>
      </div>

      {/* Tooltip using Portal - renders outside modal */}
      {showTooltip && hoveredTooth !== null && tooltipPosition && createPortal(
        <motion.div
          initial={{ opacity: 0, y: 10 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: 10 }}
          transition={{ duration: 0.2 }}
          style={{
            position: 'fixed',
            left: `${tooltipPosition.x}px`,
            top: `${tooltipPosition.y}px`,
            transform: 'translate(-50%, -100%)',
            zIndex: 999999,
            pointerEvents: 'none'
          }}
        >
          <div className="bg-gray-900 text-white text-xs rounded-xl py-3 px-4 shadow-2xl min-w-[220px] max-w-[300px]">
            <div className="font-bold text-sm mb-2 border-b border-gray-700 pb-2">
              Diente #{hoveredTooth}
            </div>
            
            {(() => {
              const preexisting = getToothPreexisting(hoveredTooth);
              if (preexisting.length === 0) return null;
              return (
                <div className="space-y-1 mb-2">
                  <div className="text-red-300 font-semibold text-[10px] uppercase">
                    Ya tenía al llegar
                  </div>
                  {preexisting.map((t, i) => (
                    <div key={i} className="border-l-2 border-red-500 pl-2 py-0.5 font-medium text-white">
                      {t.descripcion}
                    </div>
                  ))}
                </div>
              );
            })()}

            {(() => {
              const treatments = getToothTreatments(hoveredTooth);
              const isSelected = selectedTeeth.includes(hoveredTooth);
              const isTreated = treatedTeeth.includes(hoveredTooth);
              const hasPreexisting = getToothPreexisting(hoveredTooth).length > 0;
              
              if (treatments.length > 0) {
                return (
                  <div className="space-y-2">
                    <div className="text-green-300 font-semibold text-[10px] uppercase">
                      ✓ {treatments.length} Tratamiento{treatments.length > 1 ? 's' : ''}
                    </div>
                    {treatments.slice(0, 3).map((treatment) => (
                      <div key={treatment.id} className="border-l-2 border-green-500 pl-2 py-1">
                        <div className="text-[10px] text-gray-400">
                          {parseFechaLocal(treatment.fecha_consulta)?.toLocaleDateString('es-ES', { 
                            day: '2-digit', 
                            month: 'short', 
                            year: 'numeric' 
                          }) ?? '-'}
                        </div>
                        <div className="font-medium text-white">
                          {treatment.prestacion_usuario?.nombre_personalizado || 'Tratamiento'}
                        </div>
                        <div className="text-[10px] text-green-400">
                          ${treatment.monto_ars.toLocaleString('es-AR')}
                        </div>
                      </div>
                    ))}
                    {treatments.length > 3 && (
                      <div className="text-[10px] text-gray-500 italic">
                        +{treatments.length - 3} más...
                      </div>
                    )}
                  </div>
                );
              } else if (isSelected) {
                return <div className="text-blue-300">⦿ Seleccionado para tratamiento</div>;
              } else if (isTreated) {
                return <div className="text-green-300">✓ Con tratamientos</div>;
              } else if (hasPreexisting) {
                return null;
              } else {
                return <div className="text-gray-400">Sin tratamientos registrados</div>;
              }
            })()}
          </div>
        </motion.div>,
        document.body
      )}
    </div>
  );
};

export default Odontograma;
