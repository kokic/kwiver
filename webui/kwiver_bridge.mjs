const webui_MOUNT_PATH = "/webui";
const RUNTIME_MODULE_BUILD_SUFFIX = "_build/js/release/build/runtime/runtime.js";

const MODULE_CANDIDATE_PATHS = [
  "./" + RUNTIME_MODULE_BUILD_SUFFIX,
];

const ROOT_MODULE_CANDIDATE_SUFFIXES = [
  webui_MOUNT_PATH + "/" + RUNTIME_MODULE_BUILD_SUFFIX,
];

function addModuleCandidate(target, candidate) {
  if (typeof candidate === "string" && candidate !== "") {
    target.add(candidate);
  }
}

function moduleCandidates() {
  const candidates = new Set();

  for (const relative of MODULE_CANDIDATE_PATHS) {
    try {
      addModuleCandidate(candidates, new URL(relative, import.meta.url).href);
    } catch (_e) {
      // Ignore invalid relative candidate.
    }
  }

  if (typeof window !== "undefined" && window.location) {
    const location = window.location;
    const origin = typeof location.origin === "string" ? location.origin : "";
    const pathname = typeof location.pathname === "string" ? location.pathname : "";

    if (origin !== "" && origin !== "null") {
      for (const suffix of ROOT_MODULE_CANDIDATE_SUFFIXES) {
        addModuleCandidate(candidates, origin + suffix);
      }

      const marker = webui_MOUNT_PATH;
      const markerIndex = pathname.indexOf(marker);
      if (markerIndex >= 0) {
        const prefix = pathname.slice(0, markerIndex);
        for (const suffix of ROOT_MODULE_CANDIDATE_SUFFIXES) {
          addModuleCandidate(candidates, origin + prefix + suffix);
        }
      }
    }
  }

  return Array.from(candidates);
}

const DEFAULT_COMMAND_PROTOCOL = "kwiver.command.v1";

const BRIDGE = {
  api: null,
  session: null,
  loading: null,
  commandProtocol: DEFAULT_COMMAND_PROTOCOL,
  loadedCandidate: null,
  loadErrors: [],
};

const BRIDGE_TEST = {
  disableAutoload: false,
};

let commandNonce = 0;
let bridgeLoadGeneration = 0;

function nextCommandId(origin = "ui.bridge") {
  commandNonce += 1;
  return `${origin}-${commandNonce}`;
}

function commandProtocolFromApi(api) {
  if (!api || typeof api.ffi_runtime_command_protocol !== "function") {
    return null;
  }
  try {
    const protocol = api.ffi_runtime_command_protocol();
    return typeof protocol === "string" && protocol !== "" ? protocol : null;
  } catch (_e) {
    return null;
  }
}

function bridgeCommandProtocol() {
  return typeof BRIDGE.commandProtocol === "string" && BRIDGE.commandProtocol !== ""
    ? BRIDGE.commandProtocol
    : DEFAULT_COMMAND_PROTOCOL;
}

function normalizeCommand(command) {
  const normalized = command && typeof command === "object" ? { ...command } : {};
  const origin = typeof normalized.origin === "string" && normalized.origin !== ""
    ? normalized.origin
    : "ui.bridge";
  normalized.origin = origin;
  normalized.protocol = bridgeCommandProtocol();
  if (typeof normalized.command_id !== "string" || normalized.command_id === "") {
    normalized.command_id = nextCommandId(origin);
  }
  return normalized;
}

async function loadBridgeApi() {
  const candidates = moduleCandidates();
  const loadErrors = [];

  for (const candidate of candidates) {
    try {
      const mod = await import(candidate);
      const missing = [
        "ffi_runtime_session_new",
        "ffi_runtime_command_protocol",
        "ffi_runtime_session_dispatch_command_json",
        "ffi_runtime_math_renderer",
        "ffi_runtime_label_size",
        "ffi_runtime_latex_definitions",
        "ffi_runtime_share_url",
        "ffi_runtime_parse_share_url",
        "ffi_runtime_url_parameters",
        "ffi_runtime_grid_axis",
        "ffi_runtime_grid_lines",
        "ffi_runtime_history_new",
        "ffi_runtime_history_edit",
        "ffi_runtime_history_capture",
        "ffi_runtime_history_restore",
        "ffi_runtime_history_delete",
        "ffi_runtime_editor_selection",
        "ffi_runtime_select_cells",
        "ffi_runtime_deselect_cell",
        "ffi_runtime_connection_valid",
        "ffi_runtime_connection_preview_json",
        "ffi_runtime_default_edge_options",
        "ffi_runtime_edge_style",
        "ffi_runtime_edge_anchors",
        "ffi_runtime_arrow_frame",
        "ffi_runtime_arrow_scene",
        "ffi_runtime_colour_name",
        "ffi_runtime_colour_rgba",
        "ffi_runtime_format_supported",
        "ffi_runtime_import_diagnostic",
      ].filter(name => typeof mod[name] !== "function");
      if (!missing.length) return { api: mod, candidate, loadErrors };
      loadErrors.push(candidate + " (missing " + missing.join(", ") + ")");
    } catch (e) {
      loadErrors.push(candidate + ": " + String(e));
    }
  }

  return { api: null, candidate: null, loadErrors };
}

function ensureBridgeLoading() {
  if (BRIDGE_TEST.disableAutoload) {
    bridgeLoadGeneration += 1;
    BRIDGE.loading = null;
    return;
  }
  if (BRIDGE.api !== null || BRIDGE.loading !== null) {
    return;
  }
  const generation = bridgeLoadGeneration;
  BRIDGE.loading = loadBridgeApi()
    .then((loaded) => {
      if (generation !== bridgeLoadGeneration) {
        return;
      }
      const api = loaded && loaded.api ? loaded.api : null;
      BRIDGE.loadedCandidate = loaded && typeof loaded.candidate === "string"
        ? loaded.candidate
        : null;
      BRIDGE.loadErrors = loaded && Array.isArray(loaded.loadErrors)
        ? loaded.loadErrors
        : [];
      if (api && typeof api.ffi_runtime_session_new === "function") {
        const protocol = commandProtocolFromApi(api);
        if (typeof protocol === "string" && protocol !== "") {
          BRIDGE.api = api;
          BRIDGE.session = api.ffi_runtime_session_new();
          BRIDGE.commandProtocol = protocol;
        } else {
          const candidate = BRIDGE.loadedCandidate ?? "unknown";
          BRIDGE.loadErrors.push(candidate + " (invalid ffi_runtime_command_protocol)");
        }
      }
    })
    .catch(() => {
      // Bridge remains unavailable when loading fails.
    })
    .finally(() => {
      if (generation === bridgeLoadGeneration) {
        BRIDGE.loading = null;
      }
    });
}

function bridgeAvailable() {
  ensureBridgeLoading();
  return BRIDGE.api !== null && BRIDGE.session !== null;
}

export function runtimeFunction(name) {
  const fn = BRIDGE.api?.[name];
  if (typeof fn !== "function") throw new Error(`MoonBit export unavailable: ${name}`);
  return fn;
}

export function runtimeSession() {
  if (!BRIDGE.session) throw new Error("MoonBit session unavailable");
  return BRIDGE.session;
}

// Preload MoonBit bridge in the background without blocking module initialisation.
ensureBridgeLoading();

function bridgeReadyPromise(timeoutMs = 2000) {
  ensureBridgeLoading();
  if (BRIDGE.loading === null) {
    return Promise.resolve();
  }
  const timeout = Number.isFinite(Number(timeoutMs)) ? Math.max(0, Number(timeoutMs)) : 2000;
  return Promise.race([
    BRIDGE.loading.catch(() => {}),
    new Promise((resolve) => setTimeout(resolve, timeout)),
  ]);
}

export async function kwiver_bridge_ready(timeoutMs = 2000) {
  await bridgeReadyPromise(timeoutMs);
  return bridgeAvailable();
}

