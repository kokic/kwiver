import { Arrow, ArrowStyle, CONSTANTS, Label, Shape } from "./arrow.mjs";
import { CubicBezier } from "./curve.mjs";
import {
    isDiagnosticError,
    isDiagnosticWarning,
} from "./diagnostics.mjs";
import { cancel, DOM, delay, pointer_event } from "./dom.mjs";
import { Colour, Dimensions, Enum, Offset, Point, Position, clamp, deg_to_rad, mod, rad_to_deg, url_parameters } from "./ds.mjs";
import { Quiver, QuiverImportExport } from "./quiver.mjs";
import { ConnectPreview, connectionPreview, validConnection } from "./ui_connect_preview.mjs";
import { GridMethods } from "./ui_grid.mjs";
import { History } from "./ui_history.mjs";
import { QUIVER_PACKAGE_VERSIONS, Settings } from "./ui_settings.mjs";
import { ViewRegistry } from "./ui_view_registry.mjs";
import {
    KWIVER_BRIDGE_UNAVAILABLE_DISPLAY_ERROR,
    kwiver_bridge_unavailable_error,
} from "./bridge_startup.mjs";
import {
    runtimeFunction, runtimeSession, kwiver_bridge_cells_by_id,
    kwiver_bridge_cell_records_for_ids,
    kwiver_bridge_import_payload_json,
    kwiver_bridge_label_size,
    kwiver_bridge_latex_definitions,
    kwiver_bridge_parse_share_url,
    kwiver_bridge_switch_renderer,
    kwiver_bridge_ready,
    kwiver_bridge_status,
    kwiver_bridge_export_payload,
    kwiver_bridge_preview_reconnect_plan,
    kwiver_bridge_reset,
    kwiver_bridge_export_selection,
    kwiver_bridge_add_vertex_json,
    kwiver_bridge_add_edge_json,
    kwiver_bridge_paste_selection_json,
    kwiver_bridge_reconnect_edge_json,
    kwiver_bridge_flush_json,
    kwiver_bridge_selection_panel_state,
    kwiver_bridge_selection_summary,
    kwiver_bridge_selection_toolbar_state,
    kwiver_bridge_snapshot,
    kwiver_bridge_suggest_edge_options,
} from "./kwiver_bridge.mjs";
/// Various parameters.
Object.assign(CONSTANTS, {
    /// The current quiver version.
    VERSION: "1.6.0",
    /// We currently only support n-cells for (n ≤ 4). This restriction is not technical: it can be
    /// lifted in the editor without issue. Rather, this is for usability: a user is unlikely to
    /// want to draw a higher cell. For n-cells for n ≥ 3, we make use of tikz-nfold in exported
    /// diagrams.
    MAXIMUM_CELL_LEVEL: 4,
    /// The width of the dashed grid lines.
    GRID_BORDER_WIDTH: 2,
    /// How much (horizontal and vertical) space (in pixels) in the SVG to give around the arrow
    /// (to account for artefacts around the drawing).
    SVG_PADDING: 6,
    /// How much padding to try to keep around the focus point when moving it via the keyboard
    /// (in pixels).
    VIEW_PADDING: 128,
    /// How long the user has to hold down on a touchscreen to trigger panning.
    LONG_PRESS_DURATION: 800,
    /// Default dimensions (in pixels) of an HTML embedded diagram, which may be overridden by the
    /// user.
    DEFAULT_EMBED_SIZE: {
        WIDTH: 400,
        HEIGHT: 400,
    },
    /// How many pixels to leave around the border of an embedded diagram.
    EMBED_PADDING: 24,
    /// Minimum and maximum zoom levels.
    MIN_ZOOM: -2.5,
    MAX_ZOOM: 1,
    // Preamble used to render the Typst labels.
    TYPST_PREAMBLE: "#set page(width: auto, height: auto, margin: 0em)\n#set text(font: \"New Computer Modern\", 32pt)\n",
    // Fletcher version.
    FLETCHER_VERSION: "0.5.8",
    THEMES: { LIGHT: "light", DARK: "dark" },
});

/// Various states for the UI (e.g. whether cells are being rearranged, or connected, etc.).
class UIMode {
    constructor() {
        // Used for the CSS class associated with the mode. `null` means no class.
        this.name = null;
    }

    /// A placeholder method to clean up any state when a mode is left.
    release() {}
}

/// The default mode, representing no special action.
UIMode.Default = class extends UIMode {
    constructor() {
        super();

        this.name = "default";
    }
};
UIMode.default = new UIMode.Default();

UIMode.Modal = class extends UIMode {
    constructor() {
        super();

        this.name = "modal";
    }
}

/// Two k-cells are being connected by an (k + 1)-cell.
UIMode.Connect = class extends UIMode {
    constructor(ui, source, forged_vertex, reconnect = null) {
        super();

        this.name = "connect";

        // The source of a connection between two cells.
        this.source = source;

        // The target of a connection between two cells.
        this.target = null;

        // Whether the source of this connection was created with the start
        // of the connection itself (i.e. a vertex was created after dragging
        // from an empty grid cell).
        this.forged_vertex = forged_vertex;

        // If `reconnect` is not null, then we're reconnecting an existing edge.
        // In that case, rather than drawing a phantom arrow, we'll actually
        // reposition the existing edge.
        // `reconnect` is of the form `{ edge, end }` where `end` is either
        // `"source"` or `"target"`.
        this.reconnect = reconnect;

        // Whether we have dragged far enough from the source to trigger the loop mode.
        this.loop = false;

        // Whether the side panel was visible when we started connecting. We hide the side panel
        // if the user drags the edge beneath the panel, so we need to know whether to show it again
        // when the pointer is no longer where the panel would be.
        this.panel_visible = !ui.panel.element.class_list.contains("hidden");

        if (this.reconnect === null) {
            // The overlay for drawing an edge between the source and the cursor.
            this.overlay = new DOM.Div({ class: "overlay" });
            this.arrow = new Arrow(
                new Shape.Endpoint(Point.zero()),
                new Shape.Endpoint(Point.zero()),
            );
            this.overlay.add(this.arrow.element);
            ui.canvas.add(this.overlay);
        } else {
            this.reconnect.edge.element.class_list.add("reconnecting");
        }
    }

    static selected_label_alignment(ui) {
        const selected_alignment
            = ui.panel.element.query_selector('input[name="label_alignment"]:checked');
        return selected_alignment !== null ? selected_alignment.element.value : "left";
    }

    release(ui) {
        this.source.element.class_list.remove("source");
        if (this.target !== null) {
            this.target.element.class_list.remove("target");
            this.target = null;
        }
        // If we're connecting from an focus point, then we need to hide it again.
        ui.focus_point.class_list.remove("revealed");
        if (this.reconnect === null) {
            this.overlay.remove();
            this.arrow = null;
        } else {
            this.reconnect.edge.element.class_list.remove("reconnecting");
            for (const cell of ui.connect_preview.transitive_dependencies([this.reconnect.edge])) {
                cell.render(ui);
            }
            this.reconnect = null;
        }
        this.loop = false;
    }

    /// Update the overlay with a new cursor position.
    update(ui, offset) {
        // If we're creating a new edge...
        if (this.reconnect === null) {
            // We're drawing the edge again from scratch, so we need to remove all existing
            // elements.
            const svg = this.overlay.query_selector("svg");
            svg.clear();
            // Lock on to the target if present, otherwise simply draw the edge
            // to the position of the cursor.
            const target = this.target !== null ? this.target : {
                shape: new Shape.Endpoint(offset),
                level: 0,
            };

            this.arrow.source = this.source.shape;
            this.arrow.target = target.shape;
            const distance = this.arrow.target.origin.sub(this.arrow.source.origin).length();
            const preview = connectionPreview(ui, this, distance >= CONSTANTS.ARC.OUTER_DIS);
            this.loop = preview.loop;

            this.arrow.style = UI.arrow_style_for_options(
                this.arrow,
                Edge.default_options(Object.assign(
                    {},
                    UIMode.Connect.suggested_edge_options(ui, this.source, target),
                    {
                        level: preview.level,
                        shape: preview.shape,
                    },
                )),
            );

            this.arrow.redraw();
        } else {
            // We're reconnecting an existing edge.
            this.loop = connectionPreview(ui, this).loop;
            const preview_source = this.reconnect.end === "source" ? this.target : this.source;
            const preview_target = this.reconnect.end === "target" ? this.target : this.source;
            const render_preview = () => {
                this.reconnect.edge.render(ui, offset);
                for (
                    const cell of ui.connect_preview.transitive_dependencies(
                        [this.reconnect.edge],
                        true,
                    )
                ) {
                    cell.render(ui);
                }
            };

            if (preview_source !== null && preview_target !== null) {
                ui.connect_preview.with_temporary_reconnect(
                    this.reconnect.edge,
                    preview_source,
                    preview_target,
                    render_preview,
                );
            } else {
                render_preview();
            }
        }
    }

    static valid_connection = validConnection;

    /// Creates a new edge.
    static create_edge(ui, source, target) {
        const suggested_options = this.suggested_edge_options(ui, source, target);
        return ui.kwiver_create_edge(
            source,
            target,
            "",
            suggested_options,
            Colour.black(),
            "ui.create.edge",
        );
    }

    /// Returns the suggested default options for an edge, e.g. automatically offsetting to reducing
    /// overlap with existing parallel edges where possible.
    static suggested_edge_options(ui, source, target) {
        const default_label_alignment = this.selected_label_alignment(ui);
        if (source?.is_vertex?.() || source?.is_edge?.()) {
            if (target?.is_vertex?.() || target?.is_edge?.()) {
                const suggested = ui.kwiver_runtime_suggest_edge_options(
                    source,
                    target,
                    default_label_alignment,
                    "ui.connect.suggested_edge_options",
                );
                if (suggested === null) {
                    throw new Error(
                        "[kwiver-only] ui.connect.suggested_edge_options: runtime suggestion unavailable",
                    );
                }
                return suggested;
            }
        }
        return { label_alignment: default_label_alignment };
    }

    /// Connects the source and target. Note that this does *not* check whether the source and
    /// target are compatible with each other.
    connect(ui, event) {
        if (this.reconnect === null) {
            if (!event.shiftKey && !event.metaKey && !event.ctrlKey) {
                ui.deselect();
            }
            const edge = UIMode.Connect.create_edge(ui, this.source, this.target);
            ui.select(edge);
            if (!event.shiftKey && !event.metaKey && !event.ctrlKey) {
                if (event.isTrusted) {
                    // Don't focus the input on touchscreens, since this can be
                    // offputting, as it often brings up a virtual keyboard.
                    ui.panel.label_input.element.focus();
                }
            }
            return edge;
        } else {
            // Reconnect an existing edge.
            const { edge, end } = this.reconnect;
            const connect_action = ui.kwiver_runtime_connect_action(edge, end, this.target);
            if (connect_action === null) {
                throw new Error("[kwiver-only] ui.connect: runtime reconnect baseline unavailable");
            }
            ui.kwiver_apply_connect_action(connect_action, "to", "ui.connect");
            return edge;
        }
    }
};

/// Cells are being moved to a different position, via the pointer.
UIMode.PointerMove = class extends UIMode {
    constructor(ui, origin, selection) {
        super();

        this.name = "pointer-move";

        /// The location from which the move was initiated.
        this.origin = origin;

        /// The location relative to which positions were last updated.
        this.previous = this.origin;

        /// The group of cells that should be moved.
        this.selection = selection;

        /// Temporary vertex positions during pointer-drag preview.
        this.preview_positions = new Map(
            Array.from(selection).filter((cell) => cell.is_vertex()).map((cell) => [
                cell,
                cell.position,
            ]),
        );

        // Cells that are being moved are not considered part of the grid of cells
        // and therefore do not interact with one another.
        for (const cell of selection) {
            ui.positions.delete(`${cell.position}`);
        }
    }

    preview_position(cell) {
        return this.preview_positions.get(cell) || cell.position;
    }

    remove_preview_size_constraints(ui, cell, position) {
        ui.cell_width_constraints.get(position.x)?.delete(cell);
        ui.cell_height_constraints.get(position.y)?.delete(cell);
    }

    set_preview_position(ui, cell, position) {
        const previous_position = this.preview_position(cell);
        if (previous_position.x === position.x && previous_position.y === position.y) {
            return;
        }
        this.remove_preview_size_constraints(ui, cell, previous_position);
        this.preview_positions.set(cell, position);
    }

    release(ui) {
        const preview_positions = new Map(this.preview_positions);
        this.preview_positions.clear();

        const reverted = Array.from(this.selection).filter((cell) => {
            const preview_position = preview_positions.get(cell);
            return preview_position !== undefined && (
                preview_position.x !== cell.position.x || preview_position.y !== cell.position.y
            );
        });
        if (reverted.length > 0) {
            for (const cell of reverted) {
                this.remove_preview_size_constraints(ui, cell, preview_positions.get(cell));
            }
            if (!ui.update_col_row_size(...reverted.map((cell) => preview_positions.get(cell)))) {
                const dependencies_to_render = ui.kwiver_require_runtime_transitive_dependency_cells(
                    new Set(reverted),
                    false,
                    "ui.pointer_move.release",
                );
                for (const cell of dependencies_to_render) {
                    cell.render(ui);
                }
            }
        }

        // Make sure we're not trying to release any cells on top of existing ones.
        for (const cell of this.selection) {
            const occupant = ui.positions.get(`${cell.position}`);
            if (occupant !== undefined && occupant !== cell) {
                throw new Error(
                    "new cell position already contains a cell:",
                    occupant,
                );
            }
        }
        // Now we know the positions are free, we can set them with impunity.
        for (const cell of this.selection) {
            ui.positions.set(`${cell.position}`, cell);
        }
    }
};

/// Cells are being moved to a different position, via the keyboard.
UIMode.KeyMove = class extends UIMode {
    constructor(ui) {
        super();

        this.name = "key-move";

        this.tooltip = new DOM.Div({ class: "tooltip" })
                .add("Move the selected objects with the arrow keys.")
                .add(new DOM.Element("br"))
                .add("Press ")
                .add(new DOM.Element("kbd").add("B"))
                .add(" or ")
                .add(new DOM.Element("kbd").add("esc"))
                .add(" to finish moving.");

        // Hide various inputs and panels.
        ui.panel.hide(ui);
        ui.panel.label_input.parent.class_list.add("hidden");
        ui.colour_picker.close();
        ui.focus_point.class_list.remove("focused", "smooth");
        // Add the tooltip.
        ui.element.add(this.tooltip);
    }

    release(ui) {
        this.tooltip.remove();
        if (ui.selection_contains_edge()) {
            ui.panel.element.class_list.remove("hidden");
        }
        ui.panel.label_input.parent.class_list.remove("hidden");
    }
};

/// The UI view is being panned.
UIMode.Pan = class extends UIMode {
    constructor(key) {
        super();

        this.name = "pan";

        /// The location from which the pan was initiated (used to update the view relative to the
        /// origin).
        this.origin = null;

        /// The key with which the pan was initiated. Multiple keys (Option and Control) can be used
        /// for panning, so we need to make sure that we're consistent about the key we listen for
        /// when panning.
        this.key = key;
    }
};

/// The user is jumping to a cell.
UIMode.Command = class extends UIMode {
    constructor(ui, mode) {
        super();

        this.name = "command";

        ui.panel.label_input.element.value = "";
        this.switch_mode(ui, mode);
        ui.panel.label_input.parent.class_list.remove("hidden");
        ui.panel.label_input.remove_attributes("disabled");
        ui.panel.label_input.element.focus();
    }

    release(ui) {
        const focused_cells = ui.element.query_selector_all(
            ".cell kbd.focused, .cell kbd.partially-focused"
        );
        for (const element of focused_cells) {
            element.class_list.remove("focused", "partially-focused");
            element.clear();
        }
        ui.panel.label_input.element.blur();
        ui.panel.update(ui);
        ui.toolbar.update(ui);
        ui.panel.hide_if_unselected(ui);
    }

    switch_mode(ui, mode) {
        this.mode = mode;
        ui.element.query_selector(".input-mode").replace(this.mode);
    }
};

// We are viewing a diagram embedded in another webpage.
UIMode.Embedded = class extends UIMode {
    constructor() {
        super();

        this.name = "embedded";
    }
}

/// The object responsible for controlling all aspects of the user interface.
class UI extends GridMethods {
    constructor(element) {
        super();
        // Runtime import/export shell.
        this.bridge_quiver = new Quiver();

        // Local view registry for active DOM-backed cells.
        this.view_registry = new ViewRegistry();
        // Local temporary dependency index for connect/reconnect dragging.
        this.connect_preview = new ConnectPreview(this);

        // The UI mode (e.g. whether cells are being rearranged, or connected, etc.).
        this.mode = null;

        // All currently selected cells;
        this.selection = new Set();

        // The element in which to place the interface elements.
        this.element = element;

        // A map from `x,y` positions to vertices. Note that this
        // implies that only one vertex may occupy each position.
        this.positions = new Map();

        // A set of unique idenitifiers for various objects (used for generating HTML `id`s).
        this.ids = new Map();

        // The element containing all the cells themselves.
        this.canvas = null;

        // The grid background.
        this.grid = null;

        // Whether to prevent relayout for individual cell changes so as to batch it instead.
        this.buffer_updates = false;

        // The offset of the view (i.e. the centre of the view).
        this.view = Offset.zero();

        // The scale of the view, as a log of 2. E.g. `scale = 0` is normal, `scale = 1` is 2x
        // zoom, `scale = -1` is 0.5x and so on.
        this.scale = 0;

        // The position of focus for the keyboard, i.e. where new cells will be added if Space is
        // pressed.
        this.focus_position = Position.zero();

        // The element associated with the focus position.
        this.focus_point = null;

        // The size of the view (i.e. the document body dimensions).
        this.dimensions = new Dimensions(document.body.offsetWidth, document.body.offsetHeight);

        // Undo/redo for actions.
        this.history = new History();

        // Keyboard shortcuts.
        this.shortcuts = new Shortcuts(this);

        // Clipboard.
        this.clipboard = "";

        // A map from cell codes (i.e. IDs) to cells.
        this.codes = new Map();

        // The panel for viewing and editing cell data.
        this.panel = new Panel();

        // The colour picker.
        this.colour_picker = new ColourPicker();

        // The toolbar.
        this.toolbar = new Toolbar();

        // LaTeX macro definitions.
        this.macros = kwiver_bridge_latex_definitions("").macros;

        // LaTeX colour definitions.
        this.colours = new Map();

        // Retain the fetched source so undoing an inline edit can restore URL-based export.
        this.macro_url = null;
        this.macro_url_text = null;
        this.macro_text = null;
        this.macro_update_number = 0;

        // The user settings, which are stored persistently across sessions in `localStorage`.
        this.settings = new Settings();

        // Preserve the initial diagram in browser history on the first autosaved edit.
        this.start_new_history = this.settings.get("quiver.autosave");
    }

    kwiver_runtime_payload() {
        const payload = kwiver_bridge_export_payload("ui.runtime.payload");
        if (typeof payload !== "string") {
            throw new Error("[kwiver-only] ui.runtime.payload: export_payload failed");
        }
        return payload;
    }

    static kwiver_colour_components(colour) {
        if (!colour || typeof colour.hsla !== "function") {
            return null;
        }
        const hsla = colour.hsla();
        if (!Array.isArray(hsla) || hsla.length < 4) {
            return null;
        }
        return {
            h: Number(hsla[0]),
            s: Number(hsla[1]),
            l: Number(hsla[2]),
            a: Number(hsla[3]),
        };
    }

    static kwiver_colour_to_json(colour) {
        const components = UI.kwiver_colour_components(colour);
        if (components === null) {
            return null;
        }
        return {
            h: Math.round(components.h),
            s: Math.round(components.s),
            l: Math.round(components.l),
            a: Number(components.a),
        };
    }

    static kwiver_colour_from_runtime(colour) {
        return colour == null ? null : new Colour(colour.h, colour.s, colour.l, colour.a);
    }

    static kwiver_js_colours_equal(left, right) {
        const left_components = UI.kwiver_colour_components(left);
        const right_components = UI.kwiver_colour_components(right);
        if (left_components === null || right_components === null) {
            return false;
        }
        const epsilon = 1e-6;
        return left_components.h === right_components.h
            && left_components.s === right_components.s
            && left_components.l === right_components.l
            && Math.abs(left_components.a - right_components.a) <= epsilon;
    }

    static kwiver_edge_style_side(side) {
        return typeof side === "string" ? side : "";
    }

    static kwiver_style_endpoint_from_runtime(endpoint) {
        return typeof endpoint?.name === "string"
            ? { name: endpoint.name, side: UI.kwiver_edge_style_side(endpoint.side) }
            : null;
    }

    static kwiver_clone_style(style) {
        return {
            name: typeof style?.name === "string" ? style.name : "arrow",
            tail: {
                name: typeof style?.tail?.name === "string" ? style.tail.name : "none",
                side: typeof style?.tail?.side === "string" ? style.tail.side : "",
            },
            body: {
                name: typeof style?.body?.name === "string" ? style.body.name : "cell",
                side: typeof style?.body?.side === "string" ? style.body.side : "",
            },
            head: {
                name: typeof style?.head?.name === "string"
                    ? style.head.name
                    : "arrowhead",
                side: typeof style?.head?.side === "string" ? style.head.side : "",
            },
        };
    }

    static kwiver_edge_options_to_json(options) {
        if (!options || typeof options !== "object") {
            return null;
        }

        const label_alignment = typeof options.label_alignment === "string"
            ? options.label_alignment
            : "left";
        const label_position = Number(options.label_position);
        const offset = Number(options.offset);
        const curve = Number(options.curve);
        const radius = Number(options.radius);
        const angle = Number(options.angle);
        const shorten_source = Number(options.shorten?.source);
        const shorten_target = Number(options.shorten?.target);
        const level = Number(options.level);
        const shape = options.shape === "arc" ? "arc" : "bezier";
        const edge_alignment_source = Boolean(options.edge_alignment?.source);
        const edge_alignment_target = Boolean(options.edge_alignment?.target);
        const colour = UI.kwiver_colour_to_json(options.colour);
        const style = UI.kwiver_clone_style(options.style);

        if (
            !Number.isInteger(label_position)
            || !Number.isInteger(offset)
            || !Number.isInteger(curve)
            || !Number.isInteger(radius)
            || !Number.isInteger(angle)
            || !Number.isInteger(shorten_source)
            || !Number.isInteger(shorten_target)
            || !Number.isInteger(level)
            || colour === null
        ) {
            return null;
        }

        return {
            label_alignment,
            label_position,
            offset,
            curve,
            radius,
            angle,
            shorten_source,
            shorten_target,
            level,
            shape,
            colour,
            edge_alignment_source,
            edge_alignment_target,
            style,
        };
    }

    static kwiver_edge_options_from_runtime(options) {
        if (!options) return null;
        const { shorten_source, shorten_target, edge_alignment_source, edge_alignment_target,
            colour, style, ...rest } = options;
        return {
            ...rest,
            shorten: { source: shorten_source, target: shorten_target },
            edge_alignment: { source: edge_alignment_source, target: edge_alignment_target },
            colour: UI.kwiver_colour_from_runtime(colour),
            style: UI.kwiver_clone_style(style),
        };
    }

    static kwiver_edge_styles_equal(runtime_style, js_style) {
        if (!runtime_style || !js_style) {
            return false;
        }
        return runtime_style.name === js_style.name
            && runtime_style.tail?.name === js_style.tail?.name
            && UI.kwiver_edge_style_side(runtime_style.tail?.side)
                === UI.kwiver_edge_style_side(js_style.tail?.side)
            && runtime_style.body?.name === js_style.body?.name
            && UI.kwiver_edge_style_side(runtime_style.body?.side)
                === UI.kwiver_edge_style_side(js_style.body?.side)
            && runtime_style.head?.name === js_style.head?.name
            && UI.kwiver_edge_style_side(runtime_style.head?.side)
                === UI.kwiver_edge_style_side(js_style.head?.side);
    }

    static kwiver_runtime_cell_record(cell, js_by_id = null) {
        if (!cell) return null;
        const { kind, id, level, label, label_colour } = cell;
        const record = {
            kind, runtime_id: id, level, label,
            label_colour: UI.kwiver_colour_from_runtime(label_colour),
        };
        if (kind === "vertex") {
            return { ...record, position: new Position(cell.x, cell.y) };
        }
        const { source_id, target_id, source_projection, target_projection } = cell;
        return {
            ...record, source_id, target_id, source_projection, target_projection,
            source: js_by_id?.get(source_id) ?? null,
            target: js_by_id?.get(target_id) ?? null,
            options: UI.kwiver_edge_options_from_runtime(cell.options),
        };
    }

    static kwiver_apply_runtime_cell_level(ui, cell, level, origin = "ui.runtime.apply.level") {
        if (!ui || !cell || !Number.isInteger(level)) {
            throw new Error("[kwiver-only] " + origin + ": invalid cell level");
        }

        if (Number(cell?.kwiver_render_level?.()) === level) {
            return;
        }

        cell.kwiver_set_render_level(level);
        if (ui.view_contains_cell(cell)) {
            ui.view_update_level(cell, level);
        }
    }

    static kwiver_apply_runtime_label_colour(cell, origin = "ui.runtime.apply.label_colour") {
        const label = cell?.element?.query_selector(".label");
        if (label == null) {
            if (cell?.is_edge() && !cell.arrow.label.element) return;
            throw new Error("[kwiver-only] " + origin + ": label element missing");
        }

        const colour = cell.kwiver_render_label_colour();
        label.set_style({ color: colour.is_not_black() ? colour.css() : null });
    }

    static kwiver_apply_runtime_cell_snapshot(
        ui,
        cell,
        runtime_cell,
        origin = "ui.runtime.apply.cell",
        render = true,
        sync_position_index = true,
        render_label = true,
    ) {
        if (!ui || !cell || !runtime_cell || typeof runtime_cell !== "object") {
            throw new Error("[kwiver-only] " + origin + ": runtime cell snapshot invalid");
        }
        const runtime_record = UI.kwiver_runtime_cell_record(
            runtime_cell,
            cell.is_edge() ? ui.kwiver_js_cells_by_id() : null,
        );
        if (runtime_record === null) {
            throw new Error("[kwiver-only] " + origin + ": runtime cell snapshot invalid");
        }
        if (cell.is_vertex() !== (runtime_record.kind === "vertex")) {
            throw new Error("[kwiver-only] " + origin + ": runtime cell kind mismatch");
        }

        if (runtime_record.kind === "edge") {
            if (!runtime_record.source || !runtime_record.target) {
                throw new Error("[kwiver-only] " + origin + ": runtime edge endpoints missing");
            }
            cell.kwiver_set_render_endpoints(
                runtime_record.source,
                runtime_record.target,
            );
            cell.arrow.source = runtime_record.source.shape;
            cell.arrow.target = runtime_record.target.shape;
            UI.kwiver_apply_runtime_cell_level(ui, cell, runtime_record.level, origin);
            cell.kwiver_set_render_label(runtime_record.label);
            cell.kwiver_set_render_label_colour(runtime_record.label_colour);
            cell.kwiver_set_render_options(runtime_record.options);

            if (render_label) {
                ui.panel.render_maths(ui, cell);
            } else if (render) {
                cell.render(ui);
            }

            UI.kwiver_apply_runtime_label_colour(cell, origin);
            return cell;
        }

        const previous_position = cell.position;
        const position_changed = previous_position.x !== runtime_record.position.x
            || previous_position.y !== runtime_record.position.y;
        UI.kwiver_apply_runtime_cell_level(ui, cell, runtime_record.level, origin);
        if (position_changed) {
            cell.set_position(ui, runtime_record.position);
            if (sync_position_index) {
                if (ui.positions.get(`${previous_position}`) === cell) {
                    ui.positions.delete(`${previous_position}`);
                }
                ui.positions.set(`${cell.position}`, cell);
            }
        }
        cell.kwiver_set_render_label(runtime_record.label);
        cell.kwiver_set_render_label_colour(runtime_record.label_colour);
        if (render_label) {
            ui.panel.render_maths(ui, cell);
        }
        UI.kwiver_apply_runtime_label_colour(cell, origin);
        return cell;
    }

    kwiver_runtime_snapshot(origin = "ui.runtime.snapshot") {
        const runtime_snapshot = kwiver_bridge_snapshot(origin);
        return runtime_snapshot && typeof runtime_snapshot === "object"
            ? runtime_snapshot
            : null;
    }

    kwiver_runtime_selection_summary(
        roots = [],
        origin = "ui.runtime.selection_summary",
    ) {
        if (!Array.isArray(roots)) {
            return null;
        }
        const summary = kwiver_bridge_selection_summary(roots, origin);
        return summary && typeof summary === "object"
            ? summary
            : null;
    }

    kwiver_runtime_selection_panel_state(
        selected_ids = null,
        origin = "ui.runtime.selection_panel_state",
    ) {
        const requested_ids = selected_ids ?? this.kwiver_selected_ids();
        if (!Array.isArray(requested_ids)) {
            return null;
        }
        const state = kwiver_bridge_selection_panel_state(requested_ids, origin);
        if (!state) return null;
        return {
            ...state,
            label_colour: UI.kwiver_colour_from_runtime(state.label_colour),
            edge_colour: UI.kwiver_colour_from_runtime(state.edge_colour),
        };
    }

    kwiver_require_runtime_selection_panel_state(
        selected_ids = null,
        origin = "ui.runtime.selection_panel_state",
    ) {
        const state = this.kwiver_runtime_selection_panel_state(selected_ids, origin);
        if (state === null) {
            throw new Error("[kwiver-only] " + origin + ": selection panel state unavailable");
        }
        return state;
    }

    kwiver_runtime_selection_toolbar_state(
        selected_ids = null,
        origin = "ui.runtime.selection_toolbar_state",
    ) {
        const requested_ids = selected_ids ?? this.kwiver_selected_ids();
        if (!Array.isArray(requested_ids)) {
            return null;
        }
        return kwiver_bridge_selection_toolbar_state(requested_ids, origin);
    }

    kwiver_require_runtime_selection_toolbar_state(
        selected_ids = null,
        origin = "ui.runtime.selection_toolbar_state",
    ) {
        const state = this.kwiver_runtime_selection_toolbar_state(selected_ids, origin);
        if (state === null) {
            throw new Error("[kwiver-only] " + origin + ": selection toolbar state unavailable");
        }
        return state;
    }

    kwiver_import_runtime_cells(
        runtime_cells,
        origin = "ui.runtime.import_cells",
        centre_view = true,
    ) {
        if (!Array.isArray(runtime_cells)) {
            throw new Error("[kwiver-only] " + origin + ": runtime snapshot unavailable");
        }

        const ordered_runtime_cells = [...runtime_cells].sort((a, b) => {
            const level_delta = Number(a?.level) - Number(b?.level);
            if (level_delta !== 0) {
                return level_delta;
            }
            return Number(a?.id) - Number(b?.id);
        });

        const js_by_id = this.kwiver_js_cells_by_id();
        const imported_cells = [];
        QuiverImportExport.begin_import(this);
        try {
            for (const runtime_cell of ordered_runtime_cells) {
                const runtime_record = UI.kwiver_runtime_cell_record(runtime_cell, js_by_id);
                const runtime_id = runtime_record?.runtime_id;
                if (!runtime_record || !Number.isInteger(runtime_id)) {
                    throw new Error("[kwiver-only] " + origin + ": runtime cell snapshot invalid");
                }
                if (js_by_id.has(runtime_id)) {
                    throw new Error("[kwiver-only] " + origin + ": runtime id already exists in UI");
                }

                let cell = null;
                if (runtime_record.kind === "vertex") {
                    cell = new Vertex(
                        this,
                        runtime_record.label,
                        runtime_record.position,
                        runtime_record.label_colour,
                        runtime_id,
                    );
                } else if (runtime_record.kind === "edge") {
                    if (!runtime_record.source || !runtime_record.target) {
                        throw new Error("[kwiver-only] " + origin + ": runtime edge snapshot invalid");
                    }
                    cell = new Edge(
                        this,
                        runtime_record.label,
                        runtime_record.source,
                        runtime_record.target,
                        runtime_record.options,
                        runtime_record.label_colour,
                        runtime_id,
                    );
                } else {
                    throw new Error("[kwiver-only] " + origin + ": unsupported runtime cell kind");
                }

                cell.kwiver_id = runtime_id;
                UI.kwiver_apply_runtime_cell_snapshot(
                    this,
                    cell,
                    runtime_cell,
                    origin,
                    false,
                    false,
                    false,
                );
                js_by_id.set(runtime_id, cell);
                imported_cells.push(cell);
            }

            for (const cell of imported_cells) {
                if (cell.is_vertex()) {
                    this.panel.render_maths(this, cell);
                } else {
                    cell.render(this);
                }
            }

            QuiverImportExport.end_import(this, imported_cells, centre_view);
        } catch (error) {
            for (const cell of [...imported_cells].reverse()) {
                this.remove_cell(cell);
            }
            this.buffer_updates = false;
            throw error;
        }

        return new Set(imported_cells);
    }

    kwiver_ensure_cell_ids() {
        const runtime_ids = this.kwiver_runtime_all_cell_ids("ui.ensure_cell_ids");
        if (!Array.isArray(runtime_ids)) {
            return false;
        }
        const runtime_set = new Set();
        for (const raw_id of runtime_ids) {
            const cell_id = Number(raw_id);
            if (!Number.isInteger(cell_id)) {
                return false;
            }
            runtime_set.add(cell_id);
        }

        for (const cell of this.view_all_cells()) {
            const cell_id = Number(cell?.kwiver_id);
            if (!Number.isInteger(cell_id) || !runtime_set.has(cell_id)) {
                return false;
            }
        }
        return true;
    }

    kwiver_cell_id(cell) {
        return cell && Number.isInteger(cell.kwiver_id) ? cell.kwiver_id : null;
    }

    kwiver_runtime_cells_by_id() {
        return kwiver_bridge_cells_by_id("ui.runtime.cells_by_id.snapshot");
    }

    kwiver_runtime_cell_snapshot(cell, runtime_by_id = null) {
        const cell_id = this.kwiver_cell_id(cell);
        if (!Number.isInteger(cell_id)) {
            return null;
        }
        const runtime_cells_by_id = runtime_by_id ?? this.kwiver_runtime_cells_by_id();
        if (runtime_cells_by_id === null) {
            return null;
        }
        const runtime_cell = runtime_cells_by_id.get(cell_id);
        return runtime_cell && typeof runtime_cell === "object" ? runtime_cell : null;
    }

    kwiver_runtime_cell_label(cell, runtime_by_id = null) {
        const runtime_cell = this.kwiver_runtime_cell_snapshot(cell, runtime_by_id);
        return typeof runtime_cell?.label === "string" ? runtime_cell.label : null;
    }

    kwiver_runtime_cell_label_colour(cell, runtime_by_id = null) {
        const runtime_cell = this.kwiver_runtime_cell_snapshot(cell, runtime_by_id);
        return runtime_cell === null
            ? null
            : UI.kwiver_colour_from_runtime(runtime_cell.label_colour);
    }

    kwiver_runtime_cell_level(cell, runtime_by_id = null) {
        const runtime_cell = this.kwiver_runtime_cell_snapshot(cell, runtime_by_id);
        const level = Number(runtime_cell?.level);
        return Number.isInteger(level) ? level : null;
    }

    kwiver_runtime_edge_snapshot(edge, runtime_by_id = null) {
        const edge_id = this.kwiver_cell_id(edge);
        if (!Number.isInteger(edge_id)) {
            return null;
        }
        const runtime_cells_by_id = runtime_by_id ?? this.kwiver_runtime_cells_by_id();
        if (runtime_cells_by_id === null) {
            return null;
        }
        const runtime_edge = runtime_cells_by_id.get(edge_id);
        return runtime_edge && runtime_edge.kind === "edge" ? runtime_edge : null;
    }

    kwiver_runtime_edge_options(edge, runtime_by_id = null) {
        const runtime_edge = this.kwiver_runtime_edge_snapshot(edge, runtime_by_id);
        if (runtime_edge === null) {
            return null;
        }
        return UI.kwiver_edge_options_from_runtime(runtime_edge.options);
    }

    kwiver_runtime_edge_colour(edge, runtime_by_id = null) {
        const runtime_options = this.kwiver_runtime_edge_options(edge, runtime_by_id);
        return runtime_options === null ? null : runtime_options.colour;
    }

    kwiver_runtime_edge_is_loop(edge, runtime_by_id = null) {
        const runtime_edge = this.kwiver_runtime_edge_snapshot(edge, runtime_by_id);
        const source_id = Number(runtime_edge?.source_id);
        const target_id = Number(runtime_edge?.target_id);
        return runtime_edge !== null
            && Number.isInteger(source_id)
            && Number.isInteger(target_id)
            ? source_id === target_id
            : null;
    }

    kwiver_runtime_edge_endpoint_projection(edge, end, runtime_by_id = null) {
        if (end !== "source" && end !== "target") {
            return null;
        }
        const runtime_edge = this.kwiver_runtime_edge_snapshot(edge, runtime_by_id);
        return runtime_edge?.[`${end}_projection`] ?? null;
    }

    kwiver_runtime_edge_endpoint_projects_vertex(edge, end, runtime_by_id = null) {
        const projection = this.kwiver_runtime_edge_endpoint_projection(
            edge,
            end,
            runtime_by_id,
        );
        return projection?.kind === "edge" && projection?.has_vertex_endpoint === true;
    }

    kwiver_runtime_edge_endpoint_cell(
        edge,
        end,
        runtime_by_id = null,
        js_by_id = null,
    ) {
        if (end !== "source" && end !== "target") {
            return null;
        }
        const runtime_edge = this.kwiver_runtime_edge_snapshot(edge, runtime_by_id);
        const endpoint_id = Number(runtime_edge?.[`${end}_id`]);
        if (!runtime_edge || !Number.isInteger(endpoint_id)) {
            return null;
        }
        const js_cells_by_id = js_by_id ?? this.kwiver_js_cells_by_id();
        return js_cells_by_id.get(endpoint_id) ?? null;
    }

