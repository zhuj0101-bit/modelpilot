// 工单 #44：把模型在路由之间搬迁 / 复制 —— 纯逻辑层。
//
// 与 moveModel（route-edit.js）的区别：那里只在同一条路由的 models 数组内
// 换位排序；这里换的是「容器」：从 providers[A].models 挪到 providers[B].models。
// 宿主按整数组存模型清单，所以跨路由也只能用整数组 set 表达，一条路由一条 op：
//   set ["providers", sourceId, "models"]  ← 搬迁时去掉搬走的条目（复制时没有这条）
//   set ["providers", targetId, "models"]  ← 追加进去
//
// 两条 op 由调用方一次性提交（同一个 mutate、同一个修订号围栏）。这里只算
// 「该写什么」：不碰 React、不碰宿主、也不修改任何传入的数组 —— 界面拿到计划
// 后才写入，写失败时列表仍停在写入前的样子。
//
// 模型对象（id / name / contextWindow / maxTokens / input / reasoningEfforts …）
// 原样搬迁：这些字段与协议无关（宿主 validatePiAiReasoningEfforts 只看档位名与
// 线上值形态），因此 openai-completions 与 anthropic-messages 之间不需要重写
// 任何字段。这里也绝不重建模型对象：搬过去的对象与源数组里的那一条 deepEqual。

/** 两种模式：搬迁（源去掉）与复制（两边都留）。 */
export const MIGRATE_MODES = Object.freeze({
  MOVE: "move",
  COPY: "copy",
});

/**
 * 拒绝理由。全部是能直接展示给用户的中文句子；界面把它放进弹窗 / 提示里，
 * 不在渲染层重编一套措辞。
 */
export const MIGRATE_ERRORS = Object.freeze({
  sameRoute: "源路由与目标路由相同",
  noTarget: "请选择目标路由",
  staleSource: "源路由已变化，请重新读取后重试",
  staleTarget: "目标路由已变化，请重新读取后重试",
  idConflict: "目标路由已存在同 id 的模型",
  emptySelection: "请先勾选要搬的模型",
});

function isPlainObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

/** 模型条目的 id；缺失 / 非字符串 / 空白都按「没有 id」处理（返回空串）。 */
function idOf(model) {
  return isPlainObject(model) && typeof model.id === "string" ? model.id.trim() : "";
}

/**
 * 目标路由已用到的模型 id 集合，用于冲突预检与界面提示。
 *
 * 只做**精确相等**的集合成员判断：与 classifyModels 的「仅大小写不同」提示
 * 语义保持一致，这里不发明第二套折叠规则（`Foo` 与 `foo` 是两个不同 id）。
 * 没有 id 的条目（宿主不该允许，但快照可能残缺）不进集合 —— 它不能与任何
 * 选中项冲突。
 *
 * @param {object[]|undefined} targetModels 目标路由当前的 models 数组
 * @returns {Set<string>}
 */
export function targetIdSet(targetModels) {
  const ids = new Set();
  for (const model of Array.isArray(targetModels) ? targetModels : []) {
    const id = idOf(model);
    if (id !== "") ids.add(id);
  }
  return ids;
}

/**
 * 逐条判定能否搬：`{ id, ok, reason }[]`，界面用它标红冲突行。
 *
 * 只判「目标路由已有同 id」这一种拒绝：其余条件（源 / 目标快照是否还在、
 * 选择是否为空）是整个计划的属性，不针对某一行。
 *
 * @param {object[]|undefined} selectedModels 选中的模型条目
 * @param {object[]|undefined} targetModels 目标路由当前的 models 数组
 * @returns {{id: string, ok: boolean, reason: string}[]}
 */
export function classifyMigration(selectedModels, targetModels) {
  const taken = targetIdSet(targetModels);
  return (Array.isArray(selectedModels) ? selectedModels : []).map((model) => {
    const id = idOf(model);
    if (id !== "" && taken.has(id)) {
      return { id, ok: false, reason: MIGRATE_ERRORS.idConflict };
    }
    return { id, ok: true, reason: "" };
  });
}

/**
 * 界面行尾的一行摘要：上下文 / 输出上限 / 输入模态。
 *
 * 与模型列表的紧凑摘要不同，这里用原始数字：用户在确认「搬哪一个」时要能
 * 对上自己记下的参数，四舍五入成 128K 反而难核对。未声明的字段写「未设置」。
 *
 * @param {object} model 模型条目
 * @returns {string} 如「上下文 128000 · 输出 8192 · text」
 */
export function describeMigrateModel(model) {
  const token = (value) => (Number.isFinite(value) && value > 0 ? String(value) : "未设置");
  const input = Array.isArray(model?.input) && model.input.length > 0 ? model.input.join(" / ") : "未设置";
  return `上下文 ${token(model?.contextWindow)} · 输出 ${token(model?.maxTokens)} · ${input}`;
}

