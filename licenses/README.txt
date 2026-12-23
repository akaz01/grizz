Third-party software bundled with Grizz
==========================================

Grizz includes the speech-to-text engine below in resources/whisper.
Each component is distributed under its own license; the full texts are in this folder.

- whisper.cpp / ggml (whisper-server.exe, whisper.dll, ggml*.dll)
  https://github.com/ggml-org/whisper.cpp
  License: MIT - see whisper.cpp-LICENSE.txt

- OpenBLAS (libopenblas.dll)
  https://github.com/OpenMathLib/OpenBLAS
  License: BSD 3-Clause - see OpenBLAS-LICENSE.txt

The speech model (ggml-large-v3-turbo-q5_0.bin) is not bundled. Grizz downloads it
on first use from https://huggingface.co/ggerganov/whisper.cpp .

Electron and Chromium license files are included next to grizz.exe by the installer.
