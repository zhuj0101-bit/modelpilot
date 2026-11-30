// 工单 #44：跨路由搬迁 / 复制模型的纯逻辑测试。
//
// 这里不碰浏览器、不碰 React：计划里写什么（几条 op、值是什么、冲突怎么拒）
// 是应该先在纯层钉死的规则。真实 DOM 下的对话框、焦点与「一次 mutate」在
// test/client/route-migrate-dialog.test.mjs。

import test from "node:test";
import assert from "node:assert/strict";
import {
  MIGRATE_ERRORS,
  MIGRATE_MODES,
  classifyMigration,
  describeMigrateModel,
  planRouteModelMigrate,
  targetIdSet,
} from "../../src/core/route-migrate.js";

const flash = Object.freeze({
  id: "jxf/dsv4.1-flash",
  name: "jxf/dsv4.1-flash",
  contextWindow: 128000,
  maxTokens: 8192,
  input: ["text"],
  reasoningEfforts: { off: null, low: "low", medium: "medium" },
});
const pro = Object.freeze({
  id: "jxf/dsv4.1-pro",
  name: "jxf/dsv4.1-pro",
  contextWindow: 200000,
  maxTokens: 16384,
  input: ["text", "image"],
});
const tokensOnly = Object.freeze({
  id: "jxf/tokens-only",
  name: "jxf/tokens-only",
  contextWindow: 128000,
  maxTokens: 8192,
});

function moveInput(overrides = {}) {
  return {
    mode: MIGRATE_MODES.MOVE,
    sourceId: "my-relay-msg",
    targetId: "my-relay-chat",
    sourceModels: [flash, pro, tokensOnly],
    targetModels: [{ id: "tx/deepseek-v4.1-flash", input: ["text"] }],
    selectedModels: [flash, tokensOnly],
    ...overrides,
  };
}

// ── 计划：搬迁 ──────────────────────────────────────────────────────────

test("搬迁：两条 set —— 源去掉选中项、目标按源原序追加，只动 models 叶子路径", () => {
  const plan = planRouteModelMigrate(moveInput());
  assert.equal(plan.status, "ok");
  assert.equal(plan.mode, MIGRATE_MODES.MOVE);
  assert.equal(plan.code, "");
  assert.equal(plan.ops.length, 2);
  assert.deepEqual(plan.ops[0].path, ["providers", "my-relay-msg", "models"]);
  assert.deepEqual(plan.ops[0].value.map((model) => model.id), ["jxf/dsv4.1-pro"]);
  assert.deepEqual(plan.ops[1].path, ["providers", "my-relay-chat", "models"]);
  assert.deepEqual(
    plan.ops[1].value.map((model) => model.id),
    ["tx/deepseek-v4.1-flash", "jxf/dsv4.1-flash", "jxf/tokens-only"],
  );
  assert.deepEqual(plan.movedIds, ["jxf/dsv4.1-flash", "jxf/tokens-only"]);
  for (const op of plan.ops) assert.equal(op.op, "set");
  assert.deepEqual(plan.sourceAfter.map((model) => model.id), ["jxf/dsv4.1-pro"]);
  assert.deepEqual(plan.targetAfter, plan.ops[1].value);
});

test("搬迁：追加顺序按源数组原序，与调用方给的选择顺序无关", () => {
  const plan = planRouteModelMigrate(moveInput({ selectedModels: [tokensOnly, flash] }));
  assert.equal(plan.status, "ok");
  assert.deepEqual(plan.ops[1].value.map((model) => model.id), [
    "tx/deepseek-v4.1-flash",
    "jxf/dsv4.1-flash",
    "jxf/tokens-only",
  ]);
});

test("搬迁：搬走的对象原样搬（deepEqual 源里的那一条，reasoningEfforts 不丢）", () => {
  const plan = planRouteModelMigrate(moveInput());
  const [movedFlash, movedTokens] = plan.ops[1].value.slice(1);
  assert.deepEqual(movedFlash, flash);
  assert.deepEqual(movedFlash.reasoningEfforts, flash.reasoningEfforts);
  assert.deepEqual(movedTokens, tokensOnly);
  // 搬过去的对象与源数组里的对象逐字段相同（不是重建的副本，也不丢字段）。
  assert.deepEqual(plan.ops[0].value[0], pro);
});

