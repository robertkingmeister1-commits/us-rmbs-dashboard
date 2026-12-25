# 美国 RMBS 市场监测仪表盘 (US RMBS Analytics)

机构级美国住宅抵押贷款支持证券（Agency UMBS / Non-Agency PLS）量化监测终端，支持通过美联储 **FRED API** 每日自动拉取最新美债与房贷利率数据，并通过 **GitHub Actions + GitHub Pages** 实现零服务器自动化更新与实时展示。

## 目录结构

```text
.
├── index.html                        # 仪表盘主页面（深色终端 UI）
├── css/
│   └── styles.css                    # 滚动条、滑块与标签切换样式
├── js/
│   ├── tailwind-config.js            # Tailwind 深色终端主题配置
│   └── app.js                        # 动态加载 market_data.json、渲染图表与压力测试器
├── data/
│   └── market_data.json              # 市场数据（由脚本自动更新 FRED 实时序列与指标）
├── scripts/
│   └── fetch_data.py                 # 美联储 FRED API 每日抓取与利差计算脚本（纯标准库）
├── .github/
│   └── workflows/
│       └── update-data.yml           # 美东收盘后自动抓取并提交更新的工作流
└── .nojekyll                         # GitHub Pages 纯静态托管标记
```

## 数据源（FRED API）

`scripts/fetch_data.py` 通过环境变量 `FRED_API_KEY` 拉取以下美联储真实数据：

- **核心必选序列**：`DGS10`（10年期美债收益率）、`MORTGAGE30US`（30年期固定房贷利率）、`DGS2`（2年期美债收益率）
- **自动计算指标**：30Y 房贷 - 10Y 美债利差（bps）、10Y 日变动（bps）、30Y 周/同比变动（bps）、近 1 年对齐历史序列
- **扩展自动同步序列**：`DGS5`、`DGS7`、`DGS30`、`MORTGAGE15US`、`UNRATE`（失业率）

## 本地运行与测试

1. 拉取一次最新 FRED 真实数据（仅使用 Python 3 标准库，无需安装额外依赖）：

```bash
export FRED_API_KEY="你的_FRED_API_KEY"
python3 scripts/fetch_data.py
```

2. 启动本地静态服务预览仪表盘（避免 `file://` 协议跨域限制）：

```bash
python3 -m http.server 8000
```

在浏览器打开 `http://localhost:8000` 即可查看。

## GitHub Actions & GitHub Pages 部署

1. 在 GitHub 仓库中进入 **Settings → Secrets and variables → Actions → New repository secret**：
   - Name: `FRED_API_KEY`
   - Secret: 填入你的 FRED API Key
2. 进入 **Settings → Pages**：
   - Source 选择 **Deploy from a branch**
   - Branch 选择 `main` / `/ (root)` 并保存
3. 定时任务 `.github/workflows/update-data.yml` 将在每个工作日 **22:30 UTC**（美东冬令时 17:30 / 夏令时 18:30，美债收盘且 FRED 更新后）自动运行，也可在 **Actions → Update RMBS Market Data** 中点击 **Run workflow** 手动触发。