    kwiver_runtime_suggest_edge_options(
        source,
        target,
        default_label_alignment = "left",
        origin = "ui.connect.suggested_edge_options",
    ) {
        const source_id = this.kwiver_cell_id(source);
        const target_id = this.kwiver_cell_id(target);
        if (
            !Number.isInteger(source_id)
            || !Number.isInteger(target_id)
            || typeof default_label_alignment !== "string"
        ) {
            return null;
        }
        const runtime_options = kwiver_bridge_suggest_edge_options(
            source_id,
            target_id,
            default_label_alignment,
            origin,
        );
        return UI.kwiver_edge_options_from_runtime(runtime_options);
    }

    kwiver_preview_reconnect_plan(
        edge,
        source,
        target,
        origin = "ui.connect_preview.preview_plan",
    ) {
        const edge_id = this.kwiver_cell_id(edge);
        const source_id = this.kwiver_cell_id(source);
        const target_id = this.kwiver_cell_id(target);
        if (
            !Number.isInteger(edge_id)
            || !Number.isInteger(source_id)
            || !Number.isInteger(target_id)
        ) {
            return null;
        }
        const raw_plan = kwiver_bridge_preview_reconnect_plan(
            edge_id,
            source_id,
            target_id,
            origin,
        );
        if (
            !raw_plan
            || Number(raw_plan.edge_id) !== edge_id
            || !Array.isArray(raw_plan.edges)
        ) {
            return null;
        }
        const js_by_id = this.kwiver_js_cells_by_id();
        const records_by_cell = new Map();
        const ordered_edges = [];
        for (const raw_edge of raw_plan.edges) {
            const runtime_record = UI.kwiver_runtime_cell_record(raw_edge, js_by_id);
            if (!runtime_record || runtime_record.kind !== "edge") {
                return null;
            }
            const edge_cell = js_by_id.get(runtime_record.runtime_id);
            if (!edge_cell?.is_edge?.() || records_by_cell.has(edge_cell)) {
                return null;
            }
            records_by_cell.set(edge_cell, runtime_record);
            ordered_edges.push(edge_cell);
        }
        if (!records_by_cell.has(edge)) {
            return null;
        }
        return {
            edge,
            source,
            target,
            records_by_cell,
            ordered_edges,
        };
    }

    kwiver_runtime_connect_action(
        edge,
        end,
        to_cell,
        runtime_by_id = null,
        js_by_id = null,
    ) {
        if ((end !== "source" && end !== "target") || !to_cell) {
            return null;
        }
        const from_cell = this.kwiver_runtime_edge_endpoint_cell(
            edge,
            end,
            runtime_by_id,
            js_by_id,
        );
        if (from_cell === null) {
            return null;
        }
        return {
            kind: "connect",
            edge,
            end,
            from: from_cell,
            to: to_cell,
        };
    }

    kwiver_js_cells_by_id() {
        const js_by_id = new Map();
        for (const cell of this.view_all_cells()) {
            if (Number.isInteger(cell.kwiver_id)) {
                js_by_id.set(cell.kwiver_id, cell);
            }
        }
        return js_by_id;
    }

    kwiver_selected_ids() {
        return runtimeFunction("ffi_runtime_editor_selection")(runtimeSession());
    }

    kwiver_apply_runtime_selection_from_envelope(envelope) {
        return this.render_selection(envelope?.after?.selection);
    }

    kwiver_apply_runtime_selection(ids) {
        if (!Array.isArray(ids)) return false;
        return this.render_selection(runtimeFunction("ffi_runtime_select_cells")(runtimeSession(), ids, true));
    }

    render_selection(ids, refresh = false) {
        const next = this.kwiver_cells_from_runtime_ids(ids);
        if (next === null) return false;
        const previous = this.selection;
        // History retains old view selections. Never mutate a published set.
        if (!refresh && previous.size === next.size && [...next].every(cell => previous.has(cell))) {
            return true;
        }
        this.selection = next;
        for (const cell of previous) if (!next.has(cell)) cell.deselect();
        for (const cell of next) if (!previous.has(cell)) cell.select();
        this.update_focus_tooltip();
        this.panel.update(this);
        this.toolbar.update(this);
        if (this.selection_contains_edge()) this.panel.element.class_list.remove("hidden");
        if (next.size) this.panel.label_input.parent.class_list.remove("hidden");
        return true;
    }

    kwiver_cell_ids_from_cells(cells) {
        if (!(cells instanceof Set) && !Array.isArray(cells)) {
            return null;
        }
        const cell_ids = [];
        for (const cell of cells) {
            if (!Number.isInteger(cell?.kwiver_id)) {
                return null;
            }
            cell_ids.push(cell.kwiver_id);
        }
        return cell_ids;
    }

    kwiver_cells_from_runtime_ids(runtime_ids) {
        if (!Array.isArray(runtime_ids)) {
            return null;
        }
        const js_by_id = this.kwiver_js_cells_by_id();
        const cells = new Set();
        for (const raw_id of runtime_ids) {
            const cell_id = Number(raw_id);
            if (!Number.isInteger(cell_id)) {
                return null;
            }
            const cell = js_by_id.get(cell_id);
            if (!cell) {
                return null;
            }
            cells.add(cell);
        }
        return cells;
    }

    kwiver_runtime_all_cell_ids(origin = "ui.runtime.all_cell_ids") {
        const summary = this.kwiver_runtime_selection_summary([], origin);
        return Array.isArray(summary?.all_cell_ids) ? summary.all_cell_ids : null;
    }

    kwiver_runtime_connected_component_ids(
        roots,
        origin = "ui.runtime.connected_components",
    ) {
        if (!Array.isArray(roots)) {
            return null;
        }
        const summary = this.kwiver_runtime_selection_summary(roots, origin);
        return Array.isArray(summary?.connected_component_ids)
            ? summary.connected_component_ids
            : null;
    }

    kwiver_runtime_transitive_dependency_ids(
        roots,
        exclude_roots = false,
        origin = "ui.runtime.transitive_dependencies",
    ) {
        if (!Array.isArray(roots)) {
            return null;
        }
        const summary = this.kwiver_runtime_selection_summary(roots, origin);
        const runtime_ids = exclude_roots
            ? summary?.transitive_dependency_ids_excluding_roots
            : summary?.transitive_dependency_ids;
        return Array.isArray(runtime_ids) ? runtime_ids : null;
    }

    kwiver_runtime_transitive_dependency_cells(
        roots_cells,
        exclude_roots = false,
        origin = "ui.runtime.transitive_dependencies",
    ) {
        const root_ids = this.kwiver_cell_ids_from_cells(roots_cells);
        if (!Array.isArray(root_ids)) {
            return null;
        }
        const runtime_ids = this.kwiver_runtime_transitive_dependency_ids(
            root_ids,
            exclude_roots,
            origin,
        );
        if (!Array.isArray(runtime_ids)) {
            return null;
        }
        return this.kwiver_cells_from_runtime_ids(runtime_ids);
    }

    kwiver_require_runtime_all_cell_ids(origin = "ui.runtime.all_cell_ids") {
        const all_ids = this.kwiver_runtime_all_cell_ids(origin);
        if (!Array.isArray(all_ids)) {
            throw new Error("[kwiver-only] " + origin + ": selection summary unavailable");
        }
        return all_ids;
    }

    kwiver_require_runtime_connected_component_ids(
        roots,
        origin = "ui.runtime.connected_components",
    ) {
        const connected_ids = this.kwiver_runtime_connected_component_ids(
            roots,
            origin,
        );
        if (!Array.isArray(connected_ids)) {
            throw new Error("[kwiver-only] " + origin + ": selection summary unavailable");
        }
        return connected_ids;
    }

    kwiver_require_selected_ids(origin = "ui.selection") {
        const selected_ids = this.kwiver_selected_ids();
        if (!Array.isArray(selected_ids)) {
            throw new Error("[kwiver-only] " + origin + ": selected id mapping failed");
        }
        return selected_ids;
    }

    kwiver_require_runtime_transitive_dependency_cells(
        roots_cells,
        exclude_roots = false,
        origin = "ui.runtime.transitive_dependencies",
    ) {
        const dependencies = this.kwiver_runtime_transitive_dependency_cells(
            roots_cells,
            exclude_roots,
            origin,
        );
        if (!(dependencies instanceof Set)) {
            throw new Error("[kwiver-only] " + origin + ": selection summary unavailable");
        }
        return dependencies;
    }

    // View-registry helpers expose the active DOM-backed cells.
    // Preview helpers are only for local hypothetical UI state.
    // Committed graph mutations still go through the runtime bridge.
    view_all_cells() {
        return this.view_registry.all_cells();
    }

    view_vertices() {
        return this.view_all_cells().filter((cell) => cell.is_vertex());
    }

    view_edges() {
        return this.view_all_cells().filter((cell) => cell.is_edge());
    }

    view_contains_cell(cell) {
        return this.view_registry.contains_cell(cell);
    }

    view_is_empty() {
        return this.view_all_cells().length === 0;
    }

    view_bounding_rect() {
        const vertices = this.view_vertices();
        if (vertices.length === 0) {
            return null;
        }

        const xs = vertices.map((cell) => cell.position.x);
        const ys = vertices.map((cell) => cell.position.y);

        return [
            [Math.min(...xs), Math.min(...ys)],
            [Math.max(...xs), Math.max(...ys)],
        ];
    }

    view_register_cell(cell) {
        this.view_registry.add(cell, cell?.kwiver_render_level?.());
    }

    view_unregister_cell(cell) {
        this.view_registry.remove(cell);
    }

    view_update_level(cell, level) {
        this.view_registry.update_level(cell, level);
    }

    view_position(cell) {
        if (this.in_mode(UIMode.PointerMove) && this.mode.selection?.has(cell)) {
            return this.mode.preview_position(cell);
        }
        return cell.position;
    }

    view_rerender() {
        const cells = this.view_all_cells();
        cells.sort((a, b) => a.kwiver_render_level() - b.kwiver_render_level());
        for (const cell of cells) {
            cell.render(this);
        }
    }

    kwiver_select_all_runtime(origin = "ui.select.all") {
        const all_ids = this.kwiver_require_runtime_all_cell_ids(origin);
        if (!this.kwiver_apply_runtime_selection(all_ids)) {
            throw new Error("[kwiver-only] " + origin + ": selection sync failed");
        }
    }

    kwiver_select_connected_runtime(origin = "ui.select.connected") {
        const selected_ids = this.kwiver_require_selected_ids(origin);
        const connected_ids = this.kwiver_require_runtime_connected_component_ids(
            selected_ids,
            origin,
        );
        if (!this.kwiver_apply_runtime_selection(connected_ids)) {
            throw new Error("[kwiver-only] " + origin + ": selection sync failed");
        }
    }

    kwiver_added_id_from_envelope(envelope) {
        const added_id = Number(envelope?.result?.id);
        return Number.isInteger(added_id) ? added_id : null;
    }

    kwiver_add_vertex_runtime(label, position, label_colour = Colour.black(), origin = "ui.create.vertex") {
        if (
            typeof label !== "string"
            || !position
            || !Number.isInteger(Number(position.x))
            || !Number.isInteger(Number(position.y))
        ) {
            return null;
        }

        const colour_json = UI.kwiver_colour_to_json(label_colour);
        if (colour_json === null) {
            return null;
        }

        const envelope = kwiver_bridge_add_vertex_json(
            label,
            Number(position.x),
            Number(position.y),
            colour_json,
            origin,
            true,
        );
        if (!envelope) {
            return null;
        }

        const id = this.kwiver_added_id_from_envelope(envelope);
        if (!Number.isInteger(id)) {
            return null;
        }

        return { id, envelope };
    }

    kwiver_add_edge_runtime(
        source,
        target,
        label,
        options,
        label_colour = Colour.black(),
        origin = "ui.create.edge",
    ) {
        const source_id = this.kwiver_cell_id(source);
        const target_id = this.kwiver_cell_id(target);
        if (
            !Number.isInteger(source_id)
            || !Number.isInteger(target_id)
            || typeof label !== "string"
        ) {
            return null;
        }

        const options_json = UI.kwiver_edge_options_to_json(options);
        const colour_json = UI.kwiver_colour_to_json(label_colour);
        if (options_json === null || colour_json === null) {
            return null;
        }

        const envelope = kwiver_bridge_add_edge_json(
            source_id,
            target_id,
            label,
            options_json,
            colour_json,
            origin,
            true,
        );
        if (!envelope) {
            return null;
        }

        const id = this.kwiver_added_id_from_envelope(envelope);
        if (!Number.isInteger(id)) {
            return null;
        }

        return { id, envelope };
    }

    kwiver_create_vertex(
        position,
        label,
        label_colour = Colour.black(),
        origin = "ui.create.vertex",
    ) {
        const added = this.kwiver_add_vertex_runtime(label, position, label_colour, origin);
        if (added === null) {
            const bridge_status = kwiver_bridge_status();
            const available = Boolean(bridge_status?.available);
            const candidate = typeof bridge_status?.loaded_candidate === "string"
                ? bridge_status.loaded_candidate
                : "none";
            const first_error = Array.isArray(bridge_status?.load_errors)
                && bridge_status.load_errors.length > 0
                ? String(bridge_status.load_errors[0])
                : "n/a";
            const detail = available
                ? "bridge=ready"
                : ["bridge=unavailable", "candidate=", candidate, ", error=", first_error].join("");
            throw new Error(["[kwiver-only] ", origin, ": add_vertex_json failed (", detail, ")"].join(""));
        }

        const runtime_by_id = this.kwiver_runtime_cells_by_id();
        const runtime_record = UI.kwiver_runtime_cell_record(runtime_by_id?.get(added.id));
        if (!runtime_record || runtime_record.kind !== "vertex") {
            throw new Error("[kwiver-only] " + origin + ": runtime vertex snapshot invalid");
        }

        const vertex = new Vertex(
            this,
            runtime_record.label,
            runtime_record.position,
            runtime_record.label_colour,
            runtime_record.runtime_id,
        );
        return vertex;
    }

    kwiver_create_edge(
        source,
        target,
        label = "",
        options = {},
        label_colour = Colour.black(),
        origin = "ui.create.edge",
    ) {
        const { level } = connectionPreview(this, { source, target, reconnect: null, loop: false });
        const normalized_options = Edge.default_options({ level, ...options });

        const added = this.kwiver_add_edge_runtime(
            source,
            target,
            label,
            normalized_options,
            label_colour,
            origin,
        );
        if (added === null) {
            throw new Error("[kwiver-only] " + origin + ": add_edge_json failed");
        }

        const runtime_after_by_id = this.kwiver_runtime_cells_by_id();
        const runtime_edge = runtime_after_by_id?.get(added.id);
        const runtime_record = UI.kwiver_runtime_cell_record(
            runtime_edge,
            this.kwiver_js_cells_by_id(),
        );
        if (
            !runtime_record
            || runtime_record.kind !== "edge"
            || !runtime_record.source
            || !runtime_record.target
        ) {
            throw new Error("[kwiver-only] " + origin + ": runtime edge snapshot invalid");
        }

        const edge = new Edge(
            this,
            runtime_record.label,
            runtime_record.source,
            runtime_record.target,
            runtime_record.options,
            runtime_record.label_colour,
            runtime_record.runtime_id,
        );
        UI.kwiver_apply_runtime_cell_snapshot(
            this,
            edge,
            runtime_edge,
            origin,
            true,
            false,
            false,
        );
        return edge;
    }

    kwiver_history_flush(when, origin = "ui.history.flush") {
        const envelope = kwiver_bridge_flush_json(when, origin);
        return envelope !== null && envelope.ok === true;
    }

    kwiver_history_connect(action, to) {
        if (!action || !action.edge) {
            return null;
        }
        if (!this.kwiver_ensure_cell_ids()) {
            return null;
        }

        const edge_id = this.kwiver_cell_id(action.edge);
        if (!Number.isInteger(edge_id)) {
            return null;
        }

        const runtime_by_id = this.kwiver_runtime_cells_by_id();
        const js_by_id = this.kwiver_js_cells_by_id();
        if (runtime_by_id === null) {
            return null;
        }
        const source_cell = action.end === "source"
            ? action[to]
            : this.kwiver_runtime_edge_endpoint_cell(
                action.edge,
                "source",
                runtime_by_id,
                js_by_id,
            );
        const target_cell = action.end === "target"
            ? action[to]
            : this.kwiver_runtime_edge_endpoint_cell(
                action.edge,
                "target",
                runtime_by_id,
                js_by_id,
            );
        const source_id = this.kwiver_cell_id(source_cell);
        const target_id = this.kwiver_cell_id(target_cell);
        if (!Number.isInteger(source_id) || !Number.isInteger(target_id)) {
            return null;
        }

        return kwiver_bridge_reconnect_edge_json(
            edge_id,
            source_id,
            target_id,
            "ui.history.connect",
        );
    }

    kwiver_apply_connect_action(action, to = "to", context = "ui.connect", render = true) {
        const connect_envelope = this.kwiver_history_connect(action, to);
        if (connect_envelope === null) {
            throw new Error("[kwiver-only] " + context + ": reconnect dispatch failed");
        }
        if (!Number.isInteger(action.edge?.kwiver_id)) {
            throw new Error("[kwiver-only] " + context + ": edge missing kwiver id");
        }

        const runtime_by_id = this.kwiver_runtime_cells_by_id();
        if (runtime_by_id === null) {
            throw new Error("[kwiver-only] " + context + ": runtime snapshot unavailable");
        }
        const runtime_edge = runtime_by_id.get(action.edge.kwiver_id);
        if (!runtime_edge || runtime_edge.kind !== "edge") {
            throw new Error("[kwiver-only] " + context + ": runtime edge snapshot invalid");
        }

        UI.kwiver_apply_runtime_cell_snapshot(
            this,
            action.edge,
            runtime_edge,
            context,
            false,
            true,
            false,
        );
        if (render) {
            const dependencies_to_render = this.kwiver_require_runtime_transitive_dependency_cells(
                [action.edge],
                false,
                context + ".dependencies",
            );
            for (const cell of dependencies_to_render) {
                cell.render(this);
            }
            this.panel.update(this);
        }
        if (!this.kwiver_apply_runtime_selection_from_envelope(connect_envelope)) {
            throw new Error("[kwiver-only] " + context + ": selection sync failed");
        }
        return connect_envelope;
    }

    copy_selection_with_kwiver() {
        const selected_ids = this.kwiver_require_selected_ids("ui.clipboard.copy");
        const exported = kwiver_bridge_export_selection(true, "ui.clipboard.copy", selected_ids);
        if (typeof exported !== "string" || exported === "") {
            throw new Error("[kwiver-only] ui.clipboard.copy: export_selection failed");
        }
        this.clipboard = exported;
    }

    paste_selection_with_kwiver() {
        const pasted = kwiver_bridge_paste_selection_json(
            this.clipboard,
            this.focus_position.x,
            this.focus_position.y,
            1,
            "ui.clipboard.paste",
        );
        if (!pasted) {
            throw new Error("[kwiver-only] ui.clipboard.paste: dispatch failed");
        }

        const imported_ids = Array.isArray(pasted.result?.imported_ids)
            ? pasted.result.imported_ids
            : null;
        const runtime_cells_after_paste = kwiver_bridge_cell_records_for_ids(
            imported_ids,
            "ui.clipboard.paste.cell_records",
        );
        const cells = this.kwiver_import_runtime_cells(
            runtime_cells_after_paste,
            "ui.clipboard.paste",
            false,
        );
        this.history.add(this, [{ kind: "create", cells }]);
    }

    /// Clear the current diagram. This also clears the history.
    clear_quiver(origin = "ui.clear_quiver") {
        const reset_envelope = kwiver_bridge_reset(origin);
        if (!reset_envelope || reset_envelope.ok !== true) {
            throw new Error("[kwiver-only] ui.clear_quiver: runtime reset failed");
        }

        // Clear the existing quiver.
        for (const cell of this.view_all_cells()) {
            cell.element.remove();
        }
        this.bridge_quiver = new Quiver();
        this.view_registry = new ViewRegistry();
        this.connect_preview = new ConnectPreview(this);

        // Reset data regarding existing vertices.
        this.reset_grid_sizes();
        this.selection = new Set();
        this.positions = new Map();
        this.update_grid();

        // Clear the undo/redo history.
        this.history = new History();

        // Update UI elements.
        this.panel.update(this);
        this.toolbar.update(this);
        // Reset the focus point.
        this.focus_point.class_list.remove("focused", "smooth");

        // While the following does work without a delay, it currently experiences some stutters.
        // Using a delay makes the transition much smoother.
        delay(() => {
            this.panel.hide(this);
            this.panel.label_input.parent.class_list.add("hidden");
            this.colour_picker.close();
        });
    }

    /// Reset most of the UI. We don't bother resetting current zoom, etc.: just enough to make
    /// changing the URL history work properly.
    reset() {
        // Reset the mode.
        this.switch_mode(UIMode.default);

        // Clear the quiver and update associated UI elements.
        this.clear_quiver("ui.reset");
        this.load_macros_from_url("");

        // Update UI elements.
        this.panel.dismiss_port_pane(this);
    }

    set_renderer(name, persist = false) {
        this.settings.set_renderer(name, persist);
        const renderer = this.settings.renderer.name;
        this.element.query_selector('select[name="renderer"]').element.value = renderer;
        if (renderer === "typst") load_typst(this);
    }

    apply_share_settings({ renderer, macro_text, macro_url }) {
        if (renderer != null) this.set_renderer(renderer);
        if (macro_text != null) this.load_inline_macros(macro_text);
        else if (macro_url) this.load_macros_from_url(macro_url);
    }

    definitions() {
        return { colours: this.colours };
    }

    /// Returns options that are not saved persistently in `settings`, but are used to modify
    /// export output.
    options() {
        return {
            macro_url: this.macro_url,
            macro_text: this.macro_text,
            dimensions: this.diagram_size(),
            sep: this.panel.sep,
            scale: this.panel.port?.embed_scale?.element.valueAsNumber ?? 0,
        };
    }

