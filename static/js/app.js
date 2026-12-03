let map;
let marker = null;
let flightCircle = null;
let selectedPosition = null;
let drones = [];

document.addEventListener("DOMContentLoaded", () => {
    initializeDate();
    initializeMap();
    loadDrones();
    initializeEvents();
    initializeChecklist();
});

function initializeMap() {
    const mapElement = document.getElementById("map");
    if (!mapElement) {
        console.error("A #map elem nem található.");
        return;
    }

    map = L.map("map", {
        zoomControl: true,
        attributionControl: true,
        preferCanvas: true
    });

    map.setView(CONFIG.DEFAULT_MAP_CENTER, CONFIG.DEFAULT_MAP_ZOOM);

    L.tileLayer(CONFIG.MAP_TILE_URL, {
        attribution: CONFIG.MAP_TILE_ATTRIBUTION,
        maxZoom: 19,
        minZoom: 3
    }).addTo(map);

    map.on("click", event => {
        setFlightLocation(event.latlng.lat, event.latlng.lng);
    });

    setTimeout(() => map.invalidateSize(), 250);

    window.addEventListener("resize", () => {
        if (!map) return;
        setTimeout(() => map.invalidateSize(true), 100);
    });

    if ("ResizeObserver" in window) {
        const observer = new ResizeObserver(() => {
            map.invalidateSize(false);
        });
        observer.observe(mapElement);
    }

    map.whenReady(() => {
        setTimeout(() => map.invalidateSize(true), 100);
        loadOpenDroneSpaceLayer();
    });
}

function setFlightLocation(latitude, longitude) {
    selectedPosition = { latitude, longitude };

    if (marker) {
        marker.remove();
        marker = null;
    }

    marker = L.marker([latitude, longitude], {
        keyboard: false
    }).addTo(map);

    marker.bindPopup(`
        <strong>Repülési terület</strong><br>
        ${latitude.toFixed(6)},
        ${longitude.toFixed(6)}
    `);

    updateCircle();

    document.getElementById("latValue").textContent = latitude.toFixed(6);
    document.getElementById("lonValue").textContent = longitude.toFixed(6);

    map.panTo([latitude, longitude], {
        animate: true
    });
}

function updateCircle() {
    if (!selectedPosition) return;

    const radius = Number(document.getElementById("radius").value);
    const center = [selectedPosition.latitude, selectedPosition.longitude];

    if (flightCircle) {
        flightCircle.setLatLng(center);
        flightCircle.setRadius(radius);
        return;
    }

    flightCircle = L.circle(center, {
        radius: radius,
        color: "#246b91",
        weight: 3,
        opacity: 0.95,
        fillColor: "#3c9ac0",
        fillOpacity: 0.14,
        interactive: false
    });

    flightCircle.addTo(map);
}

function initializeDate() {
    const date = new Date();
    const localDate = new Date(
        date.getTime() - date.getTimezoneOffset() * 60000
    ).toISOString().split("T")[0];

    document.getElementById("flightDate").value = localDate;
    document.getElementById("flightDate").min = localDate;
}

function initializeEvents() {
    document.getElementById("radius").addEventListener("input", event => {
        document.getElementById("radiusValue").textContent = Number(event.target.value).toLocaleString("hu-HU");
        updateCircle();
    });

    document.getElementById("addDroneButton").addEventListener("click", () => {
        document.getElementById("droneForm").classList.toggle("hidden");
    });

    document.getElementById("saveDroneButton").addEventListener("click", saveDrone);
    document.getElementById("cancelDroneButton").addEventListener("click", () => {
        document.getElementById("droneForm").classList.add("hidden");
    });
    document.getElementById("droneSelect").addEventListener("change", updateSelectedDrone);
    document.getElementById("locateButton").addEventListener("click", locateUser);
    document.getElementById("planButton").addEventListener("click", planFlight);

    document.getElementById("locationSearchButton").addEventListener("click", searchLocation);
    document.getElementById("locationSearch").addEventListener("keydown", event => {
        if (event.key === "Enter") {
            event.preventDefault();
            searchLocation();
        }
    });

    document.getElementById("refreshAirspaceButton").addEventListener("click", () => {
        if (!selectedPosition) {
            document.getElementById("mapStatus").textContent = "Először jelölj ki egy repülési pontot.";
            return;
        }
        document.getElementById("mapStatus").textContent = "Légtéradatok frissítése...";
        runAirspaceCheck().then(result => {
            if (result) {
                document.getElementById("mapStatus").textContent = "A légtéradatok frissítve lettek.";
            } else {
                document.getElementById("mapStatus").textContent = "A légtéradatok frítése nem sikerült.";
            }
        });
    });

    document.getElementById("airspaceToggle").addEventListener("change", event => {
        const layers = [airspaceLayer, openDroneSpaceLayer].filter(Boolean);
        layers.forEach(layer => {
            if (event.target.checked) layer.addTo(map);
            else map.removeLayer(layer);
        });
    });

    document.getElementById("zoneToggle").addEventListener("change", event => {
        if (!flightCircle) return;
        if (event.target.checked) {
            flightCircle.addTo(map);
        } else {
            map.removeLayer(flightCircle);
        }
    });
}

