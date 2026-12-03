async function getWeather(latitude, longitude, date, time) {
    const url = new URL(CONFIG.WEATHER_API);
    url.searchParams.set("latitude", latitude);
    url.searchParams.set("longitude", longitude);
    url.searchParams.set("hourly", [
        "temperature_2m",
        "relative_humidity_2m",
        "precipitation_probability",
        "precipitation",
        "weather_code",
        "cloud_cover",
        "visibility",
        "wind_speed_10m",
        "wind_gusts_10m",
        "wind_direction_10m",
        "uv_index"
    ].join(","));
    url.searchParams.set("forecast_days", "16");
    url.searchParams.set("timezone", "auto");

    const response = await fetch(url);
    
    if (!response.ok) {
        throw new Error("Az időjárási szolgáltatás nem érhető el.");
    }

    const data = await response.json();
    const target = `${date}T${time}`;
    const index = data?.hourly?.time?.findIndex(value => value === target);

    if (index === -1 || index === undefined) {
        throw new Error("A választott időpontra nincs elérhető előrejelzés.");
    }

    return {
        temperature: numberOrNull(data.hourly.temperature_2m[index]),
        humidity: numberOrNull(data.hourly.relative_humidity_2m[index]),
        rainProbability: numberOrNull(data.hourly.precipitation_probability[index]),
        precipitation: numberOrNull(data.hourly.precipitation[index]),
        weatherCode: numberOrNull(data.hourly.weather_code[index]),
        cloud: numberOrNull(data.hourly.cloud_cover[index]),
        visibility: numberOrNull(data.hourly.visibility[index]),
        wind: numberOrNull(data.hourly.wind_speed_10m[index]),
        gust: numberOrNull(data.hourly.wind_gusts_10m[index]),
        windDirection: numberOrNull(data.hourly.wind_direction_10m[index]),
        uv: numberOrNull(data.hourly.uv_index[index])
    };
}

function getWeatherDescription(code) {
    const descriptions = {
        0: ["Derült", "☀️"],
        1: ["Többnyire derült", "🌤️"],
        2: ["Részben felhős", "⛅"],
        3: ["Borult", "☁️"],
        45: ["Ködös", "🌫️"],
        48: ["Zúzmarás köd", "🌫️"],
        51: ["Enyhe szitálás", "🌦️"],
        53: ["Szitálás", "🌦️"],
        55: ["Erős szitálás", "🌧️"],
        61: ["Enyhe eső", "🌦️"],
        63: ["Eső", "🌧️"],
        65: ["Erős eső", "🌧️"],
        71: ["Enyhe havazás", "🌨️"],
        73: ["Havazás", "🌨️"],
        75: ["Erős havazás", "❄️"],
        80: ["Zápor", "🌦️"],
        81: ["Zápor", "🌧️"],
        82: ["Erős zápor", "⛈️"],
        95: ["Zivatar", "⛈️"],
        96: ["Zivatar jéggel", "⛈️"],
        99: ["Erős zivatar jéggel", "⛈️"]
    };

    return descriptions[code] || ["Ismeretlen", "🌤️"];
}

function calculateWeatherRisk(weather, drone = null) {
    if (!weather) {
        return {
            score: null,
            level: "unknown",
            label: "Nincs adat",
            factors: []
        };
    }

    let risk = 0;
    const factors = [];

    const wind = weather.wind ?? 0;
    const gust = weather.gust ?? wind;
    // A szélhatárok m/s-ban értendők (gyártói érték / alapértelmezés),
    // az időjárási szél pedig km/h-ban érkezik.
    let windLimit = (drone?.maxWind || 10) * 3.6;

    if (drone?.type === "FPV") {
        windLimit = Math.min(windLimit, 8 * 3.6);
    }

    if (wind >= windLimit) {
        risk += 28;
        factors.push({
            type: "danger",
            text: `A ${Math.round(wind)} km/h-s szél meghaladja a kiválasztott drón ajánlott szélhatárát (kb. ${Math.round(windLimit)} km/h).`
        });
    } else if (wind >= windLimit * 0.75) {
        risk += 16;
        factors.push({
            type: "warning",
            text: "A szél közel van a drónprofilban megadott ajánlott határértékhez."
        });
    }

    if (gust >= 45) {
        risk += 25;
        factors.push({
            type: "danger",
            text: "Nagyon erős széllökések várhatók."
        });
    } else if (gust >= 30) {
        risk += 14;
        factors.push({
            type: "warning",
            text: "Erős széllökések várhatók."
        });
    }

    const rain = weather.rainProbability ?? 0;
    if (rain >= 80) {
        risk += 18;
        factors.push({
            type: "danger",
            text: `Magas (${rain}%) a csapadék valószínűsége.`
        });
    } else if (rain >= 60) {
        risk += 10;
        factors.push({
            type: "warning",
            text: `A csapadék valószínűsége ${rain}%.`
        });
    }

    const visibility = weather.visibility ?? 10000;
    if (visibility < 3000) {
        risk += 15;
        factors.push({
            type: "danger",
            text: "A várható látótávolság alacsony."
        });
    } else if (visibility < 5000) {
        risk += 8;
        factors.push({
            type: "warning",
            text: "A látótávolság a szokásosnál kedvezőtlenebb."
        });
    }

    if (weather.weatherCode >= 95) {
        risk += 40;
        factors.push({
            type: "danger",
            text: "Zivataros idő várható. Repülés nem javasolt."
        });
    }

    risk = Math.min(100, Math.round(risk));

    let level, label;
    if (risk >= 70) {
        level = "danger";
        label = "Magas kockázat";
    } else if (risk >= 40) {
        level = "warning";
        label = "Fokozott kockázat";
    } else {
        level = "safe";
        label = "Alacsony kockázat";
    }

    return {
        score: risk,
        level,
        label,
        factors
    };
}

function getWeatherRisk(weather) {
    return calculateWeatherRisk(weather, null).factors;
}

function numberOrNull(value) {
    const number = Number(value);
    return Number.isFinite(number) ? number : null;
}
