// 工单 #44 的浏览器夹具：跨路由搬 / 复制模型的对话框 + 一次 mutate 两条 set。
//
// 与既有 client 夹具一样：用最小的 React 兼容渲染器把打包后的 Workbench 渲染成
// 真实 DOM，再在 headless Chrome 里做真实点击，读回对话框内容、行勾选、目标下拉
// 选项、焦点落点与 mutate 的真实参数。这里只放夹具；断言在
// route-migrate-dialog.test.mjs 里。

import { SHIM_SOURCE, THEME_TOKEN_FIXTURE } from "./layout-harness.mjs";

/**
 * 三条路由的固定事实：
 * - `my-relay-msg`（anthropic-messages，源）5 条模型；
 * - `alpha-chat`（openai-completions）已有 `jxf/tokens-only` → 与源里的同 id 冲突；
 * - `beta-openai`（openai-completions）没有冲突，可以安全地搬进去。
 *
 * 目标下拉按 id 字母序：`alpha-chat` 在前（因此打开时默认选中它，先展示冲突），
 * `beta-openai` 在后（改选它以后确认按钮恢复可点）。
 */
const FIXTURE_SOURCE = String.raw`
  const provider = (id, api, models) => ({
    id,
    baseURL: "https://" + id + ".invalid/v1",
    api,
    models,
  });
  const msgModels = [
    { id: "jxf/dsv4.1-flash", name: "jxf/dsv4.1-flash", contextWindow: 128000, maxTokens: 8192, input: ["text"], reasoningEfforts: { off: null, low: "low" } },
    { id: "jxf/dsv4.1-pro", name: "jxf/dsv4.1-pro", contextWindow: 200000, maxTokens: 16384, input: ["text", "image"] },
    { id: "jxf/tokens-only", name: "jxf/tokens-only", contextWindow: 128000, maxTokens: 8192 },
    { id: "qwen/reasoner", name: "qwen/reasoner", contextWindow: 262144, maxTokens: 32768, input: ["text"], reasoningEfforts: { off: null, low: "low", medium: "medium", high: "high" } },
    { id: "qwen/vision", name: "qwen/vision", contextWindow: 128000, maxTokens: 8192, input: ["text", "image"] },
  ];
  const providers = {
    "my-relay-msg": provider("my-relay-msg", "anthropic-messages", msgModels),
    "alpha-chat": provider("alpha-chat", "openai-completions", [{ id: "jxf/tokens-only" }, { id: "tx/deepseek-v4.1-flash" }]),
    "beta-openai": provider("beta-openai", "openai-completions", [{ id: "tx/deepseek-v4.1-flash" }]),
  };
  const snapshot = {
    status: "ready",
    value: { providers },
    user: { providers },
    revision: 1,
    writable: true,
  };
  const mutations = [];
  const setPath = (root, path, value) => {
    let node = root;
    for (let i = 0; i < path.length - 1; i++) node = node[path[i]];
    node[path[path.length - 1]] = value;
  };
  const scope = {
    getSnapshot: () => snapshot,
    subscribe: () => () => {},
    mutate: async (ops) => {
      mutations.push(JSON.parse(JSON.stringify(ops)));
      for (const op of JSON.parse(JSON.stringify(ops))) {
        if (op.op === "set") setPath(snapshot.value, op.path, op.value);
      }
      return true;
    },
  };
`;

