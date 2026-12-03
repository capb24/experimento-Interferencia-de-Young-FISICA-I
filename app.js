"use strict";

const defaults = {
  young: { distance: "2,56", slit: "0,15", reference: "650", readings: ["1,05", "2,20", "3,20", "4,30"] },
  hair: { distance: "2,56", reference: "628,66", readings: ["", "", "", ""] },
};
const settings = { young: structuredClone(defaults.young), hair: structuredClone(defaults.hair) };
const byId = (id) => document.getElementById(id);
const fields = { distance: byId("distance"), slit: byId("slit"), reference: byId("reference") };
const tbody = byId("rows");
const patternCanvas = byId("pattern");
const intensityCanvas = byId("intensity");
const estimatesCanvas = byId("estimates-chart");
const positionsCanvas = byId("positions-chart");
const purple = "#7045bf";
const pink = "#b93c65";
const slate = "#716880";
const maxOrders = 20;
let mode = "young";
let source = "mean";
let current;
let pendingFrame;

function positiveNumber(raw) {
  const value = raw.trim().replace(",", ".");
  if (!/^\+?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i.test(value)) return null;
  const number = Number(value);
  return validPositive(number) ? number : null;
}

function validPositive(value) {
  return Number.isFinite(value) && value > 0;
}

function format(value, digits = 2, minimum = 0) {
  if (!Number.isFinite(value)) return "—";
  if (value !== 0 && (Math.abs(value) < 10 ** -digits / 2 || Math.abs(value) >= 1e7)) {
    return value.toExponential(2).replace(".", ",");
  }
  return value.toLocaleString("es-PE", {
    maximumFractionDigits: digits,
    minimumFractionDigits: minimum,
    useGrouping: false,
  }).replace(".", ",");
}

function statistics(values) {
  if (!values.length) return { mean: null, deviation: null };
  const scale = Math.max(...values);
  const normalized = values.map((value) => value / scale);
  const average = normalized.reduce((sum, value) => sum + value, 0) / values.length;
  const squares = normalized.reduce((sum, value) => sum + (value - average) ** 2, 0);
  return {
    mean: scale * average,
    deviation: values.length > 1 ? scale * Math.sqrt(squares / (values.length - 1)) : null,
  };
}

function calculate(experiment, data, choice) {
  const young = experiment === "young";
  const distance = positiveNumber(data.distance);
  const slit = young ? positiveNumber(data.slit) : null;
  const reference = positiveNumber(data.reference);
  const readings = data.readings.map((raw, index) => ({ order: index + 1, raw, position: positiveNumber(raw) }));

  for (const row of readings) {
    if (row.position === null || distance === null) continue;
    // The inputs use cm, m, mm and nm. The results use nm (Young) or µm (hair).
    if (young && slit !== null) row.estimate = (row.position / row.order) * (slit / distance) * 1e4;
    if (!young && reference !== null) row.estimate = (row.order * reference / 10) * (distance / row.position);
  }

  const measured = readings.filter((row) => row.position !== null);
  const estimates = readings.filter((row) => validPositive(row.estimate));
  const { mean, deviation } = statistics(estimates.map((row) => row.estimate));
  const last = measured.at(-1);
  const spacing = last ? last.position / last.order : null;
  const difference = young && mean !== null && reference !== null ? Math.abs(mean / reference - 1) * 100 : null;
  const wavelength = young && choice === "mean" ? mean : reference;
  const period = young
    ? (distance !== null && slit !== null && wavelength !== null ? (wavelength / 1e4) * (distance / slit) : null)
    : (distance !== null && wavelength !== null && mean !== null ? (wavelength / 10) * (distance / mean) : null);

  return {
    young, distance, slit, reference, readings, measured, estimates, mean, deviation, spacing, difference, wavelength,
    period: validPositive(period) ? period : null,
  };
}

function makeRow(raw, index) {
  const order = index + 1;
  const row = tbody.insertRow();
  const number = document.createElement("th");
  number.scope = "row";
  number.textContent = order;
  row.append(number);
  const input = document.createElement("input");
  input.inputMode = "decimal";
  input.autocomplete = "off";
  input.spellcheck = false;
  input.value = raw;
  input.placeholder = "—";
  input.setAttribute("aria-label", `Posición del orden ${order} en centímetros`);
  input.setAttribute("aria-describedby", "measurement-help");
  input.addEventListener("input", () => {
    settings[mode].readings[index] = input.value;
    update();
  });
  row.insertCell().append(input);
  row.insertCell();
  row.insertCell();
  return input;
}

