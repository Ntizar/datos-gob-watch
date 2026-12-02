// enrich-europa.mjs — capa de enriquecido desde data.europa.eu
//
// Para cada dataset del digest (que viene de datos.gob.es) busca su ficha en
// data.europa.eu y añade:
//   europa.score   score MQA real (0-7.5) — el único comparable entre países
//   europa.hvd     high-value dataset marcado por la UE
//   europa.formats formatos reconstruidos desde dcat:mediaType + extensión
//   europa.url     ficha pública
//
// El emparejamiento es por `identifier` (URI del publicador), que ambos
// catálogos usan igual. Fallback por título normalizado.
//
// Trampas conocidas (medidas):
//  - Sin `filter=dataset` la search API ignora las facetas en silencio.
//  - `quality_meas.scoring` NO es el score MQA (son bandas 250/300/325/425).
//  - SPARQL por GET da 414 con muchas URIs: usar POST form-encoded.
//  - El endpoint de detalle no devuelve formato: hay que ir a SPARQL.

const SEARCH = "https://data.europa.eu/api/hub/search/search";
const MQA = "https://data.europa.eu/api/mqa/cache/datasets/";
const SPARQL = "https://data.europa.eu/sparql";
const CATALOG = "datos-gob-es";
const UA = "datos-gob-watch/1.0 (+https://github.com/Ntizar/datos-gob-watch)";

const TABULAR = new Set(["CSV", "TSV", "JSON", "JSONSTAT", "NDJSON", "GEOJSON", "XLS", "XLSX", "ODS", "PARQUET", "GPKG"]);

const MEDIA_MAP = {
  "TAB-SEPARATED-VALUES": "TSV",
  "COMMA-SEPARATED-VALUES": "CSV",
  "VND.OPENXMLFORMATS-OFFICEDOCUMENT.SPREADSHEETML.SHEET": "XLSX",
  "VND.OASIS.OPENDOCUMENT.SPREADSHEET": "ODS",
  "APPLICATION.GEO+JSON": "GEOJSON",
  "APPLICATION.JSON": "JSON",
  "APPLICATION.VND.MS-EXCEL": "XLS",
  "TEXT.CSV": "CSV"
};

const EXT_MAP = {
  csv: "CSV", tsv: "TSV", json: "JSON", jsonstat: "JSONSTAT", xls: "XLS", xlsx: "XLSX",
  ods: "ODS", parquet: "PARQUET", gpkg: "GPKG", geojson: "GEOJSON", kml: "KML", zip: "ZIP"
};

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function request(url, { method = "GET", body, accept = "application/json", tries = 3, timeout = 45000 } = {}) {
  let lastError;
  for (let attempt = 0; attempt < tries; attempt += 1) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeout);
    try {
      const response = await fetch(url, {
        method,
        body,
        signal: controller.signal,
        headers: { "User-Agent": UA, Accept: accept, ...(body ? { "Content-Type": "application/x-www-form-urlencoded" } : {}) }
      });
      if (!response.ok) throw new Error(`HTTP ${response.status} ${url.slice(0, 90)}`);
      return await response.json();
    } catch (error) {
      lastError = error;
      await sleep(800 * 2 ** attempt);
    } finally {
      clearTimeout(timer);
    }
  }
  throw lastError;
}

