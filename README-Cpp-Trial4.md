# うずらBOT C++試作4（個人用・iPhone）

バージョン：2.1.96.11075

[インストール／ダウンロード](https://raw.githubusercontent.com/stussy2313xxx-web/-BOT/main/uzura-mellojoy-shop-cpp-trial4.user.js)

SafariのUserscriptsで開いてインストールし、対象サイトを再読み込みしてください。
Userscripts一覧には「うずら BOT C++試作4・個人用 — Mellojoy・Shop対応」と表示します。
通常版・試作1〜3をオフにし、同じサイトでは使用する1本だけを有効にしてください。

## C++で動く範囲

| 対象 | C++ / WebAssemblyの処理 |
| --- | --- |
| Shopify共通・Supreme | 商品名の照合、色・サイズ、バリアントIDの選択 |
| Mellojoy JP・US | 商品名のキーワード・別名照合 |
| Mellojoy POPUP | 指定日の絞り込み、時間枠の優先・通常・除外、空き判定 |

画面・通信・ログイン・認証・カート追加・申込の送信はJavaScriptです。専用アダプターや独自構成のショップは従来のJS処理です。全プログラムをC++へ置換したものではありません。
C++モジュールはこの .user.js に内蔵済みです。C++やPythonを端末にインストールする必要はありません。

## 維持している設定

- 白いUアイコンと紺色のパネル。
- モニターディレイ：初期値は空欄、空欄＝300ms（0.3秒）。各自の入力値は保存します。
- Shopify/POPUPの「判定エンジンを準備」。販売前に押して準備できます。
- メロジョイJP/USの商品名照合は「C++試作4：ON」で利用。準備中・使用不可・OFF時は表示付きで従来JS照合を使用します。
- Shopify/POPUPのC++判定を準備できない場合は開始せず、エラーを表示します。
- 準備中も「停止」で停止。POPUPの日付取得中は通信を中断し、遅れて返った結果で申込を再開しません。
- POPUPの送信回数・申込状態の保存先は維持しています。上限や人間確認を回避する機能は追加していません。
- 「停止」はすでにサーバーへ送信済みの操作を取り消すものではありません。

## 検証結果（2026-12-03）

- 実際にC++からコンパイルしたWebAssemblyで実行。
- Shopify/SupremeのUI、実際の判定、空欄ディレイ、停止を検証。
- POPUPの指定日・時間の優先/除外・満席判定と、準備中/通信中の停止を検証。
- Rust/Python実装と280種類のサイズ/時間枠等の判定を比較。
- Mellojoy JP/USの商品名照合は従来JSと5,320ケース一致。Unicode・別名・空欄・不正な文字・入力上限・OFF/ON・モジュール失敗時を含みます。
- iPhone実機のSafari・実購入・実抽選申込は未確認です。

### STÜSSYデータでの処理時間

Linux / Node.js / jsdomで、STÜSSY新着APIから取得した84商品（688,737 bytes）を固定して再生。同じ3商品・色・サイズを判定し、すべて同じバリアントIDを選びました。
サーバー通信は測定区間から除外しています。3つの新規実行環境で各40回、計120回の中央値です。iPhoneや購入完了までの所要時間ではありません。

| 測定 | 通常版11068 | C++試作4 |
| --- | ---: | ---: |
| 準備後の商品検索・サイズ選択 | 2.53ms | 2.44ms |
| 判定エンジンの準備（3回の中央値） | 追加準備なし | 24.25ms |

この測定では通常版とほぼ同等です。購入が速くなることや確保成功を保証する結果ではありません。

## 再ビルド

C++17 / WASI SDK 34を使用。JSON処理はnlohmann/json v3.12.0（MIT License、同梱ヘッダーに著作権表示あり）です。
同じフォルダに `uzura-trial4-policy.cpp` と `uzura-trial4-json.hpp` を置き、SDKのclang++で次のようにビルドします。

```sh
clang++ -std=c++17 -Oz -DNDEBUG -DJSON_NOEXCEPTION=1 -fno-exceptions -fno-rtti \
  -mexec-model=reactor uzura-trial4-policy.cpp -Wl,--strip-all \
  -Wl,--export=input_ptr -Wl,--export=output_ptr -Wl,--export=capacity \
  -Wl,--export=output_len -Wl,--export=process -Wl,--export=buffer_ptr \
  -Wl,--export=buffer_capacity -Wl,--export=match_query \
  -Wl,-z,stack-size=1048576 -o policy.wasm
```

WebAssemblyは `_initialize` を呼んでから利用します。clock_time_get / fd_close / fd_seek / fd_writeの4インポートは例外を返すガードとしてJS側に定義しています。通常の判定ではこれらを使用しません。外部ファイル・ネットワークへのアクセスをC++には提供していません。
