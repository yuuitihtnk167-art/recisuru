# レシートカンリスルンジャー（レシスル / ReciSuru）

開発用リポジトリは [recisuru](https://github.com/yuuitihtnk167-art/recisuru)。

スマートフォンでレシートを撮影・取り込みし、画像の原本と購入情報を保存・管理するアプリです。撮影ガイドと長尺レシートの分割撮影・合成は、要件定義と実機試作で検証します。

## 開発方針

- レシート管理を主機能とし、既存の `expense-split-manager` は将来のオプション機能として統合を検討します。既存アプリへの変更は対象外です。
- レシート管理と将来のオプション機能で、テーマ、デザイントークン、共通コンポーネントの設計を共有します。
- PWAとして開発し、React、TypeScript、Viteを採用します。スマートフォンでの利用を優先します。

## ローカル開発

Node.js 24 LTS を推奨します。Windows PowerShell で `npm` が実行ポリシーにより起動できない場合は `npm.cmd` を使います。

```sh
npm ci
npm run dev
```

開発サーバーは `http://127.0.0.1:5173` を使います。PWA の Service Worker は `npm run build` 後に `npm run preview` で確認できます。現段階の画面は起動とバージョン表示の検証用です。

## 検証

```sh
npm test
npm run build
npx playwright install chromium
npm run test:e2e
```

型検査はビルドに含み、単独では `npm run typecheck` で実行できます。E2E はビルド済みの `dist/` をローカルで配信し、マニフェスト、オフライン再起動、狭い画面での文字拡大を確認します。インストール済みの Edge を使う場合は `PLAYWRIGHT_CHANNEL=msedge` を指定できます。

開発マスター計画と個別仕様の正本は Obsidian の「ChatGPT-Memory Local」です。作業前に [AGENTS.md](AGENTS.md)、[開発構成と実装順](docs/ARCHITECTURE.md)、[共通デザインシステム](docs/DESIGN_SYSTEM.md) を確認してください。