test("搬迁：源路由搬空是合法结果，op 里显式写 []（不是 unset）", () => {
  const plan = planRouteModelMigrate(moveInput({ selectedModels: [flash, pro, tokensOnly] }));
  assert.equal(plan.status, "ok");
  assert.deepEqual(plan.ops[0].value, []);
  assert.deepEqual(plan.sourceAfter, []);
  assert.equal(plan.ops[0].op, "set");
});

// ── 计划：复制 ──────────────────────────────────────────────────────────

test("复制：只出目标那一条 set，源 models 完全不变", () => {
  const plan = planRouteModelMigrate(moveInput({ mode: MIGRATE_MODES.COPY }));
  assert.equal(plan.status, "ok");
  assert.equal(plan.ops.length, 1);
  assert.deepEqual(plan.ops[0].path, ["providers", "my-relay-chat", "models"]);
  assert.deepEqual(
    plan.ops[0].value.map((model) => model.id),
    ["tx/deepseek-v4.1-flash", "jxf/dsv4.1-flash", "jxf/tokens-only"],
  );
  assert.equal(plan.sourceAfter.length, 3);
  assert.deepEqual(plan.sourceAfter.map((model) => model.id), [flash.id, pro.id, tokensOnly.id]);
});

test("复制：目标原本为空数组时照样追加", () => {
  const plan = planRouteModelMigrate(moveInput({
    mode: MIGRATE_MODES.COPY,
    targetModels: [],
    selectedModels: [pro],
  }));
  assert.equal(plan.status, "ok");
  assert.deepEqual(plan.ops, [
    { op: "set", path: ["providers", "my-relay-chat", "models"], value: [pro] },
  ]);
});

// ── 拒绝：每一条都不出 op ───────────────────────────────────────────────

test("拒绝：源与目标相同 → sameRoute", () => {
  const plan = planRouteModelMigrate(moveInput({ targetId: "my-relay-msg" }));
  assert.equal(plan.status, "error");
  assert.equal(plan.code, "sameRoute");
  assert.equal(plan.message, MIGRATE_ERRORS.sameRoute);
  assert.deepEqual(plan.ops, []);
});

test("拒绝：没选目标 → noTarget", () => {
  for (const targetId of ["", "   ", undefined]) {
    const plan = planRouteModelMigrate(moveInput({ targetId }));
    assert.equal(plan.status, "error");
    assert.equal(plan.code, "noTarget");
    assert.equal(plan.message, MIGRATE_ERRORS.noTarget);
    assert.deepEqual(plan.ops, []);
  }
});

test("拒绝：空选择 → emptySelection", () => {
  for (const selectedModels of [[], undefined, null]) {
    const plan = planRouteModelMigrate(moveInput({ selectedModels }));
    assert.equal(plan.status, "error");
    assert.equal(plan.code, "emptySelection");
    assert.equal(plan.message, MIGRATE_ERRORS.emptySelection);
    assert.deepEqual(plan.ops, []);
  }
});

test("拒绝：目标已有同 id → idConflict，列出冲突 id，且不出半成品计划", () => {
  const plan = planRouteModelMigrate(moveInput({
    targetModels: [{ id: "jxf/tokens-only" }],
  }));
  assert.equal(plan.status, "error");
  assert.equal(plan.code, "idConflict");
  assert.equal(plan.message, MIGRATE_ERRORS.idConflict);
  assert.deepEqual(plan.ops, []);
  assert.deepEqual(plan.conflicts, [{ id: "jxf/tokens-only", ok: false, reason: MIGRATE_ERRORS.idConflict }]);
  assert.equal(plan.sourceAfter, null);
  assert.equal(plan.targetAfter, null);
});

test("拒绝：源快照缺失 / 选中项已不在源里 → staleSource", () => {
  assert.equal(planRouteModelMigrate(moveInput({ sourceModels: undefined })).code, "staleSource");
  assert.equal(planRouteModelMigrate(moveInput({ sourceId: "" })).code, "staleSource");
  const stale = planRouteModelMigrate(moveInput({ selectedModels: [{ id: "gone/model" }] }));
  assert.equal(stale.code, "staleSource");
  assert.equal(stale.message, MIGRATE_ERRORS.staleSource);
  assert.deepEqual(stale.ops, []);
});

test("拒绝：目标快照缺失 → staleTarget", () => {
  for (const targetModels of [undefined, null, "nope"]) {
    const plan = planRouteModelMigrate(moveInput({ targetModels }));
    assert.equal(plan.status, "error");
    assert.equal(plan.code, "staleTarget");
    assert.equal(plan.message, MIGRATE_ERRORS.staleTarget);
    assert.deepEqual(plan.ops, []);
  }
});

