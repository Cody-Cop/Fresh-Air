let airspaceLayer = null;
let openDroneSpaceLayer = null;
let airspaceData = [];

async function getOpenDroneSpaceStaticData() {
    const response = await fetch(`/api/opendronespace/static?refresh=${Date.now()}`, {
        cache: "no-store",
        headers: { Accept: "application/json" }
    });
    const data = await response.json();
    if (!response.ok || data.status !== "ok") {
        throw new Error(data.error || "Az OpenDroneSpace statikus adatai nem érhetők el.");
    }
    return data;
}

function renderOpenDroneSpaceLayer(map, features) {
    clearOpenDroneSpaceLayer();
    if (!map || !Array.isArray(features) || !features.length) return;

    openDroneSpaceLayer = L.geoJSON({ type: "FeatureCollection", features }, {
        style: feature => airspaceStyle(feature.properties),
        onEachFeature: (feature, layer) => {
            const p = feature.properties || {};
            layer.bindPopup(buildAirspacePopup({
                ...p,
                type: `OpenDroneSpace · ${p.category || p.type || "légtér"}`,
                icaoClass: p.icaoClass || p.airspaceClass || "—"
            }));
        }
    }).addTo(map);
}

function clearOpenDroneSpaceLayer() {
    if (openDroneSpaceLayer) {
        openDroneSpaceLayer.remove();
        openDroneSpaceLayer = null;
    }
}

async function getAirspaces(latitude, longitude, radius) {
    if (!/^https?:$/.test(window.location.protocol)) {
        throw new Error("Indítsd el a szervert: npm install && npm start");
    }

    const safeRadius = Math.min(
        Math.max(Number(radius) || 500, 50),
        CONFIG.MAP_MAX_AIRSPACE_RADIUS
    );

    const url = new URL(CONFIG.AIRSPACE_API, window.location.origin);
    url.searchParams.set("latitude", latitude);
    url.searchParams.set("longitude", longitude);
    url.searchParams.set("radius", safeRadius);

    const response = await fetch(url, { headers: { Accept: "application/json" } });
    const data = await response.json();
    if (!response.ok) {
        throw new Error(data?.message || data?.error || "A légtérszolgáltatás nem érhető el.");
    }
    airspaceData = Array.isArray(data.items) ? data.items : [];
    return { ...data, items: airspaceData };
}

function renderAirspaceLayer(map, features) {
    clearAirspaceLayer();

    if (!map || !Array.isArray(features) || !features.length) {
        return;
    }

    const valid = features
        .filter(feature => feature?.geometry);

    if (!valid.length) {
        return;
    }

    airspaceLayer = L.geoJSON({
        type: "FeatureCollection",
        features: valid
    }, {
        style: feature => airspaceStyle(feature.properties),
        onEachFeature: (feature, layer) => {
            const item = feature.properties;
            layer.bindPopup(buildAirspacePopup(item));
        }
    });

    airspaceLayer.addTo(map);
}

function clearAirspaceLayer() {
    if (airspaceLayer) {
        airspaceLayer.remove();
        airspaceLayer = null;
    }
}

function airspaceStyle(airspace) {
    const riskLevel = airspace?.riskLevel;

    if (riskLevel === "danger") {
        return {
            color: "#c62828",
            fillColor: "#ef5350",
            weight: 3,
            opacity: 0.95,
            fillOpacity: 0.22,
            dashArray: null
        };
    }

    if (riskLevel === "warning") {
        return {
            color: "#ef6c00",
            fillColor: "#ffb300",
            weight: 2,
            opacity: 0.9,
            fillOpacity: 0.15,
            dashArray: "7 5"
        };
    }

    if (riskLevel === "info") {
        return {
            color: "#1976d2",
            fillColor: "#42a5f5",
            weight: 2,
            opacity: 0.75,
            fillOpacity: 0.08,
            dashArray: "8 5"
        };
    }

    return {
        color: "#607d8b",
        fillColor: "#90a4ae",
        weight: 1.5,
        opacity: 0.6,
        fillOpacity: 0.05
    };
}

function buildAirspacePopup(airspace) {
    const riskLabel = {
        danger: "Korlátozó",
        warning: "Ellenőrizendő",
        info: "Tájékoztató"
    }[airspace?.riskLevel] ?? "Tájékoztató";

    return `
        <div class="airspace-popup">
            <strong>${escapeHtml(airspace.name)}</strong>
            <div>Típus: ${escapeHtml(airspace.type)}</div>
            <div>ICAO osztály: ${escapeHtml(airspace.icaoClass || "—")}</div>
            <div>Alsó határ: ${escapeHtml(airspace.lowerLimit ?? "—")}</div>
            <div>Felső határ: ${escapeHtml(airspace.upperLimit ?? "—")}</div>
            <div>Kockázati szint: ${riskLabel}</div>
        </div>
    `;
}

function isRestrictiveAirspace(airspace) {
    return ["danger", "warning"].includes(airspace?.riskLevel);
}

function escapeHtml(value) {
    return String(value ?? "")
        .replaceAll("&", "&amp;")
        .replaceAll("<", "&lt;")
        .replaceAll(">", "&gt;")
        .replaceAll('"', "&quot;")
        .replaceAll("'", "&#039;");
}