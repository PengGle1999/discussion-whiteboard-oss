type BaseItem = Readonly<{ key: string; x: number; y: number }>;
export type BoardAddShapeItem = BaseItem & Readonly<{ type: "rectangle" | "ellipse" | "diamond"; width: number; height: number; label?: string }>;
export type BoardAddItem = BoardAddShapeItem
  | (BaseItem & Readonly<{ type: "text"; text: string; fontSize?: number }>)
  | (BaseItem & Readonly<{ type: "arrow"; points: readonly (readonly [number, number])[]; startKey?: string; endKey?: string }>)
  | (BaseItem & Readonly<{ type: "image"; materialId: string; width: number; height: number }>)
  | (BaseItem & Readonly<{ type: "source-card"; materialId: string }>);
export type BoardAddInput = Readonly<{ meetingId: string; operationId: string; snapshotId: string; dependencySetIds: readonly string[]; items: readonly BoardAddItem[] }>;

const fail = (): never => { throw new Error("invalid-add-input"); };
const safePattern = "^[A-Za-z0-9_-]+$(?![\\s\\S])";
const snapshotPattern = "^[A-Za-z0-9_:.-]+$(?![\\s\\S])";
const malformedUnicode = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/u;
const controls = /[\u0000-\u001f\u007f-\u009f]/u;
const str = (value: unknown, max: number, min = 1, pattern?: string): string => {
  if (typeof value !== "string" || value.length < min || value.length > max || malformedUnicode.test(value) || (pattern && !new RegExp(pattern, "u").test(value))) return fail();
  return value;
};
const num = (value: unknown, max: number, min = -max): number => {
  if (typeof value !== "number" || !Number.isFinite(value) || value < min || value > max) return fail();
  return value;
};
const size = (value: unknown): number => { const n = num(value, 100_000, 0); return n > 0 ? n : fail(); };
const record = (value: unknown, allowed: string[], required = allowed): Record<string, unknown> => {
  if (!value || typeof value !== "object" || Array.isArray(value)) return fail();
  const proto = Object.getPrototypeOf(value);
  if (proto !== Object.prototype && proto !== null) return fail();
  const keys = Reflect.ownKeys(value);
  if (keys.length > allowed.length) return fail();
  const copy: Record<string, unknown> = Object.create(null);
  for (const key of keys) {
    if (typeof key !== "string" || !allowed.includes(key)) return fail();
    const d = Object.getOwnPropertyDescriptor(value, key);
    if (!d || !("value" in d) || !d.enumerable) return fail();
    copy[key] = d.value;
  }
  if (required.some(key => !Object.hasOwn(copy, key))) return fail();
  return copy;
};
const array = (value: unknown, min: number, max: number): unknown[] => {
  if (!Array.isArray(value) || Object.getPrototypeOf(value) !== Array.prototype) return fail();
  const length = Object.getOwnPropertyDescriptor(value, "length")?.value;
  if (!Number.isInteger(length) || length < min || length > max) return fail();
  if (Reflect.ownKeys(value).length !== length + 1) return fail();
  const copy: unknown[] = [];
  for (let i = 0; i < length; i++) {
    const d = Object.getOwnPropertyDescriptor(value, String(i));
    if (!d || !("value" in d) || !d.enumerable) return fail();
    copy.push(d.value);
  }
  return copy;
};