async function searchLocation() {
    const query = document.getElementById("locationSearch").value.trim();
    const resultsBox = document.getElementById("locationSearchResults");

    if (query.length < 2) {
        resultsBox.classList.add("hidden");
        resultsBox.innerHTML = "";
        return;
    }

    try {
        const url = new URL(CONFIG.GEOCODING_API);
        url.searchParams.set("name", query);
        url.searchParams.set("count", "5");

        const response = await fetch(url);
        const data = await response.json();
        const results = data?.results || [];

        if (!results.length) {
            resultsBox.innerHTML = `<div class="search-result-empty">Nincs találat: „${escapeHtml(query)}”</div>`;
        } else {
            resultsBox.innerHTML = results
                .map((item, index) => `
                    <button type="button" class="search-result" data-index="${index}">
                        <strong>${escapeHtml(item.name)}</strong>
                        <span>${escapeHtml([item.admin1, item.country].filter(Boolean).join(", "))}</span>
                    </button>
                `)
                .join("");

            resultsBox.querySelectorAll(".search-result").forEach(button => {
                button.addEventListener("click", () => {
                    const item = results[Number(button.dataset.index)];
                    setFlightLocation(item.latitude, item.longitude);
                    map.setView([item.latitude, item.longitude], 11);
                    document.getElementById("locationName").value = item.name;
                    resultsBox.classList.add("hidden");
                });
            });
        }

        resultsBox.classList.remove("hidden");
    } catch (error) {
        resultsBox.innerHTML = `<div class="search-result-empty">A helykeresés nem sikerült: ${escapeHtml(error.message)}</div>`;
        resultsBox.classList.remove("hidden");
    }
}

function loadDrones() {
    try {
        drones = JSON.parse(localStorage.getItem(CONFIG.STORAGE_KEY)) || [];
    } catch {
        drones = [];
    }
    renderDroneSelect();
}

function saveDrone() {
    const name = document.getElementById("droneName").value.trim();
    const type = document.getElementById("droneType").value;
    const weight = Number(document.getElementById("droneWeight").value);

    if (!name) {
        alert("Adj nevet a drónnak.");
        return;
    }

    if (!weight || weight <= 0) {
        alert("Adj meg érvényes tömeget.");
        return;
    }

    const drone = {
        id: crypto.randomUUID(),
        name,
        type,
        weight
    };

    drones.push(drone);
    localStorage.setItem(CONFIG.STORAGE_KEY, JSON.stringify(drones));
    renderDroneSelect();
    document.getElementById("droneSelect").value = drone.id;
    updateSelectedDrone();
    document.getElementById("droneForm").classList.add("hidden");
    document.getElementById("droneName").value = "";
    document.getElementById("droneWeight").value = "";
}

function renderDroneSelect() {
    const select = document.getElementById("droneSelect");
    select.innerHTML = `<option value="">Válassz drónt...</option>`;
    
    drones.forEach(drone => {
        const option = document.createElement("option");
        option.value = drone.id;
        option.textContent = `${drone.name} · ${drone.weight} g`;
        select.appendChild(option);
    });
}

