const fields = new Set(["resolution", "quality", "ratio", "videoMode", "audioMode", "duration"]);

function normalizedValue(key: string, value: string) {
  if (key === "duration") return value.replace(/s$/i, "");
  if (key === "quality") return value.toLowerCase();
  if (key === "resolution") return value.toLowerCase().replace(/^(\d+p)(?:竖|横|\(\d+:\d+\))$/, "$1");
  return value;
}

/** Specs match the normalized request parameters sent by our existing media producers. */
export function normalizePriceSpec(value: string): string {
  if (value.trim() === "default") return "default";
  const parts = value.trim().split("&").map(part => part.trim().split("="));
  if (!parts.length || parts.length > fields.size || parts.some(([key, val, extra]) => !fields.has(key) || !val || extra !== undefined || !/^[a-zA-Z0-9._:/-]{1,80}$/.test(val)))
    throw new Error("规格格式无效，例如 resolution=1080p 或 resolution=2k&quality=hd");
  if (new Set(parts.map(([key]) => key)).size !== parts.length) throw new Error("规格条件不能重复");
  if (parts.some(([key, val]) => key === "duration" && !/^[1-9]\d{0,5}s?$/i.test(val))) throw new Error("时长须为正整数秒");
  return parts.sort(([left], [right]) => left.localeCompare(right)).map(([key, val]) => key + "=" + normalizedValue(key, val)).join("&");
}

export function priceSpecMatches(specKey: string, parameters: Record<string, unknown> = {}) {
  return specKey === "default" || specKey.split("&").every(part => {
    const [key, value] = part.split("=");
    const actual = key === "duration" ? parameters.duration ?? parameters.durationSeconds : parameters[key];
    return normalizedValue(key, String(actual ?? "").trim()) === normalizedValue(key, value);
  });
}

export function priceSpecsAmbiguous(left: string, right: string) {
  left = normalizePriceSpec(left);
  right = normalizePriceSpec(right);
  if (left === "default" || right === "default" || left === right) return false;
  const a = Object.fromEntries(left.split("&").map(part => part.split("=")));
  const b = Object.fromEntries(right.split("&").map(part => part.split("=")));
  return Object.keys(a).length === Object.keys(b).length && Object.keys(a).every(key => !(key in b) || a[key] === b[key]);
}

/** A specific contract wins over the default; ambiguous equally specific contracts fail closed. */
export function selectPriceSpec<T extends { specKey: string }>(values: T[], parameters: Record<string, unknown> = {}): T | undefined {
  const matches = values.filter(value => priceSpecMatches(value.specKey, parameters));
  const specificity = (value: T) => value.specKey === "default" ? 0 : value.specKey.split("&").length;
  matches.sort((left, right) => specificity(right) - specificity(left));
  if (matches[1] && specificity(matches[0]) === specificity(matches[1])) throw new Error("多个计费规格同时匹配，请管理员消除重叠条件");
  return matches[0];
}