/** 失败结果：ops 一律为空 —— 绝不返回半成品计划。 */
function failure(mode, code, extra = {}) {
  return {
    status: "error",
    mode,
    code,
    message: MIGRATE_ERRORS[code],
    ops: [],
    movedIds: [],
    conflicts: [],
    sourceAfter: null,
    targetAfter: null,
    ...extra,
  };
}

/**
 * 生成跨路由搬模型的写入计划。
 *
 * 只产出叶子路径 set，绝不重建整条 route 对象：
 *   set ["providers", sourceId, "models"] ← 搬迁时去掉搬走的条目（复制时不出这一条）
 *   set ["providers", targetId, "models"] ← 追加进去
 *
 * 追加顺序按**源数组原序**：即使调用方给的选择顺序不同，搬过去 / 复制的顺序
 * 也与用户在源列表里看到的顺序一致。搬完源路由为空是合法结果，此时 op 里
 * 显式写 `[]`（不是 unset —— 宿主保留空数组语义）。
 *
 * 输入：
 * - `mode`          MIGRATE_MODES.MOVE | COPY（缺省按搬迁）
 * - `sourceId`      源路由 id
 * - `targetId`      目标路由 id
 * - `sourceModels`  最新快照里源路由的 models 数组（路由不存在时传 undefined）
 * - `targetModels`  最新快照里目标路由的 models 数组（同上）
 * - `selectedModels` 选中的模型条目（界面把下标折算成条目再传进来）
 *
 * 返回 `{status: "ok"|"error", mode, code, message, ops, movedIds, conflicts,
 * sourceAfter, targetAfter}`：出错时 `ops` 为空、`code` 是 {@link MIGRATE_ERRORS}
 * 的键；成功时 `code` 为空串，`sourceAfter` / `targetAfter` 是写入后应有的数组。
 *
 * @param {{mode?: string, sourceId?: string, targetId?: string,
 *   sourceModels?: object[], targetModels?: object[],
 *   selectedModels?: object[]}} input
 * @returns {{status: string, mode: string, code: string, message: string,
 *   ops: object[], movedIds: string[], conflicts: object[],
 *   sourceAfter: object[]|null, targetAfter: object[]|null}}
 */
export function planRouteModelMigrate(input) {
  const facts = isPlainObject(input) ? input : {};
  const mode = facts.mode === MIGRATE_MODES.COPY ? MIGRATE_MODES.COPY : MIGRATE_MODES.MOVE;
  const sourceId = typeof facts.sourceId === "string" ? facts.sourceId.trim() : "";
  const targetId = typeof facts.targetId === "string" ? facts.targetId.trim() : "";

  if (targetId === "") return failure(mode, "noTarget");
  if (sourceId === "") return failure(mode, "staleSource");
  if (sourceId === targetId) return failure(mode, "sameRoute");

  const selected = (Array.isArray(facts.selectedModels) ? facts.selectedModels : []).filter(isPlainObject);
  if (selected.length === 0) return failure(mode, "emptySelection");

  if (!Array.isArray(facts.sourceModels)) return failure(mode, "staleSource");
  if (!Array.isArray(facts.targetModels)) return failure(mode, "staleTarget");

  // 选中 id 去重，但真正的顺序留到最后按源数组排，不按这里的选择顺序。
  const wanted = new Set();
  for (const model of selected) {
    const id = idOf(model);
    if (id !== "") wanted.add(id);
  }
  if (wanted.size === 0) return failure(mode, "staleSource");

  const sourceIds = new Set();
  for (const model of facts.sourceModels) {
    const id = idOf(model);
    if (id !== "") sourceIds.add(id);
  }
  const missingIds = [...wanted].filter((id) => !sourceIds.has(id));
  if (missingIds.length > 0) {
    // 选中项在最新快照里已经不存在：下标 / 条目都过期了，整单拒绝。
    return failure(mode, "staleSource", { staleIds: missingIds });
  }

  const migrating = facts.sourceModels.filter((model) => wanted.has(idOf(model)));
  const conflicts = classifyMigration(migrating, facts.targetModels).filter((entry) => !entry.ok);
  if (conflicts.length > 0) return failure(mode, "idConflict", { conflicts });

  const targetAfter = [...facts.targetModels, ...migrating];
  const sourceAfter = mode === MIGRATE_MODES.MOVE
    ? facts.sourceModels.filter((model) => !wanted.has(idOf(model)))
    : facts.sourceModels;
  const ops = [];
  if (mode === MIGRATE_MODES.MOVE) {
    ops.push({ op: "set", path: ["providers", sourceId, "models"], value: sourceAfter });
  }
  ops.push({ op: "set", path: ["providers", targetId, "models"], value: targetAfter });

  return {
    status: "ok",
    mode,
    code: "",
    message: "",
    ops,
    movedIds: migrating.map(idOf),
    conflicts: [],
    sourceAfter,
    targetAfter,
  };
}
