// 工单 #44：跨路由搬 / 复制模型的对话框 —— 真实 DOM 测试。
//
// 在 light / dark 两套宿主 token 下渲染打包后的 lib/client.js，做真实点击并
// 读回对话框行、目标下拉、焦点落点与 mutate 参数。Chrome 不可用时 skip。
//
// 纯规则（计划、冲突、纯函数）在 test/core/route-migrate.test.mjs。

import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { findChrome, runPageProbe } from "./layout-harness.mjs";
import { buildRouteMigrateHtml } from "./route-migrate-dialog-harness.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..", "..");
const bundle = readFileSync(join(root, "lib", "client.js"), "utf8");
const chrome = findChrome();
const probes = new Map();

function probe(scheme, scenario) {
  const key = `${scheme}:${scenario}`;
  if (!probes.has(key)) {
    probes.set(key, runPageProbe(chrome, buildRouteMigrateHtml(bundle, scheme, { scenario })));
  }
  return probes.get(key);
}

/** 探针若抛错，把错误直接抛成断言失败（避免读到 undefined 才报错）。 */
function resultOf(scheme, scenario) {
  const result = probe(scheme, scenario);
  assert.equal(result.error, undefined, `探针失败于 ${result.step}：${result.error}`);
  return result;
}

/** 源路由 5 条模型；搬走 flash / pro / tokens-only 之后剩下 reasoner / vision。 */
const REMAINING = ["qwen/reasoner", "qwen/vision"];

