import "dotenv/config";
import express from "express";
import helmet from "helmet";
import rateLimit from "express-rate-limit";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const PORT = Number(process.env.PORT || 3000);
const OPENAIP_API_KEY = process.env.OPENAIP_API_KEY || "";
const OPENAIP_API_URL = process.env.OPENAIP_API_URL || "https://api.core.openaip.net/api";

app.disable("x-powered-by");
app.set("trust proxy", 1);

app.use(express.json({ limit: "100kb" }));

app.use(helmet({
    contentSecurityPolicy: {
        directives: {
            defaultSrc: ["'self'"],
            scriptSrc: ["'self'", "https://unpkg.com"],
            styleSrc: ["'self'", "https://unpkg.com", "'unsafe-inline'"],
            imgSrc: ["'self'", "data:", "blob:", "https://unpkg.com", "https://tile.openstreetmap.org"],
            connectSrc: ["'self'", "https://api.open-meteo.com", "https://geocoding-api.open-meteo.com"],
            fontSrc: ["'self'", "data:"],
            objectSrc: ["'none'"],
            baseUri: ["'self'"],
            formAction: ["'self'"],
            frameAncestors: ["'none'"]
        }
    },
    referrerPolicy: {
        policy: "strict-origin-when-cross-origin"
    }
}));

const airspaceLimiter = rateLimit({
    windowMs: 60 * 1000,
    limit: 30,
    standardHeaders: true,
    legacyHeaders: false,
    message: {
        error: "Túl sok légtérlekérés történt. Próbáld újra egy perc múlva."
    }
});

const airspaceCache = new Map();
const CACHE_TTL = 60 * 1000;

function getCacheKey(latitude, longitude, radius) {
    return [Number(latitude).toFixed(4), Number(longitude).toFixed(4), Number(radius)].join(":");
}

function getCached(key) {
    const item = airspaceCache.get(key);
    if (!item) return null;
    if (Date.now() - item.timestamp > CACHE_TTL) {
        airspaceCache.delete(key);
        return null;
    }
    return item.data;
}

function setCached(key, data) {
    airspaceCache.set(key, {
        timestamp: Date.now(),
        data
    });

    if (airspaceCache.size > 100) {
        const oldestKey = airspaceCache.keys().next().value;
        if (oldestKey) {
            airspaceCache.delete(oldestKey);
        }
    }
}

function parseCoordinate(value, min, max) {
    const number = Number(value);
    if (!Number.isFinite(number) || number < min || number > max) {
        return null;
    }
    return number;
}

function classifyAirspace(type, name, icaoClass) {
    const source = [type, name, icaoClass]
        .filter(Boolean)
        .join(" ")
        .toUpperCase();

    const dangerKeywords = [
        "PROHIBITED", "NO DRONE", "NO-DRONE", "RESTRICTED", "DANGER",
        "TEMPORARY RESERVED", "TEMPORARY SEGREGATED"
    ];

    const warningKeywords = [
        "CTR", "TMA", "RMZ", "TMZ", "TRA", "TSA", "MOA", "MATZ",
        "CONTROL ZONE", "CONTROL AREA"
    ];

    if (dangerKeywords.some(keyword => source.includes(keyword))) {
        return "danger";
    }

    if (warningKeywords.some(keyword => source.includes(keyword))) {
        return "warning";
    }

    return "info";
}

function normalizeFeature(feature) {
    const properties = feature?.properties || feature || {};
    const name = properties.name || properties.designator || properties.identifier || "Ismeretlen légtér";
    const type = properties.type ?? properties.airspaceType ?? "Ismeretlen";
    const icaoClass = properties.icaoClass ?? properties.class ?? "—";
    const riskLevel = classifyAirspace(type, name, icaoClass);

    return {
        type: "Feature",
        id: feature?._id || feature?.id || properties._id || properties.id || crypto.randomUUID(),
        geometry: feature?.geometry || properties.geometry || null,
        properties: {
            ...properties,
            name,
            type,
            icaoClass,
            riskLevel,
            lowerLimit: properties.lowerLimit ?? properties.lowerCeiling ?? null,
            upperLimit: properties.upperLimit ?? properties.upperCeiling ?? null
        }
    };
}