export function kwiver_bridge_status() {
  return {
    available: BRIDGE.api !== null && BRIDGE.session !== null,
    command_protocol: bridgeCommandProtocol(),
    loaded_candidate: BRIDGE.loadedCandidate,
    load_errors: Array.isArray(BRIDGE.loadErrors) ? [...BRIDGE.loadErrors] : [],
  };
}

export function kwiver_bridge_test_reset() {
  bridgeLoadGeneration += 1;
  BRIDGE.api = null;
  BRIDGE.session = null;
  BRIDGE.loading = null;
  BRIDGE.commandProtocol = DEFAULT_COMMAND_PROTOCOL;
  BRIDGE.loadedCandidate = null;
  BRIDGE.loadErrors = [];
  commandNonce = 0;
}

export function kwiver_bridge_test_set_autoload(enabled) {
  if (enabled !== true && enabled !== false) {
    return;
  }
  BRIDGE_TEST.disableAutoload = !enabled;
  if (BRIDGE_TEST.disableAutoload) {
    bridgeLoadGeneration += 1;
    BRIDGE.loading = null;
  }
}

function settingValue(settings, key, fallback) {
  if (settings && typeof settings.get === "function") {
    const value = settings.get(key);
    return value === undefined ? fallback : value;
  }
  if (settings && Object.prototype.hasOwnProperty.call(settings, key)) {
    return settings[key];
  }
  return fallback;
}

function asNumber(value, fallback) {
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}

function asInt(value, fallback) {
  const n = Math.round(asNumber(value, Number.NaN));
  return Number.isFinite(n) ? n : fallback;
}

function isFiniteNumber(value) {
  return typeof value === "number" && Number.isFinite(value);
}

function isBoolean(value) {
  return value === true || value === false;
}

function isFiniteInteger(value) {
  return Number.isInteger(value);
}

function allFiniteNumbers(values) {
  for (const value of values) {
    if (!isFiniteNumber(value)) {
      return false;
    }
  }
  return true;
}

function finiteNumberArray(values) {
  if (!allFiniteNumbers(values)) {
    return null;
  }
  return [...values];
}

function allFiniteIntegers(values) {
  for (const value of values) {
    if (!isFiniteInteger(value)) {
      return false;
    }
  }
  return true;
}

function finiteIntegerArray(values) {
  if (!allFiniteIntegers(values)) {
    return null;
  }
  return [...values];
}

function bridgePureFunction(name, args) {
  ensureBridgeLoading();
  if (BRIDGE.api === null || typeof name !== "string" || name === "") {
    return null;
  }
  const fn = BRIDGE.api[name];
  if (typeof fn !== "function") {
    return null;
  }
  try {
    return fn(...args);
  } catch (_e) {
    return null;
  }
}

function runtimeJson(name, ...args) {
  const raw = bridgePureFunction(name, args);
  if (raw === null) throw new Error(`[kwiver-only] ${name} unavailable`);
  return JSON.parse(raw);
}

export function kwiver_bridge_latex_definitions(text) {
  return runtimeJson("ffi_runtime_latex_definitions", text);
}

export function kwiver_bridge_math_renderer(name) {
  return runtimeJson("ffi_runtime_math_renderer", typeof name === "string" ? name : "");
}

export function kwiver_bridge_label_size(vertex, width, height, cellSize) {
  return runtimeJson("ffi_runtime_label_size", vertex, width, height, cellSize);
}

export function kwiver_bridge_parse_share_url(url) {
  return runtimeJson("ffi_runtime_parse_share_url", url);
}

export function kwiver_bridge_switch_renderer(from, to) {
  return dispatchCommandResult("switch_renderer", { from, to }, "ui.renderer");
}

function bridgePurePoint(name, args) {
  const raw = bridgePureFunction(name, args);
  if (!raw || typeof raw !== "object") {
    return null;
  }
  const { x, y } = raw;
  if (!isFiniteNumber(x) || !isFiniteNumber(y)) {
    return null;
  }
  return { x, y };
}

function bridgePureNumber(name, args) {
  const raw = bridgePureFunction(name, args);
  return typeof raw === "number" && Number.isFinite(raw) ? raw : null;
}

function bridgePureBoolean(name, args) {
  const raw = bridgePureFunction(name, args);
  return typeof raw === "boolean" ? raw : null;
}

function bridgeCurvePoint(raw) {
  if (!raw || typeof raw !== "object") {
    return null;
  }
  const { x, y, t, angle } = raw;
  if (
    !isFiniteNumber(x)
    || !isFiniteNumber(y)
    || !isFiniteNumber(t)
    || !isFiniteNumber(angle)
  ) {
    return null;
  }
  return { x, y, t, angle };
}

function bridgePoint(raw) {
  if (!raw || typeof raw !== "object") {
    return null;
  }
  const { x, y } = raw;
  if (!isFiniteNumber(x) || !isFiniteNumber(y)) {
    return null;
  }
  return { x, y };
}

function bridgeCurvePoints(raw) {
  if (!Array.isArray(raw)) {
    return null;
  }
  const points = [];
  for (const item of raw) {
    const point = bridgeCurvePoint(item);
    if (point === null) {
      return null;
    }
    points.push(point);
  }
  return points;
}

function bridgeArrowHeadRenderPart(raw) {
  if (!raw || typeof raw !== "object") {
    return null;
  }
  const hasPath = raw.has_path === true;
  const d = typeof raw.d === "string" ? raw.d : null;
  const { total_width: totalWidth } = raw;
  if (d === null || !isFiniteNumber(totalWidth)) {
    return null;
  }
  return {
    has_path: hasPath,
    d,
    total_width: totalWidth,
  };
}

function bridgeArrowPathRenderPlan(raw) {
  if (!raw || typeof raw !== "object") {
    return null;
  }
  const d = typeof raw.d === "string" ? raw.d : null;
  const dashArray = raw.dash_array == null
    ? null
    : (typeof raw.dash_array === "string" ? raw.dash_array : undefined);
  if (d === null || dashArray === undefined) {
    return null;
  }
  return {
    d,
    dash_array: dashArray,
  };
}

function bridgeArrowCircleRenderPlan(raw) {
  if (!raw || typeof raw !== "object") {
    return null;
  }
  const { cx, cy, r } = raw;
  if (!isFiniteNumber(cx) || !isFiniteNumber(cy) || !isFiniteNumber(r)) {
    return null;
  }
  return { cx, cy, r };
}

function bridgeArrowBodyDecorationRenderPlan(raw) {
  if (!raw || typeof raw !== "object") {
    return null;
  }
  const kind = typeof raw.kind === "string" ? raw.kind : null;
  const pathD = typeof raw.path_d === "string" ? raw.path_d : null;
  const circle = raw.circle == null ? null : bridgeArrowCircleRenderPlan(raw.circle);
  const maskCircle = raw.mask_circle == null
    ? null
    : bridgeArrowCircleRenderPlan(raw.mask_circle);
  if (kind === null || pathD === null || circle === undefined || maskCircle === undefined) {
    return null;
  }
  return {
    kind,
    path_d: pathD,
    circle,
    mask_circle: maskCircle,
  };
}

function bridgeArrowRenderPlan(raw) {
  if (!raw || typeof raw !== "object") {
    return null;
  }
  const ok = isBoolean(raw.ok) ? raw.ok : null;
  const edgeValid = isBoolean(raw.edge_valid) ? raw.edge_valid : null;
  const { angle } = raw;
  const shift = bridgePoint(raw.shift);
  const { svg_width: svgWidth, svg_height: svgHeight } = raw;
  const offset = bridgePoint(raw.offset);
  const start = bridgeCurvePoint(raw.start);
  const end = bridgeCurvePoint(raw.end);
  const background = bridgeArrowPathRenderPlan(raw.background);
  const edge = bridgeArrowPathRenderPlan(raw.edge);
  const clippingPath = bridgeArrowPathRenderPlan(raw.clipping_path);
  const decoration = bridgeArrowBodyDecorationRenderPlan(raw.decoration);
  const tail = bridgeArrowHeadRenderPart(raw.tail);
  const tailMask = bridgeArrowHeadRenderPart(raw.tail_mask);
  const head = bridgeArrowHeadRenderPart(raw.head);
  const headMask = bridgeArrowHeadRenderPart(raw.head_mask);
  if (
    ok === null
    || edgeValid === null
    || !isFiniteNumber(angle)
    || shift === null
    || !isFiniteNumber(svgWidth)
    || !isFiniteNumber(svgHeight)
    || offset === null
    || start === null
    || end === null
    || background === null
    || edge === null
    || clippingPath === null
    || decoration === null
    || tail === null
    || tailMask === null
    || head === null
    || headMask === null
  ) {
    return null;
  }
  return {
    ok,
    edge_valid: edgeValid,
    angle,
    shift,
    svg_width: svgWidth,
    svg_height: svgHeight,
    offset,
    start,
    end,
    background,
    edge,
    clipping_path: clippingPath,
    decoration,
    tail,
    tail_mask: tailMask,
    head,
    head_mask: headMask,
  };
}

