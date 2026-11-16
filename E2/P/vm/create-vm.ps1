param([Parameter(Mandatory=$true)][string]$Iso,
      [string]$Name='E2-Linux-Ubuntu24.04', [int]$MemoryMB=6144)
$ErrorActionPreference='Stop'
$labRoot=(Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$labState=Join-Path $labRoot 'local-results/vm'
$labVbox='C:/Program Files/Oracle/VirtualBox/VBoxManage.exe'
function VBox { & $labVbox @args; if ($LASTEXITCODE -ne 0) { throw 'VBoxManage failed' } }
if (Test-Path -LiteralPath (Join-Path $labState 'machine-created.json')) { throw 'Existing VM setup found; do not overwrite.' }
$labIso=(Resolve-Path -LiteralPath $Iso).Path
if ((Get-FileHash -LiteralPath $labIso -Algorithm SHA256).Hash -ne '4da4a0c9035da8e68a59a838674f403f0a54472c78a83b4fb7f78d03588f85a7') { throw 'Ubuntu ISO hash mismatch' }
$labMachines=Join-Path $labState 'machines'
New-Item -ItemType Directory -Path $labMachines -Force | Out-Null
$labPasswordFile=Join-Path $labState 'guest-password.txt'
$labRandom=New-Object byte[] 24
[Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($labRandom)
[Convert]::ToBase64String($labRandom) | Set-Content -LiteralPath $labPasswordFile -NoNewline
VBox createvm --name $Name --ostype Ubuntu24_64 --basefolder $labMachines --register
$labDisk=Join-Path (Join-Path $labMachines $Name) 'system.vdi'
VBox modifyvm $Name --memory $MemoryMB --cpus 4 --vram 128 --graphicscontroller vmsvga --nic1 nat --nat-localhostreachable1 on --natpf1 'ssh,tcp,127.0.0.1,2222,,22' --usb-xhci on --audio-enabled off --boot1 dvd --boot2 disk --boot3 none --boot4 none
VBox createmedium disk --filename $labDisk --size 81920 --format VDI
VBox storagectl $Name --name SATA --add sata --controller IntelAhci
VBox storageattach $Name --storagectl SATA --port 0 --device 0 --type hdd --medium $labDisk
VBox storageattach $Name --storagectl SATA --port 1 --device 0 --type dvddrive --medium emptydrive
$labPairs=@(@('3434','052c'),@('3434','052d'),@('3435','052c'),@('0483','df11'))
for ($labIndex=0;$labIndex -lt $labPairs.Count;$labIndex++) {
    $labPair=$labPairs[$labIndex]
    $labArguments=@('usbfilter','add',"$labIndex",'--target',$Name,'--name',"E2-$($labPair[0])-$($labPair[1])",'--active','no','--vendorid',$labPair[0],'--productid',$labPair[1])
    if ($labPair[0] -eq '0483') { $labArguments+=@('--serialnumber','316A39433033') }
    VBox @labArguments
}
$labPost='/usr/bin/wget -qO /root/e2-setup.sh http://10.0.2.2:8780/guest-setup.sh && /bin/bash /root/e2-setup.sh e2lab > /var/log/e2-setup.log 2>&1'
VBox unattended install $Name "--iso=$labIso" --user=e2lab "--user-password-file=$labPasswordFile" --full-user-name='E2 Lab' --locale=en_US --country=KR --time-zone=Asia/Seoul --hostname=e2-linux.local --install-additions "--post-install-command=$labPost" --start-vm=headless
[ordered]@{name=$Name;memoryMB=$MemoryMB;disk=$labDisk;isoSha256=(Get-FileHash -LiteralPath $labIso -Algorithm SHA256).Hash;usbFiltersInitiallyEnabled=$false;ssh='127.0.0.1:2222';passwordFile=$labPasswordFile} | ConvertTo-Json | Set-Content -LiteralPath (Join-Path $labState 'machine-created.json')
