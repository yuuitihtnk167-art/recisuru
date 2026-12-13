# レシスルの開発構成

Obsidian のマスター計画に従って工程を進める。IndexedDB の構造、画像原本・画像版、ZIP 復元の設計は「12 基本設計」を参照する。

- [02 開発マスター計画](obsidian://open?vault=ChatGPT-Memory%20Local&file=%E3%83%90%E3%82%A4%E3%83%96%E3%82%B3%E3%83%BC%E3%83%87%E3%82%A3%E3%83%B3%E3%82%B0%2F%E3%83%AC%E3%82%B7%E3%83%BC%E3%83%88%E4%BF%9D%E5%AD%98%E3%82%A2%E3%83%97%E3%83%AA%2F02%20%E9%96%8B%E7%99%BA%E3%83%9E%E3%82%B9%E3%82%BF%E3%83%BC%E8%A8%88%E7%94%BB)
- [00 レシート保存アプリ 企画概要](obsidian://open?vault=ChatGPT-Memory%20Local&file=%E3%83%90%E3%82%A4%E3%83%96%E3%82%B3%E3%83%BC%E3%83%87%E3%82%A3%E3%83%B3%E3%82%B0%2F%E3%83%AC%E3%82%B7%E3%83%BC%E3%83%88%E4%BF%9D%E5%AD%98%E3%82%A2%E3%83%97%E3%83%AA%2F00%20%E3%83%AC%E3%82%B7%E3%83%BC%E3%83%88%E4%BF%9D%E5%AD%98%E3%82%A2%E3%83%97%E3%83%AA%20%E4%BC%81%E7%94%BB%E6%A6%82%E8%A6%81)
- [04 要件定義](obsidian://open?vault=ChatGPT-Memory%20Local&file=%E3%83%90%E3%82%A4%E3%83%96%E3%82%B3%E3%83%BC%E3%83%87%E3%82%A3%E3%83%B3%E3%82%B0%2F%E3%83%AC%E3%82%B7%E3%83%BC%E3%83%88%E4%BF%9D%E5%AD%98%E3%82%A2%E3%83%97%E3%83%AA%2F04%20%E8%A6%81%E4%BB%B6%E5%AE%9A%E7%BE%A9)
- [05 技術選定](obsidian://open?vault=ChatGPT-Memory%20Local&file=%E3%83%90%E3%82%A4%E3%83%96%E3%82%B3%E3%83%BC%E3%83%87%E3%82%A3%E3%83%B3%E3%82%B0%2F%E3%83%AC%E3%82%B7%E3%83%BC%E3%83%88%E4%BF%9D%E5%AD%98%E3%82%A2%E3%83%97%E3%83%AA%2F05%20%E6%8A%80%E8%A1%93%E9%81%B8%E5%AE%9A)
- [12 基本設計](obsidian://open?vault=ChatGPT-Memory%20Local&file=%E3%83%90%E3%82%A4%E3%83%96%E3%82%B3%E3%83%BC%E3%83%87%E3%82%A3%E3%83%B3%E3%82%B0%2F%E3%83%AC%E3%82%B7%E3%83%BC%E3%83%88%E4%BF%9D%E5%AD%98%E3%82%A2%E3%83%97%E3%83%AA%2F12%20%E5%9F%BA%E6%9C%AC%E8%A8%AD%E8%A8%88)
- [01 レシート撮影ガイドと長尺合成](obsidian://open?vault=ChatGPT-Memory%20Local&file=%E3%83%90%E3%82%A4%E3%83%96%E3%82%B3%E3%83%BC%E3%83%87%E3%82%A3%E3%83%B3%E3%82%B0%2F%E3%83%AC%E3%82%B7%E3%83%BC%E3%83%88%E4%BF%9D%E5%AD%98%E3%82%A2%E3%83%97%E3%83%AA%2F01%20%E3%83%AC%E3%82%B7%E3%83%BC%E3%83%88%E6%92%AE%E5%BD%B1%E3%82%AC%E3%82%A4%E3%83%89%E3%81%A8%E9%95%B7%E5%B0%BA%E5%90%88%E6%88%90)
- [共通デザインシステムと画面仕様](DESIGN_SYSTEM.md)

## 入口と責務

- `src/main.tsx` と `src/app/` にアプリの入口、起動、アプリの情報を置く。
- `src/shared/ui/` は共通の UI とテーマを所有する。
- `src/receipts/` は保存・一覧・詳細を所有する。管理情報、画像版、画像、更新番号を IndexedDB の単一トランザクションで更新する。一覧は購入日索引から段階取得し、閲覧用画像は詳細で読み出す。P08 は起動画面の「レシート一覧」からダミーの短尺・長尺を登録して検証する。
- P09 は起動画面・一覧の「レシートを撮影」から、試作で検証したカメラと仕上がり調整を開く。確定した画像を原本・仕上がり・サムネイルの候補として保存層に渡し、トランザクションの成功後に詳細へ進む。
- P10 は長尺が単一キャンバスの描画上限を超える場合に、縮小した確認画像で編集し、保存時は同じ調整を原寸の縦分割画像に反映する。詳細は保存した表示画像IDの順に、スクロール位置の近くにある画像を読み込む。
- 画面、画像処理、保存、バックアップは機能を実装する工程で分ける。保存は IndexedDB、Service Worker のキャッシュはアプリの配信資産に使う。
- `vite.config.ts` で本番向けの PWA マニフェストと Service Worker を生成する。開発サーバーでは Service Worker を無効にし、本番ビルドをローカルでプレビューして検証する。更新版は利用中のタブを強制再読み込みしない。

## 実装順

| 工程 | 作業 |
|---|---|
| P06 | React・TypeScript・Vite、PWA、型検査・テスト、設計文書の参照を用意する。[Issue #1](https://github.com/yuuitihtnk167-art/recisuru/issues/1) |
| P07 | 撮影ガイド・補正・長尺合成を実機で試作する。[Issue #2](https://github.com/yuuitihtnk167-art/recisuru/issues/2)、[Pixel 7 Pro の検証手順](P07_DEVICE_TEST.md) |
| P08 | 保存・一覧・詳細をダミー画像から実装する。[Issue #3](https://github.com/yuuitihtnk167-art/recisuru/issues/3) |
| P09〜P11 | 撮影・切り抜き・補正（[Issue #4](https://github.com/yuuitihtnk167-art/recisuru/issues/4)）→ 長尺合成（[Issue #5](https://github.com/yuuitihtnk167-art/recisuru/issues/5)）→ 取り込み・再編集の順に進める。 |
| P12〜P14 | 分類・検索 → バックアップ・復元 → 初版の総合テスト・運用の順に進める。 |

配信先、認証、画像処理方式、Drive 直接連携の判断は開発マスター計画に従う。
