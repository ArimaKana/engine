# Agent Guidelines

## 工作流与提交规范

1. **每个 case 完成都必须提交并推送代码**：每完成一个独立的修复或优化 case（包含源码改动与对应的回归单元测试并通过验证），必须立即执行 `git commit` 并 `git push` 到当前远程分支，禁止将多个无关 case 堆积在工作区不提交。
2. **Commit Message 规范**：遵循仓库 `.commitlintrc.js`（Conventional Commits），格式为 `<type>(<scope>): <subject>`，允许的 type 包括：`feat`、`fix`、`build`、`ci`、`docs`、`perf`、`refactor`、`test`、`types`、`style`、`revert`、`chore`。
3. **验证优先**：每次提交前，必须运行涉及模块的构建（如需要）与回归单元测试，确保新增与既有测试均通过，且代码格式符合 Prettier/ESLint 规范。
4. **最小改动原则**：只修改与当前 case 直接相关的代码与测试，避免无关格式化抖动或破坏既有公共 API 兼容性。