export function parseBoardAddInput(value: unknown): BoardAddInput {
  try {
    const root = record(value, ["meetingId", "operationId", "snapshotId", "dependencySetIds", "items"]);
    let textUnits = 0;
    // Bound string work before any serialization; count the normalized JSON below.
    let bytes = 2;
    const charge = (count: number) => { bytes += count; if (bytes > 128 * 1024) fail(); };
    const chargeString = (s: string) => {
      charge(2);
      for (const c of s) { const cp = c.codePointAt(0)!; charge(c === '\b' || c === '\f' || c === '\n' || c === '\r' || c === '\t' ? 2 : cp < 32 ? 6 : c === '"' || c === "\\" ? 2 : cp < 128 ? 1 : cp < 2048 ? 2 : cp < 65536 ? 3 : 4); }
      return s;
    };
    const string = (v: unknown, max: number, min = 1, pattern?: string) => chargeString(str(v, max, min, pattern));
    const id = (v: unknown, max = 64) => string(v, max, 1, safePattern);
    const snapshot = (v: unknown) => string(v, 256, 1, snapshotPattern);
    const text = (v: unknown, max: number, min = 0) => { const s = string(v, max, min); textUnits += s.length; if (textUnits > 16384) fail(); return s; };
    const material = (v: unknown) => { const s = string(v, 256); return controls.test(s) ? fail() : s; };
    const dependencies = array(root.dependencySetIds, 1, 16).map(snapshot);
    if (new Set(dependencies).size !== dependencies.length) return fail();
    const items = array(root.items, 1, 64).map((raw): BoardAddItem => {
      const common = ["key", "type", "x", "y"];
      // Inspect type via its descriptor, never invoke arbitrary getters.
      if (!raw || typeof raw !== "object") return fail();
      const typeDescriptor = Object.getOwnPropertyDescriptor(raw, "type");
      const type = typeDescriptor && "value" in typeDescriptor ? typeDescriptor.value : undefined;
      const extras = type === "text" ? ["text", "fontSize"] : ["rectangle", "ellipse", "diamond"].includes(type) ? ["width", "height", "label"] : type === "arrow" ? ["points", "startKey", "endKey"] : type === "image" ? ["materialId", "width", "height"] : type === "source-card" ? ["materialId"] : fail();
      const optional = ["fontSize", "label", "startKey", "endKey"];
      const item = record(raw, [...common, ...extras], [...common, ...extras.filter(k => !optional.includes(k))]);
      const base = { key: id(item.key), x: num(item.x, 1e6), y: num(item.y, 1e6) };
      if (type === "text") return Object.freeze({ ...base, type, text: text(item.text, 4096, 1), ...(Object.hasOwn(item, "fontSize") ? { fontSize: num(item.fontSize, 96, 12) } : {}) });
      if (type === "rectangle" || type === "ellipse" || type === "diamond") return Object.freeze({ ...base, type, width: size(item.width), height: size(item.height), ...(Object.hasOwn(item, "label") ? { label: text(item.label, 1024) } : {}) });
      if (type === "arrow") {
        const points = array(item.points, 2, 16).map(p => { const pair = array(p, 2, 2); return Object.freeze([num(pair[0], 1e6), num(pair[1], 1e6)] as const); });
        return Object.freeze({ ...base, type, points: Object.freeze(points), ...(Object.hasOwn(item, "startKey") ? { startKey: id(item.startKey) } : {}), ...(Object.hasOwn(item, "endKey") ? { endKey: id(item.endKey) } : {}) });
      }
      if (type === "image") return Object.freeze({ ...base, type, materialId: material(item.materialId), width: size(item.width), height: size(item.height) });
      return Object.freeze({ ...base, type: "source-card", materialId: material(item.materialId) });
    });
    if (new Set(items.map(item => item.key)).size !== items.length) return fail();
    const shapes = new Set(items.filter(i => ["rectangle", "ellipse", "diamond"].includes(i.type)).map(i => i.key));
    for (const item of items) if (item.type === "arrow") for (const key of [item.startKey, item.endKey]) if (key !== undefined && !shapes.has(key)) return fail();
    const result = Object.freeze({ meetingId: id(root.meetingId, 96), operationId: id(root.operationId), snapshotId: snapshot(root.snapshotId), dependencySetIds: Object.freeze(dependencies), items: Object.freeze(items) });
    bytes = 0;
    // Only walk the detached, validated data. No caller getters or toJSON hooks run.
    const count = (v: unknown): void => {
      if (typeof v === "string") { chargeString(v); return; }
      if (typeof v === "number") { charge(String(v).length); return; }
      if (Array.isArray(v)) { charge(2 + Math.max(0, v.length - 1)); for (const child of v) count(child); return; }
      const entries = Object.entries(v as Record<string, unknown>);
      charge(2 + Math.max(0, entries.length - 1));
      for (const [key, child] of entries) { chargeString(key); charge(1); count(child); }
    };
    count(result);
    return result;
  } catch { return fail(); }
}