function bridgeArrowEndpoints(raw) {
  if (!raw || typeof raw !== "object") {
    return null;
  }
  const start = bridgeCurvePoint(raw.start);
  const end = bridgeCurvePoint(raw.end);
  if (start === null || end === null || typeof raw.ok !== "boolean") {
    return null;
  }
  return { ok: raw.ok, start, end };
}

function bezierGeometryArgs(originX, originY, w, h, angle, tail = []) {
  return finiteNumberArray([originX, originY, w, h, angle, ...tail]);
}

function arcGeometryArgs(originX, originY, chord, major, radius, angle, tail = []) {
  const prefix = finiteNumberArray([originX, originY, chord]);
  const suffix = finiteNumberArray([radius, angle, ...tail]);
  if (prefix === null || suffix === null || !isBoolean(major)) {
    return null;
  }
  return [...prefix, major, ...suffix];
}

function roundedRectangleGeometryArgs(centreX, centreY, width, height, radius, tail = []) {
  return finiteNumberArray([centreX, centreY, width, height, radius, ...tail]);
}

function bridgeGeometryResult(args, ffiName, bridge) {
  return args === null ? null : bridge(ffiName, args);
}

function bridgeBezierResult(
  bridge,
  ffiName,
  originX,
  originY,
  w,
  h,
  angle,
  tail = [],
) {
  return bridgeGeometryResult(
    bezierGeometryArgs(originX, originY, w, h, angle, tail),
    ffiName,
    bridge,
  );
}

function bridgeArcResult(
  bridge,
  ffiName,
  originX,
  originY,
  chord,
  major,
  radius,
  angle,
  tail = [],
) {
  return bridgeGeometryResult(
    arcGeometryArgs(originX, originY, chord, major, radius, angle, tail),
    ffiName,
    bridge,
  );
}

function bridgeRoundedRectangleIntersections(
  ffiName,
  curveArgs,
  centreX,
  centreY,
  width,
  height,
  radius,
  permitContainment,
) {
  const rectArgs = roundedRectangleGeometryArgs(centreX, centreY, width, height, radius);
  if (curveArgs === null || rectArgs === null || !isBoolean(permitContainment)) {
    return null;
  }
  return bridgeCurvePoints(
    bridgePureFunction(
      ffiName,
      [...curveArgs, ...rectArgs, permitContainment],
    ),
  );
}

function isColour(value) {
  return value != null && [value.h, value.s, value.l, value.a].every(isFiniteNumber);
}

function isEdgeOptions(value) {
  return typeof value?.label_alignment === "string"
    && [value.label_position, value.offset, value.curve, value.radius, value.angle,
        value.shorten_source, value.shorten_target, value.level].every(isFiniteInteger)
    && (value.shape === "arc" || value.shape === "bezier")
    && isColour(value.colour)
    && isBoolean(value.edge_alignment_source) && isBoolean(value.edge_alignment_target)
    && typeof value.style?.name === "string"
    && [value.style.tail, value.style.body, value.style.head].every(part =>
      typeof part?.name === "string" && typeof part.side === "string");
}

function bridgeRuntimeCellRecord(raw, kind = null) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return null;
  }
  const recordKind = kind ?? (typeof raw.kind === "string" ? raw.kind : null);
  const id = raw.id;
  const level = raw.level;
  const label = raw.label;
  const labelColour = raw.label_colour;
  if (
    !isFiniteInteger(id)
    || !isFiniteInteger(level)
    || typeof label !== "string"
    || !isColour(labelColour)
  ) {
    return null;
  }

  if (recordKind === "vertex") {
    const { x, y } = raw;
    if (!isFiniteInteger(x) || !isFiniteInteger(y)) {
      return null;
    }
    return { kind: "vertex", id, level, label, label_colour: labelColour, x, y };
  }

  if (recordKind === "edge") {
    const sourceId = raw.source_id;
    const targetId = raw.target_id;
    const sourceProjection = bridgeEdgeEndpointProjection(raw.source_projection);
    const targetProjection = bridgeEdgeEndpointProjection(raw.target_projection);
    const options = raw.options;
    if (
      !isFiniteInteger(sourceId)
      || !isFiniteInteger(targetId)
      || sourceProjection === null
      || targetProjection === null
      || !isEdgeOptions(options)
    ) {
      return null;
    }
    return {
      kind: "edge",
      id,
      level,
      label,
      label_colour: labelColour,
      source_id: sourceId,
      target_id: targetId,
      source_projection: sourceProjection,
      target_projection: targetProjection,
      options,
    };
  }

  return null;
}

function bridgeEdgeEndpointProjection(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return null;
  }
  const kind = raw.kind;
  const hasVertexEndpoint = raw.has_vertex_endpoint;
  if (
    (kind !== "vertex" && kind !== "edge")
    || !isBoolean(hasVertexEndpoint)
  ) {
    return null;
  }
  return {
    kind,
    has_vertex_endpoint: hasVertexEndpoint,
  };
}

function bridgeSnapshotDependencyLink(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return null;
  }
  const cellId = raw.cell_id;
  const role = raw.role;
  if (
    !isFiniteInteger(cellId)
    || (role !== "source" && role !== "target")
  ) {
    return null;
  }
  return {
    cell_id: cellId,
    role,
  };
}

function bridgeSnapshotDependency(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return null;
  }
  const cellId = raw.cell_id;
  const rawDependencies = Array.isArray(raw.dependencies) ? raw.dependencies : null;
  const rawReverseDependencies = Array.isArray(raw.reverse_dependencies)
    ? raw.reverse_dependencies
    : null;
  if (
    !isFiniteInteger(cellId)
    || rawDependencies === null
    || rawReverseDependencies === null
  ) {
    return null;
  }
  const dependencies = [];
  for (const dependency of rawDependencies) {
    const parsed = bridgeSnapshotDependencyLink(dependency);
    if (parsed === null) {
      return null;
    }
    dependencies.push(parsed);
  }
  const reverseDependencies = [];
  for (const dependency of rawReverseDependencies) {
    const parsed = bridgeSnapshotDependencyLink(dependency);
    if (parsed === null) {
      return null;
    }
    reverseDependencies.push(parsed);
  }
  return {
    cell_id: cellId,
    dependencies,
    reverse_dependencies: reverseDependencies,
  };
}

const snapshotIndexes = new WeakMap();

// Only snapshots created from the runtime's own JSON are published and reused.
function freezeSnapshot(value) {
  if (value !== null && typeof value === "object") {
    for (const child of Object.values(value)) freezeSnapshot(child);
    Object.freeze(value);
  }
  return value;
}

