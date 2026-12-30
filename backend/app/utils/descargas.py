"""Cabeceras para descargar archivos con nombres que llevan tildes u otros caracteres."""
import unicodedata
from urllib.parse import quote


def cabecera_descarga(nombre: str) -> dict[str, str]:
    """Content-Disposition para un adjunto, con cualquier nombre de archivo.

    Las cabeceras HTTP viajan en latin-1: un nombre con un carácter fuera de ese juego
    (por ejemplo "Łukasz" o una comilla tipográfica) hacía fallar la respuesta entera.
    Se manda un nombre en ASCII para los clientes viejos y el nombre real en UTF-8
    (RFC 5987), que es el que usan los navegadores actuales.
    """
    limpio = " ".join((nombre or "").replace('"', "").replace("\\", "").split()) or "archivo"
    ascii_ = unicodedata.normalize("NFKD", limpio).encode("ascii", "ignore").decode("ascii").strip() or "archivo"
    return {"Content-Disposition": f"attachment; filename=\"{ascii_}\"; filename*=UTF-8''{quote(limpio, safe='')}"}
