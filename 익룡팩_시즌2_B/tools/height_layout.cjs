// Resolve layout percentages against the original PC design before changing any units.
// The viewport is the usable game area in the PC reference (about 640 x 328 UI units).
const VIEW = [640, 328];
const fill = ["100%", "100%"];
const pct = (v, d, unit = "%") => v === 0 ? 0 : Number((100 * v / d).toFixed(5)) + unit;
function length(v, parent) {
    if (typeof v === "number") return v;
    if (v === undefined || v === "default" || v === "fill") return parent;
    if (/^-?[\d.]+px$/.test(v)) return parseFloat(v);
    const match = /^(-?[\d.]+)%\s*(?:([+-])\s*([\d.]+)px)?$/.exec(v);
    return match ? parent * Number(match[1]) / 100 + (match[2] === "-" ? -1 : 1) * Number(match[3] || 0) : NaN;
}
function measure(size, parent) {
    return [0, 1].map(i => length(Array.isArray(size) ? size[i] : undefined, parent[i]));
}
function local(vector, parent, own) {
    if (!Array.isArray(vector)) return vector;
    return vector.map((v, i) => {
        if (typeof v !== "number" || !v) return v;
        if (parent[i] > 0 && Number.isFinite(parent[i])) return pct(v, parent[i]);
        const other = own[1 - i];
        return other > 0 && Number.isFinite(other) ? pct(v, other, i ? "%x" : "%y") : v;
    });
}
function scaleLayout(ui, entries) {
    const out = JSON.parse(JSON.stringify(ui));
    const defs = new Map(Object.keys(ui).map(key => [ui.namespace + "." + key.split("@")[0], key]));
    const visited = new Set();
    function definition(name, parent, screen = false, env = {}) {
        const key = defs.get(name);
        if (!key || visited.has(key)) return;
        visited.add(key);
        visit(ui[key], out[key], parent, screen, env, key.split("@")[1]);
    }
    function visit(src, dst, parent, screen, inherited, ref) {
        const base = ui[defs.get(ref)] || {};
        const vars = { ...inherited };
        for (const obj of [base, src]) for (const [k,v] of Object.entries(obj)) {
            if (k.startsWith("$") && k.endsWith("|default")) vars[k.split("|")[0]] ??= v;
            else if (k.startsWith("$")) vars[k] = v;
        }
        function resolve(v) { return typeof v === "string" && v.startsWith("$") ? vars[v] : v; }
        const expression = src.size ?? base.size;
        const originalSize = resolve(expression);
        const own = measure(originalSize, parent);
        if (Array.isArray(src.max_size)) {
            const maximum = measure(src.max_size, parent);
            maximum.forEach((limit, axis) => {
                if (Number.isFinite(limit)) own[axis] = Math.min(own[axis], limit);
            });
        }
        function vector(v) {
            const p = local(v, parent, own);
            if (!screen || !Array.isArray(v)) return p;
            if (typeof v[0] === "number" && v[0] && own[1] > 0 && Number.isFinite(own[1])) p[0] = pct(v[0],own[1],"%y");
            return p;
        }
        for (const k of ["size","offset","max_size","min_size"]) {
            if (Array.isArray(src[k])) dst[k] = vector(src[k]);
        }
        // Instances supply texture and hit-box geometry to the same button template.
        // A nested panel that fills that button must not apply its parent percentage twice.
        if (src.size === "$button_size" && !src["$button_size|default"] && inherited.$fillsButton) dst.size = fill;
        if (base["$button_size|default"]) {
            const button = resolve(vars.$button_size), box = measure(button, base.size === "$button_size" ? parent : own);
            for (const k of ["$button_size","$button_offset","$icon_size","$icon_offset","$text_size","$text_offset"]) {
                const v = vars[k]; if (!Array.isArray(v)) continue;
                const basis = k === "$button_size" ? (base.size === "$button_size" ? parent : own)
                    : k === "$button_offset" ? (base.offset === "$button_offset" ? parent : own) : box;
                dst[k] = local(v,basis,box);
            }
        }
        for (const [key,v] of Object.entries(src)) {
            if (key.startsWith("$") && /(?:scroll|view_port|cell_image|item_renderer).*?(?:size|offset)(?:_touch)?$/.test(key) && Array.isArray(v)) dst[key]=local(v,own,own);
        }
        if (src["$button_size|default"] && src.size === "$button_size") vars.$fillsButton = true;
        if (ref && defs.has(ref)) {
            definition(ref,parent,screen,vars);
            if (!src.size && Array.isArray(base.size) && base.size.some(v=>typeof v==="number"&&v!==0)) dst.size=vector(base.size);
        }
        for (let i=0;i<(src.controls || []).length;i++) {
            for (const [key,child] of Object.entries(src.controls[i])) {
                const wide = screen && (!originalSize || originalSize[0] === "100%" || originalSize[0] === "default");
                if (child && typeof child === "object") visit(child,dst.controls[i][key],own,wide,vars,key.split("@")[1]);
            }
        }
        for (const key of ["$scrolling_content","$unchecked_control","$checked_control","$unchecked_hover_control","$checked_hover_control"]) {
            if (typeof src[key] === "string") {
                const vp=src.$scroll_view_port_size || src.$view_port_size || src.$scrolling_pane_size;
                const scroll = key === "$scrolling_content";
                definition(src[key],scroll && Array.isArray(vp) ? measure(vp,own) : own,false,vars);
                const target = defs.get(src[key]);
                const size = ui[target]?.size;
                if (scroll && Array.isArray(size) && size.every(n => typeof n === "number" && n > 0)) {
                    // A scrolling pane measures its content height. Use the known width
                    // to avoid feeding that height back into its own calculation.
                    out[target].size[1] = pct(size[1], size[0], "%x");
                }
            }
        }
        if (src.grid_item_template) definition(src.grid_item_template,own,false,vars);
        if (src.factory?.control_name) definition(src.factory.control_name,own,false,vars);
        for (const target of Object.values(src.factory?.control_ids || {})) definition(target.replace(/^@/,""),own,false,vars);
        for (const anim of [...(Array.isArray(src.anims) ? src.anims : []), src.size]) {
            if (typeof anim !== "string" || !anim.startsWith("@")) continue;
            const key = defs.get(anim.slice(1));
            if (!["size","offset"].includes(ui[key]?.anim_type)) continue;
            for (const end of ["from","to"]) out[key][end] = vector(ui[key][end]);
        }
    }
    for (const [key,parent=VIEW,screen=true] of entries) definition(ui.namespace+"."+key.split("@")[0],parent,screen);
    return out;
}
module.exports = { scaleLayout, VIEW, pct };

