# 本地回归

在独立源码目录先按 [构建说明](../README.md) 生成 `EE-Picker.html`. 使用临时资料和测试专用浏览器. 不需要真实 Key 或个人题库.

```sh
python3 -B -m unittest discover -s tests
node tests/test_model.cjs
node tests/smoke.cjs EE-Picker.html
```

第一组用自编题库检查只读、原生对象、题序、图文指纹、版本变化及拒绝覆盖. 第二组只用 Node 标准库检查标签、备份与 AI 请求和回复格式. 第三组需要本机已有 Playwright 和 Chrome for Testing. 如果没有本机托管的测试浏览器入口，使用环境变量 `CHROME_FOR_TESTING` 指定 Chrome for Testing 可执行文件的完整路径.

浏览器用例无窗口、无持久化 Profile、禁用网络，检查手动 AI 往返、错批次、部分采纳、题库回送、标签交集、题单顺序、重新打开与窄窗口. Windows EE 原生拖放请另行手动验证.
