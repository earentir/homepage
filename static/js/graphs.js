// Graph rendering and history management

// Graph configuration
let minPointSpacing = 10; // Minimum distance between points, or width of a bar, in pixels
const barGap = 2; // Gap between bars, in pixels
const gridLines = [25, 50, 75]; // Percentages marked with a labelled horizontal line
const defaultMaxPoints = 100; // History limit while a graph has no measurable width
const SVG_NS = 'http://www.w3.org/2000/svg';
const PLOT_WIDTH = 1000; // Internal SVG width, stretched to the graph's real width

// Graph type per module id ('line' or 'bar'); modules not listed use the line graph
let graphTypes = {};

// Module ids whose bar graph shows the grid lines and percentages (line graphs always do)
let barGridLines = {};

// History arrays
let cpuHistory = [];
let ramHistory = [];
let diskHistory = {};

// Load preferences from localStorage
(function() {
  try {
    const saved = window.loadFromStorage('minPointSpacing');
    if (saved !== null && saved !== undefined) {
      const parsed = typeof saved === 'number' ? saved : parseInt(saved);
      if (parsed >= 2 && parsed <= 50) {
        minPointSpacing = parsed;
      }
    }
  } catch (e) {}

  loadGraphOptions();

  try {
    const saved = window.loadFromStorage('cpuHistory');
    if (saved) cpuHistory = saved;
  } catch (e) { cpuHistory = []; }

  try {
    const saved = window.loadFromStorage('ramHistory');
    if (saved) ramHistory = saved;
  } catch (e) { ramHistory = []; }

  try {
    const saved = window.loadFromStorage('diskHistory');
    if (saved) diskHistory = saved;
  } catch (e) { diskHistory = {}; }
})();

function saveMinPointSpacing() {
  try {
    // Save as number
    window.saveToStorage('minPointSpacing', minPointSpacing);
  } catch (e) {}
}

function loadGraphOptions() {
  const load = key => {
    const saved = window.loadFromStorage(key);
    return saved && typeof saved === 'object' ? saved : {};
  };
  graphTypes = load('graphTypes');
  barGridLines = load('barGridLines');
}

function getGraphType(moduleId) {
  return graphTypes[moduleId] === 'bar' ? 'bar' : 'line';
}

function setGraphType(moduleId, type) {
  graphTypes[moduleId] = type;
  window.saveToStorage('graphTypes', graphTypes);
  renderAllGraphs();
}

function setBarGridLines(moduleId, show) {
  barGridLines[moduleId] = show;
  window.saveToStorage('barGridLines', barGridLines);
  renderAllGraphs();
}

// Put the card's graph options on the graph, where the CSS picks them up
function applyGraphOptions(graph) {
  const card = graph.closest('[data-module]');
  const moduleId = card && card.dataset.module;
  const type = getGraphType(moduleId);
  graph.dataset.graphType = type;
  graph.dataset.gridLines = type === 'line' || barGridLines[moduleId] === true ? 'on' : 'off';
}

// Graph options for a module's row in the preferences: line/bar switch and grid lines for bars
function createGraphOptions(moduleId) {
  const options = document.createElement('div');
  options.className = 'graph-options';
  options.innerHTML = `
    <div class="graph-type-toggle">
      <button type="button" class="graph-option-btn" data-type="line" title="Line graph" aria-label="Line graph"><i class="fas fa-chart-line"></i></button>
      <button type="button" class="graph-option-btn" data-type="bar" title="Bar graph" aria-label="Bar graph"><i class="fas fa-chart-column"></i></button>
    </div>
    <button type="button" class="graph-option-btn grid-lines-btn" aria-label="Lines and percentages in the bar graph"><i class="fas fa-grip-lines"></i></button>
  `;
  const typeButtons = options.querySelectorAll('[data-type]');
  const linesButton = options.querySelector('.grid-lines-btn');

  const setActive = (btn, active) => {
    btn.classList.toggle('active', active);
    btn.setAttribute('aria-pressed', active);
  };
  const refresh = () => {
    const type = getGraphType(moduleId);
    typeButtons.forEach(btn => setActive(btn, btn.dataset.type === type));
    setActive(linesButton, type === 'line' || barGridLines[moduleId] === true);
    linesButton.disabled = type === 'line';
    linesButton.title = type === 'line'
      ? 'The line graph always shows lines and percentages'
      : 'Show lines and percentages in the bar graph';
  };

  typeButtons.forEach(btn => btn.addEventListener('click', () => {
    setGraphType(moduleId, btn.dataset.type);
    refresh();
  }));
  linesButton.addEventListener('click', () => {
    setBarGridLines(moduleId, barGridLines[moduleId] !== true);
    refresh();
  });
  refresh();
  return options;
}

