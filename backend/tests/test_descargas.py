from urllib.parse import unquote

import pytest
from starlette.responses import Response

from app.utils.descargas import cabecera_descarga


@pytest.mark.parametrize(
    "nombre",
    [
        "Presupuesto - José Núñez.pdf",
        "Presupuesto - Łukasz Żółć.pdf",
        "Presupuesto – “Ana” 😀.pdf",
        'Presupuesto "Pérez"\r\nSet-Cookie: x=1.pdf',
        "",
    ],
)
def test_la_cabecera_sirve_para_cualquier_nombre(nombre):
    cabecera = cabecera_descarga(nombre)["Content-Disposition"]

    # Starlette codifica las cabeceras en latin-1: antes esto fallaba con nombres como "Łukasz"
    Response(content=b"", headers={"Content-Disposition": cabecera})
    assert cabecera.isascii()
    assert "\r" not in cabecera and "\n" not in cabecera
    assert cabecera.count('"') == 2


def test_la_cabecera_conserva_el_nombre_real():
    cabecera = cabecera_descarga("Presupuesto - José Núñez.pdf")["Content-Disposition"]

    assert 'filename="Presupuesto - Jose Nunez.pdf"' in cabecera
    assert unquote(cabecera.split("filename*=UTF-8''")[1]) == "Presupuesto - José Núñez.pdf"
