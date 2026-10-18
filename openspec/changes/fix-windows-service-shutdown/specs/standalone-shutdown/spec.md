## ADDED Requirements

### Requirement: 独立服务可以正常收尾退出

独立服务 SHALL 接受父进程通过私有 Node IPC 发送的 shutdown 消息，在退出前关闭监听、删除本次运行的交接文件，并以退出码 0 结束；已有 POSIX SIGTERM 与 SIGINT 收尾行为保持。

#### Scenario: Windows 父进程请求正常关闭

- **WHEN** 父进程通过已建立的私有 IPC 发送 shutdown
- **THEN** 服务以 0 退出，交接文件不存在，原端口拒绝请求，界面显示已断开

#### Scenario: 服务遭到强杀

- **WHEN** 服务被 SIGKILL 或 Windows 强制终止
- **THEN** 原监听不再响应，交接文件保留供界面判定异常断开，不冒充已正常收尾

### Requirement: Windows 桌面构建能实际执行打包器

构建脚本 SHALL 在 Windows 正确启动包管理器，实际生成并检查桌面入口与服务产物，不把未启动的命令当作成功。

#### Scenario: Windows 执行桌面构建

- **WHEN** 依赖与前端构建产物已就绪，运行桌面 build
- **THEN** 打包器运行、服务包检查通过、前端产物复制到桌面输出，命令以 0 退出
