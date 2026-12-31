import { describe, expect, it } from "vitest";
import { addLabel, applySuggestions, buildTopicMap, objectTypeOf, parseLabels, parseModelTopics, removeLabel, ruleLabels, suggestWithModel } from "./classify";

describe("labels in tags", () => {
  it("reads origins from the tag form", () => {
    expect(parseLabels("markdown topic:power topic:wifi~rule topic:cost~model other")).toEqual([
      { topic: "power", by: "you" },
      { topic: "wifi", by: "rule" },
      { topic: "cost", by: "model" },
    ]);
  });
  it("your label replaces a suggestion and is never overwritten", () => {
    let tags = applySuggestions("markdown", [{ topic: "power", by: "rule" }]);
    expect(tags).toBe("markdown topic:power~rule");
    tags = addLabel(tags, "Power");
    expect(tags).toBe("markdown topic:power");
    expect(applySuggestions(tags, [{ topic: "power", by: "model" }, { topic: "cost", by: "rule" }])).toBe("markdown topic:power topic:cost~rule");
  });
  it("a removed label stays removed until you add it again", () => {
    const tags = removeLabel("a topic:power~model", "power");
    expect(tags).toBe("a notopic:power");
    expect(applySuggestions(tags, [{ topic: "power", by: "rule" }])).toBe(tags);
    expect(addLabel(tags, "power")).toBe("a topic:power");
  });
});

describe("rules", () => {
  const assets = [{ tags: "battery esp32 2024 markdown converted" }, { tags: "battery conversion-failed topic:x" }];
  const map = buildTopicMap(assets, ["Garden Sensor Hub", "Ox"]);
  it("builds topics from your tags and project names, not system tags", () => {
    expect(Object.keys(map).sort()).toEqual(["battery", "esp32", "garden-sensor-hub"]);
  });
  it("labels by words in the title or text, skipping what is already tagged", () => {
    const labels = ruleLabels({ title: "Notes on the sensor hub", notes: "Battery life is two days on the ESP32.", tags: "esp32" }, map);
    expect(labels).toEqual([
      { topic: "battery", by: "rule" },
      { topic: "garden-sensor-hub", by: "rule" },
    ]);
    expect(ruleLabels({ title: "Cats", notes: "none of it", tags: "" }, map)).toEqual([]);
  });
  it("gives an object type from the file kind", () => {
    expect(objectTypeOf({ kind: "file", file_path: "C:/x/ab.xlsx", title: "t", via: null })).toBe("spreadsheet");
    expect(objectTypeOf({ kind: "file", file_path: null, title: "t", via: "plan.docx (Word, as Markdown)" })).toBe("document");
    expect(objectTypeOf({ kind: "image", file_path: null, title: "t", via: null })).toBe("picture");
  });
});

describe("model answer parsing", () => {
  const list = ["power", "wireless", "storage", "cost"];
  it("accepts only the strict shape with items from the list, at most three", () => {
    expect(parseModelTopics('{"topics":["power","Storage"]}', list)).toEqual(["power", "storage"]);
    expect(parseModelTopics('{"topics":["power","wireless","storage","cost"]}', list)).toEqual(["power", "wireless", "storage"]);
    expect(parseModelTopics('{"topics":[]}', list)).toEqual([]);
  });
  it("rejects anything else", () => {
    expect(parseModelTopics("power, cost", list)).toBeNull();
    expect(parseModelTopics('{"topics":["batteries"]}', list)).toBeNull();
    expect(parseModelTopics('{"topics":"power"}', list)).toBeNull();
    expect(parseModelTopics('{"labels":["power"]}', list)).toBeNull();
    expect(parseModelTopics('{"topics":[1]}', list)).toBeNull();
  });
  it("suggestWithModel marks labels as the model's, and throws on a bad answer", async () => {
    const good = await suggestWithModel({ title: "t", notes: "n" }, list, "m", async () => '{"topics":["cost"]}');
    expect(good).toEqual([{ topic: "cost", by: "model" }]);
    await expect(suggestWithModel({ title: "t", notes: "n" }, list, "m", async () => "sure!")).rejects.toThrow(/expected format/);
  });
});
