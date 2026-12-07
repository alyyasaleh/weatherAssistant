// REPLACE this placeholder with your own OpenWeatherMap API key.
const API_KEY = "21b95492999f60fc9e9ce401f1091ebb";
const API_BASE = "https://api.openweathermap.org/data/2.5/";
let rainChart = null;
const $ = (id) => document.getElementById(id);
const put = (id, value) => { $(id).textContent = value; };
const numeric = (value, unit = "", digits = 0) =>
  Number.isFinite(value) ? `${value.toFixed(digits)}${unit}` : "Unavailable";
// units=metric already returns Celsius; for standard Kelvin use value - 273.15.
const temperature = (value) => numeric(value, " °C", 1);
let busy = false;

function localTime(unixSeconds, offsetSeconds) {
  if (!Number.isFinite(unixSeconds) || !Number.isFinite(offsetSeconds)) return "Unavailable";
  // Shift Unix UTC time by the city's offset, then format as UTC to avoid
  // adding the phone's timezone a second time. Handles midnight and noon.
  return new Date((unixSeconds + offsetSeconds) * 1000).toLocaleTimeString("en-US", {
    hour: "numeric", minute: "2-digit", hour12: true, timeZone: "UTC"
  });
}

function windDirection(degrees) {
  if (!Number.isFinite(degrees)) return "Unavailable";
  const points = ["N", "NNE", "NE", "ENE", "E", "ESE", "SE", "SSE",
    "S", "SSW", "SW", "WSW", "W", "WNW", "NW", "NNW"];
  const normalized = ((degrees % 360) + 360) % 360;
  return `${points[Math.round(normalized / 22.5) % 16]} · ${Math.round(normalized)}°`;
}

function showError(message) {
  put("error", message);
  $("error").hidden = false;
}

function renderWeather(data) {
  // Extract nested objects and the first entry of the weather array.
  const { main, sys = {}, wind = {}, clouds = {}, weather = [] } = data;
  const condition = weather[0] || {};
  put("location", data.name || "Selected location");
  put("country", sys.country || "—");
  put("temperature", temperature(main.temp));
  put("feels", temperature(main.feels_like));
  put("minimum", temperature(main.temp_min));
  put("maximum", temperature(main.temp_max));
  put("condition", condition.main || "Unavailable");
  put("description", condition.description || "Description unavailable");
  put("updated", `Observed at ${localTime(data.dt, data.timezone)} · Local time`);
  put("sunrise", localTime(sys.sunrise, data.timezone));
  put("sunset", localTime(sys.sunset, data.timezone));

  const icon = $("weather-icon");
  icon.hidden = true;
  icon.onload = () => { icon.hidden = false; };
  icon.onerror = () => { icon.hidden = true; };
  if (/^\d{2}[dn]$/.test(condition.icon || "")) {
    icon.alt = condition.description || "Current weather";
    icon.src = `https://openweathermap.org/img/wn/${condition.icon}@2x.png`;
  } else icon.removeAttribute("src");

  const details = [
    ["◉", "Humidity", numeric(main.humidity, "%")],
    ["◎", "Pressure", numeric(main.pressure, " hPa")],
    ["≋", "Wind speed", numeric(wind.speed, " m/s", 1)],
    ["↗", "Wind from", windDirection(wind.deg)],
    ["☁", "Cloud coverage", numeric(clouds.all, "%")],
    ["◌", "Visibility", Number.isFinite(data.visibility)
      ? numeric(data.visibility / 1000, " km", 1) : "Unavailable"]
  ];
  $("details").replaceChildren();
  details.forEach(([symbol, label, value]) => {
    const card = document.createElement("ion-card");
    card.className = "detail";
    const content = document.createElement("ion-card-content");
    const glyph = document.createElement("span");
    glyph.className = "detail-symbol";
    glyph.setAttribute("aria-hidden", "true");
    glyph.textContent = symbol;
    const title = document.createElement("p");
    title.textContent = label;
    const number = document.createElement("strong");
    number.textContent = value; // textContent avoids interpreting API data as HTML.
    content.append(glyph, title, number);
    card.append(content);
    $("details").append(card);
  });
  $("weather").hidden = false;
}

