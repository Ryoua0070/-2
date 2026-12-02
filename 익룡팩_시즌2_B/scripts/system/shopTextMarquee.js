import { ActionFormData } from "@minecraft/server-ui";

// Kept in sync with tools/build_shop_text_marquee.cjs.
const VIEW_WIDTH = 54;
const FONT_SCALE = 0.9;
// Bound UI variants: every entry creates a label in every shop button.
const DISTANCES = [...Array.from({ length: 33 }, (_, index) => index * 4.5), 180, 216, 270, 320, 384, 512, 768, 1024];
const MARKER_PREFIX = "§r§o§r§l§r";
const DIGITS = "abcdef";

function marker(index) {
    return MARKER_PREFIX + "§" + DIGITS[Math.floor(index / 216)] + "§" + DIGITS[Math.floor(index / 36) % 6] + "§" + DIGITS[Math.floor(index / 6) % 6] + "§" + DIGITS[index % 6] + "§r";
}

export function estimateShopNameWidth(text) {
    const name = text.replace(/§./gu, "");
    let width = 0;
    for (const character of Array.from(name)) {
        if (character === " ") width += 4;
        else if (/[il!.,:;'|]/u.test(character)) width += 2;
        else if (/[I\[\]()tfr]/u.test(character)) width += 4;
        else if (character.codePointAt(0) < 128) width += 6;
        else width += 10;
    }
    return width * FONT_SCALE;
}

export function decorateShopButtonText(text) {
    if (typeof text !== "string" || text === "" || text.includes(MARKER_PREFIX)) return text;
    const name = text.split(/\r?\n/u, 1)[0];
    if (Array.from(name.replace(/§./gu, "")).length <= 8) return text;
    const overflow = Math.max(0, Number((estimateShopNameWidth(name) - VIEW_WIDTH).toFixed(1)));
    // Never scroll past the name's end; leave at most 4.5px at normal widths.
    let index = 0;
    while (index + 1 < DISTANCES.length && DISTANCES[index + 1] <= overflow) index++;
    return text + marker(index);
}

// This adapter preserves button order, icons, lock markers and response indices.
// Only the two existing shop routes receive the invisible animation selector.
const installed = Symbol.for("pa.shopTextMarquee");
if (!ActionFormData.prototype[installed]) {
    const routes = new WeakMap();
    const originalTitle = ActionFormData.prototype.title;
    const originalButton = ActionFormData.prototype.button;
    ActionFormData.prototype.title = function (title) {
        const result = originalTitle.call(this, title);
        routes.set(this, title === "shop" || title === "buy_shop");
        return result;
    };
    ActionFormData.prototype.button = function (text, ...args) {
        return originalButton.call(this, routes.get(this) ? decorateShopButtonText(text) : text, ...args);
    };
    ActionFormData.prototype[installed] = true;
}
