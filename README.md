# Datos Gob Watch

> Radar semanal de datasets interesantes publicados o actualizados en `datos.gob.es`.

![Estado](https://img.shields.io/badge/status-live-2563eb)
![Pages](https://img.shields.io/badge/pages-activo-f97316)
![Stack](https://img.shields.io/badge/stack-node%20%2B%20html%20%2B%20css-0f1729)
![Frecuencia](https://img.shields.io/badge/refresh-semanal-16a34a)

`Tema Ntizar` · `GitHub Pages` · `Digest semanal` · `datos.gob.es`

## Enlaces

- GitHub: `https://github.com/Ntizar/datos-gob-watch`
- Pages: `https://ntizar.github.io/datos-gob-watch/`
- Design source: `https://github.com/Ntizar/Ntizar-Design`

## Snapshot

| Bloque | Valor |
|---|---|
| Sitio | `https://ntizar.github.io/datos-gob-watch/` |
| Fuente | API pública del catálogo de `datos.gob.es` |
| Output | `data/latest.json` + homepage estática |
| Runtime | Script Node + GitHub Actions |
| Objetivo | Detectar datasets reutilizables con potencial de producto |

## Qué Hace

- consulta datasets modificados en los últimos 7 días
- normaliza metadatos y formatos de distribución
- puntúa datasets con heurísticas simples de reutilización
- publica un resumen semanal compacto en GitHub Pages

## Por Qué Existe

La idea no es solo listar datasets. La idea es destacar datos que parezcan útiles para construir productos pequeños, prototipos o herramientas de interés público.

## Stack

| Capa | Elección |
|---|---|
| Fetch/build | Node.js |
| UI | HTML plano + `ntizar.css` |
| Deploy | GitHub Pages |
| Automatización | GitHub Actions |

## Ejecución Local

```bash
npm run build
```

Esto regenera `data/latest.json`.

## Flujo Principal

```text
datos.gob.es API
  -> scripts/fetch-weekly.mjs
  -> data/latest.json
  -> index.html
  -> GitHub Pages
```

## Archivos Principales

| Archivo | Rol |
|---|---|
| `scripts/fetch-weekly.mjs` | Fetch + normalización + ranking |
| `data/latest.json` | Payload generado del digest |
| `index.html` | Frontend estático con estilo Ntizar |
| `ntizar.css` | Capa visual sincronizada desde `Ntizar-Design` |
| `.github/workflows/weekly.yml` | Refresh semanal + deploy de Pages |

## Fuente de Datos

- endpoint base del catálogo:
  - `https://datos.gob.es/apidata/catalog/dataset.json`
- ventana semanal por modificados:
  - `https://datos.gob.es/apidata/catalog/dataset/modified/begin/{YYYY-MM-DDTHH:mmZ}/end/{YYYY-MM-DDTHH:mmZ}.json?_sort=-modified&_pageSize=50&_page=0`

### Enriquecido europeo (data.europa.eu)

`scripts/enrich-europa.mjs` cruza cada dataset con su ficha en `data.europa.eu` y añade al payload:

| Campo | Qué es |
|---|---|
| `europa.score` | calidad de metadatos MQA, 0–7,5 (la evalúa la Comisión con DCAT-AP) |
| `europa.hvd` | marcado high-value dataset por la UE |
| `europa.formats` | formatos reconstruidos desde `dcat:mediaType` + extensión de la URL |
| `europa.url` | ficha pública en data.europa.eu |

El emparejamiento es por `identifier` (URI del publicador, igual en ambos catálogos) con fallback por
título, porque los registros sin `modified` en la ficha europea no aparecen en el índice paginado.

Trampas que ya resuelve el módulo (medidas, no supuestas): sin `filter=dataset` la search API ignora
las facetas en silencio; `quality_meas.scoring` NO es el MQA (son bandas 250/300/325/425); SPARQL
por GET devuelve 414 con muchas URIs, así que va por POST; y en datos.gob.es `dct:format` suele
apuntar al propio dataset, de modo que el formato se saca de `dcat:mediaType`.

Si data.europa.eu no responde, el módulo devuelve `europa: null` y el digest se genera igual.

## Heurísticas de Ranking

Suben más en ranking los datasets que traen:
- formatos reutilizables como `JSON`, `CSV`, `XML`, `GEOJSON`, `XLSX`
- temáticas con potencial de producto
- varias distribuciones
- metadatos razonablemente completos

El score final mezcla esa heurística (`baseScore`, 0–100) con la calidad europea:
`score = 0,65 × baseScore + 0,35 × (MQA/7,5 × 100)`, más 4 puntos si el dataset es HVD.
La heurística sola saturaba en 100 y dejaba el ranking en orden alfabético. Si un dataset no tiene
ficha europea se imputa el MQA medio de la muestra, para que un registro sin verificar no adelante
a uno verificado.

## Encaje con Ntizar

Este repo usa el lenguaje visual Ntizar en una versión más ligera y editorial:
- base clara
- acentos azul/naranja
- panels compactos glass
- contraste legible para tarjetas con bastante contenido
