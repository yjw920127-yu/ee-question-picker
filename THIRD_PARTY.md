# 随附组件

- [KaTeX 0.16.11](https://github.com/KaTeX/KaTeX/blob/v0.16.11/LICENSE) 提供公式排版，前端代码按随包的 `vendor/katex/LICENSE` 提供. 20 个未改动的 WOFF2 字体保留各自元数据中列明的保留字体名称. 版权声明和 [SIL Open Font License 1.1](https://openfontlicense.org/open-font-license-official-text/) 全文见 `vendor/KaTeX-fonts-OFL.txt`.
- [fflate](https://github.com/101arrowz/fflate) 负责读取压缩资源. 许可见 `vendor/fflate.LICENSE`.
- [Pyodide](https://github.com/pyodide/pyodide) 运行 Python 代码. 发布用 HTML 嵌入指定 npm 包的运行时文件，版本固定为 314.0.8，SHA-256 为 `9a52704e0ae5b07aaacb8e4fed9f1658e8024694a078695ea45ac79dee4cefcb`. [对应源码](https://github.com/pyodide/pyodide/tree/314.0.8) 及其上游依赖另有说明. 随包包含 `vendor/Pyodide.txt` 和 `vendor/CPython.txt`.
- 程序的「使用说明 → 第三方许可」可以离线查看许可文本.

## 格式兼容

本项目包含用 Python 编写的本地文件格式兼容代码，用于读取已验证版本的题库、检查段落并生成预览. 相关代码来自对 EE 文件结构的既有分析. 未包含 EduEditer 可执行文件、动态链接库、安装程序、授权文件、用户模板或官方题库. 项目许可只适用于项目有权提供的代码与自编示例. 其他软件、商标、依赖及用户自行选择的内容各有其权利归属.