function bridgeSnapshot(raw) {
  if (snapshotIndexes.has(raw)) return raw;
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return null;
  }
  const payload = typeof raw.payload === "string" ? raw.payload : null;
  const cellIds = Array.isArray(raw.cell_ids) ? finiteIntegerArray(raw.cell_ids) : null;
  const rawVertices = Array.isArray(raw.vertices) ? raw.vertices : null;
  const rawEdges = Array.isArray(raw.edges) ? raw.edges : null;
  const rawDependencies = Array.isArray(raw.dependencies) ? raw.dependencies : null;
  if (
    payload === null
    || cellIds === null
    || rawVertices === null
    || rawEdges === null
    || rawDependencies === null
  ) {
    return null;
  }

  const vertices = [];
  for (const vertex of rawVertices) {
    const record = bridgeRuntimeCellRecord(vertex, "vertex");
    if (record === null) {
      return null;
    }
    vertices.push(record);
  }

  const edges = [];
  for (const edge of rawEdges) {
    const record = bridgeRuntimeCellRecord(edge, "edge");
    if (record === null) {
      return null;
    }
    edges.push(record);
  }

  const dependencies = [];
  for (const dependency of rawDependencies) {
    const parsed = bridgeSnapshotDependency(dependency);
    if (parsed === null) {
      return null;
    }
    dependencies.push(parsed);
  }

  const snapshot = { payload, cell_ids: cellIds, vertices, edges, dependencies };
  const index = snapshotCellRecordMap(snapshot);
  if (!index || index.size !== cellIds.length || new Set(cellIds).size !== cellIds.length
      || cellIds.some(id => !index.has(id))) return null;
  snapshotIndexes.set(snapshot, index);
  return snapshot;
}

function parseRecord(fields) {
  const entries = Object.entries(fields);
  return raw => {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
    const record = {};
    for (const [key, accepts] of entries) {
      const value = raw[key];
      if (!accepts(value)) return null;
      record[key] = value;
    }
    return record;
  };
}

const optional = accepts => value => value === null || accepts(value);
const optionalText = optional(value => typeof value === "string");
const optionalInt = optional(isFiniteInteger);
const ids = value => Array.isArray(value) && allFiniteIntegers(value);
const bridgeSelectionSummary = parseRecord({
  roots: ids, all_cell_ids: ids, connected_component_ids: ids,
  transitive_dependency_ids: ids, transitive_dependency_ids_excluding_roots: ids,
  transitive_reverse_dependency_ids: ids,
});

const bridgeSelectionPanelState = parseRecord({
  selection_size: isFiniteInteger,
  has_selection: isBoolean,
  has_selected_edges: isBoolean,
  has_selected_nonloop_edges: isBoolean,
  has_selected_loop_edges: isBoolean,
  label: optionalText,
  label_colour: optional(isColour),
  edge_angle: optional(isFiniteNumber),
  label_alignment: optionalText,
  label_position: optionalInt,
  offset: optionalInt,
  curve: optionalInt,
  radius: optionalInt,
  angle: optionalInt,
  length: optional(v => isFiniteInteger(v?.source) && isFiniteInteger(v?.target)),
  level: optionalInt,
  edge_type: optionalText,
  edge_colour: optional(isColour),
  tail_type: optionalText,
  body_type: optionalText,
  head_type: optionalText,
  all_edges_are_arrows: isBoolean,
  corners: isFiniteInteger,
  inverse_corners: isFiniteInteger,
  endpoint_positioning_source_visible: isBoolean,
  endpoint_positioning_source_checked: isBoolean,
  endpoint_positioning_target_visible: isBoolean,
  endpoint_positioning_target_checked: isBoolean,
});

const bridgeSelectionToolbarState = parseRecord({
  all_cells_count: isFiniteInteger,
  selected_count: isFiniteInteger,
  has_selection: isBoolean,
  has_any_cells: isBoolean,
  has_vertices: isBoolean,
  can_select_all: isBoolean,
  can_expand_connected: isBoolean,
  can_deselect_all: isBoolean,
  can_delete: isBoolean,
  can_transform: isBoolean,
});

function snapshotCellRecordMap(snapshot) {
  const recordsById = new Map();
  for (const record of [...snapshot.vertices, ...snapshot.edges]) {
    if (!isFiniteInteger(record.id) || recordsById.has(record.id)) {
      return null;
    }
    recordsById.set(record.id, record);
  }
  return recordsById;
}

function snapshotCellRecordsForIds(snapshot, cellIds) {
  const recordsById = snapshotIndexes.get(snapshot);

  const selected = [];
  const selectedIds = new Set();
  for (const cellId of cellIds) {
    if (!isFiniteInteger(cellId) || selectedIds.has(cellId)) {
      return null;
    }
    const record = recordsById.get(cellId);
    if (!record) {
      return null;
    }
    selectedIds.add(cellId);
    selected.push(record);
  }
  return selected;
}

function iterableEntries(value) {
  if (value instanceof Map) {
    return Array.from(value.entries());
  }
  if (value && typeof value === "object" && !Array.isArray(value)) {
    return Object.entries(value);
  }
  return [];
}

function colourToJson(colour) {
  if (colour && typeof colour.hsla === "function") {
    const hsla = colour.hsla();
    if (Array.isArray(hsla) && hsla.length >= 4) {
      return {
        h: asInt(hsla[0], 0),
        s: asInt(hsla[1], 0),
        l: asInt(hsla[2], 0),
        a: asNumber(hsla[3], 1),
      };
    }
  }

  if (Array.isArray(colour) && colour.length >= 4) {
    return {
      h: asInt(colour[0], 0),
      s: asInt(colour[1], 0),
      l: asInt(colour[2], 0),
      a: asNumber(colour[3], 1),
    };
  }

  if (colour && typeof colour === "object") {
    return {
      h: asInt(colour.h, 0),
      s: asInt(colour.s, 0),
      l: asInt(colour.l, 0),
      a: asNumber(colour.a, 1),
    };
  }

  return null;
}

function base64UrlPrefix() {
  if (
    typeof window === "undefined"
    || !window.location
    || typeof window.location.href !== "string"
  ) {
    return "";
  }
  return window.location.href.replace(/\?.*$/, "").replace(/#.*$/, "");
}

function shareOptions(settings, options) {
  return {
    renderer: options?.renderer || settingValue(settings, "quiver.renderer", ""),
    macro_text: options?.macro_text || undefined,
    macro_url: options?.macro_text == null ? options?.macro_url || undefined : undefined,
  };
}

function tikzInput(settings, options, definitions) {
  const sep = options && options.sep ? options.sep : {};
  const colours = {};
  const definitionColours = definitions && definitions.colours ? definitions.colours : {};
  for (const [name, colour] of iterableEntries(definitionColours)) {
    const parsed = colourToJson(colour);
    if (parsed !== null && typeof name === "string" && name !== "") {
      colours[name] = parsed;
    }
  }

  const input = {
    settings: {
      centre_diagram: Boolean(settingValue(settings, "export.centre_diagram", true)),
      ampersand_replacement: Boolean(
        settingValue(settings, "export.ampersand_replacement", false),
      ),
      cramped: Boolean(settingValue(settings, "export.cramped", false)),
      standalone: Boolean(settingValue(settings, "export.standalone", false)),
      package_version: settingValue(settings, "quiver.package_version", undefined),
    },
    options: {
      ...shareOptions(settings, options),
      share_base_url: base64UrlPrefix() || undefined,
      sep: {
        column_em: asNumber(sep.column, 1.8),
        row_em: asNumber(sep.row, 1.8),
      },
    },
    definitions: {
      colours,
    },
  };

  return input;
}

function fletcherInput(settings, options) {
  return {
    include_metadata: true,
    settings: {
      centre_diagram: Boolean(settingValue(settings, "export.centre_diagram", true)),
    },
    options: {
      ...shareOptions(settings, options),
      share_base_url: base64UrlPrefix() || undefined,
    },
  };
}

function htmlInput(settings, options) {
  const dimensions = options && options.dimensions ? options.dimensions : {};
  return {
    settings: {
      base_url: "https://q.uiver.app",
      fixed_size: Boolean(settingValue(settings, "export.embed.fixed_size", false)),
      width: asInt(settingValue(settings, "export.embed.width", 400), 400),
      height: asInt(settingValue(settings, "export.embed.height", 400), 400),
      diagram_width: asInt(dimensions.width, 400),
      diagram_height: asInt(dimensions.height, 400),
      embed_padding: 24,
    },
    options: {
      ...shareOptions(settings, options),
      theme: settingValue(settings, "export.embed.theme", "light"),
      scale: asNumber(options?.scale, 0),
    },
  };
}

function commandResultPayload(result, after) {
  if (typeof result === "string" && result !== "") {
    return result;
  }
  if (result && typeof result === "object" && typeof result.payload === "string" && result.payload !== "") {
    return result.payload;
  }
  if (after && typeof after.payload === "string" && after.payload !== "") {
    return after.payload;
  }
  return null;
}

function asIntOr(value, fallback = 0) {
  const n = Number(value);
  return Number.isInteger(n) ? n : fallback;
}

function normalizeImportError(rawError, fallbackMessage = null) {
  if (rawError && typeof rawError === "object" && !Array.isArray(rawError)) {
    const kind = typeof rawError.kind === "string" && rawError.kind !== "" ? rawError.kind : "import";
    const message = typeof rawError.message === "string" && rawError.message !== ""
      ? rawError.message
      : fallbackMessage;
    if (typeof message === "string" && message !== "") {
      return {
        kind,
        message,
        line: asIntOr(rawError.line, 0),
        column: asIntOr(rawError.column, 0),
      };
    }
  }

  if (typeof rawError === "string" && rawError !== "") {
    return {
      kind: "import",
      message: rawError,
      line: 0,
      column: 0,
    };
  }

  if (typeof fallbackMessage === "string" && fallbackMessage !== "") {
    return {
      kind: "import",
      message: fallbackMessage,
      line: 0,
      column: 0,
    };
  }

  return null;
}

function dispatchCommandEnvelope(command) {
  if (!bridgeAvailable() || !command || typeof command !== "object") {
    return null;
  }
  try {
    const normalized = normalizeCommand(command);
    const raw = BRIDGE.api.ffi_runtime_session_dispatch_command_json(
      BRIDGE.session,
      JSON.stringify(normalized),
    );
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object") {
      return null;
    }
    const protocol = bridgeCommandProtocol();
    if (typeof parsed.protocol !== "string" || parsed.protocol !== protocol) {
      return null;
    }
    return parsed;
  } catch (_e) {
    return null;
  }
}