function saveCpuHistory() {
  try {
    window.saveToStorage('cpuHistory', cpuHistory);
  } catch (e) {}
}

function saveRamHistory() {
  try {
    window.saveToStorage('ramHistory', ramHistory);
  } catch (e) {}
}

function saveDiskHistory() {
  try {
    window.saveToStorage('diskHistory', diskHistory);
  } catch (e) {}
}

// How many readings fit in a graph at the configured spacing (0 if it has no width yet)
function getMaxPoints(graph) {
  applyGraphOptions(graph);
  // The container's padding reserves the space around the plot, including the label strip
  const style = getComputedStyle(graph);
  const plotWidth = graph.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
  if (plotWidth <= 0) return 0;
  if (graph.dataset.graphType === 'bar') {
    return Math.max(1, Math.floor((plotWidth + barGap) / (minPointSpacing + barGap)));
  }
  // n points span n - 1 intervals, and a line needs at least 2 points
  return Math.max(2, Math.floor(plotWidth / minPointSpacing) + 1);
}

async function trimHistoryArrays() {
  // All histories share one limit here, so use the graph with the most room.
  // Each graph trims to its own size when it gets its next reading.
  const graphs = Array.from(document.querySelectorAll('.cpu-graph, .usage-graph'));
  const maxPoints = Math.max(0, ...graphs.map(getMaxPoints));
  if (maxPoints === 0) return false;

  // Use backend to aggregate/trim history
  try {
    const res = await fetch(`/api/graphs/aggregate?maxPoints=${maxPoints}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        cpuHistory: cpuHistory,
        ramHistory: ramHistory,
        diskHistory: diskHistory
      }),
      cache: 'no-store'
    });
    if (res.ok) {
      const data = await res.json();
      if (data.history) {
        cpuHistory = data.history.cpuHistory || cpuHistory;
        ramHistory = data.history.ramHistory || ramHistory;
        diskHistory = data.history.diskHistory || diskHistory;
        saveCpuHistory();
        saveRamHistory();
        saveDiskHistory();
      }
    } else {
      if (window.debugError) window.debugError('graphs', 'Backend aggregation failed:', res.status);
    }
  } catch (e) {
    if (window.debugError) window.debugError('graphs', 'Error aggregating graph history:', e);
    // No fallback - backend handles all processing
  }
  return true;
}

// What each graph currently shows, for the hover readout
const graphValues = new WeakMap();

// The graph under the pointer and the pointer's x position, or null
let graphHover = null;
let graphTooltip = null;

// Horizontal position of a reading in the plot, where last is the index of the newest one
function plotX(index, last) {
  return Number((PLOT_WIDTH * index / last).toFixed(2));
}

// Vertical position of a percentage in the plot (0 is the top, 100 the bottom)
function plotY(value) {
  const pct = Math.min(100, Math.max(0, Number(value) || 0));
  return Number((100 - pct).toFixed(2));
}

// Build the SVG path for a list of percentages (0-100)
function buildLinePath(values) {
  const last = values.length - 1;
  return 'M' + values.map((value, i) => `${plotX(i, last)} ${plotY(value)}`).join('L');
}

// A zero-length line with round caps: unlike a <circle>, it stays round in the stretched SVG.
// Firefox widens it slightly in SVG units, so those must stay small on screen (see PLOT_WIDTH).
function buildDotPath(x, value) {
  return `M${x} ${plotY(value)}h0`;
}

function addSvgElement(svg, tag, className, attributes = {}) {
  const el = document.createElementNS(SVG_NS, tag);
  el.setAttribute('class', className);
  Object.entries(attributes).forEach(([name, value]) => el.setAttribute(name, value));
  svg.appendChild(el);
  return el;
}

function createGraph(graph) {
  const svg = document.createElementNS(SVG_NS, 'svg');
  // Stretch to the container (sized by the card's height mode) so resizing needs no redraw
  svg.setAttribute('viewBox', `0 0 ${PLOT_WIDTH} 100`);
  svg.setAttribute('preserveAspectRatio', 'none');
  // Decorative: the current value is already shown as text in the card
  svg.setAttribute('aria-hidden', 'true');

  // Labels are HTML because text inside the stretched SVG would be distorted
  const labels = document.createElement('div');
  labels.className = 'grid-labels';
  labels.setAttribute('aria-hidden', 'true');

  const middle = Math.floor(gridLines.length / 2);
  gridLines.forEach((pct, i) => {
    const y = plotY(pct);
    addSvgElement(svg, 'line', 'grid-line', { x2: '100%', y1: y, y2: y });

    const label = document.createElement('span');
    label.textContent = pct + '%';
    label.style.top = y + '%';
    // Very short graphs only have room for the middle label (see the CSS)
    if (i !== middle) label.className = 'minor';
    labels.appendChild(label);
  });

  addSvgElement(svg, 'path', 'area');
  addSvgElement(svg, 'path', 'hover-line');
  addSvgElement(svg, 'path', 'line');
  addSvgElement(svg, 'path', 'dot latest-dot');
  addSvgElement(svg, 'path', 'dot hover-dot');

  const bars = document.createElement('div');
  bars.className = 'bars';
  bars.setAttribute('aria-hidden', 'true');
  graph.append(svg, bars, labels);

  graph.addEventListener('pointermove', e => {
    graphHover = { graph, clientX: e.clientX };
    updateGraphHover();
  });
  graph.addEventListener('pointerleave', hideGraphHover);
  graph.addEventListener('pointercancel', hideGraphHover);
}

function renderGraph(graph, history) {
  if (!graph || history.length === 0) return;
  if (!graph.querySelector('svg')) createGraph(graph);

  applyGraphOptions(graph);
  if (graph.dataset.graphType === 'bar') {
    renderBars(graph, history);
  } else {
    renderLine(graph, history);
  }

  // Keep the readout correct when new data arrives under a resting pointer
  if (graphHover && graphHover.graph === graph) updateGraphHover();
}

function renderLine(graph, history) {
  const svg = graph.querySelector('svg');
  // A single reading has no line to draw yet, so show it as a flat one
  const values = history.length === 1 ? [history[0], history[0]] : history.slice();
  const linePath = buildLinePath(values);
  graphValues.set(graph, values);

  svg.querySelector('.line').setAttribute('d', linePath);
  svg.querySelector('.area').setAttribute('d', `${linePath}V100H0Z`);
  svg.querySelector('.latest-dot').setAttribute('d', buildDotPath(PLOT_WIDTH, values[values.length - 1]));
}

function renderBars(graph, history) {
  const bars = graph.querySelector('.bars');
  graphValues.set(graph, history.slice());

  while (bars.children.length > history.length) bars.lastChild.remove();
  while (bars.children.length < history.length) {
    const bar = document.createElement('div');
    bar.className = 'bar';
    bars.appendChild(bar);
  }

  history.forEach((value, i) => {
    bars.children[i].style.setProperty('--fill-pct', (100 - plotY(value)) + '%');
  });
}

// Mark the reading nearest the pointer and show its value
function updateGraphHover() {
  const { graph, clientX } = graphHover;
  const values = graphValues.get(graph);
  const svg = graph.querySelector('svg');
  const rect = svg.getBoundingClientRect();
  if (!values || rect.width === 0) {
    hideGraphHover();
    return;
  }

  const last = values.length - 1;
  const clampIndex = i => Math.min(last, Math.max(0, i));
  let index;
  let screenX;
  if (graph.dataset.graphType === 'bar') {
    const bars = Array.from(graph.querySelectorAll('.bar'));
    index = clampIndex(Math.floor((clientX - rect.left) / rect.width * bars.length));
    const bar = bars[index].getBoundingClientRect();
    screenX = bar.left + bar.width / 2;
    // An attribute rather than a class, because class changes trigger a card re-layout
    bars.forEach((bar, i) => bar.toggleAttribute('data-hover', i === index));
  } else {
    index = clampIndex(Math.round((clientX - rect.left) / rect.width * last));
    const x = plotX(index, last);
    screenX = rect.left + rect.width * x / PLOT_WIDTH;
    svg.querySelector('.hover-line').setAttribute('d', `M${x} 0V100`);
    svg.querySelector('.hover-dot').setAttribute('d', buildDotPath(x, values[index]));
  }

  // One shared tooltip on the body, so cards can't clip it and it doesn't trigger a card re-layout
  if (!graphTooltip) {
    graphTooltip = document.createElement('div');
    graphTooltip.className = 'graph-tooltip';
    graphTooltip.setAttribute('aria-hidden', 'true');
    document.body.appendChild(graphTooltip);
  }
  graphTooltip.textContent = (Number(values[index]) || 0).toFixed(1) + '%';
  graphTooltip.style.left = screenX + 'px';
  graphTooltip.style.top = rect.top + rect.height * plotY(values[index]) / 100 + 'px';
  graphTooltip.hidden = false;
}

function hideGraphHover() {
  if (!graphHover) return;
  graphHover.graph.querySelectorAll('.hover-line, .hover-dot').forEach(el => el.removeAttribute('d'));
  graphHover.graph.querySelectorAll('.bar[data-hover]').forEach(el => el.removeAttribute('data-hover'));
  graphHover = null;
  if (graphTooltip) graphTooltip.hidden = true;
}

function updateGraph(graphId, history, saveFunc, usage) {
  const graph = document.getElementById(graphId);

  // Always save history even if graph doesn't exist or isn't visible yet
  const maxPoints = (graph && getMaxPoints(graph)) || defaultMaxPoints;
  history.push(usage);
  if (history.length > maxPoints) {
    history.splice(0, history.length - maxPoints);
  }
  saveFunc();

  renderGraph(graph, history);
}

function renderCpuGraph() {
  renderGraph(document.getElementById("cpuGraph"), cpuHistory);
}

function updateCpuGraph(usage) {
  updateGraph("cpuGraph", cpuHistory, saveCpuHistory, usage);
}

function renderRamGraph() {
  renderGraph(document.getElementById("ramGraph"), ramHistory);
}

function updateRamGraph(usage) {
  updateGraph("ramGraph", ramHistory, saveRamHistory, usage);
}

function renderDiskGraph(mountKey) {
  const key = mountKey || "default";
  const graphId = "diskGraph_" + key;
  const graph = document.getElementById(graphId);
  if (!graph) return;
  renderGraph(graph, diskHistory[key] || []);
}

function updateDiskGraph(usage, mountKey) {
  const key = mountKey || "default";
  const graphId = "diskGraph_" + key;

  // Initialize history for this disk if it doesn't exist
  if (!diskHistory[key]) {
    diskHistory[key] = [];
    // Try to load from localStorage
    try {
      const saved = window.loadFromStorage('diskHistory');
      if (saved) {
        const allHistory = saved;
        if (allHistory[key]) {
          diskHistory[key] = allHistory[key];
        }
      }
    } catch (e) {}
  }

  updateGraph(graphId, diskHistory[key], () => saveDiskHistory(key), usage);
}

function renderAllGraphs() {
  renderCpuGraph();
  renderRamGraph();

  // Render all disk graphs
  if (window.diskModules) {
    window.diskModules.forEach(mod => {
      if (mod.enabled && mod.mountPoint) {
        const key = mod.mountPoint.replace(/[^a-zA-Z0-9]/g, '_');
        renderDiskGraph(key);
      }
    });
  }
}

async function initGraphs() {
  // Pick up changes synced from another device
  loadGraphOptions();
  const graphsReady = await trimHistoryArrays();
  renderAllGraphs();

  const hasDiskHistory = Object.keys(diskHistory).length > 0 && Object.values(diskHistory).some(h => h.length > 0);
  if (!graphsReady && (cpuHistory.length > 0 || ramHistory.length > 0 || hasDiskHistory)) {
    setTimeout(initGraphs, 100);
  }
}

// Export to window
window.minPointSpacing = minPointSpacing;
window.cpuHistory = cpuHistory;
window.ramHistory = ramHistory;
window.diskHistory = diskHistory;
window.saveMinPointSpacing = saveMinPointSpacing;
window.trimHistoryArrays = trimHistoryArrays;
window.renderCpuGraph = renderCpuGraph;
window.updateCpuGraph = updateCpuGraph;
window.renderRamGraph = renderRamGraph;
window.updateRamGraph = updateRamGraph;
window.renderDiskGraph = renderDiskGraph;
window.updateDiskGraph = updateDiskGraph;
window.initGraphs = initGraphs;
window.createGraphOptions = createGraphOptions;

// Make setters for preferences
window.setMinPointSpacing = function(val) { minPointSpacing = val; window.minPointSpacing = val; };
