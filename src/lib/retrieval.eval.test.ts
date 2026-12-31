/**
 * Retrieval evaluation on a small ESP32 fixture. Runs offline, no model, no network. It measures, for each query:
 * recall of the evidence that is required, whether the approved constraints that apply were retrieved, whether each
 * citation points at the item its snippet came from, and how many tokens of the top results are not required
 * (the "irrelevant tokens" a pack would carry for nothing). The table prints with the test; see bench/retrieval-eval.md.
 */
import { describe, expect, it } from "vitest";
import { Corpus, estimateTokens, retrieveLocal } from "./retrieval";

const asset = (id: string, title: string, credit: string | null, notes: string, tags = "") => ({ id, kind: "file", title, credit, via: null, source_url: null, tags, notes }) as never;
const note = (id: string, title: string, body: string) => ({ id, type: "note", data: { title, body } }) as never;
const decision = (id: string, title: string, statement: string, why: string, status: string, essential: boolean) =>
  ({ id, type: "build_decision", data: { title, statement, why, status, essential, basis: "preference", project: "", evidence_ids: [], claim_ids: [], lab_decision_id: null, superseded_by: null, depends_on: [] } }) as never;
const claim = (id: string, text: string) => ({ id, board_id: "b1", text }) as never;

const corpus: Corpus = {
  assets: [
    asset("a-datasheet", "ESP32 datasheet", "Espressif", "# ESP32 datasheet\n\n## Page 12\n\nDeep sleep mode keeps only the RTC running. Typical current in deep sleep is 10 uA, so a battery lasts months when the chip wakes rarely.\n\n## Page 30\n\nThe ADC2 unit is shared with the Wi-Fi driver. Analog readings on ADC2 pins fail while Wi-Fi is on, so use ADC1 pins (GPIO 32 to 39) for sensors."),
    asset("a-sdlog", "SD card logging guide", "SparkFun", "## Writing to an SD card\n\nOn the ESP32 an SD card is wired over SPI. Buffer sensor readings in RAM and store them in blocks, because every small write wears the card and costs power.\n\n## Card formats\n\nFAT32 cards up to 32 GB work with the standard library."),
    asset("a-battery", "LiPo battery sizing", "yours", "## Capacity\n\nA 2000 mAh LiPo cell powers a node that draws 0.5 mA on average for about five months. Sleep current dominates the estimate, not the radio bursts."),
    asset("a-bme", "BME280 sensor notes", "Bosch", "## Interface\n\nThe BME280 measures temperature, humidity and pressure. It talks I2C at address 0x76 or 0x77, so two sensors can share one bus."),
    asset("a-case", "Enclosure and IP rating tips", "yours", "## Outdoor use\n\nAn IP65 enclosure with a cable gland keeps rain out. Add a vent membrane so the box does not fog up."),
    asset("a-cloud", "Cloud dashboard comparison", null, "Hosted dashboards for sensor data: upload readings over MQTT and view charts online. Needs an account."),
    asset("a-logo", "Logo ideas", "yours", "Warm orange logo with rounded corners. Print on the lid of the enclosure."),
  ],
  claims: [claim("c-adc", "ADC2 pins are unusable for analog reads while Wi-Fi is active."), claim("c-sleep", "Deep sleep draws about 10 uA on the bare ESP32 chip.")],
  records: [
    note("n-meeting", "Call with the school", "They want the colours to be orange and white and a poster for the open day."),
    note("n-ble", "Provisioning idea", "Use a phone app and Bluetooth to give the node its Wi-Fi name and password the first time."),
    decision("d-offline", "Store data offline", "The node must store every reading locally on an SD card. It never needs a cloud connection or an internet account to work.", "The school has no reliable Wi-Fi in the garden.", "approved", true),
    decision("d-aws", "Use AWS IoT", "Send readings to a cloud service and store them there.", "Easier dashboards.", "proposed", true),
    decision("d-old", "Use a 9 V battery", "Power the node from a 9 V battery.", "First guess.", "superseded", true),
  ],
};

const QUERIES: { q: string; evidence: string[]; constraints: string[] }[] = [
  { q: "How long will the battery last in deep sleep?", evidence: ["a-battery", "c-sleep", "a-datasheet"], constraints: [] },
  { q: "Which pins can read analog sensors while Wi-Fi is on?", evidence: ["c-adc", "a-datasheet"], constraints: [] },
  { q: "How should the node store its sensor readings?", evidence: ["a-sdlog"], constraints: ["d-offline"] },
  { q: "Which sensor measures temperature and humidity over I2C?", evidence: ["a-bme"], constraints: [] },
  { q: "What enclosure rating is needed outdoors in rain?", evidence: ["a-case"], constraints: [] },
  { q: "Can the node send readings to the cloud?", evidence: [], constraints: ["d-offline"] },
];