function matchKey(value) {
  return String(value || "")
    .trim()
    .replace(/^http:\/\//i, "https://")
    .replace(/\/+$/, "")
    .toLowerCase();
}

function titleKey(value) {
  return String(value || "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

function normFormat(raw) {
  let value = String(raw || "").trim();
  if (!value) return null;
  if (value.includes("/")) value = value.replace(/\/+$/, "").split("/").pop();
  value = value.split(";")[0].trim().toUpperCase();
  if (MEDIA_MAP[value]) return MEDIA_MAP[value];
  if (value.length > 14 && value.includes(".")) return null;
  return value || null;
}

function extFormat(url) {
  const tail = String(url || "").split("?")[0].split("#")[0].replace(/\/+$/, "").split("/").pop();
  if (!tail || !tail.includes(".")) return null;
  return EXT_MAP[tail.split(".").pop().toLowerCase()] || null;
}

async function searchPage(page, limit = 100) {
  const params = new URLSearchParams({
    q: "",
    filter: "dataset",
    limit: String(limit),
    page: String(page),
    sort: "modified+desc",
    facets: JSON.stringify({ catalog: [CATALOG] })
  });
  const payload = await request(`${SEARCH}?${params}`);
  return payload.result;
}

/**
 * Búsqueda puntual por título, para los registros que no aparecen en el
 * índice paginado (los que no tienen `modified` en la ficha europea y por
 * tanto caen al final del orden por fecha).
 */
async function searchByTitle(title) {
  const params = new URLSearchParams({
    q: String(title || "").slice(0, 120),
    filter: "dataset",
    limit: "5",
    facets: JSON.stringify({ catalog: [CATALOG] })
  });
  const payload = await request(`${SEARCH}?${params}`, { tries: 2, timeout: 25000 });
  const rows = payload?.result?.results || [];
  const wanted = titleKey(title);
  const best = rows.find((row) => titleKey(row.title?.es || row.title?.en) === wanted)
    || rows.find((row) => titleKey(row.title?.es || row.title?.en).startsWith(wanted.slice(0, 40)));
  if (!best) return null;
  return {
    edpId: best.id,
    identifier: Array.isArray(best.identifier) ? best.identifier : [best.identifier].filter(Boolean),
    title: best.title?.es || best.title?.en || "",
    hvd: Boolean(best.is_hvd),
    modified: String(best.modified || "").slice(0, 10)
  };
}

/**
 * Índice de fichas europeas recientes del catálogo español.
 * minModified: fecha ISO (YYYY-MM-DD) a partir de la cual parar de paginar.
 */
export async function buildEuropaIndex({ maxPages = 8, minModified } = {}) {
  const byKey = new Map();
  let total = null;

  for (let page = 0; page < maxPages; page += 1) {
    const result = await searchPage(page);
    total = result.count ?? total;
    const rows = result.results || [];
    if (rows.length === 0) break;

    let reachedCutoff = false;
    for (const row of rows) {
      const modified = String(row.modified || "").slice(0, 10);
      if (minModified && modified && modified < minModified) {
        reachedCutoff = true;
        break;
      }
      const entry = {
        edpId: row.id,
        identifier: Array.isArray(row.identifier) ? row.identifier : [row.identifier].filter(Boolean),
        title: row.title?.es || row.title?.en || "",
        hvd: Boolean(row.is_hvd),
        modified
      };
      for (const id of entry.identifier) byKey.set(matchKey(id), entry);
      if (!entry.title) continue;
      const tk = `t:${titleKey(entry.title)}`;
      if (!byKey.has(tk)) byKey.set(tk, entry);
    }

    if (reachedCutoff || rows.length < 100) break;
  }

  return { byKey, total };
}

export async function fetchMqaScores(edpIds, { concurrency = 6 } = {}) {
  const scores = new Map();
  const queue = [...edpIds];

  async function worker() {
    while (queue.length) {
      const id = queue.shift();
      try {
        const payload = await request(MQA + encodeURIComponent(id), { tries: 2, timeout: 20000 });
        const first = payload?.result?.results?.[0];
        scores.set(id, first?.dataset?.score ?? null);
      } catch {
        scores.set(id, null);
      }
    }
  }

  await Promise.all(Array.from({ length: Math.min(concurrency, queue.length || 1) }, worker));
  return scores;
}

export async function fetchFormats(edpIds, { chunk = 120 } = {}) {
  const formats = new Map();
  for (const id of edpIds) formats.set(id, new Set());

  for (let start = 0; start < edpIds.length; start += chunk) {
    const slice = edpIds.slice(start, start + chunk);
    const values = slice.map((id) => `<http://data.europa.eu/88u/dataset/${id}>`).join(" ");
    const query = `PREFIX dcat: <http://www.w3.org/ns/dcat#>
PREFIX dct: <http://purl.org/dc/terms/>
SELECT ?d ?mt ?acc WHERE {
  VALUES ?d { ${values} }
  OPTIONAL {
    ?d dcat:distribution ?dist .
    OPTIONAL { ?dist dcat:mediaType ?m . BIND(STR(?m) AS ?mt) }
    OPTIONAL { ?dist dcat:accessURL ?a . BIND(STR(?a) AS ?acc) }
  }
}`;
    const body = new URLSearchParams({ query }).toString();
    const payload = await request(SPARQL, { method: "POST", body, accept: "application/sparql-results+json", timeout: 90000 });
    for (const binding of payload?.results?.bindings || []) {
      const id = String(binding.d?.value || "").split("/").pop();
      const bucket = formats.get(id);
      if (!bucket) continue;
      const media = normFormat(binding.mt?.value);
      if (media) bucket.add(media);
      const byExt = extFormat(binding.acc?.value);
      if (byExt) bucket.add(byExt);
    }
  }

  return formats;
}

/**
 * Enriquece items del digest. Devuelve el array con `europa` en cada item.
 */
export async function enrichDatasets(items, { maxPages = 8 } = {}) {
  if (!items.length) return items;

  const dates = items.map((item) => String(item.modified || "").slice(0, 10)).filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d));
  const minModified = dates.length ? dates.sort()[0] : undefined;

  let index;
  try {
    index = await buildEuropaIndex({ maxPages, minModified });
  } catch (error) {
    console.error(`[enrich] índice europeo no disponible: ${error.message}`);
    return items.map((item) => ({ ...item, europa: null }));
  }

  const hits = new Map();
  for (const item of items) {
    const keys = [item.id, item.datasetUrl].filter(Boolean).map(matchKey);
    let entry = keys.map((key) => index.byKey.get(key)).find(Boolean);
    if (!entry) entry = index.byKey.get(`t:${titleKey(item.title)}`);
    if (entry) hits.set(item.id, entry);
  }

  // Los registros sin `modified` en la ficha europea quedan fuera del índice:
  // se buscan de uno en uno por título.
  const pending = items.filter((item) => !hits.has(item.id));
  if (pending.length) {
    const queue = [...pending];
    async function worker() {
      while (queue.length) {
        const item = queue.shift();
        try {
          const entry = await searchByTitle(item.title);
          if (entry) hits.set(item.id, entry);
        } catch {
          /* sin ficha: se queda sin enriquecer */
        }
      }
    }
    await Promise.all(Array.from({ length: Math.min(3, queue.length) }, worker));
  }

  const edpIds = [...new Set([...hits.values()].map((entry) => entry.edpId))];
  const [scores, formats] = await Promise.all([fetchMqaScores(edpIds), fetchFormats(edpIds)]);

  return items.map((item) => {
    const entry = hits.get(item.id);
    if (!entry) return { ...item, europa: null };
    const list = [...(formats.get(entry.edpId) || [])].sort();
    return {
      ...item,
      europa: {
        id: entry.edpId,
        url: `https://data.europa.eu/data/datasets/${entry.edpId}`,
        score: scores.get(entry.edpId) ?? null,
        hvd: entry.hvd,
        formats: list,
        tabular: list.some((format) => TABULAR.has(format))
      }
    };
  });
}

// CLI de comprobación: enriquece data/latest.json en memoria y resume.
if (process.argv[1] && process.argv[1].endsWith("enrich-europa.mjs")) {
  const { readFile } = await import("node:fs/promises");
  const path = await import("node:path");
  const payload = JSON.parse(await readFile(path.resolve("data/latest.json"), "utf8"));
  const enriched = await enrichDatasets(payload.items);
  const matched = enriched.filter((item) => item.europa);
  console.log(`items: ${enriched.length} · emparejados: ${matched.length}`);
  console.log(`con score MQA: ${matched.filter((i) => i.europa.score != null).length} · HVD: ${matched.filter((i) => i.europa.hvd).length}`);
  for (const item of enriched.slice(0, 8)) {
    const e = item.europa;
    console.log(` - ${(item.title || "").slice(0, 52).padEnd(54)} ${e ? `MQA ${e.score ?? "-"} ${e.hvd ? "HVD" : ""} [${e.formats.slice(0, 3).join(",")}]` : "(sin ficha)"}`);
  }
}
