import test from "node:test";
import assert from "node:assert/strict";
import { machineLabel, applyMachineLabels, LABEL_MAX } from "../src/machine-label.js";

test("uses the name the board reported", () => {
  assert.equal(machineLabel({ id: "alpha", label: "Studio Mac" }), "Studio Mac");
});
test("falls back when the name is missing or empty", () => {
  assert.equal(machineLabel({ id: "alpha" }), "This Mac");
  assert.equal(machineLabel({ id: "beta", label: "  " }), "Other Mac");
  assert.equal(machineLabel(undefined, "beta"), "Other Mac");
});
test("long names are capped and control characters removed", () => {
  const out = machineLabel({ id: "alpha", label: "x".repeat(200) + "\n" });
  assert.equal(out.length, LABEL_MAX);
  assert.equal(machineLabel({ id: "alpha", label: "a\u0007b" }), "ab");
});
test("HTML-looking names are written as plain text", () => {
  const el = { dataset: { machineLabel: "alpha" }, textContent: "" };
  const root = { querySelectorAll: () => [el] };
  applyMachineLabels(root, [{ id: "alpha", label: "<img src=x onerror=1>" }]);
  assert.equal(el.textContent, "<img src=x onerror=1>");
});
test("each element gets its own machine's label", () => {
  const a = { dataset: { machineLabel: "alpha" }, textContent: "" };
  const b = { dataset: { machineLabel: "beta" }, textContent: "" };
  applyMachineLabels({ querySelectorAll: () => [a, b] }, [{ id: "alpha", label: "One" }]);
  assert.equal(a.textContent, "One");
  assert.equal(b.textContent, "Other Mac");
});