app.get("/api/airspaces", airspaceLimiter, async (request, response) => {
    const latitude = parseCoordinate(
        request.query.latitude ?? request.query.lat,
        -90, 90
    );
    const longitude = parseCoordinate(
        request.query.longitude ?? request.query.lng ?? request.query.lon,
        -180, 180
    );
    let radius = Number(request.query.radius);

    if (latitude === null || longitude === null) {
        return response.status(400).json({
            error: "Érvénytelen koordináta."
        });
    }

    if (!Number.isFinite(radius)) {
        radius = 500;
    }

    radius = Math.min(Math.max(radius, 50), 5000);

    if (!OPENAIP_API_KEY) {
        return response.json({
            status: "unknown",
            message: "Az OpenAIP proxy nincs konfigurálva.",
            items: [],
            features: [],
            checkedAt: new Date().toISOString()
        });
    }

    const cacheKey = getCacheKey(latitude, longitude, radius);
    const cached = getCached(cacheKey);

    if (cached) {
        return response.json({
            ...cached,
            cached: true
        });
    }

    try {
        const url = new URL(`${OPENAIP_API_URL}/airspaces`);
        url.searchParams.set("page", "1");
        url.searchParams.set("limit", "500");
        url.searchParams.set("pos", `${latitude},${longitude}`);
        url.searchParams.set("dist", String(radius));
        url.searchParams.set("sortBy", "name");
        url.searchParams.set("sortDesc", "false");

        const upstream = await fetch(url, {
            method: "GET",
            headers: {
                "Accept": "application/json",
                "x-openaip-api-key": OPENAIP_API_KEY,
                "User-Agent": "Fresh-Air-DronePlanner/2.0"
            },
            signal: AbortSignal.timeout(12000)
        });

        if (!upstream.ok) {
            const body = await upstream.text().catch(() => "");
            console.error("OpenAIP upstream error:", upstream.status, body.slice(0, 500));
            return response.status(502).json({
                error: `Az OpenAIP szolgáltatás hibát adott (${upstream.status}).`
            });
        }

        const data = await upstream.json();
        let features = [];

        if (Array.isArray(data?.features)) {
            features = data.features;
        } else if (Array.isArray(data?.items)) {
            features = data.items;
        } else if (Array.isArray(data?.data)) {
            features = data.data;
        }

        features = features
            .map(normalizeFeature)
            .filter(feature => feature.geometry);

        const dangerous = features.filter(feature => feature.properties.riskLevel === "danger");
        const warnings = features.filter(feature => feature.properties.riskLevel === "warning");

        const result = {
            status: dangerous.length > 0 ? "danger" : warnings.length > 0 ? "warning" : "clear",
            message: dangerous.length > 0
                ? "A kijelölt repülési zóna potenciálisan korlátozó vagy veszélyes légteret érint."
                : warnings.length > 0
                    ? "A kijelölt zóna légiforgalmi vagy egyéb ellenőrzést igénylő légteret érint."
                    : "A lekérdezett OpenAIP adatok között nem találtunk kiemelt korlátozó légteret.",
            items: features.map(feature => feature.properties),
            features,
            count: features.length,
            checkedAt: new Date().toISOString(),
            source: "OpenAIP"
        };

        setCached(cacheKey, result);
        return response.json(result);
    } catch (error) {
        console.error("Airspace proxy error:", error);
        return response.status(502).json({
            error: "Nem sikerült elérni az OpenAIP szolgáltatást."
        });
    }
});



// OpenDroneSpace public static GeoJSON layers (as referenced by its public static-data bundle).
const ODS_BASE_URL = "https://opendrone.space";
const ODS_LAYER_FILES = [
    { path: "/data/airspaces.geojson", required: true },
    { path: "/data/aerodrome-zones.geojson" },
    { path: "/data/rmz-tmz.geojson" },
    { path: "/data/protected-zones.geojson" },
    { path: "/data/no-drone-zones.geojson", required: true },
    { path: "/data/osm-zones.geojson" }
];
let odsStaticCache = null;
let odsStaticCacheAt = 0;
const ODS_CACHE_TTL = 5 * 60 * 1000;

