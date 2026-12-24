# 한글 문서 엔진 · HWP engine

가운데 파일 보기에서 hwp·hwpx를 그리는 부품입니다. [rhwp](https://github.com/edwardkim/rhwp)(MIT) 0.8.7에 다단·글상자·머리말 배치와
떠 있는 그림의 겹침을 고친 판을 WebAssembly로 만들었습니다. 한글 문서를 처음 열 때만 읽어 옵니다.

Renders hwp and hwpx in the file viewer. A build of rhwp 0.8.7 (MIT) with fixes for multi-column layout and overlapping pictures.

만들기 · Build: `cargo build --locked --release --lib --target wasm32-unknown-unknown` → `wasm-bindgen 0.2.127 --target web --no-typescript --out-name rhwp`
