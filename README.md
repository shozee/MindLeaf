# MindLeaf

思考をなめらかに整理できるマインドマップ PWA です。  
バックエンドサーバーや外部データベースを使わず、GitHub Pages 上の静的サイトとしてそのまま公開・利用できます。

![MindLeaf 樹上図スクリーンショット](docs/mindleaf-screenshot.jpg)

## 無料で使える・データはあなたのもの

- **誰でも無料で利用可能**：[GitHub Pages（MindLeaf）](https://shozee.github.io/MindLeaf/) にアクセスするだけで、アカウント登録やインストールなしにどなたでも無料で使えます。
- **アプリ自体はデータを一切保持しません**：本アプリはブラウザ上だけで動作する静的アプリです。作成したマインドマップの内容が開発者やアプリのサーバーに送信・保存されることはありません。
- **データの管理・所有権はあなたに**：保存先は、お使いのブラウザ内（ローカル保存）、PC のローカルフォルダ、またはご自身の OneDrive だけなので、データは常にあなた自身の管理下にあります。

## 主な機能

- **自動レイアウト整理**：左右バランス／放射状（ニューロン風）切替（アニメーション付き）
- **インプレース編集**：ノードをタップしてその場で直接入力（日本語 IME 対応・Markdown 強調マーカー対応）
- **ドラッグ＆ドロップ移動**：長押しドラッグで並び替え・親ノード変更・枝カラーの自動継承
- **OneDrive 自動同期**：Microsoft アカウントでサインインし、PC・Android 間で専用フォルダに `.opml` / `.md` を自動保存
- **ローカル自動保存**：サインインなしでもブラウザ内に即時自動保存（PC Chrome/Edge ではローカルフォルダ直接読み書きにも対応）
- **OPML / Markdown 入出力**：クリップボードコピー、ファイル保存、Android 他アプリからの共有受け取り（PWA Web Share Target）

## GitHub Pages 公開手順

1. このリポジトリを GitHub にプッシュします（ブランチ名：`main`）。
2. GitHub リポジトリの **Settings → Pages** を開き、Build and deployment の **Source** を **GitHub Actions** に変更します。
3. **Settings → Secrets and variables → Actions** を開き、**Variables**（または Secrets）に以下を追加します：
   - Name: `VITE_ONEDRIVE_CLIENT_ID`
   - Value: Microsoft Azure で登録したアプリの **アプリケーション (クライアント) ID**
4. Microsoft Azure のアプリ登録画面（**管理 → 認証 → シングルページ アプリケーション**）に、公開 URL 用のリダイレクト URI を追加して保存します：
   - 形式：`https://<GitHubユーザー名>.github.io/<リポジトリ名>/auth-callback.html`
5. GitHub の **Actions** タブから「Deploy MindLeaf to GitHub Pages」を実行（または `main` へプッシュ）すると自動公開されます。

## ローカル開発

```bash
npm install
npm run dev
```

OneDrive 同期をローカルで試す場合は `.env.example` を `.env` にコピーし、`VITE_ONEDRIVE_CLIENT_ID` を設定してください。
