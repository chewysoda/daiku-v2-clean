// Retakes the README's screenshots from the built-in ESP32 example, in a fresh browser profile.
// Usage: npm run dev, then: node e2e/readme-shots.mjs [out folder] [base url]
import { chromium } from "@playwright/test";

const out = process.argv[2] ?? ".github/media";
const base = process.argv[3] ?? "http://localhost:1420";

const when = "2026-11-10T09:00:00.000Z";
const row = (id, type, data) => [id, { id, type, parent_id: null, data, is_sample: true, created_at: when, updated_at: when }];
const decision = (id, d) => row(id, "build_decision", { project: "", why: "", status: "approved", basis: "evidence", essential: false, evidence_ids: [], claim_ids: [], lab_decision_id: null, superseded_by: null, depends_on: [], ...d });
const task = (id, order, d) => row(id, "build_task", { project: "", pack: "", flow: "", status: "todo", order, prerequisites: [], decision_ids: [], source_ids: [], repo_paths: [], exclusions: "", questions: "", ...d });

/** The example has no build plan of its own, so this one is written from its brief. */
const buildPlan = (quote) => [
  decision("shot-d1", { title: "Refuse pull-ups on GPIO 34–39", statement: "GPIO 34–39 are input only and have no internal pull-ups. Refuse the wire and say why.", why: "Espressif's GPIO guide says so.", essential: true, evidence_ids: quote("GPIO34-39 are input only"), claim_ids: ["esp-c1"] }),
  decision("shot-d2", { title: "Generate Arduino C++ first", statement: "Generate an Arduino sketch. MicroPython comes later.", why: "It leads the code target decision, though most of the scores are still guesses.", basis: "assumption", lab_decision_id: "d-esp32" }),
  decision("shot-d3", { title: "Bundle arduino-cli", statement: "Ship arduino-cli with the app.", why: "Still an open question in the brief.", status: "proposed", basis: "preference" }),
  task("shot-t1", 1, { title: "Typed ports", goal: "Connect nodes by typed ports, and refuse a wrong wire with its reason.", status: "done", pass: "A digital output can't be wired to an analog input\nThe refusal says why" }),
  task("shot-t2", 2, { title: "Pin validation", goal: "Check every pin against the DevKitC's rules before upload.", status: "in_progress", prerequisites: ["shot-t1"], decision_ids: ["shot-d1"], source_ids: quote("GPIO34-39 are input only"), pass: "A pull-up on GPIO 35 is refused\nADC2 pins are refused while Wi-Fi is on" }),
  task("shot-t3", 3, { title: "Code preview", goal: "Show the Arduino sketch as the graph changes.", prerequisites: ["shot-t1"], decision_ids: ["shot-d2"], pass: "The blink-plus-button example compiles\nNo delay() in the generated code" }),
  task("shot-t4", 4, { title: "One-click upload", goal: "Compile and upload with arduino-cli.", prerequisites: ["shot-t2", "shot-t3"], pass: "The blink-plus-button example runs on a real board" }),
];

const scrollTo = (locator) => locator.evaluate((el) => el.scrollIntoView({ block: "start" }));

/** Name, path, and what to do before the picture. */
const shots = [
  ["home", "/home"],
  [
    "board",
    "/board/b-esp32",
    async (page) => {
      // Fitted to the window the cards are too small to read, so zoom in on the sourced half.
      await page.mouse.move(560, 110);
      await page.keyboard.down("Control");
      for (let i = 0; i < 3; i++) await page.mouse.wheel(0, -100);
      await page.keyboard.up("Control");
      await page.mouse.move(1200, 700);
    },
  ],
  ["library", "/library"],
  ["claims", "/explore/claims"],
  ["lab", "/decide/d-esp32", (page) => scrollTo(page.getByText("A leads").first())],
  ["requirements", "/decide/d-esp32-case/requirements"],
  ["threads", "/threads"],
  ["handoff", "/handoff"],
  ["tasks", "/handoff/tasks", (page) => scrollTo(page.getByRole("region", { name: "Tasks", exact: true }))],
];

const browser = await chromium.launch({ channel: "msedge" });
const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, colorScheme: "dark" });
const page = await context.newPage();
const errors = [];
page.on("pageerror", (e) => errors.push(String(e)));

await page.goto(`${base}/#/board/b-esp32`);
await page.getByTestId("item-sticky").first().waitFor();
await page.waitForFunction(() => JSON.parse(localStorage.getItem("daiku-preview-db") ?? "{}").assets?.length > 0);
const quoteId = await page.evaluate(() => JSON.parse(localStorage.getItem("daiku-preview-db")).assets.find(([, a]) => a.kind === "quote" && /34.39/.test(a.title))?.[0]);
if (!quoteId) throw new Error("The GPIO 34–39 quote isn't in the example any more");
await page.evaluate((rows) => {
  const db = JSON.parse(localStorage.getItem("daiku-preview-db"));
  db.records = [...db.records, ...rows];
  localStorage.setItem("daiku-preview-db", JSON.stringify(db));
}, buildPlan(() => [quoteId]));
await page.reload();

for (const [name, path, prepare] of shots) {
  await page.goto(`${base}/#${path}`);
  await page.waitForTimeout(name === "threads" ? 4000 : 1800);
  if (prepare) {
    await prepare(page);
    await page.waitForTimeout(700);
  }
  // Leaves out the title strip, which says "browser preview" here and is the window's title bar in the app.
  await page.screenshot({ path: `${out}/${name}.png`, clip: { x: 0, y: 38, width: 1440, height: 862 } });
}
await browser.close();
if (errors.length) {
  console.error(errors.join("\n"));
  process.exitCode = 1;
}
