// Saved workflows { name, command, createdAt }. Nothing here touches the page.

/** The workflows in saved JSON text, sorted by name, without anything unusable. */
export function readWorkflows(json) {
  let saved = [];
  try {
    saved = JSON.parse(json || "[]");
  } catch {
    /* nothing usable was saved */
  }
  return (Array.isArray(saved) ? saved : [])
    .filter((item) => typeof item?.name === "string" && typeof item.command === "string")
    .map(({ name, command, createdAt }) => ({ name, command, createdAt: createdAt || new Date().toISOString() }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

/** The workflows with one more, in place of any other of its name. */
export function withWorkflow(workflows, name, command) {
  return [...withoutWorkflow(workflows, name), { name, command, createdAt: new Date().toISOString() }];
}

export function withoutWorkflow(workflows, name) {
  return workflows.filter((workflow) => workflow.name !== name);
}
