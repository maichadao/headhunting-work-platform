# 简历智能筛选平台

输入一个岗位 JD 和一批简历，大模型针对 JD 在可选维度上打分并给出基于简历原文的理由，前端按权重实时排行。新简历上传后自动进榜。

## 运行

```bash
cd src
npm install
npm run dev
```

默认用本地后端（浏览器 IndexedDB + 模拟大模型），不需要任何账号。

## 文档

- 设计：[`docs/design/2026-12-09-resume-screening-design.md`](docs/design/2026-12-09-resume-screening-design.md)
- 实施计划：[`docs/plans/2026-12-09-resume-screening-plan.md`](docs/plans/2026-12-09-resume-screening-plan.md)
- 项目规则与目录约定：[`AGENTS.md`](AGENTS.md)