    initialise() {
        this.element.class_list.add("ui");
        this.switch_mode(UIMode.default);

        // Set the grid background.
        this.initialise_grid(this.element);

        // Set up the element containing all the cells.
        this.container = new DOM.Div({ class: "container" }).add_to(this.element);
        this.canvas = new DOM.Div({ class: "canvas" }).add_to(this.container);

        // Set up the panel for viewing and editing cell data.
        this.panel.initialise(this);
        this.element.add(this.panel.element);
        this.colour_picker.initialise(this);
        this.element.add(this.colour_picker.element);
        this.panel.update_position();
        this.element.add(this.panel.global);

        // The label colour picker.
        const shortcut = { key: "Y" };
        const action = () => {
            this.colour_picker.open_or_close(this, ColourPicker.TARGET.Label);
            this.colour_picker.set_colour(this, this.panel.label_colour);
        };
        const colour_indicator = new DOM.Div({ class: "colour-indicator" })
            .listen("click", action);
        this.shortcuts.add([shortcut], (event) => {
            if (!colour_indicator.class_list.contains("disabled")) {
                action(event);
            }
        });
        this.element.add(
            new DOM.Div({ class: "label-input-container hidden" })
                .add(new DOM.Div({ class: "input-mode" }))
                .add(this.panel.label_input)
                .add(colour_indicator)
                .listen(pointer_event("down"), (event) => event.stopPropagation())
        );
        delay(() => {
            this.panel.label_input.parent.add(
                new DOM.Element("kbd", { class: "hint input" })
                    .add(Shortcuts.name([{ key: "Enter" }]))
            );
            this.panel.label_input.parent.add(
                new DOM.Element("kbd", { class: "hint colour" }).add(Shortcuts.name([shortcut]))
            );
        });

        // Prevent the label input being dismissed when clicked on in command mode, when no cells
        // are selected.
        this.panel.label_input.parent.listen(pointer_event("up"), (event) => {
            if (this.in_mode(UIMode.Command)
                && event.button === 0 && event.pointerType !== "touch"
            ) {
                event.stopPropagation();
            }
        });

        // Set up the toolbar.
        this.toolbar.initialise(this);
        this.element.add(this.toolbar.element);

        // Set up the keyboard shortcuts, and about, panes.
        const panes = [];

        // Set up the keyboard shortcuts pane.
        // For now, we simply keep this in sync with the various keyboard shortcuts manually.
        panes.push(new DOM.Div({ id: "keyboard-shortcuts-pane", class: "pane hidden" })
            .add(
                new DOM.Element("h1")
                    .add("Keyboard shortcuts")
                    .add(Shortcuts.element(
                        new DOM.Element("span", { class: "right" }),
                        [{ key: "/", modifier: true }],
                    ))
            )
            .add(new DOM.Element("p")
                .add("For a guide on using keyboard shortcuts in ")
                .add(new DOM.Element("b").add("quiver"))
                .add(" see ")
                .add(new DOM.Link(
                    "https://github.com/varkor/quiver/blob/master/tutorial.md",
                    "the tutorial"
                ))
                .add(".")
            )
            .add(new DOM.Element("h2").add("General"))
            .add(new DOM.Table([
                ["Dismiss errors, and panels;\nCancel modification or movement;\n"
                    + "Hide focus point;\nDeselect, and dequeue cells", (td) =>
                        Shortcuts.element(td, [{ key: "Escape" }])],
                ["Import from LaTeX", (td) => Shortcuts.element(td, [{ key: "I", modifier: true }])],
                [
                    "Export to LaTeX or Typst",
                    (td) => Shortcuts.element(td, [{ key: "E", modifier: true }])
                ]
            ]))
            .add(new DOM.Element("h2").add("Navigation"))
            .add(new DOM.Table([
                ["Pan view", "Scroll"],
                // Technically "pointer panning", but "mouse panning" is likely less confusing
                // overall for users.
                ["Enable mouse panning", (td) => Shortcuts.element(td, [
                    { key: "Control" }, { key: "Alt" }
                ])],
                ["Enable touch panning", "Long press"],
                ["Enable mouse zooming", (td) => Shortcuts.element(td, [
                    { key: "Shift" }
                ])],
                ["Move focus point", (td) => Shortcuts.element(td, [
                    { key: "ArrowLeft" },
                    { key: "ArrowUp" },
                    { key: "ArrowDown" },
                    { key: "ArrowRight" },
                ])],
                ["Select next queued cell", (td) => Shortcuts.element(td, [{ key: "Tab" }])],
                ["Select previous queued cell", (td) => Shortcuts.element(td, [
                    { key: "Tab", shift: true }
                ])],
                ["Select / deselect object", (td) => Shortcuts.element(td, [{ key: "S" }])],
                ["Select cells", (td) => Shortcuts.element(td, [{ key: ";" }])],
                ["Toggle cell selection", (td) => Shortcuts.element(td, [
                    { key: "'" }
                ])],
            ]))
            .add(new DOM.Element("h2").add("Modification"))
            .add(new DOM.Table([
                ["Focus / defocus label input", (td) => Shortcuts.element(td, [{ key: "Enter" }])],
                ["Create object, and connect to selection", (td) => Shortcuts.element(td, [
                    { key: " " }
                ])],
                ["Move selected objects", (td) => Shortcuts.element(td, [{ key: "B" }])],
                ["Change source", (td) => Shortcuts.element(td, [{ key: "," }])],
                ["Change target", (td) => Shortcuts.element(td, [{ key: "." }])],
                ["Create arrows from selection", (td) => Shortcuts.element(td, [{ key: "/" }])],
                ["Copy", (td) => Shortcuts.element(td, [{ key: "C", modifier: true }])],
                ["Cut", (td) => Shortcuts.element(td, [{ key: "X", modifier: true }])],
                ["Paste", (td) => Shortcuts.element(td, [{ key: "V", modifier: true }])],
            ]))
            .add(new DOM.Element("h2").add("Styling"))
            .add(new DOM.Table([
                ["Reverse arrows", (td) => Shortcuts.element(td, [{ key: "R" }])],
                ["Flip arrows", (td) => Shortcuts.element(td, [{ key: "E" }])],
                ["Flip labels", (td) => Shortcuts.element(td, [{ key: "F" }])],
                ["Left-align labels", (td) => Shortcuts.element(td, [{ key: "V" }])],
                ["Centre-align labels", (td) => Shortcuts.element(td, [{ key: "C" }])],
                ["Over-align labels", (td) => Shortcuts.element(td, [{ key: "X" }])],
                ["Modify label position", (td) => Shortcuts.element(td, [{ key: "I" }])],
                ["Modify offset", (td) => Shortcuts.element(td, [{ key: "O" }])],
                ["Modify curve", (td) => Shortcuts.element(td, [{ key: "K" }])],
                ["Modify radius", (td) => Shortcuts.element(td, [{ key: "N" }])],
                ["Modify length", (td) => {
                    Shortcuts.element(td, [{ key: "L" }]);
                    td.add(" (hold ");
                    // The `span` here is to avoid a CSS `margin-left` rule.
                    Shortcuts.element(td.add(new DOM.Element("span")), [{ key: "Shift" }]);
                    td.add(" to shorten symmetrically)");
                }],
                ["Modify level", (td) => Shortcuts.element(td, [{ key: "M" }])],
                ["Modify style", (td) => Shortcuts.element(td, [{ key: "D" }])],
                ["Display as arrow", (td) => Shortcuts.element(td, [{ key: "A" }])],
                ["Display as adjunction", (td) => Shortcuts.element(td, [{ key: "J" }])],
                ["Display as pullback/pushout", (td) => {
                    Shortcuts.element(td, [{ key: "P" }]);
                    td.add(" (press again to switch corner style)");
                }],
                ["Modify label colour", (td) => Shortcuts.element(td, [{ key: "Y" }])],
                ["Modify arrow colour", (td) => Shortcuts.element(td, [{ key: "U" }])]
            ]))
            .add(new DOM.Element("h2").add("Toolbar"))
            .add(new DOM.Table([
                ["Save diagram in URL", (td) => Shortcuts.element(td, [
                    { key: "S", modifier: true }
                ])],
                ["Undo", (td) => Shortcuts.element(td, [{ key: "Z", modifier: true }])],
                ["Redo", (td) => Shortcuts.element(td, [
                    { key: "Z", modifier: true, shift: true }
                ])],
                ["Select all", (td) => Shortcuts.element(td, [{ key: "A", modifier: true }])],
                ["Select connected components", (td) => {
                    return Shortcuts.element(td, [{ key: "C", modifier: true, shift: true }]);
                }],
                ["Deselect all", (td) => Shortcuts.element(td, [
                    { key: "A", modifier: true, shift: true }
                ])],
                ["Delete", (td) => Shortcuts.element(td, [
                    { key: "Backspace" }, { key: "Delete" }
                ])],
                ["Centre view", (td) => Shortcuts.element(td, [{ key: "G" }])],
                ["Zoom out", (td) => Shortcuts.element(td, [{ key: "-", modifier: true }])],
                ["Zoom in", (td) => Shortcuts.element(td, [{ key: "=", modifier: true }])],
                ["Toggle grid", (td) => Shortcuts.element(td, [{ key: "H" }])],
                ["Toggle hints", (td) => Shortcuts.element(td, [{
                    key: "H", modifier: true, shift: true
                }])]
            ]))
            .add(new DOM.Element("h2").add("Export"))
            .add(new DOM.Table([
                ["Toggle diagram centring", (td) => Shortcuts.element(td, [{ key: "C" }])],
                ["Toggle ampersand replacement", (td) => Shortcuts.element(td, [{ key: "A" }])],
                ["Toggle cramped spacing", (td) => Shortcuts.element(td, [{ key: "R" }])],
                ["Toggle standalone", (td) => Shortcuts.element(td, [{ key: "S" }])],
                ["Toggle fixed size", (td) => Shortcuts.element(td, [{ key: "F" }])],
            ])));

        // Set up the "About" pane.
        panes.push(new DOM.Div({ id: "about-pane", class: "pane hidden" })
            .add(new DOM.Element("h1").add("About"))
            .add(new DOM.Element("p").add(new DOM.Element("b").add("quiver")).add(
                " is a modern, graphical editor for commutative and pasting " +
                "diagrams, capable of rendering high-quality diagrams for screen viewing, and " +
                "exporting to LaTeX via "
            ).add(new DOM.Code("tikz-cd"))
            .add(" and Typst via ")
            .add(new DOM.Code("fletcher"))
            .add("."))
            .add(new DOM.Element("p")
                .add("Creating and modifying diagrams with ")
                .add(new DOM.Element("b").add("quiver"))
                .add(
                    " is orders of magnitude faster than writing the equivalent LaTeX or Typst " +
                    "by hand and, with a little experience, competes with pen-and-paper."
                )
                .add(" To learn how to use ")
                .add(new DOM.Element("b").add("quiver"))
                .add(" efficiently, see ")
                .add(new DOM.Link(
                    "https://github.com/varkor/quiver/blob/master/tutorial.md",
                    "the tutorial"
                ))
                .add(".")
            )
            .add(new DOM.Element("p")
                .add("The editor is open source and may be found ")
                .add(new DOM.Link("https://github.com/varkor/quiver", "on GitHub", true))
                .add(
                    ". If you would like to request a feature, or want to report an issue, you can "
                ).add(new DOM.Link("https://github.com/varkor/quiver/issues", "do so here", true))
                .add(".")
            )
            .add(new DOM.Element("p").add("You can follow ")
                .add(new DOM.Element("b").add("quiver")).add(" on ")
                .add(new DOM.Link("https://mathstodon.xyz/@quiver", "Mastodon", true))
                .add(" or ")
                .add(new DOM.Link("https://twitter.com/q_uiver_app", "Twitter", true))
                .add(" for updates on new features.")
            )
            .add(new DOM.Element("h2").add("Thanks to"))
            .add(new DOM.List(false, [
                new DOM.Element("li").add(
                    new DOM.Link("https://www.cl.cam.ac.uk/~scs62/", "S. C. Steenkamp", true)
                ).add(", for helpful discussions regarding the aesthetic rendering of arrows."),
                new DOM.Element("li").add(
                    new DOM.Link(
                        "https://tex.stackexchange.com/users/138900/andr%c3%a9c",
                        "AndréC",
                        true,
                    )
                ).add(", for the custom TikZ style for curves of a fixed height."),
                new DOM.Element("li").add(
                    new DOM.Link(
                        "https://tex.stackexchange.com/users/86/andrew-stacey",
                        "Andrew Stacey",
                        true,
                    )
                ).add(", for the custom TikZ style for shortened curves."),
                new DOM.Element("li").add(
                    new DOM.Link("https://github.com/tjbcg", "Théophile Cailliau", true)
                ).add(", for implementing Typst support."),
                new DOM.Element("li").add(
                    new DOM.Link("https://github.com/doctorn", "Nathan Corbyn", true)
                ).add(", for adding the ability to export embeddable diagrams to HTML."),
                new DOM.Element("li").add(
                    new DOM.Link("https://github.com/paolobrasolin", "Paolo Brasolin", true)
                ).add(", for adding offline support."),
                new DOM.Element("li").add(
                    new DOM.Link("https://github.com/davidson16807", "Carl Davidson", true)
                ).add(", for discussing and prototyping loop rendering."),
                new DOM.Element("li").add(
                    "Everyone who has improved "
                ).add(new DOM.Element("b").add("quiver"))
                .add(" by submitting pull requests, reporting issues or suggesting improvements.")
            ]))
            .add(new DOM.Element("footer")
                .add("Created by ")
                .add(new DOM.Link("https://github.com/varkor", "varkor", true))
                .add(".")
            )
        );

        // The version of quiver last used by the user. If they have not used quiver before, this
        // will be `null`. If it's `null`, we display the welcome pane. If it's non-null, but
        // doesn't match the current version of quiver, we may display the new features of the
        // current version of quiver. Otherwise, we do nothing.
        const version_previous_use = window.localStorage.getItem("version-previous-use");

        if (version_previous_use) {
            // If the user has used quiver before, update the previous use version.
            // Otherwise, we display a welcome message below, and only update it once the user has
            // acknowledged it.
            window.localStorage.setItem("version-previous-use", CONSTANTS.VERSION);
        }

        // Set up the welcome pane.
        const welcome_pane = new DOM.Div({
            id: "welcome-pane",
            // We only display the welcome pane the first time the user visits quiver.
            class: "pane" + (version_previous_use ? " hidden" : "")
        }).add(new DOM.Element("h1").add("Welcome"))
            .add(new DOM.Element("p").add(new DOM.Element("b").add("quiver")).add(
                    " is a modern, graphical editor for commutative and pasting " +
                    "diagrams, capable of rendering high-quality diagrams for screen viewing, " +
                    "and exporting to LaTeX via "
                ).add(new DOM.Code("tikz-cd"))
                .add(" and Typst via ")
                .add(new DOM.Code("fletcher"))
                .add(".")
            ).add(new DOM.Element("p").add(new DOM.Element("b").add("quiver")).add(
                " is intended to be intuitive to use and easy to pick up. Here are a few tips to " +
                "help you get started:"
            ))
            .add(new DOM.List(false, [
                "Click and drag to create new arrows: the source and target objects will be " +
                "created automatically.",
                "Double-click to create a new object.",
                "Edit labels with the input bar at the bottom of the screen.",
                "Click and drag the empty space around a object to move it around.",
                "Hold Shift (⇧) to select multiple cells to edit them simultaneously."
            ]))
            .add(new DOM.Element("p")
                .add("For a detailed guide to using ")
                .add(new DOM.Element("b").add("quiver"))
                .add(", see ")
                .add(new DOM.Link(
                    "https://github.com/varkor/quiver/blob/master/tutorial.md",
                    "the tutorial"
                ))
                .add(".")
            );
        panes.push(welcome_pane);

        const load_macro_url = async (url) => {
            if (await this.load_macros_from_url(url, { manual: true })) this.autosave_diagram();
        };
        const macro_url_input = new DOM.Element("input", {
            type: "text",
            placeholder: "Paste URL here",
        }).listen("input", (event, input) => {
            if (event.inputType === "insertFromPaste" || input.value === "") {
                load_macro_url(input.value);
            }
        });
        const macros_input = new DOM.Element("textarea", { spellcheck: "false" })
            .listen("input", (_, input) => {
                this.load_inline_macros(input.value);
                this.autosave_diagram();
            });

        this.macros_pane = new DOM.Div({ class: "pane hidden" })
            .add(new DOM.Element("h1").add("Custom macros"))
            .add(new DOM.Element("p").add("Paste a URL below to load custom macros and colours:"))
            .add(macro_url_input)
            .add(new DOM.Element("p").add("Or input them below (one definition per line):"))
            .add(macros_input)
            .add(new DOM.Element("p")
                .add("See the ")
                .add(new DOM.Link(
                    "https://github.com/varkor/quiver/blob/master/tutorial.md#importing-macros-and-colours",
                    "documentation",
                    true,
                ))
                .add(" for more information.")
            ).listen("keydown", (event) => {
                const in_url = event.target === macro_url_input.element;
                if (event.key === "Enter") {
                    event.stopPropagation();
                    if (in_url) {
                        load_macro_url(event.target.value);
                        event.target.blur();
                    }
                } else if (event.key === "Tab") {
                    event.preventDefault();
                    event.stopPropagation();
                    (in_url ? macros_input : macro_url_input).element.focus();
                }
            });
        panes.push(this.macros_pane);

        new DOM.Element("button").add("Get started").listen("click", () => {
            // There are technically other ways to dismiss the welcome pane (e.g. opening the
            // keyboard shortcuts pane without clicking this button). We choose not to set the
            // `version-previous-use` variable in these edge cases: the user may have dismissed the
            // welcome pane accidentally, in which case refreshing the page will be enough to get
            // the pane back.
            window.localStorage.setItem("version-previous-use", CONSTANTS.VERSION);
            welcome_pane.class_list.add("hidden");
        }).add_to(welcome_pane);

        for (const pane of panes) {
            this.element.add(pane);

            // Prevent propagation of pointer events when interacting with the pane.
            pane.listen(pointer_event("down"), (event) => {
                if (event.button === 0) {
                    event.stopImmediatePropagation();
                }
            });

            // Prevent propagation of scrolling when the cursor is over the pane.
            // This allows the user to scroll the pane when not all the content fits.
            pane.listen("wheel", (event) => {
                event.stopImmediatePropagation();
            }, { passive: true });
        }

        // Add the version information underneath the logo.
        this.element.add(new DOM.Element(
            "span",
            { class: "version hidden" }
        ).add(`Version ${CONSTANTS.VERSION}`));

        // Add the focus point for new nodes.
        this.focus_point = new DOM.Div({ class: "focus-point focused smooth" })
            .add(new DOM.Div({ class: "tooltip" }))
            .add_to(this.canvas);
        this.update_focus_tooltip();
        this.toolbar.update(this);

        // Handle panning via scrolling.
        window.addEventListener("wheel", (event) => {
            // We don't want to scroll anything at all in embedded mode.
            if (this.in_mode(UIMode.Embedded)) {
                return;
            }

            // We don't want to scroll the page while using the mouse wheel.
            event.preventDefault();

            // Hide the focus point if it is visible.
            this.focus_point.class_list.remove("revealed", "pending", "active");

            // If the user is holding shift, then we zoom, otherwise we pan.
            if (event.shiftKey) {
                this.pan_to(this.view, clamp(
                    CONSTANTS.MIN_ZOOM,
                    this.scale - event.deltaY / 100,
                    CONSTANTS.MAX_ZOOM,
                ));
                this.toolbar.update(this);
            } else {
                this.pan_view(new Offset(
                    event.deltaX * 2 ** -this.scale,
                    event.deltaY * 2 ** -this.scale,
                ));
            }
        }, { passive: false });

        // The canvas is only as big as the window, so we need to resize it when the window resizes.
        window.addEventListener("resize", () => {
            // Adjust the grid so that it aligns with the content.
            this.update_grid();

            // Centre the panel.
            this.panel.update_position();
        });

        // Add a move to the history.
        const commit_move_event = () => {
            if (!this.mode.previous.sub(this.mode.origin).is_zero()) {
                // We only want to commit the move event if it actually moved things. The preview
                // now lives in pointer-move preview state, and the committed move still replays
                // through runtime so the final JS state is snapped back to canonical runtime
                // positions.
                this.history.add(this, [{
                    kind: "move",
                    displacements: Array.from(this.mode.selection).map((vertex) => ({
                        vertex,
                        from: vertex.position,
                        to: this.mode.preview_position(vertex),
                    })),
                }], true);
            }
        };

        document.addEventListener(pointer_event("move"), (event) => {
            if (this.in_mode(UIMode.Pan)) {
                if (this.mode.key !== null) {
                    // If we're panning, but no longer holding the requisite key, stop.
                    // This can happen if we release the key when the document is not focused.
                    if (!{ Control: event.ctrlKey, Alt: event.altKey }[this.mode.key]) {
                        this.switch_mode(UIMode.default);
                    }
                }
            }
        });

        // We don't want long presses to trigger the context menu on touchscreens. However, we
        // can't distinguish between context menus triggered by touchscreens versus, say,
        // right-clicking. So we manually keep track of whether there are any touch events, and in
        // this case, disable the context menu.
        let is_touching = false;
        // We use long presses to trigger panning mode. We have to detect these manually (in
        // some implementations, long press is equivalent to `contextmenu`, but not all).
        let long_press_timer = null;

        const trigger_on_long_press = (event) => {
            // Long presses enable panning mode.
            this.cancel_creation();
            this.panel.hide_if_unselected(this);
            this.switch_mode(new UIMode.Pan(null));
            const touch = event.touches[0];
            this.mode.origin = this.offset_from_event(touch).sub(this.view);
        };

        document.addEventListener("touchstart", (event) => {
            is_touching = true;
            if (event.touches.length > 1) {
                // Multiple touches can cause strange behaviours, because they don't follow the
                // usual rules (e.g. two consecutive `pointerdown`s without an intervening
                // `pointerup`).
                if (this.in_mode(UIMode.Default)) {
                    this.cancel_creation();
                }
            } else if (long_press_timer === null) {
                long_press_timer = window.setTimeout(
                    () => trigger_on_long_press(event),
                    CONSTANTS.LONG_PRESS_DURATION,
                );
            }
        });

        // Prevent double-tap-to-zoom on iOS.
        document.addEventListener("dblclick", (event) => event.preventDefault());

        // If the touch position moves, we disable the long press. We use `touchmove` instead of
        // `pointermove`, because that has some leeway around minute changes in the position.
        document.addEventListener("touchmove", () => {
            if (!this.in_mode(UIMode.Pan) && long_press_timer !== null) {
                window.clearTimeout(long_press_timer);
                long_press_timer = null;
            }
        });

        // Disable the context menu on touchscreens. See the comment above `is_touching`.
        document.addEventListener("contextmenu", (event) => {
            if (is_touching) {
                // Don't trigger the context menu.
                event.preventDefault();
            }
        });

        // The touch events don't function like pointer events by default, so we manually trigger
        // pointer events from the touch events.

        // The element that is currently being touched.
        let touched_element = null;
        // We have to track touch enter and touch leave events manually, since this is not directly
        // available. One might imagine that the `touchmove` event would be ideal for this, but
        // this appears not to trigger for small movements, whereas `pointermove` does.
        document.addEventListener(pointer_event("move"), (event) => {
            if (event.pointerType === "touch") {
                const prev_touched_element = touched_element;
                touched_element = document.elementFromPoint(event.clientX, event.clientY);
                if (touched_element !== prev_touched_element) {
                    // Trigger a `pointerleave` event on the element we are no longer touching.
                    if (prev_touched_element !== null) {
                        // We don't trigger the event if the element that is now being touched is a
                        // child of the previous element.
                        const prev_element_contains_next = touched_element !== null
                            && prev_touched_element.contains(touched_element);
                            if (!prev_element_contains_next) {
                                prev_touched_element.dispatchEvent(
                                    new Event(pointer_event("leave"), { bubbles: true })
                                );
                            }
                    }
                    // Trigger a `pointerenter` event on the element we are now touching.
                    if (touched_element !== null) {
                        touched_element.dispatchEvent(
                            new Event(pointer_event("enter"), { bubbles: true })
                        );
                    }
                }
            }
        });

        // Manually track touch end events, which do not properly trigger `pointerup` events
        // automatically.
        document.addEventListener("touchend", (event) => {
            if (this.in_mode(UIMode.Pan)) {
                this.switch_mode(UIMode.default);
            } if (event.changedTouches.length === 1) {
                const touch = event.changedTouches[0];
                const touched_element = document.elementFromPoint(touch.clientX, touch.clientY);
                if (touched_element !== null) {
                    const pointer_ev = new Event(pointer_event("up"), { bubbles: true });
                    // We overwrite some properties that are necessary for `pointerup` listeners.
                    pointer_ev.button = 0;
                    pointer_ev.pageX = touch.pageX;
                    pointer_ev.pageY = touch.pageY;
                    touched_element.dispatchEvent(pointer_ev);
                }
            }
            is_touching = false;
            if (long_press_timer !== null) {
                window.clearTimeout(long_press_timer);
                long_press_timer = null;
            }
            touched_element = null;
        });

        document.addEventListener(pointer_event("up"), (event) => {
            if (event.button === 0) {
                if (event.pointerType !== "touch") {
                    if (this.in_mode(UIMode.Pan)) {
                        // We only want to pan when the pointer is held.
                        this.mode.origin = null;
                    } else if (this.in_mode(UIMode.PointerMove)) {
                        commit_move_event();
                        this.switch_mode(UIMode.default);
                    } else if (this.in_mode(UIMode.Connect)) {
                        // Stop trying to connect cells when the pointer is released outside
                        // the `<body>`.
                        if (this.mode.forged_vertex) {
                            this.history.add(this, [{
                                kind: "create",
                                cells: new Set([this.mode.source]),
                            }]);
                        }
                        this.switch_mode(UIMode.default);
                    } else if (this.in_mode(UIMode.Default)) {
                        // If we clicked down on an arrow, which revealed the side panel, then
                        // release the pointer without moving the cursor, we need to remove any
                        // pending state, so that we don't start creating a new edge when the user
                        // moves the pointer.
                        const pending = this.element.query_selector(".cell.pending");
                        if (pending !== null) {
                            pending.class_list.remove("pending");
                        }
                    }
                }
                this.panel.hide_if_unselected(this);
            }
        });

        this.reposition_focus_point(Position.zero());

        this.element.listen(pointer_event("down"), (event) => {
            if (event.button === 0) {
                // Usually, if `Alt` or `Control` have been held we will have already switched to
                // the Pan mode. However, if the window is not in focus, they will not have been
                // detected, so we switch modes on pointer click.
                if (this.in_mode(UIMode.Default)) {
                    if (event.altKey) {
                        this.switch_mode(new UIMode.Pan("Alt"));
                    } else if (event.ctrlKey) {
                        this.switch_mode(new UIMode.Pan("Control"));
                    } else {
                        this.dismiss_pane();

                        if (this.focus_point.class_list.contains("focused")) {
                            this.focus_point.class_list.remove("focused", "smooth");
                        }

                        // Reveal the focus point upon a click.
                        this.reposition_focus_point(this.position_from_event(event));
                        this.focus_point.class_list.add("revealed", "pending");
                    }
                }
                if (this.in_mode(UIMode.Pan)) {
                    // Hide the focus point if it is visible.
                    this.focus_point.class_list.remove("revealed");
                    // Record the position the pointer was pressed at, so we can pan relative
                    // to that location by dragging.
                    this.mode.origin = this.offset_from_event(event).sub(this.view);
                } else if (this.in_mode(UIMode.KeyMove)) {
                    this.switch_mode(UIMode.default);
                } else if (!this.in_mode(UIMode.Modal)) {
                    if (!event.shiftKey && !event.metaKey && !event.ctrlKey) {
                        // Deselect cells when the pointer is pressed (at least when the
                        // Shift/Command/Control keys are not held).
                        this.deselect();
                    } else {
                        // Otherwise, simply deselect the label input (it's unlikely the user
                        // wants to modify all the cell labels at once).
                        this.panel.label_input.element.blur();
                    }
                }
            }
        });

        // A helper function for creating a new vertex, as there are
        // several actions that can trigger the creation of a vertex.
        const create_vertex = (position) => {
            return this.kwiver_create_vertex(
                position,
                this.settings.renderer.default_label,
                Colour.black(),
                "ui.create.vertex",
            );
        };

        const create_vertex_at_focus_point = (event) => {
            this.focus_point.class_list.remove("revealed");
            // We want the new vertex to be the only selected cell, unless we've held
            // Shift/Command/Control when creating it.
            if (!event.shiftKey && !event.metaKey && !event.ctrlKey) {
                this.deselect();
            }
            const vertex = create_vertex(this.focus_position);
            this.select(vertex);
            return vertex;
        };

        // We expect `edges.length > 0`.
        const insert_codes_before = (vertex, ...edges) => {
            // When we create a target vertex and an edge simultaneously, the new vertex has to be
            // created first, because the edge needs a target. Therefore, the vertex will get a code
            // assigned before the edge. However, in practice, it feels more natural to cycle to the
            // edge before the vertex, because this aligns with the diagrammatic order. In these
            // situations, we manually insert the edge codes before the vertex code.
            const vertex_code = vertex.code;
            edges.push(vertex);
            for (let i = edges.length - 1; i > 0; --i) {
                edges[i].code = edges[i - 1].code;
            }
            edges[0].code = vertex_code;
            for (const cell of edges) {
                this.codes.set(cell.code, cell);
                const element = cell.element.query_selector("kbd");
                element.set_attributes({ "data-code": cell.code });
            }
        };

        // Clicking on the focus point reveals it, after which another click adds a new node.
        this.focus_point.listen(pointer_event("down"), (event) => {
            if (event.button === 0) {
                if (this.in_mode(UIMode.Default)) {
                    event.preventDefault();
                    this.dismiss_pane();
                    if (this.focus_point.class_list.contains("revealed")) {
                        // We only stop propagation in this branch, so that clicking once in an
                        // empty grid cell will deselect any selected cells, but clicking a second
                        // time to add a new vertex will not deselect the new, selected vertex we've
                        // just added. Note that it's not possible to select other cells in between
                        // the first and second click, because leaving the grid cell with the cursor
                        // (to select other cells) hides the focus point again.
                        event.stopPropagation();
                        const vertex = create_vertex_at_focus_point(event);
                        this.history.add(this, [{
                            kind: "create",
                            cells: new Set([vertex]),
                        }]);
                        // When the user is creating a vertex and adding it to the selection,
                        // it is unlikely they expect to edit all the labels simultaneously,
                        // so in this case we do not focus the input.
                        if (!event.shiftKey && !event.metaKey && !event.ctrlKey) {
                            this.panel.label_input.element.select();
                        }
                    }
                }
            }
        });

        // If we release the pointer while hovering over the focus point, there are two
        // possibilities. Either we haven't moved the pointer, in which case the focus point loses
        // its `"pending"` or `"active"` state; or we have, in which case we're mid-connection and
        // we need to create a new vertex and connect it. We add the event listener to the
        // container, rather than the focus point, so that we don't have to worry about the
        // focus point being exactly the same size as a grid cell (there is some padding for
        // aesthetic purposes) or the focus point being covered by other elements (like edge
        // endpoints).
        this.container.listen(pointer_event("up"), (event) => {
            if (event.button === 0 && event.pointerType !== "touch") {
                // Handle pointer releases without having moved the cursor from the initial cell.
                this.focus_point.class_list.remove("pending", "active");

                // We only want to create a connection if the focus point is visible. E.g. not
                // if we're hovering over a grid cell that contains a vertex, but not hovering over
                // the vertex itself (i.e. the whitespace around the vertex).
                if (this.focus_point.class_list.contains("revealed")) {
                    // When releasing the pointer over an empty grid cell, we want to create a new
                    // cell and connect it to the source.
                    if (this.in_mode(UIMode.Connect)) {
                        event.stopImmediatePropagation();
                        // We only want to forge vertices, not edges (and thus 1-cells).
                        if (this.mode.source.is_vertex()) {
                            // Usually this vertex will be immediately deselected, except when Shift
                            // is held, in which case we want to select the forged vertices *and*
                            // the new edge.
                            this.mode.target = create_vertex_at_focus_point(event);
                            const created = new Set([this.mode.target]);
                            const actions = [{
                                kind: "create",
                                cells: created,
                            }];

                            if (this.mode.forged_vertex) {
                                created.add(this.mode.source);
                            }

                            if (this.mode.reconnect === null) {
                                // If we're not reconnecting an existing edge, then we need
                                // to create a new one.
                                const edge = this.mode.connect(this, event);
                                created.add(edge);
                                insert_codes_before(this.mode.target, edge);
                            } else {
                                // Unless we're holding Shift/Command/Control (in which case we just
                                // add the new vertex to the selection) we want to focus and select
                                // the new vertex.
                                const { edge, end } = this.mode.reconnect;
                                if (!event.shiftKey && !event.metaKey && !event.ctrlKey) {
                                    this.panel.label_input.element.select();
                                }
                                const connect_action = this.kwiver_runtime_connect_action(
                                    edge,
                                    end,
                                    this.mode.target,
                                );
                                if (connect_action === null) {
                                    throw new Error("[kwiver-only] ui.pointer.connect: runtime reconnect action unavailable");
                                }
                                actions.push(connect_action);
                                this.mode.connect(this, event);
                            }

                            // If we've forged a source vertex, then we select the source, which
                            // allows us to tab sequentially through the source, morphism, and
                            // target.
                            if (this.mode.forged_vertex) {
                                if (!event.shiftKey && !event.metaKey && !event.ctrlKey) {
                                    this.deselect();
                                    this.select(this.mode.source);
                                    this.panel.hide_if_unselected(this);
                                    if (event.isTrusted) {
                                        // Don't focus the input on touchscreens, since this can be
                                        // offputting, as it often brings up a virtual keyboard.
                                        this.panel.focus_label_input();
                                    }
                                }
                            }

                            this.history.add(
                                this,
                                actions,
                                false,
                                this.selection_excluding(created),
                            );
                        }
                        this.panel.hide_if_unselected(this);
                        this.switch_mode(UIMode.default);
                    }
                }
            }
        });

        // If the cursor leaves the focus point and the pointer has *not*
        // been held, it gets hidden again. However, if the cursor leaves the
        // focus point whilst remaining held, then the focus point will
        // be `"active"` and we create a new vertex and immediately start
        // connecting it to something (possibly an empty grid cell, which will
        // create a new vertex and connect them both).
        this.focus_point.listen(pointer_event("leave"), (event) => {
            if (event.pointerType !== "touch") {
                this.focus_point.class_list.remove("pending");

                if (this.focus_point.class_list.contains("active")) {
                    // If the focus point is `"active"`, we're going to create
                    // a vertex and start connecting it.
                    this.focus_point.class_list.remove("active");
                    const vertex = create_vertex_at_focus_point(event);
                    this.switch_mode(new UIMode.Connect(this, vertex, true));
                    vertex.element.class_list.add("source");
                } else if (!this.in_mode(UIMode.Connect)) {
                    // If the cursor leaves the focus point and we're *not*
                    // connecting anything, then hide it.
                    this.focus_point.class_list.remove("revealed");
                }
            }
        });

        // Moving the focus point, panning, and rearranging cells.
        this.element.listen(pointer_event("move"), (event) => {
            if (this.in_mode(UIMode.Pan) && this.mode.origin !== null) {
                const new_offset = this.offset_from_event(event).sub(this.view);
                this.pan_view(this.mode.origin.sub(new_offset));
                this.mode.origin = new_offset;
            }

            // If we move the pointer (without releasing it) while the focus
            // point is revealed, it will transition from a `"pending"` state
            // to an `"active"` state. Moving the pointer off the focus
            // point in this state will create a new vertex and trigger the
            // connection mode.
            if (this.focus_point.class_list.contains("pending")) {
                this.focus_point.class_list.remove("pending");
                this.focus_point.class_list.add("active");
            }

            const position = this.position_from_event(event);

            // Moving cells around with the pointer.
            if (this.in_mode(UIMode.PointerMove)) {
                // Prevent dragging from selecting random elements.
                event.preventDefault();

                const new_position = (cell) => {
                    return this.mode.preview_position(cell).add(position).sub(this.mode.previous);
                };

                // We will only try to reposition if the new position is actually different
                // (rather than the cursor simply having moved within the same grid cell).
                // On top of this, we prevent vertices from being moved into grid cells that
                // are already occupied by vertices.
                const occupied = Array.from(this.mode.selection).some((cell) => {
                    return cell.is_vertex() && this.positions.has(`${new_position(cell)}`);
                });

                if (!position.eq(this.mode.previous) && !occupied) {
                    // We'll need to move all of the edges connected to the moved vertices,
                    // so we keep track of the root vertices in `moved.`
                    const moved = new Set();
                    // Move all the selected vertices.
                    for (const cell of this.mode.selection) {
                        if (cell.is_vertex()) {
                            this.mode.set_preview_position(this, cell, new_position(cell));
                            moved.add(cell);
                        }
                    }

                    // Update the column and row sizes in response to the new positions of the
                    // vertices.
                    if (!this.update_col_row_size(...Array.from(moved)
                        // Undo the transformation performed by `new_position`.
                        .map((vertex) => this.mode.preview_position(vertex).sub(position).add(this.mode.previous))
                    )) {
                        // If we haven't rerendered the entire canvas due to a resize, then
                        // rerender the dependencies to make sure we move all of the edges connected
                        // to cells that have moved.
                        const dependencies_to_render = this.kwiver_require_runtime_transitive_dependency_cells(
                            moved,
                            false,
                            "ui.pointer_move.dependencies",
                        );
                        for (const cell of dependencies_to_render) {
                            cell.render(this);
                        }
                    }

                    this.mode.previous = position;

                    // Update the panel, so that the interface is kept in sync (e.g. the
                    // rotation of the label alignment buttons).
                    this.panel.update(this);
                }
            }

            // If the user has currently clicked to place a vertex, or activated keyboard controls,
            // then don't reposition the focus point until the new vertex has been created:
            // otherwise we might move the focus point before the vertex has been created and
            // accidentally place the vertex in the new position of the focus point, rather than
            // the old one.
            if (!this.in_mode(UIMode.Connect) && (this.focus_point.class_list.contains("revealed")
                || this.focus_point.class_list.contains("focused"))
            ) {
                return;
            }

            // We permanently change the focus point position if we are dragging to connect an edge,
            // so that the focus point will be in the location we drag to.
            this.reposition_focus_point(position, this.in_mode(UIMode.Connect));

            // We want to reveal the focus point if and only if it is
            // not at the same position as an existing vertex (i.e. over an
            // empty grid cell).
            if (this.in_mode(UIMode.Connect)) {
                // Prevent dragging from selecting random elements.
                event.preventDefault();

                // We only permit the forgery of vertices, not edges.
                if (this.mode.source.is_vertex() && this.mode.target === null) {
                    this.focus_point.class_list
                        .toggle("revealed", !this.positions.has(`${position}`));
                }

                // Update the position of the cursor.
                const offset = this.offset_from_event(event);
                this.mode.update(this, offset);

                // Hide the side panel if the user is dragging an edge beneath it.
                const rect = this.panel.element.bounding_rect();
                const [x, y] = [
                    // We use `offsetLeft` and `offsetTop` instead of `rect.x` and `rect.y` because
                    // we don't want the calculated position to be affected by the transform.
                    event.pageX - this.panel.element.element.offsetLeft,
                    event.pageY - this.panel.element.element.offsetTop,
                ];
                // We don't check for `x < rect.width`, because there's such a small gap to the
                // right of the side panel, it doesn't make much sense to make it visible when the
                // pointer is in this gap.
                if (x >= 0 && y >= 0 && y < rect.height) {
                    this.panel.hide(this);
                } else if (this.mode.panel_visible) {
                    this.panel.element.class_list.remove("hidden");
                }
            }
        });

        // Add various keyboard shortcuts.

        this.shortcuts.add([{ key: "Enter", context: Shortcuts.SHORTCUT_PRIORITY.Always }], () => {
            if (!this.in_mode(UIMode.Modal)) {
                if (this.in_mode(UIMode.Command)) {
                    // Get the list of IDs to select.
                    const mode = this.mode.mode;

                    const codes = new Set(this.panel.label_input.element.value.split(" "));
                    if (mode === "Select") {
                        // Deselect all selected cells.
                        this.deselect();
                    }
                    let repositioned_focus_point = false;
                    let final_selection = null;
                    const actions = [];
                    for (const code of codes) {
                        const cell = this.codes.get(code);
                        if (cell !== undefined && this.view_contains_cell(cell)) {
                            switch (mode) {
                                case "Select":
                                case "Toggle":
                                    if (!this.selection.has(cell)) {
                                        this.select(cell);
                                    } else {
                                        this.deselect(cell);
                                    }
                                    // Focus on the first vertex that the user typed.
                                    if (!repositioned_focus_point && cell.is_vertex()) {
                                        this.reposition_focus_point(cell.position);
                                        repositioned_focus_point = true;
                                    }
                                    break;
                                case "Source":
                                case "Target":
                                    const end = mode.toLowerCase();
                                    const edges = Array.from(this.selection)
                                        .filter((cell) => cell.is_edge());
                                    const runtime_by_id = this.kwiver_runtime_cells_by_id();
                                    if (runtime_by_id === null) {
                                        throw new Error("[kwiver-only] ui.command.connect: runtime snapshot unavailable");
                                    }
                                    const js_by_id = this.kwiver_js_cells_by_id();
                                    for (const edge of edges) {
                                        const runtime_source = this.kwiver_runtime_edge_endpoint_cell(
                                            edge,
                                            "source",
                                            runtime_by_id,
                                            js_by_id,
                                        );
                                        const runtime_target = this.kwiver_runtime_edge_endpoint_cell(
                                            edge,
                                            "target",
                                            runtime_by_id,
                                            js_by_id,
                                        );
                                        if (!runtime_source || !runtime_target) {
                                            throw new Error("[kwiver-only] ui.command.connect: runtime edge endpoint unavailable");
                                        }
                                        const source = mode === "Source" ? cell : runtime_source;
                                        const target = mode === "Target" ? cell : runtime_target;
                                        const valid_connection = UIMode.Connect.valid_connection(
                                            this,
                                            { source: target, target: source }[end],
                                            { source, target }[end],
                                            { end, edge },
                                        );
                                        if (valid_connection) {
                                            const connect_action = this.kwiver_runtime_connect_action(
                                                edge,
                                                end,
                                                cell,
                                                runtime_by_id,
                                                js_by_id,
                                            );
                                            if (connect_action === null) {
                                                throw new Error("[kwiver-only] ui.command.connect: runtime reconnect action unavailable");
                                            }
                                            actions.push(connect_action);
                                            this.kwiver_apply_connect_action(
                                                connect_action,
                                                "to",
                                                "ui.command.connect",
                                            );
                                        }
                                    }
                                    break;
                                case "Create":
                                    const created = new Set();
                                    for (const source of this.selection) {
                                        const valid_connection = UIMode.Connect.valid_connection(
                                            this,
                                            source,
                                            cell,
                                        );
                                        if (valid_connection) {
                                            created.add(
                                                UIMode.Connect.create_edge(this, source, cell)
                                            );
                                        }
                                    }
                                    if (created.size > 0) {
                                        if (final_selection === null) {
                                            final_selection = new Set();
                                        }
                                        final_selection = new Set([...final_selection, ...created]);
                                        actions.push({
                                            kind: "create",
                                            cells: created,
                                        });
                                    }
                                    break;
                            }
                        }
                    }
                    if (final_selection !== null) {
                        this.deselect();
                        this.select(...final_selection);
                    }
                    if (actions.length > 0) {
                        this.history.add(this, actions);
                    }
                    this.switch_mode(UIMode.default);
                } else {
                    // Toggle the focus of the label input.
                    const input = this.panel.label_input.element;
                    if (document.activeElement !== input) {
                        if (this.selection.size === 0) {
                            // If no cells are selected, check whether there is one targeted by the
                            // keyboard: in this case, select it.
                            const cell_under_focus_point = this.cell_under_focus_point();
                            if (cell_under_focus_point !== null) {
                                this.select(cell_under_focus_point);
                            }
                        }
                        this.panel.defocus_inputs();
                        if (this.selection.size > 0) {
                            this.panel.focus_label_input();
                        }
                    } else {
                        // Pressing Enter "confirms" the currently selected queued cells.
                        this.panel.unqueue_selected(this);
                        input.blur();
                    }
                }
            }
        });

        this.shortcuts.add([
            // We will mostly ignore the Shift key, apart from selecting queued cells.
            { key: "Tab", shift: null, context: Shortcuts.SHORTCUT_PRIORITY.Always },
        ], (event) => {
            if (!this.in_mode(UIMode.Modal)) {
                if (this.in_mode(UIMode.Default)) {
                    this.panel.defocus_inputs();
                    this.cancel_creation();
                    this.focus_point.class_list.remove("focused", "smooth");

                    // If there are any cells in the queue, we may cycle through them using Tab. To
                    // cycle through the cells, we find the first cell in the queue after any
                    // selected cell (queued or not). Holding Shift cycles in reverse order.
                    const unselected = Array.from(
                        this.element.query_selector_all(".cell:not(.selected) kbd.queue")
                    );
                    if (unselected.length > 0) {
                        const sign = !event.shiftKey ? 1 : -1;
                        let select = this.codes.get((
                            sign > 0 ? unselected[0] : unselected[unselected.length - 1]
                        ).get_attribute("data-code"));

                        // Check there is a selected cell. If not, we will use the default `select`
                        // (i.e. the first or last queued cell).
                        if (this.element.query_selector(".cell.selected kbd") !== null) {
                            // Find the first selected cell.
                            const codes = Array.from(this.codes).filter(([, cell]) => {
                                // We currently do not flush the `codes`, so we need to make sure
                                // we're only considering cells that currently exist (and haven't
                                // been deleted).
                                return this.view_contains_cell(cell);
                            });
                            const selected_index = codes.findIndex(([, cell]) => {
                                return cell.element.class_list.contains("selected");
                            });
                            // Find the first queued cell after the selected cell.
                            for (
                                let i = selected_index + sign;
                                i !== selected_index;
                                i += sign
                            ) {
                                // When we reach the end (or the start when Shift is pressed), we
                                // cycle back to the beginning, so we eventually iterate through the
                                // entirety of `code` (which has been cyclically shifted).
                                if (i === codes.length) {
                                    i = 0;
                                }
                                if (i === -1) {
                                    i = codes.length - 1;
                                }
                                const [, cell] = codes[i];
                                if (!cell.element.class_list.contains("selected")
                                    && cell.element.query_selector("kbd.queue") !== null
                                ) {
                                    select = cell;
                                    break;
                                }
                            }
                        }

                        // Deselect all other cells.
                        this.deselect();
                        this.select(select);
                        // Update the panel.
                        this.panel.update(this);
                        this.panel.hide_if_unselected(this);
                        // Display the queue.
                        this.element.class_list.add("show-queue");
                        this.toolbar.element.query_selector('.action[data-name="Show queue"] .name')
                            .replace("Hide queue");
                        // Bring up the label input and select the text.
                        this.panel.focus_label_input();
                    } else if (document.activeElement === this.panel.label_input.element) {
                        // After emptying the queue, it is natural to press Tab again to conclude.
                        // In this case, we do not want to bring up the command interface. Thus,
                        // when the label input is focused, Tab instead defocuses everything.
                        this.deselect();
                        this.panel.update(this);
                        this.panel.hide_if_unselected(this);
                    } else if (this.element.query_selector("kbd.queue") !== null) {
                        // In this case, we have no other cells in the queue to switch to. We simply
                        // focus the label input if it is not focused, and otherwise do nothing.
                        this.panel.focus_label_input();
                    }
                } else {
                    this.switch_mode(UIMode.default);
                }
            }
        });

        this.shortcuts.add([
            { key: ",", context: Shortcuts.SHORTCUT_PRIORITY.Defer },
            { key: ".", context: Shortcuts.SHORTCUT_PRIORITY.Defer },
            { key: "/", context: Shortcuts.SHORTCUT_PRIORITY.Defer },
            { key: ";", context: Shortcuts.SHORTCUT_PRIORITY.Defer },
            { key: "'", context: Shortcuts.SHORTCUT_PRIORITY.Defer }
        ], (event) => {
            if (this.in_mode(UIMode.Default) || this.in_mode(UIMode.Command)) {
                if (
                    this.selection_contains_edge()
                        || this.selection.size > 0 && event.key === "/"
                        || event.key === ";"
                        || event.key === "'"
                ) {
                    const mode = {
                        ";": "Select",
                        "'": "Toggle",
                        ",": "Source",
                        ".": "Target",
                        "/": "Create",
                    }[event.key];
                    if (this.in_mode(UIMode.Default)) {
                        // We use `Defer` instead of `Conservative` so that we can switch modes by
                        // pressing the various command keys (when the input will be focused), but
                        // when we are in the default mode, we don't want to trigger command mode
                        // if we are editing any input.
                        if (!this.input_is_active()) {
                            this.panel.defocus_inputs();
                            // We won't actually be creating anything, but the focus point might be
                            // visible, in which case the following will hide it.
                            this.cancel_creation();
                            this.focus_point.class_list.remove("focused", "smooth");
                            this.switch_mode(new UIMode.Command(this, mode));
                        }
                    } else if (this.mode.mode !== mode) {
                        this.mode.switch_mode(this, mode);
                    } else {
                        this.switch_mode(UIMode.default);
                    }
                }
            }
        });

        this.shortcuts.add([
            { key: "Escape", shift: null, context: Shortcuts.SHORTCUT_PRIORITY.Always }
        ], () => {
            // In the following, we return if we perform any successful action. This means Escape
            // will do at most one thing, and the user may press Escape repeatedly if necessary.

            // If an error banner is visible, the first thing Escape will do is dismiss the banner.
            if (UI.dismiss_error()) {
                return;
            }

            // Close any open panes.
            if (this.panel.dismiss_port_pane(this) || this.dismiss_pane()) {
                return;
            }

            if (this.in_mode(UIMode.PointerMove) || this.in_mode(UIMode.KeyMove)) {
                this.switch_mode(UIMode.default);
                return;
            }

            if (this.cancel_creation()) {
                return;
            }

            // Defocus the label input. This works both in normal mode and in command mode.
            const input = this.input_is_active();
            if (input) {
                input.blur();
                return;
            }

            // Defocus any sliders.
            const focused_elements = this.panel.element.query_selector_all(".focused");
            if (focused_elements.length > 0) {
                this.panel.defocus_inputs();
                return;
            }

            // Close the colour picker.
            if (!this.colour_picker.element.class_list.contains("hidden")) {
                this.colour_picker.close();
                return;
            }

            // Defocus selected cells.
            if (this.element.query_selector(".cell.selected")) {
                this.deselect();
                this.panel.hide(this);
                this.panel.label_input.parent.class_list.add("hidden");
                this.colour_picker.close();
                return;
            }

            if (this.focus_point.class_list.contains("focused")) {
                this.focus_point.class_list.remove("focused", "smooth");
                this.toolbar.update(this);
                return;
            }

            // Unqueue queued cells.
            if (this.element.class_list.contains("show-queue")) {
                for (const element of this.element.query_selector_all("kbd.queue")) {
                    element.class_list.remove("queue");
                }
            }
        });

        // Holding Option or Control triggers panning mode (and releasing ends panning mode).
        this.shortcuts.add([
            { key: "Alt", context: Shortcuts.SHORTCUT_PRIORITY.Always },
            { key: "Control", context: Shortcuts.SHORTCUT_PRIORITY.Always },
        ], (event) => {
            if (this.in_mode(UIMode.Default)) {
                this.switch_mode(new UIMode.Pan(event.key));
            }
        }, null, (event) => {
            if (this.in_mode(UIMode.Pan) && this.mode.key === event.key) {
                this.switch_mode(UIMode.default);
            }
        });

        // "B" for "Bring".
        this.shortcuts.add([{ key: "B" }], () => {
            if (this.in_mode(UIMode.Default)) {
                let selection_contains_vertex = this.selection_contains_vertex();
                const cell_under_focus_point = this.cell_under_focus_point();
                if (!selection_contains_vertex && cell_under_focus_point !== null) {
                    this.select(cell_under_focus_point);
                    selection_contains_vertex = true;
                }
                if (selection_contains_vertex) {
                    this.switch_mode(new UIMode.KeyMove(this));
                }
            } else if (this.in_mode(UIMode.KeyMove)) {
                this.switch_mode(UIMode.default);
            }
        });

        // "S" for "Select".
        this.shortcuts.add([{ key: "S" }], () => {
            if (this.in_mode(UIMode.Default)) {
                if (this.focus_point.class_list.contains("focused")) {
                    const cell_under_focus_point = this.cell_under_focus_point();
                    if (cell_under_focus_point !== null) {
                        if (!this.selection.has(cell_under_focus_point)) {
                            this.select(cell_under_focus_point);
                        } else {
                            this.deselect(cell_under_focus_point);
                            this.panel.hide_if_unselected(this);
                        }
                    }
                }
            }
        });

        // Space bar.
        this.shortcuts.add([{ key: " ", shift: null, modifier: null }], (event) => {
            if (this.in_mode(UIMode.Default)) {
                if (this.focus_point.class_list.contains("focused")) {
                    const selected = Array.from(this.codes)
                        .filter(([, cell]) => cell.is_vertex() && this.selection.has(cell));
                    if (!this.positions.has(`${this.focus_position}`)) {
                        const target = create_vertex_at_focus_point(event);
                        // Connect any selected vertices to the target.
                        const edges = selected.map(([, source]) => {
                            return UIMode.Connect.create_edge(this, source, target);
                        });
                        insert_codes_before(target, ...edges);
                        const actions = [{
                            kind: "create",
                            cells: new Set([target, ...edges]),
                        }];
                        this.history.add(
                            this,
                            actions,
                        );
                    } else {
                        const target = this.positions.get(`${this.focus_position}`);
                        selected.forEach(([, source]) => {
                            // The `target` vertex already exists, so it may already be selected.
                            // In this case, we do not want to try to connect it to itself.
                            if (source !== target) {
                                const edge = UIMode.Connect.create_edge(this, source, target);
                                this.history.add(
                                    this,
                                    [{
                                        kind: "create",
                                        cells: new Set([edge]),
                                    }],
                                );
                            }
                        });
                        if (!event.shiftKey && !event.metaKey && !event.ctrlKey) {
                            this.deselect();
                        }
                        this.select(target);
                    }
                } else {
                    // Move the focus point back to where it was the last time it was moved using
                    // the keyboard (or the user clicked somewhere on the canvas).
                    this.reposition_focus_point(this.focus_position);
                    this.focus_point.class_list.remove("revealed", "pending", "active");
                    this.focus_point.class_list.add("focused");
                    this.toolbar.update(this);
                    delay(() => this.focus_point.class_list.add("smooth"));
                }
            }
        });

        // Use the arrow keys for moving vertices around, as well as changing slider values via the
        // keyboard.
        this.shortcuts.add([
            { key: "ArrowLeft", shift: null },
            { key: "ArrowDown", shift: null },
            { key: "ArrowRight", shift: null },
            { key: "ArrowUp", shift: null },
        ], (event) => {
            let delta = 0;
            if (event.key === "ArrowLeft") {
                --delta;
            }
            if (event.key === "ArrowRight") {
                ++delta;
            }
            if (this.panel.modify_sliders(delta)) {
                // If there were any focused sliders, don't move selected vertices.
                return;
            }

            let position_delta;
            switch (event.key) {
                case "ArrowLeft":
                    position_delta = new Position(-1, 0);
                    break;
                case "ArrowDown":
                    position_delta = new Position(0, 1);
                    break;
                case "ArrowRight":
                    position_delta = new Position(1, 0);
                    break;
                case "ArrowUp":
                    position_delta = new Position(0, -1);
                    break;
            }

            if (this.in_mode(UIMode.Default)) {
                // Reveal the focus point if it wasn't already visible.
                if (!this.focus_point.class_list.contains("focused")) {
                    this.focus_point.class_list.remove("revealed", "pending", "active");
                    this.focus_point.class_list.add("focused");
                    this.toolbar.update(this);
                    // We first reposition to the correct location, then add the delta after adding
                    // the `smooth` class (directly below), so that it animates to the new position.
                    this.reposition_focus_point(this.focus_position);
                    delay(() => {
                        this.focus_point.class_list.add("smooth");
                        this.reposition_focus_point(this.focus_position.add(position_delta));
                    });
                } else {
                    this.reposition_focus_point(this.focus_position.add(position_delta));
                }

                this.update_focus_tooltip();

                // Reposition the view if the focus point is not complete in-view.
                const offset = this.offset_from_position(this.focus_position);
                const width = this.cell_size(this.cell_width, this.focus_position.x);
                const height = this.cell_size(this.cell_height, this.focus_position.y);
                const view = new Dimensions(
                    document.body.offsetWidth / 2 ** this.scale,
                    document.body.offsetHeight / 2 ** this.scale,
                ).sub(Dimensions.diag(CONSTANTS.VIEW_PADDING * 2));
                const pan_axis = (start, size, centre, visible) => {
                    if (visible <= CONSTANTS.VIEW_PADDING) {
                        return start + size / 2 - centre;
                    }
                    return Math.min(start - (centre - visible / 2), 0)
                        + Math.max(start + size - (centre + visible / 2), 0);
                };
                const pan = new Offset(
                    pan_axis(offset.x, width, this.view.x, view.width),
                    pan_axis(offset.y, height, this.view.y, view.height),
                );

                const start = performance.now();
                const view_origin = new Offset(this.view.x, this.view.y);
                // We want to transition the view smoothly. We can animate the offset with CSS, but
                // the grid is drawn using a <canvas> and so must be updated manually.
                const partial_pan = () => {
                    requestAnimationFrame(() => {
                        // The panning animation lasts for 0.1 seconds.
                        const x
                            = Math.max(Math.min((performance.now() - start) / (1000 * 0.1), 1), 0);
                        // The definition of the `ease` transition duration in CSS, which is the
                        // default transition and the one we use.
                        const ease = new CubicBezier(
                            Point.zero(),
                            new Point(0.25, 0.1),
                            new Point(0.25, 1.0),
                            Point.diag(1),
                        );

                        // Do a binary search to find the value of `t` corresponding to the x
                        // co-ordinate `x`. The value of `p.y` thereat is the distance through the
                        // animation.
                        let p;
                        let [min, max] = [ease.point(0), ease.point(1)];

                        if (x === 0) {
                            p = min;
                        } else if (x === 1) {
                            p = max;
                        } else if (x > 0 && x < 1) {
                            const EPSILON = 0.01;
                            const BAIL_OUT = 128;
                            let i = 0;
                            while (true) {
                                p = ease.point((max.t + min.t) / 2);
                                if (p.x === x || max.t - min.t <= EPSILON || ++i >= BAIL_OUT) {
                                    break;
                                }
                                if (x > p.x) {
                                    min = p;
                                }
                                if (x < p.x) {
                                    max = p;
                                }
                            }
                        }

                        this.pan_to(view_origin.add(pan.mul(p.y)));
                        if (x < 1) {
                            partial_pan();
                        }
                    })
                };
                partial_pan();
            }

            if (this.in_mode(UIMode.KeyMove)) {
                // Move vertices around.
                const vertices = Array.from(this.selection).filter((cell) => cell.is_vertex());
                if (vertices.length > 0) {
                    // Find the first available space for all selected vertices, in the direction of
                    // the key press.
                    // We are guaranteed to eventually satisfy `all_new_positions_free`, because
                    // diagrams are finite.
                    for (let distance = 1;; ++distance) {
                        for (const vertex of vertices) {
                            this.positions.delete(`${vertex.position}`);
                        }
                        const all_new_positions_free = vertices.every((vertex) => {
                            return !this.positions.has(`${
                                vertex.position.add(position_delta.mul(distance))
                            }`);
                        });
                        for (const vertex of vertices) {
                            this.positions.set(`${vertex.position}`, vertex);
                        }
                        if (all_new_positions_free) {
                            this.history.add(this, [{
                                kind: "move",
                                displacements: vertices.map((vertex) => ({
                                    vertex,
                                    from: vertex.position,
                                    to: vertex.position.add(position_delta.mul(distance)),
                                })),
                            }], true);
                            break;
                        }
                    }
                }
            }
        });

        // Copying and pasting.
        this.shortcuts.add([
            { key: "C", modifier: true, context: Shortcuts.SHORTCUT_PRIORITY.Defer },
            { key: "X", modifier: true }
        ], () => {
            if (this.in_mode(UIMode.Default, UIMode.Pan) && !this.input_is_active()) {
                this.copy_selection_with_kwiver();
            }
        });

        this.shortcuts.add([{ key: "X", modifier: true }], () => {
            if (this.in_mode(UIMode.Default, UIMode.Pan) && !this.input_is_active()) {
                // This keyboard shortcut will first trigger the copy action.
                const delete_cells = this.kwiver_require_runtime_transitive_dependency_cells(
                    this.selection,
                    false,
                    "ui.shortcut.cut.delete_closure",
                );
                this.history.add(this, [{
                    kind: "delete",
                    cells: delete_cells,
                }], true);
                this.panel.update(this);
            }
        });

        this.shortcuts.add([{ key: "V", modifier: true }], () => {
            if (this.in_mode(UIMode.Default, UIMode.Pan) && !this.input_is_active()) {
                if (this.clipboard === "") {
                    return;
                }
                try {
                    this.paste_selection_with_kwiver();
                } catch (_) {
                    const centre_offset = this.cell_centre_at_position(this.focus_position);
                    const offset = this.offset_from_position(this.focus_position);
                    const paste_error = new DOM.Div({ class: "inline-error" }, {
                            left: `${offset.x + centre_offset.x}px`,
                            top: `${offset.y}px`,
                        })
                        .add("You can't paste here!")
                        .add_to(this.canvas);
                    delay(() => {
                        paste_error.class_list.add("hidden");
                        delay(() => paste_error.remove(), 100);
                    }, 1000);
                }
                this.focus_point.class_list.remove("revealed", "pending", "active");
            }
        });

        // Centre the cell at (0, 0) in the view, which looks prettier.
        this.pan_view(Offset.diag(this.default_cell_size / 2));
    }

