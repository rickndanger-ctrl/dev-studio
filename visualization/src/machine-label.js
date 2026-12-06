// Display name of a machine: the name its own board reports (--name), set by the server.
// Names are remote text: shown only through textContent, never as markup, and capped.
export const LABEL_MAX = 40;
const DEFAULTS = { alpha: "This Mac", beta: "Other Mac" };

export function machineLabel(machine, id = machine?.id) {
  const raw = typeof machine?.label === "string" ? machine.label : "";
  const text = raw.replace(/[\u0000-\u001f\u007f]/g, "").trim().slice(0, LABEL_MAX).trim();
  return text || DEFAULTS[id] || "Machine";
}

// Writes every [data-machine-label] element from the snapshot, as plain text.
export function applyMachineLabels(root, machines) {
  for (const el of root.querySelectorAll("[data-machine-label]")) {
    const id = el.dataset.machineLabel;
    const machine = (machines || []).find((m) => m.id === id);
    const text = machineLabel(machine, id);
    if (el.textContent !== text) el.textContent = text;
  }
}