// Forecast responses contain list[] and city{}, unlike the current-weather JSON.
function groupForecast(data) {
  const offset = data.city?.timezone;
  if (!Number.isFinite(offset) || !Array.isArray(data.list)) {
    throw new Error("The forecast response is incomplete. Please try again.");
  }
  const groups = new Map();
  const entries = data.list.filter(item => Number.isFinite(item.dt))
    .sort((a, b) => a.dt - b.dt);
  entries.forEach(item => {
    // Group by the city's date, never the device's date or raw UTC date.
    const localDate = new Date((item.dt + offset) * 1000);
    const dateKey = localDate.toISOString().slice(0, 10);
    if (!groups.has(dateKey)) groups.set(dateKey, []);
    groups.get(dateKey).push(item);
  });
  // Use the first five local calendar dates available in the rolling forecast.
  const days = [...groups.entries()].slice(0, 5).map(([date, slots]) => {
    const hour = slot => new Date((slot.dt + offset) * 1000).getUTCHours();
    const representative = slots.reduce((best, slot) =>
      Math.abs(hour(slot) - 12) < Math.abs(hour(best) - 12) ? slot : best);
    const lows = slots.map(slot => slot.main?.temp_min).filter(Number.isFinite);
    const highs = slots.map(slot => slot.main?.temp_max).filter(Number.isFinite);
    const chances = slots.map(slot => slot.pop)
      .filter(value => Number.isFinite(value) && value >= 0 && value <= 1);
    return {
      date, slots: slots.length, representative,
      low: lows.length ? Math.min(...lows) : null,
      high: highs.length ? Math.max(...highs) : null,
      // pop is 0–1. Multiply by 100; do not add probabilities together.
      rainChance: chances.length ? Math.round(Math.max(...chances) * 100) : null,
      firstTime: localTime(slots[0].dt, offset),
      lastTime: localTime(slots[slots.length - 1].dt, offset)
    };
  });
  if (!days.length) throw new Error("No forecast is available for this location right now.");
  return days;
}

function dateLabel(date, options) {
  return new Date(date + "T12:00:00Z").toLocaleDateString("en-GB", {
    ...options, timeZone: "UTC"
  });
}

function element(tag, text, className = "") {
  const node = document.createElement(tag);
  node.textContent = text;
  node.className = className;
  return node;
}

function renderForecast(data) {
  const days = groupForecast(data);
  put("forecast-heading", `${data.city.name || "Selected location"} · 5-day outlook`);
  $("forecast-days").replaceChildren();
  days.forEach(day => {
    const card = element("article", "", "forecast-day");
    const heading = document.createElement("div");
    const date = element("time", dateLabel(day.date, { day: "numeric", month: "short" }));
    date.dateTime = day.date;
    heading.append(element("h3", dateLabel(day.date, { weekday: "short" })), date);
    const condition = day.representative.weather?.[0] || {};
    const icon = document.createElement("img");
    icon.alt = condition.description || "Weather icon unavailable";
    icon.width = 66; icon.height = 66;
    if (/^\d{2}[dn]$/.test(condition.icon || "")) {
      icon.src = `https://openweathermap.org/img/wn/${condition.icon}@2x.png`;
    } else icon.hidden = true;
    icon.onerror = () => { icon.hidden = true; };
    const weather = document.createElement("div");
    weather.append(element("strong", `${numeric(day.low, "°")} / ${numeric(day.high, "°")}`),
      element("p", condition.description || "Unavailable", "day-condition"));
    card.append(heading, icon, weather,
      element("p", `Rain ${numeric(day.rainChance, "%")}`, "rain-chance"),
      element("p", `${day.slots < 8 ? "Partial day · " : ""}${day.firstTime}–${day.lastTime}`, "coverage"));
    $("forecast-days").append(card);
  });
  put("forecast-note", `${days.length} forecast dates shown. Temperatures are in °C (low / high across available 3-hour entries). Icons show the entry nearest noon. Times show forecast timestamps; the first day may be partial.`);
  $("forecast").hidden = false;
  $("chart-error").hidden = true;
  $("chart-container").hidden = false;
  if (!window.Chart) {
    $("chart-container").hidden = true;
    put("chart-error", "The chart library could not load. Check your connection and reload. Rain percentages are still available on the cards above.");
    $("chart-error").hidden = false;
    return;
  }
  // Destroy the previous chart so searching repeatedly never reuses a canvas.
  if (rainChart) rainChart.destroy();
  $("rain-chart").setAttribute("aria-label", days.map(day =>
    `${day.date}: highest three-hour precipitation chance ${numeric(day.rainChance, "%")}`).join("; "));
  rainChart = new Chart($("rain-chart"), {
    type: "bar",
    data: {
      labels: days.map(day => dateLabel(day.date, { weekday: "short", day: "numeric" })),
      datasets: [{
        label: "Highest 3-hour precipitation chance",
        data: days.map(day => day.rainChance),
        backgroundColor: "#718bc5", hoverBackgroundColor: "#5268ba",
        borderRadius: 8, maxBarThickness: 44
      }]
    },
    options: {
      responsive: true, maintainAspectRatio: false, animation: false,
      plugins: {
        legend: { display: false },
        tooltip: { backgroundColor: "#253759", padding: 12, cornerRadius: 10,
          callbacks: { label: context => `Highest 3-hour chance: ${context.raw}%` } }
      },
      scales: {
        x: { grid: { display: false }, ticks: { maxRotation: 0, color: "#6b7a94" } },
        y: { min: 0, max: 100, border: { display: false },
          title: { display: true, text: "Precipitation chance (%)" },
          grid: { color: "#edf0f7" }, ticks: { stepSize: 25, callback: value => value + "%" } }
      }
    }
  });
}