function dispatchCommandResult(action, input, origin = "ui.bridge", rootFields = null) {
  if (typeof action !== "string" || action === "") {
    return null;
  }
  const command = { action, origin };
  if (input !== undefined) {
    command.input = input;
  }
  if (rootFields && typeof rootFields === "object" && !Array.isArray(rootFields)) {
    for (const [key, value] of Object.entries(rootFields)) {
      if (
        key === "action" ||
        key === "origin" ||
        key === "input" ||
        key === "protocol" ||
        key === "command_id"
      ) {
        continue;
      }
      command[key] = value;
    }
  }
  const envelope = dispatchCommandEnvelope(command);
  if (!envelope || envelope.ok !== true) {
    return null;
  }
  return envelope;
}

function dispatchMutationResult(action, input, origin = "ui.bridge") {
  const envelope = dispatchCommandResult(action, input, origin);
  if (!envelope) {
    return null;
  }
  const result = envelope.result;
  if (
    result
    && typeof result === "object"
    && Object.prototype.hasOwnProperty.call(result, "ok")
    && result.ok !== true
  ) {
    return null;
  }
  return envelope;
}

function normalizeTikzMetadata(rawMetadata) {
  const metadata = {
    tikz_incompatibilities: new Set(),
    dependencies: new Map(),
  };

  if (!rawMetadata || typeof rawMetadata !== "object") {
    return metadata;
  }

  const incompatibilities = Array.isArray(rawMetadata.tikz_incompatibilities)
    ? rawMetadata.tikz_incompatibilities
    : [];
  for (const item of incompatibilities) {
    if (typeof item === "string" && item !== "") {
      metadata.tikz_incompatibilities.add(item);
    }
  }

  const dependencies = rawMetadata.dependencies;
  if (dependencies && typeof dependencies === "object" && !Array.isArray(dependencies)) {
    for (const [library, reasonsObject] of Object.entries(dependencies)) {
      if (typeof library !== "string" || library === "") {
        continue;
      }
      const reasons = new Set();
      if (reasonsObject && typeof reasonsObject === "object" && !Array.isArray(reasonsObject)) {
        for (const [reason, present] of Object.entries(reasonsObject)) {
          if (present && typeof reason === "string" && reason !== "") {
            reasons.add(reason);
          }
        }
      }
      metadata.dependencies.set(library, reasons);
    }
  }

  return metadata;
}

export function kwiver_bridge_export(format, settings, options, definitions) {
  switch (format) {
    case "tikz-cd": {
      const envelope = dispatchCommandResult(
        "render_tikz_json",
        tikzInput(settings, options, definitions),
        "ui.bridge.export.tikz",
      );
      const result = envelope && envelope.result && typeof envelope.result === "object"
        ? envelope.result
        : null;
      return {
        data: typeof result?.data === "string" ? result.data : "",
        metadata: normalizeTikzMetadata(result?.metadata),
      };
    }
    case "fletcher": {
      const envelope = dispatchCommandResult(
        "render_fletcher",
        fletcherInput(settings, options),
        "ui.bridge.export.fletcher",
      );
      return {
        data: typeof envelope?.result === "string" ? envelope.result : envelope?.result?.data ?? "",
        metadata: { fletcher_incompatibilities: new Set(envelope?.result?.incompatibilities) },
      };
    }
    case "html": {
      const envelope = dispatchCommandResult(
        "render_html_embed",
        htmlInput(settings, options),
        "ui.bridge.export.html",
      );
      return {
        data: typeof envelope?.result === "string" ? envelope.result : "",
        metadata: {},
      };
    }
    case "base64": {
      const envelope = dispatchCommandResult("export_payload", undefined, "ui.bridge.export.base64");
      if (!envelope) return null;
      const prefix = base64UrlPrefix();
      const { renderer, macro_text, macro_url } = shareOptions(settings, options);
      const payload = envelope.after?.cell_ids?.length === 0
        ? "" : commandResultPayload(envelope.result, envelope.after);
      if (payload === null) return null;
      const data = bridgePureFunction("ffi_runtime_share_url", [
        prefix, payload, renderer, macro_text ?? "", macro_url ?? "",
      ]);
      return data === null ? null : { data, metadata: {} };
    }
    default:
      return null;
  }
}

export function kwiver_bridge_export_payload(origin = "ui.bridge.export.payload") {
  const envelope = dispatchCommandResult("export_payload", undefined, origin);
  if (!envelope) {
    return null;
  }
  return commandResultPayload(envelope.result, envelope.after);
}

export function kwiver_bridge_reset(origin = "ui.bridge.reset") {
  return dispatchCommandResult("reset", undefined, origin);
}

export function kwiver_bridge_bezier_point(originX, originY, w, h, angle, t) {
  return bridgeBezierResult(
    bridgePurePoint,
    "ffi_runtime_bezier_point",
    originX,
    originY,
    w,
    h,
    angle,
    [t],
  );
}

export function kwiver_bridge_bezier_tangent(originX, originY, w, h, angle, t) {
  return bridgeBezierResult(
    bridgePureNumber,
    "ffi_runtime_bezier_tangent",
    originX,
    originY,
    w,
    h,
    angle,
    [t],
  );
}

export function kwiver_bridge_bezier_arc_length(originX, originY, w, h, angle, t) {
  return bridgeBezierResult(
    bridgePureNumber,
    "ffi_runtime_bezier_arc_length",
    originX,
    originY,
    w,
    h,
    angle,
    [t],
  );
}

export function kwiver_bridge_bezier_t_after_length(originX, originY, w, h, angle, length) {
  return bridgeBezierResult(
    bridgePureNumber,
    "ffi_runtime_bezier_t_after_length",
    originX,
    originY,
    w,
    h,
    angle,
    [length],
  );
}

export function kwiver_bridge_bezier_height(originX, originY, w, h, angle) {
  return bridgeBezierResult(
    bridgePureNumber,
    "ffi_runtime_bezier_height",
    originX,
    originY,
    w,
    h,
    angle,
  );
}

