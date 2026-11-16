"""Build the private local bootstrap directory, excluding profiles and credentials."""
import hashlib
import shutil
import subprocess
import zipfile
from pathlib import Path

root=Path(__file__).resolve().parents[1]
state=root/'local-results/vm';public=state/'bootstrap'
public.mkdir(parents=True,exist_ok=True)
key=state/'id_ed25519_host'
if not key.exists():
    subprocess.run(['ssh-keygen','-t','ed25519','-N','','-C','e2-lab-vm','-f',str(key)],check=True,capture_output=True)
shutil.copy2(key.with_suffix('.pub'),public/'id_ed25519.pub')
shutil.copy2(root/'vm/guest-setup.sh',public/'guest-setup.sh')
temporary=public/'package.zip.tmp'
with zipfile.ZipFile(temporary,'w',zipfile.ZIP_DEFLATED) as archive:
    for folder in ('automation','web','bins','vm','licenses','tests'):
        for file in (root/folder).rglob('*'):
            if file.is_file() and '__pycache__' not in file.parts and file.suffix!='.pyc':archive.write(file,file.relative_to(root))
    for name in ('README.md','lab.sh'):archive.write(root/name,name)
temporary.replace(public/'package.zip')
(public/'package.sha256').write_text(hashlib.sha256((public/'package.zip').read_bytes()).hexdigest()+'  package.zip\n')
print(public)
