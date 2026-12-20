import { CONSTANTS } from "./arrow.mjs";
import { delay } from "./dom.mjs";
import { Dimensions, Offset, Position } from "./ds.mjs";
import { runtimeFunction } from "./kwiver_bridge.mjs";

function measurements(positions, axis, constraints) {
    const indices = new Set(positions.map(position => position[axis]));
    return Array.from(indices, index => [index, ...(constraints.get(index)?.values() ?? [])]);
}

export class GridMethods {
    default_cell_size = 128;

    constructor() {
        this.reset_grid_sizes();
    }

    reset_grid_sizes() {
        const axis = runtimeFunction('ffi_runtime_grid_axis');
        this.cell_width = axis(this.default_cell_size);
        this.cell_height = axis(this.default_cell_size);
        this.cell_width_constraints = new Map();
        this.cell_height_constraints = new Map();
    }

    cell_size(sizes, index) {
        return runtimeFunction('ffi_runtime_grid_size')(sizes, index);
    }

    cell_from_offset(sizes, offset) {
        const [index, origin] = runtimeFunction('ffi_runtime_grid_locate')(sizes, sizes, offset, 0);
        return [index, origin];
    }

    col_row_offset_from_offset({ x, y }) {
        const [col, left, row, top] = runtimeFunction('ffi_runtime_grid_locate')(
            this.cell_width, this.cell_height, x, y,
        );
        return [[col, left], [row, top]];
    }

    col_row_from_offset(offset) {
        const [[col], [row]] = this.col_row_offset_from_offset(offset);
        return [col, row];
    }

    position_from_offset(offset) {
        return new Position(...this.col_row_from_offset(offset));
    }

    position_from_event(event) {
        return this.position_from_offset(this.offset_from_event(event));
    }

    offset_from_event(event) {
        return new Offset(...runtimeFunction('ffi_runtime_grid_event')(
            event.pageX, event.pageY, document.body.offsetWidth, document.body.offsetHeight,
            this.view.x, this.view.y, this.scale,
        ));
    }

    cell_centre_at_position({ x, y }) {
        return new Offset(...runtimeFunction('ffi_runtime_grid_centre')(
            this.cell_width, this.cell_height, x, y,
        ));
    }

    centre_offset_from_position(position) {
        return this.offset_from_position(position, true);
    }

    offset_from_position({ x, y }, centre = false) {
        return new Offset(...runtimeFunction('ffi_runtime_grid_offset')(
            this.cell_width, this.cell_height, x, y, centre,
        ));
    }

    update_col_row_size(...positions) {
        const shift = runtimeFunction('ffi_runtime_grid_resize')(
            this.cell_width, this.cell_height,
            measurements(positions, 'x', this.cell_width_constraints),
            measurements(positions, 'y', this.cell_height_constraints),
        );
        if (!shift.length) return false;
        this.pan_view(new Offset(...shift));
        this.view_rerender();
        if (this.focus_point.class_list.contains("focused")) {
            this.focus_point.class_list.remove("smooth");
            this.reposition_focus_point(this.focus_position);
            delay(() => this.focus_point.class_list.add("smooth"));
        }
        return true;
    }

    update_cell_size(cell, width, height) {
        const position = this.view_position(cell);
        const record = (constraints, index, size) => {
            if (!constraints.has(index)) constraints.set(index, new Map());
            constraints.get(index).set(cell, size);
        };
        record(this.cell_width_constraints, position.x, width);
        record(this.cell_height_constraints, position.y, height);
        if (!this.buffer_updates) this.update_col_row_size(position);
    }

    reposition_focus_point(position, update_focus_position = true) {
        if (update_focus_position) this.focus_position = position;
        const [left, top, width, height, padding] = runtimeFunction('ffi_runtime_grid_focus')(
            this.cell_width, this.cell_height, position.x, position.y, CONSTANTS.GRID_BORDER_WIDTH,
        );
        this.element.query_selector(".focus-point").set_style({
            left: `${left}px`, top: `${top}px`, width: `${width}px`, height: `${height}px`,
            "padding-top": `${padding}px`,
        });
    }

    diagram_size() {
        const bounds = this.view_bounding_rect();
        if (bounds === null) return Dimensions.zero();
        return new Dimensions(...runtimeFunction('ffi_runtime_grid_diagram')(
            this.cell_width, this.cell_height, ...bounds[0], ...bounds[1],
        ));
    }

    scale_to_fit() {
        const { width, height } = this.diagram_size();
        this.pan_view(Offset.zero(), runtimeFunction('ffi_runtime_grid_fit')(
            document.body.clientWidth, document.body.clientHeight, CONSTANTS.EMBED_PADDING,
            width, height,
        ));
    }

    update_grid() {
        const { offsetWidth: width, offsetHeight: height } = document.body;
        const canvas = this.grid;
        canvas.resize(width, height);
        const lines = runtimeFunction('ffi_runtime_grid_lines')(
            this.cell_width, this.cell_height, this.view.x, this.view.y, width, height,
            this.scale, CONSTANTS.GRID_BORDER_WIDTH,
        );
        const context = canvas.context;
        context.strokeStyle = getComputedStyle(canvas.element).color;
        context.lineWidth = lines.stroke;
        context.setLineDash([lines.dash]);
        context.beginPath();
        for (const x of lines.vertical) {
            context.moveTo(x, 0);
            context.lineTo(x, height);
        }
        context.lineDashOffset = lines.vertical_phase;
        context.stroke();
        context.beginPath();
        for (const y of lines.horizontal) {
            context.moveTo(0, y);
            context.lineTo(width, y);
        }
        context.lineDashOffset = lines.horizontal_phase;
        context.stroke();
    }
}