function loadMode() {
  const young = mode === "young";
  const data = settings[mode];
  Object.entries(fields).forEach(([key, input]) => { input.value = data[key] ?? ""; });
  tbody.replaceChildren();
  data.readings.forEach(makeRow);
  document.querySelectorAll("[data-mode]").forEach((button) => {
    button.setAttribute("aria-pressed", button.dataset.mode === mode);
  });
  byId("slit-field").hidden = !young;
  byId("source-controls").hidden = !young;
  byId("use-young").hidden = young;
  byId("difference-card").hidden = !young;
  byId("reference-label").innerHTML = young ? "Longitud de onda de referencia <span>λ</span>" : "Longitud de onda del láser <span>λ</span>";
  byId("reset-label").textContent = young ? "Cargar datos del informe" : "Restablecer montaje";
  byId("primary-label").textContent = young ? "Longitud de onda media" : "Diámetro medio del cabello";
  byId("result-unit").textContent = young ? "nm" : "µm";
  byId("deviation-unit").textContent = young ? "nm" : "µm";
  byId("spacing-label").textContent = young ? "Interfranja media medida" : "Separación media de mínimos";
  byId("spacing-note").textContent = young ? "Posición del último máximo ÷ orden" : "Posición del último mínimo ÷ orden";
  byId("measurement-help").textContent = young
    ? "Ingresa la distancia desde el máximo central a cada máximo brillante."
    : "Ingresa la distancia desde el centro a cada mínimo oscuro, perpendicular al cabello.";
  byId("estimate-heading").textContent = young ? "λ (nm)" : "Diámetro (µm)";
  byId("estimate-title").textContent = young ? "Longitud de onda por orden" : "Diámetro por orden";
  byId("position-title").textContent = young ? "Posición de los máximos" : "Posición de los mínimos";
  update();
}

function setLegend(id, entries) {
  const legend = byId(id);
  legend.replaceChildren(...entries.map(([label, color, type]) => {
    const item = document.createElement("span");
    const swatch = document.createElement("i");
    swatch.className = `legend-swatch ${type}`;
    swatch.style.setProperty("--swatch", color);
    swatch.setAttribute("aria-hidden", "true");
    item.append(swatch, label);
    return item;
  }));
}

function update() {
  current = calculate(mode, settings[mode], source);
  const { young, distance, slit, reference, readings, estimates, mean, deviation, difference, spacing, wavelength, period } = current;
  fields.distance.setAttribute("aria-invalid", distance === null);
  fields.slit.setAttribute("aria-invalid", young && slit === null);
  fields.reference.setAttribute("aria-invalid", reference === null);
  const invalidSetup = distance === null || (young && slit === null) || reference === null;
  const formNote = byId("form-message");
  formNote.textContent = invalidSetup ? "Escribe un número mayor que cero en cada campo indicado." : "Puedes usar coma o punto decimal.";
  formNote.classList.toggle("error", invalidSetup);

  byId("mean").textContent = format(mean, 2, 2);
  byId("deviation").textContent = format(deviation, 2, 2);
  byId("difference").textContent = format(difference, 2, 2);
  byId("spacing").textContent = format(spacing, 3);
  byId("mean-note").textContent = estimates.length === 1 ? "1 orden calculado" : `${estimates.length} órdenes calculados`;
  byId("difference-note").textContent = reference === null ? "Respecto a la referencia" : `Respecto a ${format(reference)} nm`;
  byId("use-young").disabled = !young && calculate("young", settings.young, "mean").mean === null;

  let invalidReading = false;
  let nonIncreasing = false;
  let lastPosition = 0;
  readings.forEach((entry, index) => {
    const row = tbody.rows[index];
    const invalid = entry.raw.trim() !== "" && entry.position === null;
    row.cells[1].firstElementChild.setAttribute("aria-invalid", invalid);
    invalidReading ||= invalid;
    const previous = index === 0 ? 0 : readings[index - 1].position;
    const interval = entry.position === null || previous === null ? null : entry.position - previous;
    row.cells[2].textContent = format(interval, 3, 2);
    row.cells[3].textContent = format(validPositive(entry.estimate) ? entry.estimate : null, 2, 2);
    if (entry.position !== null) {
      nonIncreasing ||= entry.position <= lastPosition;
      lastPosition = entry.position;
    }
  });
  const readingMessage = byId("reading-message");
  readingMessage.hidden = !invalidReading && !nonIncreasing;
  readingMessage.classList.toggle("error", invalidReading || nonIncreasing);
  readingMessage.textContent = invalidReading ? "Corrige las posiciones marcadas. Las filas vacías se omiten."
    : "Revisa el orden de las posiciones. Deben aumentar al alejarse del centro.";
  byId("add").disabled = readings.length >= maxOrders;
  byId("remove").disabled = readings.length <= 1;

  document.querySelectorAll("[data-source]").forEach((button) => {
    button.setAttribute("aria-pressed", button.dataset.source === source);
  });
  const screenEmpty = byId("screen-empty");
  screenEmpty.hidden = period !== null;
  screenEmpty.textContent = invalidSetup ? "Completa los parámetros del montaje para ver el patrón."
    : young && source === "mean" ? "Ingresa al menos una posición o selecciona Referencia para ver el patrón."
      : young ? "Revisa la escala de los parámetros para ver el patrón." : "Ingresa al menos una posición para estimar el diámetro y ver el patrón.";
  byId("simulation-readout").textContent = period === null ? "—" : `λ ${format(wavelength)} nm · Δy ${format(period, 3)} cm`;
  setLegend("estimate-legend", [
    [young ? "λ por orden" : "Diámetro por orden", purple, "dot"],
    ["Media", pink, "dash"],
    ...(young ? [["Referencia", slate, "dash"]] : []),
  ]);
  setLegend("position-legend", [["Medición", purple, "dot"], ["Predicción del modelo", pink, "line"]]);
  queueDraw();
}