    /// Returns whether the UI is in a particular mode.
    in_mode(...modes) {
        for (const mode of modes) {
            if (this.mode instanceof mode) {
                return true;
            }
        }
        return false;
    }

    /// Transitions to a `UIMode`.
    switch_mode(mode) {
        if (this.mode === null || this.mode.constructor !== mode.constructor) {
            if (this.mode !== null) {
                // Clean up any state for which this mode is responsible.
                this.mode.release(this);
                if (this.mode.name !== null) {
                    this.element.class_list.remove(this.mode.name);
                }
            }
            this.mode = mode;
            this.toolbar.update(this);
            if (this.mode.name !== null) {
                this.element.class_list.add(this.mode.name);
            }
        }
    }

    /// Returns the cell under the focus point, if the focus point is active and such a cell exists.
    /// Otherwise, returns `null`.
    cell_under_focus_point() {
        if (!this.focus_point.class_list.contains("focused")) {
            return null;
        }
        if (this.positions.has(`${this.focus_position}`)) {
            return this.positions.get(`${this.focus_position}`);
        }
        return null;
    }

    /// Updates the tooltip associated to the focus point.
    update_focus_tooltip() {
        const tooltip = this.focus_point.query_selector(".tooltip").clear();
        if (this.focus_point.class_list.contains("revealed")) {
            tooltip.add("Create vertex");
            return;
        }
        const cell = this.cell_under_focus_point();
        if (cell !== null) {
            if (this.selection.has(cell)) {
                if (this.selection.size === 1) {
                    // No tooltip if there's a cell under the focus point, as pressing Space
                    // won't do anything.
                    return;
                }
            }
            if (this.selection.size > 0) {
                tooltip.add("Press Space to connect the selection to this object");
            } else {
                tooltip.add("Press Space to select this object");
            }
            return;
        }
        if (this.selection.size > 0) {
            tooltip.add("Press Space to connect the selection to a new object");
            return;
        } else {
            tooltip.add("Press Space to add a new object");
            return;
        }
    }

    /// Returns whether there are any selected vertices.
    selection_contains_vertex() {
        return Array.from(this.selection).some((cell) => cell.is_vertex());
    }

    /// Returns whether there are any selected edges.
    selection_contains_edge() {
        return Array.from(this.selection).some((cell) => cell.is_edge());
    }

    /// Returns the current UI selection, excluding the given `cells`.
    selection_excluding(cells) {
        const selection = new Set(this.selection);
        for (const cell of cells) {
            selection.delete(cell);
        }
        return selection;
    }

    /// Selects specific `cells`. Note that this does *not* deselect any cells that were
    /// already selected. For this, call `deselect()` beforehand.
    select(...cells) {
        const ids = cells.filter(cell => this.view_contains_cell(cell)).map(cell => cell.kwiver_id);
        const selected = runtimeFunction("ffi_runtime_select_cells")(runtimeSession(), ids, false);
        if (!this.render_selection(selected)) throw new Error("Missing selected view");
    }

    deselect(cell = null) {
        const selected = cell === null
            ? runtimeFunction("ffi_runtime_select_cells")(runtimeSession(), [], true)
            : runtimeFunction("ffi_runtime_deselect_cell")(runtimeSession(), cell.kwiver_id);
        if (!this.render_selection(selected, true)) throw new Error("Missing selected view");
    }

    /// Adds a cell to the canvas.
    add_cell(cell) {
        if (!this.view_contains_cell(cell)) {
            this.view_register_cell(cell);
        }
        this.canvas.add(cell.element);
        if (cell.is_vertex()) {
            this.positions.set(`${cell.position}`, cell);
            cell.recalculate_size(this);
        }
        this.colour_picker.update_diagram_colours(this);
    }

    /// Removes a cell.
    remove_cell(cell) {
        if (!this.view_contains_cell(cell)) {
            return;
        }

        // Remove this cell from the active view registry and then from the HTML.
        const update_positions = new Set();
        this.view_unregister_cell(cell);
        if (cell.is_vertex()) {
            this.positions.delete(`${cell.position}`);
            this.cell_width_constraints.get(cell.position.x).delete(cell);
            this.cell_height_constraints.get(cell.position.y).delete(cell);
            update_positions.add(cell.position);
        }
        this.deselect(cell);
        cell.element.remove();
        this.update_col_row_size(...update_positions);
        this.colour_picker.update_diagram_colours(this);
    }

    /// Cancel the creation of a new vertex or edge via clicking or dragging.
    cancel_creation() {
        let effectful = false;

        // Stop trying to connect cells.
        if (this.in_mode(UIMode.Connect)) {
            if (this.mode.forged_vertex) {
                // If we created a vertex as part of the connection, we need to record
                // that as an action.
                this.history.add(this, [{
                    kind: "create",
                    cells: new Set([this.mode.source]),
                }]);
            }
            this.switch_mode(UIMode.default);
            effectful = true;
        }

        // If we're waiting to start connecting a cell, then we stop waiting.
        const pending = this.element.query_selector(".cell.pending");
        if (pending !== null) {
            pending.class_list.remove("pending");
            effectful = true;
        }

        // If the user has revealed the focus point (and possibly started dragging), hide it
        // again.
        const class_list = this.focus_point.class_list;
        if (
            class_list.contains("revealed") || class_list.contains("pending")
            || class_list.contains("active")
        ) {
            this.focus_point.class_list.remove("revealed", "pending", "active");
            effectful = true;
        }

        return effectful;
    }

    /// Repositions the view by an absolute offset.
    pan_to(offset, zoom = this.scale) {
        this.view.x = offset.x;
        this.view.y = offset.y;
        this.scale = zoom;
        const view = this.view.mul(2 ** this.scale);
        this.canvas.set_style({
            transform: `translate(${-view.x}px, ${-view.y}px) scale(${2 ** this.scale})`,
        });
        this.update_grid();
    }

    /// Repositions the view by a relative offset.
    /// If `offset` is positive, then everything will appear to move towards the top left.
    /// If `zoom` is positive, then everything will grow larger.
    pan_view(offset, zoom = 0) {
        this.pan_to(this.view.add(offset), this.scale + zoom);
    }

    /// Centre the view with respect to the selection, or the entire quiver if no cells are
    /// selected.
    centre_view() {
        let cells;
        if (this.selection.size > 0) {
            cells = this.selection;
        } else {
            cells = this.view_vertices();
            if (cells.length === 0) {
                return;
            }
        }

        // We want to centre the view on the cells, so we take the range of all cell offsets.
        let min_offset = new Offset(Infinity, Infinity);
        let max_offset = new Offset(-Infinity, -Infinity);
        this.view = Offset.zero();

        for (const cell of cells) {
            if (cell.is_vertex()) {
                // For vertices, we want to include the entire cell they occupy.
                const offset = this.centre_offset_from_position(cell.position);
                const centre = this.cell_centre_at_position(cell.position);
                min_offset = min_offset.min(offset.sub(centre));
                max_offset = max_offset.max(offset.add(centre));
            } else {
                // For edges, we want to include the centre point (for curved edges) and endpoints.
                const source = cell.kwiver_render_source();
                const target = cell.kwiver_render_target();
                if (!source || !target) {
                    continue;
                }
                const offsets = [
                    cell.shape.origin,
                    source.shape.origin,
                    target.shape.origin,
                ];
                for (const offset of offsets) {
                    min_offset = min_offset.min(offset);
                    max_offset = max_offset.max(offset);
                }
            }
        }

        this.pan_view(min_offset.add(max_offset).div(2));
    }

    /// Returns a unique identifier for an object.
    unique_id(object) {
        if (!this.ids.has(object)) {
            this.ids.set(object, this.ids.size);
        }
        return this.ids.get(object);
    }

    /// Returns the active element if it is a text input field. (If it is, certain
    /// actions (primarily keyboard shortcuts) will be disabled.)
    input_is_active() {
        // This may not be the label input, e.g. it may be the macros input.
        return document.activeElement.matches('input[type="text"], div[contenteditable], textarea')
            && document.activeElement;
    }

    /// Dismiss any shown ports.
    dismiss_pane() {
        const unhidden_pane = this.element.query_selector(".pane:not(.hidden)");
        if (unhidden_pane !== null) {
            unhidden_pane.query_selector(":focus")?.element.blur();
            unhidden_pane.class_list.add("hidden");
            this.element.query_selector(".version").class_list.add("hidden");
            return true;
        }
        return false;
    }

    // A helper method for displaying error banners.
    // `type` can be used to selectively dismiss such errors (using the `type` argument on
    // `dismiss_error`).
    static display_error(message, type = null) {
        console.error(message);
        const body = new DOM.Element(document.body);
        // If there's already an error, it's not unlikely that subsequent errors will be triggered.
        // Thus, we don't display an error banner if one is already displayed.
        if (body.query_selector(".error-banner:not(.hidden)") === null) {
            const error = new DOM.Div({ class: "error-banner hidden" })
                .listen(pointer_event("down"), (event) => event.stopPropagation())
                .add(message)
                .add(
                    new DOM.Element("button", { class: "close" })
                        .listen("click", () => UI.dismiss_error())
                );
            if (type !== null) {
                error.set_attributes({ "data-type": type });
            }
            body.add(error);
            // Animate the banner's entry.
            delay(() => error.class_list.remove("hidden"));
        }
    }

    /// A helper method for dismissing error banners.
    /// Returns whether there was any banner to dismiss.
    /// If `type` is non-null, `dismiss_error` will only dismiss errors whose type matches.
    static dismiss_error(type = null) {
        const error = new DOM.Element(document.body).query_selector(`.error-banner${
            type !== null ? `[data-type="${type}"]` : ""
        }`);
        if (error) {
            const SECOND = 1000;
            error.class_list.add("hidden");
            setTimeout(() => error.remove(), 0.2 * SECOND);
            return true;
        }
        return false;
    }

    /// Create the canvas upon which the grid will be drawn.
    initialise_grid(element) {
        const [width, height] = [document.body.offsetWidth, document.body.offsetHeight];
        this.grid = new DOM.Canvas(null, width, height, { class: "grid" });
        element.add(this.grid);
        this.update_grid();
    }

    switch_theme(theme) {
        if (this.theme === theme) {
            return;
        }
        this.theme = theme;
        const dark = theme === CONSTANTS.THEMES.DARK;
        this.element.class_list.toggle("dark-theme", dark);
        this.update_grid();
        // Safari sometimes leaves the old body background painted until the next resize.
        if (/^((?!chrome|android).)*safari/i.test(navigator.userAgent)) {
            document.body.style.visibility = "hidden";
            delay(() => document.body.style.visibility = "visible");
        }
        this.toolbar.element.query_selector('.action[data-name="dark-theme"] .name')
            .replace(dark ? "Light theme" : "Dark theme");
    }

    /// Get an `ArrowStyle` from the `options` associated to an edge.
    /// `ArrowStyle` is used simply for styling: we don't use it as an internal data representation
    /// for quivers. This helps keep a separation between structure and drawing, which makes it
    /// easiser to maintain backwards-compatibility.
    static arrow_style_for_options(arrow, options) {
        // By default, `ArrowStyle` have minimal styling.
        const style = new ArrowStyle();
        const int_or = (value, fallback) => {
            const n = Number(value);
            return Number.isInteger(n) ? n : fallback;
        };

        const geometry = arrow.kwiver_geometry_options = {
            shape: options.shape === "arc" ? "arc" : "bezier",
            curve: int_or(options.curve, 0),
            radius: int_or(options.radius, 3),
            angle: int_or(options.angle, 0),
            offset: int_or(options.offset, 0),
            label_alignment: options.label_alignment ?? "left",
            label_position: int_or(options.label_position, 50),
        };
        const { source, target } = arrow;
        let endpoints;
        if (options.style.name === "arrow" && (options.shorten.source || options.shorten.target)) {
            try { endpoints = arrow.find_endpoints(); } catch { /* No visible interval. */ }
        }
        const metrics = runtimeFunction("ffi_runtime_edge_style")(
            source.origin.x, source.origin.y, target.origin.x, target.origin.y,
            geometry.shape === "arc", geometry.curve, geometry.radius, geometry.angle,
            geometry.offset, geometry.label_position, options.shorten.source, options.shorten.target,
            endpoints?.[0].t ?? 0, endpoints?.[1].t ?? 0,
        );
        style.label_position = metrics.label_position;
        style.shift = metrics.shift;
        // Only the display colour follows the theme; the diagram still exports black.
        style.colour = options.colour.is_not_black() ? options.colour.css() : "currentColor";

        switch (options.style.name) {
            case "arrow":
                style.level = options.level;
                style.shorten.tail = metrics.tail;
                style.shorten.head = metrics.head;
                style.curve = metrics.curve;
                if (geometry.shape === "arc") {
                    style.shape = CONSTANTS.ARROW_SHAPE.ARC;
                    style.angle = metrics.angle;
                }

                // Body style.
                switch (options.style.body.name) {
                    case "squiggly":
                        style.body_style = CONSTANTS.ARROW_BODY_STYLE.SQUIGGLY;
                        break;
                    case "barred":
                        style.body_style = CONSTANTS.ARROW_BODY_STYLE.PROARROW;
                        break;
                    case "double barred":
                        style.body_style = CONSTANTS.ARROW_BODY_STYLE.DOUBLE_PROARROW;
                        break;
                    case "bullet solid":
                        style.body_style = CONSTANTS.ARROW_BODY_STYLE.BULLET_SOLID;
                        break;
                    case "bullet hollow":
                        style.body_style = CONSTANTS.ARROW_BODY_STYLE.BULLET_HOLLOW;
                        break;
                    case "dashed":
                        style.dash_style = CONSTANTS.ARROW_DASH_STYLE.DASHED;
                        break;
                    case "dotted":
                        style.dash_style = CONSTANTS.ARROW_DASH_STYLE.DOTTED;
                        break;
                    case "none":
                        style.body_style = CONSTANTS.ARROW_BODY_STYLE.NONE;
                        break;
                }

                // Tail style.
                switch (options.style.tail.name) {
                    case "none":
                        style.tails = CONSTANTS.ARROW_HEAD_STYLE.NONE;
                        break;
                    case "maps to":
                        style.tails = CONSTANTS.ARROW_HEAD_STYLE.MAPS_TO;
                        break;
                    case "mono":
                        style.tails = CONSTANTS.ARROW_HEAD_STYLE.MONO;
                        break;
                    case "hook":
                    case "coil":
                        style.tails = CONSTANTS.ARROW_HEAD_STYLE[
                            `${options.style.tail.name}_${options.style.tail.side}`.toUpperCase()
                        ];
                        break;
                    case "arrowhead":
                        style.tails = CONSTANTS.ARROW_HEAD_STYLE.NORMAL;
                        break;
                }

                // Head style.
                switch (options.style.head.name) {
                    case "arrowhead":
                        style.heads = CONSTANTS.ARROW_HEAD_STYLE.NORMAL;
                        break;
                    case "none":
                        style.heads = CONSTANTS.ARROW_HEAD_STYLE.NONE;
                        break;
                    case "epi":
                        style.heads = CONSTANTS.ARROW_HEAD_STYLE.EPI;
                        break;
                    case "multimap":
                        style.heads = CONSTANTS.ARROW_HEAD_STYLE.MULTIMAP;
                        break;
                    case "harpoon":
                        style.heads = CONSTANTS.ARROW_HEAD_STYLE[{
                            "top": "HARPOON_TOP",
                            "bottom": "HARPOON_BOTTOM",
                        }[options.style.head.side]];
                        break;
                }
                break;

            // Adjunction (⊣).
            case "adjunction":
                style.body_style = CONSTANTS.ARROW_BODY_STYLE.ADJUNCTION;
                style.heads = CONSTANTS.ARROW_HEAD_STYLE.NONE;
                break;

            // Pullback/pushout corner.
            case "corner":
                style.body_style = CONSTANTS.ARROW_BODY_STYLE.NONE;
                style.heads = CONSTANTS.ARROW_HEAD_STYLE.NONE;
                style.tails = CONSTANTS.ARROW_HEAD_STYLE.CORNER;
                break;

            // Pullback/pushout corner.
            case "corner-inverse":
                style.body_style = CONSTANTS.ARROW_BODY_STYLE.NONE;
                style.heads = CONSTANTS.ARROW_HEAD_STYLE.NONE;
                style.tails = CONSTANTS.ARROW_HEAD_STYLE.CORNER_INVERSE;
                break;
        }

        return style;
    }

    /// Update the `ArrowStyle` associated to an arrow, as well as label formatting, etc.
    /// This is necessary before redrawing.
    static update_style(arrow, options) {
        // Update the arrow style.
        arrow.style = UI.arrow_style_for_options(arrow, options);
        // Update the label style.
        if (arrow.label !== null) {
            arrow.label.alignment = {
                left: CONSTANTS.LABEL_ALIGNMENT.LEFT,
                right: CONSTANTS.LABEL_ALIGNMENT.RIGHT,
                centre: CONSTANTS.LABEL_ALIGNMENT.CENTRE,
                over: CONSTANTS.LABEL_ALIGNMENT.OVER,
            }[options.label_alignment];
        }
    }

    /// Load macros and colours from a string. Macros will be expanded in any LaTeX label, whilst
    /// colours appear as a palette group in the colour panel.
    load_macros(definitions) {
        const { macros, colours, warnings } = kwiver_bridge_latex_definitions(definitions);
        for (const warning of warnings) console.warn(warning);
        this.macros = macros;
        this.colours = new Map(colours.map(([name, h, s, l, a]) =>
            [name, new Colour(h, s, l, a, name)]));

        // Rerender all the existing labels with the new macro definitions.
        for (const cell of this.view_all_cells()) {
            this.panel.render_maths(this, cell);
        }

        // Update the LaTeX colour palette group.
        this.colour_picker.update_latex_colours(this);
    }

    load_inline_macros(text) {
        // Manual edits and embedded definitions supersede any pending URL request.
        ++this.macro_update_number;
        UI.dismiss_error("macro-load");
        const textarea = this.macros_pane.query_selector("textarea").element;
        if (textarea.value !== text) textarea.value = text;
        text = text.trim();
        this.macro_text = text === this.macro_url_text ? null : text;
        this.load_macros(text);
    }

    async load_macros_from_url(url, { manual = false } = {}) {
        const update = ++this.macro_update_number;
        const url_input = this.macros_pane.query_selector('input[type="text"]').element;
        const textarea = this.macros_pane.query_selector("textarea").element;
        url = url.trim();
        url_input.value = url;
        UI.dismiss_error("macro-load");

        // A shared URL already belongs to the diagram. A manually entered replacement
        // only becomes its source once the fetch succeeds.
        if (!manual || !url) {
            this.macro_url = url || null;
            this.macro_url_text = null;
            this.macro_text = null;
            textarea.value = "";
            this.load_macros("");
            if (!url) return true;
        }

        const CORS_PROXY = "https://proxy.cors.sh/";
        const sources = url.startsWith(CORS_PROXY) ? [url] : [url, CORS_PROXY + url];
        for (const source of sources) {
            let text;
            try {
                const response = await fetch(source, { credentials: "omit" });
                if (update !== this.macro_update_number) return false;
                if (!response.ok) continue;
                text = (await response.text()).trim();
            } catch {
                if (update !== this.macro_update_number) return false;
                continue;
            }
            if (update !== this.macro_update_number) return false;
            this.macro_text = null;
            this.macro_url = url;
            this.macro_url_text = text;
            textarea.value = text;
            this.load_macros(text);
            url_input.blur();
            return true;
        }
        UI.display_error("Macro definitions could not be loaded from the given URL.", "macro-load");
        return false;
    }

    diagram_url() {
        return this.bridge_quiver.export(
            "base64",
            this.settings,
            this.options(),
            this.definitions(),
        ).data;
    }

    save_diagram(is_necessary = true) {
        const url = this.diagram_url();
        if (is_necessary || url !== window.location.href) {
            history.pushState({}, "", url);
        }
    }

    autosave_diagram() {
        if (this.start_new_history) {
            this.start_new_history = false;
            this.save_diagram();
        } else if (this.settings.get("quiver.autosave")) {
            const url = this.diagram_url();
            if (url !== window.location.href) {
                history.replaceState({}, "", url);
            }
        }
    }
}

/// A panel for editing cell data.
class Panel {
    constructor() {
        // The panel element.
        this.element = null;

        // The label input element.
        this.label_input = null;

        // Buttons and options affecting the entire diagram (e.g. export, macros).
        this.global = null;

        // The displayed import/export format (`null` if not currently shown).
        this.port = null;

        // The various sliders. We store them in a variable, rather than finding them with
        // `query_selector` as we usually do, because we need access to the `DOM.Multislider`
        // objects, rather than the `DOM.Element`s.
        this.sliders = new Map();

        // The current label colour. This may be different to the colour in the colour picker
        // (likewise for `colour` below).
        this.label_colour = Colour.black();

        // The current edge colour selected in the panel.
        this.colour = Colour.black();

        // The current column and row separation.
        this.sep = { column: 1.8, row: 1.8 };
    }