function updateSelectedDrone() {
    const id = document.getElementById("droneSelect").value;
    const drone = drones.find(item => item.id === id);
    const container = document.getElementById("selectedDrone");

    if (!drone) {
        container.innerHTML = `<span class="drone-placeholder">Még nincs kiválasztott drón.</span>`;
        return;
    }

    container.innerHTML = `
        <div class="drone-selected-content">
            <strong>${escapeHtml(drone.name)}</strong>
            <span>${escapeHtml(drone.type)} · ${drone.weight} g</span>
        </div>
    `;
}

function locateUser() {
    if (!navigator.geolocation) {
        alert("A böngésző nem támogatja a helymeghatározást.");
        return;
    }

    navigator.geolocation.getCurrentPosition(
        position => {
            const { latitude, longitude } = position.coords;
            setFlightLocation(latitude, longitude);
            map.setView([latitude, longitude], 14);
        },
        () => {
            alert("Nem sikerült meghatározni a helyzetedet.");
        }
    );
}

async function planFlight() {
    if (!selectedPosition) {
        alert("Először jelölj ki egy repülési pontot a térképen.");
        return;
    }

    const droneId = document.getElementById("droneSelect").value;
    if (!droneId) {
        alert("Válassz ki egy drónt.");
        return;
    }

    const date = document.getElementById("flightDate").value;
    const time = document.getElementById("flightTime").value;

    if (!date || !time) {
        alert("Add meg a repülés dátumát és időpontját.");
        return;
    }

    const drone = drones.find(item => item.id === droneId);
    showResults();
    document.getElementById("resultLocation").textContent = `${date} · ${time} · ${drone.name}`;

    await Promise.all([
        runWeatherCheck(date, time),
        runAirspaceCheck()
    ]);

    buildRecommendations(drone);
}

function showResults() {
    const results = document.getElementById("results");
    results.classList.remove("hidden");

    setTimeout(() => {
        results.scrollIntoView({
            behavior: "smooth",
            block: "start"
        });
    }, 100);
}

async function runWeatherCheck(date, time) {
    const loading = document.getElementById("weatherLoading");
    const content = document.getElementById("weatherContent");

    loading.classList.remove("hidden");
    content.classList.add("hidden");

    try {
        const weather = await getWeather(
            selectedPosition.latitude,
            selectedPosition.longitude,
            date,
            time
        );

        const [description, emoji] = getWeatherDescription(weather.weatherCode);
        document.getElementById("weatherEmoji").textContent = emoji;
        document.getElementById("temperature").textContent = Math.round(weather.temperature);
        document.getElementById("weatherDescription").textContent = description;
        document.getElementById("wind").textContent = `${Math.round(weather.wind)} km/h`;
        document.getElementById("gust").textContent = `${Math.round(weather.gust)} km/h`;
        document.getElementById("rain").textContent = `${weather.rainProbability ?? 0}%`;
        document.getElementById("cloud").textContent = `${Math.round(weather.cloud)}%`;
        document.getElementById("visibility").textContent = `${(weather.visibility / 1000).toFixed(1)} km`;
        document.getElementById("uv").textContent = weather.uv ?? "—";

        const warning = document.getElementById("weatherWarning");
        const risks = getWeatherRisk(weather);

        if (risks.length) {
            warning.innerHTML = risks
                .map(risk => `• ${escapeHtml(risk.text)}`)
                .join("<br>");
            warning.classList.remove("hidden");
        } else {
            warning.classList.add("hidden");
        }

        loading.classList.add("hidden");
        content.classList.remove("hidden");

        return weather;
    } catch (error) {
        loading.textContent = `Nem sikerült lekérni az időjárást: ${error.message}`;
        return null;
    }
}

async function loadOpenDroneSpaceLayer() {
    const status = document.getElementById("mapStatus");
    if (status) status.textContent = "OpenDroneSpace statikus légterek frissítése...";
    try {
        const data = await getOpenDroneSpaceStaticData();
        renderOpenDroneSpaceLayer(map, data.features);
        const toggle = document.getElementById("airspaceToggle");
        if (toggle && !toggle.checked && openDroneSpaceLayer) map.removeLayer(openDroneSpaceLayer);
        if (status) {
            const dynamicNote = "A napi dinamikus AUP/NOTAM-adatok ebben a nyilvános adatcsomagban nem szerepelnek.";
            status.textContent = `OpenDroneSpace statikus rétegek betöltve: ${data.count} geometria. ${dynamicNote}`;
        }
    } catch (error) {
        console.error("OpenDroneSpace betöltési hiba:", error);
        if (status) status.textContent = `OpenDroneSpace-adatok nem érhetők el: ${error.message}`;
    }
}