const object = (properties: Record<string, unknown>, required = Object.keys(properties)) => ({ type: "object", additionalProperties: false, properties, required });
const identifier = (maxLength: number, pattern = safePattern) => ({ type: "string", minLength: 1, maxLength, pattern, description: `Parser limit: ${maxLength} UTF-16 code units.` });
const position = { type: "number", minimum: -1e6, maximum: 1e6 };
const dimension = { type: "number", exclusiveMinimum: 0, maximum: 100_000 };
const common = { key: identifier(64), x: position, y: position };
const materialId = { type: "string", minLength: 1, maxLength: 256, pattern: "^[^\\u0000-\\u001f\\u007f-\\u009f]+$(?![\\s\\S])", description: "Valid Unicode without controls. Parser limit: 256 UTF-16 code units; JSON Schema maxLength counts code points." };
const itemSchema = (type: string, properties: Record<string, unknown>, optional: string[] = []) => object({ ...common, type: { const: type }, ...properties }, [...Object.keys(common), "type", ...Object.keys(properties).filter(k => !optional.includes(k))]);
export const MEETING_ADD_TOOL_DEFINITION = Object.freeze({
  name: "board_add" as const,
  description: "Add a bounded batch after explicit local addition consent. Read permission alone is insufficient. During human-requested discussion summarization, automatically surface each distinct point as a standalone text element starting with 【暫定結論】, 【待確認】, 【下一步】, or 【新方案】 (English: [Decision], [Question], [Next step], [Proposal]). These appear in Notes. Check the current scene first. Never duplicate an existing point or overwrite a human correction. Updating a point requires separate modification consent and a fresh snapshot. Layout coordinates/sizes may be normalized by native label fitting and arrow binding. Keys must be unique; arrow bindings target shapes in this batch only. Valid Unicode; text/labels <=16384 UTF-16 units; input <=128KiB. Inspect the returned receipt: saved, applied-unsaved, rejected or unknown. Never blindly retry unknown with a new operationId; query board_add_status. At most 128 durable receipts per workspace generation; full capacity fails closed.",
  inputSchema: object({
    meetingId: identifier(96), operationId: identifier(64), snapshotId: identifier(256, snapshotPattern),
    dependencySetIds: { type: "array", minItems: 1, maxItems: 16, uniqueItems: true, items: identifier(256, snapshotPattern) },
    items: { type: "array", minItems: 1, maxItems: 64, items: { oneOf: [
      itemSchema("text", { text: { type: "string", minLength: 1, maxLength: 4096, description: "Valid Unicode. Parser limit: 4096 UTF-16 code units; JSON Schema maxLength counts code points." }, fontSize: { type: "number", minimum: 12, maximum: 96 } }, ["fontSize"]),
      ...["rectangle", "ellipse", "diamond"].map(type => itemSchema(type, { width: dimension, height: dimension, label: { type: "string", maxLength: 1024, description: "Valid Unicode. Parser limit: 1024 UTF-16 code units; JSON Schema maxLength counts code points." } }, ["label"])),
      itemSchema("arrow", { points: { type: "array", minItems: 2, maxItems: 16, items: { type: "array", minItems: 2, maxItems: 2, items: position } }, startKey: identifier(64), endKey: identifier(64) }, ["startKey", "endKey"]),
      itemSchema("image", { materialId, width: dimension, height: dimension }), itemSchema("source-card", { materialId }),
    ] } },
  }),
});

export {record as strictRecord, array as strictArray, str as boundedString, num as boundedNumber};