app.get("/api/opendronespace/static", airspaceLimiter, async (request, response) => {
    response.set("Cache-Control", "no-store");
    if (odsStaticCache && Date.now() - odsStaticCacheAt < ODS_CACHE_TTL) {
        return response.json({ ...odsStaticCache, cached: true });
    }

    try {
        const results = await Promise.all(ODS_LAYER_FILES.map(async layer => {
            const upstream = await fetch(new URL(layer.path, ODS_BASE_URL), {
                headers: { Accept: "application/geo+json, application/json" },
                signal: AbortSignal.timeout(15000)
            });
            if (!upstream.ok) {
                if (!layer.required && [404, 410].includes(upstream.status)) return null;
                throw new Error(`${layer.path}: HTTP ${upstream.status}`);
            }
            const json = await upstream.json();
            if (!json || !Array.isArray(json.features)) {
                if (!layer.required) return null;
                throw new Error(`${layer.path}: érvénytelen GeoJSON`);
            }
            return { path: layer.path, metadata: json.metadata ?? null, features: json.features };
        }));

        const layers = results.filter(Boolean);
        const features = layers.flatMap(layer => layer.features.map((feature, index) => {
            const props = feature.properties ?? {};
            const category = props.category ?? "other";
            const name = props.name ?? props.code_id ?? props.designator ?? "Ismeretlen légtér";
            const normalizedCategory = String(category).toLowerCase();
            const restrictive = ["prohibited", "restricted", "danger", "no-drone", "ndz", "state-facility"].includes(normalizedCategory);
            return {
                ...feature,
                id: feature.id ?? `${layer.path}:${index}`,
                properties: {
                    ...props,
                    name,
                    type: category,
                    category,
                    icaoClass: props.airspace_class ?? "—",
                    lowerLimit: props.lower ?? null,
                    upperLimit: props.upper ?? null,
                    riskLevel: restrictive ? "danger" : (["ctr", "tma", "mtma", "tra", "tda", "rmz", "tmz", "tiz", "dropzone", "aerobatic", "glider"].includes(normalizedCategory) ? "warning" : "info"),
                    source: "OpenDroneSpace",
                    sourceFile: layer.path,
                    sourceId: props.source_id ?? layer.metadata?.sourceId ?? "OpenDroneSpace"
                }
            };
        })).filter(feature => feature.geometry);

        odsStaticCache = {
            status: "ok",
            source: "OpenDroneSpace – nyilvános statikus GeoJSON rétegek",
            features,
            count: features.length,
            layers: layers.map(layer => ({ path: layer.path, count: layer.features.length })),
            checkedAt: new Date().toISOString(),
            dynamicDataIncluded: false
        };
        odsStaticCacheAt = Date.now();
        return response.json(odsStaticCache);
    } catch (error) {
        console.error("OpenDroneSpace static data error:", error);
        return response.status(502).json({
            status: "unavailable",
            error: "Az OpenDroneSpace nyilvános statikus GeoJSON adatai jelenleg nem érhetők el.",
            detail: error.message,
            checkedAt: new Date().toISOString()
        });
    }
});

app.get("/api/health", (request, response) => {
    response.json({
        status: "ok",
        openAipConfigured: Boolean(OPENAIP_API_KEY),
        time: new Date().toISOString()
    });
});

const PROTECTED_PATH_SEGMENTS = new Set([
    ".env", ".env.local", ".env.production", ".git", ".gitignore",
    "server.js", "package.json", "package-lock.json", "node_modules"
]);

function isProtectedPath(pathName) {
    if (!pathName) return false;
    const segments = String(pathName).split(/[\\/]+/).filter(Boolean);
    return segments.some(segment => PROTECTED_PATH_SEGMENTS.has(segment));
}

app.use(express.static(__dirname, {
    extensions: ["html"],
    maxAge: process.env.NODE_ENV === "production" ? "1h" : 0,
    filter: (request, pathName) => !isProtectedPath(pathName)
}));

app.get("*splat", (request, response) => {
    if (isProtectedPath(request.path)) {
        return response.status(404).json({ error: "Nem található." });
    }
    response.sendFile(path.join(__dirname, "index.html"));
});

app.listen(PORT, () => {
    console.log(`Fresh-Air fut: http://localhost:${PORT}`);
    console.log(`OpenAIP proxy: ${OPENAIP_API_KEY ? "konfigurálva" : "NINCS API KULCS"}`);
});