    /// Set up the panel interface elements.
    initialise(ui) {
        this.element = new DOM.Div({ class: "side panel hidden" });

        // Prevent propagation of pointer events when interacting with the panel.
        this.element.listen(pointer_event("down"), (event) => {
            if (event.button === 0) {
                event.stopImmediatePropagation();
            }
        });

        // Prevent propagation of scrolling when the cursor is over the panel.
        // This allows the user to scroll the panel when not all the elements fit on it.
        this.element.listen("wheel", (event) => {
            event.stopImmediatePropagation();
        }, { passive: true });

        // Local options, such as vertex and edge actions.
        const wrapper = new DOM.Div({ class: "wrapper" }).add_to(this.element);

        // The label.
        this.label_input = new DOM.Element("input", {
            class: "label-input",
            type: "text",
            spellcheck: "false",
            disabled: true,
        });

        // Prevent propagation of scrolling when the cursor is over the label input.
        // This allows the user to scroll the label input text when not all the content fits.
        this.label_input.listen("wheel", (event) => {
            event.stopImmediatePropagation();
        }, { passive: true });

        // Prevent propagation of pointer events when interacting with the label input.
        this.label_input.listen(pointer_event("down"), (event) => {
            if (event.button === 0) {
                event.stopImmediatePropagation();
            }
        });

        // Handle label interaction: update the labels of the selected cells when
        // the input field is modified.
        this.label_input.listen("input", () => {
            if (!ui.in_mode(UIMode.Command)) {
                const runtime_by_id = ui.kwiver_runtime_cells_by_id();
                if (runtime_by_id === null) {
                    throw new Error("[kwiver-only] ui.panel.label_input: runtime snapshot unavailable");
                }

                const value = this.label_input.element.value;
                // Later keystrokes reuse this action, so it must include the whole selection.
                const labels = Array.from(ui.selection, (cell) => {
                    const from = ui.kwiver_runtime_cell_label(cell, runtime_by_id);
                    if (from === null) {
                        throw new Error("[kwiver-only] ui.panel.label_input: runtime label snapshot invalid");
                    }
                    return { cell, from, to: value };
                });
                if (labels.every(({ from }) => from === value)) {
                    return;
                }
                this.unqueue_selected(ui);
                ui.history.add_or_modify_previous(
                    ui,
                    ["label", ui.selection],
                    [{ kind: "label", value, cells: labels }],
                );
            } else {
                // We are jumping to a cell with the entered ID.
                let replaced
                    = this.label_input.element.value
                        // We are going to remove any `|` symbols in the next step, so it's safe
                        // to convert them to any other symbol that will be removed. Then we can use
                        // `|` as a placeholder for the position of the caret, which conveniently
                        // allows us to preserve the position when typing, even after modifying the
                        // input.
                        .replace(/\|/g, " ");
                replaced = replaced.slice(0, this.label_input.element.selectionStart) + "|"
                    + replaced.slice(this.label_input.element.selectionStart);
                switch (ui.mode.mode) {
                    case "Select":
                    case "Toggle":
                    case "Create":
                        replaced = replaced.replace(/[^ASDFJKLGHEIRUCM |]/gi, "");
                        break;
                    case "Source":
                    case "Target":
                        replaced = replaced.replace(/[^ASDFJKLGHEIRUCM|]/gi, "");
                        break;
                }
                // We allow the pattern " | " to appear, just in case the user does decide to go
                // back and insert a code (for whatever reason).
                replaced = replaced
                    .replace(/\s{2,}/g, " ")
                    .replace(/^\s+/, "")
                    .replace(/^\|\s*/, "|")
                    .toUpperCase();

                // While selecting cells, we keep the caret indicator "|" in `replaced`. This allows
                // us to only partially-select codes when we know the user is still typing that code
                // (i.e. the caret is immediately after it).

                const focused_cells = ui.element.query_selector_all(
                    ".cell kbd.focused, .cell kbd.partially-focused"
                );
                for (const element of focused_cells) {
                    element.class_list.remove("focused", "partially-focused");
                    // Only partially-focused cells need clearing.
                    element.clear();
                }
                const highlighted = new Set();
                for (let code of replaced.split(" ")) {
                    const in_progress = code.endsWith("|");
                    code = code.replace(/\|$/, "");
                    if (!highlighted.has(code)) {
                        const element = ui.element.query_selector(`kbd[data-code="${code}"]`);
                        if (element !== null) {
                            element.class_list.add("focused");
                            highlighted.add(code);
                            continue;
                        }
                    }
                    // If the user is in the process of typing a code, partially-select all the
                    // codes that it matches so far.
                    if (in_progress) {
                        const matches_prefix
                            = ui.element.query_selector_all(`kbd[data-code^="${code}"]`);
                        for (const element of matches_prefix) {
                            element.class_list.add("partially-focused");
                            element.clear()
                                .add(new DOM.Element("span", { class: "focused" }).add(code))
                                .add(element.get_attribute("data-code").slice(code.length));
                        }
                    }
                }

                const caret = replaced.indexOf("|");
                replaced = replaced.replace("|", "");
                this.label_input.element.value = replaced;
                this.label_input.element.setSelectionRange(caret, caret);
            }
        }).listen("focus", () => {
            // Close the colour picker.
            ui.colour_picker.close();
        }).listen("blur", () => {
            if (!ui.in_mode(UIMode.Command)) {
                // As soon as the input is blurred, treat the label modification as
                // a discrete event, so if we modify again, we'll need to undo both
                // modifications to completely undo the label change.
                ui.history.permanentise();
            } else {
                ui.switch_mode(UIMode.default);
            }
        });

        const add_button = (title, label, key, action) => {
            const button
                = Panel.create_button_with_shortcut(ui, title, label, { key }, (event) => {
                    this.unqueue_selected(ui);
                    return action(event);
                });
            button.set_attributes({ disabled: true });
            button.add_to(wrapper);
        };

        // The button to reverse an edge.
        add_button("Reverse arrows", "⇌ Reverse", "r", () => {
            ui.history.add(ui, [{
                kind: "reverse",
                cells: ui.selection,
            }], true);
        });

        // The button to flip an edge.
        add_button("Flip arrows", "⥮ Flip", "e", () => {
            ui.history.add(ui, [{
                kind: "flip",
                cells: ui.selection,
            }], true);
        });

        // The button to flip a label.
        add_button("Flip labels", "⥮ Flip labels", "f", () => {
            ui.history.add(ui, [{
                kind: "flip labels",
                cells: ui.selection,
            }], true);
        });

        const require_runtime_by_id = (context) => {
            const runtime_by_id = ui.kwiver_runtime_cells_by_id();
            if (runtime_by_id === null) {
                throw new Error("[kwiver-only] " + context + ": runtime snapshot unavailable");
            }
            return runtime_by_id;
        };

        const require_runtime_edge_options = (edge, runtime_by_id, context) => {
            const runtime_options = ui.kwiver_runtime_edge_options(edge, runtime_by_id);
            if (runtime_options === null) {
                throw new Error("[kwiver-only] " + context + ": runtime edge options invalid");
            }
            return runtime_options;
        };

        // The label alignment options.
        this.create_option_list(
            ui,
            wrapper,
            [
                ["left", "Left align label", "left", "v"],
                ["centre", "Centre align label (clear)", "centre", "c"],
                ["over", "Centre align label (over)", "over", "x"],
                ["right", "Right align label", "right"]
            ],
            "label_alignment",
            [],
            false, // `disabled`
            (edges, value) => {
                const runtime_by_id = require_runtime_by_id("ui.panel.label_alignment");
                const alignments = [];
                for (const edge of edges) {
                    const runtime_options = require_runtime_edge_options(
                        edge,
                        runtime_by_id,
                        "ui.panel.label_alignment",
                    );
                    if (runtime_options.label_alignment !== value) {
                        alignments.push({
                            edge,
                            from: runtime_options.label_alignment,
                            to: value,
                        });
                    }
                }
                if (alignments.length === 0) {
                    return;
                }

                ui.history.add(ui, [{
                    kind: "label_alignment",
                    alignments,
                }], true);
            },
            (data) => {
                // The length of the arrow.
                const ARROW_LENGTH = 28;
                return {
                    length: ARROW_LENGTH,
                    options: Edge.default_options({ label_alignment: data }),
                    draw_label: true,
                };
            },
        );

        // We'd rather use `input[type="range"]`, but unfortunately these do not support multiple
        // thumbs, which are necessary for the length slider. Therefore, we roll our own. (We could
        // just use a custom slider for multi-thumb settings, but by using them for all settings, we
        // ensure consistency of behaviour and styling.)
        const create_option_slider = (name, tooltip, property, key, range) => {
            const { min, max, step = 1, thumbs = 1, spacing = 0 } = range;
            const slider = new DOM.Multislider(name, min, max, step, thumbs, spacing, {
                class: "disabled",
                "data-name": property,
            });
            slider.label.set_attributes({ title: tooltip });

            slider.listen("input", () => {
                const value = slider.values();
                // Enact the effect of the slider.
                this.unqueue_selected(ui);
                const selected_edges = Array.from(ui.selection)
                    .filter(cell => cell.is_edge());
                if (selected_edges.length === 0) {
                    return;
                }
                const runtime_by_id = require_runtime_by_id("ui.panel." + property);
                ui.history.add_or_modify_previous(
                    ui,
                    [property, ui.selection],
                    [{
                        kind: property,
                        value,
                        cells: selected_edges.map((edge) => {
                            const runtime_options = require_runtime_edge_options(
                                edge,
                                runtime_by_id,
                                "ui.panel." + property,
                            );
                            return {
                                edge,
                                from: property !== "length"
                                    ? runtime_options[property]
                                    : [
                                        runtime_options.shorten.source,
                                        100 - runtime_options.shorten.target,
                                    ],
                                to: value,
                            };
                        }),
                    }],
                );
            });

            this.sliders.set(property, slider);

            // Allow sliders to be focused via the keyboard.
            if (key !== null) {
                ui.shortcuts.add([{ key }], () => {
                    if (
                        !this.element.class_list.contains("hidden")
                        && !slider.class_list.contains("disabled")
                    ) {
                        if (slider.class_list.contains("focused")) {
                            // Step through each of the thumbs until the last.
                            const next_thumb = slider.query_selector(".thumb.focused + .thumb");
                            slider.query_selector(".thumb.focused").class_list.remove("focused");
                            if (next_thumb !== null) {
                                next_thumb.class_list.add("focused");
                            } else {
                                slider.class_list.remove("focused");
                            }
                        } else {
                            this.defocus_inputs();
                            slider.class_list.add("focused");
                            slider.query_selector(".thumb").class_list.add("focused");
                        }
                    }
                });

                delay(() => {
                    slider.label
                        .add(new DOM.Element("kbd", { class: "hint slider" })
                        .add(key.toUpperCase()));
                });
            }

            return slider.label.add_to(wrapper);
        };

        // The label position (along the edge) slider.
        create_option_slider("Position", "Label position", "label_position", "i",
            { min: 0, max: 100, step: 10 },
        );

        // The offset slider.
        create_option_slider("Offset", "Arrow offset", "offset", "o", { min: -5, max: 5 });

        // The curve slider.
        create_option_slider("Curve", "Arrow curve", "curve", "k", { min: -5, max: 5 })
            .class_list.add("arrow-style", "nonloop");

        // The radius slider.
        create_option_slider("Radius", "Loop radius", "radius", "n", { min: -5, max: 5, step: 2 })
            .class_list.add("arrow-style", "loop");

        // The angle slider.
        create_option_slider("Angle", "Loop orientation", "angle", null,
            { min: -180, max: 180, step: 45 },
        ).class_list.add("arrow-style", "loop");

        // The length slider, which affects `shorten`.
        create_option_slider("Length", "Arrow length", "length", "l", {
            min: 0,
            max: 100,
            step: 10,
            thumbs: 2,
            spacing: 20,
        }).class_list.add("arrow-style");

        // Allow edges to be shortened symmetrically by holding shift; and allow column and row
        // separation to be changed simultaneously.
        ui.shortcuts.add([{ key: "Shift", context: Shortcuts.SHORTCUT_PRIORITY.Always }], () => {
            this.sliders.get("length").class_list.add("symmetric");
            for (const element of ui.element.query_selector_all(".linked-sliders")) {
                element.class_list.add("linked");
            }
        }, null, () => {
            this.sliders.get("length").class_list.remove("symmetric");
            for (const element of ui.element.query_selector_all(".linked-sliders")) {
                element.class_list.remove("linked");
            }
        });

        // The level slider. We limit to 4 for now because there are issues with pixel perfection
        // (especially for squiggly arrows, e.g. with their interaction with hooked tails) after 4,
        // and it seems unlikely people will want to draw diagrams involving 5-cells or higher.
        const level_slider
            = create_option_slider("Level", "Arrow dimension", "level", "m", {
                min: 1,
                max: CONSTANTS.MAXIMUM_CELL_LEVEL,
        });
        level_slider.class_list.add("arrow-style");

        // The list of tail styles.
        // The lengths of the arrows to draw in the centre style buttons.
        const ARROW_LENGTH = 72; // The body styles.
        const SHORTER_ARROW_LENGTH = 48; // The edge styles.

        // To each style for each component (tail, body, head), we associated a number, so the user
        // can select it from the keyboard.
        let key_index = 1;

        // See below for definition. We declare this here so that it is in scope for the
        // events below.
        let progress_style_selection;

        const commit_style_actions = (styles) => {
            if (styles.length === 0) {
                return;
            }
            ui.history.add(ui, [{
                kind: "style",
                styles,
            }], true);
        };

        const set_arrow_style_controls_enabled = (enabled) => {
            ui.element.query_selector_all(".arrow-style input")
                .forEach((input) => input.element.disabled = !enabled);
            for (const slider of ui.element.query_selector_all(".arrow-style .slider")) {
                slider.class_list.toggle("disabled", !enabled);
            }
        };

        const checked_style_value = (name, values, context) => {
            const checked = this.element.query_selector(`input[name="${name}"]:checked`);
            const value = typeof checked?.element?.value === "string" ? checked.element.value : null;
            if (value === null || !values.has(value)) {
                throw new Error("[kwiver-only] " + context + ": checked style option missing");
            }
            return values.get(value);
        };

        const style_component_actions = (edges, component, endpoint, context) => {
            const normalized_endpoint = UI.kwiver_style_endpoint_from_runtime(endpoint);
            if (normalized_endpoint === null) {
                throw new Error("[kwiver-only] " + context + ": style endpoint invalid");
            }

            const runtime_by_id = require_runtime_by_id(context);
            const styles = [];
            for (const edge of edges) {
                const runtime_options = require_runtime_edge_options(
                    edge,
                    runtime_by_id,
                    context,
                );
                const from = UI.kwiver_clone_style(runtime_options.style);
                const to = UI.kwiver_clone_style(runtime_options.style);
                to[component] = normalized_endpoint;
                if (!UI.kwiver_edge_styles_equal(from, to)) {
                    styles.push({ edge, from, to });
                }
            }
            return styles;
        };

        // The list of tail styles.
        const tail_style_entries = [
            ["mono", "Mono", { name: "mono"}, `${key_index++}`],
            ["none", "No tail", { name: "none" }, `${key_index++}`],
            ["maps to", "Maps to", { name: "maps to" }, `${key_index++}`],
            ["top-hook", "Top hook",
                { name: "hook", side: "top" }, `${key_index++}`, ["short", "start-of-line"]],
            ["bottom-hook", "Bottom hook",
                { name: "hook", side: "bottom" }, `${key_index++}`, ["short"]],
            ["arrowhead", "Arrowhead", { name: "arrowhead"}, `${key_index++}`],
            ["top-coil", "Top coil",
                { name: "coil", side: "top" }, `${key_index++}`, ["short", "start-of-line"]],
            ["bottom-coil", "Bottom coil",
                { name: "coil", side: "bottom" }, `${key_index++}`, ["short"]],
        ];
        const tail_style_values = new Map(
            tail_style_entries.map(([value, , data]) => [value, data]),
        );
        const tail_styles = this.create_option_list(
            ui,
            wrapper,
            tail_style_entries,
            "tail-type",
            ["vertical", "short", "arrow-style", "kbd-requires-focus"],
            true, // `disabled`
            (edges, _, data, user_triggered, idempotent) => {
                if (!idempotent && user_triggered) {
                    commit_style_actions(
                        style_component_actions(edges, "tail", data, "ui.panel.style.tail"),
                    );
                }
                if (tail_styles.class_list.contains("focused")) {
                    progress_style_selection();
                } else {
                    this.defocus_inputs();
                }
            },
            (data) => ({
                length: 0,
                options: Edge.default_options(null, {
                    tail: data,
                    body: { name: "none" },
                    head: { name: "none" },
                }),
            }),
        );

        // The list of body styles.
        key_index = 1;
        const body_style_entries = [
            ["solid", "Solid", { name: "cell" }, `${key_index++}`],
            ["none", "No body", { name: "none" }, `${key_index++}`],
            ["dashed", "Dashed", { name: "dashed" }, `${key_index++}`,
                ["short", "start-of-line"]],
            ["dotted", "Dotted", { name: "dotted" }, `${key_index++}`, ["short"]],
            ["squiggly", "Squiggly", { name: "squiggly" }, `${key_index++}`],
            ["barred", "Barred", { name: "barred" }, `${key_index++}`,
                ["short", "start-of-line"]],
            ["double barred", "Double barred", { name: "double barred" }, `${key_index++}`,
                ["short"]],
            ["bullet solid", "Solid bullet", { name: "bullet solid" }, `${key_index++}`,
                ["short", "start-of-line"]],
            ["bullet hollow", "Hollow bullet", { name: "bullet hollow" }, `${key_index++}`,
                ["short"]],
        ];
        const body_style_values = new Map(
            body_style_entries.map(([value, , data]) => [value, data]),
        );
        const body_styles = this.create_option_list(
            ui,
            wrapper,
            body_style_entries,
            "body-type",
            ["vertical", "arrow-style", "kbd-requires-focus"],
            true, // `disabled`
            (edges, _, data, user_triggered, idempotent) => {
                if (!idempotent && user_triggered) {
                    commit_style_actions(
                        style_component_actions(edges, "body", data, "ui.panel.style.body"),
                    );
                }
                if (body_styles.class_list.contains("focused")) {
                    progress_style_selection();
                } else {
                    this.defocus_inputs();
                }
            },
            (data) => ({
                length: [
                    "dashed", "dotted", "barred", "double barred", "bullet solid", "bullet hollow"
                ].includes(data.name) ? SHORTER_ARROW_LENGTH : ARROW_LENGTH,
                options: Edge.default_options(null, {
                    body: data,
                    head: { name: "none" },
                }),
            }),
        );

        // The list of head styles.
        key_index = 1;
        const head_style_entries = [
            ["arrowhead", "Arrowhead", { name: "arrowhead" }, `${key_index++}`],
            ["none", "No arrowhead", { name: "none" }, `${key_index++}`],
            ["epi", "Epi", { name: "epi"}, `${key_index++}`],
            ["top-harpoon", "Top harpoon",
                { name: "harpoon", side: "top" }, `${key_index++}`, ["short", "start-of-line"]],
            ["bottom-harpoon", "Bottom harpoon",
                { name: "harpoon", side: "bottom" }, `${key_index++}`, ["short"]],
            ["multimap", "Multimap", { name: "multimap" }, `${key_index++}`],
        ];
        const head_style_values = new Map(
            head_style_entries.map(([value, , data]) => [value, data]),
        );
        const head_styles = this.create_option_list(
            ui,
            wrapper,
            head_style_entries,
            "head-type",
            ["vertical", "short", "arrow-style", "kbd-requires-focus"],
            true, // `disabled`
            (edges, _, data, user_triggered, idempotent) => {
                if (!idempotent && user_triggered) {
                    commit_style_actions(
                        style_component_actions(edges, "head", data, "ui.panel.style.head"),
                    );
                }
                if (head_styles.class_list.contains("focused")) {
                    progress_style_selection();
                } else {
                    this.defocus_inputs();
                }
            },
            (data) => ({
                length: 0,
                options: Edge.default_options(null, {
                    head: data,
                    body: { name: "none" },
                }),
            }),
        );

        const selected_arrow_style = (context = "ui.panel.style.arrow") => {
            return {
                name: "arrow",
                tail: UI.kwiver_style_endpoint_from_runtime(
                    checked_style_value("tail-type", tail_style_values, context),
                ),
                body: UI.kwiver_style_endpoint_from_runtime(
                    checked_style_value("body-type", body_style_values, context),
                ),
                head: UI.kwiver_style_endpoint_from_runtime(
                    checked_style_value("head-type", head_style_values, context),
                ),
            };
        };

        const edge_type_style_actions = (edges, data, context) => {
            if (!data || typeof data.name !== "string") {
                throw new Error("[kwiver-only] " + context + ": edge style invalid");
            }

            const runtime_by_id = require_runtime_by_id(context);
            const styles = [];
            const arrow_style = data.name === "arrow"
                ? selected_arrow_style(context + ".arrow")
                : null;
            if (data.name === "arrow" && (
                arrow_style.tail === null
                || arrow_style.body === null
                || arrow_style.head === null
            )) {
                throw new Error("[kwiver-only] " + context + ": selected arrow style invalid");
            }

            for (const edge of edges) {
                const runtime_is_loop = ui.kwiver_runtime_edge_is_loop(edge, runtime_by_id);
                if (typeof runtime_is_loop !== "boolean") {
                    throw new Error("[kwiver-only] " + context + ": runtime edge snapshot invalid");
                }
                if (runtime_is_loop) {
                    continue;
                }

                const runtime_options = require_runtime_edge_options(
                    edge,
                    runtime_by_id,
                    context,
                );
                const from = UI.kwiver_clone_style(runtime_options.style);
                let to = UI.kwiver_clone_style(runtime_options.style);
                if (data.name === "arrow") {
                    if (from.name !== "arrow") {
                        to = UI.kwiver_clone_style(arrow_style);
                    }
                } else {
                    to.name = data.name;
                }

                if (!UI.kwiver_edge_styles_equal(from, to)) {
                    styles.push({ edge, from, to });
                }
            }

            return styles;
        };

        // The list of (non-arrow) edge styles.
        const edge_style_entries = [
            ["arrow", "Arrow", Edge.default_options().style, "a"],
            ["adjunction", "Adjunction", { name: "adjunction" }, "j"],
            ["corner", "Pullback / pushout", { name: "corner" }, "p"],
            ["corner-inverse", "Pullback / pushout", { name: "corner-inverse" }, "p"],
        ];
        const edge_styles = this.create_option_list(
            ui,
            wrapper,
            edge_style_entries,
            "edge-type",
            ["large", "nonloop"],
            true, // `disabled`
            (edges, _, data, user_triggered) => {
                set_arrow_style_controls_enabled(data.name === "arrow");
                if (user_triggered) {
                    commit_style_actions(
                        edge_type_style_actions(edges, data, "ui.panel.style.edge_type"),
                    );
                }
                if (data.name !== "arrow") {
                    this.defocus_inputs();
                }
            },
            (data) => ({
                length: SHORTER_ARROW_LENGTH,
                options: Edge.default_options(null, data),
            }),
        );

        const corner_button = this.element
            .query_selector(`input[name="edge-type"][value="corner"]`);
        const corner_inverse_button = this.element
            .query_selector(`input[name="edge-type"][value="corner-inverse"]`);
        corner_inverse_button.class_list.add("hidden");

        // When the user clicks on the corner button, it alternates between `corner` and
        // `corner-inverse`.
        const alternate_buttons = [corner_button, corner_inverse_button];
        for (let i = 0; i < alternate_buttons.length; ++i) {
            const button = alternate_buttons[i];
            const next_button = alternate_buttons[(i + 1) % alternate_buttons.length];
            button.listen(pointer_event("up"), () => {
                if (button.element.checked) {
                    button.element.disabled = true;
                    next_button.element.disabled = false;
                    next_button.element.checked = true;
                    const event = new Event("change");
                    // We're abusing `triggered_by_shortcut` a little here.
                    event.triggered_by_shortcut = true;
                    next_button.dispatch(event);
                    delay(() => button.element.disabled = false);
                }
            });
            // The `change` event just triggers when a radio button is checked.
            button.listen("change", () => {
                if (next_button.class_list.contains("hidden")) {
                    // Allow the next button to receive keyboard events if we've just selected this
                    // body style. When either corner style is selected, then neither button is
                    // disabled to allow us to toggle between them by pressing `P`.
                    next_button.element.disabled = false;
                }
                next_button.class_list.add("hidden");
                button.class_list.remove("hidden");
                // Save the user's preference.
                ui.settings.set("diagram.var_corner", button === corner_inverse_button);
            });
        }

        // When any non-corner edge type is selected, we disable the edge type that is hidden, so
        // that the correct corner style will receive the keyboard event. A similar thing happens
        // in `Panel.update`.
        for (const edge_type_button of this.element.query_selector_all('input[name="edge-type"]')) {
            if (!alternate_buttons.find((button) => button.element === edge_type_button.element)) {
                edge_type_button.listen("change", () => {
                    for (const corner_button of alternate_buttons) {
                        corner_button.element.disabled
                            = corner_button.class_list.contains("hidden");
                    }
                });
            }
        }

        progress_style_selection = () => {
            const elements = [head_styles, body_styles, tail_styles];
            while (elements.length > 0) {
                const first = elements.pop();
                if (first.class_list.contains("focused")) {
                    first.class_list.remove("focused");
                    if (elements.length > 0) {
                        const second = elements.pop();
                        second.class_list.remove("next-to-focus");
                        second.class_list.add("focused");
                        if (elements.length > 0) {
                            const third = elements.pop();
                            third.class_list.add("next-to-focus");
                        }
                    } else {
                        tail_styles.class_list.add("next-to-focus");
                    }
                    return;
                }
            }
            this.defocus_inputs();
            tail_styles.class_list.add("focused");
            tail_styles.class_list.remove("next-to-focus");
            body_styles.class_list.add("next-to-focus");
        };

        // Handle the keyboard shortcuts for changing the arrow style.
        // "D" for "Design".
        ui.shortcuts.add([{ key: "D" }], () => {
            if (ui.selection_contains_edge()) {
                // We can only select an arrow style if that's the edge style that's actually
                // selected.
                if (edge_styles.query_selector(":checked").element.value !== "arrow") {
                    return;
                }
                progress_style_selection();
            }
        });

        delay(() => {
            for (const styles of [head_styles, body_styles, tail_styles]) {
                new DOM.Element("kbd", { class: "hint button triggers-focus" })
                    .add("D")
                    .add_to(styles);
            }
            tail_styles.class_list.add("next-to-focus");
        });

        // The colour indicator. Users can click on the indicator to open the colour picker.
        const shortcut = { key: "U" };
        const action = () => {
            ui.colour_picker.open_or_close(ui, ColourPicker.TARGET.Edge);
            ui.colour_picker.set_colour(ui, this.colour);
        };
        const colour_indicator = new DOM.Div({ class: "colour-indicator" })
            .listen("click", action);
        ui.shortcuts.add([shortcut], (event) => {
            if (!colour_indicator.class_list.contains("disabled")) {
                action(event);
            }
        });
        new DOM.Element("label", { title: "Arrow colour" }).add("Colour: ").add(colour_indicator)
            .add(new DOM.Element("kbd", { class: "hint colour" }).add(Shortcuts.name([shortcut])))
            .add_to(wrapper);

        const change_endpoint_alignment = (element, end) => {
            const runtime_by_id = require_runtime_by_id("ui.panel.edge_alignment");
            const cells = new Set();
            for (const cell of ui.selection) {
                if (!cell.is_edge()) {
                    continue;
                }
                const runtime_edge = ui.kwiver_runtime_edge_snapshot(cell, runtime_by_id);
                const runtime_options = require_runtime_edge_options(
                    cell,
                    runtime_by_id,
                    "ui.panel.edge_alignment",
                );
                if (runtime_edge === null) {
                    throw new Error("[kwiver-only] ui.panel.edge_alignment: runtime edge snapshot invalid");
                }
                const runtime_endpoint = runtime_by_id.get(Number(runtime_edge[`${end}_id`]));
                if (runtime_endpoint?.kind !== "edge") {
                    continue;
                }
                if (runtime_options.edge_alignment[end] !== element.checked) {
                    cells.add(cell);
                }
            }
            ui.history.add(ui, [{
                kind: "edge_alignment",
                cells,
                end,
            }], true);
        };
        new DOM.Div({
            id: "endpoint-positioning",
            class: "centred hidden",
            title: "Whether to align arrow endpoints to their source/target centre (checked), " +
                "or to their geometric midpoint (unchecked)"
        }).add("Align ")
            .add(new DOM.Element("label", { class: "inline hidden" }).add("source: ").add(
                new DOM.Element("input", { type: "checkbox" }).listen("change", (_, element) => {
                    change_endpoint_alignment(element, "source");
                })
            ))
            .add(new DOM.Element("label", { class: "inline hidden" }).add("target: ").add(
                new DOM.Element("input", { type: "checkbox" }).listen("change", (_, element) => {
                    change_endpoint_alignment(element, "target");
                })
            ))
            .add("to edge")
            .add_to(wrapper);

        const display_port_pane = (kind, format) => {
            // Handle import/export button interaction.
            // If the user clicks on two different imports/exports in a row
            // we will simply switch the displayed import/export format.
            // Clicking on the same button twice closes the panel.
            if (this.port === null || this.port.kind !== kind || this.port.format !== format) {
                ui.switch_mode(new UIMode.Modal());

                let port_pane, latex_tip, typst_tip, warning, error, latex_options, typst_options;
                let embed_options, note, content, textarea, parse_button, import_success;
                let import_diagnostic_navigation = null;

                // Clear any errors and warnings.
                const hide_errors_and_warnings = () => {
                    error.clear();
                    error.class_list.add("hidden");
                    warning.clear();
                    warning.class_list.add("hidden");
                    import_success.class_list.add("hidden");
                };

                const update_output = ({ data, metadata }, prevent_defocus = false) => {
                    content.replace(data);
                    warning.clear();
                    const unsupported_items = Array.from(metadata.tikz_incompatibilities
                        || metadata.fletcher_incompatibilities || []).sort();
                    if (unsupported_items.length !== 0) {
                        warning.add("The exported diagram may not match the ")
                            .add(new DOM.Element("b").add("quiver"))
                            .add(" diagram exactly. Unsupported features:");
                        const list = new DOM.Element("ul").add_to(warning);
                        for (const item of unsupported_items) {
                            list.add(new DOM.Element("li").add(item));
                        }
                    }
                    const dependencies = metadata.dependencies ?? new Map();
                    if (dependencies.size !== 0) {
                        warning.add("The exported diagram requires additional packages:");
                        const list = new DOM.Element("ul").add_to(warning);
                        for (const [library, reasons] of dependencies) {
                            const package_name = library.startsWith("quiver ") ? "quiver" : library;
                            new DOM.Element("li").add_to(list)
                                .add(new DOM.Link(`https://ctan.org/pkg/${package_name}`, library, true))
                                .add(`, for ${Array.from(reasons).join("; ")}.`);
                        }
                    }
                    warning.class_list.toggle("hidden",
                        unsupported_items.length === 0 && dependencies.size === 0,
                    );
                    if (prevent_defocus) {
                        return;
                    }
                    // Select the code for easy copying.
                    content.select_contents();
                    // Safari seems to occasionally fail to select the text immediately, so we
                    // also select it after a delay to ensure the text is selected.
                    delay(() => content.select_contents());
                };

                const refresh_export = (format, prevent_defocus = false) => {
                    update_output(ui.bridge_quiver.export(
                        format, ui.settings, ui.options(), ui.definitions(),
                    ), prevent_defocus);
                };

                if (this.port === null) {
                    // Create the import/export pane.
                    port_pane = new DOM.Div({ class: "port" });

                    // Prevent propagation of scrolling when the cursor is over the import/export
                    // pane. This allows the user to scroll the pane when not all the text fits on
                    // it.
                    port_pane.listen("wheel", (event) => {
                        event.stopImmediatePropagation();
                    }, { passive: true });

                    // Set up the column/row separation sliders. This needs to be done early, because
                    // we access the sliders to get the separation data for `export`.
                    const update_sep_label = (slider) => {
                        const sep = slider.values().toFixed(2);
                        const seps = {
                            "0.45": "Tiny",
                            "0.90": "Small",
                            "1.35": "Script",
                            "1.80": "Normal",
                            "2.70": "Large",
                            "3.60": "Huge",
                        };
                        const sep_name = seps[sep] || `${sep}em`;
                        slider.label.query_selector(".slider-value").clear().add(sep_name);
                    };
                    const sep_sliders = {};
                    const update_sep_slider = (axis) => {
                        this.sep[axis] = sep_sliders[axis].values();
                        refresh_export("tikz-cd");
                        // Update the label.
                        update_sep_label(sep_sliders[axis]);
                    };
                    for (const axis of ["column", "row"]) {
                        sep_sliders[axis] = new DOM.Multislider(
                            `${{ "column": "Column", "row": "Row" }[axis]} sep.`, 0.45, 3.6, 0.45,
                        ).listen("input", () => {
                            update_sep_slider(axis);
                            if (sep_sliders[axis].label.parent.class_list.contains("linked")) {
                                const other_axis = { column: "row", row: "column" }[axis];
                                sep_sliders[other_axis].thumbs[0].set_value(this.sep[axis]);
                                update_sep_slider(other_axis);
                            }
                        });
                        sep_sliders[axis].thumbs[0].set_value(this.sep[axis]);
                        update_sep_label(sep_sliders[axis]);
                        this.sliders.set(`${axis}_sep`, sep_sliders[axis]);
                    }

                    latex_tip = new DOM.Element("span", { class: "tip hidden tikz-cd" });
                    latex_tip.add("Remember to include ")
                        .add(
                            new DOM.Code("\\usepackage{quiver}")
                                .listen("dblclick", (event, element) => {
                                    event.preventDefault();
                                    new DOM.Element(element).select_contents();
                                })
                        )
                        .add(" in your LaTeX preamble. You can install the package using ")
                        .add(new DOM.Link("https://ctan.org/pkg/quiver", "CTAN", true));
                    latex_tip.add(", or ")
                        .add(
                            // We would like to simply use `quiver.sty` here, but,
                            // unfortunately, GitHub pages does not permit overriding the
                            // `content-type` of a resource, and by default `.sty` files are
                            // treated as `application/octet-stream`.
                            new DOM.Element("a", {
                                href: "https://raw.githubusercontent.com/varkor/quiver/master/package/quiver.sty",
                                target: "_blank",
                            }).add("open ")
                                .add(new DOM.Element("code").add("quiver.sty"))
                                .add(" in a new tab")
                        )
                        .add(" to copy-and-paste.")
                        .add_to(port_pane);
                    latex_tip.add(new DOM.Element("span", { class: "update" })
                        .add("updated on ")
                        .add(new DOM.Element("time").add("2026-07-27"))
                    );

                    typst_tip = new DOM.Element("span", { class: "tip hidden typst" });
                    typst_tip.add("Remember to include ")
                        .add(new DOM.Code("fletcher"))
                        .add(" in your Typst document with ")
                        .add(
                            new DOM.Code(`#import \"@preview/fletcher:${
                                CONSTANTS.FLETCHER_VERSION
                            }\" as fletcher: diagram, node, edge`)
                                .listen("dblclick", (event, element) => {
                                    event.preventDefault();
                                    new DOM.Element(element).select_contents();
                                })
                        )
                        .add(".")
                        .add_to(port_pane);

                    const centre_checkbox_tikzcd = new DOM.Element("input", {
                        type: "checkbox",
                        "data-setting": "export.centre_diagram",
                    });
                    const centre_checkbox_typst = centre_checkbox_tikzcd.clone();
                    const ampersand_replacement = new DOM.Element("input", {
                        type: "checkbox",
                        "data-setting": "export.ampersand_replacement",
                    });
                    const cramped = new DOM.Element("input", {
                        type: "checkbox",
                        "data-setting": "export.cramped",
                    });
                    const standalone_checkbox = new DOM.Element("input", {
                        type: "checkbox",
                        "data-setting": "export.standalone",
                    });
                    const package_version = new DOM.Element("select", { name: "quiver_package_version" });
                    for (const [value, label] of QUIVER_PACKAGE_VERSIONS) {
                        package_version.add(new DOM.Element("option", { value }).add(label));
                    }
                    package_version.element.value = ui.settings.get("quiver.package_version");
                    package_version.listen("change", () => {
                        ui.settings.set("quiver.package_version", package_version.element.value);
                        refresh_export("tikz-cd");
                    });
                    latex_options = new DOM.Div({ class: "options latex hidden" })
                        .add(new DOM.Element("label")
                            .add(centre_checkbox_tikzcd)
                            .add("Centre diagram")
                        )
                        .add(new DOM.Element("label")
                            .add(ampersand_replacement)
                            .add("Ampersand replacement")
                        )
                        .add(new DOM.Element("label")
                            .add(cramped)
                            .add("Cramped")
                        )
                        .add(new DOM.Element("label")
                            .add(standalone_checkbox)
                            .add("Standalone")
                        )
                        .add(new DOM.Div({ class: "linked-sliders" })
                            .add(sep_sliders.column.label)
                            .add(sep_sliders.row.label)
                        )
                        .add(new DOM.Element("label").add(new DOM.Code("quiver.sty"))
                            .add(" version: ").add(package_version))
                        .add_to(port_pane);
                    typst_options = new DOM.Div({ class: "options typst hidden" })
                        .add(new DOM.Element("label")
                            .add(centre_checkbox_typst)
                            .add("Centre diagram")
                        ).add_to(port_pane);

                    const fixed_size_checkbox = new DOM.Element("input", {
                        type: "checkbox",
                        "data-setting": "export.embed.fixed_size",
                    });
                    const embed_size = {
                        width: new DOM.Element("input", { type: "number", min: "0" }),
                        height: new DOM.Element("input", { type: "number", min: "0" }),
                    };
                    const embed_scale = new DOM.Element("input", {
                        type: "range", min: "-1", max: "1", step: "0.25", value: "0",
                    }).listen("input", () => refresh_export("html", true));
                    const embed_theme = new DOM.Element("select", { name: "embed_theme" })
                        .add(new DOM.Element("option", { value: CONSTANTS.THEMES.LIGHT }).add("Light"))
                        .add(new DOM.Element("option", { value: CONSTANTS.THEMES.DARK }).add("Dark"))
                        .listen("change", (event) => {
                            ui.settings.set("export.embed.theme", event.target.value);
                            refresh_export("html", true);
                        });
                    embed_theme.element.value = ui.settings.get("export.embed.theme");
                    embed_options = new DOM.Div({ class: "options embed hidden" })
                        .add(new DOM.Element("label")
                            .add(fixed_size_checkbox)
                            .add("Fixed size")
                        )
                        .add(new DOM.Element("label").add("Width: ").add(embed_size.width))
                        .add(new DOM.Element("label").add("Height: ").add(embed_size.height))
                        .add(new DOM.Element("label").add("Scale: ").add(embed_scale))
                        .add(new DOM.Element("label").add("Theme:").add(embed_theme))
                        .add_to(port_pane);

                    const checkboxes = [
                        [centre_checkbox_tikzcd, "tikz-cd", "c"],
                        [centre_checkbox_typst, "fletcher", "c"],
                        [ampersand_replacement, "tikz-cd", "a"],
                        [cramped, "tikz-cd", "r"],
                        [standalone_checkbox, "tikz-cd", "s"],
                        [fixed_size_checkbox, "html", "f"],
                    ];
                    const shortcuts = [];
                    for (const [checkbox, format, key] of checkboxes) {
                        // Add a keyboard shortcut if applicable.
                        if (key !== null) {
                            const shortcut = {
                                key,
                                context: Shortcuts.SHORTCUT_PRIORITY.Always,
                            };
                            new DOM.Element("kbd", { class: "hint button" })
                                .add(Shortcuts.name([shortcut])).add_to(checkbox.parent);
                            shortcuts.push(ui.shortcuts.add([shortcut], () => {
                                const visible_options = port_pane
                                    .query_selector(".options:not(.hidden)");
                                if (visible_options !== null &&
                                    visible_options.contains(checkbox)) {
                                    checkbox.element.checked = !checkbox.element.checked;
                                    checkbox.dispatch(new Event("change"));
                                }
                            }));
                        }
                        // Update the settings when the checkbox changes.
                        checkbox.listen("change", () => {
                            ui.settings.set(
                                checkbox.get_attribute("data-setting"),
                                checkbox.element.checked,
                            );
                            refresh_export(format);
                        });
                        // Prevent the highlighted output from being deselected when changing a
                        // setting.
                        checkbox.listen(pointer_event("up"), (event) => event.preventDefault());
                    }

                    const update_embed_size = (dimension) => {
                        let value = parseFloat(embed_size[dimension].element.value);
                        if (Number.isNaN(value)) {
                            value = CONSTANTS.DEFAULT_EMBED_SIZE[dimension.toUpperCase()];
                        }
                        ui.settings.set(`export.embed.${dimension}`, value);
                        refresh_export("html", true);
                    };

                    for (const dimension of ["width", "height"]) {
                        const input = embed_size[dimension];
                        input.listen("input", () => update_embed_size(dimension));
                        // Only re-select the output text when we press Enter, so the inputs are
                        // not blurred whilst typing.
                        input.listen("keydown", (event) => {
                            if (event.key === "Enter") {
                                input.element.blur();
                                content.select_contents();
                            }
                        });
                    }

                    error = new DOM.Element("div", { class: "error hidden" }).add_to(port_pane);
                    warning = new DOM.Element("div", { class: "warning hidden" })
                        .add_to(port_pane);

                    note = new DOM.Div({ class: "note" }).add_to(port_pane);

                    content = new DOM.Div({ class: "code" })
                        .listen("dblclick", (event, element) => {
                            event.preventDefault();
                            new DOM.Element(element).select_contents();
                        }).add_to(port_pane);

                    // Insert text at the cursor in the `contenteditable`.
                    const insert_text = (text) => {
                        const selection = window.getSelection();
                        const range = selection.getRangeAt(0);
                        range.deleteContents();
                        range.insertNode(document.createTextNode(text));
                        selection.collapseToEnd();
                    };

                    // Display all fragments as normal text, without error or warning styles.
                    const hide_fragments = () => {
                        for (const fragment of textarea.query_selector_all(".fragment")) {
                            fragment.class_list.remove("error", "warning");
                        }
                    };

                    const diagnostic_kind_badge = (diagnostic) => {
                        const kind = typeof diagnostic.kwiver_kind === "string"
                            ? diagnostic.kwiver_kind
                            : "";
                        switch (kind) {
                            case "syntax":
                                return {
                                    label: "Syntax",
                                    class_name: "diagnostic-kind-syntax",
                                };
                            case "option":
                                return {
                                    label: "Option",
                                    class_name: "diagnostic-kind-option",
                                };
                            case "reference":
                                return {
                                    label: "Reference",
                                    class_name: "diagnostic-kind-reference",
                                };
                            case "base64":
                                return {
                                    label: "Base64",
                                    class_name: "diagnostic-kind-base64",
                                };
                            case "tikz":
                                return {
                                    label: "Import",
                                    class_name: "diagnostic-kind-import",
                                };
                            default:
                                return null;
                        }
                    };

                    const text_offset_to_line_column = (source, offset) => {
                        const text = typeof source === "string" ? source : "";
                        const target = Math.max(
                            0,
                            Math.min(text.length, Number.isInteger(offset) ? offset : 0),
                        );
                        let line = 1;
                        let column = 1;
                        for (let i = 0; i < target; ++i) {
                            if (text[i] === "\n") {
                                ++line;
                                column = 1;
                            } else {
                                ++column;
                            }
                        }
                        return { line, column };
                    };

                    const diagnostic_location_badge = (diagnostic, source) => {
                        const line = Number(diagnostic.kwiver_line);
                        const column = Number(diagnostic.kwiver_column);
                        const hasLine = Number.isInteger(line) && line > 0;
                        const hasColumn = Number.isInteger(column) && column > 0;
                        if (hasLine || hasColumn) {
                            if (hasLine && hasColumn) {
                                return { label: `L${line}:C${column}` };
                            }
                            if (hasLine) {
                                return { label: `L${line}` };
                            }
                            return { label: `C${column}` };
                        }

                        if (
                            diagnostic.range === null ||
                            typeof diagnostic.range !== "object" ||
                            typeof diagnostic.range.start !== "number"
                        ) {
                            return null;
                        }
                        const position = text_offset_to_line_column(
                            source,
                            Math.floor(diagnostic.range.start),
                        );
                        return { label: `L${position.line}:C${position.column}` };
                    };

                    const text_offset_to_dom_position = (root, offset) => {
                        const target = Math.max(0, Number.isInteger(offset) ? offset : 0);
                        const walker = document.createTreeWalker(
                            root,
                            NodeFilter.SHOW_TEXT,
                        );
                        let remaining = target;
                        let last = null;
                        let current = walker.nextNode();
                        while (current !== null) {
                            last = current;
                            const length = current.textContent.length;
                            if (remaining <= length) {
                                return { node: current, offset: remaining };
                            }
                            remaining -= length;
                            current = walker.nextNode();
                        }
                        if (last !== null) {
                            return { node: last, offset: last.textContent.length };
                        }
                        return { node: root, offset: 0 };
                    };

                    const focus_diagnostic_range = (range) => {
                        if (range === null || typeof range !== "object") {
                            return;
                        }
                        if (
                            typeof range.start !== "number" ||
                            typeof range.end !== "number"
                        ) {
                            return;
                        }

                        const text = textarea.element.textContent || "";
                        const textLength = text.length;
                        const startIndex = Math.max(0, Math.min(textLength, Math.floor(range.start)));
                        const endIndex = Math.max(
                            startIndex,
                            Math.min(textLength, Math.floor(range.end)),
                        );
                        const startPos = text_offset_to_dom_position(textarea.element, startIndex);
                        const endPos = text_offset_to_dom_position(textarea.element, endIndex);

                        try {
                            const selection = window.getSelection();
                            if (selection === null) {
                                return;
                            }
                            textarea.element.focus();
                            const caret = document.createRange();
                            caret.setStart(startPos.node, startPos.offset);
                            caret.setEnd(endPos.node, endPos.offset);
                            selection.removeAllRanges();
                            selection.addRange(caret);
                        } catch (_error) {
                            // Ignore selection failures in mixed contenteditable nodes.
                        }
                    };

                    // Parse the text in the `contenteditable` and load the resulting diagram.
                    const parse_text = () => {
                        import_diagnostic_navigation = null;
                        // Show the loading screen.
                        ui.element.query_selector(".loading-screen").class_list.remove("hidden");
                        hide_errors_and_warnings();
                        // We delay to make sure the loading screen has appeared.
                        delay(() => {
                            // Disable the input and button.
                            textarea.set_attributes({ contenteditable: "false" });
                            parse_button.set_attributes({ disabled: "" });
                            const text = textarea.element.textContent;
                            // Remove the existing diagram. This also clears the undo/redo history.
                            ui.clear_quiver("ui.port.import.clear");
                            // The following should never throw an error: any parse errors will be
                            // reported in `diagnostics`.
                            const { diagnostics } = ui.bridge_quiver.import(
                                ui,
                                format,
                                text,
                            );
                            // We delay before checking the diagnostics, because some diagnostics
                            // can only be generated after a delay, e.g. diagnostics for `shorten`,
                            // which depends on checking the lengths of edges.
                            delay(() => {
                                // Edges are shortened after initial rendering, so we may need to
                                // rerender them afterwards.
                                const runtime_by_id = ui.kwiver_runtime_cells_by_id();
                                if (runtime_by_id === null) {
                                    throw new Error("[kwiver-only] ui.port.import: runtime snapshot unavailable");
                                }
                                ui.view_all_cells().filter((cell) => {
                                    if (!cell.is_edge()) {
                                        return false;
                                    }
                                    const runtime_options =
                                        ui.kwiver_runtime_edge_options(cell, runtime_by_id);
                                    return runtime_options !== null
                                        && (runtime_options.shorten.source > 0
                                            || runtime_options.shorten.target > 0);
                                }).forEach((edge) => edge.render(ui));

                                // Display the diagnostics.
                                if (diagnostics.length > 0) {
                                    error.clear().add("The ").add(new DOM.Code("tikz-cd"))
                                        .add(" diagram was not imported " +
                                        "successfully, as an error was encountered when parsing:")
                                    warning.clear().add("Note that the imported ")
                                        .add(new DOM.Element("b").add("quiver"))
                                        .add(" diagram may not match the ")
                                        .add(new DOM.Code("tikz-cd"))
                                        .add(" diagram exactly, as certain issues " +
                                        "were encountered when parsing:");

                                    if (diagnostics.some((diagnostic) => {
                                        return isDiagnosticError(diagnostic);
                                    })) {
                                        error.class_list.remove("hidden");
                                    } else {
                                        import_success.class_list.remove("hidden");
                                    }
                                    if (diagnostics.some((diagnostic) => {
                                        return isDiagnosticWarning(diagnostic);
                                    })) {
                                        warning.class_list.remove("hidden");
                                    }
                                    const error_list = new DOM.Element("ul").add_to(error);
                                    const warning_list = new DOM.Element("ul").add_to(warning);

                                    // The most complicated part of rendering the diagnostics is
                                    // splitting the input text up into fragments so that we can
                                    // highlight the different parts associated to an error or
                                    // warning. This is done by identifying the endpoints of the
                                    // ranges of all the diagnostics, and splitting up into spans
                                    // representing each possible range (including those formed from
                                    // overlapping ranges).
                                    let endpoints = new Set([0, text.length]);
                                    const fragments_for_diagnostic = new Map();
                                    const diagnostics_for_fragment = new Map();
                                    const diagnostic_order = [];
                                    let selected_diagnostic = null;

                                    const clear_diagnostic_selection = () => {
                                        if (selected_diagnostic === null) {
                                            return;
                                        }
                                        if (selected_diagnostic.element) {
                                            selected_diagnostic.element.class_list
                                                .remove("selected");
                                        }
                                        for (const fragment of fragments_for_diagnostic
                                            .get(selected_diagnostic) || []
                                        ) {
                                            fragment.class_list.remove("selected");
                                        }
                                        selected_diagnostic = null;
                                    };

                                    const set_diagnostic_selection = (diagnostic) => {
                                        if (selected_diagnostic === diagnostic) {
                                            return;
                                        }
                                        clear_diagnostic_selection();
                                        selected_diagnostic = diagnostic;
                                        if (diagnostic.element) {
                                            diagnostic.element.class_list.add("selected");
                                        }
                                        for (const fragment of fragments_for_diagnostic
                                            .get(diagnostic) || []
                                        ) {
                                            fragment.class_list.add("selected");
                                        }
                                    };

                                    const highlight_diagnostic_fragments = (diagnostic) => {
                                        for (const fragment of fragments_for_diagnostic
                                            .get(diagnostic)
                                        ) {
                                            fragment.class_list.add("highlight");
                                        }
                                    };

                                    const clear_fragment_highlights = () => {
                                        for (const fragment of textarea
                                            .query_selector_all(".fragment.highlight")
                                        ) {
                                            fragment.class_list.remove("highlight");
                                        }
                                    };

                                    const activate_diagnostic = (diagnostic) => {
                                        set_diagnostic_selection(diagnostic);
                                        focus_diagnostic_range(diagnostic.range);
                                        const fragments = fragments_for_diagnostic
                                            .get(diagnostic) || [];
                                        if (fragments.length > 0) {
                                            fragments[0].element.scrollIntoView({
                                                block: "nearest",
                                                inline: "nearest",
                                            });
                                        }
                                    };

                                    const focus_and_activate_diagnostic = (diagnostic) => {
                                        if (diagnostic === null) {
                                            return;
                                        }
                                        if (diagnostic.element) {
                                            diagnostic.element.element.focus();
                                        }
                                        activate_diagnostic(diagnostic);
                                    };

                                    const navigate_diagnostic = (diagnostic, direction) => {
                                        const index = diagnostic_order.indexOf(diagnostic);
                                        if (index < 0) {
                                            return;
                                        }
                                        const nextIndex = Math.max(
                                            0,
                                            Math.min(
                                                diagnostic_order.length - 1,
                                                index + direction,
                                            ),
                                        );
                                        if (nextIndex === index) {
                                            return;
                                        }
                                        focus_and_activate_diagnostic(diagnostic_order[nextIndex]);
                                    };

                                    const primary_diagnostic_for_fragment = (fragment) => {
                                        const related = diagnostics_for_fragment.get(fragment) || [];
                                        if (related.length === 0) {
                                            return null;
                                        }
                                        if (
                                            selected_diagnostic !== null &&
                                            related.includes(selected_diagnostic)
                                        ) {
                                            return selected_diagnostic;
                                        }
                                        for (const diagnostic of related) {
                                            if (isDiagnosticError(diagnostic)) {
                                                return diagnostic;
                                            }
                                        }
                                        return related[0];
                                    };

                                    // Create the list items associated to the diagnostics.
                                    for (const diagnostic of diagnostics) {
                                        diagnostic_order.push(diagnostic);
                                        fragments_for_diagnostic.set(diagnostic, []);
                                        let { message, range } = diagnostic;
                                        if (range !== null) {
                                            endpoints.add(range.start);
                                            endpoints.add(range.end);
                                        }
                                        const li = new DOM.Element("li", {
                                            tabindex: "0",
                                        })
                                            .listen("mouseenter", () => {
                                            highlight_diagnostic_fragments(diagnostic);
                                        }).listen("focus", () => {
                                            highlight_diagnostic_fragments(diagnostic);
                                        }).listen("mouseleave", () => {
                                            clear_fragment_highlights();
                                        }).listen("blur", () => {
                                            clear_fragment_highlights();
                                        }).listen("click", () => {
                                            activate_diagnostic(diagnostic);
                                        }).listen("keydown", (event) => {
                                            if (event.key === "Enter" || event.key === " ") {
                                                event.preventDefault();
                                                activate_diagnostic(diagnostic);
                                            }
                                            if (event.key === "ArrowDown") {
                                                event.preventDefault();
                                                navigate_diagnostic(diagnostic, 1);
                                            }
                                            if (event.key === "ArrowUp") {
                                                event.preventDefault();
                                                navigate_diagnostic(diagnostic, -1);
                                            }
                                        });
                                        diagnostic.element = li;
                                        if (typeof message === "string") {
                                            message = [message];
                                        }
                                        const kind_badge = diagnostic_kind_badge(diagnostic);
                                        if (kind_badge !== null) {
                                            li.add(
                                                new DOM.Element("span", {
                                                    class: `diagnostic-kind ${kind_badge.class_name}`,
                                                }).add(kind_badge.label),
                                            ).add(" ");
                                        }
                                        const location_badge = diagnostic_location_badge(
                                            diagnostic,
                                            text,
                                        );
                                        if (location_badge !== null) {
                                            li.add(
                                                new DOM.Element("span", {
                                                    class: "diagnostic-location",
                                                }).add(location_badge.label),
                                            ).add(" ");
                                        }
                                        message.forEach((part) => li.add(part));
                                        if (isDiagnosticError(diagnostic)) {
                                            error.class_list.remove("hidden");
                                            error_list.add(li);
                                        } else {
                                            warning.class_list.remove("hidden");
                                            warning_list.add(li);
                                        }
                                    }
                                    // Sort the endpoints.
                                    endpoints = Array.from(endpoints);
                                    endpoints.sort((a, b) => a - b);
                                    // We deduplicate endpoints, so that if two ranges end at the
                                    // same position, we don't end up creating multiple fragments.
                                    // However, if there are fragments with zero length, we would
                                    // still like to display them for clarity. Therefore, after
                                    // sorting the `endpoints` array, we go through and check, for
                                    // each endpoint, whether there is a range of zero length at
                                    // that position. If there is, we add an extra index, so that,
                                    // in the next loop, there will be a zero width fragment.
                                    for (let i = 0; i < endpoints.length; ++i) {
                                        const endpoint = endpoints[i];
                                        for (const diagnostic of diagnostics) {
                                            const { range } = diagnostic;
                                            if (
                                                range !== null &&
                                                range.start === endpoint && range.end === endpoint
                                            ) {
                                                endpoints.splice(i, 0, endpoint);
                                                ++i;
                                                break;
                                            }
                                        }
                                    }
                                    // Create the spans associated to the diagnostic fragments, and
                                    // highlight them as necessary.
                                    textarea.clear();
                                    for (let i = 0; i < endpoints.length - 1; ++i) {
                                        const endpoint = endpoints[i];
                                        let substring = text.substring(endpoint, endpoints[i + 1]);
                                        const zero_width = substring.length === 0;
                                        const fragment = new DOM.Element("span", {
                                            class: "fragment"
                                        }).add(substring).listen("mouseenter", () => {
                                            for (const diagnostic of diagnostics_for_fragment
                                                .get(fragment)
                                            ) {
                                                if (diagnostic.element) {
                                                    diagnostic.element.class_list.add("highlight");
                                                }
                                            }
                                        }).listen("mouseleave", () => {
                                            for (const diagnostic of port_pane
                                                .query_selector_all("li.highlight")
                                            ) {
                                                diagnostic.class_list.remove("highlight");
                                            }
                                        }).listen("click", () => {
                                            focus_and_activate_diagnostic(
                                                primary_diagnostic_for_fragment(fragment),
                                            );
                                        });
                                        diagnostics_for_fragment.set(fragment, []);
                                        for (const diagnostic of diagnostics) {
                                            const { range } = diagnostic;
                                            if (range === null) {
                                                continue;
                                            }
                                            if (
                                                (range.start <= endpoint && range.end > endpoint) ||
                                                (zero_width && range.start === endpoint
                                                    && range.end === endpoint)
                                            ) {
                                                fragments_for_diagnostic
                                                    .get(diagnostic).push(fragment);
                                                diagnostics_for_fragment
                                                    .get(fragment).push(diagnostic);
                                                fragment.class_list.add(
                                                    isDiagnosticError(diagnostic) ?
                                                        "error" : "warning"
                                                );
                                            }
                                        }
                                        textarea.add(fragment);
                                    }
                                    const initial_diagnostic = diagnostics.find((diagnostic) => {
                                        return isDiagnosticError(diagnostic);
                                    }) || diagnostics[0] || null;
                                    if (initial_diagnostic !== null) {
                                        activate_diagnostic(initial_diagnostic);
                                    }
                                    import_diagnostic_navigation = {
                                        next: () => {
                                            if (selected_diagnostic === null) {
                                                focus_and_activate_diagnostic(
                                                    diagnostic_order[0] || null,
                                                );
                                                return;
                                            }
                                            navigate_diagnostic(selected_diagnostic, 1);
                                        },
                                        previous: () => {
                                            if (selected_diagnostic === null) {
                                                focus_and_activate_diagnostic(
                                                    diagnostic_order[0] || null,
                                                );
                                                return;
                                            }
                                            navigate_diagnostic(selected_diagnostic, -1);
                                        },
                                    };
                                } else {
                                    // If the parse was successful, i.e. there were no errors or
                                    // warnings, we close the import pane immediately.
                                    this.dismiss_port_pane(ui);
                                }
                                // Regardless of whether the parse was successful or not, we hide
                                // the loading screen once it has been concluded. We delay to ensure
                                // the diagram has been correctly laid out. However, this seems only
                                // partially successful with very large diagrams.
                                delay(() => {
                                    // Make the textarea editable again.
                                    textarea.set_attributes({ contenteditable: "true" });
                                    if (text.length > 0) {
                                        parse_button.remove_attributes("disabled");
                                    }
                                    ui.element.query_selector(".loading-screen").class_list
                                        .add("hidden");
                                });
                            });
                        });
                    };

                    // The `contenteditable` used for the tikz-cd input.
                    textarea = new DOM.Div({
                        // We would like to use "plaintext-only", but Firefox does not support it at
                        // the time of writing.
                        contenteditable: "true",
                        spellcheck: "false",
                        // Note that users must press Shift + Enter to insert a newline. This does
                        // not seem convenient to override, but users should mostly be pasting
                        // code so it should not matter significantly.
                    }).listen("input", () => {
                        import_diagnostic_navigation = null;
                        // If the user starts editing, we want to hide the warning/error
                        // highlighting, because they will no longer be correct once the text has
                        // been modified.
                        hide_fragments();
                        if (textarea.element.textContent.length > 0) {
                            parse_button.remove_attributes("disabled");
                        } else {
                            parse_button.set_attributes({ disabled: "" });
                        }
                    }).listen("keydown", (event) => {
                        if (event.key === "F8") {
                            event.preventDefault();
                            if (import_diagnostic_navigation !== null) {
                                if (event.shiftKey) {
                                    import_diagnostic_navigation.previous();
                                } else {
                                    import_diagnostic_navigation.next();
                                }
                            }
                            return;
                        }
                        // For some reason, `contenteditable` only inserts newlines when Shift +
                        // Enter is pressed. It does not seem possible to configure this behaviour,
                        // so we have to manually insert newlines.
                        if (event.key === "Enter") {
                            event.preventDefault();
                            // If the command key or control key are held, we trigger a parse of the
                            // text...
                            if (event.metaKey || event.ctrlKey) {
                                parse_text();
                            } else {
                                hide_fragments();
                                // ...otherwise, we insert a newline. This is easier said than done.
                                // There are two additional complexities. The first is that
                                // `textarea` is `pre-whitespace`, which does not display a newline
                                // if it is right at the end of the element. For this reason, in
                                // this situation, we insert an extra newline character. However, it
                                // is not trivial to work out if the caret is at the end of the
                                // element, because `textarea` is not a single text node, but may
                                // contain many `.fragment` spans. This is the reason for the
                                // complexity below.
                                const text = textarea.element.textContent;
                                const range = window.getSelection().getRangeAt(0);
                                const total_range = range.cloneRange();
                                total_range.selectNodeContents(textarea.element);
                                total_range.setEnd(range.startContainer, range.startOffset);
                                total_range.setEnd(range.endContainer, range.endOffset);
                                const caret = total_range.toString().length;
                                if (caret === text.length && !/\n$/.test(text)) {
                                    insert_text("\n");
                                }
                                insert_text("\n");
                            }
                        }
                    }).listen("paste", (event) => {
                        // We wish to import the diagram upon a paste event.
                        // If we rely on the default behaviour, the browser will insert rich text,
                        // which we do not want. Therefore, we paste manually.
                        event.preventDefault();
                        insert_text(event.clipboardData.getData("text/plain"));
                        parse_text();
                    }).add_to(port_pane);

                    parse_button = new DOM.Element("button").add("Import").listen("click", () => {
                        parse_text();
                    }).add_to(port_pane);

                    import_success = new DOM.Element("div", { class: "note" })
                        .add(new DOM.Code("tikz-cd"))
                        .add(" diagram imported successfully. Press ")
                        .add(new DOM.Element("kbd").add("Escape"))
                        .add(" to view the diagram.")
                        .add_to(port_pane);

                    ui.element.add(port_pane);

                    this.port = { shortcuts, embed_scale };
                } else {
                    // Find the existing import/export pane.
                    port_pane = ui.element.query_selector(".port");
                    latex_tip = port_pane.query_selector(".tip.tikz-cd");
                    typst_tip = port_pane.query_selector(".tip.typst");
                    warning = port_pane.query_selector("div.warning");
                    error = port_pane.query_selector("div.error");
                    latex_options = port_pane.query_selector(".options.latex");
                    typst_options = port_pane.query_selector(".options.typst");
                    embed_options = port_pane.query_selector(".options.embed");
                    note = port_pane.query_selector(".note");
                    content = port_pane.query_selector(".code");
                    textarea = port_pane.query_selector('div[contenteditable]');
                    parse_button = port_pane.query_selector('div[contenteditable] + button');
                    import_success = port_pane.query_selector("button + .note");
                }

                // Update the thumbs of the column/row separation sliders now that we can calculate
                // their widths.
                for (const axis of ["column", "row"]) {
                    const slider = this.sliders.get(`${axis}_sep`);
                    slider.thumbs[0].class_list.add("no-transition");
                    delay(() => {
                        slider.thumbs[0].set_value(slider.values());
                        delay(() => {
                            slider.thumbs[0].class_list.remove("no-transition");
                        }, 20); // A delay of 0 doesn't always appear to work for the second thumb.
                    });
                }

                // Reposition the error/warning messages depending on the tab.
                switch (kind) {
                    case "export":
                        port_pane.element.insertBefore(error.element, note.element);
                        port_pane.element.insertBefore(warning.element, note.element);
                        break;
                    case "import":
                        port_pane.add(error);
                        port_pane.add(warning);
                        break;
                }

                // Clear any existing errors, which do not persist between tabs.
                hide_errors_and_warnings();

                // Update the note.
                note.clear();
                if (kind === "import" && format === "tikz-cd") {
                    note.add("Paste a ").add(new DOM.Code("tikz-cd"))
                        .add(" diagram below to load it into ")
                        .add(new DOM.Element("b").add("quiver"))
                        .add(" ↴");
                }
                if (kind === "export") {
                    note.add("If you need to edit this diagram, you can open it again in ")
                        .add(new DOM.Element("b").add("quiver"))
                        .add(" using the URL below ↴");
                }

                // Update the import textarea/button.
                textarea.clear();
                textarea.set_attributes({ "contenteditable": "true" });
                parse_button.set_attributes({ disabled: "" });

                // Show/hide relevant UI elements.
                latex_tip.class_list.toggle("hidden", kind !== "export" || format !== "tikz-cd");
                typst_tip.class_list.toggle("hidden", kind !== "export" || format !== "fletcher");
                latex_options.class_list.toggle(
                    "hidden",
                    kind !== "export" || format !== "tikz-cd",
                );
                typst_options.class_list.toggle(
                    "hidden",
                    kind !== "export" || format !== "fletcher",
                );
                embed_options.class_list.toggle("hidden", kind !== "export" || format !== "html");
                const import_tikz_cd = kind !== "import" || format !== "tikz-cd";
                textarea.class_list.toggle("hidden", import_tikz_cd);
                parse_button.class_list.toggle("hidden", import_tikz_cd);

                for (const checkbox of port_pane.query_selector_all('input[type="checkbox"]')) {
                    if (ui.settings.get(checkbox.get_attribute("data-setting"))) {
                        checkbox.set_attributes({ checked: "" });
                    } else {
                        checkbox.remove_attributes("checked");
                    }
                }

                const [embed_width, embed_height] = embed_options
                    .query_selector_all('input[type="number"]');
                embed_width.element.value = ui.settings.get("export.embed.width");
                embed_height.element.value = ui.settings.get("export.embed.height");

                this.port.kind = kind;
                this.port.format = format;
                port_pane.class_list.remove("import", "export");
                port_pane.class_list.add(kind);

                if (kind === "export") {
                    refresh_export(format);
                } else {
                    content.clear();
                    delay(() => textarea.element.focus());
                }
                // Disable cell data editing while the import/export pane is visible.
                this.update(ui);
            } else {
                this.dismiss_port_pane(ui);
            }
        };

        // The import button.
        const import_from_tikz = Panel.create_button_with_shortcut(
            ui,
            "tikz-cd diagram",
            "tikz-cd",
            { key: "I", modifier: true, context: Shortcuts.SHORTCUT_PRIORITY.Always },
            () => {
                if (ui.settings.get("quiver.renderer") === "katex") {
                    display_port_pane("import", "tikz-cd");
                }
            },
        ).set_attributes({ class: "short katex-only" });

        // The export buttons.
        const export_to_latex = Panel.create_button_with_shortcut(
            ui,
            "LaTeX",
            "LaTeX",
            { key: "E", modifier: true, context: Shortcuts.SHORTCUT_PRIORITY.Always },
            () => {
                if (ui.settings.get("quiver.renderer") === "katex") {
                    display_port_pane("export", "tikz-cd");
                }
            },
        ).set_attributes({ class: "katex-only" });
        const export_to_typst = Panel.create_button_with_shortcut(
            ui,
            "Typst",
            "Typst",
            { key: "E", modifier: true, context: Shortcuts.SHORTCUT_PRIORITY.Always },
            () => {
                if (ui.settings.get("quiver.renderer") === "typst") {
                    display_port_pane("export", "fletcher");
                }
            }
        ).set_attributes({ class: "typst-only" });

        // Create the `<select>` for the current maths renderer.
        const renderer_select = new DOM.Element("select", { name: "renderer" })
            .listen("change", (event) => {
                const renderer = event.target.value;
                const envelope = kwiver_bridge_switch_renderer(ui.settings.renderer.name, renderer);
                if (!envelope) throw new Error("[kwiver-only] ui.renderer: switch failed");
                ui.set_renderer(renderer, true);
                if (envelope.result.length) {
                    const runtime = ui.kwiver_runtime_cells_by_id();
                    const cells = ui.kwiver_js_cells_by_id();
                    for (const id of envelope.result) {
                        UI.kwiver_apply_runtime_cell_snapshot(
                            ui, cells.get(id), runtime.get(id), "ui.renderer", false, false, false,
                        );
                    }
                    ui.panel.update(ui);
                }
                ui.view_all_cells().forEach((cell) => ui.panel.render_maths(ui, cell));
            });

        // Add the options to the `<select>`.
        for (const [renderer, text] of [["katex", "LaTeX"], ["typst", "Typst"]]) {
            const option = new DOM.Element("option").set_attributes({
                value: renderer
            }).add(text);
            renderer_select.add(option);
        }
        renderer_select.element.value = ui.settings.get("quiver.renderer");

        this.global = new DOM.Div({ class: "panel global" }).add(
            new DOM.Element("label").add("Renderer: ")
        ).add(renderer_select).add(
            new DOM.Element("label").add("Import: ").set_attributes({ "class": "katex-only" })
        ).add(import_from_tikz)
        .add(new DOM.Element("button", { class: "katex-only" }).add("Macros")
            .listen("click", () => {
                const pane = ui.macros_pane;
                const is_hidden = pane.class_list.contains("hidden");
                if (!this.dismiss_port_pane(ui)) {
                    ui.dismiss_pane();
                }
                if (is_hidden) {
                    pane.query_selector("textarea").element.value = ui.macro_text
                        ?? ui.macro_url_text ?? "";
                    pane.class_list.remove("hidden");
                    pane.query_selector('input[type="text"]').element.focus();
                }
            })
        ).add(
            new DOM.Element("label").add("Export: ")
        ).add(
            // The shareable link button.
            new DOM.Element("button").add("URL")
                .listen("click", () => {
                    display_port_pane("export", "base64");
                })
        ).add(
          // The embed button.
          new DOM.Element("button").add("HTML")
              .listen("click", () => {
                  display_port_pane("export", "html");
              })
        ).add(export_to_latex).add(export_to_typst);

        // Prevent propagation of pointer events when interacting with the global options.
        this.global.listen(pointer_event("down"), (event) => {
            if (event.button === 0) {
                event.stopImmediatePropagation();
            }
        });
    }

