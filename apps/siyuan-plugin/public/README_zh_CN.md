# 另一个图谱

在思源里查看谁引用了这篇笔记、两篇文档之间隔了几步，以及一条连线具体来自哪段原文。

[English](README.md) · [使用指南](https://github.com/CherryGS/sy-another-graph/blob/master/docs/user-guide_zh_CN.md) · [鼠标与键盘操作](https://github.com/CherryGS/sy-another-graph/blob/master/docs/mouse-keyboard_zh_CN.md)

## 从一篇笔记出发

在桌面版思源 **3.8.3+** 的集市中安装并启用插件。点击顶栏图标或按 **Alt + Shift + G** 打开图谱。也可以在文档树、文档标题或块的右键菜单里选择 **在图谱中查看**。

下图来自测试库的「街区漫步」。在图内搜索并选中「路线规划」，右侧会按方向列出关系。点开「河畔步道」旁的 **2 条记录**，就能核对早上出发和返程时分别引用它的两个段落。

![路线规划的三跳邻域和按方向列出的引用](screenshots/overview-zh.jpg)

## 找到通往另一篇笔记的路径

「路线规划」没有直接引用「旧码头」。展开 **路径查找**，输入「旧码头」，点击 **查找路径**。图上会标出经过「河畔步道」的两步最短路径。遇到同名终点，可以按位置选择。

![路线规划经河畔步道到旧码头的两步路径](screenshots/path-zh.jpg)

## 比较几个起点

按住 **Shift** 点击节点以增加起点，切到 **层级** 布局。每个节点按离最近起点的最少跳数从左向右排列。用 **沿箭头** 看引用去向，用 **逆箭头** 看谁引用了它。

![以路线规划为起点，按距离分层](screenshots/layered-zh.jpg)

## 把范围留给这次要看的内容

- **整理项目**。按笔记本、文档或块限定范围。在排除归档之前，先查看哪些节点和引用会消失。常用条件可以保存为预设。
- **从关键词开始**。在思源搜索里点击 **用全部结果建图**，连同上级文档一起查看命中。返回时恢复原来的筛选。
- **阅读和整理**。开启文本提及，核对正文里写到的名称。用自动社区或自定义集合聚拢节点，在 2D / 3D 力导向布局中固定常用位置。
- **分享结果**。导出当前可见图谱为 JSON。导出内容可能包含原文片段，分享前请检查。

界面跟随思源的中英文设置。图谱读取本地索引，不改写笔记。完整操作和运行要求见[使用指南](https://github.com/CherryGS/sy-another-graph/blob/master/docs/user-guide_zh_CN.md)。

## 许可与致谢

项目自有代码采用 MIT 许可。图谱可视化由 [Cosmograph](https://cosmograph.app/) 提供，
遵循 [CC BY-NC 4.0 / 独立商业许可条款](https://cosmograph.app/docs-general/citing-and-licensing/)，并保留署名。
其他依赖保留各自许可，参见 [文本提及依赖声明](third-party-mentions.txt)
与 [社区依赖声明](third-party-communities.txt)。