function queueDraw() {
  cancelAnimationFrame(pendingFrame);
  pendingFrame = requestAnimationFrame(draw);
}

function canvasContext(canvas) {
  const { width, height } = canvas.getBoundingClientRect();
  const ratio = Math.min(window.devicePixelRatio || 1, 2);
  canvas.width = Math.max(1, Math.round(width * ratio));
  canvas.height = Math.max(1, Math.round(height * ratio));
  const ctx = canvas.getContext("2d");
  ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
  return { ctx, width, height };
}

function line(ctx, x1, y1, x2, y2) {
  ctx.beginPath();
  ctx.moveTo(x1, y1);
  ctx.lineTo(x2, y2);
  ctx.stroke();
}

function intensityAt(fringeOrder, young) {
  const phase = Math.PI * fringeOrder;
  if (young) return Math.cos(phase) ** 2;
  return phase === 0 ? 1 : (Math.sin(phase) / phase) ** 2;
}

function spectralColor(nm) {
  // Approximate display colors for common visible laser wavelengths.
  const stops = [[400, [137, 79, 255]], [450, [71, 126, 255]], [495, [64, 224, 255]],
    [530, [78, 255, 153]], [575, [237, 245, 84]], [600, [255, 160, 56]], [625, [255, 76, 79]], [650, [255, 59, 93]]];
  const upper = stops.findIndex(([edge]) => nm <= edge);
  if (upper < 0) return stops.at(-1)[1];
  if (upper === 0) return stops[0][1];
  const [low, a] = stops[upper - 1];
  const [high, b] = stops[upper];
  return a.map((channel, index) => Math.round(channel + (b[index] - channel) * (nm - low) / (high - low)));
}

