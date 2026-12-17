---
"@open-zread/cli": patch
---

支持 SVN 工作副本：扫描时除 `.gitignore` 外还会读取 `.svnignore` 与 `.open-zread-ignore`，默认排除 `.svn` 目录，并可通过配置项 `scan.exclude` 追加自定义忽略规则。