async function runAirspaceCheck() {
    const loading = document.getElementById("airspaceLoading");
    const content = document.getElementById("airspaceContent");

    loading.classList.remove("hidden");
    content.classList.add("hidden");

    try {
        const radius = Number(document.getElementById("radius").value);
        const result = await getAirspaces(
            selectedPosition.latitude,
            selectedPosition.longitude,
            radius
        );

        renderAirspaceResult(result);
        renderAirspaceLayer(map, Array.isArray(result.features) ? result.features : []);
        if (!document.getElementById("airspaceToggle").checked) {
            if (airspaceLayer) map.removeLayer(airspaceLayer);
            if (openDroneSpaceLayer) map.removeLayer(openDroneSpaceLayer);
        }

        loading.classList.add("hidden");
        content.classList.remove("hidden");

        return result;
    } catch (error) {
        loading.textContent = `Nem sikerült lekérni a légtéradatokat: ${error.message}`;
        return null;
    }
}

function renderAirspaceResult(result) {
    const summary = document.getElementById("airspaceSummary");
    const list = document.getElementById("airspaceList");

    if (result.status === "unknown") {
        summary.className = "airspace-summary warning";
        summary.textContent = result.message;
        list.innerHTML = `<div class="airspace-item">
            <strong>Automatikus ellenőrzés nem elérhető</strong>
            <span>
                Állítsd be az OpenAIP API kulcsot,
                majd ellenőrizd az aktuális hivatalos
                mydronespace adatokat is.
            </span>
        </div>`;
        return;
    }

    if (result.status === "warning") {
        summary.className = "airspace-summary warning";
        summary.textContent = result.message;
    } else {
        summary.className = "airspace-summary";
        summary.textContent = result.message;
    }

    if (!result.items.length) {
        list.innerHTML = `<div class="airspace-item">
            <strong>Nem található közeli légtéradat.</strong>
            <span>
                Ez nem jelenti automatikusan azt,
                hogy a repülés jogilag engedélyezett.
            </span>
        </div>`;
        return;
    }

    list.innerHTML = result.items
        .map(airspace => `
            <div class="airspace-item">
                <strong>${escapeHtml(airspace.name)}</strong>
                <span>
                    Típus:
                    ${escapeHtml(airspace.type)}
                    ·
                    Osztály:
                    ${escapeHtml(airspace.class)}
                </span>
            </div>
        `)
        .join("");
}

function buildRecommendations(drone) {
    const container = document.getElementById("recommendations");
    const recommendations = [];

    recommendations.push({
        type: "ok",
        text: `Kiválasztott drón: ${drone.name} (${drone.weight} g).`
    });

    const weatherWarning = document.getElementById("weatherWarning");
    if (!weatherWarning.classList.contains("hidden")) {
        recommendations.push({
            type: "warning",
            text: "Az időjárási előrejelzés alapján a repülés fokozott figyelmet igényel."
        });
    } else {
        recommendations.push({
            type: "ok",
            text: "Az időjárási adatok alapján nem látható kiemelt időjárási kockázat."
        });
    }

    const airspaceSummary = document.getElementById("airspaceSummary");
    if (airspaceSummary.classList.contains("danger")) {
        recommendations.push({
            type: "danger",
            text: "A kijelölt terület légtérkorlátozást érinthet. Repülés előtt kötelező ellenőrizni a hivatalos légteret."
        });
    } else {
        recommendations.push({
            type: "warning",
            text: "A légtérinformációt mindig ellenőrizd a hivatalos mydronespace rendszerben is."
        });
    }

    container.innerHTML = `
        <div class="recommendation-list">
            ${recommendations
                .map(item => `
                    <div class="recommendation ${item.type}">
                        <span>
                            ${item.type === "danger" ? "!" : item.type === "warning" ? "!" : "✓"}
                        </span>
                        <div>${escapeHtml(item.text)}</div>
                    </div>
                `)
                .join("")}
        </div>
    `;
}