    /// Creates a UI button with an associated keyboard shortcut.
    static create_button_with_shortcut(ui, title, label, shortcut, action) {
        const button = new DOM.Element("button", { title })
            .add(label)
            .listen("click", action);
        ui.shortcuts.add([shortcut], (event) => {
            if (!button.element.disabled) {
                action(event);
                Shortcuts.flash(button);
            }
        });
        delay(() => {
            button.add(
                new DOM.Element("kbd", { class: "hint button" }).add(Shortcuts.name([shortcut]))
            );
        });
        return button;
    }

    // A helper function for creating a list of radio inputs with backgrounds drawn based
    // on `draw_edge` with various arguments. This allows for easily customising edges
    // with visual feedback.
    create_option_list(
        ui,
        wrapper,
        entries,
        name,
        classes,
        disabled,
        on_check,
        properties,
    ) {
        const options_list = new DOM.Div({ class: "options" });
        options_list.class_list.add(...classes);

        const create_option = (value, tooltip, data) => {
            const button = new DOM.Element("input", {
                type: "radio",
                name,
                value,
                title: tooltip,
            }).listen("change", (event, button) => {
                if (button.checked) {
                    this.unqueue_selected(ui);
                    const selected_edges = Array.from(ui.selection).filter(cell => cell.is_edge());
                    on_check(
                        selected_edges,
                        value,
                        data,
                        event.isTrusted || event.triggered_by_shortcut,
                        event.idempotent || false,
                    );
                    for (const edge of selected_edges) {
                        edge.render(ui);
                    }
                }
            });
            button.element.disabled = disabled;
            options_list.add(button);

            // We're going to create background images for the label alignment buttons
            // representing each of the alignments. We do this by creating SVGs so that
            // the images are precisely right.
            // We create two background images per button: one for the `:checked` version
            // and one for the unchecked version.
            const backgrounds = [];

            let { length, options, draw_label } = properties(data);

            // We use a custom pre-drawn SVG for the pullback/pushout button.
            if (options.style.name.startsWith("corner")) {
                button.set_style({
                    "background-image": ["", "un"].map((prefix) => {
                        return `url("icons/${
                            options.style.name.endsWith("inverse") ? "var-" : ""
                        }pullback-${prefix}checked.svg")`;
                    }).join(", ")
                });
                return button;
            }

            // Usually heads are drawn with zero length, but for epimorphisms, we need to have some
            // length so that the two arrowheads are spaced out appropriately. Thus, in this case,
            // we add an extra `head_width` to make sure they display properly.
            if (options.style.head.name === "epi") {
                length += CONSTANTS.LINE_SPACING + CONSTANTS.STROKE_WIDTH;
            }

            const arrow = new Arrow(
                new Shape.Endpoint(Point.zero()),
                new Shape.Endpoint(new Point(length, 0)),
            );

            // The size of the label.
            const LABEL_SIZE = 12;
            // How much smaller the placeholder box in the label position should be.
            const LABEL_MARGIN = 2;
            if (draw_label) {
                arrow.label = new Label();
                arrow.label.size = new Dimensions(LABEL_SIZE, LABEL_SIZE);
            }

            UI.update_style(arrow, options);
            const svg = arrow.svg;
            svg.set_attributes({ xmlns: DOM.SVGElement.NAMESPACE });

            for (const colour of ["black", "grey"]) {
                arrow.style.colour = colour;
                arrow.redraw();
                // The `style` transforms the position of the arrow, which we don't want here,
                // where we're trying to automatically position the arrows in the centre of the
                // buttons.
                svg.remove_attributes("style");
                if (draw_label) {
                    arrow.label.element.set_style({
                        width: `${LABEL_SIZE - LABEL_MARGIN * 2}px`,
                        height: `${LABEL_SIZE - LABEL_MARGIN * 2}px`,
                        margin: `${LABEL_MARGIN}px`,
                        background: colour,
                    });
                }
                backgrounds.push(`url("data:image/svg+xml;utf8,${
                    encodeURIComponent(svg.element.outerHTML)}")`);
            }
            button.set_style({ "background-image": backgrounds.join(", ") });

            return button;
        };

        let i = 0;
        for (const [value, tooltip, data, key = null, classes = []] of entries) {
            const option = create_option(value, tooltip, data);
            option.class_list.add(...classes);
            if (key !== null) {
                ui.shortcuts.add([{ key }], () => {
                    const is_focused = options_list.class_list.contains("focused");
                    if (!option.element.disabled) {
                        if (!options_list.class_list.contains("kbd-requires-focus") || is_focused) {
                            // When the list is focused, we allow the user to choose checked
                            // options for convenience. Obviously this should have no effect in
                            // terms of triggering that option, but may progress a selection.
                            // We leave it to the caller to distinguish between these cases using
                            // `event.idempotent`.
                            if (!option.element.checked || is_focused) {
                                const event = new Event("change");
                                // Trigger history changes even though it wasn't initiated by a user
                                // click.
                                event.triggered_by_shortcut = true;
                                event.idempotent = option.element.checked;
                                option.element.checked = true;
                                option.dispatch(event);
                                Shortcuts.flash(option);
                                // Prevent other elements from being triggered by the same key
                                // press.
                                return true;
                            }
                        }
                    }
                    return false;
                });
                // JavaScript's scoping is messed up.
                delay(((i) => (() => {
                    if (option.class_list.contains("hidden")) {
                        // Currently only one option is hidden: that for the inverse corner style.
                        // It uses the same keyboard shortcut as the default corner style, so we
                        // don't need to display a shortcut for it.
                        return;
                    }

                    const left = options_list.class_list.contains("vertical")
                        ? ((i % 2 === 0 && classes.includes("short"))
                            ? option.element.offsetWidth : 0)
                        : option.element.offsetLeft;
                    options_list.add(new DOM.Element("kbd", { class: "hint button" }, {
                        left: `${left}px`,
                        top: `${option.element.offsetTop}px`,
                    }).add(Shortcuts.name([{ key }])));
                }))(i));
            }
            ++i;
        }

        options_list.query_selector(`input[name="${name}"]`).element.checked = true;

        wrapper.add(options_list);

        return options_list;
    }

    /// Render the TeX contained in the label of a cell.
    render_maths(ui, cell) {
        const label = cell.element.query_selector(".label");
        if (label === null) {
            // The label will be null if the edge is invalid, which may happen when bad tikz-cd has
            // been parsed.
            return;
        }
        const render_label = () => cell.kwiver_render_label();
        const renderer = ui.settings.renderer.name;
        // A renderer switch can finish before an earlier SVG or font request.
        const stale = () => renderer !== ui.settings.renderer.name;
        const update_label_transformation = () => {
            if (stale()) return;
            if (cell.is_edge()) {
                // Resize the bounding box for the label.
                // In Firefox, the bounding rectangle for the KaTeX element seems to be sporadically
                // available, unless we render the arrow *beforehand*.
                cell.render(ui);
                let width = 0;
                let height = 0;
                switch (renderer) {
                    case "katex":
                        const katex_element = label.query_selector(".katex, .katex-error");
                        [width, height] = [
                            katex_element.element.offsetWidth, katex_element.element.offsetHeight
                        ];
                        break;
                    case "typst":
                        const typst_svg = label.query_selector(".typst-doc");
                        // Previously when rendering, we explicitly set the width and height
                        // attribute on the SVG.
                        if (typst_svg) {
                            [width, height] = [
                                parseInt(typst_svg.element.getAttribute("width")),
                                parseInt(typst_svg.element.getAttribute("height")),
                            ];
                        }
                        break;
                }
                cell.arrow.label.size = new Dimensions(
                    ...kwiver_bridge_label_size(false, width, height, ui.default_cell_size),
                );
                // Rerender the edge with the new label.
                cell.render(ui);
            } else {
                cell.recalculate_size(ui);

                // During import the runtime already knows about edges whose views do not
                // exist yet. The import pass renders them after registering all cells.
                if (!ui.buffer_updates && Number.isInteger(cell.kwiver_id)) {
                    const edges_to_render = ui.kwiver_require_runtime_transitive_dependency_cells(
                        [cell],
                        true,
                        "ui.label.resize.dependencies",
                    );
                    for (const edge of edges_to_render) {
                        edge.render(ui);
                    }
                }

                // If the cell is empty, we highlight it to make it easier to spot.
                cell.element.class_list.toggle("empty", render_label().trim() === "");
            }
        };

        switch (renderer) {
            case "katex":
                // Render the label with KaTeX.
                // Currently all errors are disabled, so we don't wrap this in a try-catch block.
                KaTeX.then((katex) => {
                    if (stale()) return;
                    katex.render(
                        render_label().replace(/\$/g, "\\$"),
                        label.element,
                        {
                            throwOnError: false,
                            errorColor: "var(--ui-error)",
                            macros: { ...ui.macros },
                            trust: (context) => ["\\href", "\\url", "\\includegraphics"]
                                .includes(context.command),
                        },
                    );
                    // KaTeX loads fonts as it needs them. After we call `render`, it will load the
                    // fonts it needs if they haven't already been loaded, then render the LaTeX
                    // asynchronously. If we calculate the label size immediately and the necessary
                    // fonts have not been loaded, the calculated dimensions will be incorrect.
                    // Therefore, we need to wait until all the fonts used in the document (i.e. the
                    // KaTeX-specific ones, which are the only ones that may not have been loaded
                    // yet) have been loaded.
                    document.fonts.ready.then(update_label_transformation);
                });
                break;

            case "typst":
                // First, show the raw Typst code as a placeholder. In practice, this will only be
                // visible when Typst is loading.
                label.clear().add(new DOM.Element("pre", { "class": "breathe" }).add(render_label()));
                update_label_transformation();
                // Render the label with Typst. then clause must got a svg(in text), not an error
                TypstQueue.render(render_label()).then((result) => {
                    if (stale()) return;
                    const template = new DOM.Element("template");
                    template.element.innerHTML = result;
                    const svg = new DOM.Element(template.element.content.firstChild);
                    // Remove extraneous HTML text, which are all generated to support text
                    // selection in the SVG (which we are not interested in).
                    svg.query_selector_all("foreignObject").forEach((node) => node.clear());
                    // Remove the `fill` attribute which prevents recolouring of the SVG.
                    svg.query_selector_all(".typst-text").forEach((node) => {
                        node.remove_attributes("fill");
                    });
                    label.element.replaceChildren(svg.element);
                    // Restore the bounding box.
                    const svg_dom = new DOM.Element(label.element.children[0]);
                    const bbox = svg_dom.element.getBBox();
                    svg_dom.set_attributes({
                        viewBox: [bbox.x, bbox.y, bbox.width, bbox.height].join(" "),
                        width: bbox.width,
                        height: bbox.height,
                    });
                    update_label_transformation();
                    // We can afford to hide the loading screen on the first render instead of the
                    // last, because rendering is almost instantaneous (it is loading Typst for the
                    // first time that takes a long time).
                    finish_loading();
                }).catch(() => {
                    if (stale()) return;
                    // Display a malformed label with the `.typst-error` class, like with KaTeX.
                    // This error must be handled outside of the Promise queue, because some visible
                    // hint should be provided for the user.
                    label.replace(new DOM.Div({ class: "typst-error" }).add(render_label()));
                    update_label_transformation();
                    finish_loading();
                });
                break;
        }
    };