export function kwiver_bridge_bezier_width(originX, originY, w, h, angle) {
  return bridgeBezierResult(
    bridgePureNumber,
    "ffi_runtime_bezier_width",
    originX,
    originY,
    w,
    h,
    angle,
  );
}

export function kwiver_bridge_bezier_intersections_with_rounded_rectangle(
  originX,
  originY,
  w,
  h,
  angle,
  centreX,
  centreY,
  width,
  height,
  radius,
  permitContainment,
) {
  return bridgeRoundedRectangleIntersections(
    "ffi_runtime_bezier_intersections_with_rounded_rectangle",
    bezierGeometryArgs(originX, originY, w, h, angle),
    centreX,
    centreY,
    width,
    height,
    radius,
    permitContainment,
  );
}

export function kwiver_bridge_arc_point(originX, originY, chord, major, radius, angle, t) {
  return bridgeArcResult(
    bridgePurePoint,
    "ffi_runtime_arc_point",
    originX,
    originY,
    chord,
    major,
    radius,
    angle,
    [t],
  );
}

export function kwiver_bridge_arc_tangent(originX, originY, chord, major, radius, angle, t) {
  return bridgeArcResult(
    bridgePureNumber,
    "ffi_runtime_arc_tangent",
    originX,
    originY,
    chord,
    major,
    radius,
    angle,
    [t],
  );
}

export function kwiver_bridge_arc_arc_length(originX, originY, chord, major, radius, angle, t) {
  return bridgeArcResult(
    bridgePureNumber,
    "ffi_runtime_arc_arc_length",
    originX,
    originY,
    chord,
    major,
    radius,
    angle,
    [t],
  );
}

export function kwiver_bridge_arc_t_after_length(
  originX,
  originY,
  chord,
  major,
  radius,
  angle,
  length,
) {
  return bridgeArcResult(
    bridgePureNumber,
    "ffi_runtime_arc_t_after_length",
    originX,
    originY,
    chord,
    major,
    radius,
    angle,
    [length],
  );
}

export function kwiver_bridge_arc_height(originX, originY, chord, major, radius, angle) {
  return bridgeArcResult(
    bridgePureNumber,
    "ffi_runtime_arc_height",
    originX,
    originY,
    chord,
    major,
    radius,
    angle,
  );
}

export function kwiver_bridge_arc_width(originX, originY, chord, major, radius, angle) {
  return bridgeArcResult(
    bridgePureNumber,
    "ffi_runtime_arc_width",
    originX,
    originY,
    chord,
    major,
    radius,
    angle,
  );
}

export function kwiver_bridge_arc_angle_in_arc(
  originX,
  originY,
  chord,
  major,
  radius,
  angle,
  targetAngle,
) {
  return bridgeArcResult(
    bridgePureBoolean,
    "ffi_runtime_arc_angle_in_arc",
    originX,
    originY,
    chord,
    major,
    radius,
    angle,
    [targetAngle],
  );
}

export function kwiver_bridge_arc_intersections_with_rounded_rectangle(
  originX,
  originY,
  chord,
  major,
  radius,
  angle,
  centreX,
  centreY,
  width,
  height,
  rectRadius,
  permitContainment,
) {
  return bridgeRoundedRectangleIntersections(
    "ffi_runtime_arc_intersections_with_rounded_rectangle",
    arcGeometryArgs(originX, originY, chord, major, radius, angle),
    centreX,
    centreY,
    width,
    height,
    rectRadius,
    permitContainment,
  );
}

export function kwiver_bridge_arrow_find_endpoints_local(
  renderSourceX,
  renderSourceY,
  renderTargetX,
  renderTargetY,
  sourceIsEndpoint,
  sourceOriginX,
  sourceOriginY,
  sourceWidth,
  sourceHeight,
  sourceRadius,
  targetIsEndpoint,
  targetOriginX,
  targetOriginY,
  targetWidth,
  targetHeight,
  targetRadius,
  shapeIsArc,
  curve,
  radius,
  angle,
  offset,
) {
  if (
    typeof sourceIsEndpoint !== "boolean"
    || typeof targetIsEndpoint !== "boolean"
    || typeof shapeIsArc !== "boolean"
    || !allFiniteNumbers([
      renderSourceX,
      renderSourceY,
      renderTargetX,
      renderTargetY,
      sourceOriginX,
      sourceOriginY,
      sourceWidth,
      sourceHeight,
      sourceRadius,
      targetOriginX,
      targetOriginY,
      targetWidth,
      targetHeight,
      targetRadius,
      curve,
      radius,
      angle,
      offset,
    ])
  ) {
    return null;
  }
  return bridgeArrowEndpoints(
    bridgePureFunction("ffi_runtime_arrow_find_endpoints_local", [
      renderSourceX,
      renderSourceY,
      renderTargetX,
      renderTargetY,
      sourceIsEndpoint,
      sourceOriginX,
      sourceOriginY,
      sourceWidth,
      sourceHeight,
      sourceRadius,
      targetIsEndpoint,
      targetOriginX,
      targetOriginY,
      targetWidth,
      targetHeight,
      targetRadius,
      shapeIsArc,
      Math.round(curve),
      Math.round(radius),
      Math.round(angle),
      Math.round(offset),
    ]),
  );
}

export function kwiver_bridge_arrow_label_position_local(
  renderSourceX,
  renderSourceY,
  renderTargetX,
  renderTargetY,
  sourceIsEndpoint,
  sourceOriginX,
  sourceOriginY,
  sourceWidth,
  sourceHeight,
  sourceRadius,
  targetIsEndpoint,
  targetOriginX,
  targetOriginY,
  targetWidth,
  targetHeight,
  targetRadius,
  shapeIsArc,
  curve,
  radius,
  angle,
  offset,
  labelAlignment,
  labelPosition,
  labelWidth,
  labelHeight,
  edgeWidth,
) {
  if (
    typeof sourceIsEndpoint !== "boolean"
    || typeof targetIsEndpoint !== "boolean"
    || typeof shapeIsArc !== "boolean"
    || typeof labelAlignment !== "string"
    || !allFiniteNumbers([
      renderSourceX,
      renderSourceY,
      renderTargetX,
      renderTargetY,
      sourceOriginX,
      sourceOriginY,
      sourceWidth,
      sourceHeight,
      sourceRadius,
      targetOriginX,
      targetOriginY,
      targetWidth,
      targetHeight,
      targetRadius,
      curve,
      radius,
      angle,
      offset,
      labelPosition,
      labelWidth,
      labelHeight,
      edgeWidth,
    ])
  ) {
    return null;
  }
  return bridgePurePoint("ffi_runtime_arrow_label_position_local", [
    renderSourceX,
    renderSourceY,
    renderTargetX,
    renderTargetY,
    sourceIsEndpoint,
    sourceOriginX,
    sourceOriginY,
    sourceWidth,
    sourceHeight,
    sourceRadius,
    targetIsEndpoint,
    targetOriginX,
    targetOriginY,
    targetWidth,
    targetHeight,
    targetRadius,
    shapeIsArc,
    Math.round(curve),
    Math.round(radius),
    Math.round(angle),
    Math.round(offset),
    labelAlignment,
    Math.round(labelPosition),
    labelWidth,
    labelHeight,
    edgeWidth,
  ]);
}