async function requestWeather(endpoint, city, signal) {
  // HTTPS GET + units=metric returns Celsius directly (no Kelvin subtraction).
  // Default forecast URL: /forecast?q=Jitra%2CMY&appid=XXXYrApiIdXXX&units=metric
  const query = new URLSearchParams({ q: city, appid: API_KEY.trim(), units: "metric" });
  const response = await fetch(`${API_BASE}${endpoint}?${query}`, { method: "GET", signal });
  if (!response.ok) {
    const messages = {
      400: "Check the location name and try again.",
      401: "Your API key is incorrect or not active yet. Check API_KEY in script.js.",
      403: "Your API key does not have access to this weather service.",
      404: "Location not found. Check the spelling or add a country code, e.g. Jitra,MY.",
      429: "Too many requests. Please wait a little and try again."
    };
    throw new Error(messages[response.status] || "The weather service is unavailable. Please try again shortly.");
  }
  return response.json(); // Parse JSON into objects and arrays for rendering.
}

function friendlyError(error) {
  if (error.name === "AbortError") return "The request timed out. Please check your connection and try again.";
  if (error instanceof TypeError) return "Unable to connect. Check your internet connection and try again.";
  if (error instanceof SyntaxError) return "The weather service returned an unexpected response. Please try again.";
  return error.message || "Something went wrong. Please try again.";
}

async function getWeather() {
  if (busy) return;
  $("error").hidden = true;
  $("weather").hidden = true;
  $("forecast").hidden = true;
  $("welcome").hidden = true;
  if (rainChart) { rainChart.destroy(); rainChart = null; }
  const city = String($("city").value || "").trim();
  if (!city) return showError("Please enter a city or location first.");
  if (!API_KEY.trim() || API_KEY === "XXXYrApiIdXXX") {
    return showError('Open script.js and replace XXXYrApiIdXXX with your own OpenWeatherMap API key, then reload. Jitra will load automatically.');
  }
  busy = true;
  $("search-button").disabled = true;
  $("city").disabled = true;
  $("loading").hidden = false;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 15000);
  try {
    // Current readings and forecasts are different products. Fetch both.
    // allSettled keeps one section useful if the other request fails.
    const results = await Promise.allSettled([
      requestWeather("weather", city, controller.signal),
      requestWeather("forecast", city, controller.signal)
    ]);
    const problems = [];
    results.forEach((result, index) => {
      try {
        if (result.status === "rejected") throw result.reason;
        if (index === 0) {
          if (!Number.isFinite(result.value.main?.temp)) throw new Error("Current weather data is incomplete.");
          renderWeather(result.value);
        } else renderForecast(result.value);
      } catch (error) { problems.push(`${index === 0 ? "Current weather" : "Forecast"}: ${friendlyError(error)}`); }
    });
    // If current data fails, keep the forecast's location visible.
    if (results[0].status === "rejected" && results[1].status === "fulfilled") {
      const place = results[1].value.city;
      put("forecast-note", `${place?.name || city}, ${place?.country || ""}. ${$("forecast-note").textContent}`);
    }
    if (problems.length) showError(problems.join(" "));
  } finally {
    clearTimeout(timeout);
    busy = false;
    $("search-button").disabled = false;
    $("city").disabled = false;
    $("loading").hidden = true;
  }
}

async function initialize() {
  let timeout;
  try {
    // Wait for Ionic's input value property to be ready; fail helpfully if offline.
    await Promise.race([
      (async () => {
        await customElements.whenDefined("ion-input");
        await $("city").componentOnReady();
      })(),
      new Promise((_, reject) => {
        timeout = setTimeout(() => reject(new Error("Ionic could not load. Check your internet connection and reload.")), 12000);
      })
    ]);
    $("search-button").addEventListener("click", getWeather);
    $("search-form").addEventListener("submit", event => { event.preventDefault(); getWeather(); });
    $("city").addEventListener("keydown", event => {
      if (event.key === "Enter") { event.preventDefault(); getWeather(); }
    });
    $("city").value = "Jitra,MY";
    getWeather();
  } catch (error) { showError(error.message); }
  finally { clearTimeout(timeout); }
}
initialize();