// ── 冲突规则：只判精确相等，不折叠大小写 ────────────────────────────────

test("冲突：Foo 与 foo 只差大小写 → 允许搬（不折叠）", () => {
  const upper = { id: "Foo/model", input: ["text"] };
  const plan = planRouteModelMigrate(moveInput({
    sourceModels: [upper],
    targetModels: [{ id: "foo/model" }],
    selectedModels: [upper],
  }));
  assert.equal(plan.status, "ok");
  assert.equal(plan.ops.length, 2);
  assert.deepEqual(plan.ops[1].value.map((model) => model.id), ["foo/model", "Foo/model"]);
});

test("冲突：targetIdSet 只收有 id 的条目；classifyMigration 逐行给 ok / reason", () => {
  assert.deepEqual([...targetIdSet([{ id: "a" }, { name: "no-id" }, { id: "" }, { id: "b" }])], ["a", "b"]);
  assert.deepEqual([...targetIdSet(undefined)], []);
  assert.deepEqual(
    classifyMigration([flash, { id: "b" }, tokensOnly], [{ id: "jxf/tokens-only" }, { id: "b" }]),
    [
      { id: "jxf/dsv4.1-flash", ok: true, reason: "" },
      { id: "b", ok: false, reason: MIGRATE_ERRORS.idConflict },
      { id: "jxf/tokens-only", ok: false, reason: MIGRATE_ERRORS.idConflict },
    ],
  );
});

// ── 纯函数 ──────────────────────────────────────────────────────────────

test("纯函数：调用不修改传入的数组（搬迁 / 复制 / 拒绝三种路径）", () => {
  const cases = [
    moveInput(),
    moveInput({ mode: MIGRATE_MODES.COPY }),
    moveInput({ targetModels: [{ id: "jxf/tokens-only" }] }),
  ];
  for (const input of cases) {
    const before = structuredClone({
      sourceModels: input.sourceModels,
      targetModels: input.targetModels,
      selectedModels: input.selectedModels,
    });
    planRouteModelMigrate(input);
    assert.deepEqual(input.sourceModels, before.sourceModels);
    assert.deepEqual(input.targetModels, before.targetModels);
    assert.deepEqual(input.selectedModels, before.selectedModels);
  }
});

test("纯函数：搬走的条目与源数组里是同一份对象（不是深拷贝，也不原地 splice 源数组）", () => {
  const sourceModels = [flash, pro];
  const targetModels = [{ id: "other/model" }];
  const plan = planRouteModelMigrate({
    mode: MIGRATE_MODES.MOVE,
    sourceId: "a",
    targetId: "b",
    sourceModels,
    targetModels,
    selectedModels: [flash],
  });
  assert.equal(sourceModels.length, 2, "源数组长度不变");
  assert.equal(targetModels.length, 1, "目标数组长度不变");
  assert.equal(plan.ops[1].value[1], flash, "搬的是同一个对象引用");
  assert.notEqual(plan.ops[0].value, sourceModels, "结果数组是新数组");
});

test("容错：缺 mode 按搬迁处理；缺整个 input 不抛错", () => {
  const plan = planRouteModelMigrate({ ...moveInput(), mode: undefined });
  assert.equal(plan.status, "ok");
  assert.equal(plan.ops.length, 2);
  const empty = planRouteModelMigrate();
  assert.equal(empty.status, "error");
  assert.equal(empty.code, "noTarget");
});

// ── 行摘要 ──────────────────────────────────────────────────────────────

test("行摘要：上下文 / 输出上限用原始数字，未声明写「未设置」，输入模态用 / 连接", () => {
  assert.equal(describeMigrateModel(flash), "上下文 128000 · 输出 8192 · text");
  assert.equal(describeMigrateModel(pro), "上下文 200000 · 输出 16384 · text / image");
  assert.equal(describeMigrateModel({ id: "x" }), "上下文 未设置 · 输出 未设置 · 未设置");
  assert.equal(describeMigrateModel({ id: "x", input: [] }), "上下文 未设置 · 输出 未设置 · 未设置");
  assert.equal(describeMigrateModel(null), "上下文 未设置 · 输出 未设置 · 未设置");
});

// ── 补充澄清：部分搬移（源 5 条搬 2 条）────────────────────────────────

