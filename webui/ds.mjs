import { runtimeFunction } from "./kwiver_bridge.mjs";

/// An enumeration type.
export class Enum {
    constructor(name, ...variants) {
        for (const variant of variants) {
            this[variant] = Symbol(`${name}::${variant}`);
        }
    }
}

/// A quintessential 2D (x, y) point.
export class Point {
    constructor(x, y) {
        [this.x, this.y] = [x, y];
    }

    static zero() {
        return new this(0, 0);
    }

    static lendir(length, direction) {
        return new this(Math.cos(direction) * length, Math.sin(direction) * length);
    }

    static diag(x) {
        return new this(x, x);
    }

    toString() {
        return `${this.x} ${this.y}`;
    }

    toArray() {
        return [this.x, this.y];
    }

    px(comma = true) {
        return `${this.x}px${comma ? "," : ""} ${this.y}px`;
    }

    eq(other) {
        return this.x === other.x && this.y === other.y;
    }

    add(other) {
        return new (this.constructor)(this.x + other.x, this.y + other.y);
    }

    sub(other) {
        return new (this.constructor)(this.x - other.x, this.y - other.y);
    }

    neg() {
        return new (this.constructor)(-this.x, -this.y);
    }

    scale(w, h) {
        return new (this.constructor)(this.x * w, this.y * h);
    }

    inv_scale(w, h) {
        return new (this.constructor)(this.x / w, this.y / h);
    }

    mul(multiplier) {
        return this.scale(multiplier, multiplier);
    }

    div(divisor) {
        return this.inv_scale(divisor, divisor);
    }

    max(other) {
        return new (this.constructor)(Math.max(this.x, other.x), Math.max(this.y, other.y));
    }

    min(other) {
        return new (this.constructor)(Math.min(this.x, other.x), Math.min(this.y, other.y));
    }

    rotate(theta) {
        return new (this.constructor)(
            this.x * Math.cos(theta) - this.y * Math.sin(theta),
            this.y * Math.cos(theta) + this.x * Math.sin(theta),
        );
    }

    length() {
        return Math.hypot(this.y, this.x);
    }

    angle() {
        return Math.atan2(this.y, this.x);
    }

    lerp(other, t) {
        return this.add(other.sub(this).mul(t));
    }

    is_zero() {
        return this.x === 0 && this.y === 0;
    }

    map(f) {
        return new (this.constructor)(f(this.x), f(this.y));
    }
}

/// Equivalent to `Point`, but used semantically to refer to a position (in cell indices)
/// on the canvas.
export class Position extends Point {}

/// Equivalent to `Point`, but used semantically to refer to a position (in pixels) on the canvas.
export class Offset extends Point {}

/// An (width, height) pair. This is essentially functionally equivalent to `Point`,
/// but has different semantic intent.
export const Dimensions = class extends Position {
    get width() {
        return this.x;
    }

    get height() {
        return this.y;
    }
};

/// Convert radians to degrees.
export function rad_to_deg(rad) {
    return rad * 180 / Math.PI;
}

/// Convert degrees to radians.
export function deg_to_rad(deg) {
    return deg * Math.PI / 180;
}

/// A class for conveniently generating and manipulating SVG paths.
export class Path {
    constructor() {
        this.commands = [];
    }

    toString() {
        return this.commands.join("\n");
    }

    move_to(p) {
        this.commands.push(`M ${p.x} ${p.y}`);
        return this;
    }

    move_by(p) {
        this.commands.push(`m ${p.x} ${p.y}`);
        return this;
    }

    line_to(p) {
        if (p.x === 0) {
            this.commands.push(`V ${p.y}`);
        } else if (p.y === 0) {
            this.commands.push(`H ${p.x}`);
        } else {
            this.commands.push(`L ${p.x} ${p.y}`);
        }
        return this;
    }

    line_by(p) {
        if (p.x === 0) {
            this.commands.push(`v ${p.y}`);
        } else if (p.y === 0) {
            this.commands.push(`h ${p.x}`);
        } else {
            this.commands.push(`l ${p.x} ${p.y}`);
        }
        return this;
    }

    curve_by(c, d) {
        this.commands.push(`q ${c.x} ${c.y} ${d.x} ${d.y}`);
        return this;
    }

    arc_by(r, angle, large_arc, clockwise, next) {
        // According to https://www.w3.org/TR/SVG2/paths.html#ArcOutOfRangeParameters, if `rx` or
        // `ry` have negative signs, the signs should be ignored. However, Safari 26.0 incorrectly
        // treats this edge case. For historical reasons, quiver draws some arcs with negative
        // signs, so take absolute values here to fix rendering issues in Safari.
        this.commands.push(
            `a ${Math.abs(r.x)} ${Math.abs(r.y)}
            ${rad_to_deg(angle)} ${large_arc ? 1 : 0} ${clockwise ? 1 : 0}
            ${next.x} ${next.y}`
        );
        return this;
    }
}

export function clamp(min, x, max) {
    return Math.max(min, Math.min(x, max));
}

export function arrays_equal(array1, array2) {
    if (array1.length !== array2.length) {
        return false;
    }

    for (let i = 0; i < array1.length; ++i) {
        if (array1[i] !== array2[i]) {
            return false;
        }
    }

    return true;
}

export function mod(x, y) {
    return (x % y + y) % y;
}

// A type with custom JSON encoding.
export class Encodable {
    eq(/* other */) {
        console.error("`eq` must be implemented for each subclass.");
    }
}

export class Colour extends Encodable {
    constructor(h, s, l, a = 1, name) {
        super();
        [this.h, this.s, this.l, this.a] = [h, s, l, a];
        this._name = name;
    }

    // Colours can be constructed before the runtime has loaded.
    get name() {
        return this._name === undefined ? Colour.colour_name(this.hsla()) : this._name;
    }

    static black() {
        return new Colour(0, 0, 0);
    }

    /// Returns a standard colour name associated to the `[h, s, l, a]` value, or `null` if none
    /// exists. Currently, this is only used to associate tooltips to colours swatches in the UI.
    static colour_name(hsla) {
        return runtimeFunction("ffi_runtime_colour_name")(...hsla) || null;
    }

    hsla() {
        return [this.h, this.s, this.l, this.a];
    }

    rgba() {
        return Array.from(runtimeFunction("ffi_runtime_colour_rgba")(this.h, this.s, this.l, this.a));
    }

    toJSON() {
        return Array.from(runtimeFunction("ffi_runtime_colour_json")(...this.hsla()));
    }

    toString() {
        return `${this.h},${this.s},${this.l},${this.a}`;
    }

    css() {
        return `hsla(${this.h}, ${this.s}%, ${this.l}%, ${this.a})`;
    }

    /// Returns whether two colours are equal, ignoring names.
    eq(other) {
        return runtimeFunction("ffi_runtime_colour_equal")(...this.hsla(), other.h, other.s, other.l, other.a);
    }

    is_not_black() {
        return runtimeFunction("ffi_runtime_colour_is_not_black")(...this.hsla());
    }
}

/// Returns a `Map` containing the current URL's query parameters, as well as parameters stored in
/// the fragment identifier. If a parameter is found in both the query string and the fragment
/// identifier, the query string parameter is prioritised.
export function url_parameters() {
    const { hash, search } = window.location;
    return new Map(JSON.parse(runtimeFunction("ffi_runtime_url_parameters")(hash, search)));
}