for (const scheme of ["light", "dark"]) {
  test(`${scheme} 主题：勾 3 条 → 对话框列出 3 行，目标下拉不含源路由且每项带协议名`, async (t) => {
    if (chrome === null) return t.skip("未找到 Chrome/Chromium，跳过真实 DOM 测试");
    const result = resultOf(scheme, "move").open;
    assert.equal(result.open, true);
    assert.equal(result.rows.length, 3);
    assert.deepEqual(result.rows.map((row) => row.id), [
      "jxf/dsv4.1-flash",
      "jxf/dsv4.1-pro",
      "jxf/tokens-only",
    ]);
    assert.deepEqual(result.options.map((option) => option.value), ["alpha-chat", "beta-openai"]);
    assert.ok(
      result.options.every((option) => option.label.includes("openai-completions")),
      `每项都带协议名：${JSON.stringify(result.options)}`,
    );
    assert.ok(result.options.every((option) => !option.label.includes("my-relay-msg")), "目标不含源路由");
    assert.match(result.text, /将搬迁 3 个模型/);
    assert.match(result.text, /上下文 128000 · 输出 8192 · text/);
    assert.equal(result.dialogHasSelectAll, false, "对话框里没有「全选」控件");
  });

  test(`${scheme} 主题：目标已有同 id → 该行标红并写明原因，「确认」禁用`, async (t) => {
    if (chrome === null) return t.skip("未找到 Chrome/Chromium，跳过真实 DOM 测试");
    const result = resultOf(scheme, "move").open;
    const conflict = result.rows.find((row) => row.id === "jxf/tokens-only");
    const normal = result.rows.find((row) => row.id === "jxf/dsv4.1-flash");
    assert.match(conflict.text, /目标路由已存在同 id 的模型/);
    assert.match(conflict.color, /rgb\(/, "冲突行有实际计算颜色");
    assert.notEqual(conflict.color, normal.color, "冲突行标红：与可搬行的文字颜色不同");
    assert.equal(result.confirmDisabled, true);
    assert.match(result.confirmLabel, /确认搬迁 3 个/);
    assert.deepEqual(result.footer, ["先解决 1 个冲突"]);
  });

  test(`${scheme} 主题：改选一个没有冲突的目标 → 「确认」恢复可点，并显示搬移后剩余条数`, async (t) => {
    if (chrome === null) return t.skip("未找到 Chrome/Chromium，跳过真实 DOM 测试");
    const result = resultOf(scheme, "move").clean;
    assert.equal(result.selectedTarget, "beta-openai");
    assert.equal(result.confirmDisabled, false);
    assert.match(result.confirmLabel, /确认搬迁 3 个/);
    assert.deepEqual(result.footer, ["搬移后源路由还剩 2 个模型"]);
  });

  test(`${scheme} 主题：打开后焦点在目标下拉，Esc 关闭且焦点回到触发按钮`, async (t) => {
    if (chrome === null) return t.skip("未找到 Chrome/Chromium，跳过真实 DOM 测试");
    const result = resultOf(scheme, "move");
    assert.equal(result.open.focusOnSelect, true, "焦点在目标下拉");
    assert.equal(result.escape.open, false, "Esc 关闭");
    assert.equal(result.escape.focusBack, "搬到其他路由", "焦点回到触发按钮");
  });

  test(`${scheme} 主题：确认搬迁 → 一次 mutate、两条 set，源剩 3 条、目标按源原序追加`, async (t) => {
    if (chrome === null) return t.skip("未找到 Chrome/Chromium，跳过真实 DOM 测试");
    const result = resultOf(scheme, "move").move;
    assert.equal(result.mutations, 1, "只调用一次 mutate");
    assert.equal(result.lastOps.length, 2, "搬移两条 set");
    assert.deepEqual(result.lastOps[0].path, ["providers", "my-relay-msg", "models"]);
    assert.deepEqual(result.lastOps[1].path, ["providers", "beta-openai", "models"]);
    assert.deepEqual(result.sourceIds, REMAINING);
    assert.deepEqual(result.targetIds, [
      "tx/deepseek-v4.1-flash",
      "jxf/dsv4.1-flash",
      "jxf/dsv4.1-pro",
      "jxf/tokens-only",
    ]);
    assert.equal(result.dialogOpen, false, "成功后关闭对话框");
    assert.match(result.toast, /已把 3 个模型从「my-relay-msg」搬到「beta-openai」/);
  });

  test(`${scheme} 主题：部分搬移 —— 源 5 条勾 2 条，对话框默认只列 2 行且都勾着`, async (t) => {
    if (chrome === null) return t.skip("未找到 Chrome/Chromium，跳过真实 DOM 测试");
    const result = resultOf(scheme, "partial").open;
    assert.equal(result.rows.length, 2);
    assert.deepEqual(result.rows.map((row) => row.checked), [true, true]);
    assert.match(result.confirmLabel, /确认搬迁 2 个/);
    assert.deepEqual(result.footer, ["搬移后源路由还剩 3 个模型"]);
    assert.equal(result.dialogHasSelectAll, false);
  });

  test(`${scheme} 主题：对话框里取消 1 行 → 按钮变「确认搬迁 1 个」，提交后源只少 1 条`, async (t) => {
    if (chrome === null) return t.skip("未找到 Chrome/Chromium，跳过真实 DOM 测试");
    const result = resultOf(scheme, "partial");
    assert.equal(result.unchecked.rows[1].checked, false);
    assert.match(result.unchecked.confirmLabel, /确认搬迁 1 个/);
    assert.deepEqual(result.unchecked.footer, ["搬移后源路由还剩 4 个模型"]);
    assert.equal(result.partial.mutations, 1);
    assert.equal(result.partial.lastOps.length, 2);
    assert.deepEqual(result.partial.sourceIds, [
      "jxf/dsv4.1-pro",
      "jxf/tokens-only",
      "qwen/reasoner",
      "qwen/vision",
    ]);
    assert.deepEqual(result.partial.targetIds, ["tx/deepseek-v4.1-flash", "jxf/dsv4.1-flash"]);
  });

  test(`${scheme} 主题：搬完源路由为空 → 成功提示追加「已没有模型，可以删掉它了」`, async (t) => {
    if (chrome === null) return t.skip("未找到 Chrome/Chromium，跳过真实 DOM 测试");
    const result = resultOf(scheme, "empty").empty;
    assert.equal(result.mutations, 1);
    assert.equal(result.lastOps.length, 2);
    assert.deepEqual(result.lastOps[0].value, [], "空 models 显式写 []，不是 unset");
    assert.deepEqual(result.sourceIds, []);
    assert.match(result.toast, /「my-relay-msg」已没有模型，可以删掉它了/);
    assert.equal(result.bulkBar, false, "源路由没有模型后批量栏消失");
  });

  test(`${scheme} 主题：复制模式 → 只出 1 条 set，源 5 条一条不少`, async (t) => {
    if (chrome === null) return t.skip("未找到 Chrome/Chromium，跳过真实 DOM 测试");
    const result = resultOf(scheme, "copy");
    assert.match(result.open.title, /复制/);
    assert.equal(result.copy.mutations, 1);
    assert.equal(result.copy.lastOps.length, 1);
    assert.deepEqual(result.copy.lastOps[0].path, ["providers", "beta-openai", "models"]);
    assert.equal(result.copy.sourceIds.length, 5, "复制不动源路由");
    assert.deepEqual(result.copy.targetIds, [
      "tx/deepseek-v4.1-flash",
      "jxf/dsv4.1-flash",
      "qwen/reasoner",
    ]);
    assert.match(result.copy.toast, /已复制 2 个模型到「beta-openai」/);
  });

  test(`${scheme} 主题：没有勾选时入口禁用，并提示「请先勾选要搬的模型」`, async (t) => {
    if (chrome === null) return t.skip("未找到 Chrome/Chromium，跳过真实 DOM 测试");
    const result = resultOf(scheme, "guard").guard;
    assert.equal(result.moveDisabled, true);
    assert.equal(result.moveTitle, "请先勾选要搬的模型");
    assert.equal(result.copyDisabled, true);
    assert.equal(result.dialogOpen, false);
  });
}

for (const scheme of ["light", "dark"]) {
  test(`${scheme} 主题：总览「协议」列是快捷入口 —— 点协议名切到那条路由、展开设置并聚焦协议下拉`, async (t) => {
    if (chrome === null) return t.skip("未找到 Chrome/Chromium，跳过真实 DOM 测试");
    const overview = resultOf(scheme, "overview").overview;
    assert.deepEqual(overview.before.buttons.map((button) => button.label), [
      "改协议 alpha-chat",
      "改协议 beta-openai",
      "改协议 my-relay-msg",
    ]);
    assert.ok(overview.before.buttons.every((button) => button.tag === "BUTTON"), "协议名是可点的按钮");
    assert.deepEqual(overview.before.buttons.map((button) => button.text), [
      "openai-completions",
      "openai-completions",
      "anthropic-messages",
    ]);
    assert.equal(overview.before.route, "my-relay-msg");
    assert.equal(overview.route, "beta-openai", "点哪条就切到哪条");
    assert.equal(overview.cardExpanded, "true", "路由设置自动展开");
    assert.equal(overview.apiValue, "openai-completions");
    assert.equal(overview.activeLabel, "路由协议", "焦点落在协议下拉上");
  });
}
