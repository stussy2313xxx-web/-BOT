# うずらBOT Rust試作版（個人用）

バージョン：2.1.96.11069。iPhoneのSafari＋Userscriptsで試すための、Rust/WebAssembly組み込み版です。

[試作版をインストール](https://raw.githubusercontent.com/stussy2313xxx-web/-BOT/main/uzura-mellojoy-shop-rust.user.js)

## 入れ方

1. Safariで配布リンクを開き、ページメニュー→Userscripts→インストール。
2. 同じサイトでは通常版・旧版を無効にし、このRust試作版だけを有効にしてください。
3. メロジョイJPまたはUSのページを再読み込みします。
4. パネルの「Rust試作：ON（商品名照合）」でRustの利用を確認できます。初期化中や利用不可の場合はJavaScriptで動作します。

Rust本体は `.user.js` の中に同梱しています。iPhoneへのRust開発環境の導入、別アプリ、追加サーバーは不要です。ウズラのUアイコン・紺色パネル・モニターディレイの初期空欄（空欄＝300ms）を維持しています。

## 今回Rust化した範囲

- Mellojoy JP・USの「商品名とKWの照合」のみをRustで処理します。
- 日本語・英語・別名（例：いちご／strawberry）の一致条件は通常版と同じです。
- パネルの「RustをOFF」で通常のJavaScript処理へ戻せます。切り替える前にBOTを停止してください。
- Safariの制限などでWebAssemblyを読み込めない場合、または実行エラーが出た場合は自動でJavaScriptへ戻ります。
- 長すぎる入力や正常なUTF-8に変換できない文字列もJavaScriptで照合します。

画面、時刻設定、通信、在庫監視、カート追加、決済、停止処理は既存のJavaScriptエンジンを利用します。商品コード・バリアントIDで指定した商品は商品名照合を通らない場合があり、その場合はRustの対象外です。POPUP・他ショップの照合処理は今回Rust化していません。純粋なRustだけのBOTではありません。

## 確認結果

- Rust 1.100.1から `wasm32-unknown-unknown` 向けに実コンパイル。実行バイナリ565バイトを同梱。
- 日本語、英語、絵文字、別名、空欄など5,320件で通常版との照合結果一致を確認。
- Rust利用不可・実行エラー時のJavaScript継続、ON/OFF、停止中のみの切り替え、モニターディレイ保存をテスト用画面で確認。
- 外部サービスへ商品名・KWを送るRust処理ではありません。WebAssemblyの外部インポートは0件です。

手元のLinux／Node.js v24.22.3で20,000件の照合を比較した結果：

| 処理 | 時間 |
|---|---:|
| 通常のJavaScript | 38.40ms |
| Rust＋JavaScriptからの受け渡し | 76.97ms |

この測定ではRust版が約2倍の時間を要しました。高速化の効果は確認できていません。iPhone実機・Safari・注文完了までの時間を測った結果ではありません。実購入も未検証です。

## 使用上の注意

ログイン・配送先・支払い設定は通常版と同じです。待機中はSafariを前面にし、画面をつけておいてください。JP公式ストアの最後の「今すぐ支払う」は手動です。

通常版へ戻す場合は、UserscriptsでRust試作版を無効にして通常版を有効にし、ページを再読み込みしてください。両方を同時に動かさないでください。

## Rustソース

同じリポジトリの `uzura-rust-matcher.rs` がコンパイルしたRustソースです。開発用PCでは次のコマンドで再コンパイルできます（iPhone利用者が実行する必要はありません）。

```sh
rustup target add wasm32-unknown-unknown
rustc uzura-rust-matcher.rs --edition 2021 --crate-type cdylib --target wasm32-unknown-unknown -C opt-level=3 -C panic=abort -C lto=fat -C link-arg=--strip-all -o matcher.wasm
```
