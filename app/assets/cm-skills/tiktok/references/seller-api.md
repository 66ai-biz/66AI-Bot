# TikTok Shop 官方 API 与 CLI 操作

> 整合自 mvanhorn/printing-press-library 的 pp-tiktok-shop（Apache-2.0）+ kangise/ecommerce-ai-skills 平台约束

## 一、能力范围（Safe v1 哲学）

**只做读操作 + 鉴权**，写操作（改库存等）暂缓 —— 避免误操作风险。适合：订单查询、商品盘点、库存检查、履约跟踪的自动化。

### CLI 命令清单（`tiktok-shop-pp-cli`）

| 命令 | 功能 |
|---|---|
| `doctor` | 检查配置、环境、鉴权就绪状态（不发起真实请求） |
| `auth status` | 显示凭证配置状态（不泄露密钥） |
| `auth exchange --auth-code <code>` | 用 Partner Center 授权码换 token（输出脱敏） |
| `auth refresh` | 刷新 access token |
| `shops info` | 列出已授权店铺 + 获取 shop_cipher |
| `orders list` / `orders get <id>` | 订单列表/详情（含买家 PII，注意脱敏） |
| `products list` / `products get <id>` | 商品列表/详情 |
| `inventory list --product-id <id>` / `inventory get <sku-id>` | 库存查询 |
| `fulfillment list` / `fulfillment get <id>` / `fulfillment warehouses` | 包裹/履约/仓库查询 |
| `which [query]` | 能力到命令的解析 |
| `agent-context` | 输出供 Agent 使用的 JSON 上下文 |

**暂缓（勿尝试）：** `inventory update`（官方端点已确认，但等幂等性设计后再开放）。

## 二、安装

```bash
# 方式一：Printing Press 安装器（推荐）
npx -y @mvanhorn/printing-press-library install tiktok-shop --cli-only
tiktok-shop-pp-cli --version   # 验证

# 方式二：Go 直接安装（需 Go 1.26.6+）
go install github.com/mvanhorn/printing-press-library/library/commerce/tiktok-shop/cmd/tiktok-shop-pp-cli@latest
```

MCP 服务版（供 Claude Desktop / Cursor 等使用）：

```bash
go install github.com/mvanhorn/printing-press-library/library/commerce/tiktok-shop/cmd/tiktok-shop-pp-mcp@latest
claude mcp add tiktok-shop-pp-mcp -- tiktok-shop-pp-mcp
```

## 三、鉴权配置

```bash
export TIKTOK_SHOP_APP_KEY="<Partner Center 获取>"
export TIKTOK_SHOP_APP_SECRET="<Partner Center 获取>"
export TIKTOK_SHOP_ACCESS_TOKEN="<官方 token exchange 获取>"
export TIKTOK_SHOP_REFRESH_TOKEN="<官方 token exchange 获取>"
export TIKTOK_SHOP_SHOP_CIPHER="<shops info 获取>"
```

可选覆盖：`TIKTOK_SHOP_CONFIG`（配置文件路径）、`TIKTOK_SHOP_BASE_URL`（默认 https://open-api.tiktokglobalshop.com）、`TIKTOK_SHOP_AUTH_BASE_URL`（默认 https://auth.tiktok-shops.com）。

**绝不硬编码密钥到代码/脚本/对话中。**

## 四、Agent 模式与安全规则

任何命令加 `--agent`（等价 `--json --compact --no-input --no-color --yes`）适配自动化调用；首次真实调用前用 `--dry-run` 检查签名请求形态。

**安全规则（必须遵守）：**
- 订单、履约、退货、买家标识一律按 PII 处理，展示时脱敏
- shop_cipher 只从 `shops info` 获取，不猜测、不解密
- 不重试变更类操作（当前只有鉴权类调用是写操作）
- 只用官方 Partner Center 文档核对 API 行为，不用博客/Postman 集合/猜测
- 出错先跑 `doctor --json` 定位

**退出码：** 0 成功 / 1 未分类错误 / 2 用法错误 / 4 凭证缺失 / 5 上游 API 错误 / 7 限流 / 10 配置错误

## 五、官方端点索引（自查文档用）

| 用途 | 文档 |
|---|---|
| Seller API 总览 | partner.tiktokshop.com/docv2/page/650b1f2ff1fd3102b93c6d3d |
| 授权流程 | partner.tiktokshop.com/docv2/page/678e3a2dbd083702fd17455c |
| 签名算法 | partner.tiktokshop.com/docv2/page/678e3a3d4ddec3030b238faf |
| 订单列表/详情 | 650aa8094a0bb702c06df242 / 650aa8ccc16ffe02b8f167a0 |
| 商品搜索/详情 | 6503081a56e2bb0289dd6d7d / 6509d85b4a0bb702c057fdda |
| 库存查询/更新 | 650a9191c16ffe02b8eec161 / 6503068fc20ad60284b38858 |
| 包裹搜索/详情 | 650aa592bace3e02b75db748 / 650aa39fbace3e02b75d8617 |

## 六、平台硬约束速查（来自 kangise 本体）

```
tiktok_shop.product.title.max_length: 80 字符
```

生成 listing、做批量工具时以此为准（配合 shop-operations.md 的标题规范）。

## 七、典型自动化场景

- **每日盘货**：cron 跑 `products list` + `inventory list` → 低库存 SKU（< 7 天销量）自动告警
- **订单监控**：`orders list` 定时拉新订单 → 未发货超时告警
- **数据回流**：订单/商品数据入表 → 喂给 ads-and-analytics.md 的周报复盘
- **与内容管线联动**：`products get` 提取商品信息 → 直接作为 video-production.md 的输入
