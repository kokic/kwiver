import { delay } from "./dom.mjs";
import { DiagnosticError, DiagnosticRange } from "./diagnostics.mjs";
import { Point } from "./ds.mjs";
import {
    kwiver_bridge_cell_records_for_ids,
    kwiver_bridge_export,
    kwiver_bridge_import_tikz_result,
    kwiver_bridge_snapshot,
    runtimeFunction,
} from "./kwiver_bridge.mjs";

function importDiagnostic(data, error) {
    const { message, kind, line, column, caret } = JSON.parse(runtimeFunction("ffi_runtime_import_diagnostic")(
        data, error?.kind ?? "", error?.message ?? "tikz-cd import failed",
        error?.line ?? 0, error?.column ?? 0,
    ));
    const diagnostic = new DiagnosticError(message, caret === null ? null : new DiagnosticRange(caret, 0));
    diagnostic.kwiver_kind = kind;
    diagnostic.kwiver_source = "bridge_import";
    diagnostic.kwiver_line = line;
    diagnostic.kwiver_column = column;
    return diagnostic;
}

/// Bridge-facing import/export shell.
export class Quiver {
    export(format, settings, options, definitions) {
        if (!runtimeFunction("ffi_runtime_format_supported")(format, false)) {
            throw new Error(`unknown export format \`${format}\``);
        }
        const bridged = kwiver_bridge_export(format, settings, options, definitions);
        if (bridged !== null) return bridged;
        throw new Error(`kwiver MoonBit bridge unavailable for export format \`${format}\``);
    }

    import(ui, format, data) {
        if (!runtimeFunction("ffi_runtime_format_supported")(format, true)) {
            throw new Error(`unknown export format \`${format}\``);
        }
        const bridged = kwiver_bridge_import_tikz_result(data);
        if (bridged === null) {
            throw new Error("kwiver MoonBit bridge unavailable for tikz-cd import");
        }
        if (!bridged.ok) return { diagnostics: [importDiagnostic(data, bridged.error)] };

        const snapshot = kwiver_bridge_snapshot("quiver.import.tikz-cd.snapshot");
        const cells = snapshot === null ? null : kwiver_bridge_cell_records_for_ids(
            snapshot.cell_ids,
            "quiver.import.tikz-cd.cell_records",
            snapshot,
        );
        if (!Array.isArray(cells)) {
            throw new Error("kwiver MoonBit bridge unavailable for tikz-cd import snapshot");
        }
        ui.apply_share_settings(bridged);
        ui.kwiver_import_runtime_cells(cells, "quiver.import.tikz-cd");
        return { diagnostics: [] };
    }
}

/// Shared export helpers that still matter for runtime-backed product paths.
export class QuiverExport {
    /// A method to export a quiver as a string.
    export() {}
}

QuiverExport.CONSTANTS = {
    // The import pipeline still reuses these heuristics when recovering curve heights from tikz-cd.
    TIKZ_HORIZONTAL_MULTIPLIER: 1 / 4,
    TIKZ_VERTICAL_MULTIPLIER: 1 / 6,
};

/// Shared import lifecycle helpers.
export class QuiverImportExport extends QuiverExport {
    /// A method to import a quiver as a string. `import(export(quiver))` should be the
    /// identity function. Currently `import` takes a `UI` into which to import directly.
    import() {}

    static begin_import(ui) {
        // We don't want to relayout every time we add a new cell: instead, we should perform
        // layout once, once all of the cells have been created.
        ui.buffer_updates = true;
    }

    static end_import(ui, imported_cells, centre_view = true) {
        if (centre_view) {
            // Centre the view on the quiver.
            ui.centre_view();
            // Also centre the focus point, so that it's centre of screen.
            // We subtract 0.5 from the position so that when the view is centred perfectly between
            // two cells, we prefer the top/leftmost cell.
            ui.focus_point.class_list.remove("smooth");
            ui.reposition_focus_point(ui.position_from_offset(ui.view.sub(Point.diag(0.5))));
            ui.focus_point.class_list.add("focused");
            delay(() => ui.focus_point.class_list.add("smooth"));
        }

        // When cells are created, they are usually queued. We don't want any cells that have been
        // imported to be queued.
        for (const cell of imported_cells) {
            cell.element.query_selector("kbd.queue").class_list.remove("queue");
        }

        // Update all the affected columns and rows.
        delay(() => ui.update_col_row_size(
            ...ui.view_all_cells()
                .filter((cell) => cell.is_vertex()).map((vertex) => vertex.position)
        ));

        // Stop buffering updates, so that individual changes to cells will resize the grid.
        ui.buffer_updates = false;

        // If the quiver is now nonempty, some toolbar actions will be available.
        ui.toolbar.update(ui);
        ui.update_focus_tooltip();
    }
}