function drawScreen(data) {
  const pattern = canvasContext(patternCanvas);
  const profile = canvasContext(intensityCanvas);
  if (data.period === null) {
    patternCanvas.setAttribute("aria-label", "Patrón de franjas sin datos suficientes");
    intensityCanvas.setAttribute("aria-label", "Intensidad relativa sin datos suficientes");
    return;
  }
  const { young, period, wavelength } = data;
  const initialSpan = young ? 6 : 8;
  // Preserve a fixed screen scale until its range would hide or crowd the fringes.
  const span = Math.min(Math.max(period * 2.4, Math.min(initialSpan, period * 10)), Number.MAX_VALUE);
  const color = spectralColor(wavelength).join(",");
  const margin = 39;
  const range = pattern.width - 2 * margin;
  if (range <= 0) return;
  const orderAt = (x) => (2 * (x - margin) / range - 1) * (span / period);
  const { ctx, width, height } = pattern;
  for (let x = 0; x < width; x += 1) {
    const order = orderAt(x + .5);
    const intensity = intensityAt(order, young);
    const edge = Math.exp(-.10 * (order / (span / period)) ** 6);
    const brightness = intensity ** 1.15 * edge;
    const column = ctx.createLinearGradient(0, 0, 0, height);
    column.addColorStop(0, `rgba(${color},${brightness * .025})`);
    column.addColorStop(.25, `rgba(${color},${brightness * .43})`);
    column.addColorStop(.50, `rgba(${color},${brightness})`);
    column.addColorStop(.75, `rgba(${color},${brightness * .43})`);
    column.addColorStop(1, `rgba(${color},${brightness * .025})`);
    ctx.fillStyle = column;
    ctx.fillRect(x, 0, 1.05, height);
    ctx.fillStyle = `rgba(255,224,236,${brightness ** 2 * .62})`;
    ctx.fillRect(x, height * .45, 1.05, height * .10);
  }
  ctx.fillStyle = "#f6dbed";
  ctx.font = '11px "Segoe UI", sans-serif';
  ctx.textAlign = "center";
  ctx.fillText("m = 0", width / 2, 14);
  patternCanvas.setAttribute("aria-label", `Patrón simétrico de ${young ? "doble rendija" : "difracción por cabello"} con separación de ${format(period, 3)} centímetros entre ${young ? "máximos" : "mínimos consecutivos del mismo lado"}.`);

  const plot = profile.ctx;
  const top = 8;
  const bottom = profile.height - 27;
  plot.font = '11px "Segoe UI", sans-serif';
  plot.fillStyle = "#d8cbe8";
  plot.textAlign = "right";
  plot.textBaseline = "middle";
  plot.strokeStyle = "#3b2a4c";
  for (const level of [0, .5, 1]) {
    const y = bottom - level * (bottom - top);
    line(plot, margin, y, profile.width - margin, y);
    plot.fillText(format(level, 1), margin - 6, y);
  }
  plot.textAlign = "center";
  const axisTicks = profile.width < 460 ? [-1, 0, 1] : [-1, -.5, 0, .5, 1];
  for (const part of axisTicks) {
    const x = margin + (part + 1) / 2 * range;
    line(plot, x, top, x, bottom);
    plot.fillText(`${format(part * span, 2)}${part === 1 ? " cm" : ""}`, x, bottom + 13);
  }
  const fill = plot.createLinearGradient(0, top, 0, bottom);
  fill.addColorStop(0, `rgba(${color},.42)`);
  fill.addColorStop(1, `rgba(${color},.025)`);
  plot.beginPath();
  plot.moveTo(margin, bottom);
  const samples = Math.ceil(range);
  for (let i = 0; i <= samples; i += 1) {
    const x = margin + i / samples * range;
    plot.lineTo(x, bottom - intensityAt(orderAt(x), young) * (bottom - top));
  }
  plot.lineTo(profile.width - margin, bottom);
  plot.closePath();
  plot.fillStyle = fill;
  plot.fill();
  plot.beginPath();
  for (let i = 0; i <= samples; i += 1) {
    const x = margin + i / samples * range;
    const y = bottom - intensityAt(orderAt(x), young) * (bottom - top);
    if (i === 0) plot.moveTo(x, y);
    else plot.lineTo(x, y);
  }
  plot.strokeStyle = `rgb(${color})`;
  plot.lineWidth = 1.65;
  plot.stroke();
  intensityCanvas.setAttribute("aria-label", `Perfil de intensidad relativa, de 0 a 1, frente a la posición desde −${format(span)} hasta ${format(span)} centímetros.`);
}