    /// Update the panel state (i.e. enable/disable fields as relevant).
    update(ui) {
        const label_alignments = this.element.query_selector_all('input[name="label_alignment"]');
        const selection_state = ui.kwiver_require_runtime_selection_panel_state(
            null,
            "ui.panel.update",
        );

        // Multiple selection is always permitted, so the following code must provide sensible
        // behaviour for both single and multiple selections (including empty selections).
        const selection_contains_edge = selection_state.has_selected_edges;

        // Some elements of the panel are visible only when non-loop edges, or loop edges are
        // selected. If we haven't selected any edges (e.g. if we've just deselected everything by
        // clicking on the canvas, but haven't yet released the pointer), then we keep the state as
        // it is to avoid any un-aesthetic size changes while the panel disappears.
        if (selection_contains_edge) {
            const selection_contains_nonloop = selection_state.has_selected_nonloop_edges;
            const selection_contains_loop = selection_state.has_selected_loop_edges;
            // Disable transitions, so that slider thumbs do not appear to move when the are
            // revealed.
            if ((selection_contains_nonloop && !this.element.class_list.contains("nonloop"))
                || (selection_contains_loop && !this.element.class_list.contains("loop"))) {
                this.element.class_list.add("no-transition");
                delay(() => this.element.class_list.remove("no-transition"));
            }
            this.element.class_list.toggle("nonloop", selection_contains_nonloop);
            this.element.class_list.toggle("loop", selection_contains_loop);
        }

        // Modifying cells is not permitted when the export pane is visible.
        if (this.port === null) {
            // Default options (for when no edges/cells are selected). We only need to provide
            // defaults for inputs that display their state even when disabled.
            if (!selection_contains_edge) {
                this.label_input.element.value = "";
                this.element.query_selector(".colour-indicator").set_style({
                    background: Colour.black().css(),
                });
                for (const [property, slider] of this.sliders) {
                    let values = [0];
                    switch (property) {
                        case "label_position":
                            values = [50];
                            break;
                        case "length":
                            values = [0, 100];
                            break;
                        case "level":
                            values = [1];
                            break;
                    }
                    slider.thumbs.forEach((thumb, i) => {
                        thumb.set_value(values[i]);
                    });
                }
                if (!selection_state.has_selection) {
                    ui.element.query_selector(".label-input-container .colour-indicator")
                        .set_style({
                            background: Colour.black().css(),
                        });
                    ui.colour_picker.close();
                }
            }

            // Enable all the inputs iff we've selected at least one edge.
            this.element.query_selector_all('input:not([type="text"]), button')
                .forEach((input) => input.element.disabled = !selection_contains_edge);
            this.element.query_selector_all(".slider, .colour-indicator").forEach((element) => {
                element.class_list.toggle("disabled", !selection_contains_edge);
            });
            ui.element.query_selector(".label-input-container .colour-indicator")
                .class_list.toggle("disabled", !selection_state.has_selection);

            // Enable the label input if at least one cell has been selected.
            this.label_input.element.disabled = !selection_state.has_selection;
            if (this.label_input.element.disabled
                    && document.activeElement === this.label_input.element
            ) {
                // In Firefox, if the active element is disabled, then key
                // presses aren't registered, so we need to blur it manually.
                this.label_input.element.blur();
            }

            // A map from option names to values. If a value is `null`, that means that
            // there are multiple potential values, so we (in the case of radio buttons)
            // uncheck all such inputs or set them to an empty string (in the case of text
            // inputs).
            const values = new Map([
                ["{label}", selection_state.label],
                ["{label_colour}", selection_state.label_colour],
                ["label_alignment", selection_state.label_alignment],
                ["{label_position}", selection_state.label_position],
                ["{offset}", selection_state.offset],
                ["{curve}", selection_state.curve],
                ["{radius}", selection_state.radius],
                ["{angle}", selection_state.angle],
                ["{length}", selection_state.length],
                ["{level}", selection_state.level],
                ["edge-type", selection_state.edge_type],
                ["{colour}", selection_state.edge_colour],
                ["tail-type", selection_state.tail_type],
                ["body-type", selection_state.body_type],
                ["head-type", selection_state.head_type],
            ]);
            // Grid coordinates omit variable cell sizes and the rendered centres of curved edges.
            // Compare directions before rounding the common angle to a quarter turn.
            for (const cell of ui.selection) {
                if (!cell.is_edge()) {
                    continue;
                }
                const angle = cell.kwiver_render_angle();
                if (values.has("{edge_angle}") && values.get("{edge_angle}") !== angle) {
                    values.set("{edge_angle}", null);
                    break;
                }
                values.set("{edge_angle}", angle);
            }
            const all_edges_are_arrows = selection_state.all_edges_are_arrows;
            const corners = selection_state.corners;
            const inverse_corners = selection_state.inverse_corners;

            const get_input = (name, value) => {
                return this.element.query_selector(`input[name="${name}"][value="${value}"]`);
            };

            // Fill the consistent values for the inputs, checking and unchecking
            // radio buttons as relevant.
            for (const [name, value] of values) {
                const property = name.slice(1, -1);
                switch (name) {
                    case "{label}":
                        if (value === null || this.label_input.element.value !== value) {
                            // Most browsers handle resetting an input value with the same value
                            // nicely. However, Safari will reset the caret to the end of the input,
                            // so we need to guard on the value actually changing.
                            this.label_input.element.value = value !== null ? value : "";
                        }
                        break;
                    case "{label_colour}":
                        // Default to black.
                        this.label_colour = value || Colour.black();
                        // If we're currently picking a colour, then changing the selection should
                        // update the colour picker value; otherwise, we just update the colour
                        // indicator in the panel.
                        if (ui.colour_picker.is_targeting(ColourPicker.TARGET.Label)) {
                            ui.colour_picker.set_colour(ui, this.label_colour);
                        } else {
                            ui.element.query_selector(".label-input-container .colour-indicator")
                                .set_style({
                                    background: this.label_colour.css(),
                                });
                        }
                        break;
                    case "{edge_angle}":
                        const angle = value !== null ? value : 0;
                        for (const option of label_alignments) {
                            option.set_style({
                                transform: `rotate(${Math.round(2 * angle / Math.PI) * 90}deg)`
                            });
                        }
                        break;
                    case "{label_position}":
                        this.sliders.get(property).thumbs[0].set_value(value !== null ? value : 50);
                        break;
                    case "{offset}":
                    case "{curve}":
                    case "{radius}":
                    case "{angle}":
                    case "{level}":
                        this.sliders.get(property).thumbs[0].set_value(value !== null ? value : 0);
                        break;
                    case "{length}":
                        const thumbs = this.sliders.get("length").thumbs;
                        thumbs[0].set_value(value !== null ? value.source : 0);
                        thumbs[1].set_value(value !== null ? 100 - value.target : 100);
                        break;
                    case "{colour}":
                        // This case is analogous to `"{label_colour}"` above.
                        // Default to black.
                        this.colour = value || Colour.black();
                        // If we're currently picking a colour, then changing the selection should
                        // update the colour picker value; otherwise, we just update the colour
                        // indicator in the panel.
                        if (ui.colour_picker.is_targeting(ColourPicker.TARGET.Edge)) {
                            ui.colour_picker.set_colour(ui, this.colour);
                        } else {
                            this.element.query_selector(".colour-indicator").set_style({
                                background: this.colour.css(),
                            });
                        }
                        break;
                    default:
                        this.element.query_selector_all(
                            `input[name="${name}"]:checked`
                        ).forEach((input) => input.element.checked = false);
                        // If there are multiple selected values, we don't check any input.
                        if (value !== null) {
                            // Check any input for which there is a canonical choice of value.
                            const selected_input = get_input(name, value);
                            // `selected_input` will never be `null`, unless we have loaded a
                            // diagram with an option we do not support in the current version of
                            // quiver. This ought not to happen in practice, as users will typically
                            // be using the latest version of quiver.
                            if (selected_input !== null) {
                                selected_input.element.checked = true;
                            }
                        }
                        break;
                }
            }

            // If the arrow edge type isn't selected, we select the (disabled) default tail, body,
            // and head styles. This means that when the arrow edge type option is selected, the
            // default arrow style will be selected, rather than whatever was last selected by the
            // user.
            if (!get_input("edge-type", "arrow").element.checked) {
                get_input("tail-type", "none").element.checked = true;
                get_input("body-type", "solid").element.checked = true;
                get_input("head-type", "arrowhead").element.checked = true;
            }

            // Display the relevant pullback/pushout button.
            const corner_button = this.element
                .query_selector(`input[name="edge-type"][value="corner"]`);
            const corner_inverse_button = this.element
                .query_selector(`input[name="edge-type"][value="corner-inverse"]`);
            let [reveal, hide] = [corner_button, corner_inverse_button];
            if (
                inverse_corners > corners
                    || inverse_corners >= corners
                        // Pick the user's preference if there isn't a clear choice.
                        && ui.settings.get("diagram.var_corner")
            ) {
                [reveal, hide] = [corner_inverse_button, corner_button];
            }
            reveal.class_list.remove("hidden");
            hide.class_list.add("hidden");
            reveal.element.disabled = false;
            // When we press `P` when neither corner style is selected, we want to select the
            // style that is currently visible. However, both have event listeners and so the
            // default style will take priority, unless we disable it initially. It is only
            // disabled while neither style is selected (because the hidden inputs must
            // receive keyboard events to toggle between the two styles).
            hide.element.disabled = !reveal.element.checked;

            // Enable/disable the arrow style buttons.
            for (const input of this.element.query_selector_all(".arrow-style input")) {
                input.element.disabled = !all_edges_are_arrows;
            }
            // Enable/disable the the curve, length, and level sliders.
            for (const slider of this.element.query_selector_all(".arrow-style .slider")) {
                slider.class_list.toggle("disabled", !all_edges_are_arrows);
            }

            // Show/hide the endpoint positioning source/target checkboxes.
            // For now, the only cells whose shapes are not points are vertices. So we only need to
            // display this option for arrows that point to arrows that have a vertex as their
            // source or target.
            const ep_source_visible = selection_state.endpoint_positioning_source_visible;
            const ep_target_visible = selection_state.endpoint_positioning_target_visible;
            const endpoint_positioning = this.element.query_selector("#endpoint-positioning");
            endpoint_positioning.class_list.toggle("hidden",
                !ep_source_visible && !ep_target_visible);
            const ep_source = endpoint_positioning.query_selector('label:first-of-type');
            ep_source.class_list.toggle("hidden", !ep_source_visible);
            ep_source.query_selector('input[type="checkbox"]').element.checked =
                ep_source_visible && selection_state.endpoint_positioning_source_checked;
            const ep_target = endpoint_positioning.query_selector('label:last-of-type');
            ep_target.class_list.toggle("hidden", !ep_target_visible);
            ep_target.query_selector('input[type="checkbox"]').element.checked =
                ep_target_visible && selection_state.endpoint_positioning_target_checked;
        } else {
            // Disable all the inputs.
            this.element.query_selector_all("input, button")
                .forEach((input) => input.element.disabled = true);
        }

        // The panel size is not fixed, since we hide some options depending on the edge (e.g. the
        // edge alignment checkboxes), so we need to resize the panel after updating it.
        this.update_position();
    }

    /// Hide the panel off-screen.
    hide(ui) {
        if (ui.colour_picker.is_targeting(ColourPicker.TARGET.Edge)) {
            ui.colour_picker.close();
        }
        this.element.class_list.add("hidden");
        this.defocus_inputs();
    }

    /// Hide the panel and label input if no relevant cells are selected.
    hide_if_unselected(ui) {
        if (!ui.selection_contains_edge()) {
            this.hide(ui);
        }
        if (ui.selection.size === 0) {
            this.label_input.parent.class_list.add("hidden");
            ui.colour_picker.close();
        }
    }

    /// Focuses and selects all the text in the label input.
    focus_label_input() {
        const input = this.label_input.element;
        input.focus();
        input.setSelectionRange(0, input.value.length);
    }

    /// Defocuses any elements that have been focused via the keyboard.
    defocus_inputs() {
        for (const element of this.element.query_selector_all(".focused")) {
            element.class_list.remove("focused");
        }
        const next_to_focus = this.element.query_selector(".next-to-focus");
        if (next_to_focus !== null) {
            next_to_focus.class_list.remove("next-to-focus");
        }
        this.element.query_selector(".kbd-requires-focus").class_list.add("next-to-focus");
    }

    /// Unqueue any selected cell, typically after a user action affecting the cells in the
    /// selection.
    unqueue_selected(ui) {
        for (const element of ui.element.query_selector_all(".cell.selected kbd.queue")) {
            element.class_list.remove("queue");
        }
    }

    /// Centre the panel vertically.
    update_position() {
        const panel_height
            = this.element.query_selector(".wrapper").bounding_rect().height;
        const document_height = document.body.offsetHeight;
        const top_offset = Math.max(document_height - panel_height - 16 * 2, 0) / 2;
        this.element.set_style({
            "margin-top": `${top_offset}px`,
            // The bottom margin is not required for correct spacing, but is required so that the
            // bottom area does not capture pointer events.
            "margin-bottom": `${top_offset}px`,
        });
    }

    /// Dismiss the import/export pane, if it is shown.
    dismiss_port_pane(ui) {
        if (this.port !== null) {
            ui.element.query_selector(".port").remove();
            for (const id of this.port.shortcuts) {
                ui.shortcuts.remove(id);
            }
            this.port = null;
            ui.switch_mode(UIMode.default);
            this.update(ui);
            return true;
        }
        return false;
    }

    /// Adjust the value of any selected sliders.
    modify_sliders(delta) {
        let any_focused = false;
        for (const slider of this.sliders.values()) {
            if (slider.class_list.contains("focused")) {
                const thumb = slider.thumbs.find((thumb) => thumb.class_list.contains("focused"));
                thumb.set_value(thumb.value + slider.step * delta, true);
                if (slider.class_list.contains("symmetric")) {
                    thumb.symmetrise();
                }
                any_focused = true;
            }
        }
        return any_focused;
    }
}

/// The handler for keyboard shortcuts. This handles just the control flow, and not the physical
/// buttons triggering any shortcuts.
class Shortcuts {
    constructor(ui) {
        // A map from keys to the shortcuts to which they correspond.
        this.shortcuts = new Map();

        // An identifier for shortcuts, used to allow the caller to delete shortcuts.
        this.next_id = 0;

        // Handle global key presses (such as, but not exclusively limited to, keyboard shortcuts).
        const handle_shortcut = (type, event) => {
            // Ignore everything in embedded mode.
            if (ui.in_mode(UIMode.Embedded)) {
                return;
            }

            // Many keyboard shortcuts are only relevant when we're not midway
            // through typing in an input, which should capture key presses.
            const editing_input = ui.input_is_active();

            // On Mac OS X, holding the Command key seems to override the usual capitalisation
            // modifier that holding Shift does. This is inconsistent with other operating systems,
            // so we override it manually here.
            const key = event.key.toLowerCase();

            if (this.shortcuts.has(key)) {
                for (const shortcut of this.shortcuts.get(key)) {
                    if (
                        (shortcut.shift === null || event.shiftKey === shortcut.shift
                            || (key === "shift" && event.shiftKey === (type === "keydown")))
                            && (shortcut.modifier === null
                                || (event.metaKey
                                    || (event.ctrlKey && !Shortcuts.is_Apple_platform()))
                                        === shortcut.modifier
                                || ["control", "meta"].includes(key))
                    ) {
                        const effect = () => {
                            let prevent_others = false;
                            // Trigger the shortcut effect.
                            const action = shortcut[{ keydown: "action", keyup: "unaction" }[type]];
                            if (action !== null) {
                                // Only trigger the action if the associated button is not
                                // disabled.
                                const enabled = shortcut.button !== null
                                    && !shortcut.button.element.disabled;
                                if (shortcut.button === null || enabled) {
                                    prevent_others = action(event);
                                }
                                // The button might be disabled by `action`, but we still want
                                // to trigger the visual indication if it was enabled when
                                // activated.
                                if (enabled) {
                                    // Give some visual indication that the action has
                                    // been triggered.
                                    Shortcuts.flash(shortcut.button);
                                }
                            }
                            return prevent_others;
                        };

                        if (!editing_input && !ui.in_mode(UIMode.Modal)
                            || shortcut.context === Shortcuts.SHORTCUT_PRIORITY.Always)
                        {
                            event.preventDefault();
                            if (effect()) {
                                break;
                            }
                        } else if (!ui.in_mode(UIMode.Modal) && type === "keydown") {
                            // If we were editing an input, and the keyboard shortcut doesn't
                            // trigger in that case, then if the keyboard shortcut is deemed
                            // to have had no effect on the input, we either:
                            // (a) Trigger the keyboard shortcut effect (if the `context` is
                            //     `Defer`).
                            // (b) Trigger an animation on the input, to signal to the
                            //     user that the input is the one receiving the keyboard
                            //     shortcut.
                            const input = document.activeElement;
                            const [value, selectionStart, selectionEnd]
                                = [input.value, input.selectionStart,  input.selectionEnd];
                            setTimeout(() => {
                                if (input.value === value
                                    && input.selectionStart === selectionStart
                                    && input.selectionEnd === selectionEnd)
                                {
                                    if (shortcut.context === Shortcuts.SHORTCUT_PRIORITY.Defer) {
                                        effect();
                                    } else {
                                        // Give some visual indication that the input stole the
                                        // keyboard focus.
                                        Shortcuts.flash(new DOM.Element(input));
                                    }
                                }
                            }, 8);
                        }
                    }
                }
            }
        };

        // Handle global key presses and releases.
        for (const type of ["keydown", "keyup"]) {
            document.addEventListener(type, (event) => {
                handle_shortcut(type, event);
            });
        }
    }

    // Associate an action to a keyboard shortcut. Multiple shortcuts can be associated to a single
    // action, making it easier to facilitate different keyboard layouts.
    add(combinations, action, button = null, unaction = null) {
        for (const shortcut of combinations) {
            // We prefer to be case-insensitive due to differences in OS behaviour (see comment
            // above).
            const key = shortcut.key.toLowerCase();
            if (!this.shortcuts.has(key)) {
                this.shortcuts.set(key, []);
            }
            this.shortcuts.get(key).push({
                id: this.next_id,
                // `null` means we don't care about whether the modifier key
                // is pressed or not, so we need to special case it.
                modifier: shortcut.modifier !== null ? (shortcut.modifier || false) : null,
                shift: shortcut.shift !== null ? (shortcut.shift || false) : null,
                // The function to call when the shortcut is triggered.
                action,
                // The function to call (if any) when the shortcut is released.
                unaction,
                context: shortcut.context || Shortcuts.SHORTCUT_PRIORITY.Conservative,
                button,
            });
        }
        return this.next_id++;
    }

    // Remove all actions associated to a shortcut ID.
    remove(id) {
        for (const [key, shortcuts] of this.shortcuts) {
            this.shortcuts.set(key, shortcuts.filter((shortcut) => shortcut.id !== id));
        }
    }

    /// Returns whether this is likely to be an Apple platform or not, which determines what style
    /// of keyboard shortcut we will display.
    static is_Apple_platform() {
        return /^(Mac|iPhone|iPod|iPad)/.test(navigator.platform);
    }

    /// Returns the names of each of the keys involved in the key combinations. This is not intended
    /// to be called directly, but instead by `name` and `element`.
    static components(combinations) {
        // By default, we display "Ctrl" and "Shift" as modifier keys, as most
        // operating systems use this to initiate keyboard shortcuts. For Mac
        // and iOS, we switch to displaying "⌘" and "⇧". However, both keys
        // (on any operating system) work with the shortcuts: this is simply
        // used to work out what to display.
        const is_Apple_platform = Shortcuts.is_Apple_platform();

        const shortcuts_keys = [];
        for (const shortcut of combinations) {
            // Format the keyboard shortcut to make it discoverable in the toolbar.
            let key = shortcut.key;
            if (/^[a-z]$/.test(key)) {
                // Upper case any letter key.
                key = key.toUpperCase();
            }
            const symbols = {
                Backspace: "⌫",
                Tab: "⇥",
                Enter: "↵",
                Shift: "⇧",
                Escape: "esc",
                " ": "        ",
                ArrowLeft: "←",
                ArrowDown: "↓",
                ArrowRight: "→",
                ArrowUp: "↑",
                Delete: "del",
                Control: "ctrl",
                Alt: "alt",
            };
            key = symbols[key] || key;
            const shortcut_keys = [key];
            if (shortcut.modifier) {
                shortcut_keys.unshift(is_Apple_platform ? "⌘" : "ctrl");
            }
            if (shortcut.shift) {
                shortcut_keys.unshift(is_Apple_platform ? "⇧" : "shift");
            }
            shortcuts_keys.push(shortcut_keys);
        }

        return shortcuts_keys;
    }

    /// Fills `element` with a series of `kbd` elements, representing the key combinations.
    static element(element, combinations) {
        const components = Shortcuts.components(combinations);
        for (let i = 0; i < components.length; ++i) {
            for (const key of components[i]) {
                element.add(new DOM.Element("kbd").add(key));
            }
            if (i + 1 < components.length) {
                element.add(",");
            }
        }
        return element;
    }

    /// Return the name of a keyboard shortcut, to display to the user.
    static name(combinations) {
        const components = Shortcuts.components(combinations);
        return components.map((shortcut_keys) => {
            return shortcut_keys.join(Shortcuts.is_Apple_platform() ? "" : "+");
        }).slice(0, 1).join("/");
    }

    /// Trigger a "flash" animation on an element, typically in response to its corresponding
    /// keyboard shortcut being triggered.
    static flash(button) {
        // If the button is hidden, we will try to flash a parent.
        if (button.element.offsetParent === null
            && button.parent.class_list.contains("subtoolbar")) {
            this.flash(button.parent.parent);
            return;
        }
        button.class_list.remove("flash");
        // Removing a class and instantly adding it again is going to be ignored by
        // the browser, so we need to trigger a reflow to get the animation to
        // retrigger.
        void button.element.offsetWidth;
        button.class_list.add("flash");
    }
}

/// Defines the contexts in which a keyboard shortcut may trigger.
Shortcuts.SHORTCUT_PRIORITY = new Enum(
    "SHORTCUT_PRIORITY",
    // Triggers whenever the keyboard shortcut is held.
    "Always",
    // Triggers when an input is not focused, or if the shortcut
    // has no effect on the input.
    "Defer",
    // Triggers when an input is not focused.
    "Conservative",
);

/// The toolbar, providing shortcuts to useful actions. This handles both the physical
/// toolbar buttons and the keyboard shortcuts.
class Toolbar {
    constructor() {
        /// The toolbar element.
        this.element = null;
    }

    initialise(ui) {
        this.element = new DOM.Div({ class: "toolbar" })
            .listen(pointer_event("down"), (event) => {
                if (event.button === 0) {
                    event.stopImmediatePropagation();
                }
            });

        const add_action = (label, name, combinations, action, element = this.element) => {
            const shortcut_name = Shortcuts.name(combinations);

            const button = new DOM.Element("button", { class: "action", "data-name": name })
                .add(new DOM.Element("span", { class: "symbol" }).add(
                    new DOM.Element("img", { src: `icons/${name}.svg` })
                ))
                .add(new DOM.Element("span", { class: "name" }).add(label))
                .add(new DOM.Element("span", { class: "shortcut" }).add(shortcut_name))
                .listen(pointer_event("down"), (event) => {
                    if (event.button === 0) {
                        event.stopImmediatePropagation();
                    }
                })

            const trigger_action_and_update_toolbar = (event) => {
                action.call(button, event);
                ui.toolbar.update(ui);
            };

            button.listen("click", trigger_action_and_update_toolbar);

            ui.shortcuts.add(combinations, trigger_action_and_update_toolbar, button);

            element.add(button);
            return button;
        };

        const add_subtoolbar = (label, name) => {
            const action = add_action(label, name, [], () => {});
            action.class_list.add("dropdown");
            const subtoolbar = new DOM.Div({ class: "subtoolbar" });
            action.listen("mouseenter", () => {
                // Prevent flashing when the actions in the subtoolbar are revealed.
                subtoolbar.query_selector_all(".action.flash").forEach((subaction) => {
                    subaction.class_list.remove("flash");
                });
            });
            action.add(subtoolbar);
            return subtoolbar;
        };

        // Add all of the toolbar buttons.

        // "Saving" updates the URL to reflect the current diagram.
        add_action(
            "Save",
            "save",
            [{ key: "S", modifier: true, context: Shortcuts.SHORTCUT_PRIORITY.Always }],
            () => ui.save_diagram(),
        );

        add_action(
            "Undo",
            "undo",
            [{ key: "Z", modifier: true, context: Shortcuts.SHORTCUT_PRIORITY.Defer }],
            () => {
                ui.history.undo(ui);
            },
        );

        add_action(
            "Redo",
            "redo",
            [{ key: "Z", modifier: true, shift: true, context: Shortcuts.SHORTCUT_PRIORITY.Defer }],
            () => {
                ui.history.redo(ui);
            },
        );

        const select = add_subtoolbar("Select", "select");

        add_action(
            "All",
            "select-all",
            [{ key: "A", modifier: true, context: Shortcuts.SHORTCUT_PRIORITY.Defer }],
            () => {
                ui.kwiver_select_all_runtime("ui.select.all");
            },
            select,
        );
        add_action(
            "Connected",
            "select-connected",
            [{ key: "C", modifier: true, shift: true,
                context: Shortcuts.SHORTCUT_PRIORITY.Always }],
            () => {
                ui.kwiver_select_connected_runtime("ui.select.connected");
            },
            select,
        );
        add_action(
            "Deselect",
            "deselect-all",
            [{ key: "A", modifier: true, shift: true, context: Shortcuts.SHORTCUT_PRIORITY.Defer }],
            () => {
                ui.deselect();
                ui.panel.hide(ui);
                ui.panel.label_input.parent.class_list.add("hidden");
                ui.colour_picker.close();
            },
            select,
        );
        add_action(
            "Delete",
            "delete",
            [
                { key: "Backspace" },
                { key: "Delete" },
            ],
            () => {
                const delete_cells = ui.kwiver_require_runtime_transitive_dependency_cells(
                    ui.selection,
                    false,
                    "ui.toolbar.delete_closure",
                );
                ui.history.add(ui, [{
                    kind: "delete",
                    cells: delete_cells,
                }], true);
                ui.panel.update(ui);
            },
        );

        const transform = add_subtoolbar("Transform", "transform");
        const add_transform = (label, name, position, angle, reflect = false) => {
            add_action(label, name, [], () => {
                const bounds = ui.view_bounding_rect();
                if (bounds === null) {
                    return;
                }
                const [[x_min, y_min], [x_max, y_max]] = bounds;
                const displacements = ui.view_vertices().map((vertex) => {
                    const from = vertex.position;
                    const [x, y] = position({
                        left: from.x - x_min,
                        right: x_max - from.x,
                        top: from.y - y_min,
                        bottom: y_max - from.y,
                    });
                    return { vertex, from, to: new Position(x_min + x, y_min + y) };
                });

                const runtime_by_id = ui.kwiver_runtime_cells_by_id();
                if (runtime_by_id === null) {
                    throw new Error(`[kwiver-only] ui.toolbar.${name}: runtime snapshot unavailable`);
                }
                const edges = ui.view_edges();
                const angles = [];
                for (const edge of edges) {
                    const loop = ui.kwiver_runtime_edge_is_loop(edge, runtime_by_id);
                    const options = ui.kwiver_runtime_edge_options(edge, runtime_by_id);
                    if (loop === null || options === null) {
                        throw new Error(`[kwiver-only] ui.toolbar.${name}: runtime edge snapshot invalid`);
                    }
                    if (loop) {
                        angles.push({ edge, from: options.angle, to: angle(options.angle) });
                    }
                }

                const actions = [{ kind: "move", displacements }];
                if (reflect) {
                    // Reversing a loop would also change its angle after undo restores it.
                    actions.push({ kind: "flip", cells: edges });
                }
                actions.push({ kind: "angle", angles });
                ui.history.add(ui, actions, true);
            }, transform);
        };

        const flip_hor = (angle) => 180 - angle;
        const rotate_acw = (angle) => angle - 90 < -180 ? angle + 270 : angle - 90;
        add_transform("Flip hor.", "flip-hor", ({ right, top }) => [right, top], flip_hor, true);
        add_transform("Flip ver.", "flip-ver", ({ left, bottom }) => [left, bottom],
            (angle) => -angle, true);
        add_transform("Flip diag.", "flip-diag-nw", ({ bottom, right }) => [bottom, right],
            (angle) => flip_hor(rotate_acw(angle)), true);
        add_transform("Flip diag.", "flip-diag-ne", ({ top, left }) => [top, left],
            (angle) => rotate_acw(flip_hor(angle)), true);
        add_transform("Rotate", "rotate-cw", ({ bottom, left }) => [bottom, left],
            (angle) => rotate_acw(rotate_acw(rotate_acw(angle))));
        add_transform("Rotate", "rotate-acw", ({ top, right }) => [top, right], rotate_acw);

        add_action(
            "Centre view",
            "centre-view",
            [{ key: "G" }],
            () => {
                // If the focus point is focused, we centre on it; otherwise we centre on the
                // selection, or the entire quiver if no cells are selected.
                if (ui.element.query_selector(".focus-point.focused")) {
                    ui.pan_to(ui.centre_offset_from_position(ui.focus_position));
                } else {
                    ui.centre_view();
                }
            },
        );

        add_action(
            "Zoom out",
            "zoom-out",
            [{ key: "-", modifier: true, context: Shortcuts.SHORTCUT_PRIORITY.Always }],
            () => {
                ui.pan_view(Offset.zero(), -0.25);
            },
        );

        add_action(
            "Zoom in",
            "zoom-in",
            [{ key: "=", modifier: true, context: Shortcuts.SHORTCUT_PRIORITY.Always }],
            () => {
                ui.pan_view(Offset.zero(), 0.25);
            },
        );

        add_action(
            "Reset zoom",
            "reset-zoom",
            // We'd like to display the current zoom level, so we use a slight hack: we set the
            // "key" to be the zoom level: this will never be triggered by a shortcut, because there
            // is no key called "100%" or similar. However, the text will then display underneath
            // the button as desired.
            [{ key: "100%" }],
            () => {
                ui.scale = 0;
                ui.pan_view(Offset.zero());
            },
        );

        add_action(
            "Hide grid",
            "hide-grid",
            [{ key: "H", modifier: false, context: Shortcuts.SHORTCUT_PRIORITY.Defer }],
            function () {
                ui.grid.class_list.toggle("hidden");
                const hidden = ui.grid.class_list.contains("hidden");
                this.query_selector(".name").replace(
                    (hidden ? "Show" : "Hide") + " grid"
                );
            },
        );

        const settings = add_subtoolbar("Settings", "settings");

        add_action(
            "Show hints",
            "show-hints",
            [{
                key: "H", modifier: true, shift: true, context: Shortcuts.SHORTCUT_PRIORITY.Always
            }],
            function () {
                ui.element.class_list.toggle("show-hints");
                const hidden = !ui.element.class_list.contains("show-hints");
                this.query_selector(".name").replace(
                    (hidden ? "Show" : "Hide") + " hints"
                );
            },
            settings,
        );

        add_action(
            "Show queue",
            "show-queue",
            [],
            function () {
                ui.element.class_list.toggle("show-queue");
                const hidden = !ui.element.class_list.contains("show-queue");
                this.query_selector(".name").replace(
                    (hidden ? "Show" : "Hide") + " queue"
                );
            },
            settings,
        );

        const autosave_action = add_action(
            "Autosave",
            "autosave-on",
            [],
            () => {
                const autosave = !ui.settings.get("quiver.autosave");
                ui.settings.set("quiver.autosave", autosave);
                ui.start_new_history = autosave;
                if (autosave) {
                    ui.save_diagram(false);
                }
                update_autosave_action();
            },
            settings,
        );
        const update_autosave_action = () => {
            const autosave = ui.settings.get("quiver.autosave");
            autosave_action.query_selector(".name").replace(
                autosave ? new DOM.Element("s").add("Autosave") : "Autosave",
            );
            autosave_action.query_selector(".symbol img").set_attributes({
                src: `icons/autosave-${autosave ? "off" : "on"}.svg`,
            });
        };
        update_autosave_action();

        add_action(
            "Shortcuts",
            "shortcuts",
            [{
                key: "/", modifier: true, context: Shortcuts.SHORTCUT_PRIORITY.Always
            }],
            () => {
                const hidden = ui.element.query_selector("#keyboard-shortcuts-pane").class_list
                    .contains("hidden");
                ui.dismiss_pane();
                ui.element.query_selector("#keyboard-shortcuts-pane").class_list
                    .toggle("hidden", !hidden);
                ui.element.query_selector(".version").class_list.add("hidden");
            },
        );

        add_action(
            "About",
            "about",
            [],
            () => {
                const hidden = ui.element.query_selector("#about-pane").class_list
                    .contains("hidden");
                ui.dismiss_pane();
                ui.element.query_selector("#about-pane").class_list.toggle("hidden", !hidden);
                ui.element.query_selector(".version").class_list.toggle("hidden", !hidden);
            },
        );

        add_action(
            "Dark theme",
            "dark-theme",
            [],
            () => {
                ui.switch_theme(ui.theme === CONSTANTS.THEMES.DARK
                    ? CONSTANTS.THEMES.LIGHT : CONSTANTS.THEMES.DARK);
                ui.settings.set("quiver.theme", ui.theme);
            },
            settings,
        );
        ui.switch_theme(ui.settings.get("quiver.theme"));

        // Disable those buttons that need to be disabled.
        this.update(ui);
    }

    /// Update the toolbar (e.g. enabling or disabling buttons based on UI mode).
    update(ui) {
        if (this.element === null) {
            // During initialisation, the `UI` may call `toolbar.update` when switching modes.
            // We may simply ignore this.
            return;
        }

        const enable_if = (name, condition) => {
            const element = this.element.query_selector(`.action[data-name="${name}"]`).element;
            element.disabled = !condition;
        };

        const default_pan = [UIMode.Default, UIMode.Pan];
        const selection_state = ui.kwiver_require_runtime_selection_toolbar_state(
            null,
            "ui.toolbar",
        );

        enable_if("undo", ui.in_mode(UIMode.KeyMove, ...default_pan) && ui.history.present !== 0);
        enable_if("redo", ui.in_mode(UIMode.KeyMove, ...default_pan)
            && ui.history.present < ui.history.length);
        enable_if("select-all",
            ui.in_mode(...default_pan) && selection_state.can_select_all);
        enable_if("select-connected",
            ui.in_mode(...default_pan) && selection_state.can_expand_connected
        );
        enable_if("deselect-all", ui.in_mode(...default_pan) && selection_state.can_deselect_all);
        enable_if("delete", ui.in_mode(...default_pan) && selection_state.can_delete);
        enable_if("transform", ui.in_mode(...default_pan) && selection_state.can_transform);
        enable_if("centre-view",
            ui.element.query_selector(".focus-point.focused")
            // Technically the first condition below is subsumed by the latter, but we keep it to
            // mirror the conditions in `centre_view`.
            || selection_state.has_selection || ui.view_vertices().length > 0
        );
        enable_if("zoom-in", ui.scale < CONSTANTS.MAX_ZOOM);
        enable_if("zoom-out", ui.scale > CONSTANTS.MIN_ZOOM);
        enable_if("reset-zoom", ui.scale !== 0);

        // Update the current zoom level underneath the "Reset zoom" button.
        this.element.query_selector('.action[data-name="reset-zoom"] .shortcut').element.innerText
            = `${Math.round(2 ** ui.scale * 100)}%`;
    }
}

export { Toolbar, UI, History };

/// The colour wheel and colour picker.
class ColourPicker {
    constructor() {
        // The pop up colour panel, with the colour wheel and colour picker.
        this.element = null;

        // The current colour displayed by the colour wheel.
        this.colour = Colour.black();

        // Whether we are selecting a colour for a `ColourPicker.TARGET`.
        this.target = null;

        // We memoise the colour wheel images (for each lightness level), so we don't have to
        // continually recompute them. There may be more efficient ways to do this with a little
        // more thought about the HSL and RGB colour models, but this is a simple solution for now.
        this.colour_wheels = new Map();

        // The sliders, which we store in a map so we retain access to the `DOM.Multislider`
        // elements, similarly to in `Panel`.
        this.sliders = new Map();
    }

    initialise(ui) {
        this.element = new DOM.Div({ class: "colour-panel hidden" })
            .listen("wheel", (event) => event.stopImmediatePropagation(), { passive: true })
            .listen(pointer_event("down"), (event) => event.stopPropagation());

        // The colour wheel.
        const size = 192;
        const canvas = new DOM.Canvas(null, size, size, { class: "colour-wheel" })
            .add_to(this.element);
        // The colour picker, which the user can move around by clicking on the colour wheel.
        new DOM.Div({ class: "colour-picker" }).add_to(this.element);

        // Update the position of the colour picker based on a pointer `event`.
        const update_colour_picker = (event) => {
            const rect = canvas.bounding_rect();
            const [x, y] = [event.clientX - rect.left, event.clientY - rect.top];
            const radius = Math.min(Math.hypot(x - size / 2, y - size / 2), size / 2);
            const angle = Math.atan2(y - size / 2, x - size / 2) + Math.PI;
            let [h, s, l, a] = this.colour.hsla();
            [h, s] = [Math.round(rad_to_deg(angle)), Math.round(2 * radius / size * 100)];
            this.set_selection_colour(ui, new Colour(h, s, l, a));
        };

        let is_colour_picking = false;
        canvas.listen(pointer_event("down"), (event) => {
            is_colour_picking = true;
            event.stopPropagation();
            update_colour_picker(event);
        });

        document.addEventListener(pointer_event("move"), (event) => {
            if (is_colour_picking) {
                event.stopPropagation();
                // While the `active` class is present, transitions will be disabled.
                this.element.class_list.add("active");
                update_colour_picker(event);
            }
        });

        document.addEventListener(pointer_event("up"), (event) => {
            if (is_colour_picking) {
                event.stopPropagation();
                is_colour_picking = false;
                this.element.class_list.remove("active");
            }
        });

        // The lightness slider.
        const wrapper = new DOM.Div({ class: "wrapper" }).add_to(this.element);
        const slider = new DOM.Multislider("Lightness", 0, 100, 1).listen("input", () => {
            const [h, s, /* l */, a] = this.colour.hsla();
            this.element.class_list.add("active");
            this.set_selection_colour(ui, new Colour(h, s, parseInt(slider.values()), a));
            delay(() => this.element.class_list.remove("active"));
        });
        this.sliders.set("lightness", slider);
        slider.label.set_attributes({ title: "Lightness" }).add_to(wrapper);

        // The checkbox allowing the label and edge colours to remain in sync.
        new DOM.Element("label")
            .add("Sync label/edge colours:")
            .add(new DOM.Element("input", { type: "checkbox", checked: "" })
                .listen("change", (_, element) => {
                    if (element.checked) {
                        const runtime_by_id = ui.kwiver_runtime_cells_by_id();
                        if (runtime_by_id === null) {
                            throw new Error("[kwiver-only] ui.colour_picker.sync: runtime snapshot unavailable");
                        }
                        // If there are any selected edges whose label colour does not match their
                        // edge colour, make them the same.
                        if (Array.from(ui.selection).some((cell) => {
                            if (!cell.is_edge()) {
                                return false;
                            }
                            const runtime_label_colour = ui.kwiver_runtime_cell_label_colour(
                                cell,
                                runtime_by_id,
                            );
                            const runtime_edge_colour = ui.kwiver_runtime_edge_colour(
                                cell,
                                runtime_by_id,
                            );
                            if (
                                runtime_label_colour === null
                                || runtime_edge_colour === null
                            ) {
                                throw new Error("[kwiver-only] ui.colour_picker.sync: runtime colour snapshot invalid");
                            }
                            return !UI.kwiver_js_colours_equal(
                                runtime_label_colour,
                                runtime_edge_colour,
                            );
                        })) {
                            // This isn't idempotent, because now the checkbox is checked and so
                            // both labels and edges will be updated.
                            this.set_selection_colour(ui, this.colour);
                        }
                    }
                })
            ).add_to(wrapper);

        // The colour palette.
        const palette = new DOM.Div({ class: "palette" }).add_to(wrapper);

        // Add each of the palette colour groups.
        const groups = [{
            name: "Preset",
            colours: [
                Colour.black(),
                new Colour(0, 60, 60),
                new Colour(30, 60, 60),
                new Colour(60, 60, 60),
                new Colour(120, 60, 60),
                new Colour(180, 60, 60),
                new Colour(240, 60, 60),
                new Colour(270, 60, 60),
                new Colour(300, 60, 60),
                new Colour(0, 0, 100)
            ]
        }, {
            name: "LaTeX",
            colours: [],
        }, {
            name: "Diagram",
            colours: [],
        }];
        for (const { name, colours } of groups) {
            const group = new DOM.Element("label", {
                "data-group": name,
            }).add(`${name}:`).add_to(palette);
            this.set_colours_in_palette_group(ui, group, colours);
        }
    }