const fiveModels = Object.freeze([
  { id: "z/first", input: ["text"], reasoningEfforts: { off: null, low: "low" } },
  { id: "a/second", contextWindow: 128000 },
  { id: "m/third", maxTokens: 8192 },
  { id: "b/fourth", input: ["image"] },
  { id: "c/fifth" },
]);

test("部分搬移：源 5 条搬 2 条 → 源剩 3 条，内容与相对顺序都不变", () => {
  const sourceModels = [...fiveModels];
  const plan = planRouteModelMigrate({
    mode: MIGRATE_MODES.MOVE,
    sourceId: "my-relay-msg",
    targetId: "my-relay-chat",
    sourceModels,
    targetModels: [{ id: "tx/existing" }],
    selectedModels: [fiveModels[0], fiveModels[2]],
  });
  assert.equal(plan.status, "ok");
  assert.equal(plan.sourceAfter.length, 3);
  assert.deepEqual(plan.sourceAfter.map((model) => model.id), ["a/second", "b/fourth", "c/fifth"]);
  // 没被选中的三条与搬前逐字段相同，顺序也没变。
  assert.deepEqual(plan.sourceAfter, [fiveModels[1], fiveModels[3], fiveModels[4]]);
});

test("部分搬移：搬走的 2 条按源数组原序追加（不是 id 字典序）", () => {
  const plan = planRouteModelMigrate({
    mode: MIGRATE_MODES.MOVE,
    sourceId: "my-relay-msg",
    targetId: "my-relay-chat",
    sourceModels: [...fiveModels],
    targetModels: [{ id: "tx/existing" }],
    // 选择顺序故意与源顺序相反：源数组里 z/first 在 m/third 前面。
    selectedModels: [fiveModels[2], fiveModels[0]],
  });
  assert.deepEqual(plan.movedIds, ["z/first", "m/third"]);
  assert.deepEqual(plan.ops[1].value.map((model) => model.id), ["tx/existing", "z/first", "m/third"]);
  assert.ok("m/third" < "z/first", "字典序是 m → z，与源顺序相反，断言才有意义");
});

test("部分搬移：目标原有模型排在前面，新增的追加在后（复制同理）", () => {
  const existing = [{ id: "tx/existing" }, { id: "tx/second" }];
  const moved = planRouteModelMigrate({
    mode: MIGRATE_MODES.MOVE,
    sourceId: "a",
    targetId: "b",
    sourceModels: [...fiveModels],
    targetModels: existing,
    selectedModels: [fiveModels[1], fiveModels[4]],
  });
  assert.deepEqual(moved.ops[1].value.map((model) => model.id), [
    "tx/existing",
    "tx/second",
    "a/second",
    "c/fifth",
  ]);
  const copied = planRouteModelMigrate({
    mode: MIGRATE_MODES.COPY,
    sourceId: "a",
    targetId: "b",
    sourceModels: [...fiveModels],
    targetModels: existing,
    selectedModels: [fiveModels[1], fiveModels[4]],
  });
  assert.deepEqual(copied.ops[0].value.map((model) => model.id), [
    "tx/existing",
    "tx/second",
    "a/second",
    "c/fifth",
  ]);
});

test("部分搬移：复制只影响选中的那几条，源数组 5 条一条不少", () => {
  const sourceModels = [...fiveModels];
  const plan = planRouteModelMigrate({
    mode: MIGRATE_MODES.COPY,
    sourceId: "a",
    targetId: "b",
    sourceModels,
    targetModels: [],
    selectedModels: [fiveModels[0], fiveModels[2]],
  });
  assert.equal(plan.ops.length, 1);
  assert.equal(plan.sourceAfter.length, 5);
  assert.deepEqual(plan.sourceAfter, fiveModels, "源数组内容与顺序都没变");
  assert.deepEqual(plan.ops[0].value.map((model) => model.id), ["z/first", "m/third"]);
});

test("部分搬移：只剩没选中的条目时，源 op 里显式写剩下的那几条", () => {
  const plan = planRouteModelMigrate({
    mode: MIGRATE_MODES.MOVE,
    sourceId: "a",
    targetId: "b",
    sourceModels: [fiveModels[0], fiveModels[1]],
    targetModels: [],
    selectedModels: [fiveModels[0]],
  });
  assert.deepEqual(plan.ops[0].value.map((model) => model.id), ["a/second"]);
});