/** 探针：按场景驱动，读回对话框事实与写入参数。 */
function probeSource(scenario) {
  return String.raw`
(async () => {
  const scenario = ${JSON.stringify(scenario)};
  let step = "init";
  try {
  const client = window.__CLIENT__;
  if (!client) throw new Error("client bundle did not register");
${FIXTURE_SOURCE}

  let Workbench;
  let spec;
  const ctx = {
    effect: (fn) => {
      const dispose = fn();
      return typeof dispose === "function" ? dispose : () => {};
    },
    configForms: { get: () => scope, whileServed: (namespaces, register) => register(new Set(namespaces)) },
    slots: {
      inject: (name, register) => register(),
      register: (registeredSpec, component) => {
        spec = registeredSpec;
        Workbench = component;
        return () => {};
      },
    },
    remote: {
      llm: { discoverModels: async () => ({ ok: true, value: [] }) },
      credentials: {
        describe: async (refs) => ({ ok: true, value: Object.fromEntries(refs.map((ref) => [ref, { configured: false, writable: true }])) }),
        set: async () => ({ ok: true, value: undefined }),
        unset: async () => ({ ok: true, value: undefined }),
      },
    },
  };
  client.apply(ctx);
  if (typeof Workbench !== "function") throw new Error("workbench component not registered");
  window.__renderComponent(Workbench, spec.inject());

  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const byAria = (label) => document.querySelector('[aria-label="' + label + '"]');
  const dialog = () => byAria("跨路由搬模型");
  const setValue = (input, value) => {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set;
    setter.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  };
  const pickModel = async (id) => {
    const box = byAria("选择模型 " + id);
    if (box === null) throw new Error("missing model checkbox " + id);
    box.click();
    await sleep(10);
  };
  const rowCheckboxes = () => [...(dialog()?.querySelectorAll('input[type="checkbox"]') ?? [])];
  const rowTexts = () => [...(dialog()?.querySelectorAll("[data-migrate-row]") ?? [])].map((row) => ({
    id: row.getAttribute("data-migrate-row"),
    text: row.innerText.replace(/\s+/g, " ").trim(),
    checked: row.querySelector('input[type="checkbox"]')?.checked ?? null,
    color: getComputedStyle(row).color,
  }));
  const targetSelect = () => dialog()?.querySelector('[aria-label="目标路由"]') ?? null;
  const targetOptions = () => [...(targetSelect()?.options ?? [])].map((option) => ({
    value: option.value,
    label: option.textContent,
  }));
  const confirmButton = () => byAria("确认搬迁") ?? byAria("确认复制");
  const toastText = () => document.querySelector('[data-modelpilot-toast]')?.textContent?.trim() ?? "";
  const sourceModels = () => snapshot.value.providers["my-relay-msg"].models;
  const targetModels = (id) => snapshot.value.providers[id].models;
  const readDialog = () => {
    const root = dialog();
    return {
      open: root !== null,
      title: root?.querySelector("span")?.textContent?.trim() ?? "",
      text: root?.innerText ?? "",
      rows: rowTexts(),
      options: targetOptions(),
      selectedTarget: targetSelect()?.value ?? "",
      focusOnSelect: document.activeElement === targetSelect(),
      activeLabel: document.activeElement?.getAttribute?.("aria-label") ?? "",
      confirmLabel: confirmButton()?.innerText?.trim() ?? "",
      confirmDisabled: confirmButton() === null ? null : confirmButton().disabled,
      dialogHasSelectAll: [...(root?.querySelectorAll("[aria-label]") ?? [])]
        .some((element) => (element.getAttribute("aria-label") ?? "").includes("全选")),
      footer: [...(root?.querySelectorAll("span") ?? [])]
        .map((span) => span.textContent.trim())
        .filter((text) => text.startsWith("搬移后源路由还剩") || text.startsWith("先解决") || text.startsWith("复制后")),
    };
  };

  const result = { scenario };

  if (scenario === "move") {
    step = "select";
    await pickModel("jxf/dsv4.1-flash");
    await pickModel("jxf/dsv4.1-pro");
    await pickModel("jxf/tokens-only");
    byAria("搬到其他路由").click();
    await sleep(20);
    step = "open";
    result.open = readDialog();

    step = "clean-target";
    const select = targetSelect();
    select.value = "beta-openai";
    select.dispatchEvent(new Event("change", { bubbles: true }));
    await sleep(20);
    result.clean = readDialog();

    step = "escape";
    // 真实浏览器里焦点还在对话框内，Esc 会冒泡到对话框根；夹具在改选目标后
    // 会整体重建 DOM（焦点掉回 body），因此直接在对话框根上派发同一个事件。
    dialog().dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    await sleep(20);
    result.escape = {
      open: dialog() !== null,
      focusBack: document.activeElement?.getAttribute?.("aria-label") ?? "",
    };

    step = "confirm";
    byAria("搬到其他路由").click();
    await sleep(20);
    const cleanSelect = targetSelect();
    cleanSelect.value = "beta-openai";
    cleanSelect.dispatchEvent(new Event("change", { bubbles: true }));
    await sleep(20);
    byAria("确认搬迁").click();
    await sleep(40);
    result.move = {
      mutations: mutations.length,
      lastOps: mutations[mutations.length - 1] ?? null,
      dialogOpen: dialog() !== null,
      toast: toastText(),
      sourceIds: sourceModels().map((model) => model.id),
      targetIds: targetModels("beta-openai").map((model) => model.id),
      sourceFlash: sourceModels().find((model) => model.id === "jxf/dsv4.1-pro") ?? null,
    };
  }

  if (scenario === "partial") {
    step = "select";
    await pickModel("jxf/dsv4.1-flash");
    await pickModel("jxf/dsv4.1-pro");
    byAria("搬到其他路由").click();
    await sleep(20);
    step = "open";
    result.open = readDialog();
    step = "uncheck";
    byAria("勾选模型 jxf/dsv4.1-pro").click();
    await sleep(20);
    result.unchecked = readDialog();
    step = "confirm";
    const select = targetSelect();
    select.value = "beta-openai";
    select.dispatchEvent(new Event("change", { bubbles: true }));
    await sleep(20);
    byAria("确认搬迁").click();
    await sleep(40);
    result.partial = {
      mutations: mutations.length,
      lastOps: mutations[mutations.length - 1] ?? null,
      toast: toastText(),
      sourceIds: sourceModels().map((model) => model.id),
      targetIds: targetModels("beta-openai").map((model) => model.id),
    };
  }

  if (scenario === "empty") {
    step = "select-all";
    for (const model of ["jxf/dsv4.1-flash", "jxf/dsv4.1-pro", "jxf/tokens-only", "qwen/reasoner", "qwen/vision"]) {
      await pickModel(model);
    }
    byAria("搬到其他路由").click();
    await sleep(20);
    step = "confirm";
    const select = targetSelect();
    select.value = "beta-openai";
    select.dispatchEvent(new Event("change", { bubbles: true }));
    await sleep(20);
    byAria("确认搬迁").click();
    await sleep(40);
    result.empty = {
      mutations: mutations.length,
      lastOps: mutations[mutations.length - 1] ?? null,
      toast: toastText(),
      sourceIds: sourceModels().map((model) => model.id),
      bulkBar: document.querySelector('[aria-label="模型批量操作"]') !== null,
    };
  }

  if (scenario === "copy") {
    step = "select";
    await pickModel("jxf/dsv4.1-flash");
    await pickModel("qwen/reasoner");
    byAria("复制到其他路由").click();
    await sleep(20);
    step = "open";
    result.open = readDialog();
    step = "confirm";
    const select = targetSelect();
    select.value = "beta-openai";
    select.dispatchEvent(new Event("change", { bubbles: true }));
    await sleep(20);
    byAria("确认复制").click();
    await sleep(40);
    result.copy = {
      mutations: mutations.length,
      lastOps: mutations[mutations.length - 1] ?? null,
      toast: toastText(),
      sourceIds: sourceModels().map((model) => model.id),
      targetIds: targetModels("beta-openai").map((model) => model.id),
    };
  }

  // 总览「协议」列的快捷入口（工单 #44）：点协议名 → 切到那条路由、展开路由
  // 设置，并把焦点交给协议下拉。
  if (scenario === "overview") {
    step = "expand-overview";
    byAria("展开全部路由").click();
    await sleep(30);
    step = "click-protocol";
    const apiButtons = () => [...document.querySelectorAll('[aria-label^="改协议 "]')];
    const before = {
      buttons: apiButtons().map((element) => ({
        label: element.getAttribute("aria-label"),
        text: element.textContent.trim(),
        tag: element.tagName,
      })),
      route: document.querySelector("select").value,
    };
    byAria("改协议 beta-openai").click();
    await sleep(30);
    result.overview = {
      before,
      route: document.querySelector("select").value,
      cardExpanded: (document.querySelector('[aria-label="展开路由设置"], [aria-label="收起路由设置"]') ?? {})
        .getAttribute?.("aria-expanded") ?? "",
      activeLabel: document.activeElement?.getAttribute?.("aria-label") ?? "",
      apiValue: byAria("路由协议")?.value ?? "",
    };
  }

  // 入口守卫：没勾选时按钮禁用并给出「请先勾选」提示。
  if (scenario === "guard") {
    result.guard = {
      moveDisabled: byAria("搬到其他路由").disabled,
      moveTitle: byAria("搬到其他路由").title,
      copyDisabled: byAria("复制到其他路由").disabled,
      dialogOpen: dialog() !== null,
    };
  }

  document.getElementById("result").textContent = JSON.stringify(result);
  } catch (error) {
    document.getElementById("result").textContent = JSON.stringify({
      error: String(error && error.message ? error.message : error),
      step,
      stack: String(error && error.stack ? error.stack : "").split("\n").slice(0, 6),
    });
  }
})();
`;
}

export function buildRouteMigrateHtml(bundleSource, scheme, { scenario = "move" } = {}) {
  if (scheme !== "light" && scheme !== "dark") throw new TypeError(`未知主题：${scheme}`);
  return [
    "<!doctype html>",
    `<html lang="en" data-scheme="${scheme}" style="color-scheme: ${scheme}">`,
    '<head><meta charset="utf-8" />',
    `<style>body { margin: 0; padding: 20px; font-family: system-ui, sans-serif; font-size: 14px; }\n${THEME_TOKEN_FIXTURE}\n#root { max-width: 1100px; margin: 0 auto; }\n#result { white-space: pre-wrap; }</style>`,
    "</head><body>",
    '<div id="root"></div>',
    '<pre id="result">pending</pre>',
    `<script>${SHIM_SOURCE}</script>`,
    `<script>${bundleSource}</script>`,
    `<script>${probeSource(scenario)}</script>`,
    "</body></html>",
  ].join("\n");
}