    /// Open the colour picker with a specified `target` if the colour picker is hidden; change it
    /// its target if it does not match `target` but is currently open; or close it otherwise.
    open_or_close(ui, target) {
        if (!this.element.class_list.contains("hidden") && this.target === target) {
            this.close();
            return;
        }

        this.target = target;
        this.element.class_list.add("active");
        this.element.class_list.remove("target-label", "target-edge");
        switch (this.target) {
            case ColourPicker.TARGET.Label:
                this.element.class_list.add("target-label");
                break;
            case ColourPicker.TARGET.Edge:
                this.element.class_list.add("target-edge");
                break;
        }
        if (this.element.class_list.contains("hidden")) {
            const runtime_by_id = ui.kwiver_runtime_cells_by_id();
            if (runtime_by_id === null) {
                throw new Error("[kwiver-only] ui.colour_picker.open: runtime snapshot unavailable");
            }
            // If every edge colour matches the label colour, we check the "Sync label/edge colours"
            // button; otherwise, we uncheck it. We only do this if we're opening the colour picker,
            // rather than switching between the label/edge targets, as it's confusing for the
            // checkbox state to change in that case.
            this.element.query_selector('input[type="checkbox"]').element.checked =
                Array.from(ui.selection).every((cell) => {
                    if (cell.is_vertex()) {
                        return true;
                    }
                    const runtime_label_colour = ui.kwiver_runtime_cell_label_colour(
                        cell,
                        runtime_by_id,
                    );
                    const runtime_edge_colour = ui.kwiver_runtime_edge_colour(
                        cell,
                        runtime_by_id,
                    );
                    if (
                        runtime_label_colour === null
                        || runtime_edge_colour === null
                    ) {
                        throw new Error("[kwiver-only] ui.colour_picker.open: runtime colour snapshot invalid");
                    }
                    return UI.kwiver_js_colours_equal(
                        runtime_label_colour,
                        runtime_edge_colour,
                    );
                });
        }
        this.element.class_list.remove("hidden");
        this.element.element.scrollTop = 0;
        delay(() => this.element.class_list.remove("active"));
    }

    /// Close the colour picker.
    close() {
        this.element.class_list.add("hidden");
        this.target = null;
    }

    /// Sets the colour of the selected labels or edges to the given colour.
    set_selection_colour(ui, colour) {
        // Whether to sync setting label and edge colour.
        const sync_targets = this.element.query_selector('input[type="checkbox"]').element.checked;

        const runtime_by_id = ui.kwiver_runtime_cells_by_id();
        if (runtime_by_id === null) {
            throw new Error("[kwiver-only] ui.colour_picker: runtime snapshot unavailable");
        }

        const label_colour_cells = [];
        for (const cell of ui.selection) {
            const runtime_label_colour = ui.kwiver_runtime_cell_label_colour(cell, runtime_by_id);
            if (runtime_label_colour === null) {
                throw new Error("[kwiver-only] ui.colour_picker: runtime label colour snapshot invalid");
            }
            label_colour_cells.push({ cell, from: runtime_label_colour, to: colour });
        }

        const label_colour_change = {
            kind: "label_colour",
            value: colour,
            cells: label_colour_cells,
        };

        const colour_cells = [];
        for (const edge of Array.from(ui.selection).filter(cell => cell.is_edge())) {
            const runtime_edge_colour = ui.kwiver_runtime_edge_colour(edge, runtime_by_id);
            if (runtime_edge_colour === null) {
                throw new Error("[kwiver-only] ui.colour_picker: runtime edge colour snapshot invalid");
            }
            colour_cells.push({ edge, from: runtime_edge_colour, to: colour });
        }

        const colour_change = {
            kind: "colour",
            value: colour,
            cells: colour_cells,
        };

        const label = this.target === ColourPicker.TARGET.Label;
        if (!label && this.target !== ColourPicker.TARGET.Edge) return;
        const changes = [label ? label_colour_change : colour_change];
        if (sync_targets) changes.push(label ? colour_change : label_colour_change);
        // A merged gesture can leave the first colour again, so retain every target.
        if (changes.every(change => change.cells.every(c => UI.kwiver_js_colours_equal(c.from, colour)))) return;
        ui.history.add_or_modify_previous(
            ui, [changes[0].kind, ui.selection, sync_targets, this.colour === colour], changes,
        );
    }

    /// Set the colour of the colour picker to a given colour.
    set_colour(ui, colour) {
        this.colour = colour;
        // Alpha is currently not in use.
        const [hue, saturation, lightness, /* alpha */] = colour.hsla();

        const canvas = new DOM.Canvas(this.element.query_selector(".colour-wheel"));
        const context = canvas.context;
        const { width, height } = canvas.element;

        // If we have not previously, we need to render the colour wheel with the given lightness.
        if (!this.colour_wheels.has(lightness)) {
            const image = context.createImageData(width, height);
            const data = image.data;
            for (let x = 0; x < width; ++x) {
                for (let y = 0; y < height; ++y) {
                    const i = x + y * width;
                    const radius = Math.hypot(x - width / 2, y - height / 2);
                    const angle = Math.atan2(y - height / 2, x - width / 2) + Math.PI;
                    // We're assuming that `width` = `height`.
                    const [r, g, b, /* a */] = new Colour(
                        rad_to_deg(angle),
                        Math.min(1, 2 * radius / width) * 100,
                        lightness,
                        1
                    ).rgba();
                    const j = 4 * i;
                    [data[j], data[j + 1], data[j + 2], data[j + 3]] = [r, g, b, 255];
                }
            }
            this.colour_wheels.set(lightness, image);
        }
        // Update the colour wheel.
        context.putImageData(this.colour_wheels.get(lightness), 0, 0);

        const angle = deg_to_rad(hue);
        const size = width / window.devicePixelRatio / 2;
        const radius = saturation / 100 * size;
        const picker = this.element.query_selector(".colour-picker");
        picker.set_style({
            left: `${canvas.element.offsetLeft - Math.cos(angle) * radius}px`,
            top: `${canvas.element.offsetTop + size - Math.sin(angle) * radius}px`,
            background: colour.css(),
            "border-color": lightness >= 50 ? "var(--ui-black)" : "var(--ui-white)",
        });
        this.sliders.get("lightness").thumbs[0].set_value(lightness);
        switch (this.target) {
            case ColourPicker.TARGET.Label:
                ui.panel.label_colour = colour;
                ui.element.query_selector(".label-input-container .colour-indicator").set_style({
                    background: colour.css(),
                });
                break;
            case ColourPicker.TARGET.Edge:
                ui.panel.colour = colour;
                ui.panel.element.query_selector(".colour-indicator").set_style({
                    background: colour.css(),
                });
                break;
        }
    }

    is_targeting(target) {
        return !this.element.class_list.contains("hidden") && this.target === target;
    }

    set_colours_in_palette_group(ui, group, colours) {
        // Remove any existing colours.
        group.query_selector_all(".empty, .colour").forEach((element) => element.remove());

        // Explicitly state if there are no colours in the group.
        if (colours.length === 0) {
            group.add(new DOM.Element("span", { class: "empty" }).add("(None)"));
        }
        // Add colour swatches to the group that may be clicked to set the current colour.
        for (const colour of colours) {
            new DOM.Div({ class: "colour", title: colour.name }, {
                background: colour.css(),
            }).listen("click", () => {
                this.set_selection_colour(ui, colour);
            }).add_to(group);
        }
    }

    /// Update the LaTeX colour palette group from `UI.colours`.
    update_latex_colours(ui) {
        const group = this.element.query_selector(`label[data-group="LaTeX"]`);
        this.set_colours_in_palette_group(ui, group, Array.from(ui.colours.values()));
    }

    /// Update the diagram colour palette group.
    update_diagram_colours(ui) {
        const group = this.element.query_selector(`label[data-group="Diagram"]`);
        const runtime_by_id = ui.kwiver_runtime_cells_by_id();
        if (runtime_by_id === null) {
            this.set_colours_in_palette_group(ui, group, []);
            return;
        }

        const colours = new Map();
        for (const runtime_cell of runtime_by_id.values()) {
            const label_colour = UI.kwiver_colour_from_runtime(runtime_cell?.label_colour);
            if (label_colour !== null) {
                colours.set(`${label_colour}`, label_colour);
            }
            if (runtime_cell?.kind === "edge") {
                const runtime_options = UI.kwiver_edge_options_from_runtime(runtime_cell.options);
                if (runtime_options !== null) {
                    colours.set(`${runtime_options.colour}`, runtime_options.colour);
                }
            }
        }
        this.set_colours_in_palette_group(ui, group, Array.from(colours.values()));
    }
}

/// What property is the focus of the colour picker.
ColourPicker.TARGET = new Enum(
    "TARGET",
    // The cell label.
    "Label",
    // The edge label.
    "Edge",
);

/// An k-cell (such as a vertex or edge). This object represents both the
/// abstract properties of the cell as well as their HTML representation.
class Cell {
    constructor(level, label = "", label_colour = Colour.black()) {
        // Runtime-backed cell data is mirrored locally only for rendering.
        this.kwiver_render_cache = {
            level: Number.isInteger(level) ? level : 0,
            label: typeof label === "string" ? label : "",
            label_colour: label_colour ?? Colour.black(),
            source: null,
            target: null,
            options: null,
        };

        // The ID of this cell in kwiver runtime state (when synced).
        this.kwiver_id = null;

        // An ID used to allow the user to jump to this cell via the keyboard.
        this.code = "";
        const chars = "ASDFJKLGHEIRUCM".split("");
        for (let value = Cell.NEXT_ID++; value >= 0; value = Math.floor(value / chars.length) - 1) {
            this.code = chars[value % chars.length] + this.code;
        }

        // Elements are specialised depending on whether the cell is a vertex (0-cell) or edge.
        this.element = null;
    }

    kwiver_render_level() {
        const level = Number(this.kwiver_render_cache?.level);
        return Number.isInteger(level) ? level : 0;
    }

    kwiver_set_render_level(level) {
        this.kwiver_render_cache.level = Number.isInteger(level) ? level : 0;
    }

    kwiver_render_label() {
        return typeof this.kwiver_render_cache?.label === "string"
            ? this.kwiver_render_cache.label
            : "";
    }

    kwiver_set_render_label(label) {
        this.kwiver_render_cache.label = typeof label === "string" ? label : "";
    }

    kwiver_render_label_colour() {
        return this.kwiver_render_cache?.label_colour ?? Colour.black();
    }

    kwiver_set_render_label_colour(label_colour) {
        this.kwiver_render_cache.label_colour = label_colour ?? Colour.black();
    }

    kwiver_render_source() {
        return this.kwiver_render_cache?.source ?? null;
    }

    kwiver_render_target() {
        return this.kwiver_render_cache?.target ?? null;
    }

    kwiver_set_render_endpoints(source, target) {
        this.kwiver_render_cache.source = source ?? null;
        this.kwiver_render_cache.target = target ?? null;
    }

    kwiver_render_options() {
        return this.kwiver_render_cache?.options ?? null;
    }

    kwiver_set_render_options(options) {
        this.kwiver_render_cache.options = options ?? null;
    }

    kwiver_render_is_loop() {
        return this.is_edge()
            && this.kwiver_render_source() === this.kwiver_render_target();
    }

    /// Set up the cell's element with interaction events.
    initialise(ui) {
        this.element.class_list.add("cell");

        const content_element = this.content_element;

        UI.kwiver_apply_runtime_label_colour(this);

        // For cells with a separate `content_element`, we allow the cell to be moved
        // by dragging its `element` (under the assumption it doesn't totally overlap
        // its `content_element`). For now, these are precisely the vertices.
        // We allow vertices to be moved by dragging its `element` (which contains its
        // `content_element`, the element with the actual cell content).
        if (this.is_vertex()) {
            this.element.listen(pointer_event("down"), (event) => {
                if (event.button === 0) {
                    if (ui.in_mode(UIMode.Default)) {
                        event.stopPropagation();
                        ui.dismiss_pane();
                        ui.focus_point.class_list.remove(
                            "revealed", "pending", "active", "focused", "smooth"
                        );
                        const vertices = Array.from(ui.selection).filter(
                            (cell) => cell.is_vertex()
                        );
                        // If the cell we're dragging is part of the existing selection,
                        // then we'll move every cell that is selected. However, if it's
                        // not already part of the selection, we'll just drag this cell
                        // and ignore the selection.
                        const move = new Set(ui.selection.has(this) ? vertices : [this]);
                        ui.switch_mode(
                            new UIMode.PointerMove(
                                ui,
                                ui.position_from_event(event),
                                move,
                            ),
                        );
                    }
                }
            });
        } else {
            // Vertices have custom handling for adding `kbd`, but it's more convenient to handle
            // edges here.
            // The identifier that notifies the user how to jump to this cell.
            ui.codes.set(this.code, this);
            this.element.add(new DOM.Element("kbd", {
                "data-code": this.code,
                class: "hint queue",
            }));
        }

        // We record whether a cell was already selected when we click on it, because
        // we only want to trigger a label input focus if we click on a cell that is
        // already selected. Clicking on an unselected cell should not focus the input,
        // or we wouldn't be able to immediately delete a cell with Backspace/Delete,
        // as the input field would capture it.
        let was_previously_selected = true;

        content_element.listen(pointer_event("down"), (event) => {
            // The focus point will have already been removed on a device with a cursor, but on
            // touch devices, we may encounter a `pointerdown` without a corresponding
            // `pointerleave`.
            ui.focus_point.class_list.remove("revealed");

            if (event.button === 0) {
                if (ui.in_mode(UIMode.Default) || ui.in_mode(UIMode.Command)) {
                    event.stopPropagation();
                    event.preventDefault();
                    ui.dismiss_pane();

                    was_previously_selected = !event.shiftKey && !event.metaKey && !event.ctrlKey
                        && ui.selection.has(this) &&
                        // If the label input is already focused, then we defocus it.
                        // This allows the user to easily switch between editing the
                        // entire cell and the label.
                        !ui.input_is_active();

                    if (!event.shiftKey && !event.metaKey && !event.ctrlKey) {
                        // Deselect all other nodes.
                        ui.deselect();
                        ui.select(this);
                        if (this.is_vertex()) {
                            ui.reposition_focus_point(this.position);
                        }
                    } else {
                        // Toggle selection when holding Shift/Command/Control and clicking.
                        if (!ui.selection.has(this)) {
                            ui.select(this);
                        } else {
                            ui.deselect(this);
                        }
                    }

                    ui.panel.defocus_inputs();

                    // We won't start a new connection immediately, because that will hide
                    // the toolbar prematurely. Instead, we'll add a `.pending` class, which
                    // will then convert to a connection if the pointer leaves the element
                    // while remaining held.
                    this.element.class_list.add("pending");
                    ui.focus_point.class_list.remove("focused", "smooth");
                } else if (ui.in_mode(UIMode.KeyMove)) {
                    was_previously_selected = false;
                }
            }
        });

        content_element.listen(pointer_event("enter"), () => {
            if (ui.in_mode(UIMode.Connect)) {
                // The second part of the condition should not be necessary, because pointer events
                // are disabled for reconnected edges, but this acts as a warranty in case this is
                // not working.
                if ((ui.mode.source !== this || ui.mode.loop)
                    && (ui.mode.reconnect === null || ui.mode.reconnect.edge !== this)) {
                    if (
                        UIMode.Connect.valid_connection(
                            ui, ui.mode.source, this, ui.mode.reconnect)
                    ) {
                        ui.mode.target = this;
                        this.element.class_list.add("target");
                        // Hide the focus point (e.g. if we're connecting a vertex to an edge).
                        ui.focus_point.class_list.remove("revealed", "pending", "active");
                    }
                }
            }
        });

        content_element.listen(pointer_event("leave"), (event) => {
            if (event.pointerType !== "touch") {
                if (this.element.class_list.contains("pending")) {
                    this.element.class_list.remove("pending");

                    // Start connecting the node.
                    const mode = new UIMode.Connect(ui, this, false);
                    if (
                        UIMode.Connect.valid_connection(ui, mode.source, null, mode.reconnect)
                    ) {
                        ui.switch_mode(mode);
                        this.element.class_list.add("source");
                    }
                }

                if (ui.in_mode(UIMode.Connect)) {
                    if (ui.mode.target === this) {
                        ui.mode.target = null;
                    }
                    // We may not have the "target" class, but we may attempt to remove it
                    // regardless. We might still have the "target" class even if this cell
                    // is not the target, if we've immediately transitioned from targeting
                    // one cell to targeting another.
                    this.element.class_list.remove("target");
                }
            }
        });

        content_element.listen(pointer_event("up"), (event) => {
            if (event.button === 0 && event.pointerType !== "touch") {
                // If we release the pointer without ever dragging, then
                // we never begin connecting the cell.
                this.element.class_list.remove("pending");

                if (ui.in_mode(UIMode.Default)) {
                    // Focus the input if we click on a cell that was already selected. It will
                    // automatically blur when we click on the cell again, so this allows us to
                    // toggle the focus of the input when we click on any cell.
                    if (was_previously_selected) {
                        ui.panel.focus_label_input();
                    }
                }

                if (ui.in_mode(UIMode.Connect)) {
                    event.stopImmediatePropagation();

                    // Connect two cells if the source is different to the target.
                    if (ui.mode.target === this) {
                        const actions = [];
                        const cells = new Set();

                        if (ui.mode.forged_vertex) {
                            cells.add(ui.mode.source);
                        }

                        if (ui.mode.reconnect === null) {
                            // Create a new edge if we're not simply reconnecting an existing one.
                            const edge = ui.mode.connect(ui, event);
                            cells.add(edge);
                        } else {
                            // Otherwise, reconnect the existing edge.
                            const { edge, end } = ui.mode.reconnect;
                            const connect_action = ui.kwiver_runtime_connect_action(
                                edge,
                                end,
                                ui.mode.target,
                            );
                            if (connect_action === null) {
                                throw new Error("[kwiver-only] ui.touch.connect: runtime reconnect action unavailable");
                            }
                            actions.push(connect_action);
                            ui.mode.connect(ui, event);
                        }

                        // If we haven't created any cells, then we don't need to
                        // record it in the history.
                        if (cells.size > 0) {
                            // We want to make sure `create` comes before `connect`, as
                            // order for history events is important, so we `unshift`
                            // here instead of `push`ing.
                            actions.unshift({
                                kind: "create",
                                cells,
                            });
                        }

                        // We might not have made a meaningful action (e.g. if we're tried
                        // connecting an edge to a node it's already connected to).
                        if (actions.length > 0) {
                            ui.history.add(ui, actions, false, ui.selection_excluding(cells));
                        }
                    } else if (ui.mode.source === this && ui.mode.target === null) {
                        // Here, we released the pointer on the source vertex, but may have forged a
                        // vertex when we began dragging, so we need to add a history event to
                        // record it.
                        if (ui.mode.forged_vertex) {
                            ui.history.add(ui, [{
                                kind: "create",
                                cells: new Set([ui.mode.source]),
                            }]);
                        }
                    }

                    ui.switch_mode(UIMode.default);
                }
            }
        });

        // Add the cell to the UI canvas.
        ui.add_cell(this);
    }

    /// The main element of interaction for the cell. Not necessarily `this.element`, as children
    /// may override this getter.
    get content_element() {
        return this.element;
    }

    /// Whether this cell is an edge (i.e. whether its level is equal to zero).
    is_vertex() {
        return this.kwiver_render_level() === 0;
    }

    /// Whether this cell is an edge (i.e. whether its level is nonzero).
    is_edge() {
        return this.kwiver_render_level() > 0;
    }

    /// Whether this cell is a loop.
    is_loop() {
        return this.kwiver_render_is_loop();
    }

    select() {
        this.element.class_list.add("selected");
    }

    deselect() {
        this.element.class_list.remove("selected");
    }

    size() {
        if (this.is_vertex()) {
            const label = this.element.query_selector(".label");
            return new Dimensions(label.element.offsetWidth, label.element.offsetHeight);
        } else {
            return Dimensions.zero();
        }
    }
}

// We use an ID system for cells, so that we have an identifier that the user can jump to.
Cell.NEXT_ID = 0;

/// 0-cells, or vertices. This is primarily specialised in its set up of HTML elements.
export class Vertex extends Cell {
    constructor(ui, label, position, label_colour = Colour.black(), kwiver_id = null) {
        super(0, label, label_colour);
        this.kwiver_id = Number.isInteger(kwiver_id) ? kwiver_id : null;

        this.position = position;
        // The shape data is going to be overwritten immediately, so really this information is
        // unimportant.
        this.shape = new Shape.RoundedRect(
            Point.zero(),
            new Dimensions(ui.default_cell_size / 2, ui.default_cell_size / 2),
            ui.default_cell_size / 8,
        );
        // This property is only relevant for edges. For vertices, it is always simply the shape.
        this.phantom_shape = this.shape;

        this.render(ui);
        super.initialise(ui);
    }

    get content_element() {
        if (this.element !== null) {
            return this.element.query_selector(".content");
        } else {
            return null;
        }
    }

    /// Changes the vertex's position.
    /// This helper method ensures that column and row sizes are updated automatically.
    set_position(ui, position) {
        ui.cell_width_constraints.get(this.position.x).delete(this);
        ui.cell_height_constraints.get(this.position.y).delete(this);
        this.position = position;
        this.shape.origin = ui.centre_offset_from_position(this.position);
    }

    /// Create the HTML element associated with the vertex.
    render(ui) {
        const construct = this.element === null;
        const position = ui.view_position(this);

        // The container for the cell.
        if (construct) {
            this.element = new DOM.Div();
        }

        // Position the vertex.
        const offset = ui.offset_from_position(position);
        this.element.set_style({
            left: `${offset.x}px`,
            top: `${offset.y}px`,
        });
        const centre_offset = offset.add(ui.cell_centre_at_position(position));
        this.shape.origin = centre_offset;
        // Shape width is controlled elsewhere.

        // Resize according to the grid cell.
        const cell_width = ui.cell_size(ui.cell_width, position.x);
        const cell_height = ui.cell_size(ui.cell_height, position.y);
        this.element.set_style({
            width: `${cell_width}px`,
            height: `${cell_height}px`,
        });

        if (construct) {
            this.element.class_list.add("vertex");

            ui.codes.set(this.code, this);
            // The cell content (containing the label).
            new DOM.Div({ class: "content" })
                .add(new DOM.Div({ class: "label" }))
                // The identifier that notifies the user how to jump to this cell.
                .add(new DOM.Element("kbd", {
                    "data-code": this.code,
                    class: "hint queue",
                }))
                .add_to(this.element);
        }

        // Resize the content according to the grid cell. This is just the default size: it will be
        // updated by `render_maths`.
        this.content_element.set_style({
            width: `${ui.default_cell_size / 2}px`,
            height: `${ui.default_cell_size / 2}px`,
            left: `${cell_width / 2}px`,
            top: `${cell_height / 2}px`,
        });

        if (construct) {
            if (!ui.buffer_updates) ui.panel.render_maths(ui, this);
        } else {
            // The vertex may have moved, in which case we need to update the size of the grid cell
            // in which the vertex now lives, as the grid cell may now need to be resized.
            this.recalculate_size(ui);
        }
    }

    /// Calculates the size of the vertex and updates the grid accordingly. This should be called
    /// whenever the size or position may have changed.
    recalculate_size(ui) {
        const label = this.element.query_selector(".label");
        const { offsetWidth, offsetHeight } = label.element;
        ui.update_cell_size(this, offsetWidth, offsetHeight);
        this.resize_content(ui, [offsetWidth, offsetHeight]);
    }

    /// Resize the cell content to match the label width.
    resize_content(ui, [width, height]) {
        const size = new Dimensions(
            ...kwiver_bridge_label_size(true, width, height, ui.default_cell_size),
        );
        this.content_element.set_style({
            width: `${size.width}px`,
            height: `${size.height}px`,
        });
        this.shape.size = size;
    }
}

/// k-cells (for k > 0), or edges. This is primarily specialised in its set up of HTML elements.
export class Edge extends Cell {
    constructor(ui, label, source, target, options, label_colour, kwiver_id = null) {
        const initial_level = Number(options?.level);
        super(Number.isInteger(initial_level) ? initial_level : 1, label, label_colour);
        this.kwiver_id = Number.isInteger(kwiver_id) ? kwiver_id : null;

        this.kwiver_set_render_options(options);

        this.arrow = new Arrow(source.shape, target.shape, new ArrowStyle(), new Label());
        this.element = this.arrow.element;

        // `this.shape` is used for the source/target from (higher) cells connected to this one.
        // This is located at the centre of the arrow (it will be updated in `render`).
        this.shape = new Shape.Endpoint(Point.zero());
        // We also record the shape of the edge, if endpoints are not taken into account. E.g. if
        // the target of this edge is a long label XXX, then the phantom shape is the
        // arrow pointing not to the left of the first X, but to the centre of the middle X.
        this.phantom_shape = new Shape.Endpoint(Point.zero());

        this.kwiver_set_render_endpoints(source, target);
        // The first draw creates the label and endpoint handles used by initialise.
        this.render(ui);
        this.initialise(ui);
    }

    kwiver_render_angle() {
        const source = this.kwiver_render_source();
        const target = this.kwiver_render_target();
        return source === target ? deg_to_rad(this.kwiver_render_options().angle)
            : target.shape.origin.sub(source.shape.origin).angle();
    }

    /// A set of defaults for edge options: a basic arrow (→).
    static default_options(properties = null, style = null) {
        Edge.defaults ??= JSON.parse(runtimeFunction("ffi_runtime_default_edge_options")());
        const options = UI.kwiver_edge_options_from_runtime(Edge.defaults);

        // Copy values in `properties` and `style` into `options`.
        const deep_assign = (target, source) => {
            if (typeof source === "undefined" || source === null) {
                return;
            }

            for (const [key, value] of Object.entries(source)) {
                if (typeof value === "object") {
                    target[key] = target[key] || {};
                    deep_assign(target[key], value);
                } else {
                    target[key] = value;
                }
            }
        };

        deep_assign(options, properties);
        deep_assign(options.style, style);

        return options;
    }

    kwiver_set_render_options(options) {
        super.kwiver_set_render_options(Edge.default_options(Object.assign(
            { level: this.kwiver_render_level() },
            options ?? {},
        )));
    }

    initialise(ui) {
        super.initialise(ui);

        // We allow users to reconnect edges to different cells by dragging their endpoint handles.
        this.element.element.addEventListener(pointer_event("down"), (event) => {
            if (event.button !== 0 || !event.target.matches(".arrow-endpoint")) return;
            const end = event.target.classList.contains("source") ? "source" : "target";
            event.stopPropagation();
            event.preventDefault();
            // We don't get the default blur behaviour here, as we've prevented it, so we have to do
            // it ourselves.
            ui.panel.label_input.element.blur();
            ui.focus_point.class_list.remove("focused", "smooth");

            const fixed = {
                source: this.kwiver_render_target(),
                target: this.kwiver_render_source(),
            }[end];
            ui.switch_mode(new UIMode.Connect(ui, fixed, false, {
                end,
                edge: this,
            }));
        }, { capture: true });

        ui.panel.render_maths(ui, this);
    }

    /// Create the HTML element associated with the edge.
    /// Note that `render_maths` triggers redrawing the edge, rather than the other way around.
    render(ui, pointer_offset = null) {
        const preview_source = ui.connect_preview.source_of(this);
        const preview_target = ui.connect_preview.target_of(this);
        const preview_options = ui.connect_preview.options_of(this);

        if (pointer_offset !== null) {
            const end = ui.mode.reconnect.end;
            const fixed_end = end === "source" ? "target" : "source";
            this.arrow[fixed_end] = preview_options.edge_alignment[fixed_end]
                ? ({ source: preview_source, target: preview_target })[fixed_end].shape
                : ({ source: preview_source, target: preview_target })[fixed_end].phantom_shape;
            if (ui.mode.target !== null) {
                // In this case, we're hovering over another cell.
                this.arrow[end] =
                    (ui.mode.target.is_vertex() || preview_options.edge_alignment[end]) ?
                        ui.mode.target.shape : ui.mode.target.phantom_shape
            } else {
                // In this case, we're not hovering over another cell.
                // Usually we offset edge endpoints from the cells to which they are connected,
                // but when we are dragging an endpoint, we want to draw it right up to the pointer.
                this.arrow[end] = new Shape.Endpoint(pointer_offset);
            }
        } else {
            for (const end of ["source", "target"]) {
                this.arrow[end] = preview_options.edge_alignment[end]
                    ? ({ source: preview_source, target: preview_target })[end].shape
                    : ({ source: preview_source, target: preview_target })[end].phantom_shape
            }
        }

        UI.update_style(this.arrow, preview_options);
        const had_label = this.arrow.label.element !== null;
        this.arrow.redraw();
        // A previously invalid edge may only now have enough room for its first label.
        if (!had_label && this.arrow.label.element && this.element.class_list.contains("cell")) {
            UI.kwiver_apply_runtime_label_colour(this);
            ui.panel.render_maths(ui, this);
        }

        // Safari has a longstanding bug (https://bugs.webkit.org/show_bug.cgi?id=23113),
        // which means we need to correct the position of the label. We could do this
        // consistently and cleanly across browsers, but Safari is _wrong_ and deserves to
        // be treated like the subpar implementation that it is.
        if (this.arrow.label.element && /^((?!chrome|android).)*safari/i.test(navigator.userAgent)) {
            // The `transform` attribute has the form `translate(x, y) rotate(angle x y)` for
            // every label alignment but `OVER`, in which the `rotate` command is omitted.
            const [x, y, angle = 0] = this.arrow.label.element.parent.get_attribute("transform")
                .replace(/\s+/g, " ").match(/-?\d+(\.\d+)?/g);
            const katex_element = this.arrow.label.element.query_selector(".katex, .katex-error");
            if (katex_element !== null) {
                katex_element.set_style({
                    display: "inline-block",
                    transform: `translate(${x}px, ${y}px) rotate(${angle}deg)`,
                });
            }
        }

        const { source, style } = this.arrow;
        let endpoints;
        try { endpoints = this.arrow.find_endpoints(); } catch { /* Use the unclipped midpoint. */ }
        const { centre, phantom } = runtimeFunction("ffi_runtime_edge_anchors")(
            this.arrow.frame(), source.origin.x, source.origin.y, style.curve, style.shift,
            endpoints?.[0].t ?? 0, endpoints?.[1].t ?? 1,
        );
        this.shape.origin = new Point(centre.x, centre.y);
        this.phantom_shape.origin = new Point(phantom.x, phantom.y);

        // Move the jump label to the centre of the edge. We may not have created the `kbd` element
        // yet, during initialisation, so we need to check.
        const jump_label = this.element.query_selector("kbd");
        if (jump_label) {
            jump_label.set_style({
                left: `${this.shape.origin.x}px`,
                top: `${this.shape.origin.y}px`,
            });
        }

        // We override the source and target whilst drawing, so we need to reset them.
        this.arrow.source = preview_source.shape;
        this.arrow.target = preview_target.shape;
    }

}

// A `Promise` that returns the `katex` global object when it's loaded.
let KaTeX = null;
let Typst = null;

class PromiseQueue {
    constructor() {
        // Start with a resolved promise.
        this.queue = Promise.resolve();
    }

    enqueue(promise_fn) {
        // Chain the new promise on to the existing queue.
        this.queue = this.queue.then(() => promise_fn()).catch(() => promise_fn());

        // Return the current queue.
        return this.queue;
    }
}

const TypstQueue = new class extends PromiseQueue {
    render(text, template = (text) => `${CONSTANTS.TYPST_PREAMBLE}\n$${text}$`) {
        return this.enqueue(() => Typst.then((typst) => {
            return typst.svg({
                mainContent: template(text),
                // Remove extraneous style, and script, which are all generated to support text
                // selection in the SVG (which we are not interested in).
                data_selection: {
                    body: true,
                    defs: true,
                    css: false,
                    js: false,
                }
            });
        }));
    }
};

function finish_loading() {
    document.removeEventListener("keydown", cancel);
    document.removeEventListener("keyup", cancel);
    document.querySelector(".loading-screen").classList.add("hidden");
}

// Load the Typst library as an ES6 module when invoked. Unlike KaTeX, this is on the heavier side,
// and so we don't wait for it.
const load_typst = (ui) => {
    if (Typst !== null) {
        return Typst;
    }
    Typst = import("https://cdn.jsdelivr.net/npm/@myriaddreamin/typst.ts@0.7.0/dist/esm/contrib/all-in-one-lite.bundle.js").then((module) => {
        const $typst = module.$typst;
        $typst.setCompilerInitOptions({
            getModule: () => "https://cdn.jsdelivr.net/npm/@myriaddreamin/typst-ts-web-compiler@0.7.0/pkg/typst_ts_web_compiler_bg.wasm",
        });
        $typst.setRendererInitOptions({
            getModule: () => "https://cdn.jsdelivr.net/npm/@myriaddreamin/typst-ts-renderer@0.7.0/pkg/typst_ts_renderer_bg.wasm",
        });

        return $typst;
    }).catch(() => {
        // Handle Typst not loading (somewhat) gracefully.
        UI.display_error("Typst failed to load.");
        // Remove the loading screen.
        if (ui.settings.get("quiver.renderer") === "typst") {
            finish_loading();
        }
    });
    // Load the WASM binaries into memory, to reduce the delay between the user typing something
    // and seeing Typst render for the first time.
    Typst.then(() => TypstQueue.render(""));
    return Typst;
};

// We want until the (minimal) DOM content has loaded, so we have access to `document.body`.
document.addEventListener("DOMContentLoaded", async () => {
    // We don't want the browser being too clever and trying to restore the scroll position, as that
    // won't play nicely with the auto-centring.
    if ("scrollRestoration" in window.history) {
        window.history.scrollRestoration = "manual";
    }

    const bridge_ready = await kwiver_bridge_ready(2000);
    if (!bridge_ready) {
        finish_loading();
        const bridge_status = kwiver_bridge_status();
        UI.display_error(KWIVER_BRIDGE_UNAVAILABLE_DISPLAY_ERROR);
        throw new Error(kwiver_bridge_unavailable_error(bridge_status));
    }

    // The global UI.
    const body = new DOM.Element(document.body);
    const ui = new UI(body);
    ui.initialise();

    const import_diagram = () => {
        const query_data = url_parameters();
        const share = kwiver_bridge_parse_share_url(window.location.href);

        // Set the initial zoom level based on the `scale` parameter.
        let scale;
        if (query_data.has("scale")) {
            try {
                scale = parseFloat(decodeURIComponent(query_data.get("scale")));
            } catch (_) {
                scale = NaN;
            }
            if (Number.isFinite(scale)) {
                ui.pan_view(Offset.zero(), scale);
            } else {
                UI.display_error("Invalid scale amount.");
            }
        }

        // The `embed` parameter means that we should disable all UI elements and user interaction,
        // because the diagram is being displayed in an `<iframe>`.
        const embedded = share.embed;
        if (embedded) {
            ui.switch_mode(new UIMode.Embedded());
        }

        // URL overrides are temporary; an embed must not inherit the viewer's preference.
        let theme = embedded ? CONSTANTS.THEMES.LIGHT : ui.settings.get("quiver.theme");
        if (query_data.has("theme")) {
            const requested = query_data.get("theme");
            if (Object.values(CONSTANTS.THEMES).includes(requested)) {
                theme = requested;
            } else {
                UI.display_error("Unknown theme.");
            }
        }
        ui.switch_theme(theme);

        if (share.renderer == null) ui.set_renderer();
        ui.apply_share_settings(share);

        if (share.payload == null) return;

        // Decode the diagram through runtime first, then hydrate JS UI from canonical payload.
        if (share.payload === "") {
            throw new Error("[kwiver-only] ui.bootstrap.query: missing payload");
        }

        const imported_payload = kwiver_bridge_import_payload_json(
            share.payload,
            "ui.bootstrap.query",
        );
        if (
            !imported_payload
            || typeof imported_payload.payload !== "string"
            || imported_payload.payload === ""
        ) {
            throw new Error("[kwiver-only] ui.bootstrap.query: import_payload failed");
        }

        const runtime_snapshot = kwiver_bridge_snapshot("ui.bootstrap.query.snapshot");
        const runtime_cells_after_import = runtime_snapshot === null
            ? null
            : kwiver_bridge_cell_records_for_ids(
                runtime_snapshot.cell_ids,
                "ui.bootstrap.query.cell_records",
                runtime_snapshot,
            );
        ui.kwiver_import_runtime_cells(
            runtime_cells_after_import,
            "ui.bootstrap.query",
        );
        const runtime_selection = Array.isArray(imported_payload.after?.selection)
            ? imported_payload.after.selection
            : [];
        if (!ui.kwiver_apply_runtime_selection(runtime_selection)) {
            throw new Error("[kwiver-only] ui.bootstrap.query: selection sync failed");
        }
        // Adjust the diagram scale to fit the screen in embedded view.
        // However, we have to be careful to only do this if the user
        // hasn't already set the scale explicitly.
        if (embedded && !Number.isFinite(scale)) {
            ui.scale_to_fit();
        }
    };

    const load_quiver_from_query_string = () => {
        try {
            import_diagram();
            // Let queued input drain before releasing the loading screen. Nonempty
            // Typst diagrams hide it when the first label finishes rendering.
            delay(() => {
                if (ui.settings.renderer.name === "katex") {
                    document.fonts.ready.then(finish_loading);
                } else if (ui.view_is_empty()) {
                    finish_loading();
                }
            });
        } catch (error) {
            finish_loading();
            UI.display_error(ui.view_is_empty()
                ? "The saved diagram was malformed and could not be loaded."
                : "The saved diagram was malformed and may have been loaded incorrectly.");
            console.error(error);
        }
    };

    // Immediately load the KaTeX library as an ES6 module (regardless of the current renderer).
    KaTeX = import("./KaTeX/katex.mjs").then(module => module.default);
    KaTeX.then(load_quiver_from_query_string, () => {
        finish_loading();
        UI.display_error("KaTeX failed to load.");
    });

    // Load the style sheet needed for KaTeX.
    document.head.appendChild(new DOM.Element("link", {
        rel: "stylesheet",
        href: "./KaTeX/katex.css",
    }).element);

    // Prevent clicking on the logo from having any effect other than opening the link.
    body.query_selector("#logo-link").listen("pointerdown", (event) => {
        event.stopPropagation();
    });

    // Listen for history change events, and update the diagram accordingly.
    window.addEventListener("popstate", () => {
        ui.reset();
        load_quiver_from_query_string();
    });
});