export function kwiver_bridge_arrow_render_plan_local(
  renderSourceX,
  renderSourceY,
  renderTargetX,
  renderTargetY,
  sourceIsEndpoint,
  sourceOriginX,
  sourceOriginY,
  sourceWidth,
  sourceHeight,
  sourceRadius,
  targetIsEndpoint,
  targetOriginX,
  targetOriginY,
  targetWidth,
  targetHeight,
  targetRadius,
  shapeIsArc,
  isLoop,
  geometryCurve,
  geometryRadius,
  geometryAngle,
  geometryOffset,
  displayCurve,
  displayLoopAngle,
  level,
  strokeWidth,
  edgeWidth,
  headWidth,
  headHeight,
  shiftDistance,
  shortenTail,
  shortenHead,
  bodyStyle,
  dashStyle,
  tailsCsv,
  headsCsv,
) {
  if (
    typeof sourceIsEndpoint !== "boolean"
    || typeof targetIsEndpoint !== "boolean"
    || typeof shapeIsArc !== "boolean"
    || typeof isLoop !== "boolean"
    || typeof bodyStyle !== "string"
    || typeof dashStyle !== "string"
    || typeof tailsCsv !== "string"
    || typeof headsCsv !== "string"
    || !allFiniteNumbers([
      renderSourceX,
      renderSourceY,
      renderTargetX,
      renderTargetY,
      sourceOriginX,
      sourceOriginY,
      sourceWidth,
      sourceHeight,
      sourceRadius,
      targetOriginX,
      targetOriginY,
      targetWidth,
      targetHeight,
      targetRadius,
      geometryCurve,
      geometryRadius,
      geometryAngle,
      geometryOffset,
      displayCurve,
      displayLoopAngle,
      level,
      strokeWidth,
      edgeWidth,
      headWidth,
      headHeight,
      shiftDistance,
      shortenTail,
      shortenHead,
    ])
  ) {
    return null;
  }
  return bridgeArrowRenderPlan(
    bridgePureFunction("ffi_runtime_arrow_render_plan_local", [
      renderSourceX,
      renderSourceY,
      renderTargetX,
      renderTargetY,
      sourceIsEndpoint,
      sourceOriginX,
      sourceOriginY,
      sourceWidth,
      sourceHeight,
      sourceRadius,
      targetIsEndpoint,
      targetOriginX,
      targetOriginY,
      targetWidth,
      targetHeight,
      targetRadius,
      shapeIsArc,
      isLoop,
      Math.round(geometryCurve),
      Math.round(geometryRadius),
      Math.round(geometryAngle),
      Math.round(geometryOffset),
      displayCurve,
      displayLoopAngle,
      Math.round(level),
      strokeWidth,
      edgeWidth,
      headWidth,
      headHeight,
      shiftDistance,
      shortenTail,
      shortenHead,
      bodyStyle,
      dashStyle,
      tailsCsv,
      headsCsv,
    ]),
  );
}

export function kwiver_bridge_import_tikz_result(input) {
  if (typeof input !== "string") {
    return null;
  }

  const envelope = dispatchCommandEnvelope({
    action: "import_text_auto_json",
    input,
    origin: "ui.bridge.import",
  });
  if (!envelope) {
    return null;
  }

  const result = envelope.result && typeof envelope.result === "object" ? envelope.result : null;
  const payload = commandResultPayload(result, envelope.after);
  const hasResultOk = result !== null && Object.prototype.hasOwnProperty.call(result, "ok");
  const ok = hasResultOk ? result.ok === true : envelope.ok === true;
  const fallbackErrorMessage = typeof envelope.error === "string" ? envelope.error : null;
  const error = ok
    ? null
    : normalizeImportError(
      result !== null && Object.prototype.hasOwnProperty.call(result, "error")
        ? result.error
        : null,
      fallbackErrorMessage,
    );

  return {
    ok,
    payload: typeof payload === "string" && payload !== "" ? payload : null,
    renderer: result?.renderer,
    macro_text: result?.macro_text,
    macro_url: result?.macro_url,
    error,
  };
}

export function kwiver_bridge_import_payload_json(
  payload,
  origin = "ui.bridge.import_payload",
) {
  if (typeof payload !== "string" || payload === "") {
    return null;
  }

  const envelope = dispatchMutationResult("import_payload", payload, origin);
  if (!envelope) {
    return null;
  }

  const bridgedPayload = commandResultPayload(envelope.result, envelope.after);
  if (typeof bridgedPayload !== "string" || bridgedPayload === "") {
    return null;
  }

  return {
    payload: bridgedPayload,
    after: envelope.after && typeof envelope.after === "object" ? envelope.after : null,
  };
}

export function kwiver_bridge_snapshot(origin = "ui.bridge.snapshot") {
  const envelope = dispatchCommandResult("snapshot_json", undefined, origin);
  return freezeSnapshot(bridgeSnapshot(envelope?.result));
}

export function kwiver_bridge_cells_by_id(origin) {
  const envelope = dispatchCommandResult("snapshot_json", undefined, origin);
  const snapshot = bridgeSnapshot(envelope?.result);
  return snapshotIndexes.get(snapshot) ?? null;
}

export function kwiver_bridge_cell_records_for_ids(
  cellIds,
  origin = "ui.bridge.cell_records_for_ids",
  snapshot = null,
) {
  if (!Array.isArray(cellIds)) {
    return null;
  }
  const normalizedCellIds = finiteIntegerArray(cellIds);
  if (normalizedCellIds === null) {
    return null;
  }
  const runtimeSnapshot = snapshot === null
    ? kwiver_bridge_snapshot(origin + ".snapshot")
    : bridgeSnapshot(snapshot);
  if (runtimeSnapshot === null) {
    return null;
  }
  return snapshotCellRecordsForIds(runtimeSnapshot, normalizedCellIds);
}

export function kwiver_bridge_selection_summary(
  roots = [],
  origin = "ui.bridge.selection_summary",
) {
  if (!Array.isArray(roots)) {
    return null;
  }
  const normalizedRoots = finiteIntegerArray(roots);
  if (normalizedRoots === null) {
    return null;
  }
  const envelope = dispatchCommandResult(
    "selection_summary_json",
    { roots: normalizedRoots },
    origin,
  );
  return bridgeSelectionSummary(envelope?.result);
}

export function kwiver_bridge_selection_panel_state(
  selectedIds = [],
  origin = "ui.bridge.selection_panel_state",
) {
  if (!Array.isArray(selectedIds)) {
    return null;
  }
  const normalizedSelectedIds = finiteIntegerArray(selectedIds);
  if (normalizedSelectedIds === null) {
    return null;
  }
  const envelope = dispatchCommandResult(
    "selection_panel_state_json",
    { selected_ids: normalizedSelectedIds },
    origin,
  );
  return bridgeSelectionPanelState(envelope?.result);
}

export function kwiver_bridge_selection_toolbar_state(
  selectedIds = [],
  origin = "ui.bridge.selection_toolbar_state",
) {
  if (!Array.isArray(selectedIds)) {
    return null;
  }
  const normalizedSelectedIds = finiteIntegerArray(selectedIds);
  if (normalizedSelectedIds === null) {
    return null;
  }
  const envelope = dispatchCommandResult(
    "selection_toolbar_state_json",
    { selected_ids: normalizedSelectedIds },
    origin,
  );
  return bridgeSelectionToolbarState(envelope?.result);
}

export function kwiver_bridge_preview_reconnect_plan(
  edgeId,
  sourceId,
  targetId,
  origin = "ui.bridge.preview_reconnect_plan",
) {
  if (
    !Number.isInteger(edgeId)
    || !Number.isInteger(sourceId)
    || !Number.isInteger(targetId)
  ) {
    return null;
  }
  const envelope = dispatchCommandResult("preview_reconnect_plan_json", {
    edge_id: edgeId,
    source_id: sourceId,
    target_id: targetId,
  }, origin);
  const result = envelope?.result;
  if (result?.edge_id !== edgeId || !Array.isArray(result.edges)) return null;
  // Preview edges describe speculative endpoints, not committed snapshot projections.
  return result.edges.every(edge => edge?.kind === "edge" && typeof edge.label === "string"
    && [edge.id, edge.level, edge.source_id, edge.target_id].every(isFiniteInteger)
    && isColour(edge.label_colour) && isEdgeOptions(edge.options)) ? result : null;
}

export function kwiver_bridge_suggest_edge_options(
  sourceId,
  targetId,
  defaultLabelAlignment = "left",
  origin = "ui.bridge.suggest_edge_options",
) {
  if (
    !Number.isInteger(sourceId)
    || !Number.isInteger(targetId)
    || typeof defaultLabelAlignment !== "string"
  ) {
    return null;
  }
  const envelope = dispatchCommandResult("suggest_edge_options_json", {
    source_id: sourceId,
    target_id: targetId,
    default_label_alignment: defaultLabelAlignment,
  }, origin);
  const result = envelope?.result;
  return isEdgeOptions(result) ? result : null;
}

