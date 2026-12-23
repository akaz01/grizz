# Code signing policy · 코드 서명 정책

> **Status:** Grizz releases are **not signed yet**. We are preparing an application to the SignPath Foundation. The attribution below applies once the application is approved.
>
> **현재 상태:** Grizz 배포 파일에는 **아직 서명이 없습니다.** SignPath 재단에 신청을 준비하고 있으며, 아래 문구는 승인된 뒤부터 적용됩니다.

Free code signing provided by [SignPath.io](https://about.signpath.io), certificate by [SignPath Foundation](https://signpath.org).

## Roles · 역할

| Role | Members |
|---|---|
| Authors · 작성자 | [akaz01](https://github.com/akaz01) |
| Reviewers · 검토자 | [akaz01](https://github.com/akaz01) |
| Approvers · 승인자 | [akaz01](https://github.com/akaz01) |

Changes from anyone who is not an author are reviewed before they are merged. Every signing request is approved by hand. Everyone listed here uses multi-factor authentication on GitHub and SignPath.

작성자가 아닌 사람의 변경은 검토한 뒤에만 합칩니다. 서명 요청은 매번 사람이 직접 승인합니다. 위에 적힌 사람은 모두 GitHub와 SignPath에서 2단계 인증을 씁니다.

## What gets signed · 서명하는 것

- Only files built from this repository by the [public build](https://github.com/akaz01/grizz/actions/workflows/build.yml) on GitHub-hosted runners.
- Third-party open source files in the installer (Electron, node-pty, whisper.cpp, OpenBLAS) are not signed in Grizz's name. Their licenses are in [licenses](../licenses).

이 저장소의 코드로 GitHub의 컴퓨터가 만든 파일만 서명합니다. 설치 파일에 함께 들어가는 다른 오픈소스 파일에는 Grizz의 이름으로 서명하지 않습니다.

## Privacy · 개인정보

See the [privacy policy](privacy.md). [개인정보 안내](privacy.md)를 봐 주세요.
