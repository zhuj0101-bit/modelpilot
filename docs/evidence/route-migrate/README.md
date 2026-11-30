# 模型跨路由搬迁 / 复制与「换协议」入口 — Before / After 视觉证据（工单 #44）

- **基线**：`9038e46`（`origin/main`，`fix: 批量写入模板可见、选择持久化、弹窗焦点管理（工单 #43） (#89)`）
- **变更**：本分支 `agent/cross-route-model-move-7c425791eaf6` 的 PR 头提交；截图在
  `node scripts/build-client.mjs` 重建 `lib/client.js` 后采集
- **环境**：Google Chrome 152.0.7977.64 headless，设备像素比 1，浅色 / 深色两套宿主 token；
  单场景视口 1280×900 / 1280×1250，并排对照页 1960×1300
- **场景**：设置 → ModelPilot 工作台，三条虚构路由：
  - `my-relay-msg`（`anthropic-messages`，当前路由，5 条模型）
  - `alpha-chat`（`openai-completions`，2 条，含同 id 的 `jxf/tokens-only` —— 冲突目标）
  - `beta-openai`（`openai-completions`，1 条 —— 无冲突目标）
- **两页只差 `lib/client.js`**：基线装 `9038e46` 的打包产物，变更装本分支重建的产物；
  夹具数据、主题 token、视口完全一致。截图由**真实打包产物**在真实 DOM 中渲染，不是手绘
  mockup；页面是设置页内嵌的 Workbench 组件本身，没有 DSH 的外壳 / 侧边栏。数据是虚构域名，
  不含真实凭据或私人内容。

## Before / After 并排对照

| 文件 | 说明 |
| --- | --- |
| `compare-bulk-move-light.png` / `compare-bulk-move-dark.png` | 勾选 3 条模型后点「搬到其他路由」。基线（左）批量栏只有「批量改字段 / 批量删除 / 取消选择」，**没有任何跨路由能力**；变更后（右）批量栏多出「搬到其他路由… / 复制到其他路由…」，对话框列出 3 行：`jxf/dsv4.1-flash`、`jxf/dsv4.1-pro` 可搬，`jxf/tokens-only` 标红「目标路由已存在同 id 的模型」，确认禁用并显示「先解决 1 个冲突」 |
| `compare-protocol-hint-light.png` / `compare-protocol-hint-dark.png` | 展开「全部路由」与「路由设置」。基线（左）总览「协议」列是纯文本；变更后（右）协议名是可点的快捷入口（虚线下划线），点它切到那条路由、展开路由设置并聚焦协议下拉。协议字段的 ⓘ 提示同时补上「换协议不需要重建路由：改完这里，下面 models 全部保留」 |
| `compare-delete-copy-light.png` / `compare-delete-copy-dark.png` | 展开路由设置后点「删除路由」。基线（左）正文只写「这会移除该路由的全部配置（5 个模型）。它没有存储的密钥。」；变更后（右）追加「如果只是想换协议，可以直接改「协议」字段，模型会保留。如果想把模型留给另一条路由，先选「搬到其他路由」。」 |

## 整页状态（同一夹具，未缩放）

| 文件 | 说明 |
| --- | --- |
| `bulk-move-before-light.png` / `bulk-move-before-dark.png` | 基线：勾选 3 条后的批量栏，没有搬 / 复制入口 |
| `bulk-move-after-light.png` / `bulk-move-after-dark.png` | 变更后：搬模型对话框（目标 `alpha-chat（openai-completions）`，1 行冲突，确认禁用） |
| `protocol-hint-before-light.png` / `protocol-hint-before-dark.png` | 基线：协议列纯文本，协议提示只有一句「选项随应用版本自动更新」 |
| `protocol-hint-after-light.png` / `protocol-hint-after-dark.png` | 变更后：协议列可点，协议提示补上「换协议不需要重建路由」 |
| `delete-copy-before-light.png` / `delete-copy-before-dark.png` | 基线：删除路由确认只有「移除全部配置 + 没有存储的密钥」 |
| `delete-copy-after-light.png` / `delete-copy-after-dark.png` | 变更后：追加两句指路（改协议 / 先搬到其他路由） |

## 说明与局限

- 协议字段的提示是原生 `title`（工单 #30 起字段说明都收进标签后的 ⓘ，不常驻占版面），
  所以**截图里看不到提示文字本身**；文字内容由真实 DOM 测试断言
  （`test/client/route-edit.test.mjs` 的 `apiHintTitle`）与 `compare-protocol-hint-*`
  的协议列快捷入口共同覆盖。
- 「搬完源路由为空 → 提示可以删掉它了」是 toast，持续 6 秒后自动淡出；截图时机不好固定，
  该行为由 `test/client/route-migrate-dialog.test.mjs` 的真实 DOM 断言覆盖（含 toast 文案）。
- 对话框的逐行勾选、取消 1 行后按钮变「确认搬迁 1 个」、Esc 关闭后焦点回到触发按钮等交互，
  同样由真实 DOM 测试断言；截图只固定了「默认全选 + 冲突行 + 禁用确认」这一帧。