export function kwiver_bridge_set_selection(selectedIds, origin = "ui.bridge.selection") {
  return dispatchCommandResult("set_selection", selectedIds, origin);
}

export function kwiver_bridge_export_selection(
  includeDependencies = true,
  origin = "ui.bridge.selection",
  selectedIds = undefined,
) {
  if (!isBoolean(includeDependencies)) {
    return null;
  }
  const envelope = dispatchCommandResult(
    "export_selection",
    { include_dependencies: includeDependencies, selected_ids: selectedIds },
    origin,
  );
  if (!envelope) {
    return null;
  }
  return typeof envelope.result === "string" ? envelope.result : null;
}

export function kwiver_bridge_paste_selection_json(
  payload,
  originX,
  originY,
  startId = 1,
  origin = "ui.bridge.paste",
) {
  if (
    typeof payload !== "string"
    || payload === ""
    || !isFiniteInteger(originX)
    || !isFiniteInteger(originY)
    || !isFiniteInteger(startId)
  ) {
    return null;
  }
  return dispatchMutationResult("paste_selection_json", {
    payload,
    origin_x: originX,
    origin_y: originY,
    start_id: startId,
  }, origin);
}

export function kwiver_bridge_add_vertex_json(
  label,
  x,
  y,
  labelColour = null,
  origin = "ui.bridge.create.vertex",
  preserveSelection = false,
) {
  if (typeof label !== "string" || !isFiniteInteger(x) || !isFiniteInteger(y)) {
    return null;
  }
  const input = {
    label,
    x,
    y,
  };
  if (
    labelColour
    && typeof labelColour === "object"
    && !Array.isArray(labelColour)
  ) {
    input.label_colour = labelColour;
  }
  if (preserveSelection) input.preserve_selection = true;
  return dispatchMutationResult("add_vertex_json", input, origin);
}

export function kwiver_bridge_add_edge_json(
  sourceId,
  targetId,
  label = "",
  options = null,
  labelColour = null,
  origin = "ui.bridge.create.edge",
  preserveSelection = false,
) {
  if (
    !Number.isInteger(sourceId)
    || !Number.isInteger(targetId)
    || typeof label !== "string"
  ) {
    return null;
  }
  const input = {
    source_id: sourceId,
    target_id: targetId,
    label,
  };
  if (
    options
    && typeof options === "object"
    && !Array.isArray(options)
  ) {
    input.options = options;
  }
  if (
    labelColour
    && typeof labelColour === "object"
    && !Array.isArray(labelColour)
  ) {
    input.label_colour = labelColour;
  }
  if (preserveSelection) input.preserve_selection = true;
  return dispatchMutationResult("add_edge_json", input, origin);
}

export function kwiver_bridge_move_vertex_json(
  vertexId,
  x,
  y,
  origin = "ui.bridge.move",
) {
  if (!isFiniteInteger(vertexId) || !isFiniteInteger(x) || !isFiniteInteger(y)) {
    return null;
  }
  return dispatchMutationResult("move_vertex_json", {
    vertex_id: vertexId,
    x,
    y,
  }, origin);
}

export function kwiver_bridge_set_label_json(
  cellId,
  label,
  origin = "ui.bridge.label",
) {
  if (!Number.isInteger(cellId) || typeof label !== "string") {
    return null;
  }
  return dispatchMutationResult("set_label_json", {
    cell_id: cellId,
    label,
  }, origin);
}

export function kwiver_bridge_set_label_colour_json(
  cellId,
  labelColour,
  origin = "ui.bridge.label_colour",
) {
  if (
    !Number.isInteger(cellId)
    || !labelColour
    || typeof labelColour !== "object"
    || Array.isArray(labelColour)
  ) {
    return null;
  }
  return dispatchMutationResult("set_label_colour_json", {
    cell_id: cellId,
    label_colour: labelColour,
  }, origin);
}

export function kwiver_bridge_reconnect_edge_json(
  edgeId,
  sourceId,
  targetId,
  origin = "ui.bridge.reconnect",
) {
  if (
    !Number.isInteger(edgeId)
    || !Number.isInteger(sourceId)
    || !Number.isInteger(targetId)
  ) {
    return null;
  }
  return dispatchMutationResult("reconnect_edge_json", {
    edge_id: edgeId,
    source_id: sourceId,
    target_id: targetId,
  }, origin);
}

export function kwiver_bridge_remove_json(
  cellId,
  when,
  origin = "ui.bridge.remove",
) {
  if (!isFiniteInteger(cellId) || !isFiniteInteger(when)) {
    return null;
  }
  return dispatchMutationResult("remove_json", {
    cell_id: cellId,
    when,
  }, origin);
}

export function kwiver_bridge_flush_json(
  when,
  origin = "ui.bridge.flush",
) {
  if (!isFiniteInteger(when)) {
    return null;
  }
  return dispatchMutationResult("flush_json", { when }, origin);
}


export function kwiver_bridge_set_edge_offset_json(
  edgeId,
  offset,
  origin = "ui.bridge.edge.offset",
) {
  if (!isFiniteInteger(edgeId) || !isFiniteInteger(offset)) {
    return null;
  }
  return dispatchMutationResult("set_edge_offset_json", {
    edge_id: edgeId,
    offset,
  }, origin);
}

export function kwiver_bridge_set_edge_curve_json(
  edgeId,
  curve,
  origin = "ui.bridge.edge.curve",
) {
  if (!isFiniteInteger(edgeId) || !isFiniteInteger(curve)) {
    return null;
  }
  return dispatchMutationResult("set_edge_curve_json", {
    edge_id: edgeId,
    curve,
  }, origin);
}

export function kwiver_bridge_set_edge_label_alignment_json(
  edgeId,
  labelAlignment,
  origin = "ui.bridge.edge.label_alignment",
) {
  if (!Number.isInteger(edgeId) || typeof labelAlignment !== "string") {
    return null;
  }
  return dispatchMutationResult("set_edge_label_alignment_json", {
    edge_id: edgeId,
    label_alignment: labelAlignment,
  }, origin);
}

export function kwiver_bridge_set_edge_label_position_json(
  edgeId,
  labelPosition,
  origin = "ui.bridge.edge.label_position",
) {
  if (!isFiniteInteger(edgeId) || !isFiniteInteger(labelPosition)) {
    return null;
  }
  return dispatchMutationResult("set_edge_label_position_json", {
    edge_id: edgeId,
    label_position: labelPosition,
  }, origin);
}

export function kwiver_bridge_reverse_edge_json(
  edgeId,
  origin = "ui.bridge.edge.reverse",
) {
  if (!Number.isInteger(edgeId)) {
    return null;
  }
  return dispatchMutationResult("reverse_edge_json", {
    edge_id: edgeId,
  }, origin);
}

export function kwiver_bridge_flip_edge_json(
  edgeId,
  origin = "ui.bridge.edge.flip",
) {
  if (!Number.isInteger(edgeId)) {
    return null;
  }
  return dispatchMutationResult("flip_edge_json", {
    edge_id: edgeId,
  }, origin);
}

export function kwiver_bridge_flip_edge_labels_json(
  edgeId,
  origin = "ui.bridge.edge.flip_labels",
) {
  if (!Number.isInteger(edgeId)) {
    return null;
  }
  return dispatchMutationResult("flip_edge_labels_json", {
    edge_id: edgeId,
  }, origin);
}

export function kwiver_bridge_patch_edge_options_json(
  edgeId,
  patch,
  origin = "ui.bridge.edge.patch",
) {
  if (
    !Number.isInteger(edgeId)
    || !patch
    || typeof patch !== "object"
    || Array.isArray(patch)
  ) {
    return null;
  }
  return dispatchMutationResult("patch_edge_options_json", {
    edge_id: edgeId,
    patch,
  }, origin);
}
