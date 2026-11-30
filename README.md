# Hydro 独立评测机镜像

为已有的 Hydro OJ 提供 Docker 独立评测机，支持 C、C++、Java 21、CPython 3 和 PyPy 3，仅支持 `linux/amd64`。

镜像构建时执行 Hydro 官方的独立评测机安装命令：

```bash
LANG=zh . <(curl https://hydro.ac/setup.sh) --judge
```

该命令安装 Nix、Node.js、GCC、CPython、go-judge 沙箱和最新版 `@hydrooj/hydrojudge`；随后按官方文档的 `nix-env -iA` 方式补装 Java 21 与 PyPy 3。构建时对 HydroJudge 应用两项补丁：可靠性补丁修复上游的重连问题（握手持续失败时重试次数逐轮翻倍、会话失效后不重新登录、单站登录失败阻塞其他站点）；输出限制补丁让输出超限判为 OLE 而不是 RE，并保持至少 256 MiB 的文件复制上限。上游源码变化时构建会失败，需重新审查补丁。容器运行时不使用 PM2，由镜像入口校验配置、启动沙箱和评测客户端。宿主机内核参数（如官方脚本设置的 `vm.swappiness = 1`）请在 Docker 宿主机上自行配置。

发布镜像：`ghcr.io/albert-li-sz/hydrojudge-docker:0.2.0`。

## 快速部署

准备一台 amd64 Linux 主机，安装 Docker 和 Docker Compose，并在 Hydro 主站创建具有 `PRIV_JUDGE` 权限的评测账号。

### 1. 获取项目

```bash
git clone https://github.com/Albert-Li-Sz/HydroJudge-Docker.git
cd HydroJudge-Docker
cp .env.release.example .env
cp config/judge.yaml.example config/judge.yaml
chmod 600 config/judge.yaml
```

### 2. 填写主站信息

编辑 `config/judge.yaml` 中的 `hosts.main`：

- `server_url`：容器可访问的主站地址，例如 `https://oj.example.com/`，以 `/` 结尾。
- `uname`、`password`：评测账号及密码。
- `concurrency`：此评测机的任务并发数，默认 `2`，按主机资源调整。

编译和运行命令在主站的 `hydrooj.langs` 中配置；评测机的 `hosts.main.lang` 用于筛选接收的语言，示例已包含镜像支持的语言。

`docker-compose.yml` 将 `config/judge.yaml` 以只读方式挂载为容器内的 `/config/judge.yaml`，必须先完成上面的复制和编辑再启动；文件不存在时 Compose 会直接报错。修改后执行 `docker compose restart judge` 生效。沙箱挂载使用镜像内置的配置，如需自定义，可在 `volumes` 中另外挂载 `./config/mount.yaml:/config/mount.yaml:ro`。

### 3. 拉取并启动

```bash
docker compose pull judge
docker compose up -d --no-build
docker compose logs -f judge
```

启动后，在主站确认评测机在线，并提交一道简单题验证评测结果。

已有部署将 `.env` 中的 `JUDGE_IMAGE` 更新为上述版本，再执行拉取和启动命令。版本变更见 [CHANGELOG](CHANGELOG.md)。

### 自行构建

```bash
./scripts/build.sh
```

官方脚本会访问 hydro.ac、Nix 和 npm 源，并通过 ipinfo.io 判断是否使用国内镜像；在国内构建可传入 `--build-arg REGION=CN` 跳过该查询并直接使用国内源。官方安装方式跟随上游最新版本，每次构建得到的 HydroJudge、go-judge 和工具链版本记录在镜像的 `/opt/hydrojudge/build-info/` 中。
