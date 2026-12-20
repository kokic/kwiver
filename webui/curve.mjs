import { Point } from "./ds.mjs";
import {
    runtimeFunction,
    kwiver_bridge_arc_intersections_with_rounded_rectangle,
    kwiver_bridge_arc_angle_in_arc,
    kwiver_bridge_arc_arc_length,
    kwiver_bridge_arc_height,
    kwiver_bridge_arc_point,
    kwiver_bridge_arc_tangent,
    kwiver_bridge_arc_width,
    kwiver_bridge_bezier_arc_length,
    kwiver_bridge_bezier_height,
    kwiver_bridge_bezier_intersections_with_rounded_rectangle,
    kwiver_bridge_bezier_point,
    kwiver_bridge_bezier_tangent,
    kwiver_bridge_bezier_width,
} from "./kwiver_bridge.mjs";

export const EPSILON = 1e-6;

function required(name, value) {
    if (value == null) {
        throw new Error(`${name} requires the MoonBit geometry bridge.`);
    }
    return value;
}

function point({ x, y }) {
    return new Point(x, y);
}

function intersections(name, query, args, rect, permit_containment) {
    const points = required(name, query(
        ...args, rect.centre.x, rect.centre.y, rect.size.width, rect.size.height,
        rect.r, permit_containment,
    ));
    return points.map(item => new CurvePoint(item, item.t, item.angle));
}

export class Curve {
    t_after_length(clamp = false) {
        return length => {
            const result = this.parameter_at_length(length, clamp);
            if (result.error) {
                throw new Error(result.error);
            }
            return required(`${this.constructor.name}.t_after_length`,
                Number.isFinite(result.t) ? result.t : null);
        };
    }
}

export class Bezier extends Curve {
    constructor(origin, w, h, angle) {
        super();
        this.origin = origin;
        this.w = w;
        this.h = h;
        this.angle = angle;
    }

    args() {
        return [this.origin.x, this.origin.y, this.w, this.h, this.angle];
    }

    point(t) {
        return point(required("Bezier.point", kwiver_bridge_bezier_point(...this.args(), t)));
    }

    tangent(t) {
        return required("Bezier.tangent", kwiver_bridge_bezier_tangent(...this.args(), t));
    }

    arc_length(t) {
        return required("Bezier.arc_length", kwiver_bridge_bezier_arc_length(...this.args(), t));
    }

    parameter_at_length(length, clamp) {
        return runtimeFunction("ffi_runtime_curve_parameter")(
            false, this.origin.x, this.origin.y, this.w, false, this.h, this.angle, length, clamp,
        );
    }

    get height() {
        return required("Bezier.height", kwiver_bridge_bezier_height(...this.args()));
    }

    get width() {
        return required("Bezier.width", kwiver_bridge_bezier_width(...this.args()));
    }

    intersections_with_rounded_rectangle(rect, permit_containment) {
        return intersections("Bezier.intersections_with_rounded_rectangle",
            kwiver_bridge_bezier_intersections_with_rounded_rectangle,
            this.args(), rect, permit_containment);
    }

    render(path) {
        const control = runtimeFunction("ffi_runtime_bezier_control")(this.w, this.h);
        return path.curve_by(point(control), new Point(this.w, 0));
    }
}

export class CurvePoint extends Point {
    constructor(point, t, angle) {
        super(point.x, point.y);
        this.t = t;
        this.angle = angle;
    }
}

export class CubicBezier {
    constructor(p0, p1, p2, p3) {
        this.p0 = p0;
        this.p1 = p1;
        this.p2 = p2;
        this.p3 = p3;
    }

    point(t) {
        const p = runtimeFunction("ffi_runtime_cubic_bezier_point")(
            this.p0.x, this.p0.y, this.p1.x, this.p1.y,
            this.p2.x, this.p2.y, this.p3.x, this.p3.y, t,
        );
        return new CurvePoint(p, t, null);
    }
}

export class Arc extends Curve {
    constructor(origin, chord, major, radius, angle, profile = null) {
        super();
        this.origin = origin;
        this.chord = chord;
        this.major = major;
        this.radius = radius;
        this.angle = angle;
        this.profile = profile ?? runtimeFunction("ffi_runtime_arc_profile")(chord, major, radius);
        this.sagitta = this.profile.sagitta;
    }

    args() {
        return [this.origin.x, this.origin.y, this.chord, this.major, this.radius, this.angle];
    }

    point(t) {
        return point(required("Arc.point", kwiver_bridge_arc_point(...this.args(), t)));
    }

    tangent(t) {
        return required("Arc.tangent", kwiver_bridge_arc_tangent(...this.args(), t));
    }

    arc_length(t) {
        return required("Arc.arc_length", kwiver_bridge_arc_arc_length(...this.args(), t));
    }

    parameter_at_length(length, clamp) {
        return runtimeFunction("ffi_runtime_curve_parameter")(true, ...this.args(), length, clamp);
    }

    get height() {
        return required("Arc.height", kwiver_bridge_arc_height(...this.args()));
    }

    get width() {
        return required("Arc.width", kwiver_bridge_arc_width(...this.args()));
    }

    angle_in_arc(angle) {
        return required("Arc.angle_in_arc", kwiver_bridge_arc_angle_in_arc(...this.args(), angle));
    }

    intersections_with_rounded_rectangle(rect, permit_containment) {
        return intersections("Arc.intersections_with_rounded_rectangle",
            kwiver_bridge_arc_intersections_with_rounded_rectangle,
            this.args(), rect, permit_containment);
    }

    render(path) {
        const end = new Point(this.chord, 0);
        if (this.profile.straight) {
            return path.line_by(end);
        }
        return path.arc_by(Point.diag(this.profile.svg_radius), 0, this.major,
            this.profile.clockwise, end);
    }
}
