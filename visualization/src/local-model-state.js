export function localModelFacts(
  model,
  now = Date.now() / 1000,
  connected = true,
) {
  const age = now - Number(model?.lastSeen);
  const fresh = connected && Number.isFinite(age) && age >= -5 && age < 15;
  const observed = !!(
    fresh &&
    model?.activityObserved === true &&
    ["working", "idle"].includes(model.activity)
  );
  return {
    observed,
    working:
      observed &&
      model.activity === "working" &&
      model.available !== false &&
      model.runtimeOnline !== false,
    status:
      fresh && model?.runtimeOnline === false
        ? "Local runtime offline"
        : fresh && model?.available === false
          ? "Local model unavailable"
          : observed
            ? model.activity === "working"
              ? "Working on the floor"
              : "Off duty"
            : "Activity unknown",
    model: typeof model?.model === "string" ? model.model : "Local 9B model",
    available:
      fresh && typeof model?.available === "boolean" ? model.available : null,
    loaded: fresh && typeof model?.loaded === "boolean" ? model.loaded : null,
    runtimeOnline:
      fresh && typeof model?.runtimeOnline === "boolean"
        ? model.runtimeOnline
        : null,
    source:
      typeof model?.source === "string"
        ? model.source
        : "Ornith activity not observed",
  };
}
