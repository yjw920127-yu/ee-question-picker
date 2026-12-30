# 本地回归

在源码根目录运行. 只用自编示例和合成数据，无需个人文件或真实 API Key.

## 无需浏览器或构建

使用 Python 3.10 或更新版本，以及带 `node:test` 和 Web Crypto 的 Node.js.

```sh
python3 -B -m unittest discover -s tests
node tests/test_model.cjs
node tests/test_vision.cjs
node tests/test_shelf.cjs
node tests/test_lesson_prep.cjs
node tests/test_tag_batch.cjs
node tests/test_list_recovery.cjs
node tests/test_drawing.cjs
node tests/test_compare.cjs
```

- Python 检查只读、图表、分题、跳题、手打题号和导出回读. `test_ee_class.py` 核对原生题类、未分类回退及导出后重开，不从文字推断题类.
- Node 分别检查标签与备份、模拟看图请求、讲义重新分题时的选题篮与取消替换. 备课测试覆盖同版避重、换题与撤销、章节失效和手动备份提示. 加标与补题测试另外核对跨页去重、只撤销新增词、缺题顺序和重复候选.

## 离线浏览器测试

需 Playwright 和 Chrome for Testing，以无头模式使用临时资料，禁用网络. 若无本机托管的测试浏览器入口，用 `CHROME_FOR_TESTING` 指定 Chrome for Testing 可执行文件的完整路径.

```sh
node tests/test_export_review.cjs
```

直接加载源码，检查「导出前核对」的提示、详情、窄窗口、读取失败及核对期间下载按钮可用.

以下各项需先按[构建说明](../README.md#从源码构建)生成 HTML，首个参数为实际文件路径.

```sh
node tests/smoke.cjs EE-Picker.html
node tests/handout_smoke.cjs EE-Picker.html
node tests/index_smoke.cjs EE-Picker.html
node tests/prep_smoke.cjs EE-Picker.html
node tests/safety_smoke.cjs EE-Picker.html
node tests/figure_smoke.cjs EE-Picker.html
```

- `smoke.cjs` 检查检索、手动粘回 AI 建议、采纳、来源筛选、备份、题单恢复和中转库.
- `prep_smoke.cjs` 用自编章节检查按旧单换题、保留顺序、查看被避开的题、撤销、同名保护、多份题单避重与手动备份提示.
- `figure_smoke.cjs` 检查本机参数、手工 AI 回复核对、WSD 及 PNG 下载、离线重开图稿、导回讲义和选题篮不变. `test_figure_wsd.py` 检查新文档的实际图元及错误回读.
- `safety_smoke.cjs` 合成两份讲义，核对加标范围、收藏后撤销、筛选题入篮、整份与篮中题数及下载重开.
- `index_smoke.cjs` 用自编章节测试自愿保存索引、重开时零原库读取、检索与批量加标、按需打开原件、核对回送顺序和清除后保留个人标签. 普通文件选择用本地 HTML. 持久句柄测试用浏览器离线拦截的测试页面和源私有文件系统（OPFS）模拟，不会连接网站或操作用户文件夹.
- `handout_smoke.cjs` 用 Python 合成讲义. Windows 默认调用 `python`，其他系统调用 `python3`，可用 `PYTHON` 指定解释器路径. 覆盖分题、卷末答案、去号、遇到不支持的表格后保留分组并重试、题类多选与重置、AI 旧草稿隔离、整份另存及重开. 改答案时需手动选择沿用的旧标记，不能按文件名和原题号自动贴回. 同时核对载入和导出后的「给这批题建议标签」入口，默认上限 10 题、看图关闭，筛剩 1 题后整份导出仍预览整批未打标签的题.

Windows EE 的附加题库、拖放和最终排版需另行手动验证.

配图随题回归用 `node tests/packet_smoke.cjs EE-Picker.html`，核对换题撤销、顺序、备份、重开、ZIP 中题干和答案原始数据及三种配图文件.

旧资料回归用 `node tests/archives_smoke.cjs EE-Picker.html`，覆盖同名目录和章节、索引重开、正文定位、分段记录与改版拒用、按目录回读答案.

换机回归用 `node tests/migration_smoke.cjs EE-Picker.html`，在两个隔离浏览器环境验证解压、改名重连、索引重开、重复合并和合并前备份.

v1.0 回归用 `node tests/ready_smoke.cjs EE-Picker.html`. 从自编讲义筛出 10 题，逐题配上不同图形，调序后运行独立自检，逐一核对 QDB 题干和答案原始段落、JSON、WSD 边长比例及 PNG 文件.
