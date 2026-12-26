Third-party software bundled with Grizz
==========================================

Grizz includes the speech-to-text engine below in resources/whisper.
Each component is distributed under its own license; the full texts are in this folder.

- whisper.cpp / ggml (Windows: whisper-server.exe, whisper.dll, ggml*.dll; macOS: whisper-server)
  https://github.com/ggml-org/whisper.cpp
  License: MIT - see whisper.cpp-LICENSE.txt

- OpenBLAS (Windows only: libopenblas.dll)
  https://github.com/OpenMathLib/OpenBLAS
  License: BSD 3-Clause - see OpenBLAS-LICENSE.txt

The file viewer uses the components below.

- rhwp (resources/rhwp, a modified build of 0.8.7 that draws hwp and hwpx files)
  https://github.com/edwardkim/rhwp
  License: MIT - see rhwp-LICENSE.txt

- PDF.js (pdfjs-dist, with resources/pdf)   https://github.com/mozilla/pdf.js
  License: Apache 2.0 - see pdfjs-dist-LICENSE.txt

- docx-preview                              https://github.com/VolodymyrBaydalka/docxjs
  License: Apache 2.0 - see docx-preview-LICENSE.txt

- JSZip (used under the MIT license)        https://github.com/Stuk/jszip
  License: MIT or GPL 3.0 - see jszip-LICENSE.txt

- marked                                    https://github.com/markedjs/marked
  License: MIT - see marked-LICENSE.txt

- DOMPurify                                 https://github.com/cure53/DOMPurify
  License: Apache 2.0 or MPL 2.0 - see dompurify-LICENSE.txt

- fflate                                    https://github.com/101arrowz/fflate
  License: MIT - see fflate-LICENSE.txt

The speech model (ggml-large-v3-turbo-q5_0.bin) is not bundled. Grizz downloads it
on first use from https://huggingface.co/ggerganov/whisper.cpp .

Electron and Chromium license files are included next to grizz.exe by the Windows installer.