function drawChart(canvas, options) {
  const { ctx, width, height } = canvasContext(canvas);
  const { points, guides, prediction, orders, unit, name } = options;
  canvas.setAttribute("aria-label", `${name} (${unit}). ${points.length ? points.map(({ order, value }) => `Orden ${order}: ${format(value)} ${unit}`).join("; ") : "Sin puntos medidos"}.${guides.map(({ label, value }) => ` ${label}: ${format(value)} ${unit}.`).join("")}${prediction ? ` La posición simulada aumenta ${format(prediction, 3)} cm por orden.` : ""}`);
  ctx.font = '11px "Segoe UI", sans-serif';
  const values = [...points.map((point) => point.value), ...guides.map((guide) => guide.value)];
  if (prediction !== null) values.push(prediction * orders);
  const usable = values.filter(Number.isFinite);
  if (!usable.length) {
    ctx.fillStyle = slate;
    ctx.textAlign = "center";
    ctx.fillText("Ingresa mediciones para mostrar la gráfica.", width / 2, height / 2);
    return;
  }
  const normalizedBy = Math.max(...usable, Number.MIN_VALUE);
  const low = options.zero ? 0 : Math.min(...usable) / normalizedBy;
  const high = Math.max(...usable) / normalizedBy;
  const pad = high > low ? (high - low) * .17 : high * .08;
  const min = options.zero ? 0 : Math.max(0, low - pad);
  const max = high + (pad || .1);
  const left = 64;
  const right = width - 13;
  const top = 21;
  const bottom = height - 38;
  if (right <= left) return;
  const start = options.zero ? 0 : .55;
  const x = (order) => left + (order - start) / (orders + .45 - start) * (right - left);
  const yRatio = (ratio) => bottom - (ratio - min) / (max - min) * (bottom - top);
  const y = (value) => yRatio(value / normalizedBy);

  ctx.fillStyle = slate;
  ctx.textAlign = "left";
  ctx.textBaseline = "middle";
  ctx.fillText(unit, left, 8);
  ctx.textAlign = "right";
  ctx.strokeStyle = "#e9e2f0";
  for (let i = 0; i <= 4; i += 1) {
    const ratio = min + (max - min) * i / 4;
    const py = yRatio(ratio);
    line(ctx, left, py, right, py);
    ctx.fillText(format(ratio * normalizedBy, 2), left - 7, py);
  }
  ctx.strokeStyle = "#c6b9d1";
  line(ctx, left, bottom, right, bottom);
  ctx.textAlign = "center";
  const tickStep = Math.max(1, Math.ceil(orders / (width < 400 ? 8 : 14)));
  for (let order = options.zero ? 0 : 1; order <= orders; order += tickStep) ctx.fillText(order, x(order), bottom + 12);
  ctx.fillText("Orden m", (left + right) / 2, height - 7);

  for (const guide of guides) {
    ctx.strokeStyle = guide.color;
    ctx.setLineDash([5, 4]);
    line(ctx, left, y(guide.value), right, y(guide.value));
  }
  ctx.setLineDash([]);
  if (prediction !== null && Number.isFinite(prediction * orders)) {
    ctx.strokeStyle = pink;
    ctx.lineWidth = 2;
    line(ctx, x(0), y(0), x(orders), y(prediction * orders));
  }
  for (const point of points) {
    ctx.beginPath();
    ctx.arc(x(point.order), y(point.value), 5, 0, 2 * Math.PI);
    ctx.fillStyle = purple;
    ctx.fill();
    ctx.strokeStyle = "#fff";
    ctx.lineWidth = 1.4;
    ctx.stroke();
  }
}

function draw() {
  const { young, readings, measured, estimates, mean, reference, period } = current;
  drawScreen(current);
  const guides = [];
  if (mean !== null) guides.push({ label: "Media", color: pink, value: mean });
  if (young && reference !== null) guides.push({ label: "Referencia", color: slate, value: reference });
  drawChart(estimatesCanvas, {
    name: young ? "Longitud de onda por orden" : "Diámetro por orden",
    unit: young ? "nm" : "µm", orders: readings.length, guides, prediction: null,
    points: estimates.map(({ order, estimate }) => ({ order, value: estimate })),
  });
  drawChart(positionsCanvas, {
    name: young ? "Posición de los máximos" : "Posición de los mínimos",
    unit: "cm", orders: readings.length, guides: [], prediction: period, zero: true,
    points: measured.map(({ order, position }) => ({ order, value: position })),
  });
}

Object.entries(fields).forEach(([key, input]) => {
  input.addEventListener("input", () => {
    settings[mode][key] = input.value;
    update();
  });
});
document.querySelectorAll("[data-mode]").forEach((button) => button.addEventListener("click", () => {
  if (mode === button.dataset.mode) return;
  mode = button.dataset.mode;
  loadMode();
}));
document.querySelectorAll("[data-source]").forEach((button) => button.addEventListener("click", () => {
  source = button.dataset.source;
  update();
}));
byId("reset").addEventListener("click", () => {
  settings[mode] = structuredClone(defaults[mode]);
  if (mode === "young") source = "mean";
  loadMode();
});
byId("use-young").addEventListener("click", () => {
  const { mean } = calculate("young", settings.young, "mean");
  if (mean === null) return;
  settings.hair.reference = String(mean).replace(".", ",");
  fields.reference.value = settings.hair.reference;
  update();
});
byId("add").addEventListener("click", () => {
  const readings = settings[mode].readings;
  if (readings.length >= maxOrders) return;
  readings.push("");
  const input = makeRow("", readings.length - 1);
  update();
  input.focus();
});
byId("remove").addEventListener("click", () => {
  if (settings[mode].readings.length <= 1) return;
  settings[mode].readings.pop();
  tbody.deleteRow(-1);
  update();
  if (byId("remove").disabled) byId("add").focus();
});

loadMode();
const resizeObserver = new ResizeObserver(queueDraw);
[patternCanvas, intensityCanvas, estimatesCanvas, positionsCanvas].forEach((canvas) => resizeObserver.observe(canvas));
