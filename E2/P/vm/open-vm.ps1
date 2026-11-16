param([string]$Name='E2-Linux-Ubuntu24.04')
$ErrorActionPreference='Stop'
$labVbox='C:/Program Files/Oracle/VirtualBox/VBoxManage.exe'
$labInfo=& $labVbox showvminfo $Name --machinereadable
if ($LASTEXITCODE -ne 0) { throw 'Create the VM first.' }
if ($labInfo -contains 'VMState="running"') {
    Start-Process -FilePath 'C:/Program Files/Oracle/VirtualBox/VirtualBoxVM.exe' -ArgumentList @('--startvm',$Name,'--separate') -WindowStyle Normal
} else {
    & $labVbox startvm $Name --type separate
    if ($LASTEXITCODE -ne 0) { throw 'VM startup failed.' }
}
