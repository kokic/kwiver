import { runtimeFunction, runtimeSession } from "./kwiver_bridge.mjs";

export class History {
    #handle = runtimeFunction("ffi_runtime_history_new")();

    get present() {
        return runtimeFunction("ffi_runtime_history_present")(this.#handle);
    }

    get length() {
        return runtimeFunction("ffi_runtime_history_length")(this.#handle);
    }

    #view(ui, selection = ui.selection) {
        return {
            state: { selection, focus_position: ui.focus_position },
            effect: (actions, from, to) => this.#effect(ui, actions, from, to),
            restore({ selection, focus_position }) {
                ui.deselect();
                ui.select(...selection);
                ui.focus_point.class_list.remove("revealed");
                ui.reposition_focus_point(focus_position);
            },
            refresh(update_panel) {
                if (update_panel) {
                    ui.panel.update(ui);
                    ui.panel.hide_if_unselected(ui);
                }
                ui.toolbar.update(ui);
                ui.autosave_diagram();
            },
            autosave: () => ui.autosave_diagram(),
            flush: (reason) => {
                const origin = "ui.history." + reason;
                if (!ui.kwiver_history_flush(this.present, origin)) {
                    throw new Error(`[kwiver-only] ${origin}: flush failed`);
                }
                ui.toolbar.update(ui);
            },
        };
    }

    add(ui, actions, invoke = false, selection = ui.selection) {
        for (const action of actions) {
            if (action.kind === "create" || action.kind === "delete") {
                action.saved = runtimeFunction("ffi_runtime_history_capture")(
                    runtimeSession(), Array.from(action.cells, cell => cell.kwiver_id),
                );
            }
        }
        const view = this.#view(ui, selection);
        view.actions = actions;
        runtimeFunction("ffi_runtime_history_add")(this.#handle, view, invoke);
    }

    add_or_modify_previous(ui, collapse, changes) {
        const view = this.#view(ui);
        view.key = collapse;
        view.actions = changes.map(({ kind, value, cells }) => ({
            kind, value, [`${kind}s`]: cells,
        }));
        if (collapse === null) {
            this.add(ui, view.actions, true);
        } else {
            runtimeFunction("ffi_runtime_history_modify")(this.#handle, view);
        }
    }

    permanentise() {
        runtimeFunction("ffi_runtime_history_permanentise")(this.#handle);
    }

    undo(ui) {
        return runtimeFunction("ffi_runtime_history_undo")(this.#handle, this.#view(ui));
    }

    redo(ui) {
        return runtimeFunction("ffi_runtime_history_redo")(this.#handle, this.#view(ui));
    }

    #effect(ui, actions, from, to) {
        const UI = ui.constructor;
        // Whether to call `Panel.update` after triggering the events.
        let update_panel = false;
        // Whether to call `ColourPicker.update_diagram_colours` after triggering the events.
        let update_colours = false;

        const kwiver_fail = (context, detail = "") => {
            const message = detail === "" ? context : context + ": " + detail;
            throw new Error("[kwiver-only] " + message);
        };

        const kwiver_runtime_cells = (context) => {
            const runtime_by_id = ui.kwiver_runtime_cells_by_id();
            if (runtime_by_id === null) {
                kwiver_fail(context, "runtime snapshot unavailable");
            }
            return runtime_by_id;
        };

        const kwiver_apply_runtime_cell = (
            context,
            cell,
            runtime_cell,
            render = false,
            sync_position_index = true,
            render_label = true,
        ) => UI.kwiver_apply_runtime_cell_snapshot(
            ui,
            cell,
            runtime_cell,
            context,
            render,
            sync_position_index,
            render_label,
        );

        const kwiver_apply_runtime_edge = (
            context,
            edge,
            runtime_edge,
            render = false,
        ) => UI.kwiver_apply_runtime_cell_snapshot(ui, edge, runtime_edge, context, render, true, false);

        for (const action of actions) {
            const kind = action.kind;
            // Actions will often require cells to be rendered transitively.
            const cells = new Set();
            switch (kind) {
                case "move": {
                    if (action.displacements.length === 0) {
                        break;
                    }

                    const changes = action.displacements.map(d => [d.vertex.kwiver_id, [d[to].x, d[to].y]]);
                    if (!runtimeFunction("ffi_runtime_history_edit")(
                        runtimeSession(), kind, JSON.stringify(changes),
                    )) kwiver_fail("history.move", "move failed");
                    const runtime_by_id = kwiver_runtime_cells("history.move");
                    for (const displacement of action.displacements) {
                        ui.positions.delete(`${displacement[from]}`);
                    }
                    for (const displacement of action.displacements) {
                        const runtime_vertex = runtime_by_id.get(displacement.vertex.kwiver_id);
                        kwiver_apply_runtime_cell(
                            "history.move",
                            displacement.vertex,
                            runtime_vertex,
                            false,
                            false,
                            false,
                        );
                        ui.positions.set(
                            `${displacement.vertex.position}`,
                            displacement.vertex,
                        );
                        cells.add(displacement.vertex);
                    }
                    if (ui.update_col_row_size(...action.displacements.map(
                        (displacement) => displacement[from])
                    )) {
                        cells.clear();
                    }
                    break;
                }
                case "create": {
                    const views = new Map(Array.from(action.cells, cell => [cell.kwiver_id, cell]));
                    const ids = runtimeFunction("ffi_runtime_history_restore")(runtimeSession(), action.saved);
                    if (ids.length !== views.size) kwiver_fail("history.create", "incomplete restore");
                    const runtime = kwiver_runtime_cells("history.create");
                    for (const id of ids) {
                        const cell = views.get(id);
                        kwiver_apply_runtime_cell("history.create", cell, runtime.get(id), false, false, false);
                        ui.add_cell(cell);
                        cells.add(cell);
                    }
                    update_panel = true;
                    break;
                }
                case "delete": {
                    const views = ui.kwiver_js_cells_by_id();
                    const ids = runtimeFunction("ffi_runtime_history_delete")(
                        runtimeSession(), action.saved, this.present + 1,
                    );
                    for (const id of ids) ui.remove_cell(views.get(id));
                    update_panel = true;
                    break;
                }
                case "connect":
                    ui.kwiver_apply_connect_action(action, to, "history.connect", false);
                    cells.add(action.edge);
                    update_panel = true;
                    break;
                default: {
                    const changes = [];
                    if (action.cells) {
                        for (const cell of action.cells) {
                            if (!cell.is_edge()) continue;
                            cells.add(cell);
                            changes.push([cell.kwiver_id, action.end ?? null]);
                        }
                    } else {
                        const entries = kind === "label_alignment" ? action.alignments : action[`${kind}s`];
                        for (const change of entries) {
                            const cell = change.cell ?? change.edge;
                            const value = change[to];
                            cells.add(cell);
                            changes.push([cell.kwiver_id, kind === "colour" || kind === "label_colour"
                                ? UI.kwiver_colour_to_json(value) : value]);
                        }
                    }
                    if (!changes.length) break;
                    if (!runtimeFunction("ffi_runtime_history_edit")(
                        runtimeSession(), kind, JSON.stringify(changes),
                    )) kwiver_fail(`history.${kind}`, "edit failed");
                    update_panel ||= kind !== "label";
                    update_colours ||= kind === "colour" || kind === "label_colour";
                }
            }
            if (!cells.size) continue;
            const render_cells = ui.kwiver_require_runtime_transitive_dependency_cells(
                cells, false, "ui.history.render.dependencies",
            );
            const runtime = kwiver_runtime_cells("ui.history.render.apply");
            for (const cell of render_cells) {
                const record = runtime.get(cell.kwiver_id);
                if (cells.has(cell) && (kind === "label" || kind === "label_colour")) {
                    kwiver_apply_runtime_cell(`history.${kind}`, cell, record);
                } else if (cell.is_edge()) {
                    kwiver_apply_runtime_edge("ui.history.render.apply", cell, record);
                }
            }
            for (const cell of render_cells) {
                cell.render(ui);
            }
        }

        if (update_panel) {
            ui.panel.update(ui);
            ui.panel.hide_if_unselected(ui);
        }
        if (update_colours) {
            ui.colour_picker.update_diagram_colours(ui);
        }
        // Though we have already updated the `panel` if `update_panel`, `undo` and
        // `redo` may want to update the panel again, if they change which cells are
        // selected, so we pass this flag on.
        return update_panel;
    }
}