const K = 5;
const flat = (s: string) => s.replace(/\s+/g, " ").trim();
const textOf = (id: string): string => {
  const a = corpus.assets.find((x) => (x as { id: string }).id === id) as { title: string; notes: string } | undefined;
  if (a) return flat(`${a.title} ${a.notes}`);
  const c = corpus.claims.find((x) => x.id === id);
  if (c) return flat(c.text);
  const r = corpus.records.find((x) => x.id === id) as { data: { title: string; body?: string; statement?: string; why?: string } } | undefined;
  return flat(`${r?.data.title ?? ""} ${r?.data.body ?? r?.data.statement ?? ""} ${r?.data.why ?? ""}`);
};

describe("retrieval evaluation (ESP32 fixture)", () => {
  const rows = QUERIES.map((x) => {
    const run = retrieveLocal(corpus, { question: x.q, depth: 1, breadth: K, citationRequired: true });
    const shown = [...run.constraints, ...run.results];
    const ids = new Set(shown.map((r) => r.id));
    const required = new Set([...x.evidence, ...x.constraints]);
    const found = x.evidence.filter((id) => ids.has(id)).length;
    const recall = x.evidence.length ? found / x.evidence.length : 1;
    const constraintsOk = x.constraints.every((id) => run.constraints.some((r) => r.id === id));
    const cited = shown.filter((r) => textOf(r.id).includes(flat(r.snippet.replace(/^…|…$/g, ""))) && r.citation.length > 0);
    const citationOk = cited.length === shown.length;
    const total = shown.reduce((n, r) => n + r.tokens, 0);
    const irrelevant = shown.filter((r) => !required.has(r.id)).reduce((n, r) => n + r.tokens, 0);
    return { x, run, shown, recall, constraintsOk, citationOk, total, irrelevant };
  });

  it("prints the table", () => {
    const line = (c: (string | number)[]) => c.map((v, i) => String(v).padEnd([52, 7, 11, 9, 8, 10][i])).join(" ");
    const out = [
      line(["query", "recall", "constraint", "citations", "tokens", "irrelevant"]),
      ...rows.map((r) => line([r.x.q, r.x.evidence.length ? `${(r.recall * 100).toFixed(0)}%` : "n/a", r.x.constraints.length ? (r.constraintsOk ? "yes" : "NO") : "n/a", r.citationOk ? "ok" : "BAD", r.total, `${r.total ? Math.round((r.irrelevant / r.total) * 100) : 0}%`])),
    ];
    const withEvidence = rows.filter((r) => r.x.evidence.length);
    const meanRecall = withEvidence.reduce((n, r) => n + r.recall, 0) / withEvidence.length;
    const total = rows.reduce((n, r) => n + r.total, 0);
    const irr = rows.reduce((n, r) => n + r.irrelevant, 0);
    out.push(`mean recall ${(meanRecall * 100).toFixed(0)}% | irrelevant tokens ${irr}/${total} (${Math.round((irr / total) * 100)}%) | top-k ${K}`);
    console.log(`\n${out.join("\n")}\n`);
    for (const r of rows) console.log(r.x.q, "=>", r.shown.map((h) => `${h.id}:${h.score.toFixed(2)}`).join(" "));
    expect(out.length).toBeGreaterThan(2);
  });

  it("finds every piece of required evidence", () => {
    for (const r of rows) expect(r.recall, r.x.q).toBe(1);
  });

  it("retrieves the approved offline-storage constraint when the question touches it", () => {
    for (const r of rows.filter((x) => x.x.constraints.length)) expect(r.constraintsOk, r.x.q).toBe(true);
  });

  it("never returns proposed or superseded decisions, or items without a source", () => {
    for (const r of rows) for (const hit of r.shown) expect(["d-aws", "d-old", "a-cloud"]).not.toContain(hit.id);
  });

  it("every citation names the item its snippet came from", () => {
    for (const r of rows) expect(r.citationOk, r.x.q).toBe(true);
  });

  it("keeps irrelevant tokens down", () => {
    const total = rows.reduce((n, r) => n + r.total, 0);
    const irr = rows.reduce((n, r) => n + r.irrelevant, 0);
    expect(irr / total).toBeLessThanOrEqual(0.55);
    expect(estimateTokens("abcd")).toBe(1);
  });
});
