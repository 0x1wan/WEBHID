# Linux VM

VirtualBox의 Ubuntu Desktop 24.04 LTS에서 P를 실행합니다. USB는 `3434:052c`, `3434:052d`, `3435:052c`, `0483:df11`을 전달하며 런타임 필터에는 Serial·제품명을 지정하지 않습니다.

호스트 준비:
```powershell
.venv\Scripts\python.exe vm\prepare-bootstrap.py
.venv\Scripts\python.exe -m http.server 8780 --bind 127.0.0.1 --directory local-results\vm\bootstrap
```

다른 터미널에서 `vm\create-vm.ps1 -Iso <검증된 Ubuntu ISO 경로>`를 실행합니다. VM·비밀번호·SSH 키·설치 자료는 `local-results/vm`에만 저장합니다. USB 필터는 설치 중 비활성 상태입니다.

게스트 설치 후 USB 전달을 확인하고 `prepare`에서 최초 5회 승인한 뒤 `run`을 한 번 실행합니다. Windows 프로필은 복사하지 않습니다. 관측 구간의 Linux USB 식별정보와 커널 장치 이벤트를 확인하며 상태가 바뀌면 권한 X로 집계하지 않습니다. 결과는 Linux VM 조건으로 구분합니다.

`open-vm.cmd`로 VM 화면을 엽니다. 일반 사용자 데스크톱에서 `.venv/bin/python vm/check-ready.py --hardware`로 승인 없는 사전 점검을 합니다. 최초 USB 전달 검증은 `usb-preflight.py --confirm-board keychron/c2_pro_v2/ansi/non_light --rom-serial <보드 ROM Serial>`로 수행하며, 이 명령은 실제 펌웨어를 쓰고 S00으로 돌아옵니다. 권한 측정 회차와는 별개입니다.
