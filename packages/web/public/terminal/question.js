// Questions with a yes or a typed answer. The page asks them itself: the desktop
// app has no prompt(), and in a VS Code panel every confirm() answers no, unseen.

import { $ } from "./dom.js";

const dialog = $("question-dialog");
const field = $("question-text");
let settle = null;

export function initQuestions() {
  $("question-yes").addEventListener("click", () => close(true));
  $("question-no").addEventListener("click", () => close(false));
  $("question-no-x").addEventListener("click", () => close(false));
  dialog.addEventListener("click", (e) => {
    if (e.target === dialog) close(false);
  });
  dialog.addEventListener("close", () => finish(null));
  field.addEventListener("keydown", (e) => {
    if (e.key !== "Enter") return;
    e.preventDefault();
    close(true);
  });
}

/**
 * Ask { title, text, yes }, where `yes` names the button that agrees. With a
 * `value` there is a field to change it in. Resolves to the text of the field
 * ("" without one), or to null after a no.
 */
export function ask({ title, text, yes, value }) {
  finish(null);
  $("question-title").textContent = title;
  $("question-copy").textContent = text;
  $("question-yes").textContent = yes;
  $("question-yes").classList.toggle("page-reload-confirm", value === undefined);
  field.parentElement.hidden = value === undefined;
  field.value = value ?? "";
  if (!dialog.open) dialog.showModal();
  if (value === undefined) $("question-yes").focus();
  else field.select();
  return new Promise((resolve) => {
    settle = resolve;
  });
}

function close(agreed) {
  finish(agreed ? field.value : null);
  dialog.close();
}

function finish(answer) {
  settle?.(answer);
  settle = null;
}
