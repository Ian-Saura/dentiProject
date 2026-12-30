from __future__ import annotations

import csv
import hashlib
import io
import re
import uuid
from datetime import datetime, date
from typing import Dict, Any, List, Optional, Tuple

import pandas as pd
from fastapi import HTTPException
from loguru import logger
from sqlalchemy.orm import Session
from sqlalchemy.exc import DBAPIError, SQLAlchemyError

from app.core.tiempo import hoy_argentina
from app.models import Consulta, Paciente, PrestacionUsuario, Prestacion
from app.models.consultas import EstadoConsulta, MedioPago
from app.schemas import PrestacionUsuarioCreate
from app.utils.normalizers import (
    extraer_monto_numerico,
    normalizar_fecha_flexible,
    normalizar_medio_pago,
)

# Cuántas filas con error se detallan en la respuesta
MAX_FILAS_CON_ERROR = 200
# Tope de consultas.monto_ars, DECIMAL(10, 2)
MONTO_MAXIMO = 99_999_999.99

ERROR_AL_GUARDAR = "No se pudo guardar la fila. Revisá los datos"


class ErrorDeFila(Exception):
    """Problema de una fila puntual, con el motivo que ve el usuario."""


class ImportCsvService:
    @staticmethod
    def _generate_import_hash(usuario_id: int, paciente_id: int, prestacion_id: int, fecha: date, monto: float) -> str:
        """
        Generar hash único para detectar duplicados
        NOTA: NO incluye el monto para permitir múltiples consultas del mismo tratamiento
        en la misma fecha con diferentes montos (ej: cuotas, pagos parciales)
        """
        unique_string = f"{usuario_id}_{paciente_id}_{prestacion_id}_{fecha}_{monto}"
        return hashlib.sha256(unique_string.encode()).hexdigest()
    
    @staticmethod
    def _detectar_separador(encabezado: str) -> str:
        """Excel con configuración regional argentina exporta con punto y coma."""
        sin_comillas = re.sub(r'"[^"]*"', '', encabezado)
        return ';' if sin_comillas.count(';') > sin_comillas.count(',') else ','

    @staticmethod
    def _normalize_malformed_csv(content: bytes) -> bytes:
        """
        Normaliza CSVs mal formateados donde toda la fila está entre comillas.
        
        Ejemplo de entrada (MAL):
        "01-03-2025,Daira Baez (transf),Endodoncia,""$100.000"",TRANSFERENCIA"
        
        Salida esperada (BIEN):
        01-03-2025,"Daira Baez (transf)",Endodoncia,"$100.000",TRANSFERENCIA
        """
        try:
            # Decodificar a string
            text = content.decode('utf-8-sig')  # utf-8-sig elimina BOM si existe
        except UnicodeDecodeError:
            try:
                text = content.decode('latin1')
            except:
                return content  # Si falla, devolver original
        
        lines = text.split('\n')
        normalized_lines = []
        separador = None
        
        for line in lines:
            # Las líneas vacías se conservan para no correr la numeración de las
            # filas (pandas las saltea)
            line = line.strip()
            
            if line and separador is None:
                # Es la cabecera: dejarla como está
                separador = ImportCsvService._detectar_separador(line)
            elif line.startswith('"') and line.endswith('"'):
                # Solo si toda la fila es un único campo entre comillas. Una fila como
                # "Pérez, Juan",Consulta,"30.000,50" también empieza y termina con
                # comillas, pero está bien escrita.
                campos = next(csv.reader([line], delimiter=separador, skipinitialspace=True), [])
                if len(campos) == 1 and separador in campos[0]:
                    line = campos[0]
            
            normalized_lines.append(line)
        
        # Re-unir y convertir a bytes
        normalized_text = '\n'.join(normalized_lines)
        return normalized_text.encode('utf-8')
    
    @staticmethod
    def _numerar_filas(content: bytes, separador: str) -> Tuple[List[int], List[int]]:
        """
        Número de línea en el archivo de cada fila de datos, separando las que
        tienen más columnas que el encabezado (pandas las descarta sin avisar).
        """
        lector = csv.reader(
            io.StringIO(content.decode('utf-8'), newline=''), delimiter=separador, skipinitialspace=True
        )
        columnas = None
        filas, descartadas = [], []
        linea = 1
        for registro in lector:
            if registro:
                if columnas is None:
                    columnas = len(registro)
                elif len(registro) > columnas:
                    descartadas.append(linea)
                else:
                    filas.append(linea)
            linea = lector.line_num + 1
        return filas, descartadas

    @staticmethod
    def _celda(row, columna: str) -> str:
        valor = row[columna]
        return "" if pd.isna(valor) else str(valor).strip()

    @staticmethod
    def _buscar_prestacion_base(db: Session, tratamiento_name: str) -> Optional[Prestacion]:
        # Buscar prestación base por nombre similar
        prestacion_base = db.query(Prestacion).filter(
            Prestacion.nombre.ilike(f"%{tratamiento_name}%")
        ).first()
        if prestacion_base:
            return prestacion_base

        # Buscar por palabras clave comunes
        keywords = {
            'consulta': 'Consulta',
            'limpieza': 'Limpieza',
            'operatoria': 'Operatoria',
            'endodoncia': 'Endodoncia',
            'blanqueamiento': 'Blanqueamiento',
            'placa': 'Placa Oclusal',
            'corona': 'Corona',
            'prótesis': 'Prótesis',
            'obra': 'Consulta'  # obra social
        }
        for keyword, prestacion_nombre in keywords.items():
            if keyword in tratamiento_name.lower():
                prestacion_base = db.query(Prestacion).filter(
                    Prestacion.nombre.ilike(f"%{prestacion_nombre}%")
                ).first()
                if prestacion_base:
                    return prestacion_base

        # Si aún no hay prestación base, usar la primera disponible
        return db.query(Prestacion).first()

    @staticmethod
    def _crear_paciente(db: Session, usuario_id: int, paciente_name: str) -> int:
        name_parts = paciente_name.split(maxsplit=1)
        nombre = name_parts[0]
        apellido = name_parts[1] if len(name_parts) > 1 else ""
        if len(nombre) > 100 or len(apellido) > 100:
            raise ErrorDeFila("El nombre del paciente es demasiado largo")

        # DNI temporal: el prefijo "CSV-" es el que reconoce la pantalla de pacientes.
        # Con 16 caracteres al azar entra justo en los 20 de la columna.
        paciente = Paciente(
            usuario_id=usuario_id,
            nombre=nombre,
            apellido=apellido,
            dni=f"CSV-{uuid.uuid4().hex[:16]}",
        )
        db.add(paciente)
        db.flush()
        return paciente.id

    @staticmethod
    def _obtener_prestacion_usuario(db: Session, usuario_id: int, tratamiento_name: str) -> int:
        # Buscar prestación de usuario existente en BD
        existente = db.query(PrestacionUsuario).filter(
            PrestacionUsuario.usuario_id == usuario_id,
            PrestacionUsuario.nombre_personalizado.ilike(tratamiento_name)
        ).first()
        if existente:
            return existente.id

        if len(tratamiento_name) > 150:
            raise ErrorDeFila("El nombre del tratamiento es demasiado largo")

        prestacion_base = ImportCsvService._buscar_prestacion_base(db, tratamiento_name)
        if not prestacion_base:
            raise ErrorDeFila("No hay prestaciones en el catálogo para asignar el tratamiento")

        dto = PrestacionUsuarioCreate(
            prestacion_id=prestacion_base.id, nombre_personalizado=tratamiento_name
        )
        prestacion = PrestacionUsuario(**dto.model_dump(), usuario_id=usuario_id)
        db.add(prestacion)
        db.flush()
        return prestacion.id

    @staticmethod
    def importar_csv(
        db: Session, usuario_id: int, csv_content: bytes, col_paciente: str, col_tratamiento: str, col_monto: str,
        col_fecha: str = None, col_medio_pago: str = None
    ) -> Dict[str, Any]:
        """
        Importar consultas desde CSV con detección de duplicados
        
        Args:
            db: Sesión de base de datos
            usuario_id: ID del usuario
            csv_content: Contenido del archivo CSV en bytes
            col_paciente: Nombre de la columna del paciente
            col_tratamiento: Nombre de la columna del tratamiento
            col_monto: Nombre de la columna del monto
            col_fecha: Nombre de la columna de fecha (opcional; sin ella se usa la fecha de hoy)
            col_medio_pago: Nombre de la columna del medio de pago (opcional; sin ella, efectivo)
        
        Returns:
            Diccionario con resultado de la importación
        """
        # Pre-procesar CSV para normalizar formatos mal formateados (queda en UTF-8)
        csv_content = ImportCsvService._normalize_malformed_csv(csv_content)
        encabezado = csv_content.decode('utf-8').lstrip().split('\n', 1)[0]
        separador = ImportCsvService._detectar_separador(encabezado)
        
        # Leer CSV con manejo correcto de comillas para campos con comas
        try:
            # quotechar='"' maneja campos como "García, Juan" correctamente
            # skipinitialspace=True elimina espacios después de delimitadores
            df = pd.read_csv(
                io.BytesIO(csv_content),
                encoding='utf-8',
                sep=separador,
                dtype=str,  # Como texto: si no, pandas lee "40.000" como 40
                quotechar='"',
                skipinitialspace=True,
                on_bad_lines='warn'  # Advertir sobre líneas problemáticas en lugar de fallar
            )
        except (UnicodeDecodeError, pd.errors.ParserError, pd.errors.EmptyDataError) as e:
            logger.warning("Importación CSV: archivo ilegible ({})", type(e).__name__)
            raise HTTPException(
                status_code=400,
                detail="No se pudo leer el archivo. Revisá que sea un CSV válido.",
            )

        # La pantalla manda los nombres sin espacios alrededor
        df.columns = [str(columna).strip() for columna in df.columns]
        for columna in (col_paciente, col_tratamiento, col_monto, col_fecha, col_medio_pago):
            if columna and columna not in df.columns:
                raise HTTPException(
                    status_code=400,
                    detail=f"No encontramos la columna «{columna}» en el archivo. "
                    "Revisá que el CSV esté separado por comas o punto y coma y que elegiste bien las columnas.",
                )
        # Con más datos que encabezados desde la primera fila, pandas toma la
        # primera columna como índice y corre todas las demás
        if not isinstance(df.index, pd.RangeIndex):
            raise HTTPException(
                status_code=400,
                detail="Hay filas con más columnas que el encabezado. Revisá el archivo y probá de nuevo.",
            )

        filas_con_error: List[Dict[str, Any]] = []

        def registrar_error(fila: int, motivo: str) -> None:
            filas_con_error.append({"fila": fila, "motivo": motivo})

        try:
            numeros_de_fila, descartadas = ImportCsvService._numerar_filas(csv_content, separador)
        except csv.Error:
            numeros_de_fila, descartadas = [], []
        if len(numeros_de_fila) == len(df):
            for fila_num in descartadas:
                registrar_error(fila_num, "Tiene más columnas que el encabezado")
        else:
            # Comillas mal cerradas: pandas y csv no cortan igual las filas
            numeros_de_fila = [idx + 2 for idx in df.index]

        # Obtener hashes existentes para detectar duplicados
        existing_consultas = db.query(Consulta.import_hash).filter(
            Consulta.usuario_id == usuario_id,
            Consulta.import_hash.isnot(None)
        ).all()
        existing_hashes = {c.import_hash for c in existing_consultas}

        # Cargar mapas de pacientes y prestaciones
        pacientes_map = {}
        pacientes = db.query(Paciente).filter(Paciente.usuario_id == usuario_id).all()
        for p in pacientes:
            key = f"{p.nombre} {p.apellido}".lower().strip()
            pacientes_map[key] = p.id

        prestaciones_map = {}
        prestaciones = db.query(PrestacionUsuario).filter(PrestacionUsuario.usuario_id == usuario_id).all()
        for p in prestaciones:
            name = (p.nombre_personalizado or (p.prestacion.nombre if p.prestacion else "")).lower().strip()
            if name:
                prestaciones_map[name] = p.id

        # Procesar filas
        migrados = 0
        duplicados = 0
        total_ars = 0

        for fila_num, (_, row) in zip(numeros_de_fila, df.iterrows()):
            if row.isna().all():
                continue  # Fila completamente vacía
            try:
                # 1. Validar los datos antes de tocar la base
                paciente_name = ImportCsvService._celda(row, col_paciente)
                if not paciente_name:
                    raise ErrorDeFila("Falta el paciente")

                tratamiento_name = ImportCsvService._celda(row, col_tratamiento)
                if not tratamiento_name:
                    raise ErrorDeFila("Falta el tratamiento")

                monto_str = ImportCsvService._celda(row, col_monto)
                if not monto_str:
                    raise ErrorDeFila("Falta el monto")
                monto_ars = extraer_monto_numerico(monto_str)
                if monto_ars <= 0:
                    raise ErrorDeFila(f"Monto inválido: {monto_str[:40]}")
                if monto_ars > MONTO_MAXIMO:
                    raise ErrorDeFila(f"Monto demasiado grande: {monto_str[:40]}")

                if col_fecha:
                    fecha_str = ImportCsvService._celda(row, col_fecha)
                    if not fecha_str:
                        raise ErrorDeFila("Falta la fecha")
                    try:
                        fecha_consulta = datetime.fromisoformat(normalizar_fecha_flexible(fecha_str)).date()
                    except ValueError:
                        raise ErrorDeFila(f"Fecha inválida: {fecha_str[:40]}")
                else:
                    fecha_consulta = hoy_argentina()

                medio_str = ImportCsvService._celda(row, col_medio_pago) if col_medio_pago else ""
                medio_pago = normalizar_medio_pago(medio_str) if medio_str else "efectivo"

                paciente_key = paciente_name.lower()
                tratamiento_key = tratamiento_name.lower()
                paciente_id = pacientes_map.get(paciente_key)
                prestacion_usuario_id = prestaciones_map.get(tratamiento_key)

                # 2. Guardar dentro de un savepoint: si la fila falla se deshace
                # solo lo suyo y las anteriores quedan intactas
                with db.begin_nested():
                    if not paciente_id:
                        paciente_id = ImportCsvService._crear_paciente(db, usuario_id, paciente_name)
                    if not prestacion_usuario_id:
                        prestacion_usuario_id = ImportCsvService._obtener_prestacion_usuario(
                            db, usuario_id, tratamiento_name
                        )

                    # 3. Generar hash y verificar duplicado
                    import_hash = ImportCsvService._generate_import_hash(
                        usuario_id, paciente_id, prestacion_usuario_id, fecha_consulta, monto_ars
                    )
                    es_duplicado = import_hash in existing_hashes
                    if not es_duplicado:
                        db.add(Consulta(
                            paciente_id=paciente_id,
                            prestacion_usuario_id=prestacion_usuario_id,
                            usuario_id=usuario_id,
                            fecha_consulta=fecha_consulta,
                            monto_ars=monto_ars,
                            medio_pago=MedioPago(medio_pago),
                            estado=EstadoConsulta.completada,
                            import_hash=import_hash
                        ))
                        db.flush()

                # Recién acá la fila quedó guardada
                pacientes_map[paciente_key] = paciente_id
                prestaciones_map[tratamiento_key] = prestacion_usuario_id
                if es_duplicado:
                    duplicados += 1
                else:
                    existing_hashes.add(import_hash)
                    migrados += 1
                    total_ars += monto_ars

            except ErrorDeFila as e:
                registrar_error(fila_num, str(e))
            except DBAPIError as e:
                if e.connection_invalidated:
                    raise  # Se cortó la conexión: se perdió toda la importación
                logger.warning("Importación CSV: falló la fila {} ({})", fila_num, type(e.orig).__name__)
                registrar_error(fila_num, ERROR_AL_GUARDAR)
            except SQLAlchemyError:
                raise  # La sesión quedó inutilizable, no es un problema de la fila
            except Exception as e:
                logger.warning("Importación CSV: falló la fila {} ({})", fila_num, type(e).__name__)
                registrar_error(fila_num, ERROR_AL_GUARDAR)

        # Se guarda todo junto; si falla, lo maneja la ruta y no queda nada a medias
        db.commit()

        logger.info(
            "Importación CSV del usuario {}: {} importadas, {} duplicadas, {} con error",
            usuario_id, migrados, duplicados, len(filas_con_error),
        )
        filas_con_error.sort(key=lambda error: error["fila"])
        return {
            "migrados": migrados,
            "errores": len(filas_con_error),
            "duplicados": duplicados,
            "total_ars": round(total_ars, 0),
            "filas_con_error": filas_con_error[:MAX_FILAS_CON_ERROR],
        }
